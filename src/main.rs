#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
// hermes-lite: a tiny Antigravity-style shell around `hermes acp`.
// Rust only does the plumbing: spawn ACP, pipe JSON-RPC lines to/from the web UI,
// serve config, fonts, images, file snapshots and the sidebar's session list.

use std::cell::{Cell, RefCell};
use std::collections::{BTreeSet, HashMap};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpListener;
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::rc::Rc;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::Duration;

use base64::Engine;
use serde_json::{json, Value};
use wry::WebViewBuilder;

mod audio;
mod browser_db;
mod launcher;
mod light_wake;
mod platform;
#[allow(dead_code)]
mod preview_http;
mod pv_data;
mod winui;

const CREATE_NO_WINDOW: u32 = 0x0800_0000;

const ICON: &[u8] = include_bytes!("../assets/icon.png");
const HTML: &str = include_str!("../ui/index.html");
const CSS: &str = include_str!("../ui/app.css");
const APP_JS: &str = include_str!("../ui/app.js");
const MD_JS: &str = include_str!("../ui/markdown.js");
const COLOR_JS: &str = include_str!("../ui/session-color.js");
const PURE_JS: &str = include_str!("../ui/pure-icons.js");
const PIP_JS: &str = include_str!("../ui/pip.js");
const PIP_PLAYER_HTML: &str = include_str!("../ui/pip-player.html");

const MAX_TEXT_READ: u64 = 2 * 1024 * 1024;
const MAX_IMAGE_READ: u64 = 20 * 1024 * 1024;
const PREVIEW_MCP: &str = include_str!("../scripts/preview_mcp.py");
const PREVIEW_JS: &str = include_str!("../ui/preview.js");
const ADBLOCK_RULES_JSON: &str = include_str!("../assets/adblock-rules.json");

// Voice command: Telegram's tinyasr engine + en-fa model + Silero VAD. The model and VAD
// are embedded in the binary; the engine executable (`tinyasr-cli.exe`) is looked up in
// the unpacked cache dir or next to hermes-lite.exe (the vendored Linux binary cannot run
// on Windows). Without the engine the voice controls report it as unavailable.
const TINYASR_MODEL: &[u8] = include_bytes!("../vendor/tinyasr/en-fa.tzf");
const TINYASR_VAD: &[u8] = include_bytes!("../vendor/tinyasr/silero_vad.onnx");

fn tinyasr_dir() -> Option<PathBuf> {
    let dir = home().join(".local/share/hermes-lite/tinyasr");
    std::fs::create_dir_all(&dir).ok()?;
    for (name, bytes) in [("en-fa.tzf", TINYASR_MODEL), ("silero_vad.onnx", TINYASR_VAD)] {
        let path = dir.join(name);
        if std::fs::metadata(&path).map(|m| m.len()).unwrap_or(0) != bytes.len() as u64 {
            std::fs::write(&path, bytes).ok()?;
        }
    }
    let exe = dir.join("tinyasr-cli.exe");
    if !exe.is_file() {
        if let Ok(app) = std::env::current_exe() {
            if let Some(d) = app.parent() {
                let beside = d.join("tinyasr-cli.exe");
                if beside.is_file() {
                    let _ = std::fs::copy(&beside, &exe);
                }
            }
        }
    }
    if !exe.is_file() {
        return None;
    }
    Some(dir)
}

/// Recorded 16 kHz mono WAV -> payload for `window.__voice` (`state`: done / empty / error).
fn transcribe_voice(wav: &std::path::Path) -> Value {
    // Under ~0.3 s leaves a bare header and tinyasr has nothing to decode.
    if std::fs::metadata(wav).map(|m| m.len()).unwrap_or(0) < 10_000 {
        return json!({ "state": "error", "error": "recording too short" });
    }
    let Some(dir) = tinyasr_dir() else {
        return json!({ "state": "error", "error": "voice engine (tinyasr) is not available on this Windows build" });
    };
    let out = Command::new(dir.join("tinyasr-cli.exe"))
        .arg("-m")
        .arg(dir.join("en-fa.tzf"))
        .arg("-v")
        .arg(dir.join("silero_vad.onnx"))
        .arg(wav)
        .creation_flags(CREATE_NO_WINDOW)
        .output();
    match out {
        Ok(o) if o.status.success() => {
            let text = strip_end_phrase(&String::from_utf8_lossy(&o.stdout));
            if text.is_empty() {
                json!({ "state": "empty" })
            } else {
                json!({ "state": "done", "text": text })
            }
        }
        Ok(o) => {
            let err = String::from_utf8_lossy(&o.stderr);
            let last = err.trim().lines().last().unwrap_or("tinyasr failed");
            json!({ "state": "error", "error": last })
        }
        Err(e) => json!({ "state": "error", "error": e.to_string() }),
    }
}

// ---------- wake word «هی هرمس» / «hey hermes» ----------
// Always-on offline listener: arecord streams 16 kHz mono PCM, loud 100 ms frames are
// collected into an utterance and run through the same bundled tinyasr. On the wake phrase
// the window comes up and a voice command starts (the Meta+Shift+H path in the UI).

static WAKE_ENABLED: AtomicBool = AtomicBool::new(false);
static VOICE_RECORDING: AtomicBool = AtomicBool::new(false);

const WAKE_FRAME_SAMPLES: usize = 1600; // 100 ms at 16 kHz
const WAKE_MAX_SAMPLES: usize = 6 * 16000;
const WAKE_MIN_SAMPLES: usize = 16000 / 2; // ignore blips under 0.5 s
const WAKE_QUIET_FRAMES: u32 = 7; // 0.7 s of silence ends an utterance
const WAKE_LOUD_RMS: f64 = 200.0; // this laptop's mic floor is ~27; speech is 500+

fn frame_rms(frame: &[i16]) -> f64 {
    if frame.is_empty() {
        return 0.0;
    }
    (frame.iter().map(|&s| (s as f64) * (s as f64)).sum::<f64>() / frame.len() as f64).sqrt()
}

fn wake_loud(frame: &[i16]) -> bool {
    frame_rms(frame) > WAKE_LOUD_RMS
}

/// Lowercase one word with Arabic letters folded to Persian ones.
fn fold_word(w: &str) -> String {
    w.chars()
        .map(|c| match c { 'ي' => 'ی', 'ك' => 'ک', 'ة' => 'ه', 'أ' | 'إ' | 'آ' => 'ا', _ => c })
        .flat_map(|c| c.to_lowercase())
        .collect()
}

/// Alphanumeric words of a transcript as (start byte, end byte, folded lowercase).
fn words(text: &str) -> Vec<(usize, usize, String)> {
    let mut out = Vec::new();
    let mut start: Option<usize> = None;
    for (i, c) in text.char_indices() {
        if c.is_alphanumeric() {
            if start.is_none() {
                start = Some(i);
            }
        } else if let Some(st) = start.take() {
            out.push((st, i, fold_word(&text[st..i])));
        }
    }
    if let Some(st) = start {
        out.push((st, text.len(), fold_word(&text[st..])));
    }
    out
}

/// Lowercased alphanumeric words of a transcript, Arabic letters folded to Persian ones.
fn wake_tokens(text: &str) -> Vec<String> {
    words(text).into_iter().map(|w| w.2).collect()
}

fn end_call(t: &str) -> bool {
    matches!(t, "دستور" | "دستورو" | "دستورا" | "dastoor" | "dastur" | "dastor")
}

fn end_done(t: &str) -> bool {
    ["تمام", "تموم", "tamam", "tamom", "tamum", "tamaam"].iter().any(|p| t.starts_with(p))
}

/// Byte offset of a trailing end phrase — «دستور تمام» or «تمام هرمس» — in a transcript.
fn end_phrase_start(text: &str) -> Option<usize> {
    let w = words(text);
    let last = w.last()?;
    if let Some(prev) = w.len().checked_sub(2).and_then(|i| w.get(i)) {
        if end_done(&last.2) && end_call(&prev.2) {
            return Some(prev.0);
        }
        // «تمام هرمس / تموم هرمز / tamam hermes»
        if end_done(&prev.2) && wake_name(&last.2) {
            return Some(prev.0);
        }
    }
    // Heard glued into one word: «دستورتمام» or «تمامهرمس».
    for call in ["دستورو", "دستورا", "دستور", "dastoor", "dastur", "dastor"] {
        if let Some(rest) = last.2.strip_prefix(call) {
            if !rest.is_empty() && end_done(rest) {
                return Some(last.0);
            }
        }
    }
    for done in ["تمام", "تموم", "tamam", "tamom", "tamum", "tamaam"] {
        if let Some(rest) = last.2.strip_prefix(done) {
            if !rest.is_empty() && wake_name(rest) {
                return Some(last.0);
            }
        }
    }
    None
}

fn end_phrase(text: &str) -> bool {
    end_phrase_start(text).is_some()
}

/// Drop the trailing «دستور تمام» and any separator punctuation before it.
fn strip_end_phrase(text: &str) -> String {
    match end_phrase_start(text) {
        Some(pos) => text[..pos]
            .trim_end_matches(|c: char| c.is_whitespace() || c == '،' || c == ',' || c == ';')
            .trim_end()
            .to_string(),
        None => text.to_string(),
    }
}

fn wake_name(rest: &str) -> bool {
    // tinyasr hears the name as هرمز/حرمس/حرمه or He harmes / Hermise / He harams;
    // bare «هرم» is a pyramid and «he harasses» has no m.
    if ["هرم", "حرم"].iter().any(|p| rest.starts_with(p) && rest.chars().count() >= 4) {
        return true;
    }
    let mut cs = rest.chars();
    matches!((cs.next(), cs.next()), (Some('h'), Some('e' | 'a' | 'o')))
        && rest.len() >= 5
        && rest.chars().take(5).any(|c| c == 'm')
}

fn wake_call_and_name(s: &str) -> bool {
    ["هی", "های", "هي", "ای", "آی", "hey", "hay", "hei", "he", "say"]
        .iter()
        .any(|call| s.starts_with(call) && wake_name(&s[call.len()..]))
}

fn wake_phrase(text: &str) -> bool {
    let toks = wake_tokens(text);
    (0..toks.len()).any(|i| {
        wake_call_and_name(&toks[i])
            || (i + 1 < toks.len() && wake_call_and_name(&format!("{}{}", toks[i], toks[i + 1])))
    })
}

fn wake_wav_path() -> PathBuf {
    home().join(".cache/hermes-lite/wake-seg.wav")
}

fn write_wav(path: &Path, pcm: &[i16]) -> std::io::Result<()> {
    let data_len = (pcm.len() * 2) as u32;
    let mut b = Vec::with_capacity(44 + data_len as usize);
    b.extend_from_slice(b"RIFF");
    b.extend_from_slice(&(36 + data_len).to_le_bytes());
    b.extend_from_slice(b"WAVEfmt ");
    b.extend_from_slice(&16u32.to_le_bytes());
    b.extend_from_slice(&1u16.to_le_bytes());
    b.extend_from_slice(&1u16.to_le_bytes());
    b.extend_from_slice(&16000u32.to_le_bytes());
    b.extend_from_slice(&32000u32.to_le_bytes());
    b.extend_from_slice(&2u16.to_le_bytes());
    b.extend_from_slice(&16u16.to_le_bytes());
    b.extend_from_slice(b"data");
    b.extend_from_slice(&data_len.to_le_bytes());
    for s in pcm {
        b.extend_from_slice(&s.to_le_bytes());
    }
    std::fs::write(path, b)
}

fn wake_transcribe(pcm: &[i16]) -> Option<String> {
    let dir = tinyasr_dir()?;
    let wav = wake_wav_path();
    if let Some(parent) = wav.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    write_wav(&wav, pcm).ok()?;
    let out = Command::new(dir.join("tinyasr-cli.exe"))
        .args(["-t", "1", "-m"])
        .arg(dir.join("en-fa.tzf"))
        .arg("-v")
        .arg(dir.join("silero_vad.onnx"))
        .arg(&wav)
        .stdin(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .ok();
    let _ = std::fs::remove_file(&wav);
    let out = out?;
    if !out.status.success() {
        return None;
    }
    Some(String::from_utf8_lossy(&out.stdout).into_owned())
}

/// Consume raw 16 kHz mono PCM while `keep_going()`, cut utterances on silence and pass a
/// transcript accepted by `hit` to `js` in the UI. True when it fired.
fn scan_audio<R: Read>(
    r: &mut R,
    keep_going: impl Fn() -> bool,
    hit: fn(&str) -> bool,
    js: &str,
    js_tx: &mpsc::Sender<String>,
) -> bool {
    let mut raw = [0u8; WAKE_FRAME_SAMPLES * 2];
    let mut seg: Vec<i16> = Vec::new();
    let mut pre: Vec<i16> = Vec::new(); // 0.3 s before the onset: low-energy first syllables
    let mut quiet = 0u32;
    let mut heard = false;
    while keep_going() {
        if r.read_exact(&mut raw).is_err() {
            break;
        }
        let frame: Vec<i16> = raw.chunks_exact(2).map(|b| i16::from_le_bytes([b[0], b[1]])).collect();
        if wake_loud(&frame) {
            if seg.is_empty() {
                seg.extend_from_slice(&pre);
                pre.clear();
            }
            if seg.len() >= WAKE_MAX_SAMPLES {
                seg.drain(..WAKE_FRAME_SAMPLES);
            }
            seg.extend_from_slice(&frame);
            quiet = 0;
        } else if seg.is_empty() {
            pre.extend_from_slice(&frame);
            let keep = WAKE_FRAME_SAMPLES * 3;
            if pre.len() > keep {
                pre.drain(..pre.len() - keep);
            }
        } else {
            seg.extend_from_slice(&frame);
            quiet += 1;
            if quiet >= WAKE_QUIET_FRAMES {
                if seg.len() >= WAKE_MIN_SAMPLES {
                    if let Some(text) = wake_transcribe(&seg) {
                        if hit(&text) {
                            heard = true;
                            break;
                        }
                    }
                }
                seg.clear();
                quiet = 0;
            }
        }
    }
    if heard {
        let _ = js_tx.send(js.to_string());
    }
    heard
}

fn wake_scan<R: Read>(r: &mut R, js_tx: &mpsc::Sender<String>) -> bool {
    scan_audio(
        r,
        || WAKE_ENABLED.load(Ordering::Relaxed) && !VOICE_RECORDING.load(Ordering::Relaxed),
        wake_phrase,
        "window.__shortcut && window.__shortcut(\"voice\")",
        js_tx,
    )
}

fn raw_arecord() -> Option<audio::MicReader> {
    audio::start_mic_reader()
}

/// Listen until the wake phrase (returns true) or until disabled / a recording starts.
fn wake_listen_once(js_tx: &mpsc::Sender<String>) -> bool {
    let Some(mut reader) = raw_arecord() else {
        return false;
    };
    wake_scan(&mut reader, js_tx);
    audio::mic_reader_stop(reader);
    true
}

/// While a voice recording runs, listen for «دستور تمام» and ask the UI to stop and send.
fn end_listen_once(js_tx: &mpsc::Sender<String>) -> bool {
    let Some(mut reader) = raw_arecord() else {
        return false;
    };
    scan_audio(
        &mut reader,
        || VOICE_RECORDING.load(Ordering::Relaxed),
        end_phrase,
        "window.__voiceEnd && window.__voiceEnd()",
        js_tx,
    );
    audio::mic_reader_stop(reader);
    true
}

fn start_wake_listener(js_tx: mpsc::Sender<String>) {
    std::thread::spawn(move || loop {
        if VOICE_RECORDING.load(Ordering::Relaxed) {
            end_listen_once(&js_tx);
            std::thread::sleep(Duration::from_millis(100));
            continue;
        }
        if !WAKE_ENABLED.load(Ordering::Relaxed) {
            std::thread::sleep(Duration::from_millis(250));
            continue;
        }
        // Light engine (openWakeWord via tract) when the UI selected it; `listen_light`
        // returns false when it is not selected or cannot run, so the tinyasr engine below
        // stays the fallback.
        if !light_wake::listen_light(&js_tx) && !wake_listen_once(&js_tx) {
            std::thread::sleep(Duration::from_millis(1000));
        }
    });
}

#[cfg(test)]
mod voice_tests {
    use super::*;

    #[test]
    fn wake_phrase_matches_persian_and_english_forms() {
        for t in [
            "هی هرمس", "هی، هرمز!", "های هرمس", "هی حرمس اینجا باش", "ای حرمز", "هی هرمز",
            "Hey Hermes", "hey hermise", "He harmes.", "Hey Harmace in Jobosh", "He harams.",
            "Say Hermise, what time is it?",
        ] {
            assert!(wake_phrase(t), "should wake: {t}");
        }
        for t in ["هرمس", "سلام خوبی", "hey there", "the harmonic", "he harasses", "این حرمه", "زمان چیست", ""] {
            assert!(!wake_phrase(t), "should not wake: {t}");
        }
    }

    #[test]
    fn end_phrase_matches_trailing_dastoor_tamam() {
        for t in [
            "دستور تمام", "ساعت چنده دستور تمام", "دستور تموم", "دستور تمامه", "Dastoor tamam.",
            "دستورتمام", "تمام هرمس", "ساعت چنده تمام هرمز", "تموم هرمس", "تمام Hermes", "تمامهرمس",
            "ساعت چنده؟ تمام هرمس.",
        ] {
            assert!(end_phrase(t), "should stop: {t}");
        }
        for t in ["دستور", "تمام", "هرمس", "این دستور تمام شد", "سلام خوبی", "هرمس تمام", ""] {
            assert!(!end_phrase(t), "should not stop: {t}");
        }
        assert_eq!(strip_end_phrase("ساعت چنده دستور تمام"), "ساعت چنده");
        assert_eq!(strip_end_phrase("ساعت چنده؟ دستور تمام."), "ساعت چنده؟");
        assert_eq!(strip_end_phrase("برای علی پیام بفرست، دستور تمام"), "برای علی پیام بفرست");
        assert_eq!(strip_end_phrase("ساعت چنده تمام هرمس"), "ساعت چنده");
        assert_eq!(strip_end_phrase("برای علی پیام بفرست، تمام هرمز."), "برای علی پیام بفرست");
        assert_eq!(strip_end_phrase("دستور تمام"), "");
        assert_eq!(strip_end_phrase("تمام هرمس"), "");
        assert_eq!(strip_end_phrase("سلام خوبی"), "سلام خوبی");
    }

    #[test]
    fn wake_energy_separates_quiet_from_speech() {
        assert!(!wake_loud(&vec![30i16; WAKE_FRAME_SAMPLES]));
        assert!(wake_loud(&vec![1200i16; WAKE_FRAME_SAMPLES]));
        assert!(!wake_loud(&[]));
    }

    #[test]
    fn wake_phrase_end_to_end_through_bundled_tinyasr() {
        // ffmpeg's flite voice is the offline smoke audio; skip when flite is not built in.
        let wav = std::env::temp_dir().join("hermes-lite-wake-smoke.wav");
        let made = Command::new("ffmpeg")
            .args([
                "-y", "-loglevel", "error", "-f", "lavfi",
                "-i", "flite=text='hey hermes what time is it':voice=slt", "-ar", "16000", "-ac", "1",
            ])
            .arg(&wav)
            .status()
            .map(|s| s.success())
            .unwrap_or(false);
        if !made {
            return;
        }
        let Some(dir) = tinyasr_dir() else {
            eprintln!("skipping: tinyasr-cli.exe engine is not present in this build");
            return;
        };
        let out = Command::new(dir.join("tinyasr-cli.exe"))
            .arg("-m")
            .arg(dir.join("en-fa.tzf"))
            .arg("-v")
            .arg(dir.join("silero_vad.onnx"))
            .arg(&wav)
            .output()
            .expect("bundled cli runs");
        assert!(out.status.success());
        let text = String::from_utf8_lossy(&out.stdout);
        assert!(wake_phrase(&text), "heard: {text}");
        let _ = std::fs::remove_file(&wav);
    }

    #[test]
    fn wake_scan_triggers_voice_shortcut_from_raw_audio() {
        let raw_path = std::env::temp_dir().join("hermes-lite-wake-scan.raw");
        let made = Command::new("ffmpeg")
            .args([
                "-y", "-loglevel", "error", "-f", "lavfi",
                "-i", "flite=text='hey hermes what time is it':voice=slt",
                "-ar", "16000", "-ac", "1", "-f", "s16le",
            ])
            .arg(&raw_path)
            .status()
            .map(|s| s.success())
            .unwrap_or(false);
        if !made {
            return;
        }
        if tinyasr_dir().is_none() {
            eprintln!("skipping: tinyasr-cli.exe engine is not present in this build");
            return;
        }
        let mut pcm = std::fs::read(&raw_path).unwrap_or_default();
        let _ = std::fs::remove_file(&raw_path);
        pcm.extend(std::iter::repeat(0u8).take(16000 * 2)); // 1 s of trailing silence
        let prev = WAKE_ENABLED.swap(true, Ordering::Relaxed);
        let (tx, rx) = mpsc::channel::<String>();
        let heard = wake_scan(&mut std::io::Cursor::new(pcm), &tx);
        WAKE_ENABLED.store(prev, Ordering::Relaxed);
        assert!(heard, "wake_scan should hear the phrase");
        assert!(rx.try_recv().unwrap_or_default().contains("shortcut"), "JS trigger sent");
    }

    #[test]
    fn project_color_accepts_only_palette_hues() {
        assert!(project_color_ok("hsl(0 68% 58%)"));
        assert!(project_color_ok("hsl(330 68% 58%)"));
        assert!(project_color_ok("hsl(30 68% 40%)"));
        assert!(project_color_ok(""));
        assert!(!project_color_ok("red"));
        assert!(!project_color_ok("hsl(15 68% 58%)"));
        assert!(!project_color_ok("hsl(30 68% 58%);drop"));
    }

    #[test]
    fn branch_arg_rejects_git_options() {
        assert!(branch_arg_ok("main"));
        assert!(branch_arg_ok("feature/x-1"));
        assert!(!branch_arg_ok(""));
        assert!(!branch_arg_ok("--force"));
        assert!(!branch_arg_ok("a b"));
    }

    #[test]
    fn search_snippet_windows_around_match() {
        assert_eq!(like_pattern("a%b_c\\"), "%a\\%b\\_c\\\\%");
        let s = search_snippet("hello world ... target needle ... tail", "needle", 20);
        assert!(s.contains("needle"));
        assert!(s.starts_with('…') && s.ends_with('…'));
        let fa = search_snippet("متن بلند فارسی دربارهٔ جستجو در پیام‌ها", "جستجو", 30);
        assert!(fa.contains("جستجو"));
        assert!(search_snippet("short", "missing", 20).contains("short"));
    }

    #[test]
    fn rejects_short_clip_and_unpacks_working_engine() {
        let wav = std::env::temp_dir().join("hermes-lite-voice-short.wav");
        std::fs::write(&wav, b"RIFF").unwrap();
        assert_eq!(transcribe_voice(&wav)["state"], "error");
        let _ = std::fs::remove_file(&wav);

        let Some(dir) = tinyasr_dir() else {
            eprintln!("skipping: tinyasr-cli.exe engine is not present in this build");
            return;
        };
        let out = Command::new(dir.join("tinyasr-cli.exe")).arg("--version").output().expect("bundled cli runs");
        assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
    }
}

pub fn home() -> PathBuf {
    if let Ok(p) = std::env::var("USERPROFILE") {
        if !p.trim().is_empty() {
            return PathBuf::from(p);
        }
    }
    if let Ok(p) = std::env::var("HOME") {
        if !p.trim().is_empty() {
            return PathBuf::from(p);
        }
    }
    PathBuf::from("C:\\")
}

/// Hermes Agent's data directory on this machine (state.db, projects.db, gateway.pid).
pub fn hermes_home() -> PathBuf {
    if let Ok(h) = std::env::var("HERMES_HOME") {
        if !h.trim().is_empty() {
            return PathBuf::from(h);
        }
    }
    if let Ok(l) = std::env::var("LOCALAPPDATA") {
        let p = PathBuf::from(l).join("hermes");
        if p.join("state.db").is_file() || p.join("config.yaml").is_file() {
            return p;
        }
    }
    home().join(".hermes")
}

/// The `hermes` launcher executable (Hermes sets up its own bin dir; fall back to PATH).
pub fn hermes_exe() -> String {
    if let Ok(p) = std::env::var("HERMES_EXE") {
        if Path::new(&p).is_file() {
            return p;
        }
    }
    let hh = hermes_home();
    for c in [
        hh.join("bin/hermes.exe"),
        hh.join(".hermes/bin/hermes.exe"),
        hh.join("hermes-agent/.hermes/bin/hermes.exe"),
        hh.join("hermes-agent/venv/Scripts/hermes.exe"),
    ] {
        if c.is_file() {
            return c.to_string_lossy().into_owned();
        }
    }
    "hermes".into()
}

/// Python of the Hermes virtualenv (for the background model-cache primer).
fn hermes_venv_python() -> Option<PathBuf> {
    let hh = hermes_home();
    for c in [
        hh.join("hermes-agent/venv/Scripts/python.exe"),
        hh.join("venv/Scripts/python.exe"),
    ] {
        if c.is_file() {
            return Some(c);
        }
    }
    None
}

/// Hermes gateway (backend) liveness: its pid file + a live-process check.
fn gateway_up() -> bool {
    use windows::Win32::System::Threading::{
        GetExitCodeProcess, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION,
    };
    let Ok(raw) = std::fs::read_to_string(hermes_home().join("gateway.pid")) else { return false };
    let pid = serde_json::from_str::<Value>(&raw).ok().and_then(|v| v["pid"].as_i64()).unwrap_or(0);
    if pid <= 0 {
        return false;
    }
    unsafe {
        let Ok(h) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid as u32) else {
            return false;
        };
        let mut code = 0u32;
        let ok = GetExitCodeProcess(h, &mut code).is_ok();
        let _ = windows::Win32::Foundation::CloseHandle(h);
        ok && code == 259 // STILL_ACTIVE
    }
}

/// A tracked background process is alive if its pid exists and is still running.
fn proc_alive(pid: i64, _host_start: Option<i64>) -> bool {
    use windows::Win32::System::Threading::{
        GetExitCodeProcess, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION,
    };
    if pid <= 0 { return false; }
    unsafe {
        let Ok(h) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid as u32) else {
            return false;
        };
        let mut code = 0u32;
        let ok = GetExitCodeProcess(h, &mut code).is_ok();
        let _ = windows::Win32::Foundation::CloseHandle(h);
        ok && code == 259 // STILL_ACTIVE
    }
}

/// Background shell processes Hermes started (from ~/.hermes/processes.json), live only.
fn bg_processes() -> Value {
    let raw = std::fs::read_to_string(home().join(".hermes/processes.json")).unwrap_or_default();
    let arr: Vec<Value> = serde_json::from_str(&raw).unwrap_or_default();
    let mut items: Vec<Value> = arr
        .into_iter()
        .filter_map(|p| {
            let pid = p["pid"].as_i64().unwrap_or(0);
            let started = p["started_at"].as_f64().unwrap_or(0.0);
            if !proc_alive(pid, p["host_start_time"].as_i64()) {
                return None;
            }
            Some(json!({
                "id": p["session_id"],
                "session": p["owner_task_id"],
                "cmd": p["command"],
                "cwd": p["cwd"],
                "pid": pid,
                "started": started,
            }))
        })
        .collect();
    items.sort_by(|a, b| {
        b["started"].as_f64().partial_cmp(&a["started"].as_f64()).unwrap_or(std::cmp::Ordering::Equal)
    });
    Value::Array(items)
}

fn config_path() -> PathBuf {
    home().join(".config/hermes-lite/config.json")
}

fn load_config() -> Value {
    std::fs::read_to_string(config_path())
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_else(|| json!({ "font": "Inter", "mono": "JetBrains Mono", "size": 15, "theme": "light" }))
}

/// Desktop light/dark preference (Windows apps theme, see platform::os_theme).
fn os_theme() -> &'static str {
    platform::os_theme()
}

/// Config theme value -> concrete theme ("system" follows the desktop preference).
fn resolved_theme(cfg: &Value) -> &'static str {
    match cfg["theme"].as_str().unwrap_or("light") {
        "dark" | "midnight" | "forest" => "dark",
        "system" => os_theme(),
        _ => "light",
    }
}

/// Forward desktop light/dark changes to `window.__osTheme` (the UI follows them in
/// config.theme === "system"). Polls the Windows personalisation key.
fn watch_os_theme(js_tx: mpsc::Sender<String>) {
    std::thread::spawn(move || {
        let mut last = os_theme().to_string();
        loop {
            std::thread::sleep(Duration::from_millis(1500));
            let t = os_theme().to_string();
            if t != last {
                last = t.clone();
                let js = format!("window.__osTheme && window.__osTheme({:?})", t);
                if js_tx.send(js).is_err() {
                    break;
                }
            }
        }
    });
}

fn models_cache_path() -> PathBuf {
    home().join(".cache/hermes-lite/models.json")
}

const PRIME_PY: &str = include_str!("../scripts/prime_models.py");
const MANA_TTS: &str = include_str!("../scripts/mana_tts.py");

fn mana_tts_python() -> Option<PathBuf> {
    if let Ok(p) = std::env::var("MANA_TTS_PY") {
        return Some(PathBuf::from(p));
    }
    let p = PathBuf::from("/data/Codes/najm-portal/backend/.venv/bin/python");
    p.is_file().then_some(p)
}

/// Lazily start the Mana read-aloud helper (line-JSON on stdin/stdout) and forward its
/// replies to `window.__speak`. Only runs after the user enabled read-aloud.
fn ensure_mana_tts(
    ctl: &Rc<RefCell<Option<std::process::ChildStdin>>>,
    js_tx: &mpsc::Sender<String>,
) -> bool {
    if ctl.borrow().is_some() {
        return true;
    }
    let Some(py) = mana_tts_python() else { return false; };
    let dir = home().join(".cache/hermes-lite");
    let _ = std::fs::create_dir_all(&dir);
    let script = dir.join("mana_tts.py");
    if std::fs::read_to_string(&script).ok().as_deref() != Some(MANA_TTS) {
        let _ = std::fs::write(&script, MANA_TTS);
    }
    let Ok(mut child) = Command::new(py)
        .arg(&script)
        .creation_flags(CREATE_NO_WINDOW)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
    else {
        return false;
    };
    let (Some(out), Some(stdin)) = (child.stdout.take(), child.stdin.take()) else {
        let _ = child.kill();
        return false;
    };
    let tx = js_tx.clone();
    std::thread::spawn(move || {
        for line in BufReader::new(out).lines().map_while(Result::ok) {
            let line = line.trim();
            if line.starts_with('{') {
                let _ = tx.send(format!("window.__speak && window.__speak({})", line));
            }
        }
    });
    *ctl.borrow_mut() = Some(stdin);
    true
}

fn mana_tts_send(
    ctl: &Rc<RefCell<Option<std::process::ChildStdin>>>,
    js_tx: &mpsc::Sender<String>,
    msg: &Value,
) -> bool {
    if !ensure_mana_tts(ctl, js_tx) {
        return false;
    }
    let mut b = ctl.borrow_mut();
    if let Some(stdin) = b.as_mut() {
        if writeln!(stdin, "{}", msg).is_ok() && stdin.flush().is_ok() {
            return true;
        }
    }
    *b = None;
    false
}

fn models_cache_stale() -> bool {
    models_cache_path()
        .metadata()
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.elapsed().ok())
        .map(|d| d.as_secs() > 6 * 3600)
        .unwrap_or(true)
}

/// Fill the model cache in the background when missing/stale (cold discovery takes ~20s).
fn start_model_primer(js_tx: mpsc::Sender<String>) {
    if !models_cache_stale() {
        return;
    }
    std::thread::spawn(move || {
        let dir = home().join(".cache/hermes-lite");
        let _ = std::fs::create_dir_all(&dir);
        let script = dir.join("prime_models.py");
        if std::fs::read_to_string(&script).ok().as_deref() != Some(PRIME_PY) {
            let _ = std::fs::write(&script, PRIME_PY);
        }
        let py = match hermes_venv_python() {
            Some(p) => p,
            None => return,
        };
        let ok = Command::new(py)
            .arg(&script)
            .current_dir(&dir)
            .creation_flags(CREATE_NO_WINDOW)
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .map(|s| s.success())
            .unwrap_or(false);
        if ok {
            let models = load_models_cache();
            if models.is_object() {
                let _ = js_tx.send(format!("window.__models && window.__models({})", models));
            }
        }
    });
}

fn load_models_cache() -> Value {
    std::fs::read_to_string(models_cache_path())
        .ok()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok())
        .filter(|v| v.is_object())
        .unwrap_or(Value::Null)
}

fn projects_path() -> PathBuf {
    hermes_home().join("projects.db")
}

/// Last chat activity (unix secs) per project id, so the sidebar lists projects
/// most recently used first. Empty map when state.db is missing.
fn project_last_used() -> HashMap<String, i64> {
    let Ok(conn) = rusqlite::Connection::open(hermes_home().join("state.db")) else {
        return HashMap::new();
    };
    let Ok(mut stmt) = conn.prepare(
        "SELECT project_id, MAX(CAST(COALESCE(last_activity_at, started_at) AS INTEGER))
         FROM sessions WHERE COALESCE(project_id, '') != '' GROUP BY project_id",
    ) else {
        return HashMap::new();
    };
    stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)))
        .map(|it| it.filter_map(|r| r.ok()).collect())
        .unwrap_or_default()
}

/// Active projects from Hermes' per-profile projects DB, most recently used first.
fn projects() -> Value {
    let conn = match rusqlite::Connection::open(projects_path()) {
        Ok(c) => c,
        Err(_) => return json!([]),
    };
    let mut stmt = match conn.prepare(
        "SELECT id, COALESCE(name, ''), COALESCE(primary_path, ''), COALESCE(color, '') FROM projects
         WHERE COALESCE(archived, 0) = 0 ORDER BY name COLLATE NOCASE",
    ) {
        Ok(s) => s,
        Err(_) => return json!([]),
    };
    let mut rows: Vec<Value> = stmt
        .query_map([], |r| {
            Ok(json!({
                "id": r.get::<_, String>(0)?,
                "name": r.get::<_, String>(1)?,
                "path": r.get::<_, String>(2)?,
                "color": r.get::<_, String>(3)?,
            }))
        })
        .map(|it| it.filter_map(|r| r.ok()).collect())
        .unwrap_or_default();
    // Stable sort keeps the SQL name order for projects with equal last use.
    let used = project_last_used();
    rows.sort_by_key(|p| {
        std::cmp::Reverse(used.get(p["id"].as_str().unwrap_or("")).copied().unwrap_or(0))
    });
    Value::Array(rows)
}

fn slugify_project(name: &str) -> String {
    let mut s: String = name
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c.to_ascii_lowercase() } else { '-' })
        .collect();
    while s.contains("--") {
        s = s.replace("--", "-");
    }
    let s: String = s.trim_matches('-').chars().take(64).collect();
    if s.is_empty() { "project".into() } else { s }
}

fn create_project(name: &str, path: &str) -> Option<Value> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > 120 {
        return None;
    }
    let path = if path.trim().is_empty() {
        home().to_string_lossy().into_owned()
    } else {
        path.trim().to_string()
    };
    let conn = rusqlite::Connection::open(projects_path()).ok()?;
    let _ = conn.busy_timeout(std::time::Duration::from_secs(3));
    let base = slugify_project(name);
    let mut slug = base.clone();
    let mut n = 1;
    loop {
        let used: i64 = conn
            .query_row("SELECT COUNT(*) FROM projects WHERE slug = ?1", [&slug], |r| r.get(0))
            .unwrap_or(0);
        if used == 0 {
            break;
        }
        n += 1;
        slug = format!("{}-{}", base, n);
    }
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let now = (nanos / 1_000_000_000) as i64;
    let mut id = format!("p_{:08x}", (nanos as u32) ^ 0x9e3779b9);
    let mut salt = 0u32;
    while conn
        .query_row("SELECT COUNT(*) FROM projects WHERE id = ?1", [&id], |r| r.get::<_, i64>(0))
        .unwrap_or(0) > 0
    {
        salt = salt.wrapping_add(1);
        id = format!("p_{:08x}", (nanos as u32).wrapping_add(salt.wrapping_mul(2654435761)) ^ 0x9e3779b9);
    }
    let ok = conn
        .execute(
            "INSERT INTO projects (id, slug, name, primary_path, created_at, archived) VALUES (?1, ?2, ?3, ?4, ?5, 0)",
            rusqlite::params![&id, &slug, name, &path, now],
        )
        .and_then(|_| {
            conn.execute(
                "INSERT OR IGNORE INTO project_folders (project_id, path, label, is_primary, added_at) VALUES (?1, ?2, NULL, 1, ?3)",
                rusqlite::params![&id, &path, now],
            )
        })
        .is_ok();
    if !ok {
        return None;
    }
    Some(json!({ "id": id, "name": name, "path": path }))
}

fn rename_project(id: &str, name: &str) -> bool {
    let name = name.trim();
    if id.is_empty() || name.is_empty() || name.chars().count() > 120 {
        return false;
    }
    let Ok(conn) = rusqlite::Connection::open(projects_path()) else {
        return false;
    };
    let _ = conn.busy_timeout(std::time::Duration::from_secs(3));
    conn.execute("UPDATE projects SET name = ?1 WHERE id = ?2", rusqlite::params![name, id])
        .map(|n| n > 0)
        .unwrap_or(false)
}

/// Same 12 hues as the chat palette (`SESSION_COLORS` in ui/session-color.js),
/// bright (58% light) and dark (40% light) variants.
fn project_color_ok(color: &str) -> bool {
    color.is_empty()
        || (0..=330).step_by(30).any(|n| {
            color == format!("hsl({n} 68% 58%)") || color == format!("hsl({n} 68% 40%)")
        })
}

fn set_project_color(id: &str, color: &str) -> bool {
    let color = color.trim();
    if id.is_empty() || !project_color_ok(color) {
        return false;
    }
    let Ok(conn) = rusqlite::Connection::open(projects_path()) else {
        return false;
    };
    let _ = conn.busy_timeout(std::time::Duration::from_secs(3));
    conn.execute(
        "UPDATE projects SET color = NULLIF(?1, '') WHERE id = ?2",
        rusqlite::params![color, id],
    )
    .map(|n| n > 0)
    .unwrap_or(false)
}

fn project_path(id: &str) -> Option<String> {
    let conn = rusqlite::Connection::open(projects_path()).ok()?;
    conn.query_row(
        "SELECT COALESCE(primary_path, '') FROM projects WHERE id = ?1",
        [id],
        |r| r.get::<_, String>(0),
    )
    .ok()
    .filter(|p| !p.is_empty())
}

fn git_out(path: &str, args: &[&str]) -> Option<String> {
    let out = Command::new("git")
        .arg("-C")
        .arg(path)
        .args(args)
        .env("GIT_TERMINAL_PROMPT", "0")
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .ok()?;
    if out.status.success() {
        Some(String::from_utf8_lossy(&out.stdout).trim().to_string())
    } else {
        None
    }
}

/// Refuse ref names git would parse as an option; run through git's argv, never a shell.
fn branch_arg_ok(b: &str) -> bool {
    !b.is_empty()
        && !b.starts_with('-')
        && !b.chars().any(|c| c.is_whitespace() || c.is_control())
}

/// Current branch + local branches of a project's primary folder (empty branch = not a repo).
fn branches_json(id: &str) -> String {
    let empty = json!({ "branch": "", "list": [] }).to_string();
    let Some(path) = project_path(id) else {
        return empty;
    };
    let branch = git_out(&path, &["rev-parse", "--abbrev-ref", "HEAD"])
        .filter(|b| b != "HEAD")
        .unwrap_or_default();
    if branch.is_empty() {
        return empty;
    }
    let list: Vec<String> = git_out(
        &path,
        &["for-each-ref", "--format=%(refname:short)", "refs/heads"],
    )
    .map(|s| {
        s.lines()
            .map(|l| l.trim().to_string())
            .filter(|l| !l.is_empty())
            .collect()
    })
    .unwrap_or_default();
    json!({ "branch": branch, "list": list }).to_string()
}

const EMPTY_TREE: &str = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

/// `git -C path ...` stdout, untrimmed; None on non-zero exit.
fn git_run(path: &str, args: &[&str]) -> Option<String> {
    let out = Command::new("git")
        .arg("-C")
        .arg(path)
        .args(args)
        .env("GIT_TERMINAL_PROMPT", "0")
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .ok()?;
    if out.status.success() {
        Some(String::from_utf8_lossy(&out.stdout).into_owned())
    } else {
        None
    }
}

/// HEAD, or the empty tree in a repo with no commits yet (so `git diff` still works).
fn git_base(root: &str) -> &'static str {
    match git_out(root, &["rev-parse", "--verify", "--quiet", "HEAD"]) {
        Some(_) => "HEAD",
        None => EMPTY_TREE,
    }
}

/// Uncommitted changes of a project's repo for the changes view: every modified/new file
/// with its added/removed line counts. `ok:false` when the project is not a git repo.
fn git_changes(id: &str) -> Value {
    match project_path(id) {
        Some(path) => git_changes_at(&path),
        None => json!({ "ok": false }),
    }
}

fn git_changes_at(path: &str) -> Value {
    let no = json!({ "ok": false });
    let Some(root) = git_out(path, &["rev-parse", "--show-toplevel"]).filter(|s| !s.is_empty()) else {
        return no;
    };
    let mut files: Vec<Value> = Vec::new();
    let mut seen = std::collections::HashSet::new();
    let (mut added_total, mut removed_total) = (0u64, 0u64);
    let numstat = git_run(&root, &["diff", "--no-renames", "--numstat", "-z", git_base(&root)])
        .unwrap_or_default();
    for rec in numstat.split('\0') {
        let mut it = rec.splitn(3, '\t');
        let (Some(a), Some(d), Some(p)) = (it.next(), it.next(), it.next()) else { continue };
        if p.is_empty() || !seen.insert(p.to_string()) || files.len() >= FILES_MAX_ENTRIES { continue; }
        let (a, d) = (a.parse::<u64>().unwrap_or(0), d.parse::<u64>().unwrap_or(0));
        added_total += a;
        removed_total += d;
        files.push(json!({ "path": p, "added": a, "removed": d, "untracked": false }));
    }
    let untracked = git_run(&root, &["ls-files", "--others", "--exclude-standard", "-z"]).unwrap_or_default();
    for p in untracked.split('\0').filter(|p| !p.is_empty()) {
        if files.len() >= FILES_MAX_ENTRIES { continue; }
        let full = Path::new(&root).join(p);
        let added = match std::fs::metadata(&full) {
            Ok(m) if m.len() <= MAX_TEXT_READ => {
                std::fs::read_to_string(&full).map(|t| t.lines().count() as u64).unwrap_or(0)
            }
            _ => 0,
        };
        added_total += added;
        files.push(json!({ "path": p, "added": added, "removed": 0, "untracked": true }));
    }
    files.sort_by(|a, b| a["path"].as_str().cmp(&b["path"].as_str()));
    json!({ "ok": true, "root": root, "added": added_total, "removed": removed_total, "files": files })
}

/// Unified patch of one changed file; an untracked file is diffed against /dev/null.
fn git_diff(root: &str, rel: &str, untracked: bool) -> Option<String> {
    if untracked {
        // `git diff --no-index` exits 1 when the files differ
        let out = Command::new("git")
            .arg("-C")
            .arg(root)
            .args(["diff", "--no-index", "--"])
            .arg("/dev/null")
            .arg(rel)
            .env("GIT_TERMINAL_PROMPT", "0")
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .ok()?;
        if out.status.code() == Some(1) || out.status.success() {
            return Some(String::from_utf8_lossy(&out.stdout).into_owned());
        }
        return None;
    }
    git_run(root, &["diff", "--no-renames", git_base(root), "--", rel]).filter(|s| !s.is_empty())
}

fn set_session_project(sid: &str, project: Option<&str>) -> bool {
    let Ok(conn) = rusqlite::Connection::open(hermes_home().join("state.db")) else {
        return false;
    };
    let _ = conn.busy_timeout(std::time::Duration::from_secs(3));
    conn.execute(
        "UPDATE sessions SET project_id = ?1 WHERE id = ?2",
        rusqlite::params![project, sid],
    )
    .map(|n| n > 0)
    .unwrap_or(false)
}

/// Clean a chat title: strip control and invisible characters, collapse whitespace.
/// ZWNJ/ZWJ (U+200C/U+200D) stay — they are ordinary Persian orthography — while
/// the store's own sanitizer drops them; refusing empty and over-long names matches
/// the store's 100-character limit.
fn clean_session_title(raw: &str) -> Result<String, String> {
    let stripped: String = raw
        .chars()
        .filter(|c| {
            let u = *c as u32;
            !c.is_control()
                && !matches!(u, 0x200b | 0x200e | 0x200f | 0x2028..=0x202e | 0x2060..=0x2069 | 0xfeff | 0xfff9..=0xfffc)
        })
        .collect();
    let cleaned = stripped.split_whitespace().collect::<Vec<_>>().join(" ");
    if cleaned.is_empty() {
        return Err("empty".into());
    }
    if cleaned.chars().count() > 100 {
        return Err("too_long".into());
    }
    Ok(cleaned)
}

/// Rename a conversation with user provenance (`title_source = 'user'`, so the
/// auto-titler never overwrites it). Same rules as `hermes sessions rename`
/// (clean, ≤100 chars, unique) but written straight to state.db like the archive /
/// project helpers, because the CLI takes seconds to boot and the sidebar should
/// follow the Enter key at once.
fn rename_session(sid: &str, raw: &str) -> Result<String, String> {
    let title = clean_session_title(raw)?;
    let Ok(conn) = rusqlite::Connection::open(hermes_home().join("state.db")) else {
        return Err("failed".into());
    };
    let _ = conn.busy_timeout(std::time::Duration::from_secs(3));
    let row = conn.query_row(
        "SELECT COALESCE(title, ''), COALESCE(hidden, 0) FROM sessions WHERE id = ?1",
        rusqlite::params![sid],
        |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)),
    );
    let Ok((old, hidden)) = row else {
        return Err("not_found".into());
    };
    // The bot's canonical chat is resolved by its exact name; renaming it orphans it.
    if old == "Bot Chat" && hidden != 0 {
        return Err("bot".into());
    }
    // `sessions.title` is UNIQUE: check first so a clash reports as "taken".
    let clash: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM sessions WHERE title = ?1 AND id != ?2",
            rusqlite::params![title, sid],
            |r| r.get(0),
        )
        .unwrap_or(0);
    if clash > 0 {
        return Err("taken".into());
    }
    match conn.execute(
        "UPDATE sessions SET title = ?1, title_source = 'user' WHERE id = ?2",
        rusqlite::params![title, sid],
    ) {
        Ok(n) if n > 0 => Ok(title),
        Ok(_) => Err("not_found".into()),
        Err(rusqlite::Error::SqliteFailure(e, _))
            if e.code == rusqlite::ErrorCode::ConstraintViolation =>
        {
            Err("taken".into())
        }
        Err(_) => Err("failed".into()),
    }
}

/// Soft-hide / restore a conversation (state.db `sessions.archived`).
fn set_session_archived(sid: &str, archived: bool) -> bool {
    let Ok(conn) = rusqlite::Connection::open(hermes_home().join("state.db")) else {
        return false;
    };
    let _ = conn.busy_timeout(std::time::Duration::from_secs(3));
    conn.execute(
        "UPDATE sessions SET archived = ?1 WHERE id = ?2",
        rusqlite::params![if archived { 1i64 } else { 0i64 }, sid],
    )
    .map(|n| n > 0)
    .unwrap_or(false)
}

fn drafts_path() -> PathBuf {
    home().join(".cache/hermes-lite/drafts.json")
}

fn load_drafts() -> Value {
    std::fs::read_to_string(drafts_path())
        .ok()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok())
        .filter(|v| v.is_object())
        .unwrap_or_else(|| json!({}))
}

fn save_drafts(drafts: &Value) {
    if !drafts.is_object() {
        return;
    }
    let path = drafts_path();
    if let Some(dir) = path.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    let _ = std::fs::write(path, drafts.to_string());
}

fn folders_from_config(cfg: &Value) -> Vec<String> {
    cfg["launcherFolders"]
        .as_array()
        .map(|a| {
            a.iter()
                .filter_map(|v| v.as_str())
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .collect()
        })
        .unwrap_or_default()
}

fn save_config(cfg: &Value) {
    let path = config_path();
    if let Some(dir) = path.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    if let Ok(text) = serde_json::to_string_pretty(cfg) {
        let _ = std::fs::write(path, text);
    }
}

fn geometry_path() -> PathBuf {
    home().join(".config/hermes-lite/window.json")
}

/// True when the custom 36px titlebar (the only place to drag the undecorated window)
/// lands inside a currently connected monitor.
fn geometry_visible(x: i32, y: i32, w: i32) -> bool {
    use windows::Win32::Foundation::RECT;
    use windows::Win32::Graphics::Gdi::{MonitorFromRect, MONITOR_DEFAULTTONULL};
    let r = RECT {
        left: x + w / 2,
        top: y + 18,
        right: x + w / 2 + 1,
        bottom: y + 19,
    };
    let mon = unsafe { MonitorFromRect(&r, MONITOR_DEFAULTTONULL) };
    !mon.is_invalid()
}

fn save_geometry(w: &winui::AppWin) {
    // shortcut: only the restored (unmaximized) rectangle is kept; maximized state is not restored.
    use windows::Win32::Foundation::RECT;
    use windows::Win32::UI::WindowsAndMessaging::GetWindowRect;
    if w.is_maximized() || w.is_minimized() {
        return;
    }
    let mut r = RECT::default();
    if unsafe { GetWindowRect(w.hwnd(), &mut r) }.is_err() {
        return;
    }
    let (x, y) = (r.left, r.top);
    let (ww, hh) = (r.right - r.left, r.bottom - r.top);
    if ww < 400 || hh < 300 {
        return;
    }
    let path = geometry_path();
    if let Some(dir) = path.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    let _ = std::fs::write(path, json!({"x": x, "y": y, "w": ww, "h": hh}).to_string());
}

fn font_families() -> Vec<String> {
    platform::font_families()
}

fn mono_font_families() -> Vec<String> {
    platform::mono_font_families()
}

fn clip(s: &str, max: usize) -> String {
    if s.chars().count() <= max {
        s.to_string()
    } else {
        s.chars().take(max).collect::<String>() + "…"
    }
}

/// Last `limit` message rows (ascending) for the fast DB-backed history view.
fn tail_rows(sid: &str, before: Option<i64>, after: Option<i64>, limit: i64) -> Value {
    tail_rows_at(&hermes_home().join("state.db"), sid, before, after, limit)
}

/// Last `limit` message rows (ascending) for the fast DB-backed history view, read from `db`.
fn tail_rows_at(db: &std::path::Path, sid: &str, before: Option<i64>, after: Option<i64>, limit: i64) -> Value {
    let conn = match rusqlite::Connection::open(db) {
        Ok(c) => c,
        Err(_) => return json!({ "rows": [], "before": null }),
    };
    let limit = if (1..=200).contains(&limit) { limit } else { 24 };
    let sql = if after.is_some() {
        "SELECT id, role, COALESCE(content, ''), COALESCE(tool_calls, ''), COALESCE(tool_name, ''),
                COALESCE(tool_call_id, ''), COALESCE(reasoning, ''), COALESCE(reasoning_content, '')
         FROM messages WHERE session_id = ?1 AND id > ?2
         ORDER BY id ASC LIMIT ?3"
    } else {
        "SELECT id, role, COALESCE(content, ''), COALESCE(tool_calls, ''), COALESCE(tool_name, ''),
                COALESCE(tool_call_id, ''), COALESCE(reasoning, ''), COALESCE(reasoning_content, '')
         FROM messages WHERE session_id = ?1 AND (?2 IS NULL OR id < ?2)
         ORDER BY id DESC LIMIT ?3"
    };
    let mut stmt = match conn.prepare(sql) {
        Ok(s) => s,
        Err(_) => return json!({ "rows": [], "before": null }),
    };
    let key = if after.is_some() { after } else { before };
    let mut rows: Vec<Value> = stmt
        .query_map(rusqlite::params![sid, key, limit], |r| {
            let reasoning: String = r.get(6)?;
            let reasoning_content: String = r.get(7)?;
            Ok(json!({
                "id": r.get::<_, i64>(0)?,
                "role": r.get::<_, String>(1)?,
                "content": r.get::<_, String>(2)?,
                "tool_calls": r.get::<_, String>(3)?,
                "tool_name": r.get::<_, String>(4)?,
                "tool_call_id": r.get::<_, String>(5)?,
                "reasoning": if reasoning.is_empty() { reasoning_content } else { reasoning },
            }))
        })
        .map(|it| it.filter_map(|r| r.ok()).collect())
        .unwrap_or_default();
    let before = rows.iter().filter_map(|r| r["id"].as_i64()).min();
    if after.is_none() {
        rows.reverse();
    }
    json!({ "rows": rows, "before": before })
}

/// Index of a session's user prompts (id + short preview) for the jump rail.
fn user_rows(sid: &str) -> Value {
    let Ok(conn) = rusqlite::Connection::open(hermes_home().join("state.db")) else {
        return json!([]);
    };
    let _ = conn.busy_timeout(Duration::from_secs(3));
    let Ok(mut stmt) = conn.prepare(
        "SELECT id, COALESCE(content, '') FROM messages
         WHERE session_id = ?1 AND role = 'user' AND content IS NOT NULL AND content != ''
         ORDER BY id ASC",
    ) else {
        return json!([]);
    };
    let rows: Vec<Value> = stmt
        .query_map(rusqlite::params![sid], |r| {
            Ok(json!({
                "id": r.get::<_, i64>(0)?,
                "text": clip(&r.get::<_, String>(1)?, 200),
            }))
        })
        .map(|it| it.filter_map(|r| r.ok()).collect())
        .unwrap_or_default();
    json!(rows)
}

/// Escape a query for a SQL LIKE pattern used with `ESCAPE '\'`.
fn like_pattern(q: &str) -> String {
    let mut s = String::with_capacity(q.len() + 2);
    s.push('%');
    for c in q.chars() {
        if matches!(c, '\\' | '%' | '_') {
            s.push('\\');
        }
        s.push(c);
    }
    s.push('%');
    s
}

/// One-line excerpt around the first match of `q` in `content`.
fn search_snippet(content: &str, q: &str, max: usize) -> String {
    let flat = content.split_whitespace().collect::<Vec<_>>().join(" ");
    let chars: Vec<char> = flat.chars().collect();
    let needle: Vec<char> = q.chars().collect();
    let at = if needle.is_empty() || needle.len() > chars.len() {
        0
    } else {
        chars
            .windows(needle.len())
            .position(|w| w.iter().zip(&needle).all(|(a, b)| a.eq_ignore_ascii_case(b)))
            .unwrap_or(0)
    };
    let start = at.saturating_sub(max / 3);
    let end = (start + max.max(needle.len() + 8)).min(chars.len());
    let mut out = String::new();
    if start > 0 {
        out.push('…');
    }
    out.extend(&chars[start..end]);
    if end < chars.len() {
        out.push('…');
    }
    out
}

/// Full-text search over chat messages, archived conversations included, newest first.
fn search_messages(q: &str, limit: i64) -> Value {
    let q = q.trim();
    if q.is_empty() {
        return json!([]);
    }
    let Ok(conn) = rusqlite::Connection::open(hermes_home().join("state.db")) else {
        return json!([]);
    };
    let _ = conn.busy_timeout(Duration::from_secs(3));
    let limit = if (1..=100).contains(&limit) { limit } else { 50 };
    let Ok(mut stmt) = conn.prepare(
        "SELECT m.id, m.session_id, m.role, COALESCE(m.content, ''), CAST(m.timestamp AS INTEGER),
                COALESCE(s.title, ''), COALESCE(s.archived, 0)
         FROM messages m JOIN sessions s ON s.id = m.session_id
         WHERE m.role IN ('user', 'assistant') AND m.content IS NOT NULL AND m.content != ''
           AND m.content LIKE ?1 ESCAPE '\\'
           AND COALESCE(s.message_count, 0) > 0 AND COALESCE(s.hidden, 0) = 0
           AND s.source NOT LIKE 'cron%'
         ORDER BY m.timestamp DESC, m.id DESC LIMIT ?2",
    ) else {
        return json!([]);
    };
    let rows: Vec<Value> = stmt
        .query_map(rusqlite::params![like_pattern(q), limit], |r| {
            let content: String = r.get(3)?;
            Ok(json!({
                "id": r.get::<_, i64>(0)?,
                "sid": r.get::<_, String>(1)?,
                "role": r.get::<_, String>(2)?,
                "at": r.get::<_, i64>(4)?,
                "title": r.get::<_, String>(5)?,
                "archived": r.get::<_, i64>(6)? != 0,
                "snippet": search_snippet(&content, q, 140),
            }))
        })
        .map(|it| it.filter_map(|r| r.ok()).collect())
        .unwrap_or_default();
    Value::Array(rows)
}

/// Sessions currently running a turn, per the turn-lease table the agent writes while a turn runs
/// (covers turns started by any client, including ACP turns whose client window was restarted).
fn busy_sessions(conn: &rusqlite::Connection) -> BTreeSet<String> {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs_f64())
        .unwrap_or(0.0);
    let mut out = BTreeSet::new();
    if let Ok(mut stmt) = conn.prepare("SELECT conversation_id FROM session_turn_leases WHERE expires_at > ?1") {
        if let Ok(rows) = stmt.query_map([now], |r| r.get::<_, String>(0)) {
            out.extend(rows.flatten());
        }
    }
    out
}

/// Sidebar chats: every real, non-archived session of the active Hermes profile.
fn sessions() -> Value {
    let db = hermes_home().join("state.db");
    let conn = match rusqlite::Connection::open(&db) {
        Ok(c) => c,
        Err(_) => return json!([]),
    };
    let mut stmt = match conn.prepare(
        "SELECT id, COALESCE(NULLIF(title, ''), 'New chat'), COALESCE(cwd, ''),
                CAST(COALESCE(last_activity_at, started_at) AS INTEGER), COALESCE(archived, 0),
                COALESCE(project_id, '')
         FROM sessions
         WHERE message_count > 0 AND hidden = 0 AND source NOT LIKE 'cron%'
         ORDER BY COALESCE(archived, 0) ASC, COALESCE(last_activity_at, started_at) DESC LIMIT 300",
    ) {
        Ok(s) => s,
        Err(_) => return json!([]),
    };
    let busy = busy_sessions(&conn);
    let rows: Vec<Value> = stmt
        .query_map([], |r| {
            let id: String = r.get(0)?;
            Ok(json!({
                "busy": busy.contains(&id),
                "id": id,
                "title": r.get::<_, String>(1)?,
                "cwd": r.get::<_, String>(2)?,
                "at": r.get::<_, i64>(3)?,
                "archived": r.get::<_, i64>(4)? != 0,
                "project": r.get::<_, String>(5)?,
            }))
        })
        .map(|it| it.filter_map(|r| r.ok()).collect())
        .unwrap_or_default();
    Value::Array(rows)
}

fn mime_for(path: &str) -> &'static str {
    match path.rsplit('.').next().unwrap_or("").to_ascii_lowercase().as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "bmp" => "image/bmp",
        "svg" => "image/svg+xml",
        _ => "application/octet-stream",
    }
}

fn preview_sock_path() -> PathBuf {
    home().join(".cache/hermes-lite/preview.sock")
}

/// File holding the localhost TCP port of the preview bridge (Windows has no unix sockets
/// in the Python shim, so the shim reads the port from here).
fn preview_port_path() -> PathBuf {
    home().join(".cache/hermes-lite/preview.port")
}

fn preview_mcp_path() -> PathBuf {
    home().join(".local/share/hermes-lite/preview_mcp.py")
}

/// Write the MCP shim (when changed) and return the ACP session/new server spec for it.
fn preview_mcp_spec() -> Value {
    let mcp = preview_mcp_path();
    if let Some(dir) = mcp.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    if std::fs::read_to_string(&mcp).ok().as_deref() != Some(PREVIEW_MCP) {
        let _ = std::fs::write(&mcp, PREVIEW_MCP);
    }
    if let Some(dir) = preview_port_path().parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    json!({
        "name": "preview",
        "command": "python",
        "args": [mcp.to_string_lossy()],
        "env": [
            { "name": "HERMES_LITE_PREVIEW_PORT_FILE", "value": preview_port_path().to_string_lossy() },
            { "name": "HERMES_LITE_PREVIEW_SOCK", "value": preview_sock_path().to_string_lossy() },
        ],
    })
}

/// TCP server on 127.0.0.1 -> UI loop: the preview MCP shim talks to us here.
fn start_preview_bridge(tx: mpsc::Sender<(Value, mpsc::Sender<String>)>) {
    let port_file = preview_port_path();
    if let Some(dir) = port_file.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    let Ok(listener) = TcpListener::bind("127.0.0.1:0") else { return };
    let Ok(addr) = listener.local_addr() else { return };
    let tmp = port_file.with_extension("port.tmp");
    let _ = std::fs::write(&tmp, addr.port().to_string());
    let _ = std::fs::rename(&tmp, &port_file);
    std::thread::spawn(move || {
        for conn in listener.incoming() {
            let Ok(stream) = conn else { continue };
            let tx = tx.clone();
            std::thread::spawn(move || {
                let Ok(mut reader) = stream.try_clone().map(BufReader::new) else { return };
                let mut line = String::new();
                if reader.read_line(&mut line).is_err() || line.trim().is_empty() {
                    return;
                }
                let Ok(req) = serde_json::from_str::<Value>(line.trim()) else { return };
                let (rtx, rrx) = mpsc::channel::<String>();
                if tx.send((req, rtx)).is_err() {
                    return;
                }
                let resp = rrx.recv_timeout(Duration::from_secs(60)).unwrap_or_else(|_| {
                    json!({ "ok": false, "error": "hermes-lite preview did not answer in time" }).to_string()
                });
                let mut out = stream;
                let _ = writeln!(out, "{}", resp);
                let _ = out.flush();
            });
        }
    });
}

// ---------- music-wave overlay: default-sink monitor -> 28 band levels for the UI ----------
const FX_BANDS: usize = 28;
const FX_RATE: u32 = 16000;
const FX_CHUNK: usize = 1024;

static FX_AUDIO_FLAG: Mutex<Option<Arc<AtomicBool>>> = Mutex::new(None);

fn fx_audio_stop() {
    if let Ok(mut g) = FX_AUDIO_FLAG.lock() {
        if let Some(f) = g.take() {
            f.store(true, Ordering::Relaxed);
        }
    }
}

/// Per-band level (0..1) for FX_BANDS log-spaced bands of an s16 mono chunk (Goertzel).
fn fx_band_levels(samples: &[i16]) -> [f32; FX_BANDS] {
    let n = samples.len() as f32;
    let mut out = [0f32; FX_BANDS];
    for (b, slot) in out.iter_mut().enumerate() {
        let f0 = 60.0 * (6800.0f32 / 60.0).powf(b as f32 / (FX_BANDS - 1) as f32);
        let w = 2.0 * std::f32::consts::PI * f0 / FX_RATE as f32;
        let coeff = 2.0 * w.cos();
        let (mut s1, mut s2) = (0f32, 0f32);
        for &x in samples {
            let s = x as f32 / 32768.0 + coeff * s1 - s2;
            s2 = s1;
            s1 = s;
        }
        let power = (s1 * s1 + s2 * s2 - coeff * s1 * s2).max(0.0);
        let amp = power.sqrt() * 2.0 / n;
        let db = 20.0 * (amp + 1e-6).log10();
        *slot = ((db + 52.0) / 44.0).clamp(0.0, 1.0);
    }
    out
}

fn fx_audio_start(js_tx: mpsc::Sender<String>) {
    fx_audio_stop();
    let flag = Arc::new(AtomicBool::new(false));
    if let Ok(mut g) = FX_AUDIO_FLAG.lock() {
        *g = Some(flag.clone());
    }
    std::thread::spawn(move || {
        // Windows: the default microphone stands in for the Linux default-sink monitor.
        let Some(mut out) = audio::start_mic_reader() else {
            let _ = js_tx.send("window.__fxBands && window.__fxBands([])".into());
            return;
        };
        let mut buf = vec![0u8; FX_CHUNK * 2];
        let mut smooth = [0f32; FX_BANDS];
        while !flag.load(Ordering::Relaxed) {
            if out.read_exact(&mut buf).is_err() {
                break;
            }
            let samples: Vec<i16> = buf
                .chunks_exact(2)
                .map(|c| i16::from_le_bytes([c[0], c[1]]))
                .collect();
            let rms = (samples
                .iter()
                .map(|&s| {
                    let v = s as f32 / 32768.0;
                    v * v
                })
                .sum::<f32>()
                / samples.len().max(1) as f32)
                .sqrt();
            let vals = fx_band_levels(&samples);
            for b in 0..FX_BANDS {
                let v = if rms < 0.003 { 0.0 } else { vals[b] };
                smooth[b] = if v > smooth[b] {
                    smooth[b] * 0.35 + v * 0.65
                } else {
                    smooth[b] * 0.82 + v * 0.18
                };
            }
            let arr: Vec<String> = smooth.iter().map(|v| format!("{:.3}", v)).collect();
            let js = format!("window.__fxBands && window.__fxBands([{}])", arr.join(","));
            if js_tx.send(js).is_err() {
                break;
            }
        }
        audio::mic_reader_stop(out);
    });
}

/// Bare address typed by the user -> absolute URL (same rules as preview_mcp.py's normalize_target).
fn normalize_url(raw: &str) -> String {
    let v = raw.trim();
    let low = v.to_lowercase();
    let b = v.as_bytes();
    let is_win_path = b.len() >= 3 && b[0].is_ascii_alphabetic() && b[1] == b':' && (b[2] == b'\\' || b[2] == b'/');
    if low.starts_with("http://") || low.starts_with("https://") || low.starts_with("file://") || low.starts_with("about:") {
        v.to_string()
    } else if is_win_path {
        platform::file_url(v)
    } else if v.starts_with('/') || v.starts_with("~/") || v.starts_with("~\\") {
        let p = match v.strip_prefix("~/").or_else(|| v.strip_prefix("~\\")) {
            Some(rest) => home().join(rest),
            None => PathBuf::from(v),
        };
        platform::file_url(&p.to_string_lossy())
    } else if low.starts_with("localhost") || low.starts_with("127.0.0.1") || low.starts_with("0.0.0.0") {
        format!("http://{v}")
    } else if v.contains('.') && !v.contains(' ') {
        format!("https://{v}")
    } else {
        let engine = load_config()["searchEngine"].as_str().unwrap_or("google").to_string();
        search_url(v, &engine)
    }
}

const SEARCH_ENGINES: [(&str, &str); 5] = [
    ("google", "https://www.google.com/search?q="),
    ("duckduckgo", "https://duckduckgo.com/?q="),
    ("bing", "https://www.bing.com/search?q="),
    ("brave", "https://search.brave.com/search?q="),
    ("yandex", "https://yandex.com/search/?text="),
];

fn search_url(query: &str, engine: &str) -> String {
    let base = SEARCH_ENGINES
        .iter()
        .find(|(k, _)| *k == engine)
        .map(|(_, u)| *u)
        .unwrap_or(SEARCH_ENGINES[0].1);
    format!("{base}{}", launcher::percent_encode(query))
}

/// A preview page may only speak about its OWN host: `window.ipc` is reachable from every
/// page, so the host it claims is untrusted input and must match the tab's real URL.
fn ipc_host_trusted(tab_host: &str, claimed: &str) -> bool {
    if tab_host.is_empty() || claimed.is_empty() { return false; }
    url_host(&format!("https://{}", claimed)) == tab_host
}

/// Favicon URLs a page may report: a plain image URL or an inline image, nothing else.
fn ipc_icon_ok(href: &str) -> bool {
    let h = href.trim();
    if h.starts_with("data:image/") { return true; }
    matches!(h.split(':').next().unwrap_or("").to_ascii_lowercase().as_str(), "http" | "https")
}

/// Number of downloads currently in flight (mirrored into the preview state payload).
static ACTIVE_DOWNLOADS: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);

const FILES_MAX_ENTRIES: usize = 500;

/// Directory listing for the preview pane's file browser (read-only). Hidden entries stay
/// out unless `hidden`; symlinks are flagged and resolved (so a linked folder navigates).
fn files_listing(path: &str, hidden: bool) -> Value {
    let p = if path.is_empty() { home() } else { PathBuf::from(path) };
    let dir = std::fs::canonicalize(&p).unwrap_or(p);
    let rd = match std::fs::read_dir(&dir) {
        Ok(rd) => rd,
        Err(_) => return json!({ "ok": false, "error": "cannot read this folder" }),
    };
    let mut entries: Vec<(bool, String, u64, Option<String>, bool)> = Vec::new();
    let mut truncated = false;
    for e in rd.flatten() {
        let name = e.file_name().to_string_lossy().into_owned();
        if !hidden && name.starts_with('.') { continue; }
        let is_link = e.file_type().map(|t| t.is_symlink()).unwrap_or(false);
        let meta = std::fs::metadata(e.path()).ok();
        let is_dir = meta.as_ref().map(|m| m.is_dir()).unwrap_or(false);
        let size = if is_dir { 0 } else { meta.as_ref().map(|m| m.len()).unwrap_or(0) };
        let link = if is_link {
            Some(std::fs::read_link(e.path()).map(|t| t.to_string_lossy().into_owned()).unwrap_or_default())
        } else {
            None
        };
        entries.push((is_dir, name, size, link, is_link && meta.is_none()));
    }
    entries.sort_by_key(|(is_dir, name, ..)| (!*is_dir, name.to_lowercase()));
    if entries.len() > FILES_MAX_ENTRIES {
        entries.truncate(FILES_MAX_ENTRIES);
        truncated = true;
    }
    let list: Vec<Value> = entries.into_iter()
        .map(|(dir, name, size, link, broken)| {
            let mut v = json!({ "name": name, "dir": dir, "size": size, "symlink": link.is_some(), "broken": broken });
            if let Some(t) = link {
                v["link"] = json!(t);
            }
            v
        })
        .collect();
    let parent = dir.parent().map(|p| p.to_string_lossy().into_owned());
    json!({
        "ok": true,
        "path": dir.to_string_lossy(),
        "parent": parent,
        "entries": list,
        "truncated": truncated,
    })
}

/// Reserve/restore the left strip of the chat UI (below its titlebar) for the overlaid pane.
/// Plain downloads land in ~/Downloads under a path-safe, de-duplicated name.
fn download_dest(suggested: &str) -> PathBuf {
    let base = suggested.rsplit(|c| c == '/' || c == '\\').next().unwrap_or("").trim().trim_start_matches('.');
    let name = if base.is_empty() { "download".to_string() } else { base.to_string() };
    let dir = home().join("Downloads");
    let _ = std::fs::create_dir_all(&dir);
    let (stem, ext) = match name.rfind('.') {
        Some(i) if i > 0 => (name[..i].to_string(), name[i..].to_string()),
        _ => (name.clone(), String::new()),
    };
    let mut cand = dir.join(&name);
    let mut n = 1;
    while cand.exists() {
        cand = dir.join(format!("{stem} ({n}){ext}"));
        n += 1;
    }
    cand
}

/// Record a download that just started so the downloads panel can list and cancel it.
fn download_record_started(url: &str, path: &std::path::Path) -> u64 {
    let mut entries = pv_data::downloads_load();
    let id = entries.iter().filter_map(|e| e["id"].as_u64()).max().unwrap_or(0) + 1;
    let filename = path.file_name().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
    let ts = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    pv_data::downloads_insert(&mut entries, json!({
        "id": id, "url": url, "filename": filename, "path": path.to_string_lossy(),
        "total": 0, "received": 0, "progress": 0, "state": "active", "error": "", "ts": ts,
    }));
    pv_data::downloads_save(&entries);
    ACTIVE_DOWNLOADS.fetch_add(1, Ordering::Relaxed);
    id
}

/// Mark the active download matching this url+path as finished (or failed).
fn download_record_finished(url: &str, path: &std::path::Path, ok: bool) {
    let mut entries = pv_data::downloads_load();
    let pstr = path.to_string_lossy().into_owned();
    let total = std::fs::metadata(path).map(|m| m.len()).unwrap_or(0);
    let mut hit = false;
    for e in entries.iter_mut() {
        let is_active = e["state"].as_str() == Some("active");
        if !is_active {
            continue;
        }
        let same = e["url"].as_str() == Some(url) && e["path"].as_str() == Some(pstr.as_str());
        let same_url = e["url"].as_str() == Some(url);
        if same || (!hit && same_url) {
            e["state"] = json!(if ok { "done" } else { "failed" });
            if ok {
                e["total"] = json!(total);
                e["received"] = json!(total);
                e["progress"] = json!(100);
            } else {
                e["error"] = json!("failed");
            }
            hit = true;
            if same { break; }
        }
    }
    pv_data::downloads_save(&entries);
    let cur = ACTIVE_DOWNLOADS.load(Ordering::Relaxed);
    ACTIVE_DOWNLOADS.store(cur.saturating_sub(1), Ordering::Relaxed);
}

/// `window.__pvHistoryPage(id, {page,limit,total,items:[{...,favicon}]})` reply for the history panel.
fn history_page_js(id: u64, query: &str, page: usize, limit: usize) -> String {
    let mut data = browser_db::history_page(query, page, limit);
    let favs = pv_data::favicons_load();
    if let Some(items) = data["items"].as_array_mut() {
        for it in items {
            let u = it["url"].as_str().unwrap_or("");
            it["favicon"] = json!(favs.get(&url_host(u)).cloned().unwrap_or_default());
        }
    }
    format!("window.__pvHistoryPage && window.__pvHistoryPage({id}, {})",
        serde_json::to_string(&data).unwrap_or_else(|_| "null".into()))
}

/// Injected into each loaded page: installs the login-capture listener once, auto-fills when
/// a single login matches, or shows an in-page account picker dropdown for multiple accounts.
fn cred_script(creds: &[Value]) -> String {
    let list_js = serde_json::to_string(
        &creds
            .iter()
            .map(|c| json!({ "u": c["username"].as_str().unwrap_or(""), "p": c["password"].as_str().unwrap_or("") }))
            .collect::<Vec<_>>(),
    )
    .unwrap_or_else(|_| "[]".into());
    format!(r#"(function(){{
  const list = {list};
  const vis = (e) => e && e.offsetParent !== null;
  const pwField = () => [...document.querySelectorAll('input[type=password]')].find(vis) || null;
  const userField = (pw) => {{
    const form = pw.form || pw.closest('form') || document;
    return form.querySelector('input[type=email],input[type=text],input[name*=user i],input[name*=email i],input[name*=login i],input[autocomplete=username]')
      || [...form.querySelectorAll('input:not([type=password]):not([type=hidden])')].find(vis) || null;
  }};
  const setVal = (el, v) => {{
    if (!el) return;
    const d = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
    if (d && d.set) d.set.call(el, v); else el.value = v;
    el.dispatchEvent(new Event('input', {{ bubbles: true }}));
    el.dispatchEvent(new Event('change', {{ bubbles: true }}));
  }};
  if (!window.__hlCredInit) {{
    window.__hlCredInit = true;
    const send = () => {{
      const pw = pwField(); if (!pw || !pw.value) return;
      const un = userField(pw);
      window.ipc && window.ipc.postMessage(JSON.stringify({{ cmd: 'cred_found', host: location.hostname, username: un ? un.value : '', password: pw.value }}));
    }};
    document.addEventListener('submit', send, true);
    document.addEventListener('keydown', (e) => {{ if (e.key === 'Enter' && e.target && e.target.type === 'password') send(); }}, true);
    document.addEventListener('click', (e) => {{
      const b = e.target && e.target.closest && e.target.closest('button,input[type=submit]');
      const f = b && b.closest('form');
      if (f && [...f.querySelectorAll('input[type=password]')].some(vis)) send();
    }}, true);
  }}
  if (!window.__hlIcon) {{
    window.__hlIcon = true;
    const link = [...document.querySelectorAll('link[rel]')].find(l => /(^| )icon( |$)/i.test(l.rel) && !/apple/i.test(l.rel) && l.href)
      || document.querySelector('link[rel="apple-touch-icon"]');
    const href = link && link.href ? link.href : location.origin + '/favicon.ico';
    window.ipc && window.ipc.postMessage(JSON.stringify({{ cmd: 'icon', host: location.hostname, href: href }}));
  }}
  if (list.length === 1) {{
    const c = list[0];
    const pw = pwField();
    if (pw && !pw.value) {{
      const un = userField(pw);
      if (un && !un.value) setVal(un, c.u);
      setVal(pw, c.p);
    }}
  }} else if (list.length > 1) {{
    const hidePicker = () => {{ const old = document.getElementById('__hl_acct_picker'); if (old) old.remove(); }};
    const showPicker = (anchor) => {{
      const pw = pwField();
      if (!pw) return;
      const un = userField(pw);
      hidePicker();
      const r = anchor.getBoundingClientRect();
      const dark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
      const box = document.createElement('div');
      box.id = '__hl_acct_picker';
      box.style.cssText = 'position:fixed;z-index:2147483647;min-width:' + Math.max(180, Math.round(r.width)) + 'px;'
        + 'left:' + Math.max(4, Math.round(r.left)) + 'px;top:' + Math.round(r.bottom + 4) + 'px;'
        + 'border-radius:8px;padding:4px;box-shadow:0 6px 24px rgba(0,0,0,.22);font:13px/1.4 system-ui,sans-serif;'
        + 'background:' + (dark ? '#2b2d30' : '#fff') + ';color:' + (dark ? '#e8eaed' : '#1f1f1f') + ';'
        + 'border:1px solid ' + (dark ? '#444' : '#dadce0') + ';';
      for (const acc of list) {{
        const row = document.createElement('div');
        row.textContent = acc.u || '(account)';
        row.style.cssText = 'padding:6px 10px;border-radius:6px;cursor:pointer;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;';
        row.onmouseenter = () => {{ row.style.background = dark ? '#3c4043' : '#f1f3f4'; }};
        row.onmouseleave = () => {{ row.style.background = 'transparent'; }};
        row.onmousedown = (ev) => {{
          ev.preventDefault();
          if (un) setVal(un, acc.u);
          setVal(pw, acc.p);
          hidePicker();
        }};
        box.appendChild(row);
      }}
      document.documentElement.appendChild(box);
    }};
    const pw = pwField();
    if (pw) {{
      const un = userField(pw);
      [pw, un].filter(Boolean).forEach((el) => {{
        if (el.__hlPickBound) return;
        el.__hlPickBound = true;
        el.addEventListener('focus', () => showPicker(el));
        el.addEventListener('click', () => showPicker(el));
        el.addEventListener('blur', () => setTimeout(hidePicker, 160));
      }});
    }}
  }}
}})();"#, list = list_js)
}

/// JSON string literal for safe JS embedding.
fn js_str(v: &str) -> String {
    serde_json::to_string(v).unwrap_or_else(|_| "\"\"".into())
}

fn set_chat_preview_space(view: &wry::WebView, open: bool, width: i32) {
    let _ = view.evaluate_script(&format!(
        "window.__previewSpace && window.__previewSpace({open}, {width})"
    ));
}

fn png_size(png: &[u8]) -> (u32, u32) {
    // PNG IHDR: width and height are big-endian u32 at offsets 16 and 20.
    if png.len() < 24 {
        return (0, 0);
    }
    let be = |i: usize| u32::from_be_bytes([png[i], png[i + 1], png[i + 2], png[i + 3]]);
    (be(16), be(20))
}

fn wrap_js_result(out: &str) -> String {
    match serde_json::from_str::<Value>(out.trim()) {
        Ok(v) => json!({ "ok": true, "result": v }).to_string(),
        Err(_) => json!({ "ok": false, "error": "the preview page did not answer (no page loaded?)" }).to_string(),
    }
}

fn read_result_json(out: &str, start: usize, count: usize) -> String {
    let Ok(v) = serde_json::from_str::<Value>(out.trim()) else {
        return json!({ "ok": false, "error": "the preview page did not answer (no page loaded?)" }).to_string();
    };
    let text = v["text"].as_str().unwrap_or("");
    let total = text.chars().count();
    let start = start.min(total);
    let body: String = text.chars().skip(start).take(count).collect();
    let end = start + body.chars().count();
    json!({ "ok": true, "result": {
        "kind": "browser",
        "url": v["url"].as_str().unwrap_or(""),
        "title": v["title"].as_str().unwrap_or(""),
        "text": body, "start": start, "end": end, "total_chars": total,
    }}).to_string()
}

static EVAL_SEQ: AtomicU64 = AtomicU64::new(1);

/// One `drive_preview action=script` waiting for the page to publish `window.__hlEvals[id]`.
struct EvalWait {
    id: String,
    tab: u64,
    reply: mpsc::Sender<String>,
    deadline: std::time::Instant,
}

/// One browser tab in the preview pane (its own WebView2 child window inside the main
/// window). `kind` is "web" or a built-in panel ("files", "git") whose UI lives in the
/// chat webview: the child webview stays hidden for those and they never navigate it.
struct PvTab {
    id: u64,
    kind: &'static str,
    private: bool,
    pinned: Cell<bool>,
    view: Option<wry::WebView>,
    url: Rc<RefCell<String>>,
    title: Rc<RefCell<String>>,
    /// Load phase shown in the chrome: "" | "connecting" | "loading" | "failed".
    status: Rc<RefCell<String>>,
    /// PNG data URL / icon URL of the page favicon.
    favicon: Rc<RefCell<String>>,
    /// Currently hovered link URI, for the bottom-left preview pill.
    hover_url: Rc<RefCell<String>>,
    /// Find-in-page match counters for this tab.
    find_total: Rc<Cell<u32>>,
    find_idx: Rc<Cell<u32>>,
    /// True for lazily restored tabs that have not yet loaded their URL.
    unloaded: Cell<bool>,
    /// Page zoom factor (1.0 = 100%).
    zoom: Cell<f64>,
    /// Muted audio (best effort: media elements muted through injected JS).
    muted: Cell<bool>,
    /// Browser container id (0 = no container; always 0 for private and built-in panels).
    container: u64,
    /// Tab group id (0 = no group; always 0 for private and pinned tabs).
    group: u64,
}

#[derive(Clone, Debug, PartialEq)]
struct PvGroup {
    id: u64,
    name: String,
    color: String,
    collapsed: bool,
}

struct PvState {
    tabs: Vec<PvTab>,
    active: u64,
    next_id: u64,
    width: i32,
    open: bool,
    /// RTL UI (Persian): the pane sits on the left, like the GTK overlay did; LTR: right edge.
    rtl: bool,
    /// True while the docked browser fills the whole chat window instead of the side strip.
    fill: bool,
    /// True while an HTML overlay (tab sheet / address suggestions) covers the pane.
    overlay: bool,
    /// Vertical tab strip (favicon column) instead of the horizontal tab row.
    vertical: bool,
    /// Ad blocker toggle state (persisted in config.json `adBlock`).
    adblock: bool,
    /// Bookmarks bar toggle state (persisted in config.json `showBookmarksBar`).
    show_bmbar: bool,
    /// Built-in web reading styles (persisted in config.json).
    web_persian_font: bool,
    web_force_dark: bool,
    /// Find-in-page bar state.
    find_open: bool,
    find_query: String,
    /// HTML5 video fullscreen state.
    html_fullscreen: bool,
    /// True while the browser lives in its own top-level window (the undocked browser window).
    undocked: bool,
    /// Closed tabs stack (kind, url, container), newest last.
    closed_tabs: Vec<(String, String, u64)>,
    /// Saved browser containers and the next id to allocate (never reused after deletion).
    containers: Vec<PvContainer>,
    container_next: u64,
    /// Tab groups (Chrome-style coloured, named groups of tabs).
    groups: Vec<PvGroup>,
    group_next: u64,
    /// Hibernated groups (raw JSON records like entries) and the next id to allocate.
    hib_groups: Vec<Value>,
    hib_next: u64,
    /// Active project id + files root of the chat (mirrored for panels; harmless when unused).
    panel_project: String,
    panel_root: String,
    /// Login captured from a page submit and waiting for the user's Save/Never answer.
    pending_cred: Option<Value>,
}

/// Tabbed in-app browser. All browser chrome (address bar, tabs, close/resize handles)
/// is HTML in the chat UI - same input path as the rest of the app; Rust only positions
/// the browser child windows underneath and pushes state to the UI via
/// `window.__previewState`. On Windows each preview WebView2 is a child HWND of the main
/// window placed over the pane rectangle (left 10, top 120, bottom 10, width pvW-14,
/// physical pixels - identical to the GTK overlay geometry).
#[derive(Clone)]
struct PreviewCtl {
    st: Rc<RefCell<PvState>>,
    win: winui::AppWin,
    chat: Rc<RefCell<Option<wry::WebView>>>,
    popups: mpsc::Sender<String>,
    /// Shared by every tab so cookies/logins persist on disk and survive new tabs and restarts.
    ctx: Rc<RefCell<wry::WebContext>>,
    /// One WebView2 environment per browser container (its own user-data folder → own
    /// cookies/logins/localStorage), created lazily.
    container_ctxs: Rc<RefCell<HashMap<u64, Rc<RefCell<wry::WebContext>>>>>,
    /// The floating video PiP window, when open.
    pip: Rc<RefCell<Option<PipWin>>>,
    /// The detached browser window, when undocked (its own chrome webview + the page webviews).
    undock: Rc<RefCell<Option<UndockWin>>>,
    /// The assembled UI HTML (for the detached window's chrome webview).
    page_html: Rc<String>,
    /// Preview commands queued from any chrome webview (chat or detached) for the UI timer loop.
    queue: Rc<RefCell<Vec<Value>>>,
}

/// The undocked browser window: a second top-level window with its own chrome webview.
struct UndockWin {
    hwnd: isize,
    win: winui::AppWin,
    chrome: wry::WebView,
}

/// Host part of a URL (scheme://host:port/path -> host), lowercased, port and www. stripped.
pub fn url_host(url: &str) -> String {
    let rest = url.split("://").nth(1).unwrap_or(url);
    let authority = rest.split('/').next().unwrap_or("");
    let host = authority.rsplit('@').next().unwrap_or("").split(':').next().unwrap_or("").to_lowercase();
    host.strip_prefix("www.").unwrap_or(&host).to_string()
}

/// Credential host key: bare hostname, lowercased, www. stripped; empty when invalid.
pub fn normalize_cred_host(input: &str) -> String {
    let t = input.trim();
    if t.is_empty() { return String::new(); }
    let s = if t.contains("://") { t.to_string() } else { format!("https://{}", t) };
    let h = url_host(&s);
    if h.is_empty() || h.chars().any(|c| c.is_whitespace()) { String::new() } else { h }
}

fn tab_caption(url: &str) -> String {
    if url.is_empty() || url == "about:blank" {
        return "New tab".into();
    }
    let rest = url.split("://").nth(1).unwrap_or(url);
    let host = rest.split('/').next().unwrap_or(rest);
    let host = host.strip_prefix("www.").unwrap_or(host);
    if host.is_empty() { url.to_string() } else { host.to_string() }
}

// ---------- browser containers (port of main's per-container contexts) ----------

const CONTAINER_COLORS: [&str; 8] = ["blue", "purple", "pink", "red", "orange", "yellow", "green", "teal"];
const CONTAINER_NAME_MAX: usize = 40;
const CONTAINER_MAX: usize = 24;

#[derive(Clone, Debug, PartialEq)]
struct PvContainer {
    id: u64,
    name: String,
    color: String,
}

fn containers_path() -> PathBuf {
    home().join(".local/share/hermes-lite/containers.json")
}

fn container_data_dir(cid: u64) -> PathBuf {
    home().join(format!(".local/share/hermes-lite/webdata-c/{cid}"))
}

fn max_container_data_id_in(dir: &Path) -> u64 {
    let Ok(rd) = std::fs::read_dir(dir) else { return 0; };
    rd.filter_map(|e| e.ok())
        .filter_map(|e| {
            let name = e.file_name();
            let n = name.to_str()?.parse::<u64>().ok()?;
            (n > 0 && e.path().is_dir()).then_some(n)
        })
        .max()
        .unwrap_or(0)
}

fn max_container_data_id() -> u64 {
    max_container_data_id_in(&home().join(".local/share/hermes-lite/webdata-c"))
}

fn container_next_id(file_next: u64, max_list_id: u64, max_dir_id: u64) -> u64 {
    file_next.max(1).max(max_list_id.saturating_add(1)).max(max_dir_id.saturating_add(1))
}

/// (next_id, containers). A missing or corrupt file means no containers (next_id >= 1).
fn containers_load() -> (u64, Vec<PvContainer>) {
    let dir_next = container_next_id(1, 0, max_container_data_id());
    let Ok(raw) = std::fs::read_to_string(containers_path()) else { return (dir_next, Vec::new()); };
    let Ok(v) = serde_json::from_str::<Value>(&raw) else { return (dir_next, Vec::new()); };
    let mut list = Vec::new();
    if let Some(items) = v["containers"].as_array() {
        for item in items {
            let (Some(id), Some(name)) = (item["id"].as_u64(), item["name"].as_str()) else { continue; };
            if id == 0 { continue; }
            let color = match item["color"].as_str() {
                Some(c) if CONTAINER_COLORS.contains(&c) => c.to_string(),
                _ => "blue".to_string(),
            };
            list.push(PvContainer { id, name: name.to_string(), color });
            if list.len() >= CONTAINER_MAX { break; }
        }
    }
    let max_id = list.iter().map(|c| c.id).max().unwrap_or(0);
    let file_next = v["next_id"].as_u64().unwrap_or(1).max(1);
    (container_next_id(file_next, max_id, max_container_data_id()), list)
}

/// Atomic write (tmp + rename), same as session_save.
fn containers_save(next_id: u64, list: &[PvContainer]) {
    let p = containers_path();
    if let Some(dir) = p.parent() { let _ = std::fs::create_dir_all(dir); }
    let items: Vec<Value> = list.iter()
        .map(|c| json!({ "id": c.id, "name": c.name, "color": c.color }))
        .collect();
    let body = json!({ "next_id": next_id, "containers": items });
    if let Ok(s) = serde_json::to_string(&body) {
        let tmp = p.with_extension("json.tmp");
        if std::fs::write(&tmp, s).is_ok() { let _ = std::fs::rename(tmp, p); }
    }
}

fn container_color(color: &str) -> String {
    if CONTAINER_COLORS.contains(&color) { color.to_string() } else { "blue".to_string() }
}

/// Validate a container name/colour. `editing_id` is the container being renamed (0 = new).
/// Errors: "empty" | "too_long" | "duplicate". Pure.
fn container_validate(name: &str, color: &str, editing_id: u64, list: &[PvContainer]) -> Result<(String, String), &'static str> {
    let name = name.trim();
    if name.is_empty() { return Err("empty"); }
    if name.chars().count() > CONTAINER_NAME_MAX { return Err("too_long"); }
    let lower = name.to_lowercase();
    if list.iter().any(|c| c.id != editing_id && c.name.to_lowercase() == lower) {
        return Err("duplicate");
    }
    Ok((name.to_string(), container_color(color)))
}

/// Insert/update one container; returns its id. Errors like container_validate plus "missing".
/// Pure.
fn container_upsert(
    next_id: &mut u64,
    list: &mut Vec<PvContainer>,
    id: u64,
    name: &str,
    color: &str,
) -> Result<u64, &'static str> {
    if id == 0 {
        if list.len() >= CONTAINER_MAX { return Err("too_many"); }
        let (name, color) = container_validate(name, color, 0, list)?;
        let cid = (*next_id).max(1);
        *next_id = cid + 1;
        list.push(PvContainer { id: cid, name, color });
        Ok(cid)
    } else {
        let Some(pos) = list.iter().position(|c| c.id == id) else { return Err("missing"); };
        let (name, color) = container_validate(name, color, id, list)?;
        list[pos].name = name;
        list[pos].color = color;
        Ok(id)
    }
}

/// Container name, numeric id, "default"/"none"/"" (→ 0); unknown → None. Pure.
#[allow(dead_code)]
fn resolve_container_ref(raw: &str, list: &[PvContainer]) -> Option<u64> {
    let s = raw.trim();
    if s.is_empty() || s.eq_ignore_ascii_case("default") || s.eq_ignore_ascii_case("none") {
        return Some(0);
    }
    if let Ok(n) = s.parse::<u64>() {
        if n == 0 { return Some(0); }
        return list.iter().find(|c| c.id == n).map(|c| c.id);
    }
    let lower = s.to_lowercase();
    list.iter().find(|c| c.name.to_lowercase() == lower).map(|c| c.id)
}

// ---------- browser tab groups + hibernated groups ----------

const GROUP_COLORS: [&str; 8] = ["grey", "blue", "red", "yellow", "green", "pink", "purple", "cyan"];
const GROUP_NAME_MAX: usize = 40;

fn group_color_ok(c: &str) -> bool {
    GROUP_COLORS.contains(&c)
}

fn group_color(c: &str) -> String {
    if group_color_ok(c) { c.to_string() } else { "blue".to_string() }
}

fn group_name_clean(name: &str) -> String {
    name.trim().chars().take(GROUP_NAME_MAX).collect()
}

/// Remove groups that have no tabs left, and clear tab group ids that point at a
/// group which no longer exists. Pure.
fn groups_prune(groups: &mut Vec<PvGroup>, tab_groups: &mut [u64]) {
    groups.retain(|g| tab_groups.contains(&g.id));
    let ids: Vec<u64> = groups.iter().map(|g| g.id).collect();
    for g in tab_groups.iter_mut() {
        if *g != 0 && !ids.contains(g) { *g = 0; }
    }
}

fn prune_groups_in(s: &mut PvState) {
    let mut tab_groups: Vec<u64> = s.tabs.iter().map(|t| t.group).collect();
    groups_prune(&mut s.groups, &mut tab_groups);
    for (t, g) in s.tabs.iter_mut().zip(tab_groups.into_iter()) {
        t.group = g;
    }
}

/// New tab order after dragging `tab` before `before` (None/unknown/self keeps it at
/// the end, except `before == tab` which leaves the order untouched). Pure.
fn tab_drop_order(order: &[u64], tab: u64, before: Option<u64>) -> Vec<u64> {
    if !order.contains(&tab) || before == Some(tab) { return order.to_vec(); }
    let mut out: Vec<u64> = order.iter().copied().filter(|&id| id != tab).collect();
    match before {
        Some(b) if out.contains(&b) => {
            let pos = out.iter().position(|&id| id == b).unwrap();
            out.insert(pos, tab);
        }
        _ => out.push(tab),
    }
    out
}

fn hibernated_groups_path() -> PathBuf {
    home().join(".local/share/hermes-lite/hibernated-groups.json")
}

/// (next_id, groups). A missing or corrupt file means no hibernated groups.
fn hibernated_groups_load_from(path: &Path) -> (u64, Vec<Value>) {
    let Ok(raw) = std::fs::read_to_string(path) else { return (1, Vec::new()); };
    let Ok(v) = serde_json::from_str::<Value>(&raw) else { return (1, Vec::new()); };
    let mut list: Vec<Value> = Vec::new();
    let mut seen = std::collections::HashSet::new();
    if let Some(items) = v["groups"].as_array() {
        for item in items {
            if !item.is_object() { continue; }
            let Some(id) = item["id"].as_u64() else { continue; };
            if id == 0 || !seen.insert(id) { continue; }
            list.push(item.clone());
        }
    }
    let max_id = list.iter().filter_map(|g| g["id"].as_u64()).max().unwrap_or(0);
    let file_next = v["next_id"].as_u64().unwrap_or(1).max(1);
    (file_next.max(max_id.saturating_add(1)), list)
}

fn hibernated_groups_load() -> (u64, Vec<Value>) {
    hibernated_groups_load_from(&hibernated_groups_path())
}

/// Atomic write (tmp + rename), same as containers_save. True only when the rename landed.
fn hibernated_groups_save_to(path: &Path, next_id: u64, list: &[Value]) -> bool {
    if let Some(dir) = path.parent() { let _ = std::fs::create_dir_all(dir); }
    let body = json!({ "next_id": next_id, "groups": list });
    let Ok(s) = serde_json::to_string(&body) else { return false; };
    let tmp = path.with_extension("json.tmp");
    if std::fs::write(&tmp, s).is_err() { return false; }
    std::fs::rename(&tmp, path).is_ok()
}

fn hibernated_groups_save(next_id: u64, list: &[Value]) -> bool {
    hibernated_groups_save_to(&hibernated_groups_path(), next_id, list)
}

/// Append a hibernated record, assigning it the next id. Pure.
fn hib_upsert(next_id: &mut u64, list: &mut Vec<Value>, mut rec: Value) -> u64 {
    let id = (*next_id).max(1);
    *next_id = id + 1;
    rec["id"] = json!(id);
    list.push(rec);
    id
}

/// Remove a hibernated record by id. Pure.
fn hib_remove(list: &mut Vec<Value>, id: u64) -> bool {
    let before = list.len();
    list.retain(|g| g["id"].as_u64() != Some(id));
    list.len() != before
}

fn unix_secs_now() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// One saved hibernation tab entry. Web tabs (including blank ones) and the built-in
/// panels are saved; `kind == "private"` (a private tab, which is never saved) is None.
fn hib_tab_entry(kind: &str, url: &str, title: &str, favicon: &str, container: u64) -> Option<Value> {
    if kind == "private" { return None; }
    let url = if kind == "web" && (url.is_empty() || url == "about:blank") { "" } else { url };
    Some(json!({
        "kind": kind,
        "url": url,
        "title": title,
        "favicon": favicon,
        "container": container,
    }))
}

/// Build the hibernation record tabs for a group (in s.tabs order) and collect every
/// tab id of the group.
fn group_hib_tabs(tabs: &[PvTab], gid: u64) -> (Vec<Value>, Vec<u64>) {
    let mut saved = Vec::new();
    let mut ids = Vec::new();
    for t in tabs {
        if t.group != gid { continue; }
        ids.push(t.id);
        let url = t.url.borrow().clone();
        let title = t.title.borrow().clone();
        let fav = t.favicon.borrow().clone();
        let kind = if t.private { "private" } else { t.kind };
        if let Some(entry) = hib_tab_entry(kind, &url, &title, &fav, t.container) {
            saved.push(entry);
        }
    }
    (saved, ids)
}

// ---------- video picture-in-picture (Windows: own top-level window + wry webview) ----------

/// (width, height) of the PiP window: 480px base width preserving the video aspect
/// ratio, clamped to 135..480 on both axes; invalid ratio → (480, 270).
fn pip_size(vw: f64, vh: f64) -> (i32, i32) {
    if !(vw > 0.0 && vh > 0.0) {
        return (480, 270);
    }
    let ratio = vw / vh;
    if !(ratio >= 0.2 && ratio <= 5.0) {
        return (480, 270);
    }
    let mut w = 480.0;
    let mut h = (480.0 * vh / vw).round();
    if h > 480.0 {
        h = 480.0;
        w = (480.0 * vw / vh).round();
    }
    ((w as i32).clamp(135, 480), (h as i32).clamp(135, 480))
}

/// Bottom-right corner of the workarea minus a margin, clamped inside the workarea.
/// `work` is (x, y, w, h).
fn pip_place(work: (i32, i32, i32, i32), pw: i32, ph: i32, margin: i32) -> (i32, i32) {
    let x = (work.0 + work.2 - pw - margin).max(work.0);
    let y = (work.1 + work.3 - ph - margin).max(work.1);
    (x, y)
}

/// Fixed labels used by the PiP button, context menu and PiP player UI.
fn pip_labels(fa: bool) -> Value {
    if fa {
        json!({
            "pip": "تصویر در تصویر",
            "back": "بازگشت به برگه",
            "close": "بستن",
            "play": "پخش",
            "pause": "توقف",
        })
    } else {
        json!({
            "pip": "Picture in picture",
            "back": "Back to tab",
            "close": "Close",
            "play": "Play",
            "pause": "Pause",
        })
    }
}

/// Validate a `pip_open` payload from a web page or the files tab and normalise it.
/// Invalid/empty payloads return None so they are silently ignored.
fn pip_cfg_from_msg(v: &Value) -> Option<Value> {
    let src_raw = v["src"].as_str().unwrap_or("");
    let src = if src_raw.chars().count() <= 4096
        && (src_raw.is_empty()
            || src_raw.starts_with("http://")
            || src_raw.starts_with("https://")
            || src_raw.starts_with("file://")
            || src_raw.starts_with("blob:")
            || src_raw.starts_with("data:"))
    {
        src_raw
    } else {
        ""
    };
    let page_raw = v["page"].as_str().unwrap_or("");
    let page = if page_raw.starts_with("http://") || page_raw.starts_with("https://") {
        page_raw
    } else {
        ""
    };
    if src.is_empty() && page.is_empty() {
        return None;
    }
    let time = v["time"].as_f64().filter(|x| x.is_finite()).map(|x| x.max(0.0)).unwrap_or(0.0);
    let duration = v["duration"].as_f64().filter(|x| x.is_finite()).map(|x| x.max(0.0)).unwrap_or(0.0);
    let rate = v["rate"].as_f64().filter(|x| x.is_finite()).map(|x| x.clamp(0.25, 4.0)).unwrap_or(1.0);
    let volume = v["volume"].as_f64().filter(|x| x.is_finite()).map(|x| x.clamp(0.0, 1.0)).unwrap_or(1.0);
    let muted = v["muted"].as_bool().unwrap_or(false);
    let paused = v["paused"].as_bool().unwrap_or(true);
    let vw = v["vw"].as_f64().filter(|x| x.is_finite()).map(|x| x.clamp(0.0, 8192.0)).unwrap_or(0.0);
    let vh = v["vh"].as_f64().filter(|x| x.is_finite()).map(|x| x.clamp(0.0, 8192.0)).unwrap_or(0.0);
    let title: String = v["title"].as_str().unwrap_or("")
        .chars().filter(|c| !c.is_control()).take(200).collect();
    let fa = load_config()["lang"].as_str() == Some("fa");
    Some(json!({
        "src": src,
        "page": page,
        "time": time,
        "paused": paused,
        "duration": duration,
        "rate": rate,
        "volume": volume,
        "muted": muted,
        "vw": vw,
        "vh": vh,
        "title": title,
        "labels": pip_labels(fa),
    }))
}

/// Extract (time, paused) from a `pip_time` message. Defaults to paused = true so a
/// partial/malformed message can never make the source resume unexpectedly.
fn pip_time_msg(v: &Value) -> (f64, bool) {
    let t = v["time"].as_f64().unwrap_or(0.0);
    let t = if t.is_finite() { t.max(0.0) } else { 0.0 };
    (t, v["paused"].as_bool().unwrap_or(true))
}

/// Fill the self-contained PiP player HTML with an inline JSON config, escaping
/// `<` and the JS line separators so the config can never break out of its script.
fn pip_player_html(cfg: &Value) -> String {
    let json = serde_json::to_string(cfg).unwrap_or_else(|_| "null".into());
    let safe = json
        .replace('<', "\\u003c")
        .replace('\u{2028}', "\\u2028")
        .replace('\u{2029}', "\\u2029");
    PIP_PLAYER_HTML.replace("/*__PIP_CONFIG__*/null", &safe)
}

#[derive(Clone, Copy)]
enum PipSource {
    Web(u64),
    Files,
}

/// The floating PiP window: a frameless topmost Win32 window hosting its own webview
/// (the files player HTML, or — on Windows, where wry cannot reparent the live page —
/// the page itself reloaded and attached).
struct PipWin {
    hwnd: isize,
    view: wry::WebView,
    source: PipSource,
    time: Rc<Cell<f64>>,
    paused: Rc<Cell<bool>>,
    src: String,
}

impl PreviewCtl {
    /// Pane rectangle in logical coordinates relative to the main window's client area.
    /// Top of the page host below the titlebar + HTML chrome (physical px): 3-row chrome
    /// 156px, vertical-tab chrome 120px, wide (fill) chrome 78px, plus bookmarks-bar and
    /// save-password rows.
    fn host_top(&self) -> i32 {
        let s = self.st.borrow();
        if s.undocked {
            return 78 + (if s.show_bmbar { 26 } else { 0 }) + (if s.pending_cred.is_some() { 30 } else { 0 });
        }
        let base = if s.fill { 78 } else if s.vertical { 120 } else { 156 };
        base + (if s.show_bmbar { 26 } else { 0 }) + (if s.pending_cred.is_some() { 30 } else { 0 })
    }
    /// The window the page webviews live in right now (the detached browser window when undocked).
    fn host_win(&self) -> winui::AppWin {
        match self.undock.borrow().as_ref() {
            Some(u) => u.win,
            None => self.win,
        }
    }
    fn pane_rect(&self) -> wry::Rect {
        let undocked = self.st.borrow().undocked;
        let (width, rtl, fill) = { let s = self.st.borrow(); (s.width, s.rtl, s.fill) };
        let host = self.host_win();
        let (cw, ch) = host.client_size();
        let s = host.scale();
        let top = self.host_top() as f64;
        let (x, w) = if undocked {
            (0.0, (cw as f64 / s).max(200.0))
        } else if fill {
            (0.0, (cw as f64 / s).max(200.0))
        } else {
            let x = if rtl { 10.0 / s } else { ((cw as f64 - (width as f64 - 14.0) - 10.0) / s).max(0.0) };
            (x, ((width as f64 - 14.0) / s).max(120.0))
        };
        let y = top / s;
        let h = ((ch as f64 - top - 10.0) / s).max(120.0);
        wry::Rect {
            position: wry::dpi::LogicalPosition::new(x, y).into(),
            size: wry::dpi::LogicalSize::new(w, h).into(),
        }
    }
    fn save_session(&self) {
        if !pv_data::SAVE_SESSION_ENABLED.load(Ordering::Relaxed) { return; }
        let s = self.st.borrow();
        let active_idx = s.tabs.iter().position(|t| t.id == s.active).unwrap_or(0);
        let mut tabs = Vec::new();
        let mut active = 0usize;
        for (i, t) in s.tabs.iter().enumerate() {
            // Private tabs are never written to session.json (and never restored).
            if t.private { continue; }
            let url = t.url.borrow().clone();
            if t.kind == "web" && (url.is_empty() || url == "about:blank") { continue; }
            if i <= active_idx { active = tabs.len(); }
            let mut entry = json!({ "kind": t.kind, "url": url, "title": t.title.borrow().clone(), "pinned": t.pinned.get(), "container": t.container, "group": t.group });
            if t.pinned.get() && t.kind == "web" {
                let fv = t.favicon.borrow().clone();
                if !fv.is_empty() { entry["favicon"] = json!(fv); }
            }
            tabs.push(entry);
        }
        if tabs.is_empty() { active = 0; }
        let groups: Vec<Value> = s.groups.iter()
            .map(|g| json!({ "id": g.id, "name": g.name, "color": g.color, "collapsed": g.collapsed }))
            .collect();
        pv_data::session_save(&json!({ "open": s.open, "active": active, "tabs": tabs, "groups": groups }));
    }
    fn push_state(&self) {
        let payload = {
            let s = self.st.borrow();
            let bm_data = browser_db::bookmarks_list();
            let bms = bm_data["items"].as_array().cloned().unwrap_or_default();
            let bm_folders = bm_data["folders"].clone();
            let bm_urls: std::collections::HashSet<&str> = bms
                .iter()
                .filter_map(|e| e["url"].as_str())
                .collect();
            let creds = pv_data::passwords_public(&pv_data::passwords_load());
            let favs = pv_data::favicons_load();
            let pending = s.pending_cred.as_ref().map(|p| json!({ "host": p["host"], "username": p["username"] }));
            let containers: Vec<Value> = s.containers.iter()
                .map(|c| json!({ "id": c.id, "name": c.name, "color": c.color }))
                .collect();
            let groups: Vec<Value> = s.groups.iter()
                .map(|g| json!({ "id": g.id, "name": g.name, "color": g.color, "collapsed": g.collapsed }))
                .collect();
            let hibernated: Vec<Value> = s.hib_groups.iter().map(|g| {
                json!({
                    "id": g["id"],
                    "name": g["name"],
                    "color": g["color"],
                    "savedAt": g["saved_at"],
                    "tabs": g["tabs"].as_array().map(|a| a.len()).unwrap_or(0),
                })
            }).collect();
            let hib_tabs: usize = s.hib_groups.iter()
                .map(|g| g["tabs"].as_array().map(|a| a.len()).unwrap_or(0))
                .sum();
            let tabs: Vec<Value> = s.tabs.iter().map(|t| {
                let fav = {
                    let mut f = t.favicon.borrow_mut();
                    if t.kind == "web" && f.is_empty() && !t.private {
                        let cached = pv_data::favicon_for(&favs, &t.url.borrow());
                        if !cached.is_empty() { *f = cached; }
                    }
                    (*f).clone()
                };
                let st_str = t.status.borrow().clone();
                let loading = t.kind == "web" && matches!(st_str.as_str(), "connecting" | "redirecting" | "loading");
                let tab_url = t.url.borrow().clone();
                json!({
                    "id": t.id,
                    "kind": t.kind,
                    "private": t.private,
                    "url": tab_url,
                    "title": t.title.borrow().clone(),
                    "status": st_str,
                    "loading": loading,
                    "active": t.id == s.active,
                    "can_back": t.kind == "web" && t.view.as_ref().and_then(|v| v.can_go_back().ok()).unwrap_or(false),
                    "can_forward": t.kind == "web" && t.view.as_ref().and_then(|v| v.can_go_forward().ok()).unwrap_or(false),
                    "bookmarked": t.kind == "web" && bm_urls.contains(tab_url.as_str()),
                    "pinned": t.pinned.get(),
                    "unloaded": t.unloaded.get(),
                    "playingAudio": false,
                    "muted": t.muted.get(),
                    "favicon": fav,
                    "zoom": t.zoom.get(),
                    "container": t.container,
                    "group": t.group,
                })
            }).collect();
            let extra_h = (if s.show_bmbar { 26 } else { 0 }) + (if s.pending_cred.is_some() { 30 } else { 0 });
            json!({
                "open": s.open && !s.undocked,
                "undocked": s.undocked,
                "panelProject": s.panel_project,
                "panelRoot": s.panel_root,
                "overlay": s.overlay,
                "fill": s.fill,
                "width": s.width,
                "active": s.active,
                "tabs": tabs,
                "containers": containers,
                "groups": groups,
                "hibernated": hibernated,
                "hibTabs": hib_tabs,
                "bookmarks": bms,
                "bookmarkFolders": bm_folders,
                "showBookmarksBar": s.show_bmbar,
                "chromeExtra": extra_h,
                "creds": creds,
                "passwordsEncrypted": pv_data::passwords_is_encrypted(),
                "pendingCred": pending,
                "findOpen": s.find_open,
                "adblock": s.adblock,
                "webPersianFont": s.web_persian_font,
                "webForceDark": s.web_force_dark,
                "activeDownloads": ACTIVE_DOWNLOADS.load(Ordering::Relaxed),
                "canReopen": !s.closed_tabs.is_empty(),
            })
        };
        if let Some(chat) = &*self.chat.borrow() {
            let _ = chat.evaluate_script(&format!(
                "window.__previewState && window.__previewState({})", payload
            ));
        }
        // The detached window's chrome is the same HTML: keep it in step too (always "open").
        if let Some(u) = &*self.undock.borrow() {
            let mut p = payload.clone();
            if let Some(o) = p.as_object_mut() { o.insert("open".into(), json!(true)); }
            let _ = u.chrome.evaluate_script(&format!(
                "window.__previewState && window.__previewState({})", p
            ));
        }
        self.save_session();
    }
    fn sync_chat(&self) {
        let (open, width) = { let s = self.st.borrow(); (s.open && !s.fill && !s.undocked, s.width) };
        if let Some(chat) = &*self.chat.borrow() {
            set_chat_preview_space(chat, open, width);
        }
    }
    fn save_width(&self) {
        if let Some(chat) = &*self.chat.borrow() {
            let _ = chat.evaluate_script("window.__previewSave && window.__previewSave()");
        }
    }
    /// Only the active web tab's child webview is visible; built-in panel tabs hide the pane.
    fn sync_content(&self) {
        let (open, active, overlay) = { let s = self.st.borrow(); (s.open, s.active, s.overlay) };
        let s = self.st.borrow();
        for t in s.tabs.iter() {
            let show = open && t.kind == "web" && t.id == active && !overlay;
            if let Some(v) = &t.view {
                if show {
                    let _ = v.set_bounds(self.pane_rect());
                }
                let _ = v.set_visible(show);
            }
        }
    }
    fn show(&self) {
        self.st.borrow_mut().open = true;
        self.sync_content();
        self.sync_chat();
        self.push_state();
    }
    fn hide(&self) {
        self.st.borrow_mut().open = false;
        self.sync_content();
        self.sync_chat();
        self.push_state();
    }
    fn toggle(&self) {
        let open = self.st.borrow().open;
        if open {
            self.hide();
            return;
        }
        let empty = self.st.borrow().tabs.is_empty();
        if empty {
            let id = self.add_tab("about:blank");
            self.select(id);
        }
        self.show();
    }
    fn active_id(&self) -> Option<u64> {
        let s = self.st.borrow();
        if s.tabs.is_empty() { None } else { Some(s.active) }
    }
    fn set_width(&self, w: i32) {
        let w = w.clamp(280, 760);
        self.st.borrow_mut().width = w;
        self.sync_content();
        self.sync_chat();
    }
    /// Mirror the pane to the window's right edge in LTR, leaving it on the left in RTL
    /// (the sidebar sits on the inline-start edge, so the pane takes the opposite one).
    fn set_side(&self, rtl: bool) {
        self.st.borrow_mut().rtl = rtl;
        self.sync_content();
    }
    fn select(&self, id: u64) {
        let found = { let s = self.st.borrow(); s.tabs.iter().any(|t| t.id == id) };
        if !found {
            return;
        }
        self.st.borrow_mut().active = id;
        // Lazily restored tabs load their URL the first time they become active.
        let pending = {
            let s = self.st.borrow();
            s.tabs.iter().find(|t| t.id == id).and_then(|t| {
                if t.unloaded.get() && t.kind == "web" {
                    let u = t.url.borrow().clone();
                    if !u.is_empty() && u != "about:blank" { Some(u) } else { None }
                } else {
                    None
                }
            })
        };
        if let Some(u) = pending {
            let _ = self.with_tab(Some(id), |t| t.unloaded.set(false));
            self.load_tab(id, &u);
        }
        self.sync_content();
        self.push_state();
    }
    /// Select the existing tab of a built-in panel kind ("files" / "git"), or add one, and open the pane on it.
    fn open_kind_tab(&self, kind: &'static str) {
        let existing = { let s = self.st.borrow(); s.tabs.iter().find(|t| t.kind == kind).map(|t| t.id) };
        let id = existing.unwrap_or_else(|| self.add_tab_kind("", kind));
        self.select(id);
        self.show();
    }
    fn add_tab(&self, url: &str) -> u64 {
        self.add_tab_kind(url, "web")
    }
    fn add_tab_kind(&self, url: &str, kind: &'static str) -> u64 {
        self.add_tab_kind_full(url, kind, false, false)
    }
    fn add_tab_kind_full(&self, url: &str, kind: &'static str, private: bool, lazy: bool) -> u64 {
        self.add_tab_kind_full_opt(url, kind, private, lazy, 0)
    }
    /// Full tab builder with a browser container: private tabs and built-in panels never get a
    /// container; a web tab in container N is built against that container's own WebView2
    /// environment (separate user-data folder → separate cookies/logins).
    fn add_tab_kind_full_opt(&self, url: &str, kind: &'static str, private: bool, lazy: bool, container: u64) -> u64 {
        let container = if private || kind != "web" {
            0
        } else if container != 0 && !self.st.borrow().containers.iter().any(|c| c.id == container) {
            0
        } else {
            container
        };
        let id = { let mut s = self.st.borrow_mut(); let id = s.next_id; s.next_id += 1; id };
        let rect = self.pane_rect();
        let url_rc = Rc::new(RefCell::new(url.to_string()));
        let title_rc = Rc::new(RefCell::new(if url.is_empty() || url == "about:blank" {
            String::new()
        } else {
            tab_caption(url)
        }));
        let status_rc = Rc::new(RefCell::new(String::new()));
        let favicon_rc = Rc::new(RefCell::new(String::new()));
        let hover_rc = Rc::new(RefCell::new(String::new()));
        let find_total = Rc::new(Cell::new(0u32));
        let find_idx = Rc::new(Cell::new(0u32));
        let popups = self.popups.clone();
        let ctl_load = self.clone();
        let url_load = url_rc.clone();
        let title_load = title_rc.clone();
        let status_load = status_rc.clone();
        let ctl_title = self.clone();
        let title_t = title_rc.clone();
        let url_ipc = url_rc.clone();
        let ctl_ipc = self.clone();
        let fav_ipc = favicon_rc.clone();
        let hover_ipc = hover_rc.clone();
        let built = {
            let ctx_rc: Rc<RefCell<wry::WebContext>> = if private || container == 0 {
                self.ctx.clone()
            } else {
                let mut map = self.container_ctxs.borrow_mut();
                map.entry(container)
                    .or_insert_with(|| {
                        let dir = container_data_dir(container);
                        let _ = std::fs::create_dir_all(&dir);
                        Rc::new(RefCell::new(wry::WebContext::new(Some(dir))))
                    })
                    .clone()
            };
            let mut ctx = ctx_rc.borrow_mut();
            WebViewBuilder::new_with_web_context(&mut ctx)
                .with_bounds(rect)
                .with_visible(false)
                .with_devtools(true)
                .with_incognito(private)
                .with_download_started_handler(move |url, path: &mut PathBuf| {
                    let dest = download_dest(&url);
                    *path = dest.clone();
                    download_record_started(&url, &dest);
                    true
                })
                .with_download_completed_handler(move |url, path: Option<PathBuf>, ok| {
                    if let Some(p) = path {
                        download_record_finished(&url, &p, ok);
                    } else {
                        let cur = ACTIVE_DOWNLOADS.load(Ordering::Relaxed);
                        ACTIVE_DOWNLOADS.store(cur.saturating_sub(1), Ordering::Relaxed);
                    }
                })
                .with_ipc_handler(move |req: wry::http::Request<String>| {
                    if kind != "web" { return; }
                    let Ok(v) = serde_json::from_str::<Value>(req.body()) else { return };
                    match v["cmd"].as_str().unwrap_or("") {
                        "ctx_action" => {
                            let action = v["action"].as_str().unwrap_or("");
                            let text = v["text"].as_str().unwrap_or("");
                            if action == "search" {
                                let q = text.trim();
                                if !q.is_empty() {
                                    let engine = load_config()["searchEngine"].as_str().unwrap_or("google").to_string();
                                    let id = ctl_ipc.add_tab(&search_url(q, &engine));
                                    ctl_ipc.select(id);
                                    ctl_ipc.show();
                                }
                            }
                        }
                        "hover" => {
                            *hover_ipc.borrow_mut() = v["url"].as_str().unwrap_or("").to_string();
                        }
                        "pip_open" => {
                            // queued: an ipc callback must not create another WebView2 synchronously
                            let mut m = v.clone();
                            if let Some(o) = m.as_object_mut() {
                                o.insert("cmd".into(), json!("pip_open_tab"));
                                o.insert("tab".into(), json!(id));
                            }
                            ctl_ipc.queue.borrow_mut().push(m);
                        }
                        "pip_close" | "pip_back" | "pip_drag" | "pip_resize" => {
                            let mut m = v.clone();
                            if let Some(o) = m.as_object_mut() {
                                o.insert("cmd".into(), json!("pip_ipc"));
                            }
                            ctl_ipc.queue.borrow_mut().push(m);
                        }
                        _ => {
                            if private { return; }
                            let tab_host = url_host(&url_ipc.borrow());
                            let claimed = v["host"].as_str().unwrap_or("");
                            if !ipc_host_trusted(&tab_host, claimed) { return; }
                            if v["cmd"].as_str() == Some("cred_found") {
                                ctl_ipc.cred_found(
                                    claimed,
                                    v["username"].as_str().unwrap_or(""),
                                    v["password"].as_str().unwrap_or(""),
                                );
                            } else if v["cmd"].as_str() == Some("icon") {
                                let href = v["href"].as_str().unwrap_or("");
                                if ipc_icon_ok(href) {
                                    *fav_ipc.borrow_mut() = href.to_string();
                                    ctl_ipc.push_state();
                                }
                            }
                        }
                    }
                })
                .with_new_window_req_handler(move |u, _| {
                    let _ = popups.send(u);
                    wry::NewWindowResponse::Deny
                })
                .with_on_page_load_handler(move |ev, u| {
                    if !matches!(ev, wry::PageLoadEvent::Finished) || u.is_empty() || u == "about:blank" { return; }
                    *url_load.borrow_mut() = u.clone();
                    *status_load.borrow_mut() = String::new();
                    if title_load.borrow().is_empty() {
                        *title_load.borrow_mut() = tab_caption(&u);
                    }
                    let t_now = title_load.borrow().clone();
                    if !private {
                        browser_db::history_record(&u, &t_now, &url_host(&u));
                    }
                    ctl_load.reapply_user_content(None);
                    ctl_load.inject_cred_script(id, private, &u);
                    ctl_load.inject_pip_install(id, private, &u);
                    ctl_load.push_state();
                })
                .with_document_title_changed_handler(move |t| {
                    if !t.is_empty() {
                        *title_t.borrow_mut() = t.clone();
                        if let Some(u) = ctl_title.with_tab(Some(id), |t| t.url.borrow().clone()) {
                            if !u.is_empty() && u != "about:blank" {
                                browser_db::history_record(&u, &t, &url_host(&u));
                            }
                        }
                        ctl_title.push_state();
                    }
                })
                .build_as_child(&self.host_win())
        };
        let view = match built {
            Ok(v) => Some(v),
            Err(e) => {
                eprintln!("preview webview failed: {e}");
                None
            }
        };
        if let Some(v) = &view {
            let _ = v.zoom(1.0);
        }
        self.st.borrow_mut().tabs.push(PvTab {
            id,
            kind,
            private,
            pinned: Cell::new(false),
            view,
            url: url_rc,
            title: title_rc,
            status: status_rc,
            favicon: favicon_rc,
            hover_url: hover_rc,
            find_total,
            find_idx,
            unloaded: Cell::new(lazy),
            zoom: Cell::new(1.0),
            muted: Cell::new(false),
            container,
            group: 0,
        });
        if !lazy && !url.is_empty() && url != "about:blank" {
            self.load_tab(id, url);
        }
        id
    }
    /// Re-apply the reading styles (Persian font / force dark) and enabled user scripts/styles
    /// to the active tab, or (Some(id)) to one tab. WebView2 has no persistent user stylesheets,
    /// so this injects a <style> tag and evaluates scripts after load.
    fn reapply_user_content(&self, only: Option<u64>) {
        let (persian, dark) = { let s = self.st.borrow(); (s.web_persian_font, s.web_force_dark) };
        let list = pv_data::userscripts_load();
        let font = load_config()["font"].as_str().unwrap_or("").to_string();
        let s = self.st.borrow();
        for t in s.tabs.iter() {
            if t.kind != "web" || only.map_or(false, |x| x != t.id) { continue; }
            let Some(v) = &t.view else { continue };
            let url = t.url.borrow().clone();
            let mut css = String::new();
            if persian { css.push_str(&pv_data::persian_web_font_css(&font)); }
            if dark { css.push_str(&pv_data::force_dark_css()); }
            for it in &list {
                if it["enabled"].as_bool() == Some(false) { continue; }
                if it["kind"].as_str() != Some("css") { continue; }
                if !pv_data::userscript_matches_url(it["match"].as_str().unwrap_or(""), &url) { continue; }
                css.push_str(it["code"].as_str().unwrap_or(""));
            }
            if !css.is_empty() {
                let js = format!(
                    "(function(){{var s=document.getElementById('__hl_style');if(!s){{s=document.createElement('style');s.id='__hl_style';(document.head||document.documentElement).appendChild(s);}}s.textContent={};}})()",
                    serde_json::to_string(&css).unwrap_or_else(|_| "\"\"".into())
                );
                let _ = v.evaluate_script(&js);
            }
            for it in &list {
                if it["enabled"].as_bool() == Some(false) { continue; }
                if it["kind"].as_str() == Some("css") { continue; }
                if !pv_data::userscript_matches_url(it["match"].as_str().unwrap_or(""), &url) { continue; }
                let code = it["code"].as_str().unwrap_or("");
                if code.trim().is_empty() { continue; }
                let js = format!("(function(){{try{{{}\n}}catch(e){{}}}})()", code);
                let _ = v.evaluate_script(&js);
            }
        }
    }
    /// Run the login-capture / autofill script (and favicon reporter) in a loaded page.
    fn inject_cred_script(&self, id: u64, private: bool, url: &str) {
        if private { return; }
        let host = url_host(url);
        if host.is_empty() { return; }
        let creds = pv_data::passwords_match_all(&pv_data::passwords_load(), &host);
        let js = cred_script(&creds);
        let _ = self.with_tab(Some(id), |t| {
            if let Some(v) = &t.view { let _ = v.evaluate_script(&js); }
        });
    }
    fn load_tab(&self, id: u64, url: &str) {
        let ok = {
            let mut s = self.st.borrow_mut();
            if let Some(t) = s.tabs.iter_mut().find(|t| t.id == id) {
                // Typing an address on a panel tab turns it back into a web tab.
                if t.kind != "web" {
                    t.kind = "web";
                    *t.title.borrow_mut() = tab_caption(url);
                }
                *t.url.borrow_mut() = url.to_string();
                t.unloaded.set(false);
                if let Some(v) = &t.view {
                    let _ = v.load_url(url);
                    let z = pv_data::pagezoom_for(&pv_data::pagezoom_load(), url);
                    if (z - 1.0).abs() > 1e-6 {
                        t.zoom.set(z);
                        let _ = v.zoom(z);
                    }
                }
                true
            } else {
                false
            }
        };
        if ok {
            self.push_state();
            self.sync_content();
        }
    }
    fn close_tab(&self, id: u64) {
        let info = {
            let s = self.st.borrow();
            s.tabs.iter().position(|t| t.id == id).map(|i| (i, s.active == id))
        };
        let Some((idx, was_active)) = info else { return };
        let tab = self.st.borrow_mut().tabs.remove(idx);
        {
            let url = tab.url.borrow().clone();
            if !(tab.kind == "web" && (url.is_empty() || url == "about:blank")) {
                let mut s = self.st.borrow_mut();
                pv_data::closed_tabs_push(&mut s.closed_tabs, tab.kind, &url, tab.container);
            }
        }
        drop(tab);
        let next = {
            let s = self.st.borrow();
            if s.tabs.is_empty() { None } else { Some(s.tabs[idx.min(s.tabs.len() - 1)].id) }
        };
        match next {
            Some(nid) => {
                if was_active { self.select(nid); } else { self.push_state(); }
            }
            None => { self.hide(); }
        }
    }
    fn open_url(&self, url: &str, new_tab: bool) -> u64 {
        let id = if new_tab || self.active_id().is_none() {
            let id = self.add_tab(url);
            self.select(id);
            id
        } else {
            let id = self.active_id().unwrap();
            self.load_tab(id, url);
            id
        };
        self.show();
        id
    }
    fn tabs_json(&self) -> Value {
        let s = self.st.borrow();
        let tabs: Vec<Value> = s.tabs.iter().map(|t| json!({
            "id": t.id,
            "kind": t.kind,
            "url": t.url.borrow().clone(),
            "title": t.title.borrow().clone(),
            "active": t.id == s.active,
        })).collect();
        json!({ "tabs": tabs, "active": s.active })
    }
    // ---------- video picture-in-picture ----------

    /// Open the floating PiP window. The files player gets the self-contained player HTML; a web
    /// tab (which wry cannot reparent into another window) is reloaded in the PiP webview and the
    /// page-side attach script isolates its playing video.
    fn open_pip(&self, source: PipSource, cfg: &Value) {
        if let PipSource::Web(id) = source {
            let exists = self.st.borrow().tabs.iter().any(|t| t.id == id && t.kind == "web");
            if !exists { return; }
        }
        if self.pip.borrow().is_some() {
            self.pip_close(true, false);
        }
        let (pw, ph) = pip_size(
            cfg["vw"].as_f64().unwrap_or(0.0),
            cfg["vh"].as_f64().unwrap_or(0.0),
        );
        let sw = winui::screen_w();
        let sh = winui::screen_h();
        let (x, y) = pip_place((0, 0, sw, sh), pw, ph, 16);
        let title = cfg["title"].as_str().filter(|s| !s.is_empty()).unwrap_or("Picture in picture");
        let Some(hwnd) = winui::create_pip_window(title, x, y, pw, ph) else { return };
        let time_c = Rc::new(Cell::new(cfg["time"].as_f64().unwrap_or(0.0)));
        let paused_c = Rc::new(Cell::new(cfg["paused"].as_bool().unwrap_or(true)));
        let ctl = self.clone();
        let time_ipc = time_c.clone();
        let paused_ipc = paused_c.clone();
        let page_mode = matches!(source, PipSource::Web(_));
        let cfg_js = serde_json::to_string(cfg).unwrap_or_else(|_| "null".into());
        let pip_win = winui::AppWin::from_hwnd(hwnd);
        let attach_js = format!(
            "{PIP_JS}\n;window.__hlPipPageAttach && window.__hlPipPageAttach({cfg_js});"
        );
        let ctl_load = self.clone();
        let attach_on_load = attach_js.clone();
        let built = {
            let mut ctx = self.ctx.borrow_mut();
            let mut wb = WebViewBuilder::new_with_web_context(&mut ctx)
                .with_visible(true)
                .with_devtools(false)
                .with_ipc_handler(move |req: wry::http::Request<String>| {
                    let Ok(m) = serde_json::from_str::<Value>(req.body()) else { return; };
                    if m["cmd"].as_str() == Some("pip_time") {
                        let (t, paused) = pip_time_msg(&m);
                        time_ipc.set(t);
                        paused_ipc.set(paused);
                        return;
                    }
                    let mut mm = m.clone();
                    if let Some(o) = mm.as_object_mut() {
                        o.insert("cmd".into(), json!("pip_ipc"));
                    }
                    ctl.queue.borrow_mut().push(mm);
                });
            if page_mode {
                wb.with_on_page_load_handler(move |ev, _u| {
                    if matches!(ev, wry::PageLoadEvent::Finished) {
                        ctl_load.pip_eval(&attach_on_load);
                    }
                })
            } else {
                wb.with_html(pip_player_html(cfg))
            }
            .build(&pip_win)
        };
        let view = match built {
            Ok(v) => v,
            Err(e) => {
                eprintln!("pip webview failed: {e}");
                winui::destroy_pip_window(hwnd);
                return;
            }
        };
        if page_mode {
            let page = cfg["page"].as_str().unwrap_or("").to_string();
            if page.is_empty() {
                winui::destroy_pip_window(hwnd);
                return;
            }
            *self.pip.borrow_mut() = Some(PipWin {
                hwnd: hwnd.0 as isize,
                view,
                source,
                time: time_c,
                paused: paused_c,
                src: cfg["src"].as_str().unwrap_or("").to_string(),
            });
            // Loaded after the handle is stored, so the load-finished handler can evaluate the
            // attach script in this window.
            if let Some(p) = self.pip.borrow().as_ref() {
                let _ = p.view.load_url(&page);
            }
        } else {
            *self.pip.borrow_mut() = Some(PipWin {
                hwnd: hwnd.0 as isize,
                view,
                source,
                time: time_c,
                paused: paused_c,
                src: cfg["src"].as_str().unwrap_or("").to_string(),
            });
        }
    }

    fn pip_eval(&self, js: &str) {
        if let Some(p) = self.pip.borrow().as_ref() {
            let _ = p.view.evaluate_script(js);
        }
    }

    /// Install the hover PiP button in a loaded page (skipped on loopback pages and private tabs).
    fn inject_pip_install(&self, id: u64, private: bool, url: &str) {
        if private || url.is_empty() || url == "about:blank" || url.starts_with("http://127.0.0.1:") {
            return;
        }
        let fa = load_config()["lang"].as_str() == Some("fa");
        let label = pip_labels(fa)["pip"].as_str().unwrap_or("Picture in picture").to_string();
        let js = format!(
            "{PIP_JS}\n;window.__hlPipInstall && window.__hlPipInstall({{label:{}}});",
            json!(&label)
        );
        let _ = self.with_tab(Some(id), |t| {
            if let Some(v) = &t.view { let _ = v.evaluate_script(&js); }
        });
    }

    /// Shared PiP window chrome commands: `pip_close` / `pip_back` / `pip_drag` / `pip_resize`.
    fn handle_pip_chrome_ipc(&self, m: &Value) {
        match m["cmd"].as_str().unwrap_or("") {
            "pip_close" => self.pip_close(true, false),
            "pip_back" => self.pip_close(true, true),
            "pip_drag" => {
                let hwnd = self.pip.borrow().as_ref().map(|p| p.hwnd);
                if let Some(h) = hwnd {
                    winui::AppWin::from_hwnd(windows::Win32::Foundation::HWND(h as *mut core::ffi::c_void)).drag();
                }
            }
            "pip_resize" => {
                let hwnd = self.pip.borrow().as_ref().map(|p| p.hwnd);
                if let Some(h) = hwnd {
                    winui::AppWin::from_hwnd(windows::Win32::Foundation::HWND(h as *mut core::ffi::c_void))
                        .resize_edge(m["edge"].as_str().unwrap_or(""));
                }
            }
            _ => {}
        }
    }

    /// Close the PiP window; the files player reports back its time so the source video resumes
    /// where the floating window stopped.
    fn pip_close(&self, restore: bool, select_source: bool) {
        let Some(p) = self.pip.borrow_mut().take() else { return };
        let source = p.source;
        let time = p.time.get();
        let play = !p.paused.get();
        let src = p.src.clone();
        let hwnd = p.hwnd;
        drop(p.view);
        winui::destroy_pip_window(windows::Win32::Foundation::HWND(hwnd as *mut core::ffi::c_void));
        if restore {
            if let PipSource::Files = source {
                self.eval_chrome(&format!(
                    "window.__pipReturn && window.__pipReturn({})",
                    json!({ "time": time, "play": play, "src": src })
                ));
            }
        }
        if select_source {
            if let PipSource::Web(id) = source {
                let exists = self.st.borrow().tabs.iter().any(|t| t.id == id);
                if exists { self.select(id); }
            }
        }
    }

    fn pip_release_tab(&self, id: u64) {
        let hosted = matches!(self.pip.borrow().as_ref(), Some(p) if matches!(p.source, PipSource::Web(pid) if pid == id));
        if hosted {
            self.pip_close(false, false);
        }
    }

    // ---------- detached browser window (undock / dock) ----------

    /// Toggle the detached browser window: its own top-level window with a second chrome webview
    /// (the same HTML in `browserWindow` mode) and every tab's page webview rebuilt inside it.
    fn undock(&self) {
        if self.undock.borrow().is_some() {
            self.dock();
            return;
        }
        if self.st.borrow().tabs.is_empty() {
            return;
        }
        let (sw, sh) = (winui::screen_w(), winui::screen_h());
        let w = (sw - 160).clamp(900, 1280);
        let h = (sh - 120).clamp(560, 860);
        let x = ((sw - w) / 2).max(0);
        let y = ((sh - h) / 2).max(0);
        let Some(hwnd) = winui::create_browser_window("Hermes Browser", x, y, w, h) else { return };
        let dwin = winui::AppWin::from_hwnd(hwnd);
        let html = self
            .page_html
            .replace(
                "<body data-theme=\"light\">",
                "<body data-theme=\"light\" data-window=\"browser\">",
            );
        let queue = self.queue.clone();
        let ctl = self.clone();
        let built = WebViewBuilder::new()
            .with_html(html)
            .with_transparent(true)
            .with_devtools(true)
            .with_ipc_handler(move |req: wry::http::Request<String>| {
                let Ok(msg) = serde_json::from_str::<Value>(req.body()) else { return };
                let cmd = msg["cmd"].as_str().unwrap_or("");
                match cmd {
                    "boot" => {
                        let data = json!({ "config": load_config(), "osTheme": os_theme(), "browserWindow": true });
                        if let Some(u) = &*ctl.undock.borrow() {
                            let _ = u.chrome.evaluate_script(&format!(
                                "window.__boot && window.__boot({})", data
                            ));
                            let _ = u.chrome.evaluate_script(&format!(
                                "window.__winState && window.__winState({})",
                                dwin.is_maximized()
                            ));
                        }
                        ctl.push_state();
                    }
                    "win" => match msg["action"].as_str().unwrap_or("") {
                        "min" => dwin.minimize(),
                        "max" => dwin.toggle_maximize(),
                        "close" => ctl.dock(),
                        _ => {}
                    },
                    "drag" => dwin.drag(),
                    "resize" => dwin.resize_edge(msg["edge"].as_str().unwrap_or("")),
                    "pv_undock" | "pv_fill" | "preview_toggle" => ctl.dock(),
                    "pv_chrome_h" => {}
                    "config" => {
                        save_config(&msg["config"]);
                    }
                    _ => {
                        if is_preview_cmd(cmd) {
                            queue.borrow_mut().push(msg);
                        }
                    }
                }
            })
            .build(&dwin);
        let chrome = match built {
            Ok(v) => v,
            Err(e) => {
                eprintln!("undock webview failed: {e}");
                winui::destroy_window(hwnd);
                return;
            }
        };
        *self.undock.borrow_mut() = Some(UndockWin { hwnd: hwnd.0 as isize, win: dwin, chrome });
        {
            let mut s = self.st.borrow_mut();
            s.undocked = true;
            s.open = true;
        }
        self.rehost_tabs();
        self.sync_chat();
        self.push_state();
    }

    /// Dock the browser back into the main window (the detached window's tabs return as webviews
    /// of the main window again).
    fn dock(&self) {
        let taken = self.undock.borrow_mut().take();
        let Some(u) = taken else { return };
        {
            let mut s = self.st.borrow_mut();
            s.undocked = false;
        }
        let UndockWin { hwnd, chrome, .. } = u;
        drop(chrome);
        winui::destroy_window(windows::Win32::Foundation::HWND(hwnd as *mut core::ffi::c_void));
        self.rehost_tabs();
        self.sync_chat();
        self.push_state();
    }

    /// True when the detached window disappeared (Alt+F4): the timer then docks the browser.
    fn undock_gone(&self) -> bool {
        match self.undock.borrow().as_ref() {
            Some(u) => !winui::is_window(u.hwnd),
            None => false,
        }
    }

    /// Rebuild every tab's webview inside the current host window. wry WebViews cannot be
    /// reparented between windows, so the pages are recreated; order, metadata (pinned/group/
    /// container/title/favicon/zoom) and the active tab are preserved (loaded pages reload).
    fn rehost_tabs(&self) {
        struct Snap {
            kind: &'static str,
            private: bool,
            url: String,
            title: String,
            favicon: String,
            pinned: bool,
            group: u64,
            container: u64,
            unloaded: bool,
            zoom: f64,
        }
        let (snaps, active_idx) = {
            let s = self.st.borrow();
            let active_idx = s.tabs.iter().position(|t| t.id == s.active).unwrap_or(0);
            let snaps: Vec<Snap> = s.tabs.iter().map(|t| Snap {
                kind: t.kind,
                private: t.private,
                url: t.url.borrow().clone(),
                title: t.title.borrow().clone(),
                favicon: t.favicon.borrow().clone(),
                pinned: t.pinned.get(),
                group: t.group,
                container: t.container,
                unloaded: t.unloaded.get(),
                zoom: t.zoom.get(),
            }).collect();
            (snaps, active_idx)
        };
        if snaps.is_empty() { return; }
        // The old webviews belong to the other window: drop them before creating the new ones.
        self.st.borrow_mut().tabs.clear();
        let mut ids = Vec::new();
        for sn in &snaps {
            let lazy = sn.kind == "web";
            let id = self.add_tab_kind_full_opt(&sn.url, sn.kind, sn.private, lazy, sn.container);
            let need_load = sn.kind == "web" && !sn.unloaded && !sn.url.is_empty() && sn.url != "about:blank";
            {
                let mut st = self.st.borrow_mut();
                if let Some(t) = st.tabs.iter_mut().find(|t| t.id == id) {
                    t.pinned.set(sn.pinned);
                    t.group = sn.group;
                    t.unloaded.set(sn.kind == "web" && !need_load);
                    if !sn.title.is_empty() { *t.title.borrow_mut() = sn.title.clone(); }
                    if !sn.favicon.is_empty() { *t.favicon.borrow_mut() = sn.favicon.clone(); }
                    t.zoom.set(sn.zoom);
                    if let Some(v) = &t.view { let _ = v.zoom(sn.zoom); }
                }
            }
            if need_load { self.load_tab(id, &sn.url); }
            ids.push(id);
        }
        let active = ids.get(active_idx.min(ids.len() - 1)).copied().unwrap_or(ids[0]);
        self.select(active);
    }

    // ---------- containers ----------

    /// Container for a new tab: the active tab's container when it is an eligible web tab.
    fn new_tab_container(&self) -> u64 {
        let s = self.st.borrow();
        let Some(t) = s.tabs.iter().find(|t| t.id == s.active) else { return 0; };
        if t.kind == "web" && !t.private && t.container > 0
            && s.containers.iter().any(|c| c.id == t.container)
        {
            t.container
        } else {
            0
        }
    }

    fn add_tab_in(&self, url: &str, container: u64) -> u64 {
        self.add_tab_kind_full_opt(url, "web", false, false, container)
    }

    /// Add a lazily restored web tab that keeps its metadata without loading its URL until selected.
    fn add_tab_lazy(&self, url: &str, title: &str, favicon: &str, container: u64) -> u64 {
        let id = self.add_tab_kind_full_opt(url, "web", false, true, container);
        let _ = self.with_tab(Some(id), |t| {
            if !title.trim().is_empty() {
                *t.title.borrow_mut() = title.trim().to_string();
            }
            if !favicon.is_empty() {
                *t.favicon.borrow_mut() = favicon.to_string();
            }
        });
        id
    }

    fn new_tab_in(&self, container: u64) {
        let id = self.add_tab_in("about:blank", container);
        self.select(id);
        self.show();
    }

    /// New blank tab in the active tab's container (the "+" / Ctrl+T behaviour).
    fn new_tab(&self) {
        let c = self.new_tab_container();
        let id = self.add_tab_in("about:blank", c);
        self.select(id);
        self.show();
    }

    /// Move a web tab to another container in place (same index, pinned state kept).
    fn move_tab_to_container(&self, id: u64, cid: u64) {
        let info = {
            let s = self.st.borrow();
            if cid != 0 && !s.containers.iter().any(|c| c.id == cid) { return; }
            let Some(t) = s.tabs.iter().find(|t| t.id == id) else { return; };
            if t.kind != "web" || t.private || t.container == cid { return; }
            let idx = s.tabs.iter().position(|t| t.id == id).unwrap_or(0);
            let was_active = s.active == id;
            let url = {
                let u = t.url.borrow();
                if u.is_empty() { "about:blank".to_string() } else { u.clone() }
            };
            (idx, was_active, url, t.pinned.get())
        };
        let (idx, was_active, url, pinned) = info;
        self.pip_release_tab(id);
        let nid = self.add_tab_kind_full_opt(&url, "web", false, false, cid);
        {
            let mut s = self.st.borrow_mut();
            if let Some(new_pos) = s.tabs.iter().position(|t| t.id == nid) {
                let mut new_tab = s.tabs.remove(new_pos);
                new_tab.pinned.set(pinned);
                let at = idx.min(s.tabs.len());
                s.tabs.insert(at, new_tab);
                if let Some(pos) = s.tabs.iter().position(|t| t.id == id) {
                    s.tabs.remove(pos);
                }
            }
        }
        if was_active { self.select(nid); } else { self.push_state(); }
    }

    fn container_save(&self, id: u64, name: &str, color: &str) -> Result<u64, &'static str> {
        let result = {
            let mut s = self.st.borrow_mut();
            let st: &mut PvState = &mut s;
            match container_upsert(&mut st.container_next, &mut st.containers, id, name, color) {
                Ok(id2) => {
                    containers_save(st.container_next, &st.containers);
                    Ok(id2)
                }
                Err(e) => Err(e),
            }
        };
        if result.is_ok() { self.push_state(); }
        result
    }

    fn delete_container(&self, cid: u64) {
        if cid == 0 { return; }
        let info = {
            let s = self.st.borrow();
            if !s.containers.iter().any(|c| c.id == cid) { return; }
            let was_active = s.tabs.iter().any(|t| t.id == s.active && t.container == cid);
            let active_idx = s.tabs.iter().position(|t| t.id == s.active).unwrap_or(0);
            let ids: Vec<u64> = s.tabs.iter().filter(|t| t.container == cid).map(|t| t.id).collect();
            (was_active, active_idx, ids)
        };
        let (was_active, active_idx, ids) = info;
        for id in ids { self.remove_tab_quiet(id); }
        self.container_ctxs.borrow_mut().remove(&cid);
        let _ = std::fs::remove_dir_all(container_data_dir(cid));
        {
            let mut s = self.st.borrow_mut();
            s.containers.retain(|c| c.id != cid);
            containers_save(s.container_next, &s.containers);
        }
        if was_active {
            let next = {
                let s = self.st.borrow();
                if s.tabs.is_empty() { None } else { Some(s.tabs[active_idx.min(s.tabs.len() - 1)].id) }
            };
            match next {
                Some(nid) => self.select(nid),
                None => self.hide(),
            }
        } else {
            self.push_state();
        }
    }

    fn remove_tab_quiet(&self, id: u64) {
        self.pip_release_tab(id);
        let mut s = self.st.borrow_mut();
        if let Some(pos) = s.tabs.iter().position(|t| t.id == id) {
            s.tabs.remove(pos);
            prune_groups_in(&mut s);
        }
    }

    // ---------- tab groups ----------

    fn pv_group_new(&self, tabs: &[u64], color: &str, name: &str) -> Option<u64> {
        let gid = {
            let mut s = self.st.borrow_mut();
            let eligible = tabs.iter().any(|id| {
                s.tabs.iter().any(|t| t.id == *id && !t.private && !t.pinned.get())
            });
            if !eligible { return None; }
            let gid = s.group_next.max(1);
            s.group_next = gid + 1;
            s.groups.push(PvGroup {
                id: gid,
                name: group_name_clean(name),
                color: group_color(color),
                collapsed: false,
            });
            let old = std::mem::take(&mut s.tabs);
            let mut rest = Vec::with_capacity(old.len());
            let mut block = Vec::new();
            let mut insert_at: Option<usize> = None;
            for t in old {
                let selected = tabs.contains(&t.id) && !t.private && !t.pinned.get();
                if selected {
                    if insert_at.is_none() { insert_at = Some(rest.len()); }
                    block.push(t);
                } else {
                    rest.push(t);
                }
            }
            let at = insert_at.unwrap_or(rest.len());
            for (i, mut t) in block.into_iter().enumerate() {
                t.group = gid;
                rest.insert(at + i, t);
            }
            s.tabs = rest;
            prune_groups_in(&mut s);
            gid
        };
        self.push_state();
        Some(gid)
    }

    fn pv_group_update(&self, gid: u64, name: Option<&str>, color: Option<&str>) {
        let found = {
            let mut s = self.st.borrow_mut();
            match s.groups.iter_mut().find(|g| g.id == gid) {
                Some(g) => {
                    if let Some(n) = name { g.name = group_name_clean(n); }
                    if let Some(c) = color { g.color = group_color(c); }
                    true
                }
                None => false,
            }
        };
        if found { self.push_state(); }
    }

    fn pv_group_collapse(&self, gid: u64, collapsed: bool) {
        let target = {
            let mut s = self.st.borrow_mut();
            let Some(idx) = s.groups.iter().position(|g| g.id == gid) else { return; };
            let mut target = None;
            if collapsed {
                if s.tabs.iter().any(|t| t.id == s.active && t.group == gid) {
                    let ai = s.tabs.iter().position(|t| t.id == s.active).unwrap_or(0);
                    let hidden_groups: Vec<u64> = s.groups.iter().filter(|g| g.collapsed).map(|g| g.id).collect();
                    let mut visible: Option<(usize, u64)> = None;
                    let mut any_out: Option<(usize, u64)> = None;
                    for (i, t) in s.tabs.iter().enumerate() {
                        if t.group == gid { continue; }
                        let d = i.abs_diff(ai);
                        let hidden = t.group != 0 && hidden_groups.contains(&t.group);
                        if !hidden && visible.map(|(bd, _)| d < bd).unwrap_or(true) {
                            visible = Some((d, t.id));
                        }
                        if any_out.map(|(bd, _)| d < bd).unwrap_or(true) {
                            any_out = Some((d, t.id));
                        }
                    }
                    if let Some((_, nid)) = visible {
                        target = Some(nid);
                    } else if let Some((_, nid)) = any_out {
                        let g = s.tabs.iter().find(|t| t.id == nid).map(|t| t.group).unwrap_or(0);
                        if g != 0 {
                            if let Some(grp) = s.groups.iter_mut().find(|x| x.id == g) {
                                grp.collapsed = false;
                            }
                        }
                        target = Some(nid);
                    }
                }
            }
            s.groups[idx].collapsed = collapsed;
            target
        };
        if let Some(id) = target { self.select(id); } else { self.push_state(); }
    }

    fn pv_group_ungroup(&self, gid: u64) {
        {
            let mut s = self.st.borrow_mut();
            if !s.groups.iter().any(|g| g.id == gid) { return; }
            for t in s.tabs.iter_mut() {
                if t.group == gid { t.group = 0; }
            }
            s.groups.retain(|g| g.id != gid);
            prune_groups_in(&mut s);
        }
        self.push_state();
    }

    fn pv_group_close(&self, gid: u64) {
        let ids: Vec<u64> = {
            let s = self.st.borrow();
            if !s.groups.iter().any(|g| g.id == gid) { return; }
            s.tabs.iter().filter(|t| t.group == gid).map(|t| t.id).collect()
        };
        for id in ids { self.pip_release_tab(id); }
        let (was_active, next) = {
            let mut s = self.st.borrow_mut();
            if !s.groups.iter().any(|g| g.id == gid) { return; }
            let was_active = s.tabs.iter().any(|t| t.id == s.active && t.group == gid);
            let at = s.tabs.iter().position(|t| t.group == gid).unwrap_or(0);
            let mut i = 0;
            while i < s.tabs.len() {
                if s.tabs[i].group != gid { i += 1; continue; }
                let tab = s.tabs.remove(i);
                if !tab.private {
                    let u = tab.url.borrow().clone();
                    if tab.kind != "web" || (!u.is_empty() && u != "about:blank") {
                        pv_data::closed_tabs_push(&mut s.closed_tabs, tab.kind, &u, tab.container);
                    }
                }
                drop(tab);
            }
            prune_groups_in(&mut s);
            let next = if s.tabs.is_empty() { None } else { Some(s.tabs[at.min(s.tabs.len() - 1)].id) };
            (was_active, next)
        };
        match next {
            Some(nid) => { if was_active { self.select(nid); } else { self.push_state(); } }
            None => { self.hide(); }
        }
    }

    /// Pull the given tab ids out of the tab list (used by hibernate); returns the removed tabs
    /// plus the next tab to select (and whether nothing is left).
    fn pull_tabs_for_hibernate(&self, ids: &[u64], gids: &[u64]) -> (Vec<PvTab>, Option<u64>, bool) {
        let mut s = self.st.borrow_mut();
        let active_removed = ids.contains(&s.active);
        let active_idx = s.tabs.iter().position(|t| t.id == s.active).unwrap_or(0);
        let (removed, kept): (Vec<PvTab>, Vec<PvTab>) = s.tabs.drain(..).partition(|t| ids.contains(&t.id));
        s.tabs = kept;
        s.groups.retain(|g| !gids.contains(&g.id));
        prune_groups_in(&mut s);
        if s.tabs.is_empty() {
            return (removed, None, true);
        }
        let next = if active_removed {
            let at = active_idx.min(s.tabs.len() - 1);
            let mut best_visible: Option<(usize, u64)> = None;
            let mut best_any: Option<(usize, u64)> = None;
            for (i, t) in s.tabs.iter().enumerate() {
                let d = i.abs_diff(at);
                let hidden = t.group != 0 && s.groups.iter().any(|g| g.id == t.group && g.collapsed);
                if !hidden && best_visible.map(|(bd, _)| d < bd).unwrap_or(true) {
                    best_visible = Some((d, t.id));
                }
                if best_any.map(|(bd, _)| d < bd).unwrap_or(true) {
                    best_any = Some((d, t.id));
                }
            }
            match (best_visible, best_any) {
                (Some((_, id)), _) => Some(id),
                (None, Some((_, id))) => {
                    let g = s.tabs.iter().find(|t| t.id == id).map(|t| t.group).unwrap_or(0);
                    if g != 0 {
                        if let Some(grp) = s.groups.iter_mut().find(|x| x.id == g) {
                            grp.collapsed = false;
                        }
                    }
                    Some(id)
                }
                (None, None) => None,
            }
        } else {
            None
        };
        (removed, next, false)
    }

    fn pv_group_hibernate(&self, gid: u64) {
        let (table, ids, name, color) = {
            let s = self.st.borrow();
            let Some(g) = s.groups.iter().find(|g| g.id == gid) else { return; };
            let (table, ids) = group_hib_tabs(&s.tabs, gid);
            (table, ids, g.name.clone(), g.color.clone())
        };
        if ids.is_empty() { return; }
        let rec = json!({ "name": name, "color": color, "saved_at": unix_secs_now(), "tabs": table });
        {
            let mut s = self.st.borrow_mut();
            let prev_next = s.hib_next;
            let mut next = prev_next;
            let hid = hib_upsert(&mut next, &mut s.hib_groups, rec);
            s.hib_next = next;
            if !hibernated_groups_save(s.hib_next, &s.hib_groups) {
                hib_remove(&mut s.hib_groups, hid);
                s.hib_next = prev_next;
                return;
            }
        }
        for id in &ids { self.pip_release_tab(*id); }
        let (removed, next, empty) = self.pull_tabs_for_hibernate(&ids, &[gid]);
        drop(removed);
        if empty { self.new_tab(); }
        else if let Some(id) = next { self.select(id); }
        else { self.push_state(); }
    }

    fn pv_group_restore(&self, hid: u64) {
        let rec = {
            let s = self.st.borrow();
            match s.hib_groups.iter().find(|g| g["id"].as_u64() == Some(hid)) {
                Some(r) => r.clone(),
                None => return,
            }
        };
        let gid = { let s = self.st.borrow(); s.group_next.max(1) };
        let name = rec["name"].as_str().unwrap_or("").to_string();
        let color = group_color(rec["color"].as_str().unwrap_or(""));
        let tabs = rec["tabs"].as_array().cloned().unwrap_or_default();
        let mut created = Vec::new();
        for t in &tabs {
            let kind = t["kind"].as_str().unwrap_or("web");
            let id = if kind == "files" {
                self.add_tab_kind("", "files")
            } else if kind == "git" {
                self.add_tab_kind("", "git")
            } else {
                let url = t["url"].as_str().unwrap_or("");
                let title = t["title"].as_str().unwrap_or("");
                let fav = t["favicon"].as_str().unwrap_or("");
                let cid = t["container"].as_u64().unwrap_or(0);
                let cid = if cid != 0 && self.st.borrow().containers.iter().any(|c| c.id == cid) { cid } else { 0 };
                if url.is_empty() || url == "about:blank" {
                    self.add_tab_in("about:blank", cid)
                } else {
                    self.add_tab_lazy(url, title, fav, cid)
                }
            };
            {
                let mut s = self.st.borrow_mut();
                if let Some(tab) = s.tabs.iter_mut().find(|x| x.id == id) { tab.group = gid; }
            }
            created.push(id);
        }
        {
            let mut s = self.st.borrow_mut();
            if !created.is_empty() {
                s.groups.push(PvGroup { id: gid, name, color, collapsed: false });
                s.group_next = gid + 1;
                hib_remove(&mut s.hib_groups, hid);
                hibernated_groups_save(s.hib_next, &s.hib_groups);
            }
            prune_groups_in(&mut s);
        }
        if let Some(&first) = created.first() {
            self.select(first);
        } else {
            self.push_state();
        }
    }

    fn pv_group_delete_h(&self, hid: u64) {
        let removed = {
            let mut s = self.st.borrow_mut();
            let r = hib_remove(&mut s.hib_groups, hid);
            if r { let _ = hibernated_groups_save(s.hib_next, &s.hib_groups); }
            r
        };
        if removed { self.push_state(); }
    }

    fn pv_hibernate_all_groups(&self) {
        let now = unix_secs_now();
        let records: Vec<(Value, Vec<u64>, u64)> = {
            let s = self.st.borrow();
            let gids: Vec<u64> = s.groups.iter().map(|g| g.id).collect();
            let mut records = Vec::new();
            for gid in gids {
                let Some(g) = s.groups.iter().find(|g| g.id == gid) else { continue; };
                let (table, ids) = group_hib_tabs(&s.tabs, gid);
                if ids.is_empty() { continue; }
                records.push((
                    json!({ "name": g.name, "color": g.color, "saved_at": now, "tabs": table }),
                    ids,
                    gid,
                ));
            }
            records
        };
        if records.is_empty() { return; }
        let mut all_ids: Vec<u64> = Vec::new();
        let mut all_gids: Vec<u64> = Vec::new();
        {
            let mut s = self.st.borrow_mut();
            let prev_next = s.hib_next;
            let prev_len = s.hib_groups.len();
            for (rec, ids, gid) in records {
                let mut next = s.hib_next;
                let _ = hib_upsert(&mut next, &mut s.hib_groups, rec);
                s.hib_next = next;
                all_ids.extend(ids);
                all_gids.push(gid);
            }
            if !hibernated_groups_save(s.hib_next, &s.hib_groups) {
                s.hib_groups.truncate(prev_len);
                s.hib_next = prev_next;
                return;
            }
        }
        for id in &all_ids { self.pip_release_tab(*id); }
        let (removed, next, empty) = self.pull_tabs_for_hibernate(&all_ids, &all_gids);
        drop(removed);
        if empty { self.new_tab(); }
        else if let Some(id) = next { self.select(id); }
        else { self.push_state(); }
    }

    fn pv_group_new_tab(&self, gid: u64) {
        if !self.st.borrow().groups.iter().any(|g| g.id == gid) { return; }
        let c = self.new_tab_container();
        let id = self.add_tab_in("about:blank", c);
        {
            let mut s = self.st.borrow_mut();
            if let Some(pos) = s.tabs.iter().position(|t| t.id == id) {
                s.tabs[pos].group = gid;
                let tab = s.tabs.remove(pos);
                let last = s.tabs.iter().rposition(|t| t.group == gid).map(|i| i + 1).unwrap_or(pos.min(s.tabs.len()));
                s.tabs.insert(last, tab);
                prune_groups_in(&mut s);
            }
        }
        self.select(id);
    }

    fn pv_tab_group(&self, tab_id: u64, group: u64) {
        {
            let mut s = self.st.borrow_mut();
            let Some(pos) = s.tabs.iter().position(|t| t.id == tab_id) else { return; };
            if s.tabs[pos].private || s.tabs[pos].pinned.get() { return; }
            if group == 0 {
                s.tabs[pos].group = 0;
                prune_groups_in(&mut s);
            } else {
                if !s.groups.iter().any(|g| g.id == group) { return; }
                s.tabs[pos].group = group;
                let tab = s.tabs.remove(pos);
                let last = s.tabs.iter().rposition(|t| t.group == group).map(|i| i + 1).unwrap_or(pos.min(s.tabs.len()));
                s.tabs.insert(last, tab);
                prune_groups_in(&mut s);
            }
        }
        self.push_state();
    }

    fn pv_tab_drop(&self, tab_id: u64, before: Option<u64>, group: u64) {
        {
            let mut s = self.st.borrow_mut();
            let Some(pos) = s.tabs.iter().position(|t| t.id == tab_id) else { return; };
            if s.tabs[pos].private || s.tabs[pos].pinned.get() { return; }
            // The UI computes the post-drop group (its old group when the landing slot is still
            // inside that group's block, 0 otherwise).
            let order: Vec<u64> = s.tabs.iter().map(|t| t.id).collect();
            let new_order = tab_drop_order(&order, tab_id, before);
            let mut reordered: Vec<PvTab> = Vec::with_capacity(new_order.len());
            let mut old = std::mem::take(&mut s.tabs);
            for id in new_order {
                if let Some(i) = old.iter().position(|t| t.id == id) {
                    reordered.push(old.remove(i));
                }
            }
            s.tabs = reordered;
            let valid = group != 0 && s.groups.iter().any(|g| g.id == group);
            if let Some(t) = s.tabs.iter_mut().find(|t| t.id == tab_id) {
                t.group = if valid { group } else { 0 };
            }
            prune_groups_in(&mut s);
        }
        self.push_state();
    }

    fn with_tab<R>(&self, tab: Option<u64>, f: impl FnOnce(&PvTab) -> R) -> Option<R> {
        let s = self.st.borrow();
        if s.tabs.is_empty() { return None; }
        let want = tab.unwrap_or(s.active);
        s.tabs.iter().find(|t| t.id == want).map(f)
    }
    /// PNG capture of the visible preview pane region (used by drive_preview screenshot).
    fn screenshot_visible(&self) -> Option<(Vec<u8>, u32, u32)> {
        {
            let s = self.st.borrow();
            if !s.open { return None; }
            let t = s.tabs.iter().find(|t| t.id == s.active)?;
            if t.kind != "web" || t.view.is_none() { return None; }
        }
        let undocked = self.st.borrow().undocked;
        let host = self.host_win();
        let (cw, ch) = host.client_size();
        let sc = host.scale();
        let (ox, oy) = winui::client_origin(host.hwnd());
        let (x, y, w, h) = if undocked {
            let top = self.host_top() as f64;
            (ox, oy + (top * sc) as i32, cw, ((ch as f64) - top).max(1.0) as i32)
        } else {
            let (width, rtl) = { let s = self.st.borrow(); (s.width, s.rtl) };
            let left = if rtl { 10.0 } else { (cw as f64 - (width as f64 - 14.0) - 10.0).max(0.0) };
            (
                ox + (left * sc) as i32,
                oy + (120.0 * sc) as i32,
                (((width - 14) as f64) * sc) as i32,
                (((ch as f64) - 130.0) * sc) as i32,
            )
        };
        winui::capture_rect(x, y, w, h)
    }
    fn cred_found(&self, host: &str, username: &str, password: &str) {
        let host = url_host(&format!("https://{}", host));
        if host.is_empty() || password.is_empty() { return; }
        let same = pv_data::passwords_load().iter().any(|e| {
            e["host"].as_str() == Some(host.as_str())
                && e["username"].as_str() == Some(username)
                && e["password"].as_str() == Some(password)
        });
        {
            let mut s = self.st.borrow_mut();
            if same {
                s.pending_cred = None;
            } else {
                s.pending_cred = Some(json!({ "host": host, "username": username, "password": password }));
            }
        }
        self.push_state();
    }
    fn cred_save(&self) {
        let pending = self.st.borrow_mut().pending_cred.take();
        if let Some(p) = pending {
            let mut entries = pv_data::passwords_load();
            pv_data::passwords_upsert(
                &mut entries,
                p["host"].as_str().unwrap_or(""),
                p["username"].as_str().unwrap_or(""),
                p["password"].as_str().unwrap_or(""),
            );
            pv_data::passwords_save(&entries);
        }
        self.push_state();
    }
    fn cred_dismiss(&self) {
        self.st.borrow_mut().pending_cred = None;
        self.push_state();
    }
    fn cred_delete(&self, host: &str, username: &str) {
        let mut entries = pv_data::passwords_load();
        if pv_data::passwords_remove(&mut entries, host, username) {
            pv_data::passwords_save(&entries);
        }
        self.push_state();
    }
    // ---------- browser feature methods (ported from main) ----------
    fn eval_chrome(&self, js: &str) {
        // While undocked the chrome (and every callback it waits on) lives in the detached window.
        if let Some(u) = &*self.undock.borrow() {
            let _ = u.chrome.evaluate_script(js);
            return;
        }
        if let Some(chat) = &*self.chat.borrow() {
            let _ = chat.evaluate_script(js);
        }
    }
    fn chrome_extra_h(&self) -> i32 {
        let s = self.st.borrow();
        (if s.show_bmbar { 26 } else { 0 }) + (if s.pending_cred.is_some() { 30 } else { 0 })
    }
    /// HTML overlays (tab sheet / omnibox / panels) cover the pane: hide the page view so the
    /// HTML layers in the chat webview are visible and clickable.
    fn set_overlay(&self, over: bool) {
        let (open, active, prev_focus) = {
            let mut s = self.st.borrow_mut();
            let prev = s.overlay;
            s.overlay = over;
            (s.open, s.active, prev)
        };
        if open && over {
            // overlay switched on: keep the visible bounds so it returns where it was
        }
        self.sync_content();
        if prev_focus != over {
            let _ = active;
        }
    }
    fn toggle_fill(&self) {
        // fill is a docked-pane mode; while undocked the button docks the window
        if self.undock.borrow().is_some() { self.dock(); return; }
        let fill = { let mut s = self.st.borrow_mut(); s.fill = !s.fill; s.fill };
        if fill { self.st.borrow_mut().open = true; }
        self.sync_content();
        self.sync_chat();
        self.push_state();
    }
    fn set_vertical(&self, on: bool) {
        self.st.borrow_mut().vertical = on;
        self.sync_content();
        self.push_state();
    }
    fn nav(&self, action: &str) {
        let _ = self.with_tab(None, |t| {
            if t.kind != "web" { return; }
            if let Some(v) = &t.view {
                match action {
                    "back" => { let _ = v.go_back(); }
                    "forward" => { let _ = v.go_forward(); }
                    "reload" => { let _ = v.reload(); }
                    "reload_hard" => { let _ = v.evaluate_script("location.reload()"); }
                    "stop" => { let _ = v.evaluate_script("window.stop()"); }
                    _ => {}
                }
            }
        });
        self.push_state();
    }
    fn print_active(&self) {
        let _ = self.with_tab(None, |t| {
            if t.kind == "web" {
                if let Some(v) = &t.view { let _ = v.print(); }
            }
        });
    }
    fn zoom_active(&self, dir: i32) {
        let (id, url) = {
            let s = self.st.borrow();
            let Some(t) = s.tabs.iter().find(|t| t.id == s.active && t.kind == "web") else { return };
            let u = t.url.borrow().clone();
            (t.id, u)
        };
        let cur = self.with_tab(Some(id), |t| t.zoom.get()).unwrap_or(1.0);
        let next = pv_data::zoom_step(cur, dir);
        let _ = self.with_tab(Some(id), |t| {
            t.zoom.set(next);
            if let Some(v) = &t.view { let _ = v.zoom(next); }
        });
        let host = url_host(&url);
        if !host.is_empty() {
            let mut m = pv_data::pagezoom_load();
            m.insert(host, next);
            pv_data::pagezoom_save(&m);
        }
        self.eval_chrome(&format!("window.__pvZoom && window.__pvZoom({id}, {next})"));
        self.push_state();
    }
    fn toggle_bookmark(&self) {
        let info = self.with_tab(None, |t| {
            if t.kind == "web" { Some((t.url.borrow().clone(), t.title.borrow().clone())) } else { None }
        }).flatten();
        if let Some((url, title)) = info {
            if !url.is_empty() && url != "about:blank" {
                browser_db::bookmarks_toggle(&url, &title);
                self.push_state();
            }
        }
    }
    fn reopen_closed_tab(&self) {
        let popped = { self.st.borrow_mut().closed_tabs.pop() };
        if let Some((kind, url, container)) = popped {
            if kind == "web" {
                let cid = if container != 0 && self.st.borrow().containers.iter().any(|c| c.id == container) {
                    container
                } else {
                    0
                };
                let id = self.add_tab_in(if url.is_empty() || url == "about:blank" { "about:blank" } else { &url }, cid);
                self.select(id);
                self.show();
            } else {
                self.open_kind_tab(if kind == "files" { "files" } else { "git" });
            }
        } else {
            self.push_state();
        }
    }
    fn set_pinned(&self, id: u64, pinned: bool) {
        let _ = self.with_tab(Some(id), |t| { t.pinned.set(pinned); });
        self.push_state();
    }
    fn mute_tab(&self, id: u64, muted: bool) {
        let _ = self.with_tab(Some(id), |t| {
            t.muted.set(muted);
            if let Some(v) = &t.view {
                let js = format!(
                    "document.querySelectorAll('video,audio').forEach(function(m){{m.muted={muted};}});"
                );
                let _ = v.evaluate_script(&js);
            }
        });
        self.push_state();
    }
    fn set_bmbar(&self, on: bool, persist_cfg: bool) {
        let changed = {
            let mut s = self.st.borrow_mut();
            let c = s.show_bmbar != on;
            s.show_bmbar = on;
            c
        };
        if !changed && !persist_cfg { return; }
        if persist_cfg {
            let mut cfg = load_config();
            if let Some(obj) = cfg.as_object_mut() {
                obj.insert("showBookmarksBar".into(), json!(on));
            }
            save_config(&cfg);
            self.eval_chrome(&format!(
                "window.__pvConfigSync && window.__pvConfigSync({})",
                json!({ "showBookmarksBar": on })
            ));
        }
        self.sync_content();
        self.push_state();
    }
    fn set_adblock(&self, on: bool, persist_cfg: bool) {
        let changed = {
            let mut s = self.st.borrow_mut();
            let c = s.adblock != on;
            s.adblock = on;
            c
        };
        if !changed && !persist_cfg { return; }
        if persist_cfg {
            let mut cfg = load_config();
            if let Some(obj) = cfg.as_object_mut() {
                obj.insert("adBlock".into(), json!(on));
            }
            save_config(&cfg);
            self.eval_chrome(&format!(
                "window.__pvConfigSync && window.__pvConfigSync({})",
                json!({ "adBlock": on })
            ));
        }
        self.push_state();
    }
    fn set_config_key(&self, key: &str, val: &Value) {
        let allowed = matches!(
            key,
            "searchEngine" | "savedSession" | "pvVertical" | "adBlock" | "showBookmarksBar"
                | "webPersianFont" | "webForceDark"
        );
        if !allowed { return; }
        let mut cfg = load_config();
        if let Some(obj) = cfg.as_object_mut() {
            obj.insert(key.to_string(), val.clone());
        }
        save_config(&cfg);
        match key {
            "savedSession" => {
                pv_data::SAVE_SESSION_ENABLED.store(val.as_bool().unwrap_or(true), Ordering::Relaxed);
            }
            "pvVertical" => self.set_vertical(val.as_bool().unwrap_or(false)),
            "adBlock" => self.set_adblock(val.as_bool().unwrap_or(true), false),
            "showBookmarksBar" => self.set_bmbar(val.as_bool().unwrap_or(false), false),
            "webPersianFont" | "webForceDark" => {
                {
                    let mut s = self.st.borrow_mut();
                    s.web_persian_font = cfg["webPersianFont"].as_bool().unwrap_or(false);
                    s.web_force_dark = cfg["webForceDark"].as_bool().unwrap_or(false);
                }
                self.reapply_user_content(None);
            }
            _ => {}
        }
        self.eval_chrome(&format!(
            "window.__pvConfigSync && window.__pvConfigSync({})",
            json!({ key: val.clone() })
        ));
        self.push_state();
    }
    fn push_downloads(&self) {
        let payload = json!({
            "items": pv_data::downloads_load(),
            "activeCount": ACTIVE_DOWNLOADS.load(Ordering::Relaxed),
        });
        self.eval_chrome(&format!(
            "window.__pvDownloads && window.__pvDownloads({})", payload
        ));
    }
    fn about_info(&self) {
        let rules_count = serde_json::from_str::<Vec<Value>>(ADBLOCK_RULES_JSON)
            .map(|v| v.len())
            .unwrap_or(0);
        let info = json!({
            "version": env!("CARGO_PKG_VERSION"),
            "webkit": wry::webview_version().unwrap_or_else(|_| "—".into()),
            "gtk": "—",
            "adblock": self.st.borrow().adblock,
            "adblockRules": rules_count,
            "passwordsEncrypted": pv_data::passwords_is_encrypted(),
            "db": browser_db::db_stats(),
            "proxyPort": 0,
            "userscriptsCount": pv_data::userscripts_load().len(),
        });
        self.eval_chrome(&format!(
            "window.__pvAboutInfo && window.__pvAboutInfo({})",
            serde_json::to_string(&info).unwrap_or_else(|_| "{}".into())
        ));
    }
    fn clear_browsing_data(&self, range_secs: u64, clear_history: bool, clear_cookies: bool, clear_cache: bool) {
        if clear_history {
            let since = if range_secs > 0 {
                let now = std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map(|d| d.as_secs() as i64)
                    .unwrap_or(0);
                Some(now.saturating_sub(range_secs as i64))
            } else {
                None
            };
            browser_db::history_clear(since);
        }
        if clear_cookies || clear_cache {
            // WebView2 exposes only an all-or-nothing purge per webview.
            let s = self.st.borrow();
            for t in s.tabs.iter() {
                if t.kind == "web" && !t.private {
                    if let Some(v) = &t.view {
                        let _ = v.clear_all_browsing_data();
                    }
                }
            }
        }
        self.eval_chrome("window.__pvDataCleared && window.__pvDataCleared()");
    }
    fn clear_site_data(&self, host: &str) {
        let target = normalize_cred_host(host);
        if target.is_empty() { return; }
        // Cookie-level purge for the host; WebView2 has no per-origin storage listing here.
        let s = self.st.borrow();
        for t in s.tabs.iter() {
            if t.kind != "web" { continue; }
            let Some(v) = &t.view else { continue };
            if let Ok(cookies) = v.cookies() {
                for c in cookies {
                    let dom = c.domain().unwrap_or("").trim_start_matches('.').to_lowercase();
                    if dom == target || dom.ends_with(&format!(".{target}")) || target.ends_with(&format!(".{dom}")) {
                        let _ = v.delete_cookie(&c);
                    }
                }
            }
        }
        drop(s);
        self.eval_chrome(&format!(
            "window.__pvSiteCleared && window.__pvSiteCleared({})", js_str(&target)
        ));
    }
    fn open_file_path(&self, path: &str) {
        self.open_kind_tab("files");
        self.eval_chrome(&format!(
            "window.__filesOpenPath && window.__filesOpenPath({})", js_str(path)
        ));
    }
    fn push_thumb(&self, url: &str) {
        let mut data = String::new();
        if let Ok(bytes) = std::fs::read(pv_data::thumb_path(url)) {
            if !bytes.is_empty() {
                data = format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(&bytes));
            }
        }
        if data.is_empty() {
            let same = self.with_tab(None, |t| t.kind == "web" && t.url.borrow().as_str() == url).unwrap_or(false);
            if same {
                if let Some((png, _w, _h)) = self.screenshot_visible() {
                    let p = pv_data::thumb_path(url);
                    if let Some(dir) = p.parent() { let _ = std::fs::create_dir_all(dir); }
                    let _ = std::fs::write(&p, &png);
                    data = format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(&png));
                }
            }
        }
        if !data.is_empty() {
            self.eval_chrome(&format!(
                "window.__pvThumb && window.__pvThumb({}, {})", js_str(url), js_str(&data)
            ));
        }
    }
    fn find_open(&self) {
        self.st.borrow_mut().find_open = true;
        self.push_state();
    }
    fn find_query(&self, query: &str) {
        {
            let mut s = self.st.borrow_mut();
            s.find_open = true;
            s.find_query = query.to_string();
        }
        let q = js_str(query);
        let _ = self.with_tab(None, |t| {
            if t.kind == "web" {
                if let Some(v) = &t.view {
                    let _ = v.evaluate_script(&format!("window.find && window.find({q}, false, false, true)"));
                }
            }
        });
    }
    fn find_step(&self, next: bool) {
        let q = { let s = self.st.borrow(); js_str(&s.find_query) };
        let _ = self.with_tab(None, |t| {
            if t.kind == "web" {
                if let Some(v) = &t.view {
                    let _ = v.evaluate_script(&format!("window.find && window.find({q}, false, {}, true)", if next { "false" } else { "true" }));
                }
            }
        });
    }
    fn find_close(&self) {
        self.st.borrow_mut().find_open = false;
        self.push_state();
    }
    /// Restore the saved tab session at launch (config `savedSession: false` disables it).
    fn restore_session(&self) {
        let cfg = load_config();
        let enabled = cfg["savedSession"].as_bool().unwrap_or(true);
        pv_data::SAVE_SESSION_ENABLED.store(enabled, Ordering::Relaxed);
        if !enabled { return; }
        let Some(saved) = pv_data::session_load() else { return; };
        let tabs = saved["tabs"].as_array().cloned().unwrap_or_default();
        let saved_open = saved["open"].as_bool().unwrap_or(false);
        let want_active = saved["active"].as_u64().unwrap_or(0) as usize;
        let saved_groups: Vec<PvGroup> = {
            let mut seen = std::collections::HashSet::new();
            saved["groups"].as_array().map(|arr| arr.iter().filter_map(|g| {
                let id = g["id"].as_u64()?;
                if id == 0 || !seen.insert(id) { return None; }
                let name = group_name_clean(g["name"].as_str().unwrap_or(""));
                let color = group_color(g["color"].as_str().unwrap_or(""));
                let collapsed = g["collapsed"].as_bool().unwrap_or(false);
                Some(PvGroup { id, name, color, collapsed })
            }).collect()).unwrap_or_default()
        };
        let saved_group_ids: std::collections::HashSet<u64> = saved_groups.iter().map(|g| g.id).collect();
        let mut ids = Vec::new();
        let mut want_groups: Vec<(u64, u64)> = Vec::new();
        for t in tabs {
            let kind = t["kind"].as_str().unwrap_or("web");
            let url = t["url"].as_str().unwrap_or("");
            let title = t["title"].as_str().unwrap_or("");
            let fv = t["favicon"].as_str().unwrap_or("");
            let id = match kind {
                "files" => self.add_tab_kind("", "files"),
                "git" => self.add_tab_kind("", "git"),
                _ => {
                    if url.is_empty() || url == "about:blank" { continue; }
                    let cid = t["container"].as_u64().unwrap_or(0);
                    let cid = if cid != 0 && self.st.borrow().containers.iter().any(|c| c.id == cid) { cid } else { 0 };
                    self.add_tab_lazy(url, title, fv, cid)
                }
            };
            let gid = t["group"].as_u64().unwrap_or(0);
            let pinned = t["pinned"].as_bool().unwrap_or(false);
            if pinned {
                self.set_pinned(id, true);
            }
            ids.push(id);
            if !pinned && gid > 0 && saved_group_ids.contains(&gid) {
                want_groups.push((id, gid));
            }
        }
        if ids.is_empty() { return; }
        {
            let mut used: std::collections::HashSet<u64> = std::collections::HashSet::new();
            let mut s = self.st.borrow_mut();
            for (tid, gid) in want_groups {
                if let Some(tab) = s.tabs.iter_mut().find(|x| x.id == tid) {
                    if tab.private || tab.pinned.get() { continue; }
                    tab.group = gid;
                    used.insert(gid);
                }
            }
            let mut restored_groups = Vec::new();
            for g in saved_groups {
                if used.contains(&g.id) { restored_groups.push(g); }
            }
            s.groups = restored_groups;
            s.group_next = s.groups.iter().map(|g| g.id).max().unwrap_or(0).saturating_add(1).max(1);
        }
        let active = ids.get(want_active.min(ids.len() - 1)).copied().unwrap_or(ids[0]);
        {
            let mut s = self.st.borrow_mut();
            let gid = s.tabs.iter().find(|t| t.id == active).map(|t| t.group).unwrap_or(0);
            if gid != 0 {
                if let Some(g) = s.groups.iter_mut().find(|g| g.id == gid) { g.collapsed = false; }
            }
        }
        self.select(active);
        if saved_open {
            self.show();
        } else {
            self.push_state();
        }
    }
}

static DS_BUSY: AtomicBool = AtomicBool::new(false);

/// Persist a DeepSeek-web Q&A as ordinary user/assistant rows so the chat survives a reopen.
fn save_web_turn(sid: &str, user_text: &str, answer: &str) {
    if sid.is_empty() { return; }
    let Ok(conn) = rusqlite::Connection::open(hermes_home().join("state.db")) else { return };
    let _ = conn.busy_timeout(Duration::from_secs(3));
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs_f64()).unwrap_or(0.0);
    let bits = now.to_bits();
    let uid = |k: u64| format!("{:016x}{:016x}", bits ^ k.wrapping_mul(0x9e3779b97f4a7c15), bits.rotate_left(17) ^ k);
    let ok = conn.execute(
        "INSERT INTO messages (session_id, role, content, timestamp, message_uid, active, compacted) VALUES (?1, 'user', ?2, ?3, ?4, 1, 0)",
        rusqlite::params![sid, user_text, now, uid(1)]).is_ok()
        && conn.execute(
        "INSERT INTO messages (session_id, role, content, timestamp, message_uid, active, compacted, finish_reason) VALUES (?1, 'assistant', ?2, ?3, ?4, 1, 0, 'stop')",
        rusqlite::params![sid, answer, now + 0.01, uid(2)]).is_ok();
    if ok {
        let _ = conn.execute("UPDATE messages SET display_order = id WHERE session_id = ?1 AND display_order IS NULL",
                             rusqlite::params![sid]);
        // The DeepSeek route never reaches the agent, so nothing else names the chat; use the
        // question itself (without the leading ? / ؟), only when no title exists yet.
        let title: String = user_text.trim_start_matches(['?', '؟']).split_whitespace().collect::<Vec<_>>().join(" ");
        let title: String = title.chars().take(80).collect();
        let _ = conn.execute("UPDATE sessions SET title = ?2, title_source = 'user' WHERE id = ?1 AND COALESCE(title, '') = ''",
                             rusqlite::params![sid, title]);
        let _ = conn.execute("UPDATE sessions SET message_count = COALESCE(message_count, 0) + 2, last_activity_at = ?2 WHERE id = ?1",
                             rusqlite::params![sid, now]);
    }
}

fn ds_chats_path() -> PathBuf { home().join(".cache/hermes-lite/ds_chats.json") }

fn ds_chats_load() -> HashMap<String, String> {
    std::fs::read_to_string(ds_chats_path()).ok()
        .and_then(|s| serde_json::from_str::<HashMap<String, String>>(&s).ok())
        .unwrap_or_default()
}

/// DeepSeek conversation path ("/a/chat/s/<id>") already used by this Hermes chat, if any.
fn ds_chat_get(sid: &str) -> String {
    ds_chats_load().get(sid).cloned().unwrap_or_default()
}

fn ds_chat_set(sid: &str, path: &str) {
    let mut m = ds_chats_load();
    if m.get(sid).map(|p| p.as_str()) == Some(path) { return; }
    m.insert(sid.to_string(), path.to_string());
    let file = ds_chats_path();
    if let Some(dir) = file.parent() { let _ = std::fs::create_dir_all(dir); }
    if let Ok(s) = serde_json::to_string(&m) { let _ = std::fs::write(file, s); }
}

/// UI-thread timers replacing GTK's `glib::timeout_add_local`: the Windows message loop
/// runs each due closure; returning false unregisters it.
struct TimerEntry {
    every: Duration,
    last: std::time::Instant,
    f: Box<dyn FnMut() -> bool>,
}

/// Preview-pane commands coming from the chat UI over IPC. They are queued and executed on
/// the UI-thread timer loop, never inside the WebView2 IPC callback: creating a preview
/// WebView2 (environment + controller) there runs wry's `wait_with_pump` nested message loop
/// inside the chat webview's WebMessageReceived handler, which wedges the WebView2 runtime
/// (the button click froze the whole window). Same reason the MCP bridge calls are timed.
fn is_preview_cmd(cmd: &str) -> bool {
    matches!(
        cmd,
        "preview_toggle" | "pv_navigate" | "pv_back" | "pv_forward" | "pv_stop" | "pv_reload"
            | "pv_reload_hard" | "pv_reopen_tab" | "pv_print" | "pv_find_open" | "pv_find"
            | "pv_find_step" | "pv_find_close" | "pv_adblock_toggle" | "pv_bmbar_toggle"
            | "pv_zoom" | "pv_new_tab" | "pv_new_private_tab" | "pv_select_tab" | "pv_mute_tab"
            | "pv_pin_tab" | "pv_close_tab" | "pv_close_pane" | "pv_overlay" | "pv_fill"
            | "pv_undock" | "pv_chrome_h" | "pv_thumb" | "pv_open_file" | "pv_files_tab"
            | "pv_git_tab" | "pv_width" | "pv_width_done" | "pv_userscripts_list"
            | "pv_userscript_save" | "pv_userscript_toggle" | "pv_userscript_delete"
            | "pv_set_config_key" | "pv_about_info" | "pv_bookmark_toggle" | "pv_bookmark_remove"
            | "pv_bookmark_remove_id" | "pv_bookmark_add" | "pv_bookmark_update"
            | "pv_bookmark_import_sources" | "pv_bookmark_import" | "pv_bookmark_import_html"
            | "pv_bookmark_export_html" | "pv_history" | "pv_history_page" | "pv_history_delete"
            | "pv_history_clear" | "pv_perms_list" | "pv_perm_set" | "pv_perm_delete"
            | "pv_clear_browsing_data" | "pv_clear_site_data" | "pv_cred_save"
            | "pv_cred_dismiss" | "pv_cred_delete" | "pv_cred_edit" | "pv_cred_import_csv"
            | "pv_cred_reveal" | "pv_cred_copy" | "pv_cred_add" | "pv_downloads_list"
            | "pv_download_cancel" | "pv_download_open" | "pv_download_folder"
            | "pv_download_remove" | "pv_download_clear" | "ds_ask"
            | "pv_new_tab_in" | "pv_move_tab" | "pv_container_save" | "pv_container_delete"
            | "pv_group_new" | "pv_group_update" | "pv_group_collapse" | "pv_group_ungroup"
            | "pv_group_close" | "pv_group_hibernate" | "pv_group_restore" | "pv_group_delete_h"
            | "pv_hibernate_all_groups" | "pv_group_new_tab" | "pv_tab_group" | "pv_tab_drop"
            | "pv_panel_ctx" | "pip_open" | "pip_ipc" | "pip_open_tab"
    )
}

fn run_preview_cmd(pv: &PreviewCtl, timers: &Timers, js_tx: &mpsc::Sender<String>, msg: &Value) {
    match msg["cmd"].as_str().unwrap_or("") {
        "preview_toggle" => pv.toggle(),
        "pv_navigate" => {
            let url = normalize_url(msg["url"].as_str().unwrap_or(""));
            if !url.is_empty() {
                if msg["new_tab"].as_bool().unwrap_or(false) {
                    pv.open_url(&url, true);
                } else if let Some(id) = pv.active_id() {
                    pv.load_tab(id, &url);
                    pv.show();
                } else {
                    pv.open_url(&url, true);
                }
            }
        }
        "pv_back" => pv.nav("back"),
        "pv_forward" => pv.nav("forward"),
        "pv_stop" => pv.nav("stop"),
        "pv_reload" => pv.nav("reload"),
        "pv_reload_hard" => pv.nav("reload_hard"),
        "pv_reopen_tab" => pv.reopen_closed_tab(),
        "pv_print" => pv.print_active(),
        "pv_find_open" => pv.find_open(),
        "pv_find" => pv.find_query(msg["query"].as_str().unwrap_or("")),
        "pv_find_step" => pv.find_step(msg["next"].as_bool().unwrap_or(true)),
        "pv_find_close" => pv.find_close(),
        "pv_adblock_toggle" => {
            let cur = pv.st.borrow().adblock;
            pv.set_adblock(!cur, true);
        }
        "pv_bmbar_toggle" => {
            let cur = pv.st.borrow().show_bmbar;
            pv.set_bmbar(!cur, true);
        }
        "pv_zoom" => pv.zoom_active(msg["dir"].as_i64().unwrap_or(0) as i32),
        "pv_new_tab" => pv.new_tab(),
        "pv_new_private_tab" => {
            let id = pv.add_tab_kind_full("", "web", true, false);
            pv.select(id);
            pv.show();
        }
        "pv_new_tab_in" => {
            if let Some(cid) = msg["container"].as_u64() {
                let valid = cid == 0 || pv.st.borrow().containers.iter().any(|c| c.id == cid);
                if valid { pv.new_tab_in(cid); }
            }
        }
        "pv_move_tab" => {
            if let (Some(tab), Some(cid)) = (msg["tab"].as_u64(), msg["container"].as_u64()) {
                pv.move_tab_to_container(tab, cid);
            }
        }
        "pv_container_save" => {
            let id = msg["id"].as_u64().unwrap_or(0);
            let name = msg["name"].as_str().unwrap_or("");
            let color = msg["color"].as_str().unwrap_or("");
            let payload = match pv.container_save(id, name, color) {
                Ok(id2) => json!({ "ok": true, "id": id2 }),
                Err(e) => json!({ "ok": false, "error": e }),
            };
            pv.eval_chrome(&format!(
                "window.__pvContainerSaved && window.__pvContainerSaved({})",
                payload
            ));
        }
        "pv_container_delete" => {
            if let Some(id) = msg["id"].as_u64() { pv.delete_container(id); }
        }
        "pv_group_new" => {
            let tabs: Vec<u64> = msg["tabs"].as_array()
                .map(|a| a.iter().filter_map(|v| v.as_u64()).collect())
                .unwrap_or_default();
            let color = msg["color"].as_str().unwrap_or("");
            let name = msg["name"].as_str().unwrap_or("");
            if let Some(gid) = pv.pv_group_new(&tabs, color, name) {
                pv.eval_chrome(&format!(
                    "window.__pvGroupCreated && window.__pvGroupCreated({})",
                    gid
                ));
            }
        }
        "pv_group_update" => {
            if let Some(gid) = msg["group"].as_u64() {
                pv.pv_group_update(gid, msg["name"].as_str(), msg["color"].as_str());
            }
        }
        "pv_group_collapse" => {
            if let Some(gid) = msg["group"].as_u64() {
                pv.pv_group_collapse(gid, msg["collapsed"].as_bool().unwrap_or(false));
            }
        }
        "pv_group_ungroup" => {
            if let Some(gid) = msg["group"].as_u64() { pv.pv_group_ungroup(gid); }
        }
        "pv_group_close" => {
            if let Some(gid) = msg["group"].as_u64() { pv.pv_group_close(gid); }
        }
        "pv_group_hibernate" => {
            if let Some(gid) = msg["group"].as_u64() { pv.pv_group_hibernate(gid); }
        }
        "pv_group_restore" => {
            if let Some(hid) = msg["id"].as_u64() { pv.pv_group_restore(hid); }
        }
        "pv_group_delete_h" => {
            if let Some(hid) = msg["id"].as_u64() { pv.pv_group_delete_h(hid); }
        }
        "pv_hibernate_all_groups" => pv.pv_hibernate_all_groups(),
        "pv_group_new_tab" => {
            if let Some(gid) = msg["group"].as_u64() { pv.pv_group_new_tab(gid); }
        }
        "pv_tab_group" => {
            if let (Some(tab), Some(gid)) = (msg["tab"].as_u64(), msg["group"].as_u64()) {
                pv.pv_tab_group(tab, gid);
            }
        }
        "pv_tab_drop" => {
            if let Some(tab) = msg["tab"].as_u64() {
                pv.pv_tab_drop(tab, msg["before"].as_u64(), msg["group"].as_u64().unwrap_or(0));
            }
        }
        "pv_panel_ctx" => {
            pv.st.borrow_mut().panel_project = msg["project"].as_str().unwrap_or("").to_string();
            pv.st.borrow_mut().panel_root = msg["root"].as_str().unwrap_or("").to_string();
            pv.push_state();
        }
        "pip_open" => {
            if let Some(cfg) = pip_cfg_from_msg(msg) {
                pv.open_pip(PipSource::Files, &cfg);
            }
        }
        "pip_open_tab" => {
            if let (Some(id), Some(cfg)) = (msg["tab"].as_u64(), pip_cfg_from_msg(msg)) {
                pv.open_pip(PipSource::Web(id), &cfg);
            }
        }
        "pip_ipc" => pv.handle_pip_chrome_ipc(msg),
        "pv_select_tab" => {
            if let Some(id) = msg["tab"].as_u64() {
                pv.select(id);
                pv.show();
            }
        }
        "pv_mute_tab" => {
            if let Some(id) = msg["tab"].as_u64() {
                pv.mute_tab(id, msg["muted"].as_bool().unwrap_or(false));
            }
        }
        "pv_pin_tab" => {
            if let Some(id) = msg["tab"].as_u64() {
                pv.set_pinned(id, msg["pinned"].as_bool().unwrap_or(false));
            }
        }
        "pv_close_tab" => {
            if let Some(id) = msg["tab"].as_u64() {
                pv.close_tab(id);
            }
        }
        "pv_close_pane" => pv.hide(),
        "pv_overlay" => pv.set_overlay(msg["over"].as_bool().unwrap_or(false)),
        "pv_fill" => pv.toggle_fill(),
        // Detached browser window is not ported yet: keep the docked pane and report state.
        "pv_undock" => pv.undock(),
        "pv_chrome_h" => {}
        "pv_thumb" => pv.push_thumb(msg["url"].as_str().unwrap_or("")),
        "pv_open_file" => pv.open_file_path(msg["path"].as_str().unwrap_or("")),
        "pv_files_tab" => pv.open_kind_tab("files"),
        "pv_git_tab" => pv.open_kind_tab("git"),
        "pv_width" => {
            if let Some(w) = msg["width"].as_i64() {
                pv.set_width(w as i32);
            }
        }
        "pv_width_done" => pv.save_width(),
        // ----- user scripts / styles -----
        "pv_userscripts_list" => {
            let list = pv_data::userscripts_load();
            pv.eval_chrome(&format!(
                "window.__pvUserscriptsData && window.__pvUserscriptsData({})",
                serde_json::to_string(&list).unwrap_or_else(|_| "[]".into())
            ));
        }
        "pv_userscript_save" => {
            let id_in = msg["id"].as_str().unwrap_or("").trim().to_string();
            let name = msg["name"].as_str().unwrap_or("").trim().to_string();
            let kind = if msg["kind"].as_str() == Some("js") { "js" } else { "css" };
            let pat = msg["match"].as_str().unwrap_or("*").trim().to_string();
            let code = msg["code"].as_str().unwrap_or("").to_string();
            let enabled = msg["enabled"].as_bool().unwrap_or(true);
            if !name.is_empty() && !code.trim().is_empty() {
                let mut list = pv_data::userscripts_load();
                let sid = if id_in.is_empty() { format!("us-{}", pv_data::new_ctx_nonce(0)) } else { id_in };
                let item = json!({
                    "id": sid, "name": name, "kind": kind,
                    "match": if pat.is_empty() { "*".to_string() } else { pat },
                    "code": code, "enabled": enabled,
                });
                if let Some(pos) = list.iter().position(|x| x["id"].as_str() == Some(sid.as_str())) {
                    list[pos] = item;
                } else {
                    list.push(item);
                }
                pv_data::userscripts_save(&list);
                pv.reapply_user_content(None);
                pv.eval_chrome(&format!(
                    "window.__pvUserscriptsData && window.__pvUserscriptsData({})",
                    serde_json::to_string(&list).unwrap_or_else(|_| "[]".into())
                ));
            }
        }
        "pv_userscript_toggle" => {
            let sid = msg["id"].as_str().unwrap_or("");
            let mut list = pv_data::userscripts_load();
            if let Some(it) = list.iter_mut().find(|x| x["id"].as_str() == Some(sid)) {
                let cur = it["enabled"].as_bool().unwrap_or(true);
                it["enabled"] = json!(msg["enabled"].as_bool().unwrap_or(!cur));
                pv_data::userscripts_save(&list);
                pv.reapply_user_content(None);
            }
            pv.eval_chrome(&format!(
                "window.__pvUserscriptsData && window.__pvUserscriptsData({})",
                serde_json::to_string(&list).unwrap_or_else(|_| "[]".into())
            ));
        }
        "pv_userscript_delete" => {
            let sid = msg["id"].as_str().unwrap_or("");
            let mut list = pv_data::userscripts_load();
            list.retain(|x| x["id"].as_str() != Some(sid));
            pv_data::userscripts_save(&list);
            pv.reapply_user_content(None);
            pv.eval_chrome(&format!(
                "window.__pvUserscriptsData && window.__pvUserscriptsData({})",
                serde_json::to_string(&list).unwrap_or_else(|_| "[]".into())
            ));
        }
        "pv_set_config_key" => {
            pv.set_config_key(msg["key"].as_str().unwrap_or(""), &msg["value"]);
        }
        "pv_about_info" => pv.about_info(),
        // ----- bookmarks -----
        "pv_bookmark_toggle" => pv.toggle_bookmark(),
        "pv_bookmark_remove" => {
            if let Some(u) = msg["url"].as_str() {
                if browser_db::bookmarks_remove_url(u) { pv.push_state(); }
            }
        }
        "pv_bookmark_remove_id" => {
            if let Some(id) = msg["id"].as_i64() {
                if browser_db::bookmarks_remove_id(id) { pv.push_state(); }
            }
        }
        "pv_bookmark_add" => {
            let url = normalize_url(msg["url"].as_str().unwrap_or(""));
            let title = msg["title"].as_str().unwrap_or("");
            let folder = msg["folder"].as_str().unwrap_or("");
            let on_bar = msg["on_bar"].as_bool().unwrap_or(true);
            if browser_db::bookmarks_upsert(&url, title, folder, on_bar) {
                pv.push_state();
            }
        }
        "pv_bookmark_update" => {
            let id = msg["id"].as_i64().unwrap_or(0);
            let url = normalize_url(msg["url"].as_str().unwrap_or(""));
            let title = msg["title"].as_str().unwrap_or("");
            let folder = msg["folder"].as_str().unwrap_or("");
            let on_bar = msg["on_bar"].as_bool().unwrap_or(true);
            if id > 0 && browser_db::bookmarks_update(id, title, &url, folder, on_bar) {
                pv.push_state();
            }
        }
        "pv_bookmark_import_sources" => {
            let sources = browser_db::discover_import_sources();
            pv.eval_chrome(&format!(
                "window.__pvImportSources && window.__pvImportSources({})",
                serde_json::to_string(&sources).unwrap_or_else(|_| "[]".into())
            ));
        }
        "pv_bookmark_import" => {
            let source_id = msg["sourceId"].as_str().unwrap_or("");
            match browser_db::import_bookmarks_from_source(source_id) {
                Ok(count) => {
                    pv.push_state();
                    pv.eval_chrome(&format!(
                        "window.__pvImportDone && window.__pvImportDone({})",
                        json!({ "kind": "bookmarks", "ok": true, "count": count })
                    ));
                }
                Err(e) => {
                    pv.eval_chrome(&format!(
                        "window.__pvImportDone && window.__pvImportDone({})",
                        json!({ "kind": "bookmarks", "ok": false, "error": e })
                    ));
                }
            }
        }
        "pv_bookmark_import_html" => {
            let tx = js_tx.clone();
            std::thread::spawn(move || {
                let picked = rfd::FileDialog::new()
                    .add_filter("HTML Bookmarks", &["html", "htm"])
                    .pick_file();
                let Some(path) = picked else { return };
                let payload = match std::fs::read_to_string(&path) {
                    Ok(html) => {
                        let items = browser_db::parse_html_bookmarks(&html);
                        let n = items.len();
                        let added = browser_db::import_bookmarks_from_items(items);
                        let _ = n;
                        json!({ "kind": "bookmarks", "ok": true, "count": added })
                    }
                    Err(e) => json!({ "kind": "bookmarks", "ok": false, "error": e.to_string() }),
                };
                let _ = tx.send(format!("window.__pvImportDone && window.__pvImportDone({})", payload));
            });
        }
        "pv_bookmark_export_html" => {
            std::thread::spawn(move || {
                let Some(path) = rfd::FileDialog::new()
                    .set_file_name("bookmarks.html")
                    .add_filter("HTML", &["html", "htm"])
                    .save_file()
                else { return };
                let data = browser_db::bookmarks_list();
                let items = data["items"].as_array().cloned().unwrap_or_default();
                let html = browser_db::export_bookmarks_html(&items);
                let _ = std::fs::write(path, html);
            });
        }
        // ----- history -----
        "pv_history" => {
            let id = msg["id"].as_u64().unwrap_or(0);
            let query = msg["query"].as_str().unwrap_or("");
            let limit = msg["limit"].as_u64().unwrap_or(8).clamp(1, 30) as usize;
            let open_tabs: Vec<(u64, String, String)> = {
                let s = pv.st.borrow();
                s.tabs.iter().filter(|t| t.kind == "web")
                    .map(|t| (t.id, t.url.borrow().clone(), t.title.borrow().clone()))
                    .collect()
            };
            let items = browser_db::omnibox_suggest(query, &open_tabs, limit);
            pv.eval_chrome(&format!(
                "window.__pvHistory && window.__pvHistory({id}, {})",
                serde_json::to_string(&items).unwrap_or_else(|_| "[]".into())
            ));
        }
        "pv_history_page" => {
            let id = msg["id"].as_u64().unwrap_or(0);
            let query = msg["query"].as_str().unwrap_or("");
            let page = msg["page"].as_u64().unwrap_or(0) as usize;
            let limit = msg["limit"].as_u64().unwrap_or(50).clamp(1, 500) as usize;
            let js = history_page_js(id, query, page, limit);
            pv.eval_chrome(&js);
        }
        "pv_history_delete" => {
            let id = msg["id"].as_u64().unwrap_or(0);
            let query = msg["query"].as_str().unwrap_or("");
            let page = msg["page"].as_u64().unwrap_or(0) as usize;
            let limit = msg["limit"].as_u64().unwrap_or(50).clamp(1, 500) as usize;
            let urls: Vec<String> = msg["urls"].as_array().map(|a| {
                a.iter().filter_map(|v| v.as_str().map(String::from)).collect()
            }).unwrap_or_default();
            browser_db::history_remove(&urls);
            let js = history_page_js(id, query, page, limit);
            pv.eval_chrome(&js);
        }
        "pv_history_clear" => {
            let id = msg["id"].as_u64().unwrap_or(0);
            let query = msg["query"].as_str().unwrap_or("");
            let page = msg["page"].as_u64().unwrap_or(0) as usize;
            let limit = msg["limit"].as_u64().unwrap_or(50).clamp(1, 500) as usize;
            browser_db::history_clear(None);
            let js = history_page_js(id, query, page, limit);
            pv.eval_chrome(&js);
        }
        // ----- site permissions + data clearing -----
        "pv_perms_list" => {
            let list = browser_db::perm_list();
            pv.eval_chrome(&format!(
                "window.__pvPerms && window.__pvPerms({})",
                serde_json::to_string(&list).unwrap_or_else(|_| "[]".into())
            ));
        }
        "pv_perm_set" => {
            browser_db::perm_set(
                msg["host"].as_str().unwrap_or(""),
                msg["kind"].as_str().unwrap_or(""),
                msg["allow"].as_bool().unwrap_or(false),
            );
            let list = browser_db::perm_list();
            pv.eval_chrome(&format!(
                "window.__pvPerms && window.__pvPerms({})",
                serde_json::to_string(&list).unwrap_or_else(|_| "[]".into())
            ));
        }
        "pv_perm_delete" => {
            browser_db::perm_delete(
                msg["host"].as_str().unwrap_or(""),
                msg["kind"].as_str().unwrap_or(""),
            );
            let list = browser_db::perm_list();
            pv.eval_chrome(&format!(
                "window.__pvPerms && window.__pvPerms({})",
                serde_json::to_string(&list).unwrap_or_else(|_| "[]".into())
            ));
        }
        "pv_clear_browsing_data" => {
            let range = msg["rangeSecs"].as_u64().unwrap_or(0);
            let hist = msg["history"].as_bool().unwrap_or(true);
            let cookies = msg["cookies"].as_bool().unwrap_or(true);
            let cache = msg["cache"].as_bool().unwrap_or(true);
            pv.clear_browsing_data(range, hist, cookies, cache);
        }
        "pv_clear_site_data" => pv.clear_site_data(msg["host"].as_str().unwrap_or("")),
        // ----- saved logins -----
        "pv_cred_save" => pv.cred_save(),
        "pv_cred_dismiss" => pv.cred_dismiss(),
        "pv_cred_delete" => pv.cred_delete(
            msg["host"].as_str().unwrap_or(""),
            msg["username"].as_str().unwrap_or(""),
        ),
        "pv_cred_edit" => {
            let old_host = msg["oldHost"].as_str().unwrap_or("");
            let old_user = msg["oldUsername"].as_str().unwrap_or("");
            let new_host = normalize_cred_host(msg["host"].as_str().unwrap_or(""));
            let new_user = msg["username"].as_str().unwrap_or("").trim();
            let new_pass = msg["password"].as_str().unwrap_or("");
            let mut changed = false;
            if !new_host.is_empty() {
                let mut entries = pv_data::passwords_load();
                let kept = if new_pass.is_empty() {
                    entries.iter()
                        .find(|e| e["host"].as_str() == Some(old_host) && e["username"].as_str() == Some(old_user))
                        .and_then(|e| e["password"].as_str().map(String::from))
                        .unwrap_or_default()
                } else {
                    new_pass.to_string()
                };
                if !kept.is_empty() {
                    pv_data::passwords_remove(&mut entries, old_host, old_user);
                    pv_data::passwords_upsert(&mut entries, &new_host, new_user, &kept);
                    pv_data::passwords_save(&entries);
                    changed = true;
                }
            }
            let _ = changed;
            pv.push_state();
        }
        "pv_cred_import_csv" => {
            let tx = js_tx.clone();
            std::thread::spawn(move || {
                let Some(path) = rfd::FileDialog::new()
                    .add_filter("CSV", &["csv"])
                    .pick_file()
                else { return };
                let payload = match std::fs::read_to_string(&path) {
                    Ok(csv) => {
                        let rows = browser_db::parse_passwords_csv(&csv);
                        let mut entries = pv_data::passwords_load();
                        let mut n = 0;
                        for (host, user, pass) in rows {
                            let h = normalize_cred_host(&host);
                            if h.is_empty() || pass.is_empty() { continue; }
                            pv_data::passwords_upsert(&mut entries, &h, user.trim(), &pass);
                            n += 1;
                        }
                        pv_data::passwords_save(&entries);
                        json!({ "kind": "passwords", "ok": true, "count": n })
                    }
                    Err(e) => json!({ "kind": "passwords", "ok": false, "error": e.to_string() }),
                };
                let _ = tx.send(format!("window.__pvImportDone && window.__pvImportDone({})", payload));
            });
        }
        "pv_cred_reveal" => {
            let id = msg["id"].as_u64().unwrap_or(0);
            let host = msg["host"].as_str().unwrap_or("");
            let user = msg["username"].as_str().unwrap_or("");
            let pass = pv_data::cred_password(host, user).unwrap_or_default();
            pv.eval_chrome(&format!(
                "window.__pvCredPass && window.__pvCredPass({id}, {})", js_str(&pass)
            ));
        }
        "pv_cred_copy" => {
            let id = msg["id"].as_u64().unwrap_or(0);
            let host = msg["host"].as_str().unwrap_or("");
            let user = msg["username"].as_str().unwrap_or("");
            let field = msg["field"].as_str().unwrap_or("username");
            let value = if field == "password" {
                pv_data::cred_password(host, user).unwrap_or_default()
            } else {
                user.to_string()
            };
            if let Ok(mut cb) = arboard::Clipboard::new() {
                let _ = cb.set_text(value);
            }
            pv.eval_chrome(&format!(
                "window.__pvCredCopied && window.__pvCredCopied({id}, {})", js_str(field)
            ));
        }
        "pv_cred_add" => {
            let host = normalize_cred_host(msg["host"].as_str().unwrap_or(""));
            let user = msg["username"].as_str().unwrap_or("").trim();
            let pass = msg["password"].as_str().unwrap_or("");
            let mut ok = false;
            if !host.is_empty() && !pass.is_empty() {
                let mut entries = pv_data::passwords_load();
                pv_data::passwords_upsert(&mut entries, &host, user, pass);
                pv_data::passwords_save(&entries);
                ok = true;
                pv.push_state();
            }
            pv.eval_chrome(&format!("window.__pvCredAdded && window.__pvCredAdded({ok})"));
        }
        // ----- downloads -----
        "pv_downloads_list" => pv.push_downloads(),
        "pv_download_cancel" => {
            let id = msg["id"].as_u64().unwrap_or(0);
            let mut entries = pv_data::downloads_load();
            for e in entries.iter_mut() {
                if e["id"].as_u64() == Some(id) && e["state"].as_str() == Some("active") {
                    e["state"] = json!("cancelled");
                    e["error"] = json!("cancelled");
                }
            }
            pv_data::downloads_save(&entries);
            pv.push_downloads();
            pv.push_state();
        }
        "pv_download_open" => {
            let path = msg["path"].as_str().unwrap_or("").to_string();
            if !path.is_empty() {
                std::thread::spawn(move || platform::open_path(&path, "default"));
            }
        }
        "pv_download_folder" => {
            let path = msg["path"].as_str().unwrap_or("").to_string();
            if !path.is_empty() {
                std::thread::spawn(move || platform::open_path(&path, "folder"));
            }
        }
        "pv_download_remove" => {
            let id = msg["id"].as_u64().unwrap_or(0);
            let mut entries = pv_data::downloads_load();
            entries.retain(|e| !(e["id"].as_u64() == Some(id) && e["state"].as_str() != Some("active")));
            pv_data::downloads_save(&entries);
            pv.push_downloads();
            pv.push_state();
        }
        "pv_download_clear" => {
            let mut entries = pv_data::downloads_load();
            pv_data::downloads_clear_finished(&mut entries);
            pv_data::downloads_save(&entries);
            pv.push_downloads();
            pv.push_state();
        }
        "ds_ask" => {
            let id = msg["id"].as_u64().unwrap_or(0);
            let sid = msg["sid"].as_str().unwrap_or("").to_string();
            let orig = msg["orig"].as_str().unwrap_or("").to_string();
            let question = msg["text"].as_str().unwrap_or("").to_string();
            let tx = js_tx.clone();
            ask_deepseek(pv, timers, &question, &orig, &sid, move |payload| {
                let _ = tx.send(format!(
                    "window.__dsAnswer && window.__dsAnswer({}, {})",
                    id,
                    serde_json::to_string(&payload).unwrap_or_else(|_| "null".into())
                ));
            });
        }
        _ => {}
    }
}

#[derive(Clone)]
struct Timers(Rc<RefCell<Vec<TimerEntry>>>);

impl Timers {
    fn new() -> Self {
        Self(Rc::new(RefCell::new(Vec::new())))
    }
    fn add(&self, every: Duration, f: impl FnMut() -> bool + 'static) {
        self.0.borrow_mut().push(TimerEntry {
            every,
            last: std::time::Instant::now(),
            f: Box::new(f),
        });
    }
    fn run(&self) {
        let items: Vec<TimerEntry> = std::mem::take(&mut *self.0.borrow_mut());
        let now = std::time::Instant::now();
        let mut keep: Vec<TimerEntry> = Vec::with_capacity(items.len());
        for mut e in items {
            if now.duration_since(e.last) >= e.every {
                if (e.f)() {
                    e.last = now;
                    keep.push(e);
                }
            } else {
                keep.push(e);
            }
        }
        // Timers added while these ran stay queued for the next pass.
        let mut v = self.0.borrow_mut();
        keep.append(&mut v);
        *v = keep;
    }
}

/// Ask DeepSeek's web chat (already logged in inside a preview tab) and deliver the answer via
/// `done`. Each Hermes chat gets its own DeepSeek conversation: its first ask starts a fresh chat
/// ("چت جدید"), later asks reuse the same one (path remembered in ds_chats.json). One injected
/// script types, sends and polls; the GTK timer only waits for the page/result — no Hermes cost.
fn ask_deepseek(pv: &PreviewCtl, timers: &Timers, question: &str, orig: &str, sid: &str, done: impl FnOnce(Value) + 'static) {
    // A second ask while one is still waiting would overwrite __dsDone.
    if DS_BUSY.swap(true, Ordering::SeqCst) {
        done(json!({ "ok": false, "error": "یک پرسش دیپ‌سیک دیگر هنوز در جریان است" }));
        return;
    }
    // The DeepSeek conversation that belongs to this Hermes chat ("" = none yet -> start fresh).
    let known = ds_chat_get(sid);
    let existing = {
        let s = pv.st.borrow();
        s.tabs.iter().find(|t| t.kind == "web" && t.url.borrow().contains("chat.deepseek.com")).map(|t| t.id)
    };
    let tab = match existing {
        Some(id) => id,
        None => {
            let u = if known.is_empty() { "https://chat.deepseek.com/".to_string() }
                    else { format!("https://chat.deepseek.com{}", known) };
            pv.add_tab(&u)
        }
    };
    pv.select(tab);
    pv.show();
    let q_js = serde_json::to_string(question).unwrap_or_else(|_| "\"\"".into());
    let known_js = serde_json::to_string(&known).unwrap_or_else(|_| "\"\"".into());
    let ask_js = format!(r#"(function(){{
      if (window.__dsBusy) {{ window.__dsDone = {{ ok: false, error: 'busy' }}; return; }}
      window.__dsBusy = true; window.__dsDone = null;
      (async () => {{
        const sleep = ms => new Promise(r => setTimeout(r, ms));
        try {{
          const known = {known};
          if (!known) {{
            const leaf = [...document.querySelectorAll('span,div')].find(e => e.children.length === 0 && /^(چت جدید|New chat)$/i.test((e.textContent || '').trim()));
            if (leaf) (leaf.closest('[role=button],button,a') || leaf.parentElement).click();
            for (let i = 0; i < 30 && location.pathname !== '/'; i++) await sleep(200);
            if (location.pathname !== '/') throw new Error('newchat');
            await sleep(300);
          }}
          let ta = null;
          for (let i = 0; i < 20 && !ta; i++) {{ ta = document.querySelector('textarea'); if (!ta) await sleep(200); }}
          if (!ta) throw new Error('login');
          const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
          set.call(ta, {q}); ta.dispatchEvent(new Event('input', {{ bubbles: true }}));
          await sleep(300);
          const send = [...document.querySelectorAll('[role=button]')].find(b => b.getBoundingClientRect().width > 0 && /primary/.test(b.className) && /filled/.test(b.className));
          if (!send) throw new Error('send');
          const prev = document.querySelectorAll('.ds-assistant-message-main-content').length;
          send.click();
          const t0 = Date.now(); let ans = '', last = '', stable = 0;
          while (Date.now() - t0 < 170000) {{
            await sleep(1000);
            const blocks = document.querySelectorAll('.ds-assistant-message-main-content');
            if (blocks.length <= prev) continue;
            const cur = (blocks[blocks.length - 1].innerText || '').trim();
            if (!cur) continue;
            ans = cur;
            if (cur === last) stable++; else {{ stable = 0; last = cur; }}
            if (stable >= 4) break;
          }}
          if (!ans) throw new Error('empty');
          window.__dsDone = {{ ok: true, text: ans, path: location.pathname }};
        }} catch (e) {{
          const m = String((e && e.message) || e);
          window.__dsDone = {{ ok: false, error: m === 'login' ? 'در مرورگر هرمس‌لایت وارد دیپ‌سیک نشده‌اید' : (m === 'send' ? 'دکمه ارسال دیپ‌سیک پیدا نشد' : (m === 'empty' ? 'پاسخی از دیپ‌سیک نرسید' : (m === 'newchat' ? 'ساخت چت جدید در دیپ‌سیک نشد' : m))) }};
        }}
        window.__dsBusy = false;
      }})();
    }})()"#, q = q_js, known = known_js);

    type Finish = Rc<RefCell<Option<Box<dyn FnOnce(Value)>>>>;
    let finish: Finish = Rc::new(RefCell::new(Some(Box::new(done))));
    let pv_c = pv.clone();
    let injected = Rc::new(Cell::new(false));
    // A brand-new tab already sits on the target URL; an existing one may need loading there.
    let nav_done = Rc::new(Cell::new(known.is_empty() || existing.is_none()));
    let started = std::time::Instant::now();
    let orig = orig.to_string();
    let sid = sid.to_string();
    let (tx_out, rx_out) = mpsc::channel::<String>();
    let rx_out = Rc::new(RefCell::new(rx_out));
    let fin_t = finish.clone();
    // wry callbacks must be Send: they only forward the raw JSON string into this channel, and the
    // UI-thread timer (which owns the non-Send state) does the real work.
    // Return the object itself (wry serialises it); a JSON.stringify() string would arrive as a
    // JSON string and every field lookup below would be null.
    let probe_js = "({ ready: !!(document.querySelector('textarea') && location.href.indexOf('chat.deepseek.com') >= 0), path: location.pathname, done: window.__dsDone || null })";
    timers.add(Duration::from_millis(350), move || {
        if fin_t.borrow().is_none() {
            return false;
        }
        while let Ok(out) = rx_out.borrow().try_recv() {
            let Ok(v) = serde_json::from_str::<Value>(out.trim()) else { continue };
            if v["ready"].as_bool().unwrap_or(false) && !injected.get() {
                let path = v["path"].as_str().unwrap_or("");
                if !known.is_empty() && path != known {
                    // This Hermes chat already has a DeepSeek conversation: open it once, then
                    // wait for the probe to report that path before typing.
                    if !nav_done.get() {
                        nav_done.set(true);
                        let url = format!("https://chat.deepseek.com{}", known);
                        pv_c.load_tab(tab, &url);
                    }
                } else {
                    injected.set(true);
                    let _ = pv_c.with_tab(Some(tab), |t| { if let Some(v) = &t.view { let _ = v.evaluate_script(&ask_js); } });
                }
            }
            let done_v = &v["done"];
            if !done_v.is_object() {
                continue;
            }
            let Some(f) = fin_t.borrow_mut().take() else { continue };
            DS_BUSY.store(false, Ordering::SeqCst);
            if done_v["ok"].as_bool().unwrap_or(false) {
                let text = done_v["text"].as_str().unwrap_or("");
                let path = done_v["path"].as_str().unwrap_or("");
                if path.starts_with("/a/chat/") {
                    ds_chat_set(&sid, path);
                }
                save_web_turn(&sid, &orig, text);
                f(json!({ "ok": true, "text": text }));
            } else {
                f(json!({ "ok": false, "error": done_v["error"].as_str().unwrap_or("خطای دیپ‌سیک") }));
            }
        }
        if fin_t.borrow().is_none() {
            return false;
        }
        if started.elapsed() > Duration::from_secs(185) {
            DS_BUSY.store(false, Ordering::SeqCst);
            if let Some(f) = fin_t.borrow_mut().take() {
                f(json!({ "ok": false, "error": "زمان پاسخ دیپ‌سیک تمام شد" }));
            }
            return false;
        }
        if !injected.get() && started.elapsed() > Duration::from_secs(25) {
            DS_BUSY.store(false, Ordering::SeqCst);
            if let Some(f) = fin_t.borrow_mut().take() {
                f(json!({ "ok": false, "error": "صفحهٔ دیپ‌سیک در پیش‌نمایش آماده نشد" }));
            }
            return false;
        }
        let tx = tx_out.clone();
        let _ = pv_c.with_tab(Some(tab), |t| {
            if let Some(v) = &t.view {
                let _ = v.evaluate_script_with_callback(probe_js, move |out| { let _ = tx.send(out); });
            }
        });
        true
    });
}

// Single instance by takeover: a fresh launch terminates any older hermes-lite process
// (its ACP child exits on stdin EOF) instead of handing activation to the old window.
/// Single instance by takeover, narrowed like main's rule: only another process running *this*
/// executable (same binary and same profile root) is killed, and `HERMES_LITE_NO_KILL=1` turns
/// the takeover off entirely — a second copy installed elsewhere or run with another HERMES_HOME
/// must survive.
fn kill_older_instances() {
    if let Ok(v) = std::env::var("HERMES_LITE_NO_KILL") {
        let v = v.trim();
        if v == "1" || v.eq_ignore_ascii_case("true") || v.eq_ignore_ascii_case("yes") {
            return;
        }
    }
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS,
    };
    use windows::Win32::System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, TerminateProcess, PROCESS_NAME_FORMAT,
        PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_TERMINATE,
    };
    let my_exe = std::env::current_exe()
        .ok()
        .and_then(|p| std::fs::canonicalize(&p).ok().or(Some(p)));
    let Some(my_exe) = my_exe else { return };
    let me = std::process::id();
    let mut killed = 0;
    unsafe {
        let Ok(snap) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else { return };
        let mut pe = PROCESSENTRY32W {
            dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32,
            ..Default::default()
        };
        if Process32FirstW(snap, &mut pe).is_ok() {
            loop {
                let end = pe.szExeFile.iter().position(|&c| c == 0).unwrap_or(pe.szExeFile.len());
                let name = String::from_utf16_lossy(&pe.szExeFile[..end]);
                if pe.th32ProcessID != me && name.eq_ignore_ascii_case("hermes-lite.exe") {
                    if let Ok(h) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_TERMINATE, false, pe.th32ProcessID) {
                        let mut buf = [0u16; 1024];
                        let mut len = buf.len() as u32;
                        let same_exe = QueryFullProcessImageNameW(
                            h,
                            PROCESS_NAME_FORMAT(0),
                            windows::core::PWSTR(buf.as_mut_ptr()),
                            &mut len,
                        )
                        .is_ok()
                        && {
                            let other = PathBuf::from(String::from_utf16_lossy(&buf[..len as usize]));
                            std::fs::canonicalize(&other).ok().or(Some(other)).as_deref()
                                == Some(my_exe.as_path())
                        };
                        if same_exe {
                            let _ = TerminateProcess(h, 0);
                            killed += 1;
                        }
                        let _ = CloseHandle(h);
                    }
                }
                if Process32NextW(snap, &mut pe).is_err() {
                    break;
                }
            }
        }
        let _ = CloseHandle(snap);
    }
    if killed > 0 {
        // Give them a moment to exit and release the preview bridge.
        std::thread::sleep(Duration::from_millis(400));
    }
}

fn main() {
    kill_older_instances();
    winui::init_process();

    let preview_mcp = preview_mcp_spec();
    let (bridge_tx, bridge_rx) = mpsc::channel::<(Value, mpsc::Sender<String>)>();
    let bridge_rx = Rc::new(RefCell::new(bridge_rx));

    let hermes = hermes_exe();
    let spawned = Command::new(&hermes)
        .args(["acp", "--accept-hooks"])
        .env("HERMES_LITE_DIALOGS", "1")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW)
        .spawn();
    let boot_error = match &spawned {
        Ok(_) => None,
        Err(e) => Some(format!("could not start hermes acp: {e}")),
    };
    let mut child = spawned.ok();
    let child_in = child.as_mut().and_then(|c| c.stdin.take()).map(|s| Arc::new(Mutex::new(s)));

    let (js_tx, js_rx) = mpsc::channel::<String>();
    let js_rx = Rc::new(RefCell::new(js_rx));

    // ACP stdout -> JS, one line at a time.
    if let Some(child_out) = child.as_mut().and_then(|c| c.stdout.take()) {
        let js_tx = js_tx.clone();
        std::thread::spawn(move || {
            for line in BufReader::new(child_out).lines() {
                let Ok(line) = line else { break };
                let js = format!("window.__acpLine({})", serde_json::to_string(&line).unwrap());
                if js_tx.send(js).is_err() {
                    break;
                }
            }
            let _ = js_tx.send("window.__acpExit && window.__acpExit()".into());
        });
    }

    let html = HTML
        .replace("/*__CSS__*/", CSS)
        .replace("/*__COLOR__*/", COLOR_JS)
        .replace("/*__MD__*/", MD_JS)
        .replace("/*__PURE__*/", PURE_JS)
        .replace("/*__APP__*/", APP_JS);

    // ---- frameless main window + tray ----
    let saved = std::fs::read_to_string(geometry_path())
        .ok()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok());
    let geom = saved.as_ref().and_then(|g| {
        let (x, y, w, h) = (
            g["x"].as_i64()? as i32,
            g["y"].as_i64()? as i32,
            g["w"].as_i64()? as i32,
            g["h"].as_i64()? as i32,
        );
        if w >= 400 && h >= 300 && geometry_visible(x, y, w) {
            Some((x, y, w, h))
        } else {
            None
        }
    });
    let Some(hwnd) = winui::create_window("Hermes", geom) else {
        eprintln!("could not create the main window");
        if let Some(c) = child.as_mut() {
            let _ = c.kill();
        }
        return;
    };
    let win = winui::AppWin::from_hwnd(hwnd);
    if let Some(ic) = winui::icon_from_png(ICON, 64) {
        winui::set_window_icon(hwnd, ic);
    }
    // The HTML shell draws its own 12px rounded corners on a transparent surface.
    winui::make_client_transparent(hwnd);

    let (tray_tx, tray_rx) = mpsc::channel::<winui::TrayCmd>();
    if let Some(ic) = winui::icon_from_png(ICON, 16) {
        winui::tray_add(hwnd, ic, "Hermes Lite", tray_tx);
    }
    let tray_rx = Rc::new(RefCell::new(tray_rx));

    // Preview bridge: TCP 127.0.0.1 (shim in scripts/preview_mcp.py drives any tab).
    start_preview_bridge(bridge_tx.clone());

    let timers = Timers::new();
    let js_tx_ui = js_tx.clone();
    let eval_waits: Arc<Mutex<Vec<EvalWait>>> = Arc::new(Mutex::new(Vec::new()));
    let webview: Rc<RefCell<Option<wry::WebView>>> = Rc::new(RefCell::new(None));

    let init_w = load_config()["previewWidth"].as_i64().map(|v| v as i32).unwrap_or(360).clamp(280, 760);
    let (popup_tx, popup_rx) = mpsc::channel::<String>();
    let init_rtl = load_config()["lang"].as_str() == Some("fa");
    let pv_cfg = load_config();
    pv_data::SAVE_SESSION_ENABLED.store(pv_cfg["savedSession"].as_bool().unwrap_or(true), Ordering::Relaxed);
    let pv_state = Rc::new(RefCell::new(PvState {
        tabs: Vec::new(),
        active: 0,
        next_id: 1,
        width: init_w,
        open: false,
        rtl: init_rtl,
        fill: false,
        overlay: false,
        vertical: pv_cfg["pvVertical"].as_bool().unwrap_or(false),
        adblock: pv_cfg["adBlock"].as_bool().unwrap_or(true),
        show_bmbar: pv_cfg["showBookmarksBar"].as_bool().unwrap_or(false),
        web_persian_font: pv_cfg["webPersianFont"].as_bool().unwrap_or(false),
        web_force_dark: pv_cfg["webForceDark"].as_bool().unwrap_or(false),
        find_open: false,
        find_query: String::new(),
        html_fullscreen: false,
        undocked: false,
        closed_tabs: Vec::new(),
        containers: {
            let (_, list) = containers_load();
            list
        },
        container_next: 1,
        groups: Vec::new(),
        group_next: 1,
        hib_groups: {
            let (_, list) = hibernated_groups_load();
            list
        },
        hib_next: 1,
        panel_project: String::new(),
        panel_root: String::new(),
        pending_cred: None,
    }));
    {
        let (next_c, _) = containers_load();
        let (next_h, _) = hibernated_groups_load();
        let mut s = pv_state.borrow_mut();
        s.container_next = next_c;
        s.hib_next = next_h;
    }
    let pv_queue: Rc<RefCell<Vec<Value>>> = Rc::new(RefCell::new(Vec::new()));
    let pvctl = PreviewCtl {
        st: pv_state,
        win,
        chat: webview.clone(),
        popups: popup_tx,
        ctx: {
            let data = home().join(".local/share/hermes-lite/webdata");
            let _ = std::fs::create_dir_all(&data);
            Rc::new(RefCell::new(wry::WebContext::new(Some(data))))
        },
        container_ctxs: Rc::new(RefCell::new(HashMap::new())),
        pip: Rc::new(RefCell::new(None)),
        undock: Rc::new(RefCell::new(None)),
        page_html: Rc::new(html.clone()),
        queue: pv_queue.clone(),
    };
    let ipc_view = webview.clone();
    let pv_ipc = pvctl.clone();
    let child_in_ipc = child_in.clone();
    let boot_error_ipc = boot_error.clone();
    let win_ipc = win;
    let js_tx_ipc = js_tx_ui.clone();
    let preview_mcp_ipc = preview_mcp.clone();
    let pv_queue_ipc = pv_queue.clone();
    // Active voice recording (WASAPI capture -> wav file).
    let voice_rec: Rc<RefCell<Option<audio::WavRecorder>>> = Rc::new(RefCell::new(None));
    // Mana read-aloud helper stdin (started lazily by ensure_mana_tts).
    let speak_ctl: Rc<RefCell<Option<std::process::ChildStdin>>> = Rc::new(RefCell::new(None));
    let icon_cache: Rc<RefCell<HashMap<String, Option<String>>>> = Rc::new(RefCell::new(HashMap::new()));
    let initial_folders = folders_from_config(&load_config());
    let last_folders = Rc::new(RefCell::new(initial_folders.clone()));
    let js_tx_shortcut = js_tx_ui.clone();
    launcher::start_reindex(initial_folders);

    let view = WebViewBuilder::new()
        .with_html(html.clone())
        .with_transparent(true)
        .with_devtools(true)
        .with_ipc_handler(move |req: wry::http::Request<String>| {
            let Ok(msg) = serde_json::from_str::<Value>(req.body()) else { return };
            let eval = |js: &str| {
                if let Some(view) = &*ipc_view.borrow() {
                    let _ = view.evaluate_script(js);
                }
            };
            // Preview work must not run inside this webview callback (see run_preview_cmd).
            if is_preview_cmd(msg["cmd"].as_str().unwrap_or("")) {
                pv_queue_ipc.borrow_mut().push(msg);
                return;
            }
            match msg["cmd"].as_str().unwrap_or("") {
                "acp" => {
                    if let Some(child_in) = &child_in_ipc {
                        let line = msg["line"].as_str().unwrap_or("");
                        let mut stdin = child_in.lock().unwrap();
                        let _ = writeln!(stdin, "{}", line);
                        let _ = stdin.flush();
                    }
                }
                "config" => {
                    save_config(&msg["config"]);
                    WAKE_ENABLED.store(msg["config"]["wakeWord"].as_bool().unwrap_or(true), Ordering::Relaxed);
                    light_wake::apply_config(&msg["config"]);
                    pv_ipc.set_side(msg["config"]["lang"].as_str() == Some("fa"));
                    let folders = folders_from_config(&msg["config"]);
                    let changed = {
                        let mut lf = last_folders.borrow_mut();
                        if *lf != folders {
                            *lf = folders.clone();
                            true
                        } else {
                            false
                        }
                    };
                    if changed {
                        launcher::start_reindex(folders);
                    }
                }
                "launcher_search" => {
                    let id = msg["id"].as_u64().unwrap_or(0);
                    let query = msg["query"].as_str().unwrap_or("").to_string();
                    let tx = js_tx_ipc.clone();
                    std::thread::spawn(move || {
                        let payload = launcher::search_payload(&query);
                        let _ = tx.send(format!(
                            "window.__launcherResults && window.__launcherResults({}, {})",
                            id, payload
                        ));
                    });
                }
                "launcher_icon" => {
                    let name = msg["icon"].as_str().unwrap_or("").to_string();
                    let cached = icon_cache.borrow().get(&name).cloned();
                    let data = match cached {
                        Some(v) => v,
                        None => {
                            let v = platform::icon_data_url(&name);
                            icon_cache.borrow_mut().insert(name.clone(), v.clone());
                            v
                        }
                    };
                    let payload = data
                        .map(|d| serde_json::to_string(&d).unwrap_or_else(|_| "null".into()))
                        .unwrap_or_else(|| "null".into());
                    eval(&format!(
                        "window.__launcherIcon && window.__launcherIcon({}, {})",
                        serde_json::to_string(&name).unwrap_or_else(|_| "\"\"".into()),
                        payload
                    ));
                }
                "launcher_run_app" => {
                    let id = msg["id"].as_str().unwrap_or("").to_string();
                    if !id.is_empty() {
                        std::thread::spawn(move || launcher::run_app(&id));
                    }
                }
                "launcher_open" => {
                    let path = msg["path"].as_str().unwrap_or("").to_string();
                    let action = msg["action"].as_str().unwrap_or("default").to_string();
                    if !path.is_empty() {
                        std::thread::spawn(move || platform::open_path(&path, &action));
                    }
                }
                "launcher_reindex" => {
                    let folders = folders_from_config(&load_config());
                    *last_folders.borrow_mut() = folders.clone();
                    launcher::start_reindex(folders);
                }
                "launcher_run_cmd" => {
                    let cmd = msg["command"].as_str().unwrap_or("").to_string();
                    if !cmd.trim().is_empty() {
                        std::thread::spawn(move || platform::run_shell(&cmd));
                    }
                }
                "launcher_power" => {
                    let action = msg["action"].as_str().unwrap_or("").to_string();
                    if !action.is_empty() {
                        std::thread::spawn(move || {
                            platform::power_action(&action);
                        });
                    }
                }
                "zoom" => {
                    if let Some(z) = msg["zoom"].as_f64() {
                        if let Some(view) = &*ipc_view.borrow() {
                            let _ = view.zoom(z.clamp(0.5, 2.0));
                        }
                    }
                }
                "save_models" => {
                    if msg["models"].is_object() {
                        let p = models_cache_path();
                        if let Some(dir) = p.parent() {
                            let _ = std::fs::create_dir_all(dir);
                        }
                        let _ = std::fs::write(p, msg["models"].to_string());
                    }
                }
                "drafts_save" => save_drafts(&msg["drafts"]),
                "log" => eprintln!("[js] {}", msg["text"].as_str().unwrap_or("")),
                "session_archive" => {
                    let sid = msg["session"].as_str().unwrap_or("").to_string();
                    let archived = msg["archived"].as_bool().unwrap_or(false);
                    let ok = !sid.is_empty() && set_session_archived(&sid, archived);
                    eval(&format!(
                        "window.__archived && window.__archived({}, {}, {})",
                        serde_json::to_string(&sid).unwrap_or_else(|_| "\"\"".into()),
                        archived,
                        ok
                    ));
                }
                "session_rename" => {
                    let sid = msg["session"].as_str().unwrap_or("").to_string();
                    let title = msg["title"].as_str().unwrap_or("").to_string();
                    let (ok, new_title, error) = match rename_session(&sid, &title) {
                        Ok(t) => (true, t, String::new()),
                        Err(code) => (false, String::new(), code),
                    };
                    let _ = error;
                    // The merged UI (main's app.js) expects `__renamed(sid, title, ok)`.
                    eval(&format!(
                        "window.__renamed && window.__renamed({}, {}, {})",
                        serde_json::to_string(&sid).unwrap_or_else(|_| "\"\"".into()),
                        serde_json::to_string(&new_title).unwrap_or_else(|_| "\"\"".into()),
                        ok
                    ));
                }
                "session_project" => {
                    let sid = msg["session"].as_str().unwrap_or("").to_string();
                    let project = msg["project"].as_str().filter(|s| !s.is_empty());
                    let ok = !sid.is_empty() && set_session_project(&sid, project);
                    eval(&format!(
                        "window.__projectSet && window.__projectSet({}, {}, {})",
                        serde_json::to_string(&sid).unwrap_or_else(|_| "\"\"".into()),
                        serde_json::to_string(&project).unwrap_or_else(|_| "null".into()),
                        ok
                    ));
                }
                "projects_list" => {
                    let list = projects();
                    eval(&format!(
                        "window.__projectsLoaded && window.__projectsLoaded({})",
                        serde_json::to_string(&list).unwrap_or_else(|_| "[]".into())
                    ));
                }
                "branches" => {
                    let id = msg["id"].as_str().unwrap_or("").to_string();
                    let tx = js_tx_ipc.clone();
                    std::thread::spawn(move || {
                        let payload = branches_json(&id);
                        let _ = tx.send(format!(
                            "window.__branches && window.__branches({}, {})",
                            serde_json::to_string(&id).unwrap_or_else(|_| "\"\"".into()),
                            payload
                        ));
                    });
                }
                "git_checkout" => {
                    let id = msg["id"].as_str().unwrap_or("").to_string();
                    let branch = msg["branch"].as_str().unwrap_or("").to_string();
                    let tx = js_tx_ipc.clone();
                    std::thread::spawn(move || {
                        let (ok, error) = match project_path(&id) {
                            Some(path) if branch_arg_ok(&branch) => {
                                match Command::new("git")
                                    .arg("-C")
                                    .arg(&path)
                                    .args(["checkout", &branch])
                                    .env("GIT_TERMINAL_PROMPT", "0")
                                    .creation_flags(CREATE_NO_WINDOW)
                                    .output()
                                {
                                    Ok(o) if o.status.success() => (true, String::new()),
                                    Ok(o) => (
                                        false,
                                        String::from_utf8_lossy(&o.stderr)
                                            .trim()
                                            .chars()
                                            .take(200)
                                            .collect::<String>(),
                                    ),
                                    Err(e) => (false, e.to_string()),
                                }
                            }
                            _ => (false, "project has no git repository".into()),
                        };
                        let payload = json!({ "ok": ok, "error": error }).to_string();
                        let _ = tx.send(format!(
                            "window.__branchChecked && window.__branchChecked({}, {}, {})",
                            serde_json::to_string(&id).unwrap_or_else(|_| "\"\"".into()),
                            serde_json::to_string(&branch).unwrap_or_else(|_| "\"\"".into()),
                            payload
                        ));
                    });
                }
                "sessions_list" => {
                    let list = sessions();
                    eval(&format!(
                        "window.__sessionsLoaded && window.__sessionsLoaded({})",
                        serde_json::to_string(&list).unwrap_or_else(|_| "[]".into())
                    ));
                }
                "bg_procs" => {
                    let list = bg_processes();
                    eval(&format!(
                        "window.__bgProcs && window.__bgProcs({})",
                        serde_json::to_string(&list).unwrap_or_else(|_| "[]".into())
                    ));
                }
                "file_url" => {
                    let id = msg["id"].as_u64().unwrap_or(0);
                    let path = msg["path"].as_str().unwrap_or("");
                    let payload = preview_http::file_url_payload(path);
                    eval(&format!("window.__fileUrl && window.__fileUrl({}, {})", id, payload));
                }
                "file_archive" => {
                    let id = msg["id"].as_u64().unwrap_or(0);
                    let path = msg["path"].as_str().unwrap_or("").to_string();
                    let tx = js_tx_ipc.clone();
                    std::thread::spawn(move || {
                        let payload = preview_http::list_archive(&path);
                        let _ = tx.send(format!(
                            "window.__fileArchive && window.__fileArchive({}, {})", id, payload
                        ));
                    });
                }
                "video_prepare" => {
                    let id = msg["id"].as_u64().unwrap_or(0);
                    let path = msg["path"].as_str().unwrap_or("").to_string();
                    let tx = js_tx_ipc.clone();
                    std::thread::spawn(move || {
                        let payload = preview_http::video_prepare(&path);
                        let _ = tx.send(format!(
                            "window.__videoPrepare && window.__videoPrepare({}, {})", id, payload
                        ));
                    });
                }
                "gateway_status" => {
                    let up = gateway_up();
                    eval(&format!("window.__gatewayStatus && window.__gatewayStatus({up})"));
                }
                "gateway_restart" => {
                    let hermes = hermes_exe();
                    std::thread::spawn(move || {
                        let _ = Command::new(&hermes)
                            .args(["gateway", "restart", "--interrupt"])
                            .creation_flags(CREATE_NO_WINDOW)
                            .stdin(Stdio::null())
                            .stdout(Stdio::null())
                            .stderr(Stdio::null())
                            .status();
                    });
                }
                "project_create" => {
                    let name = msg["name"].as_str().unwrap_or("");
                    let path = msg["path"].as_str().unwrap_or("");
                    let proj = create_project(name, path).unwrap_or(Value::Null);
                    eval(&format!("window.__projectCreated && window.__projectCreated({})", proj));
                }
                "project_rename" => {
                    let id = msg["id"].as_str().unwrap_or("");
                    let name = msg["name"].as_str().unwrap_or("");
                    let ok = rename_project(id, name);
                    eval(&format!(
                        "window.__projectRenamed && window.__projectRenamed({}, {}, {})",
                        serde_json::to_string(id).unwrap_or_else(|_| "\"\"".into()),
                        serde_json::to_string(name.trim()).unwrap_or_else(|_| "\"\"".into()),
                        ok
                    ));
                }
                "project_color" => {
                    let id = msg["id"].as_str().unwrap_or("");
                    let color = msg["color"].as_str().unwrap_or("");
                    let ok = set_project_color(id, color);
                    eval(&format!(
                        "window.__projectColor && window.__projectColor({}, {}, {})",
                        serde_json::to_string(id).unwrap_or_else(|_| "\"\"".into()),
                        serde_json::to_string(color.trim()).unwrap_or_else(|_| "\"\"".into()),
                        ok
                    ));
                }
                "session_delete" => {
                    let sid = msg["session"].as_str().unwrap_or("").to_string();
                    let tx = js_tx_ipc.clone();
                    if !sid.is_empty() {
                        let hermes = hermes_exe();
                        std::thread::spawn(move || {
                            // Hermes' own delete path cleans messages, FTS, lineage and media.
                            let out = Command::new(&hermes)
                                .args(["sessions", "delete", &sid, "--yes"])
                                .creation_flags(CREATE_NO_WINDOW)
                                .output();
                            let (ok, error) = match out {
                                Ok(o) if o.status.success() => (true, String::new()),
                                Ok(o) => (
                                    false,
                                    String::from_utf8_lossy(&o.stderr)
                                        .trim()
                                        .chars()
                                        .take(200)
                                        .collect::<String>(),
                                ),
                                Err(e) => (false, e.to_string()),
                            };
                            let payload = json!({ "ok": ok, "error": error }).to_string();
                            let _ = tx.send(format!(
                                "window.__deleteResult && window.__deleteResult({}, {})",
                                serde_json::to_string(&sid).unwrap_or_else(|_| "\"\"".into()),
                                payload
                            ));
                        });
                    }
                }
                "session_tail" => {
                    let id = msg["id"].as_u64().unwrap_or(0);
                    let sid = msg["sid"].as_str().unwrap_or("");
                    let before = msg["before"].as_i64();
                    let after = msg["after"].as_i64();
                    let limit = msg["limit"].as_i64().unwrap_or(24);
                    let payload = tail_rows(sid, before, after, limit);
                    eval(&format!("window.__tail && window.__tail({}, {})", id, payload));
                }
                "session_user_rows" => {
                    let id = msg["id"].as_u64().unwrap_or(0);
                    let sid = msg["sid"].as_str().unwrap_or("");
                    let payload = user_rows(sid);
                    eval(&format!("window.__railIndex && window.__railIndex({}, {})", id, payload));
                }
                "copy" => {
                    let text = msg["text"].as_str().unwrap_or("");
                    winui::clipboard_set_text(text);
                }
                "tts_check" | "tts_download" => {
                    let op = if msg["cmd"].as_str() == Some("tts_download") { "download" } else { "check" };
                    let id = msg["id"].as_u64().unwrap_or(0);
                    let payload = json!({ "op": op, "id": id });
                    if !mana_tts_send(&speak_ctl, &js_tx_ipc, &payload) {
                        let reply = json!({ "id": id, "state": "error", "error": "tts_unavailable" });
                        eval(&format!("window.__speak && window.__speak({})", reply));
                    }
                }
                "speak" => {
                    let id = msg["id"].as_u64().unwrap_or(0);
                    let text = msg["text"].as_str().unwrap_or("");
                    if !text.is_empty() {
                        let payload = json!({ "op": "speak", "id": id, "text": text });
                        if !mana_tts_send(&speak_ctl, &js_tx_ipc, &payload) {
                            let reply = json!({ "id": id, "state": "error", "error": "tts_unavailable" });
                            eval(&format!("window.__speak && window.__speak({})", reply));
                        }
                    }
                }
                "speak_stop" => {
                    let _ = mana_tts_send(&speak_ctl, &js_tx_ipc, &json!({ "op": "stop" }));
                }
                "paste_image" => {
                    let id = msg["id"].as_u64().unwrap_or(0);
                    let mut payload = "null".to_string();
                    if let Some(png) = winui::clipboard_image_png() {
                        let dir = home().join(".cache/hermes-lite");
                        let _ = std::fs::create_dir_all(&dir);
                        let stamp = std::time::SystemTime::now()
                            .duration_since(std::time::UNIX_EPOCH)
                            .map(|d| d.as_millis())
                            .unwrap_or(0);
                        let path = dir.join(format!("pasted-{}.png", stamp));
                        if std::fs::write(&path, &png).is_ok() {
                            if let Some(name) = path.file_name() {
                                payload = json!({
                                    "path": path.to_string_lossy(),
                                    "name": name.to_string_lossy(),
                                })
                                .to_string();
                            }
                        }
                    }
                    eval(&format!("window.__paste && window.__paste({}, {})", id, payload));
                }
                "fx_audio_start" => fx_audio_start(js_tx_ipc.clone()),
                "fx_audio_stop" => fx_audio_stop(),
                "notify" => {
                    let title = msg["title"].as_str().unwrap_or("Hermes");
                    let body = msg["body"].as_str().unwrap_or("");
                    platform::notify(title, body);
                }
                "open_url" => {
                    if let Some(url) = msg["url"].as_str() {
                        if url.starts_with("http://") || url.starts_with("https://") {
                            let u = url.to_string();
                            std::thread::spawn(move || platform::open_path(&u, "default"));
                        }
                    }
                }
                "boot" => {
                    let data = json!({
                        "config": load_config(),
                        "osTheme": os_theme(),
                        "fonts": font_families(),
                        "monofonts": mono_font_families(),
                        "models": load_models_cache(),
                        "drafts": load_drafts(),
                        "projects": projects(),
                        "sessions": sessions(),
                        "home": home(),
                        "previewMcp": preview_mcp_ipc.clone(),
                        "error": boot_error_ipc.clone(),
                    });
                    eval(&format!("window.__boot && window.__boot({})", data));
                    start_model_primer(js_tx_ipc.clone());
                }
                "win" => match msg["action"].as_str().unwrap_or("") {
                    "show" => win_ipc.show(),
                    "min" => win_ipc.minimize(),
                    "max" => win_ipc.toggle_maximize(),
                    // Frameless window: fullscreen is the maximized borderless window.
                    "full" => win_ipc.toggle_maximize(),
                    "close" => {
                        save_geometry(&win_ipc);
                        win_ipc.hide();
                    }
                    _ => {}
                },
                "drag" => win_ipc.drag(),
                "resize" => {
                    let edge = msg["edge"].as_str().unwrap_or("");
                    win_ipc.resize_edge(edge);
                }
                "pick_images" => {
                    let tx = js_tx_ipc.clone();
                    std::thread::spawn(move || {
                        let files = rfd::FileDialog::new()
                            .set_title("Attach images")
                            .add_filter("Images", &["png", "jpg", "jpeg", "gif", "webp", "bmp", "svg"])
                            .pick_files();
                        if let Some(paths) = files {
                            let list: Vec<String> = paths.iter().map(|p| p.to_string_lossy().into_owned()).collect();
                            let _ = tx.send(format!(
                                "window.__picked && window.__picked({})",
                                serde_json::to_string(&list).unwrap()
                            ));
                        }
                    });
                }
                "pick_folder" => {
                    let tx = js_tx_ipc.clone();
                    std::thread::spawn(move || {
                        if let Some(p) = rfd::FileDialog::new().set_title("Choose folder").pick_folder() {
                            let p = p.to_string_lossy().into_owned();
                            let _ = tx.send(format!(
                                "window.__pickedFolder && window.__pickedFolder({})",
                                serde_json::to_string(&p).unwrap()
                            ));
                        }
                    });
                }
                "pick_folders" => {
                    let tx = js_tx_ipc.clone();
                    std::thread::spawn(move || {
                        let folders = rfd::FileDialog::new()
                            .set_title("Choose folders")
                            .pick_folders()
                            .unwrap_or_default();
                        let list: Vec<String> = folders.iter().map(|p| p.to_string_lossy().into_owned()).collect();
                        let _ = tx.send(format!(
                            "window.__pickedFolders && window.__pickedFolders({})",
                            serde_json::to_string(&list).unwrap()
                        ));
                    });
                }
                "files_list" => {
                    let id = msg["id"].as_u64().unwrap_or(0);
                    let path = msg["path"].as_str().unwrap_or("").to_string();
                    let hidden = msg["hidden"].as_bool().unwrap_or(false);
                    let tx = js_tx_ipc.clone();
                    std::thread::spawn(move || {
                        let payload = files_listing(&path, hidden);
                        let _ = tx.send(format!(
                            "window.__filesList && window.__filesList({}, {})", id, payload
                        ));
                    });
                }
                "git_changes" => {
                    let id = msg["id"].as_str().unwrap_or("").to_string();
                    let tx = js_tx_ipc.clone();
                    std::thread::spawn(move || {
                        let payload = git_changes(&id);
                        let _ = tx.send(format!(
                            "window.__gitChanges && window.__gitChanges({}, {})",
                            serde_json::to_string(&id).unwrap_or_else(|_| "\"\"".into()),
                            payload
                        ));
                    });
                }
                "git_diff" => {
                    let rid = msg["id"].as_u64().unwrap_or(0);
                    let root = msg["root"].as_str().unwrap_or("").to_string();
                    let path = msg["path"].as_str().unwrap_or("").to_string();
                    let untracked = msg["untracked"].as_bool().unwrap_or(false);
                    let tx = js_tx_ipc.clone();
                    std::thread::spawn(move || {
                        let d = git_diff(&root, &path, untracked);
                        let payload = d.map(|t| serde_json::to_string(&t).unwrap_or_else(|_| "null".into()))
                            .unwrap_or_else(|| "null".into());
                        let _ = tx.send(format!("window.__gitDiff && window.__gitDiff({}, {})", rid, payload));
                    });
                }
                "read_text" => {
                    let id = msg["id"].as_u64().unwrap_or(0);
                    let path = msg["path"].as_str().unwrap_or("");
                    let text: Option<String> = match std::fs::metadata(path) {
                        Ok(m) if m.len() <= MAX_TEXT_READ => std::fs::read_to_string(path).ok(),
                        _ => None,
                    };
                    let payload = match text {
                        Some(t) => serde_json::to_string(&t).unwrap(),
                        None => "null".into(),
                    };
                    eval(&format!("window.__readText && window.__readText({}, {})", id, payload));
                }
                "read_image" => {
                    let id = msg["id"].as_u64().unwrap_or(0);
                    let path = msg["path"].as_str().unwrap_or("");
                    let data: Option<String> = match std::fs::metadata(path) {
                        Ok(m) if m.len() <= MAX_IMAGE_READ => std::fs::read(path)
                            .ok()
                            .map(|b| base64::engine::general_purpose::STANDARD.encode(b)),
                        _ => None,
                    };
                    let js = match data {
                        Some(b64) => {
                            let payload = json!({ "mime": mime_for(path), "data": b64 });
                            format!("window.__readImage && window.__readImage({}, {})", id, payload)
                        }
                        None => format!("window.__readImage && window.__readImage({}, null)", id),
                    };
                    eval(&js);
                }
                "voice_start" => {
                    if voice_rec.borrow().is_none() {
                        let dir = home().join(".cache/hermes-lite");
                        let _ = std::fs::create_dir_all(&dir);
                        let stamp = std::time::SystemTime::now()
                            .duration_since(std::time::UNIX_EPOCH)
                            .map(|d| d.as_millis())
                            .unwrap_or(0);
                        let wav = dir.join(format!("voice-{stamp}.wav"));
                        match audio::start_wav(wav) {
                            Some(rec) => {
                                *voice_rec.borrow_mut() = Some(rec);
                                VOICE_RECORDING.store(true, Ordering::Relaxed);
                                eval("window.__voice && window.__voice({state:\"recording\"})");
                            }
                            None => eval(&format!(
                                "window.__voice && window.__voice({})",
                                json!({ "state": "error", "error": "microphone unavailable" })
                            )),
                        }
                    }
                }
                "voice_stop" => {
                    if let Some(rec) = voice_rec.borrow_mut().take() {
                        VOICE_RECORDING.store(false, Ordering::Relaxed);
                        let wav = rec.path.clone();
                        rec.stop();
                        eval("window.__voice && window.__voice({state:\"transcribing\"})");
                        let tx = js_tx_ipc.clone();
                        std::thread::spawn(move || {
                            let payload = transcribe_voice(&wav);
                            let _ = std::fs::remove_file(&wav);
                            let _ = tx.send(format!("window.__voice && window.__voice({})", payload));
                        });
                    }
                }
                "voice_cancel" => {
                    if let Some(rec) = voice_rec.borrow_mut().take() {
                        VOICE_RECORDING.store(false, Ordering::Relaxed);
                        let wav = rec.path.clone();
                        rec.stop();
                        let _ = std::fs::remove_file(&wav);
                    }
                    eval("window.__voice && window.__voice({state:\"idle\"})");
                }
                _ => {}
            }
        })
        .build(&win);
    let view = match view {
        Ok(v) => v,
        Err(e) => {
            eprintln!("failed to create the main webview: {e}");
            if let Some(c) = child.as_mut() {
                let _ = c.kill();
            }
            return;
        }
    };
    let _ = view.zoom(load_config()["zoom"].as_f64().unwrap_or(1.0).clamp(0.5, 2.0));
    *webview.borrow_mut() = Some(view);

    platform::register_global_shortcuts(js_tx_shortcut.clone());
    let wake_cfg = load_config();
    let wake_on = wake_cfg["wakeWord"].as_bool().unwrap_or(true);
    WAKE_ENABLED.store(wake_on, Ordering::Relaxed);
    light_wake::apply_config(&wake_cfg);
    if wake_on && wake_cfg["wakeNoticed"].as_bool() != Some(true) {
        platform::notify(
            "شنیدن «هی هرمس» فعال است — کاملاً آفلاین",
            "میکروفون همیشه گوش می‌دهد؛ صدا فقط روی همین دستگاه پردازش می‌شود و جایی فرستاده یا ذخیره نمی‌شود. برای خاموش‌کردن: تنظیمات ← عمومی.",
        );
        let mut cfg = wake_cfg;
        if let Some(obj) = cfg.as_object_mut() {
            obj.insert("wakeNoticed".into(), json!(true));
        }
        save_config(&cfg);
    }
    start_wake_listener(js_tx_shortcut);
    watch_os_theme(js_tx.clone());

    // Restore the saved browser tab session once the chat webview has loaded its page.
    {
        let restore_pv = pvctl.clone();
        let mut restore_done = false;
        timers.add(Duration::from_millis(700), move || {
            if restore_done { return false; }
            restore_done = true;
            restore_pv.restore_session();
            true
        });
    }

    // ---- UI-thread timers (replace GTK's glib timeouts) ----
    // 1) JS output pump + popup tabs.
    let pump_view = webview.clone();
    let pump_rx = js_rx.clone();
    let popup_rx = Rc::new(RefCell::new(popup_rx));
    let pv_pop = pvctl.clone();
    timers.add(Duration::from_millis(16), move || {
        let popup_urls: Vec<String> = popup_rx.borrow_mut().try_iter().collect();
        for u in popup_urls {
            let id = pv_pop.add_tab(&u);
            pv_pop.select(id);
            pv_pop.show();
        }
        let mut batch = String::new();
        while let Ok(js) = pump_rx.borrow().try_recv() {
            batch.push_str(&js);
            batch.push('\n');
        }
        if !batch.is_empty() {
            if let Some(view) = &*pump_view.borrow() {
                let _ = view.evaluate_script(&batch);
            }
        }
        true
    });

    // 1b) Preview-pane commands queued by the chat UI's IPC handler.
    let pvq = pv_queue.clone();
    let pv_cmd_ctl = pvctl.clone();
    let pv_cmd_timers = timers.clone();
    let js_tx_pv = js_tx_ui.clone();
    timers.add(Duration::from_millis(16), move || {
        let pending: Vec<Value> = {
            let mut q = pvq.borrow_mut();
            std::mem::take(&mut *q)
        };
        for m in pending {
            run_preview_cmd(&pv_cmd_ctl, &pv_cmd_timers, &js_tx_pv, &m);
        }
        // the detached browser window was closed natively (Alt+F4): bring the tabs home
        if pv_cmd_ctl.undock_gone() {
            pv_cmd_ctl.dock();
        }
        true
    });

    // 2) Preview bridge requests from the MCP shim.
    let pv_br = pvctl.clone();
    let bridge_rx = bridge_rx.clone();
    let eval_waits_br = eval_waits.clone();
    timers.add(Duration::from_millis(16), move || {
        while let Ok((req, reply)) = bridge_rx.borrow().try_recv() {
            let method = req["method"].as_str().unwrap_or("");
            let params = &req["params"];
            let ok = |result: Value| json!({ "ok": true, "result": result }).to_string();
            let err = |msg: &str| json!({ "ok": false, "error": msg }).to_string();
            let tab = params["tab"].as_u64();
            match method {
                "open" => {
                    let url = params["url"].as_str().unwrap_or("").to_string();
                    if url.is_empty() {
                        let _ = reply.send(err("url is required"));
                        continue;
                    }
                    let new_tab = params["new_tab"].as_bool().unwrap_or(false);
                    let id = pv_br.open_url(&url, new_tab);
                    let _ = reply.send(ok(json!({ "success": true, "url": url, "tab": id, "label": params["label"] })));
                }
                "new_tab" => {
                    let raw = params["url"].as_str().unwrap_or("");
                    let url = normalize_url(raw);
                    let u = if url.is_empty() { "about:blank".to_string() } else { url };
                    let id = pv_br.add_tab(&u);
                    pv_br.select(id);
                    pv_br.show();
                    let _ = reply.send(ok(json!({ "success": true, "tab": id, "url": u })));
                }
                "select_tab" => {
                    let Some(id) = tab else {
                        let _ = reply.send(err("tab id is required (desktop_preview action=tabs)"));
                        continue;
                    };
                    if !pv_br.st.borrow().tabs.iter().any(|t| t.id == id) {
                        let _ = reply.send(err(&format!("no preview tab with id {id}")));
                        continue;
                    }
                    pv_br.select(id);
                    pv_br.show();
                    let _ = reply.send(ok(json!({ "success": true, "tab": id })));
                }
                "close_tab" => {
                    let Some(id) = tab else {
                        let _ = reply.send(err("tab id is required (desktop_preview action=tabs)"));
                        continue;
                    };
                    if !pv_br.st.borrow().tabs.iter().any(|t| t.id == id) {
                        let _ = reply.send(err(&format!("no preview tab with id {id}")));
                        continue;
                    }
                    pv_br.close_tab(id);
                    let _ = reply.send(ok(json!({ "success": true, "closed": id })));
                }
                "tabs" => {
                    let _ = reply.send(ok(pv_br.tabs_json()));
                }
                "close" => {
                    pv_br.hide();
                    let _ = reply.send(ok(json!({ "success": true, "closed": "all" })));
                }
                "read" => {
                    let start = params["start"].as_i64().unwrap_or(0).max(0) as usize;
                    let count = params["count"].as_i64().unwrap_or(20000).clamp(1, 200_000) as usize;
                    let res = pv_br.with_tab(tab, |t| {
                        let Some(v) = &t.view else { return };
                        // Visual cue like Hermes desktop: frame the page while the agent reads it.
                        let _ = v.evaluate_script(
                            "(() => { const d = document.createElement('div'); d.style.cssText = 'position:fixed;inset:0;border:2px solid rgba(59,130,246,.55);pointer-events:none;z-index:2147483647;border-radius:2px;'; const l = document.createElement('div'); l.textContent = 'read'; l.style.cssText = 'position:absolute;left:6px;top:6px;background:#3b82f6;color:#fff;font:600 10px/16px sans-serif;padding:0 5px;border-radius:4px;'; d.appendChild(l); document.documentElement.appendChild(d); setTimeout(() => { d.style.transition = 'opacity .3s'; d.style.opacity = '0'; }, 450); setTimeout(() => d.remove(), 800); })()"
                        );
                        let r = reply.clone();
                        let _ = v.evaluate_script_with_callback(
                            "({url: location.href, title: document.title, text: document.body ? document.body.innerText : ''})",
                            move |out| { let _ = r.send(read_result_json(&out, start, count)); },
                        );
                    });
                    if res.is_none() {
                        let _ = reply.send(err("no such preview tab (see desktop_preview action=tabs)"));
                    }
                }
                "act" => {
                    let action = params["action"].as_str().unwrap_or("").to_string();
                    if matches!(action.as_str(), "back" | "forward" | "reload") {
                        let done = pv_br.with_tab(tab, |t| {
                            let Some(v) = &t.view else { return err("preview tab has no page") };
                            let r = match action.as_str() {
                                "back" => v.go_back(),
                                "forward" => v.go_forward(),
                                _ => v.reload(),
                            };
                            match r {
                                Ok(()) => ok(json!({ "success": true, "action": action, "tab": t.id })),
                                Err(e) => err(&e.to_string()),
                            }
                        });
                        let _ = reply.send(done.unwrap_or_else(|| err("no such preview tab (see desktop_preview action=tabs)")));
                        continue;
                    }
                    let res = pv_br.with_tab(tab, |t| {
                        let Some(v) = &t.view else { return };
                        let mut o = serde_json::Map::new();
                        o.insert("action".into(), Value::String(action.clone()));
                        for key in ["ref", "selector", "text", "submit", "key", "amount", "to", "max"] {
                            if !params[key].is_null() {
                                o.insert(key.to_string(), params[key].clone());
                            }
                        }
                        let js = format!("({})({});", PREVIEW_JS, Value::Object(o));
                        let r = reply.clone();
                        let _ = v.evaluate_script_with_callback(&js, move |out| {
                            let _ = r.send(wrap_js_result(&out));
                        });
                    });
                    if res.is_none() {
                        let _ = reply.send(err("no such preview tab (see desktop_preview action=tabs)"));
                    }
                }
                "script" => {
                    let code = params["code"].as_str().unwrap_or("").to_string();
                    let res = pv_br.with_tab(tab, |t| {
                        let Some(v) = &t.view else { return };
                        let id = format!("e{}", EVAL_SEQ.fetch_add(1, Ordering::Relaxed));
                        // Expression first (`document.title`, `await fetch(...)`); anything else
                        // runs as an async function body, so `await` and `return` both work.
                        let js = format!(
                            "window.__hlEvals = window.__hlEvals || {{}}; (async () => {{ let o; try {{ let fn = null; try {{ fn = new Function('return (' + {code} + ')'); }} catch (e) {{}} const r = fn ? await fn() : await new (Object.getPrototypeOf(async function(){{}}).constructor)({code})(); let s; try {{ s = JSON.stringify(r); }} catch (e) {{ s = JSON.stringify(String(r)); }} if (s === undefined) s = 'null'; o = {{ ok: true, json: s }}; }} catch (e) {{ o = {{ ok: false, error: String((e && e.stack) || e) }}; }} window.__hlEvals[{id}] = o; }})();",
                            code = serde_json::to_string(&code).unwrap(),
                            id = serde_json::to_string(&id).unwrap(),
                        );
                        let _ = v.evaluate_script(&js);
                        eval_waits_br.lock().unwrap().push(EvalWait {
                            id,
                            tab: t.id,
                            reply: reply.clone(),
                            deadline: std::time::Instant::now() + Duration::from_secs(90),
                        });
                    });
                    if res.is_none() {
                        let _ = reply.send(err("no such preview tab (see desktop_preview action=tabs)"));
                    }
                }
                "screenshot" => {
                    match pv_br.screenshot_visible() {
                        Some((png, w, h)) => {
                            let _ = reply.send(json!({ "ok": true, "result": {
                                "success": true, "width": w, "height": h,
                                "png": base64::engine::general_purpose::STANDARD.encode(&png),
                            }}).to_string());
                        }
                        None => {
                            let _ = reply.send(err("no visible web preview tab to capture"));
                        }
                    }
                }
                _ => {
                    let _ = reply.send(err("unknown preview bridge method"));
                }
            }
        }
        true
    });

    // 3) drive_preview action=script polling.
    let eval_waits_p = eval_waits.clone();
    let pv_poll = pvctl.clone();
    timers.add(Duration::from_millis(60), move || {
        let pending: Vec<(String, u64)> = {
            let list = eval_waits_p.lock().unwrap();
            list.iter().map(|w| (w.id.clone(), w.tab)).collect()
        };
        for (id, tab_id) in pending {
            let id_check = id.clone();
            let js = format!(
                "(window.__hlEvals && window.__hlEvals[{id}]) || null",
                id = serde_json::to_string(&id).unwrap()
            );
            let waits = eval_waits_p.clone();
            let called = pv_poll.with_tab(Some(tab_id), |t| {
                if let Some(v) = &t.view {
                    let _ = v.evaluate_script_with_callback(&js, move |out| {
                        let Ok(v) = serde_json::from_str::<Value>(out.trim()) else { return; };
                        if v.is_null() {
                            return;
                        }
                        let mut list = waits.lock().unwrap();
                        let Some(pos) = list.iter().position(|w| w.id == id) else { return; };
                        let w = list.remove(pos);
                        let resp = if v["ok"].as_bool().unwrap_or(false) {
                            let inner: Value = v["json"].as_str().and_then(|s| serde_json::from_str(s).ok()).unwrap_or(Value::Null);
                            json!({ "ok": true, "result": { "success": true, "result": inner } }).to_string()
                        } else {
                            json!({ "ok": true, "result": { "success": false, "error": v["error"].as_str().unwrap_or("script error") } }).to_string()
                        };
                        let _ = w.reply.send(resp);
                    });
                }
            });
            if called.is_none() {
                let mut list = eval_waits_p.lock().unwrap();
                if let Some(pos) = list.iter().position(|w| w.id == id_check) {
                    let w = list.remove(pos);
                    let _ = w.reply.send(json!({ "ok": false, "error": "preview tab was closed" }).to_string());
                }
            }
        }
        let now = std::time::Instant::now();
        eval_waits_p.lock().unwrap().retain(|w| {
            if w.deadline > now {
                true
            } else {
                let _ = w.reply.send(json!({ "ok": false, "error": "script timed out" }).to_string());
                false
            }
        });
        true
    });

    // 4) Tray menu / click commands.
    let tray_win = win;
    timers.add(Duration::from_millis(80), move || {
        while let Ok(cmd) = tray_rx.borrow_mut().try_recv() {
            match cmd {
                winui::TrayCmd::Toggle => {
                    if winui::is_visible(tray_win.hwnd()) {
                        save_geometry(&tray_win);
                        tray_win.hide();
                    } else {
                        tray_win.show();
                    }
                }
                winui::TrayCmd::Show => tray_win.show(),
                winui::TrayCmd::Quit => {
                    save_geometry(&tray_win);
                    tray_win.quit();
                }
            }
        }
        true
    });

    // 5) Window size / maximize state sync (preview bounds + titlebar maximize button).
    let st_win = win;
    let st_view = webview.clone();
    let st_pv = pvctl.clone();
    let last_size = Rc::new(RefCell::new(st_win.client_size()));
    let last_max = Rc::new(Cell::new(st_win.is_maximized()));
    timers.add(Duration::from_millis(60), move || {
        let size = st_win.client_size();
        if *last_size.borrow() != size {
            *last_size.borrow_mut() = size;
            st_pv.sync_content();
        }
        let m = st_win.is_maximized();
        if m != last_max.get() {
            last_max.set(m);
            if let Some(view) = &*st_view.borrow() {
                let _ = view.evaluate_script(&format!("window.__winState && window.__winState({m})"));
            }
        }
        true
    });

    win.show();
    winui::run_loop(move || {
        timers.run();
    });
    save_geometry(&win);
    if let Some(c) = child.as_mut() {
        let _ = c.kill();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn files_listing_sorts_dirs_first_and_filters() {
        let dir = std::env::temp_dir().join(format!("hl-files-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("b_dir")).unwrap();
        std::fs::create_dir_all(dir.join(".git")).unwrap();
        std::fs::write(dir.join("b.txt"), b"hi").unwrap();
        std::fs::write(dir.join("A.txt"), b"x").unwrap();
        std::fs::write(dir.join(".env"), b"k=v").unwrap();
        let v = files_listing(&dir.to_string_lossy(), false);
        assert_eq!(v["ok"], json!(true));
        let names: Vec<&str> = v["entries"].as_array().unwrap().iter()
            .map(|e| e["name"].as_str().unwrap()).collect();
        assert_eq!(names, vec!["b_dir", "A.txt", "b.txt"]);
        let entries = v["entries"].as_array().unwrap();
        let by = |n: &str| entries.iter().find(|e| e["name"] == n).unwrap();
        assert_eq!(by("b_dir")["dir"], json!(true));
        assert_eq!(by("b_dir")["symlink"], json!(false));
        assert_eq!(by("b.txt")["size"], json!(2));
        let h = files_listing(&dir.to_string_lossy(), true);
        let hidden_names: Vec<&str> = h["entries"].as_array().unwrap().iter()
            .map(|e| e["name"].as_str().unwrap()).collect();
        assert!(hidden_names.contains(&".git") && hidden_names.contains(&".env"));
        assert!(!files_listing("Z:\\definitely\\not\\a\\dir", false)["ok"].as_bool().unwrap());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn git_changes_counts_modified_and_untracked() {
        let dir = std::env::temp_dir().join(format!("hl-git-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let d = dir.to_string_lossy().into_owned();
        let git = |args: &[&str]| {
            let o = Command::new("git").arg("-C").arg(&d)
                .args(["-c", "user.email=t@t", "-c", "user.name=t"])
                .args(args).output().unwrap();
            assert!(o.status.success(), "git {:?}", args);
        };
        git(&["init", "-q"]);
        std::fs::write(dir.join("a.txt"), "1\n2\n3\n").unwrap();
        git(&["add", "-A"]);
        git(&["commit", "-qm", "init"]);
        std::fs::write(dir.join("a.txt"), "1\nx\ny\n3\n4\n").unwrap();
        std::fs::write(dir.join("new.txt"), "u\n").unwrap();
        let v = git_changes_at(&d);
        assert_eq!(v["ok"], json!(true));
        let files = v["files"].as_array().unwrap();
        assert_eq!(files.len(), 2);
        let a = files.iter().find(|f| f["path"] == "a.txt").unwrap();
        assert_eq!(
            (a["added"].as_u64(), a["removed"].as_u64(), a["untracked"].as_bool()),
            (Some(3), Some(1), Some(false))
        );
        let n = files.iter().find(|f| f["path"] == "new.txt").unwrap();
        assert_eq!((n["added"].as_u64(), n["untracked"].as_bool()), (Some(1), Some(true)));
        assert_eq!((v["added"].as_u64(), v["removed"].as_u64()), (Some(4), Some(1)));
        let root = v["root"].as_str().unwrap();
        assert!(git_diff(root, "new.txt", true).unwrap().contains("+u"));
        assert!(git_diff(root, "a.txt", false).unwrap().contains("+y"));
        git(&["checkout", "--", "a.txt"]);
        let _ = std::fs::remove_file(dir.join("new.txt"));
        assert_eq!(git_changes_at(&d)["files"].as_array().unwrap().len(), 0);
        assert_eq!(git_changes_at("/definitely/not/a/repo")["ok"], json!(false));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn chat_title_cleaning_keeps_persian_joiners_and_limits_length() {
        assert_eq!(clean_session_title("  hello   world \n").unwrap(), "hello world");
        // ZWNJ is ordinary Persian spelling; control and zero-width-space characters go.
        assert_eq!(clean_session_title("می\u{200c}شود").unwrap(), "می\u{200c}شود");
        assert_eq!(clean_session_title("a\u{0007}b\u{200b}c").unwrap(), "abc");
        assert_eq!(clean_session_title(" \t\u{200b} "), Err("empty".into()));
        assert!(clean_session_title(&"x".repeat(100)).is_ok());
        assert_eq!(clean_session_title(&"x".repeat(101)), Err("too_long".into()));
    }

    #[test]
    fn rename_session_writes_user_title_and_refuses_clashes() {
        let dir = std::env::temp_dir().join(format!("hl-rename-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        {
            let conn = rusqlite::Connection::open(dir.join("state.db")).unwrap();
            conn.execute_batch(
                "CREATE TABLE sessions (id TEXT PRIMARY KEY, title TEXT, title_source TEXT, hidden INTEGER DEFAULT 0);
                 CREATE UNIQUE INDEX idx_sessions_title_unique ON sessions(title) WHERE title IS NOT NULL;
                 INSERT INTO sessions (id, title, title_source) VALUES ('a', 'First', 'llm'), ('b', 'Second', 'derived'), ('c', NULL, NULL);",
            )
            .unwrap();
        }
        std::env::set_var("HERMES_HOME", &dir);
        assert_eq!(rename_session("a", "  تماس   جدید "), Ok("تماس جدید".into()));
        assert_eq!(rename_session("c", "Third "), Ok("Third".into()));
        assert_eq!(rename_session("a", "Second"), Err("taken".into()));
        assert_eq!(rename_session("a", "   "), Err("empty".into()));
        assert_eq!(rename_session("missing", "X"), Err("not_found".into()));
        assert_eq!(rename_session("a", "First"), Ok("First".into())); // own title is not a clash
        std::env::remove_var("HERMES_HOME");
        let conn = rusqlite::Connection::open(dir.join("state.db")).unwrap();
        let row: (String, String) = conn
            .query_row("SELECT title, title_source FROM sessions WHERE id = 'a'", [], |r| {
                Ok((r.get(0)?, r.get(1)?))
            })
            .unwrap();
        assert_eq!(row, ("First".to_string(), "user".to_string()));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn theme_resolution_follows_config_and_os_theme() {
        assert_eq!(resolved_theme(&json!({ "theme": "light" })), "light");
        assert_eq!(resolved_theme(&json!({ "theme": "dark" })), "dark");
        assert!(matches!(resolved_theme(&json!({ "theme": "system" })), "light" | "dark"));
        assert_eq!(resolved_theme(&json!({})), "light");
        assert_eq!(resolved_theme(&json!({ "theme": "midnight" })), "dark");
        assert_eq!(resolved_theme(&json!({ "theme": "forest" })), "dark");
        assert_eq!(resolved_theme(&json!({ "theme": "paper" })), "light");
        assert_eq!(resolved_theme(&json!({ "theme": "bogus" })), "light");
    }

    #[test]
    fn fx_band_levels_pick_up_a_tone_and_ignore_silence() {
        let silent = fx_band_levels(&vec![0i16; FX_CHUNK]);
        assert!(silent.iter().all(|&v| v == 0.0));
        let tone: Vec<i16> = (0..FX_CHUNK)
            .map(|i| {
                let t = i as f32 / FX_RATE as f32;
                ((2.0 * std::f32::consts::PI * 1000.0 * t).sin() * 0.5 * 32767.0) as i16
            })
            .collect();
        let lv = fx_band_levels(&tone);
        // find the band nearest 1 kHz: the loudest band must sit within ~1 bin of it
        let peak = lv
            .iter()
            .enumerate()
            .max_by(|a, b| a.1.partial_cmp(b.1).unwrap())
            .map(|(i, _)| i)
            .unwrap();
        let expect = (1000.0f32 / 60.0).log(6800.0f32 / 60.0) * (FX_BANDS - 1) as f32;
        assert!((peak as f32 - expect).abs() <= 1.5, "peak band {} vs {}", peak, expect);
        assert!(lv[peak] > 0.6, "peak level {}", lv[peak]);
    }
    // ----- containers / groups / hibernation / PiP / history tail (ported from main) -----

    #[test]
    fn containers_upsert_validates_names_and_colors() {
        let mut next = 1u64;
        let mut list: Vec<PvContainer> = Vec::new();
        let id = container_upsert(&mut next, &mut list, 0, "  کار  ", "blue").unwrap();
        assert_eq!(id, 1);
        assert_eq!(list[0].name, "کار");
        assert_eq!(container_upsert(&mut next, &mut list, 0, "کار", "red"), Err("duplicate"));
        assert_eq!(container_upsert(&mut next, &mut list, 0, "  ", "blue"), Err("empty"));
        let long = "x".repeat(CONTAINER_NAME_MAX + 1);
        assert_eq!(container_upsert(&mut next, &mut list, 0, &long, "blue"), Err("too_long"));
        let id2 = container_upsert(&mut next, &mut list, 0, "Shop", "not-a-color").unwrap();
        assert_eq!(id2, 2);
        assert_eq!(list[1].color, "blue");
        let id3 = container_upsert(&mut next, &mut list, id2, "shop", "teal").unwrap();
        assert_eq!(id3, 2);
        assert_eq!(list[1].color, "teal");
        assert_eq!(container_upsert(&mut next, &mut list, 999, "x", "blue"), Err("missing"));
        while list.len() < CONTAINER_MAX {
            let name = format!("c{}", list.len());
            container_upsert(&mut next, &mut list, 0, &name, "green").unwrap();
        }
        assert_eq!(container_upsert(&mut next, &mut list, 0, "overflow", "green"), Err("too_many"));
    }

    #[test]
    fn container_ref_resolves_name_id_and_default() {
        let list = vec![
            PvContainer { id: 1, name: "کار".into(), color: "blue".into() },
            PvContainer { id: 4, name: "Shop".into(), color: "green".into() },
        ];
        assert_eq!(resolve_container_ref("کار", &list), Some(1));
        assert_eq!(resolve_container_ref("shop", &list), Some(4));
        assert_eq!(resolve_container_ref("4", &list), Some(4));
        assert_eq!(resolve_container_ref("default", &list), Some(0));
        assert_eq!(resolve_container_ref("", &list), Some(0));
        assert_eq!(resolve_container_ref("ناشناس", &list), None);
    }

    #[test]
    fn deleted_container_id_is_never_reused() {
        let mut next = 1u64;
        let mut list: Vec<PvContainer> = Vec::new();
        let id1 = container_upsert(&mut next, &mut list, 0, "one", "blue").unwrap();
        let id2 = container_upsert(&mut next, &mut list, 0, "two", "red").unwrap();
        assert_eq!((id1, id2), (1, 2));
        list.retain(|c| c.id != id1);
        let id3 = container_upsert(&mut next, &mut list, 0, "three", "green").unwrap();
        assert_eq!(id3, 3);
    }

    #[test]
    fn container_next_respects_webdata_c_dirs() {
        let dir = std::env::temp_dir().join(format!("hl-webdata-c-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("3")).unwrap();
        std::fs::create_dir_all(dir.join("7")).unwrap();
        std::fs::create_dir_all(dir.join("abc")).unwrap();
        std::fs::write(dir.join("9"), b"not a dir").unwrap();
        assert_eq!(max_container_data_id_in(&dir), 7);
        assert_eq!(container_next_id(1, 0, 7), 8);
        assert_eq!(container_next_id(1, 10, 7), 11);
        assert_eq!(container_next_id(20, 1, 7), 20);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn group_color_ok_accepts_eight_names_only() {
        for c in ["grey", "blue", "red", "yellow", "green", "pink", "purple", "cyan"] {
            assert!(group_color_ok(c), "{c} should be valid");
        }
        for c in ["", "nope", "#fff", "Blue", "gray"] {
            assert!(!group_color_ok(c), "{c} should be invalid");
        }
    }

    #[test]
    fn tab_drop_order_moves_tab_before_target_or_to_end() {
        assert_eq!(tab_drop_order(&[1, 2, 3, 4], 3, Some(2)), vec![1, 3, 2, 4]);
        assert_eq!(tab_drop_order(&[1, 2, 3], 1, None), vec![2, 3, 1]);
        assert_eq!(tab_drop_order(&[1, 2, 3], 2, Some(99)), vec![1, 3, 2]);
        assert_eq!(tab_drop_order(&[1, 2, 3], 2, Some(2)), vec![1, 2, 3]);
    }

    #[test]
    fn groups_prune_removes_groups_with_no_tabs() {
        let mut groups = vec![
            PvGroup { id: 1, name: "a".into(), color: "blue".into(), collapsed: false },
            PvGroup { id: 2, name: "b".into(), color: "red".into(), collapsed: true },
        ];
        let mut tab_groups = vec![1u64, 0, 1];
        groups_prune(&mut groups, &mut tab_groups);
        assert_eq!(groups.iter().map(|g| g.id).collect::<Vec<_>>(), vec![1]);
        assert_eq!(tab_groups, vec![1, 0, 1]);
        let mut groups = vec![PvGroup { id: 1, name: "".into(), color: "cyan".into(), collapsed: false }];
        let mut tab_groups = vec![0u64, 1, 7];
        groups_prune(&mut groups, &mut tab_groups);
        assert_eq!(tab_groups, vec![0, 1, 0]);
    }

    #[test]
    fn hibernated_groups_roundtrip_json() {
        let dir = std::env::temp_dir().join(format!("hl-hib-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let path = dir.join("hibernated-groups.json");
        assert_eq!(hibernated_groups_load_from(&path), (1, Vec::new()));
        let mut next = 1u64;
        let mut list = Vec::new();
        let rec = json!({
            "name": "کار", "color": "purple", "saved_at": 1766700000u64,
            "tabs": [{ "kind": "web", "url": "https://example.com/", "title": "Example", "favicon": "data:,", "container": 0 }]
        });
        let id = hib_upsert(&mut next, &mut list, rec);
        assert_eq!(id, 1);
        assert_eq!(next, 2);
        assert!(hibernated_groups_save_to(&path, next, &list));
        let (loaded_next, loaded) = hibernated_groups_load_from(&path);
        assert_eq!(loaded_next, 2);
        assert_eq!(loaded.len(), 1);
        assert_eq!(loaded[0]["id"], json!(1));
        assert_eq!(loaded[0]["name"], json!("کار"));
        assert!(hib_remove(&mut list, id));
        assert!(!hib_remove(&mut list, id));
        assert!(list.is_empty());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn hib_load_dedupes_duplicate_ids() {
        let dir = std::env::temp_dir().join(format!("hl-hib-dedupe-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("hibernated-groups.json");
        let list = vec![
            json!({ "id": 7, "name": "first", "color": "blue", "saved_at": 1, "tabs": [] }),
            json!({ "id": 7, "name": "second", "color": "red", "saved_at": 2, "tabs": [] }),
        ];
        assert!(hibernated_groups_save_to(&path, 8, &list));
        let (next, loaded) = hibernated_groups_load_from(&path);
        assert_eq!(loaded.len(), 1);
        assert_eq!(loaded[0]["name"], json!("first"));
        assert_eq!(next, 8);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn hib_tab_entry_skips_private_and_blank_web_urls() {
        assert!(hib_tab_entry("private", "https://x/", "t", "", 0).is_none());
        let e = hib_tab_entry("web", "about:blank", "t", "", 0).unwrap();
        assert_eq!(e["url"], json!(""));
        let e = hib_tab_entry("files", "", "Files", "", 0).unwrap();
        assert_eq!(e["kind"], json!("files"));
    }

    #[test]
    fn pip_size_keeps_video_aspect_ratio() {
        assert_eq!(pip_size(1280.0, 720.0), (480, 270));
        assert_eq!(pip_size(1080.0, 1920.0), (270, 480));
        assert_eq!(pip_size(0.0, 0.0), (480, 270));
        assert_eq!(pip_size(4.0, 3.0), (480, 360));
    }

    #[test]
    fn pip_place_bottom_right_inside_workarea() {
        assert_eq!(pip_place((0, 0, 1920, 1080), 480, 270, 16), (1424, 794));
        assert_eq!(pip_place((100, 50, 300, 200), 480, 270, 16), (100, 50));
    }

    #[test]
    fn pip_labels_fa_en() {
        assert_eq!(pip_labels(true)["back"], json!("بازگشت به برگه"));
        assert_eq!(pip_labels(false)["close"], json!("Close"));
    }

    #[test]
    fn pip_cfg_from_msg_rejects_empty_and_clamps() {
        assert!(pip_cfg_from_msg(&json!({})).is_none());
        assert!(pip_cfg_from_msg(&json!({ "src": "javascript:alert(1)" })).is_none());
        let c = pip_cfg_from_msg(&json!({ "src": "https://x/a.mp4", "time": -5, "rate": 99, "volume": 2 })).unwrap();
        assert_eq!(c["time"].as_f64(), Some(0.0));
        assert_eq!(c["rate"].as_f64(), Some(4.0));
        assert_eq!(c["volume"].as_f64(), Some(1.0));
    }

    #[test]
    fn pip_player_html_escapes_script_close() {
        let cfg = json!({ "src": "https://x/a.mp4", "title": "</script><script>alert(1)</script>" });
        let html = pip_player_html(&cfg);
        let start = html.find("const cfg = ").expect("config placeholder");
        let tail = &html[start..];
        let end = tail.find("</script>").expect("script end");
        let block = &tail[..end];
        assert!(!block.contains("</script>"));
        assert!(block.contains("\\u003c/script>"));
    }

    #[test]
    fn tail_rows_returns_full_content_and_tool_calls() {
        let dir = std::env::temp_dir().join(format!("hl-tailtest-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let db = dir.join("state.db");
        let conn = rusqlite::Connection::open(&db).unwrap();
        conn.execute_batch(
            "CREATE TABLE messages (id INTEGER PRIMARY KEY, session_id TEXT, role TEXT, content TEXT,
               tool_calls TEXT, tool_name TEXT, tool_call_id TEXT, reasoning TEXT, reasoning_content TEXT);",
        ).unwrap();
        let big = "x".repeat(20001);
        let calls = format!("[{{\"id\":\"c1\",\"function\":{{\"name\":\"write_file\",\"arguments\":\"{}\"}}}}]", "y".repeat(20001));
        conn.execute(
            "INSERT INTO messages (session_id, role, content, tool_calls) VALUES ('s', 'assistant', ?1, ?2)",
            rusqlite::params![big, calls],
        ).unwrap();
        drop(conn);
        let out = tail_rows_at(&db, "s", None, None, 24);
        assert_eq!(out["rows"][0]["content"].as_str().unwrap().len(), 20001);
        assert_eq!(out["rows"][0]["tool_calls"].as_str().unwrap().len(), calls.len());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
