// hermes-lite: a tiny Antigravity-style shell around `hermes acp`.
// Rust only does the plumbing: spawn ACP, pipe JSON-RPC lines to/from the web UI,
// serve config, fonts, images, file snapshots and the sidebar's session list.

use std::cell::{Cell, RefCell};
use std::collections::{hash_map::DefaultHasher, BTreeSet, HashMap};
use std::hash::{Hash, Hasher};
use std::io::{BufRead, BufReader, Read, Write};
use std::os::unix::fs::PermissionsExt;
use std::os::unix::net::UnixListener;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::rc::Rc;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::Duration;

use base64::Engine;
use gtk::gdk;
use gtk::prelude::*;
use serde_json::{json, Value};
use webkit2gtk::WebViewExt;
use wry::{WebViewBuilder, WebViewBuilderExtUnix, WebViewExtUnix};

mod launcher;
mod platform;

const ICON: &[u8] = include_bytes!("../assets/icon.png");
const HTML: &str = include_str!("../ui/index.html");
const CSS: &str = include_str!("../ui/app.css");
const APP_JS: &str = include_str!("../ui/app.js");
const MD_JS: &str = include_str!("../ui/markdown.js");
const COLOR_JS: &str = include_str!("../ui/session-color.js");

const MAX_TEXT_READ: u64 = 2 * 1024 * 1024;
const MAX_IMAGE_READ: u64 = 20 * 1024 * 1024;
const PREVIEW_MCP: &str = include_str!("../scripts/preview_mcp.py");
const PREVIEW_JS: &str = include_str!("../ui/preview.js");

// Voice command: Telegram's tinyasr engine + en-fa model + Silero VAD, embedded in the binary
// and unpacked under the icon cache dir so the app needs no network or extra install.
const TINYASR_CLI: &[u8] = include_bytes!("../vendor/tinyasr/tinyasr-cli");
const TINYASR_MODEL: &[u8] = include_bytes!("../vendor/tinyasr/en-fa.tzf");
const TINYASR_VAD: &[u8] = include_bytes!("../vendor/tinyasr/silero_vad.onnx");

fn tinyasr_dir() -> Option<PathBuf> {
    let dir = home().join(".local/share/hermes-lite/tinyasr");
    std::fs::create_dir_all(&dir).ok()?;
    for (name, bytes, mode) in [
        ("tinyasr-cli", TINYASR_CLI, 0o755),
        ("en-fa.tzf", TINYASR_MODEL, 0o644),
        ("silero_vad.onnx", TINYASR_VAD, 0o644),
    ] {
        let path = dir.join(name);
        if std::fs::metadata(&path).map(|m| m.len()).unwrap_or(0) != bytes.len() as u64 {
            std::fs::write(&path, bytes).ok()?;
            std::fs::set_permissions(&path, std::fs::Permissions::from_mode(mode)).ok()?;
        }
    }
    Some(dir)
}

/// Recorded 16 kHz mono WAV -> payload for `window.__voice` (`state`: done / empty / error).
fn transcribe_voice(wav: &std::path::Path) -> Value {
    // Under ~0.3 s arecord leaves a bare header and tinyasr has nothing to decode.
    if std::fs::metadata(wav).map(|m| m.len()).unwrap_or(0) < 10_000 {
        return json!({ "state": "error", "error": "recording too short" });
    }
    let Some(dir) = tinyasr_dir() else {
        return json!({ "state": "error", "error": "could not unpack tinyasr" });
    };
    let out = Command::new(dir.join("tinyasr-cli"))
        .arg("-m")
        .arg(dir.join("en-fa.tzf"))
        .arg("-v")
        .arg(dir.join("silero_vad.onnx"))
        .arg(wav)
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
/// "saved session" option: persist restored tabs while enabled (config `savedSession`).
static SAVE_SESSION_ENABLED: AtomicBool = AtomicBool::new(true);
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

/// Follow the mic's own noise floor: a hot input gain (PipeWire 100% = +20 dB puts the
/// floor near 1500) would hold a fixed 200 gate permanently "loud", so no utterance ever
/// ends. Fast down, slow up so speech doesn't lift the floor while a steady hiss gets tracked.
fn wake_floor(floor: f64, rms: f64) -> f64 {
    if floor <= 0.0 || rms < floor {
        rms
    } else {
        floor + (rms - floor) * 0.002
    }
}

fn wake_loud_rms(rms: f64, floor: f64) -> bool {
    rms > (floor * 3.0).max(WAKE_LOUD_RMS)
}

fn wake_loud(frame: &[i16], floor: f64) -> bool {
    wake_loud_rms(frame_rms(frame), floor)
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
    let out = Command::new(dir.join("tinyasr-cli"))
        .args(["-t", "1", "-m"])
        .arg(dir.join("en-fa.tzf"))
        .arg("-v")
        .arg(dir.join("silero_vad.onnx"))
        .arg(&wav)
        .stdin(Stdio::null())
        .output()
        .ok();
    let _ = std::fs::remove_file(&wav);
    let out = out?;
    if !out.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&out.stdout).into_owned();
    // Last transcript heard by the wake listener — the only way to see why a phrase missed.
    let _ = std::fs::write(home().join(".cache/hermes-lite/wake-last.txt"), &text);
    Some(text)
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
    let mut floor = 0.0f64;
    let mut heard = false;
    while keep_going() {
        if r.read_exact(&mut raw).is_err() {
            break;
        }
        let frame: Vec<i16> = raw.chunks_exact(2).map(|b| i16::from_le_bytes([b[0], b[1]])).collect();
        let rms = frame_rms(&frame);
        floor = wake_floor(floor, rms);
        if wake_loud_rms(rms, floor) {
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

fn raw_arecord() -> Option<std::process::Child> {
    let mut cmd = Command::new("arecord");
    cmd.args(["-q", "-f", "S16_LE", "-r", "16000", "-c", "1", "-t", "raw"])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    {
        use std::os::unix::process::CommandExt;
        extern "C" {
            fn prctl(option: i32, arg2: u64, arg3: u64, arg4: u64, arg5: u64) -> i32;
        }
        unsafe {
            cmd.pre_exec(|| {
                // Die with the app so a restart never leaves the mic open.
                prctl(1, 9, 0, 0, 0);
                Ok(())
            });
        }
    }
    cmd.spawn().ok()
}

/// Listen until the wake phrase (returns true) or until disabled / a recording starts.
fn wake_listen_once(js_tx: &mpsc::Sender<String>) -> bool {
    let Some(mut child) = raw_arecord() else {
        return false;
    };
    if let Some(mut out) = child.stdout.take() {
        wake_scan(&mut out, js_tx);
    }
    let _ = child.kill();
    let _ = child.wait();
    true
}

/// While a voice recording runs, listen for «دستور تمام» and ask the UI to stop and send.
fn end_listen_once(js_tx: &mpsc::Sender<String>) -> bool {
    let Some(mut child) = raw_arecord() else {
        return false;
    };
    if let Some(mut out) = child.stdout.take() {
        scan_audio(
            &mut out,
            || VOICE_RECORDING.load(Ordering::Relaxed),
            end_phrase,
            "window.__voiceEnd && window.__voiceEnd()",
            js_tx,
        );
    }
    let _ = child.kill();
    let _ = child.wait();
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
        if !wake_listen_once(&js_tx) {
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
        assert!(!wake_loud(&vec![30i16; WAKE_FRAME_SAMPLES], 27.0));
        assert!(wake_loud(&vec![1200i16; WAKE_FRAME_SAMPLES], 27.0));
        assert!(!wake_loud(&[], 27.0));
        // A hot mic gain lifts the floor: steady hiss must stay quiet, speech above it still fires.
        assert!(!wake_loud(&vec![1500i16; WAKE_FRAME_SAMPLES], 1500.0));
        assert!(wake_loud(&vec![9000i16; WAKE_FRAME_SAMPLES], 1500.0));
        assert_eq!(wake_floor(1500.0, 30.0), 30.0);
        assert!(wake_floor(30.0, 1500.0) > 30.0 && wake_floor(30.0, 1500.0) < 33.0);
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
        let dir = tinyasr_dir().expect("tinyasr files unpack");
        let out = Command::new(dir.join("tinyasr-cli"))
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

        let dir = tinyasr_dir().expect("tinyasr files unpack");
        let out = Command::new(dir.join("tinyasr-cli")).arg("--version").output().expect("bundled cli runs");
        assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
    }
}

fn home() -> PathBuf {
    PathBuf::from(std::env::var("HOME").unwrap_or_else(|_| "/".into()))
}

/// A tracked background process is alive if its pid exists and (when recorded) the kernel start
/// time matches — pid reuse otherwise shows an unrelated process as the terminal.
fn proc_alive(pid: i64, host_start: Option<i64>) -> bool {
    if pid <= 0 {
        return false;
    }
    let Ok(stat) = std::fs::read_to_string(format!("/proc/{pid}/stat")) else { return false };
    let Some(end) = stat.rfind(')') else { return false };
    let Some(want) = host_start else { return true };
    stat[end + 2..]
        .split_whitespace()
        .nth(19)
        .and_then(|v| v.parse::<i64>().ok())
        .map(|got| got == want)
        .unwrap_or(true)
}

/// Running background terminals from Hermes' process registry checkpoint (written by the
/// terminal tool for every background=true job).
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
    items.sort_by(|a, b| b["started"].as_f64().partial_cmp(&a["started"].as_f64()).unwrap_or(std::cmp::Ordering::Equal));
    Value::Array(items)
}

/// Hermes gateway (backend) liveness from its pid file + /proc cmdline.
/// shortcut: pid-file probe (no control-socket handshake, which the gateway logs as a failed upgrade); switch to a socket probe if a stale pid ever lies.
fn gateway_up() -> bool {
    let Ok(raw) = std::fs::read_to_string(home().join(".hermes/gateway.pid")) else { return false };
    let pid = serde_json::from_str::<Value>(&raw).ok().and_then(|v| v["pid"].as_i64()).unwrap_or(0) as i32;
    if pid <= 0 || unsafe { libc::kill(pid, 0) } != 0 {
        return false;
    }
    let cmd = std::fs::read(format!("/proc/{pid}/cmdline")).unwrap_or_default();
    String::from_utf8_lossy(&cmd).contains("gateway")
}

/// Window icon: the embedded PNG, dropped under ~/.local/share/hermes-lite for GTK.
fn icon_path() -> Option<PathBuf> {
    let dir = home().join(".local/share/hermes-lite");
    let path = dir.join("icon.png");
    if std::fs::metadata(&path).map(|m| m.len()).unwrap_or(0) != ICON.len() as u64 {
        std::fs::create_dir_all(&dir).ok()?;
        std::fs::write(&path, ICON).ok()?;
    }
    Some(path)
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

/// Desktop light/dark preference from the XDG settings portal (org.freedesktop.appearance
/// color-scheme: 1 = dark, 2 = light; KDE and GNOME both export it).
fn os_theme() -> &'static str {
    let out = Command::new("timeout")
        .args([
            "2", "gdbus", "call", "--session", "--dest", "org.freedesktop.portal.Desktop",
            "--object-path", "/org/freedesktop/portal/desktop",
            "--method", "org.freedesktop.portal.Settings.Read",
            "org.freedesktop.appearance", "color-scheme",
        ])
        .stderr(Stdio::null())
        .output();
    match out {
        Ok(o) => portal_scheme_theme(&String::from_utf8_lossy(&o.stdout)),
        _ => "light",
    }
}

fn portal_scheme_theme(gdbus_out: &str) -> &'static str {
    if gdbus_out.contains("uint32 1") { "dark" } else { "light" }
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
/// config.theme === "system").
fn watch_os_theme(js_tx: mpsc::Sender<String>) {
    std::thread::spawn(move || {
        use std::os::unix::process::CommandExt;
        extern "C" {
            fn prctl(option: i32, arg2: u64, arg3: u64, arg4: u64, arg5: u64) -> i32;
        }
        let mut cmd = Command::new("gdbus");
        cmd.args([
            "monitor", "--session", "--dest", "org.freedesktop.portal.Desktop",
            "--object-path", "/org/freedesktop/portal/desktop",
        ])
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .stdin(Stdio::null());
        unsafe {
            cmd.pre_exec(|| {
                prctl(1, 15, 0, 0, 0); // die with the app
                Ok(())
            });
        }
        let Ok(mut child) = cmd.spawn() else { return };
        let Some(stdout) = child.stdout.take() else { return };
        let mut last = os_theme().to_string();
        for line in BufReader::new(stdout).lines() {
            let Ok(line) = line else { break };
            if !line.contains("org.freedesktop.appearance") || !line.contains("color-scheme") {
                continue;
            }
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
        let py = home().join(".hermes/hermes-agent/venv/bin/python");
        let ok = Command::new(py)
            .arg(&script)
            .current_dir(&dir)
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
    home().join(".hermes/projects.db")
}

/// Last chat activity (unix secs) per project id, so the sidebar lists projects
/// most recently used first. Empty map when state.db is missing.
fn project_last_used() -> HashMap<String, i64> {
    let Ok(conn) = rusqlite::Connection::open(home().join(".hermes/state.db")) else {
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
    let Ok(conn) = rusqlite::Connection::open(home().join(".hermes/state.db")) else {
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

/// Soft-hide / restore a conversation (state.db `sessions.archived`).
fn set_session_archived(sid: &str, archived: bool) -> bool {
    let Ok(conn) = rusqlite::Connection::open(home().join(".hermes/state.db")) else {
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
/// lands inside a currently connected monitor's workarea.
fn geometry_visible(x: i32, y: i32, w: i32) -> bool {
    let Some(display) = gdk::Display::default() else { return false };
    let (cx, cy) = (x + w / 2, y + 18);
    (0..display.n_monitors()).any(|i| {
        display.monitor(i).map_or(false, |m| {
            let a = m.workarea();
            cx >= a.x() && cx < a.x() + a.width() && cy >= a.y() && cy < a.y() + a.height()
        })
    })
}

fn save_geometry(w: &gtk::ApplicationWindow) {
    // shortcut: only the restored (unmaximized) rectangle is kept; maximized state is not restored.
    if w.is_maximized() {
        return;
    }
    let (x, y) = w.position();
    let (ww, hh) = w.size();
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
    // UI text is Persian: a family without Arabic glyphs silently falls back for it.
    fc_families(&[":lang=fa", "family"])
}

fn mono_font_families() -> Vec<String> {
    fc_families(&[":spacing=mono", "family"])
}

fn fc_families(args: &[&str]) -> Vec<String> {
    let out = match Command::new("fc-list").args(args).output() {
        Ok(o) => String::from_utf8_lossy(&o.stdout).into_owned(),
        Err(_) => return vec![],
    };
    let mut set = BTreeSet::new();
    for line in out.lines() {
        for name in line.split(',') {
            let name = name.trim();
            if !name.is_empty() {
                set.insert(name.to_string());
            }
        }
    }
    set.into_iter().collect()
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
    let conn = match rusqlite::Connection::open(home().join(".hermes/state.db")) {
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
                "content": clip(&r.get::<_, String>(2)?, 8000),
                "tool_calls": clip(&r.get::<_, String>(3)?, 20000),
                "tool_name": r.get::<_, String>(4)?,
                "tool_call_id": r.get::<_, String>(5)?,
                "reasoning": clip(if reasoning.is_empty() { &reasoning_content } else { &reasoning }, 8000),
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
    let Ok(conn) = rusqlite::Connection::open(home().join(".hermes/state.db")) else {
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
    let Ok(conn) = rusqlite::Connection::open(home().join(".hermes/state.db")) else {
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
    let db = home().join(".hermes/state.db");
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

fn pointer_xy() -> Option<(i32, i32)> {
    let seat = gdk::Display::default()?.default_seat()?;
    let (_screen, x, y) = seat.pointer()?.position();
    Some((x, y))
}

fn preview_sock_path() -> PathBuf {
    home().join(".cache/hermes-lite/preview.sock")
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
    json!({
        "name": "preview",
        "command": "python3",
        "args": [mcp.to_string_lossy()],
        "env": [{ "name": "HERMES_LITE_PREVIEW_SOCK", "value": preview_sock_path().to_string_lossy() }],
    })
}

/// Unix-socket server -> GTK main loop: the preview MCP shim talks to us here.
fn start_preview_bridge(tx: mpsc::Sender<(Value, mpsc::Sender<String>)>) {
    let sock = preview_sock_path();
    if let Some(dir) = sock.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    let _ = std::fs::remove_file(&sock);
    let Ok(listener) = UnixListener::bind(&sock) else { return };
    let _ = std::fs::set_permissions(&sock, std::fs::Permissions::from_mode(0o600));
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
        use std::os::unix::process::CommandExt;
        extern "C" {
            fn prctl(option: i32, arg2: u64, arg3: u64, arg4: u64, arg5: u64) -> i32;
        }
        let mut cmd = Command::new("parec");
        cmd.args([
            "--device=@DEFAULT_MONITOR@",
            "--format=s16le",
            &format!("--rate={}", FX_RATE),
            "--channels=1",
            "--latency-msec=40",
        ])
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .stdin(Stdio::null());
        unsafe {
            cmd.pre_exec(|| {
                prctl(1, 9, 0, 0, 0); // die with the app (SIGKILL)
                Ok(())
            });
        }
        let Ok(mut child) = cmd.spawn() else {
            let _ = js_tx.send("window.__fxBands && window.__fxBands([])".into());
            return;
        };
        let Some(mut out) = child.stdout.take() else {
            let _ = child.kill();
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
        let _ = child.kill();
        let _ = child.wait();
    });
}

fn preview_css(theme: &str) -> String {
    let (card, border) = if theme == "dark" {
        ("#1e1e1e", "#2e2e2e")
    } else {
        ("#f5f5f5", "#e0e0e0")
    };
    format!(
        r#"
#pv-side {{ padding: 0; }}
#pv-card {{ background-color: {card}; border: 1px solid {border}; border-top: none;
            border-radius: 0 0 12px 12px; }}
"#
    )
}

fn apply_preview_css(provider: &gtk::CssProvider, theme: &str) {
    let _ = provider.load_from_data(preview_css(theme).as_bytes());
}

/// WebKitGTK decides prefers-color-scheme from GtkSettings' prefer-dark flag; align it with
/// Hermes Lite's theme so web pages in Hermes Browser follow the app's light/dark setting.
fn apply_native_dark(dark: bool) {
    if let Some(s) = gtk::Settings::default() {
        s.set_gtk_application_prefer_dark_theme(dark);
    }
}

fn preview_bg(dark: bool) -> gdk::RGBA {
    gdk::RGBA::parse(if dark { "#1e1e1e" } else { "#ffffff" })
        .unwrap_or_else(|_| gdk::RGBA::new(1.0, 1.0, 1.0, 1.0))
}

/// Bare address typed by the user -> absolute URL (same rules as preview_mcp.py's normalize_target).
fn normalize_url(raw: &str) -> String {
    let v = raw.trim();
    let low = v.to_lowercase();
    if low.starts_with("http://") || low.starts_with("https://") || low.starts_with("file://") || low.starts_with("about:") {
        v.to_string()
    } else if v.starts_with('/') || v.starts_with("~/") {
        let p = match v.strip_prefix("~/") {
            Some(rest) => home().join(rest),
            None => PathBuf::from(v),
        };
        format!("file://{}", p.display())
    } else if low.starts_with("localhost") || low.starts_with("127.0.0.1") || low.starts_with("0.0.0.0") {
        format!("http://{v}")
    } else if v.contains('.') && !v.contains(' ') {
        format!("https://{v}")
    } else {
        v.to_string()
    }
}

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

/// One browser tab in the preview pane (its own WebKit view inside the GtkStack).
/// `kind` is "web" or a built-in panel ("files", "git") whose UI lives in the chat
/// webview: the GTK stack is hidden for those and they never navigate their WebKit view.
struct PvTab {
    id: u64,
    kind: &'static str,
    view: wry::WebView,
    wv: webkit2gtk::WebView,
    wrap: gtk::Box,
    url: Rc<RefCell<String>>,
    title: Rc<RefCell<String>>,
    /// Load phase shown in the chrome: "" | "connecting" | "redirecting" | "loading" | "failed".
    status: Rc<RefCell<String>>,
}

struct PvState {
    tabs: Vec<PvTab>,
    active: u64,
    next_id: u64,
    width: i32,
    open: bool,
    /// True while the browser lives in its own top-level window instead of the chat pane.
    undocked: bool,
    /// True while an HTML overlay (tab sheet / address suggestions) covers the pane, so the
    /// native WebKit view is hidden and those HTML layers are actually visible/clickable.
    overlay: bool,
}

/// Widgets of the detached ("undocked") browser window; `host` is reparented into `root`.
#[derive(Clone)]
struct UndockWin {
    win: gtk::ApplicationWindow,
    root: gtk::Box,
    back: gtk::Button,
    entry: gtk::Entry,
    tabs: gtk::Box,
}

/// Tabbed in-app browser. All browser chrome (address bar, tabs, close/resize handles)
/// is HTML in the chat UI - same input path as the rest of the app; Rust only stacks the
/// WebKit pages underneath and pushes state to the UI via `window.__previewState`.
#[derive(Clone)]
struct PreviewCtl {
    st: Rc<RefCell<PvState>>,
    host: gtk::EventBox,
    stack: gtk::Stack,
    overlay: gtk::Overlay,
    window: gtk::ApplicationWindow,
    undock: Rc<RefCell<Option<UndockWin>>>,
    chat: Rc<RefCell<Option<wry::WebView>>>,
    popups: mpsc::Sender<String>,
    /// Shared by every tab so cookies/logins persist on disk and survive new tabs and restarts.
    ctx: Rc<RefCell<wry::WebContext>>,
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

const HISTORY_MAX: usize = 500;

fn preview_history_path() -> PathBuf {
    home().join(".local/share/hermes-lite/history.json")
}

/// Browsing history: newest first, one entry per URL ({url, title, ts}), capped at HISTORY_MAX.
fn history_load() -> Vec<Value> {
    std::fs::read_to_string(preview_history_path()).ok()
        .and_then(|s| serde_json::from_str::<Vec<Value>>(&s).ok())
        .unwrap_or_default()
}

fn history_save(entries: &[Value]) {
    let p = preview_history_path();
    if let Some(dir) = p.parent() { let _ = std::fs::create_dir_all(dir); }
    if let Ok(s) = serde_json::to_string(entries) {
        let tmp = p.with_extension("json.tmp");
        // Atomic replace so a crash mid-write never truncates the history file.
        if std::fs::write(&tmp, s).is_ok() { let _ = std::fs::rename(tmp, p); }
    }
}

/// Move an entry to the front (updating its title), or insert it; cap the list.
fn history_upsert(entries: &mut Vec<Value>, url: &str, title: &str) {
    if url.is_empty() || url == "about:blank" { return; }
    entries.retain(|e| e["url"].as_str() != Some(url));
    let title = if title.trim().is_empty() { tab_caption(url) } else { title.trim().to_string() };
    let ts = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs()).unwrap_or(0);
    entries.insert(0, json!({ "url": url, "title": title, "ts": ts }));
    entries.truncate(HISTORY_MAX);
}

fn history_record(url: &str, title: &str) {
    if url.is_empty() || url == "about:blank" { return; }
    let mut entries = history_load();
    history_upsert(&mut entries, url, title);
    history_save(&entries);
}

fn bookmarks_path() -> PathBuf {
    home().join(".local/share/hermes-lite/bookmarks.json")
}

const BOOKMARKS_MAX: usize = 200;

/// Bookmarks: newest first, one per URL ({url, title, ts}), capped at BOOKMARKS_MAX.
fn bookmarks_load() -> Vec<Value> {
    std::fs::read_to_string(bookmarks_path()).ok()
        .and_then(|s| serde_json::from_str::<Vec<Value>>(&s).ok())
        .unwrap_or_default()
}

fn bookmarks_save(entries: &[Value]) {
    let p = bookmarks_path();
    if let Some(dir) = p.parent() { let _ = std::fs::create_dir_all(dir); }
    if let Ok(s) = serde_json::to_string(entries) {
        let tmp = p.with_extension("json.tmp");
        if std::fs::write(&tmp, s).is_ok() { let _ = std::fs::rename(tmp, p); }
    }
}

fn bookmarks_contains(entries: &[Value], url: &str) -> bool {
    entries.iter().any(|e| e["url"].as_str() == Some(url))
}

/// Add the URL to the front (or remove it if already there). Returns true if now bookmarked.
fn bookmarks_toggle(entries: &mut Vec<Value>, url: &str, title: &str) -> bool {
    if url.is_empty() || url == "about:blank" { return false; }
    if let Some(pos) = entries.iter().position(|e| e["url"].as_str() == Some(url)) {
        entries.remove(pos);
        return false;
    }
    let title = if title.trim().is_empty() { tab_caption(url) } else { title.trim().to_string() };
    let ts = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs()).unwrap_or(0);
    entries.insert(0, json!({ "url": url, "title": title, "ts": ts }));
    entries.truncate(BOOKMARKS_MAX);
    true
}

fn bookmarks_remove(entries: &mut Vec<Value>, url: &str) -> bool {
    let before = entries.len();
    entries.retain(|e| e["url"].as_str() != Some(url));
    entries.len() != before
}

fn preview_session_path() -> PathBuf {
    home().join(".local/share/hermes-lite/session.json")
}

fn session_load() -> Option<Value> {
    std::fs::read_to_string(preview_session_path()).ok()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok())
}

fn session_save(v: &Value) {
    let p = preview_session_path();
    if let Some(dir) = p.parent() { let _ = std::fs::create_dir_all(dir); }
    if let Ok(s) = serde_json::to_string(v) {
        let tmp = p.with_extension("json.tmp");
        if std::fs::write(&tmp, s).is_ok() { let _ = std::fs::rename(tmp, p); }
    }
}

fn thumb_path(url: &str) -> PathBuf {
    let mut h = DefaultHasher::new();
    url.hash(&mut h);
    home().join(format!(".local/share/hermes-lite/thumbs/{:016x}.png", h.finish()))
}

/// Scale a snapshot surface down to max_w pixels wide and encode it as PNG.
fn downscale_surface_png(surface: &cairo::Surface, max_w: i32) -> Option<Vec<u8>> {
    let mapped = surface.map_to_image(None).ok()?;
    let (w, h) = (mapped.width(), mapped.height());
    if w <= 0 || h <= 0 {
        return None;
    }
    let tw = w.min(max_w).max(1);
    let th = ((h as f64) * (tw as f64) / (w as f64)).round().max(1.0) as i32;
    let target = cairo::ImageSurface::create(cairo::Format::ARgb32, tw, th).ok()?;
    let ctx = cairo::Context::new(&target).ok()?;
    ctx.scale(tw as f64 / w as f64, th as f64 / h as f64);
    ctx.set_source_surface(&*mapped, 0.0, 0.0).ok()?;
    ctx.paint().ok()?;
    let mut png = Vec::new();
    target.write_to_png(&mut png).ok()?;
    Some(png)
}

/// Cache a small preview of a loaded page for the bookmarks home cards (by URL hash).
fn save_thumbnail(wv: &webkit2gtk::WebView, url: &str) {
    let wv = wv.clone();
    let url = url.to_string();
    wv.snapshot(
        webkit2gtk::SnapshotRegion::Visible,
        webkit2gtk::SnapshotOptions::empty(),
        None::<&gtk::gio::Cancellable>,
        move |res| {
            let Ok(surface) = res else { return; };
            let Some(png) = downscale_surface_png(&surface, 320) else { return; };
            let path = thumb_path(&url);
            if let Some(dir) = path.parent() { let _ = std::fs::create_dir_all(dir); }
            let tmp = path.with_extension("png.tmp");
            // Atomic replace so a half-written thumbnail never renders as a broken image.
            if std::fs::write(&tmp, png).is_ok() { let _ = std::fs::rename(tmp, path); }
        },
    );
}

fn thumbnail_data_url(url: &str) -> String {
    let Ok(bytes) = std::fs::read(thumb_path(url)) else { return String::new(); };
    format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(&bytes))
}

/// Prefix suggestions: match the typed text against the URL (with or without scheme/www),
/// the host+path, or the page title. An empty query returns the most recent entries.
fn history_matches(entries: &[Value], query: &str, limit: usize) -> Vec<Value> {
    let q = query.trim().to_lowercase();
    let mut out = Vec::new();
    for e in entries {
        let url = e["url"].as_str().unwrap_or("");
        let title = e["title"].as_str().unwrap_or("");
        let hit = if q.is_empty() {
            true
        } else {
            let ul = url.to_lowercase();
            let stripped = ul.strip_prefix("https://").or_else(|| ul.strip_prefix("http://")).unwrap_or(&ul);
            let bare = stripped.strip_prefix("www.").unwrap_or(stripped);
            ul.starts_with(&q) || stripped.starts_with(&q) || bare.starts_with(&q)
                || title.to_lowercase().starts_with(&q)
        };
        if hit {
            out.push(e.clone());
            if out.len() >= limit { break; }
        }
    }
    out
}

impl PreviewCtl {
    fn push_state(&self) {
        let payload = {
            let s = self.st.borrow();
            let bms = bookmarks_load();
            let tabs: Vec<Value> = s.tabs.iter().map(|t| json!({
                "id": t.id,
                "kind": t.kind,
                "url": t.url.borrow().clone(),
                "title": t.title.borrow().clone(),
                "status": t.status.borrow().clone(),
                "active": t.id == s.active,
                "can_back": t.kind == "web" && t.wv.can_go_back(),
                "bookmarked": t.kind == "web" && bookmarks_contains(&bms, &t.url.borrow()),
            })).collect();
            json!({ "open": s.open && !s.undocked, "undocked": s.undocked, "width": s.width, "active": s.active, "tabs": tabs, "bookmarks": bms })
        };
        if let Some(chat) = &*self.chat.borrow() {
            let _ = chat.evaluate_script(&format!(
                "window.__previewState && window.__previewState({})", payload
            ));
            // Persist the open tabs for the next launch (only once the UI is attached, so the
            // startup restore over a half-built tab list never overwrites the saved session).
            self.save_session();
        }
        self.refresh_undock();
    }
    fn save_session(&self) {
        if !SAVE_SESSION_ENABLED.load(Ordering::Relaxed) { return; }
        let s = self.st.borrow();
        let active_idx = s.tabs.iter().position(|t| t.id == s.active).unwrap_or(0);
        let mut tabs = Vec::new();
        let mut active = 0usize;
        for (i, t) in s.tabs.iter().enumerate() {
            let url = t.url.borrow().clone();
            if t.kind == "web" && (url.is_empty() || url == "about:blank") {
                continue;
            }
            if i <= active_idx { active = tabs.len(); }
            tabs.push(json!({ "kind": t.kind, "url": url, "title": t.title.borrow().clone() }));
        }
        if tabs.is_empty() { active = 0; }
        session_save(&json!({ "open": s.open, "active": active, "tabs": tabs }));
    }
    /// "saved session" option: reload the previous session's tabs at launch (config
    /// `savedSession: false` disables it).
    fn restore_session(&self) {
        let cfg = load_config();
        let enabled = cfg["savedSession"].as_bool().unwrap_or(true);
        SAVE_SESSION_ENABLED.store(enabled, Ordering::Relaxed);
        if !enabled { return; }
        let Some(saved) = session_load() else { return };
        let tabs = saved["tabs"].as_array().cloned().unwrap_or_default();
        let saved_open = saved["open"].as_bool().unwrap_or(false);
        let want_active = saved["active"].as_u64().unwrap_or(0) as usize;
        let mut ids = Vec::new();
        for t in tabs {
            let kind = t["kind"].as_str().unwrap_or("web");
            let url = t["url"].as_str().unwrap_or("");
            let id = match kind {
                "files" => self.add_tab_kind("", "files"),
                "git" => self.add_tab_kind("", "git"),
                _ => {
                    if url.is_empty() || url == "about:blank" { continue; }
                    self.add_tab(url)
                }
            };
            ids.push(id);
        }
        if ids.is_empty() { return; }
        let active = ids.get(want_active.min(ids.len() - 1)).copied().unwrap_or(ids[0]);
        self.select(active);
        if saved_open {
            self.show();
        } else {
            self.push_state();
        }
    }
    fn sync_chat(&self) {
        let (open, width) = { let s = self.st.borrow(); (s.open && !s.undocked, s.width) };
        if let Some(chat) = &*self.chat.borrow() {
            set_chat_preview_space(chat, open, width);
        }
    }
    fn save_width(&self) {
        if let Some(chat) = &*self.chat.borrow() {
            let _ = chat.evaluate_script("window.__previewSave && window.__previewSave()");
        }
    }
    /// The GTK stack only carries loaded web pages; built-in panels AND the blank new-tab
    /// bookmarks start page are HTML in the chat webview.
    fn sync_content(&self) {
        let (open, undocked, web, active_wrap) = {
            let s = self.st.borrow();
            let active = s.tabs.iter().find(|t| t.id == s.active);
            let web = active.map(|t| {
                let u = t.url.borrow();
                t.kind == "web" && !u.is_empty() && u.as_str() != "about:blank" && (s.undocked || !s.overlay)
            }).unwrap_or(false);
            (s.open, s.undocked, web, active.map(|t| t.wrap.clone()))
        };
        if (open || undocked) && web {
            // show_all() on the hidden stack can surface the wrong child; re-select the active
            // tab's page AFTER showing (a new blank tab navigated from the bookmarks home
            // otherwise stayed hidden while the previous tab's page remained on screen).
            self.host.show_all();
            if let Some(w) = active_wrap {
                self.stack.set_visible_child(&w);
            }
        } else {
            self.host.hide();
        }
    }
    fn set_overlay(&self, overlay: bool) {
        self.st.borrow_mut().overlay = overlay;
        self.sync_content();
    }
    fn show(&self) {
        self.host.set_no_show_all(false);
        self.st.borrow_mut().open = true;
        self.sync_content();
        self.sync_chat();
        self.push_state();
    }
    fn hide(&self) {
        if let Some(ui) = self.undock.borrow_mut().take() {
            self.restore_host(&ui);
            ui.win.close();
        }
        self.host.hide();
        {
            let mut s = self.st.borrow_mut();
            s.open = false;
            s.overlay = false;
        }
        self.sync_chat();
        self.push_state();
    }
    /// Move the browser's WebKit host into a detached top-level window. Only real web
    /// pages travel (the files/git panels are HTML in the chat view and stay docked).
    fn undock(&self) {
        if self.undock.borrow().is_some() { return; }
        let target = { let s = self.st.borrow();
            let is_page = |t: &PvTab| { let u = t.url.borrow(); t.kind == "web" && !u.is_empty() && u.as_str() != "about:blank" };
            s.tabs.iter().find(|t| t.id == s.active && is_page(t)).map(|t| t.id)
                .or_else(|| s.tabs.iter().find(|t| is_page(t)).map(|t| t.id))
        };
        let Some(target) = target else { return; };
        let Some(app) = self.window.application() else { return; };
        let win = gtk::ApplicationWindow::builder()
            .application(&app).title("Hermes Browser").default_width(1000).default_height(760).build();
        let root = gtk::Box::new(gtk::Orientation::Vertical, 0);
        let bar = gtk::Box::new(gtk::Orientation::Horizontal, 4);
        bar.set_margin_start(6); bar.set_margin_end(6); bar.set_margin_top(6); bar.set_margin_bottom(4);
        let back = gtk::Button::with_label("←");
        let reload = gtk::Button::with_label("⟳");
        let entry = gtk::Entry::new();
        entry.set_hexpand(true);
        entry.set_placeholder_text(Some("https://…"));
        let dock_btn = gtk::Button::with_label(if load_config()["lang"].as_str() == Some("fa") { "داک" } else { "Dock" });
        bar.pack_start(&back, false, false, 0);
        bar.pack_start(&reload, false, false, 0);
        bar.pack_start(&entry, true, true, 0);
        bar.pack_start(&dock_btn, false, false, 0);
        let tabs = gtk::Box::new(gtk::Orientation::Horizontal, 2);
        tabs.set_margin_start(6); tabs.set_margin_end(6); tabs.set_margin_bottom(4);
        root.pack_start(&bar, false, false, 0);
        root.pack_start(&tabs, false, false, 0);
        // Reparent the one host that already carries every tab's WebKit view.
        self.overlay.remove(&self.host);
        self.host.set_margin_top(0); self.host.set_margin_bottom(0);
        self.host.set_margin_start(0); self.host.set_margin_end(0);
        self.host.set_halign(gtk::Align::Fill); self.host.set_valign(gtk::Align::Fill);
        self.host.set_size_request(-1, -1);
        root.pack_start(&self.host, true, true, 0);
        win.add(&root);
        { let pv = self.clone(); entry.connect_activate(move |e| {
            let url = normalize_url(&e.text());
            if !url.is_empty() {
                if let Some(id) = pv.active_id() { pv.load_tab(id, &url); }
            }
        }); }
        { let pv = self.clone(); back.connect_clicked(move |_| { let _ = pv.nav_tab(None, "back"); }); }
        { let pv = self.clone(); reload.connect_clicked(move |_| { let _ = pv.nav_tab(None, "reload"); }); }
        { let pv = self.clone(); dock_btn.connect_clicked(move |_| { pv.dock(); }); }
        { let pv = self.clone(); win.connect_delete_event(move |_, _| {
            // Closing the detached window closes the browser pane.
            if let Some(ui) = pv.undock.borrow_mut().take() {
                pv.restore_host(&ui);
                pv.st.borrow_mut().open = false;
                pv.sync_content();
                pv.sync_chat();
                pv.push_state();
            }
            gtk::glib::Propagation::Proceed
        }); }
        *self.undock.borrow_mut() = Some(UndockWin { win: win.clone(), root, back, entry, tabs });
        self.st.borrow_mut().undocked = true;
        self.st.borrow_mut().open = true;
        self.select(target);
        win.show_all();
        self.sync_content();
        self.sync_chat();
        self.push_state();
    }
    /// Put the WebKit host back into the chat window's overlay and undo the undock geometry.
    fn restore_host(&self, ui: &UndockWin) {
        ui.root.remove(&self.host);
        self.overlay.add_overlay(&self.host);
        self.host.set_valign(gtk::Align::Fill);
        self.host.set_margin_top(150);
        self.host.set_margin_bottom(10);
        self.st.borrow_mut().undocked = false;
        self.set_side(load_config()["lang"].as_str() == Some("fa"));
        let w = self.st.borrow().width;
        self.set_width(w);
    }
    /// Bring the detached browser back into the chat pane.
    fn dock(&self) {
        let Some(ui) = self.undock.borrow_mut().take() else { return; };
        self.restore_host(&ui);
        ui.win.close();
        self.sync_content();
        self.sync_chat();
        self.push_state();
    }
    /// Keep the detached window's title, address bar and tab strip in sync with PvState.
    fn refresh_undock(&self) {
        let Some(ui) = self.undock.borrow().clone() else { return; };
        let (title, url, can_back, active, tabs) = { let s = self.st.borrow();
            let a = s.tabs.iter().find(|t| t.id == s.active);
            let title = a.map(|t| t.title.borrow().clone()).unwrap_or_default();
            let url = a.map(|t| t.url.borrow().clone()).unwrap_or_default();
            let can_back = a.map(|t| t.kind == "web" && t.wv.can_go_back()).unwrap_or(false);
            let tabs: Vec<(u64, String, String)> = s.tabs.iter()
                .filter(|t| { let u = t.url.borrow(); t.kind == "web" && !u.is_empty() && u.as_str() != "about:blank" })
                .map(|t| (t.id, t.title.borrow().clone(), t.url.borrow().clone())).collect();
            (title, url, can_back, s.active, tabs)
        };
        ui.win.set_title(if title.is_empty() { "Hermes Browser" } else { &title });
        if !ui.entry.has_focus() {
            let u = if url == "about:blank" { "" } else { url.as_str() };
            if ui.entry.text().as_str() != u { ui.entry.set_text(u); }
        }
        ui.back.set_sensitive(can_back);
        for c in ui.tabs.children() { ui.tabs.remove(&c); }
        for (id, t, u) in tabs {
            let label = if t.is_empty() { tab_caption(&u) } else { t };
            let b = gtk::Button::with_label(&label);
            if id == active { b.set_widget_name("pv-tab-active"); }
            let pv = self.clone();
            b.connect_clicked(move |_| { pv.select(id); });
            ui.tabs.pack_start(&b, false, false, 0);
            b.show_all();
        }
    }
    fn toggle(&self) {
        if self.st.borrow().undocked {
            self.dock();
            self.show();
            return;
        }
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
        let undocked = { let mut s = self.st.borrow_mut(); s.width = w; s.undocked };
        if !undocked { self.host.set_size_request(w - 14, -1); }
        self.sync_chat();
    }
    /// Mirror the pane to the window's right edge in LTR, leaving it on the left in RTL
    /// (the sidebar sits on the inline-start edge, so the pane takes the opposite one).
    fn set_side(&self, rtl: bool) {
        if self.st.borrow().undocked { return; }
        self.host.set_halign(if rtl { gtk::Align::Start } else { gtk::Align::End });
        self.host.set_margin_start(if rtl { 10 } else { 0 });
        self.host.set_margin_end(if rtl { 0 } else { 10 });
    }
    /// Match every open page's backdrop to the app light/dark theme (also avoids a white
    /// flash before a dark page paints).
    fn set_tabs_background(&self, dark: bool) {
        let bg = preview_bg(dark);
        let s = self.st.borrow();
        for t in &s.tabs {
            t.wv.set_background_color(&bg);
        }
    }
    fn select(&self, id: u64) {
        let found = {
            let s = self.st.borrow();
            s.tabs.iter().find(|t| t.id == id).map(|t| t.wrap.clone())
        };
        let Some(wrap) = found else { return };
        self.stack.set_visible_child(&wrap);
        {
            let mut s = self.st.borrow_mut();
            s.active = id;
            s.overlay = false;
        }
        self.sync_content();
        self.push_state();
    }
    /// Select the existing tab of a built-in panel kind ("files" / "git"), or add one, and open the pane on it.
    fn open_kind_tab(&self, kind: &'static str) {
        if self.st.borrow().undocked { self.dock(); }
        let existing = { let s = self.st.borrow(); s.tabs.iter().find(|t| t.kind == kind).map(|t| t.id) };
        let id = existing.unwrap_or_else(|| self.add_tab_kind("", kind));
        self.select(id);
        self.show();
    }
    fn add_tab(&self, url: &str) -> u64 {
        self.add_tab_kind(url, "web")
    }
    fn add_tab_kind(&self, url: &str, kind: &'static str) -> u64 {
        let id = { let mut s = self.st.borrow_mut(); let id = s.next_id; s.next_id += 1; id };
        let wrap = gtk::Box::new(gtk::Orientation::Vertical, 0);
        wrap.set_widget_name("pv-page");
        self.stack.add(&wrap);

        let url_rc = Rc::new(RefCell::new(url.to_string()));
        let title_rc = Rc::new(RefCell::new(if url.is_empty() || url == "about:blank" {
            String::new()
        } else {
            tab_caption(url)
        }));
        let popups = self.popups.clone();
        let ctl_load = self.clone();
        let url_load = url_rc.clone();
        let title_load = title_rc.clone();
        let status_rc = Rc::new(RefCell::new(String::new()));
        let mut ctx = self.ctx.borrow_mut();
        let pv = WebViewBuilder::new_with_web_context(&mut ctx)
            .with_visible(true)
            .with_devtools(true)
            .with_new_window_req_handler(move |u, _| {
                let _ = popups.send(u);
                wry::NewWindowResponse::Deny
            })
            .with_on_page_load_handler(move |ev, u| {
                if !matches!(ev, wry::PageLoadEvent::Finished) || u.is_empty() || u == "about:blank" { return; }
                *url_load.borrow_mut() = u.clone();
                if title_load.borrow().is_empty() {
                    *title_load.borrow_mut() = tab_caption(&u);
                }
                let t_now = title_load.borrow().clone();
                history_record(&u, &t_now);
                ctl_load.push_state();
            })
            .build_gtk(&wrap)
            .expect("failed to create preview webview");
        let wv = pv.webview();
        let dark_bg = gtk::Settings::default().map(|s| s.is_gtk_application_prefer_dark_theme()).unwrap_or(false);
        wv.set_background_color(&preview_bg(dark_bg));
        // Page <title> gives nicer tab labels than the URL host once the page loads.
        let title_t = title_rc.clone();
        let url_t = url_rc.clone();
        let ctl_t = self.clone();
        wv.connect_title_notify(move |w| {
            let t = w.title().map(|s| s.to_string()).unwrap_or_default();
            if !t.is_empty() {
                *title_t.borrow_mut() = t.clone();
                let u = url_t.borrow().clone();
                if kind == "web" {
                    history_record(&u, &t);
                }
                ctl_t.push_state();
            }
        });
        // Cache a small preview after each finished load for the bookmarks home cards.
        wv.connect_load_changed(move |view, ev| {
            if !matches!(ev, webkit2gtk::LoadEvent::Finished) { return; }
            let view = view.clone();
            // Let the page paint its first frame before snapshotting.
            gtk::glib::timeout_add_local_once(Duration::from_millis(900), move || {
                if let Some(u) = view.uri() {
                    let u = u.to_string();
                    if !u.is_empty() && u != "about:blank" { save_thumbnail(&view, &u); }
                }
            });
        });
        // Load phase for the chrome's status text (main-frame events only).
        let status_l = status_rc.clone();
        let ctl_l = self.clone();
        wv.connect_load_changed(move |_, ev| {
            let next = match ev {
                webkit2gtk::LoadEvent::Started => "connecting",
                webkit2gtk::LoadEvent::Redirected => "redirecting",
                webkit2gtk::LoadEvent::Committed => "loading",
                webkit2gtk::LoadEvent::Finished => "",
                _ => return,
            };
            {
                let mut s = status_l.borrow_mut();
                // A failed load also ends with Finished: keep the error until the next navigation.
                if s.as_str() == next || (next.is_empty() && s.as_str() == "failed") { return; }
                *s = next.to_string();
            }
            ctl_l.push_state();
        });
        let status_f = status_rc.clone();
        let ctl_f = self.clone();
        wv.connect_load_failed(move |_, _, _, _| {
            *status_f.borrow_mut() = "failed".into();
            ctl_f.push_state();
            false
        });
        self.st.borrow_mut().tabs.push(PvTab { id, kind, view: pv, wv, wrap, url: url_rc, title: title_rc, status: status_rc });
        if !url.is_empty() && url != "about:blank" {
            self.load_tab(id, url);
        }
        id
    }
    fn load_tab(&self, id: u64, url: &str) {
        {
            let mut s = self.st.borrow_mut();
            if let Some(t) = s.tabs.iter_mut().find(|t| t.id == id) {
                // Typing an address on a panel tab turns it back into a web tab.
                if t.kind != "web" {
                    t.kind = "web";
                    *t.title.borrow_mut() = tab_caption(url);
                }
                *t.url.borrow_mut() = url.to_string();
                let _ = t.view.load_url(url);
            }
        }
        self.push_state();
        self.sync_content();
    }
    /// History navigation for a web tab (panel tabs are HTML and never touch WebKit).
    fn nav_tab(&self, tab: Option<u64>, action: &str) -> Result<(), String> {
        self.with_tab(tab, |t| {
            if t.kind != "web" {
                return Ok(());
            }
            let r = match action {
                "back" => t.view.go_back(),
                "forward" => t.view.go_forward(),
                _ => t.view.reload(),
            };
            r.map_err(|e| e.to_string())
        })
        .unwrap_or_else(|| Err("no preview tab".into()))
    }
    fn toggle_bookmark(&self) {
        let info = {
            let s = self.st.borrow();
            s.tabs.iter().find(|t| t.id == s.active && t.kind == "web")
                .map(|t| (t.url.borrow().clone(), t.title.borrow().clone()))
        };
        let Some((url, title)) = info else { return };
        if url.is_empty() || url == "about:blank" { return; }
        let mut bms = bookmarks_load();
        bookmarks_toggle(&mut bms, &url, &title);
        bookmarks_save(&bms);
        self.push_state();
    }
    fn remove_bookmark(&self, url: &str) {
        let mut bms = bookmarks_load();
        if bookmarks_remove(&mut bms, url) {
            bookmarks_save(&bms);
            self.push_state();
        }
    }
    fn close_tab(&self, id: u64) {
        let info = {
            let s = self.st.borrow();
            s.tabs.iter().position(|t| t.id == id).map(|i| (i, s.active == id))
        };
        let Some((idx, was_active)) = info else { return };
        let tab = self.st.borrow_mut().tabs.remove(idx);
        self.stack.remove(&tab.wrap);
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
            "can_back": t.kind == "web" && t.wv.can_go_back(),
        })).collect();
        json!({ "tabs": tabs, "active": s.active })
    }
    fn with_tab<R>(&self, tab: Option<u64>, f: impl FnOnce(&PvTab) -> R) -> Option<R> {
        let s = self.st.borrow();
        if s.tabs.is_empty() { return None; }
        let want = tab.unwrap_or(s.active);
        s.tabs.iter().find(|t| t.id == want).map(f)
    }
}

static DS_BUSY: AtomicBool = AtomicBool::new(false);

/// Persist a DeepSeek-web Q&A as ordinary user/assistant rows so the chat survives a reopen.
fn save_web_turn(sid: &str, user_text: &str, answer: &str) {
    if sid.is_empty() { return; }
    let Ok(conn) = rusqlite::Connection::open(home().join(".hermes/state.db")) else { return };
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

/// Ask DeepSeek's web chat (already logged in inside a preview tab) and deliver the answer via
/// `done`. Each Hermes chat gets its own DeepSeek conversation: its first ask starts a fresh chat
/// ("چت جدید"), later asks reuse the same one (path remembered in ds_chats.json). One injected
/// script types, sends and polls; the GTK timer only waits for the page/result — no Hermes cost.
fn ask_deepseek(pv: &PreviewCtl, question: &str, orig: &str, sid: &str, done: impl FnOnce(Value) + 'static) {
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
    // GTK-side timer (which owns the non-Send state) does the real work.
    // Return the object itself (wry serialises it); a JSON.stringify() string would arrive as a
    // JSON string and every field lookup below would be null.
    let probe_js = "({ ready: !!(document.querySelector('textarea') && location.href.indexOf('chat.deepseek.com') >= 0), path: location.pathname, done: window.__dsDone || null })";
    gtk::glib::timeout_add_local(Duration::from_millis(350), move || {
        if fin_t.borrow().is_none() {
            return gtk::glib::ControlFlow::Break;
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
                    let _ = pv_c.with_tab(Some(tab), |t| { let _ = t.view.evaluate_script(&ask_js); });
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
            return gtk::glib::ControlFlow::Break;
        }
        if started.elapsed() > Duration::from_secs(185) {
            DS_BUSY.store(false, Ordering::SeqCst);
            if let Some(f) = fin_t.borrow_mut().take() {
                f(json!({ "ok": false, "error": "زمان پاسخ دیپ‌سیک تمام شد" }));
            }
            return gtk::glib::ControlFlow::Break;
        }
        if !injected.get() && started.elapsed() > Duration::from_secs(25) {
            DS_BUSY.store(false, Ordering::SeqCst);
            if let Some(f) = fin_t.borrow_mut().take() {
                f(json!({ "ok": false, "error": "صفحهٔ دیپ‌سیک در پیش‌نمایش آماده نشد" }));
            }
            return gtk::glib::ControlFlow::Break;
        }
        let tx = tx_out.clone();
        let _ = pv_c.with_tab(Some(tab), |t| {
            let _ = t.view.evaluate_script_with_callback(probe_js, move |out| { let _ = tx.send(out); });
        });
        gtk::glib::ControlFlow::Continue
    });
}

// System tray (StatusNotifierItem) so Hermes stays reachable while its window is hidden.
enum TrayCmd { Toggle, Show, Quit }
struct HermesTray { tx: mpsc::Sender<TrayCmd> }
impl ksni::Tray for HermesTray {
    fn id(&self) -> String { "hermes-lite".into() }
    fn title(&self) -> String { "Hermes".into() }
    fn icon_name(&self) -> String { "hermes-lite".into() }
    fn activate(&mut self, _x: i32, _y: i32) { let _ = self.tx.send(TrayCmd::Toggle); }
    fn menu(&self) -> Vec<ksni::MenuItem<Self>> {
        use ksni::menu::*;
        vec![
            StandardItem {
                label: "نمایش".into(),
                activate: Box::new(|t: &mut Self| { let _ = t.tx.send(TrayCmd::Show); }),
                ..Default::default()
            }.into(),
            StandardItem {
                label: "خروج".into(),
                activate: Box::new(|t: &mut Self| { let _ = t.tx.send(TrayCmd::Quit); }),
                ..Default::default()
            }.into(),
        ]
    }
}

// Single instance by takeover: a fresh launch kills any older hermes-lite process (its ACP
// child exits on stdin EOF) instead of handing activation to the old window.
fn kill_older_instances() {
    let me = std::process::id() as i32;
    let mut old: Vec<i32> = Vec::new();
    if let Ok(rd) = std::fs::read_dir("/proc") {
        for e in rd.flatten() {
            let Ok(pid) = e.file_name().to_string_lossy().parse::<i32>() else { continue };
            if pid == me { continue; }
            let comm = std::fs::read_to_string(e.path().join("comm")).unwrap_or_default();
            if comm.trim() == "hermes-lite" {
                old.push(pid);
            }
        }
    }
    for &pid in &old {
        unsafe { libc::kill(pid, libc::SIGTERM); }
    }
    // Wait for them to release the window/preview socket before we start.
    for _ in 0..40 {
        if old.iter().all(|&p| !Path::new(&format!("/proc/{p}")).exists()) {
            break;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    for &pid in &old {
        if Path::new(&format!("/proc/{pid}")).exists() {
            unsafe { libc::kill(pid, libc::SIGKILL); }
        }
    }
}

fn main() {
    kill_older_instances();
    // GTK3's Wayland backend has no xdg-decoration, so KWin always draws its own
    // titlebar; under XWayland set_decorated(false) is honoured and ARGB visuals work.
    std::env::set_var("GDK_BACKEND", "x11");
    // WebKitGTK's DMA-BUF path renders blank on several Wayland/NVIDIA stacks.
    // Use the SHM renderer, not WEBKIT_DISABLE_DMABUF_RENDERER: disabling it
    // leaves AcceleratedBackingStore null, and WebKitGTK 2.52 segfaults when
    // any page enters accelerated compositing (e.g. opencode.ai/console).
    if std::env::var_os("WEBKIT_DMABUF_RENDERER_FORCE_SHM").is_none()
        && std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_none()
    {
        std::env::set_var("WEBKIT_DMABUF_RENDERER_FORCE_SHM", "1");
    }
    // WebKitGTK's GStreamer GL video sink gives blank canvas frames and stalls
    // off-screen videos here (hCaptcha renders its challenge from a hidden WebM
    // via canvas.drawImage); the software sink keeps page rendering on GPU.
    if std::env::var_os("WEBKIT_GST_DISABLE_GL_SINK").is_none() {
        std::env::set_var("WEBKIT_GST_DISABLE_GL_SINK", "1");
    }
    // libatk-bridge's spi_register_object_to_path null-derefs when the AT-SPI bus is
    // reachable but does not reply (stale at-spi-bus), crashing the app at startup.
    if std::env::var_os("NO_AT_BRIDGE").is_none() {
        std::env::set_var("NO_AT_BRIDGE", "1");
    }

    let preview_mcp = preview_mcp_spec();
    let (bridge_tx, bridge_rx) = mpsc::channel::<(Value, mpsc::Sender<String>)>();
    let bridge_rx = Rc::new(RefCell::new(bridge_rx));
    let bridge_started = Rc::new(RefCell::new(false));

    let spawned = Command::new("hermes")
        .args(["acp", "--accept-hooks"])
        .env("HERMES_LITE_DIALOGS", "1")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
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
        .replace("/*__APP__*/", APP_JS);

    let js_tx_ui = js_tx.clone();
    use ksni::blocking::TrayMethods;
    let (tray_tx, tray_rx) = mpsc::channel::<TrayCmd>();
    if let Err(e) = (HermesTray { tx: tray_tx }).spawn() {
        eprintln!("tray unavailable: {e}");
    }
    let tray_rx = Rc::new(RefCell::new(tray_rx));
    let main_win: Rc<RefCell<Option<gtk::ApplicationWindow>>> = Rc::new(RefCell::new(None));
    let app = gtk::Application::builder()
        .application_id("ac.najm.hermes-lite")
        .flags(gtk::gio::ApplicationFlags::NON_UNIQUE)
        .build();
    app.connect_activate(move |app| {
        // A second launch (or an autostart) just brings the existing window back — even when
        // it is hidden in the tray.
        if let Some(w) = main_win.borrow().as_ref() {
            w.show_all();
            w.deiconify();
            w.present();
            return;
        }
        // Only the primary instance owns the preview bridge socket (a second launch must not
        // unlink the running window's socket).
        if !*bridge_started.borrow() {
            *bridge_started.borrow_mut() = true;
            start_preview_bridge(bridge_tx.clone());
        }
        let window = gtk::ApplicationWindow::builder()
            .application(app)
            .title("Hermes")
            .default_width(1180)
            .default_height(780)
            .build();
        *main_win.borrow_mut() = Some(window.clone());
        window.set_decorated(false);
        // Transparent ARGB surface so the HTML shell can draw its own rounded corners.
        window.set_app_paintable(true);
        if let Some(visual) = WidgetExt::screen(&window).and_then(|s| s.rgba_visual()) {
            window.set_visual(Some(&visual));
        }
        if let Some(icon) = icon_path() {
            let _ = window.set_icon_from_file(icon);
        }
        if let Some(g) = std::fs::read_to_string(geometry_path()).ok().and_then(|s| serde_json::from_str::<Value>(&s).ok()) {
            if let (Some(x), Some(y), Some(w), Some(h)) = (g["x"].as_i64(), g["y"].as_i64(), g["w"].as_i64(), g["h"].as_i64()) {
                let (x, y, w, h) = (x as i32, y as i32, w as i32, h as i32);
                if w >= 400 && h >= 300 && geometry_visible(x, y, w) {
                    window.set_default_size(w, h);
                    window.move_(x, y);
                }
            }
        }

        let overlay = gtk::Overlay::new();
        window.add(&overlay);
        let root = gtk::Box::new(gtk::Orientation::Horizontal, 0);
        overlay.add(&root);

        let pv_css = gtk::CssProvider::new();
        apply_preview_css(&pv_css, resolved_theme(&load_config()));
        apply_native_dark(resolved_theme(&load_config()) == "dark");
        if let Some(screen) = gdk::Screen::default() {
            gtk::StyleContext::add_provider_for_screen(&screen, &pv_css, gtk::STYLE_PROVIDER_PRIORITY_APPLICATION);
        }

        // ---- preview pane: tabbed in-app browser laid over the left strip of the chat.
        // The browser chrome (address bar, tabs, close/resize) is HTML in the chat UI so
        // mouse input goes through the same path as the rest of the app; here we only
        // stack the WebKit pages below it (top offset 150 = titlebar 36 + chrome 104 + 10). ----
        let eval_waits: Arc<Mutex<Vec<EvalWait>>> = Arc::new(Mutex::new(Vec::new()));
        let webview: Rc<RefCell<Option<wry::WebView>>> = Rc::new(RefCell::new(None));

        let init_w = load_config()["previewWidth"].as_i64().map(|v| v as i32).unwrap_or(360).clamp(280, 760);
        let pv_side = gtk::Box::new(gtk::Orientation::Vertical, 0);
        pv_side.set_widget_name("pv-side");
        let pv_host = gtk::EventBox::new();
        pv_host.set_visible_window(true);
        pv_host.set_size_request(init_w - 14, -1);
        pv_host.set_no_show_all(true);
        pv_host.add(&pv_side);
        let pv_stack = gtk::Stack::new();
        pv_stack.set_widget_name("pv-stack");
        pv_stack.set_hexpand(true);
        pv_stack.set_vexpand(true);
        pv_stack.set_margin_start(4);
        pv_stack.set_margin_end(4);
        pv_stack.set_margin_top(2);
        pv_stack.set_margin_bottom(4);
        let pv_card = gtk::Box::new(gtk::Orientation::Vertical, 0);
        pv_card.set_widget_name("pv-card");
        pv_card.pack_start(&pv_stack, true, true, 0);
        pv_side.pack_start(&pv_card, true, true, 0);
        overlay.add_overlay(&pv_host);
        pv_host.set_valign(gtk::Align::Fill);
        pv_host.set_margin_top(150);
        pv_host.set_margin_bottom(10);

        let (popup_tx, popup_rx) = mpsc::channel::<String>();
        let pv_state = Rc::new(RefCell::new(PvState { tabs: Vec::new(), active: 0, next_id: 1, width: init_w, open: false, undocked: false, overlay: false }));
        let pvctl = PreviewCtl {
            st: pv_state,
            host: pv_host,
            stack: pv_stack,
            overlay: overlay.clone(),
            window: window.clone(),
            undock: Rc::new(RefCell::new(None)),
            chat: webview.clone(),
            popups: popup_tx,
            ctx: {
                let data = home().join(".local/share/hermes-lite/webdata");
                let _ = std::fs::create_dir_all(&data);
                Rc::new(RefCell::new(wry::WebContext::new(Some(data))))
            },
        };
        pvctl.set_side(load_config()["lang"].as_str() == Some("fa"));
        pvctl.restore_session();
        let ipc_view = webview.clone();
        let pv_ipc = pvctl.clone();
        let child_in = child_in.clone();
        let boot_error = boot_error.clone();
        let win = window.clone();
        let js_tx_ui = js_tx_ui.clone();
        let pv_css_ipc = pv_css.clone();
        let preview_mcp = preview_mcp.clone();
        // Active voice recording: (arecord child, wav file).
        let voice_rec: Rc<RefCell<Option<(std::process::Child, PathBuf)>>> = Rc::new(RefCell::new(None));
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
            .with_ipc_handler(move |req: wry::http::Request<String>| {
                let Ok(msg) = serde_json::from_str::<Value>(req.body()) else { return };
                let eval = |js: &str| {
                    if let Some(view) = &*ipc_view.borrow() {
                        let _ = view.evaluate_script(js);
                    }
                };
                match msg["cmd"].as_str().unwrap_or("") {
                    "preview_toggle" => pv_ipc.toggle(),
                    "pv_navigate" => {
                        let url = normalize_url(msg["url"].as_str().unwrap_or(""));
                        if !url.is_empty() {
                            if let Some(id) = pv_ipc.active_id() {
                                pv_ipc.load_tab(id, &url);
                                pv_ipc.show();
                            } else {
                                pv_ipc.open_url(&url, true);
                            }
                        }
                    }
                    "pv_files_tab" => pv_ipc.open_kind_tab("files"),
                    "pv_git_tab" => pv_ipc.open_kind_tab("git"),
                    "pv_new_tab" => {
                        let id = pv_ipc.add_tab("about:blank");
                        pv_ipc.select(id);
                        pv_ipc.show();
                    }
                    "pv_back" => { let _ = pv_ipc.nav_tab(None, "back"); }
                    "pv_reload" => { let _ = pv_ipc.nav_tab(None, "reload"); }
                    "pv_overlay" => pv_ipc.set_overlay(msg["over"].as_bool().unwrap_or(false)),
                    "pv_bookmark_toggle" => pv_ipc.toggle_bookmark(),
                    "pv_bookmark_remove" => {
                        if let Some(u) = msg["url"].as_str() {
                            pv_ipc.remove_bookmark(u);
                        }
                    }
                    "pv_thumb" => {
                        let url = msg["url"].as_str().unwrap_or("");
                        let data = thumbnail_data_url(url);
                        eval(&format!(
                            "window.__pvThumb && window.__pvThumb({}, {})",
                            serde_json::to_string(url).unwrap(),
                            serde_json::to_string(&data).unwrap()
                        ));
                    }
                    "pv_history" => {
                        let id = msg["id"].as_u64().unwrap_or(0);
                        let query = msg["query"].as_str().unwrap_or("");
                        let limit = msg["limit"].as_u64().unwrap_or(8).clamp(1, 30) as usize;
                        let items = history_matches(&history_load(), query, limit);
                        eval(&format!(
                            "window.__pvHistory && window.__pvHistory({id}, {})",
                            serde_json::to_string(&items).unwrap_or_else(|_| "[]".into())
                        ));
                    }
                    "pv_select_tab" => {
                        if let Some(id) = msg["tab"].as_u64() {
                            pv_ipc.select(id);
                            pv_ipc.show();
                        }
                    }
                    "pv_close_tab" => {
                        if let Some(id) = msg["tab"].as_u64() {
                            pv_ipc.close_tab(id);
                        }
                    }
                    "pv_close_pane" => pv_ipc.hide(),
                    "pv_undock" => pv_ipc.undock(),
                    "pv_width" => {
                        if let Some(w) = msg["width"].as_i64() {
                            pv_ipc.set_width(w as i32);
                        }
                    }
                    "pv_width_done" => pv_ipc.save_width(),
                    "ds_ask" => {
                        let id = msg["id"].as_u64().unwrap_or(0);
                        let sid = msg["sid"].as_str().unwrap_or("").to_string();
                        let orig = msg["orig"].as_str().unwrap_or("").to_string();
                        let question = msg["text"].as_str().unwrap_or("").to_string();
                        let tx = js_tx_ui.clone();
                        ask_deepseek(&pv_ipc, &question, &orig, &sid, move |payload| {
                            let _ = tx.send(format!(
                                "window.__dsAnswer && window.__dsAnswer({}, {})",
                                id,
                                serde_json::to_string(&payload).unwrap_or_else(|_| "null".into())
                            ));
                        });
                    }
                    "acp" => {
                        if let Some(child_in) = &child_in {
                            let line = msg["line"].as_str().unwrap_or("");
                            let mut stdin = child_in.lock().unwrap();
                            let _ = writeln!(stdin, "{}", line);
                            let _ = stdin.flush();
                        }
                    }
                    "config" => {
                        save_config(&msg["config"]);
                        WAKE_ENABLED.store(msg["config"]["wakeWord"].as_bool().unwrap_or(true), Ordering::Relaxed);
                        SAVE_SESSION_ENABLED.store(msg["config"]["savedSession"].as_bool().unwrap_or(true), Ordering::Relaxed);
                        let theme_dark = resolved_theme(&msg["config"]) == "dark";
                        apply_preview_css(&pv_css_ipc, resolved_theme(&msg["config"]));
                        apply_native_dark(theme_dark);
                        pv_ipc.set_tabs_background(theme_dark);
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
                        let tx = js_tx_ui.clone();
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
                        let tx = js_tx_ui.clone();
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
                        let tx = js_tx_ui.clone();
                        std::thread::spawn(move || {
                            let (ok, error) = match project_path(&id) {
                                Some(path) if branch_arg_ok(&branch) => {
                                    match Command::new("git")
                                        .arg("-C")
                                        .arg(&path)
                                        .args(["checkout", &branch])
                                        .env("GIT_TERMINAL_PROMPT", "0")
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
                    "gateway_status" => {
                        let up = gateway_up();
                        eval(&format!("window.__gatewayStatus && window.__gatewayStatus({up})"));
                    }
                    "bg_procs" => {
                        let list = bg_processes();
                        eval(&format!(
                            "window.__bgProcs && window.__bgProcs({})",
                            serde_json::to_string(&list).unwrap_or_else(|_| "[]".into())
                        ));
                    }
                    "gateway_restart" => {
                        // Same command the Hermes desktop's restart button runs; it hands the
                        // restart to systemd and exits, so wait on its own thread to reap it.
                        std::thread::spawn(|| {
                            let _ = Command::new("hermes")
                                .args(["gateway", "restart", "--interrupt"])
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
                        let tx = js_tx_ui.clone();
                        if !sid.is_empty() {
                            std::thread::spawn(move || {
                                // Hermes' own delete path cleans messages, FTS, lineage and media.
                                let out = Command::new("hermes")
                                    .args(["sessions", "delete", &sid, "--yes"])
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
                        gtk::Clipboard::get(&gdk::SELECTION_CLIPBOARD).set_text(text);
                    }
                    "tts_check" | "tts_download" => {
                        let op = if msg["cmd"].as_str() == Some("tts_download") { "download" } else { "check" };
                        let id = msg["id"].as_u64().unwrap_or(0);
                        let payload = json!({ "op": op, "id": id });
                        if !mana_tts_send(&speak_ctl, &js_tx_ui, &payload) {
                            let reply = json!({ "id": id, "state": "error", "error": "tts_unavailable" });
                            eval(&format!("window.__speak && window.__speak({})", reply));
                        }
                    }
                    "speak" => {
                        let id = msg["id"].as_u64().unwrap_or(0);
                        let text = msg["text"].as_str().unwrap_or("");
                        if !text.is_empty() {
                            let payload = json!({ "op": "speak", "id": id, "text": text });
                            if !mana_tts_send(&speak_ctl, &js_tx_ui, &payload) {
                                let reply = json!({ "id": id, "state": "error", "error": "tts_unavailable" });
                                eval(&format!("window.__speak && window.__speak({})", reply));
                            }
                        }
                    }
                    "speak_stop" => {
                        let _ = mana_tts_send(&speak_ctl, &js_tx_ui, &json!({ "op": "stop" }));
                    }
                    "paste_image" => {
                        let id = msg["id"].as_u64().unwrap_or(0);
                        let mut payload = "null".to_string();
                        if let Some(pixbuf) = gtk::Clipboard::get(&gdk::SELECTION_CLIPBOARD).wait_for_image() {
                            let dir = home().join(".cache/hermes-lite");
                            let _ = std::fs::create_dir_all(&dir);
                            let stamp = std::time::SystemTime::now()
                                .duration_since(std::time::UNIX_EPOCH)
                                .map(|d| d.as_millis())
                                .unwrap_or(0);
                            let path = dir.join(format!("pasted-{}.png", stamp));
                            if pixbuf.savev(&path, "png", &[] as &[(&str, &str)]).is_ok() {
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
                    "fx_audio_start" => fx_audio_start(js_tx_ui.clone()),
                    "fx_audio_stop" => fx_audio_stop(),
                    "notify" => {
                        let title = msg["title"].as_str().unwrap_or("Hermes");
                        let body = msg["body"].as_str().unwrap_or("");
                        let _ = Command::new("notify-send")
                            .args(["--app-name=Hermes", title, body])
                            .spawn();
                    }
                    "open_url" => {
                        if let Some(url) = msg["url"].as_str() {
                            if url.starts_with("http://") || url.starts_with("https://") {
                                let _ = Command::new("xdg-open").arg(url).spawn();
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
                            "previewMcp": preview_mcp.clone(),
                            "error": boot_error.clone(),
                        });
                        eval(&format!("window.__boot && window.__boot({})", data));
                        // A session restored before the chat page existed is pushed now.
                        pv_ipc.push_state();
                        pv_ipc.sync_chat();
                        start_model_primer(js_tx_ui.clone());
                    }
                    "win" => match msg["action"].as_str().unwrap_or("") {
                        "show" => {
                            win.deiconify();
                            win.show_all();
                            win.present();
                        }
                        "min" => win.iconify(),
                        "max" => {
                            if win.is_maximized() {
                                win.unmaximize();
                            } else {
                                win.maximize();
                            }
                        }
                        "close" => win.close(),
                        _ => {}
                    },
                    "drag" => {
                        if let Some((x, y)) = pointer_xy() {
                            win.begin_move_drag(1, x, y, gtk::current_event_time());
                        }
                    }
                    "resize" => {
                        let edge = match msg["edge"].as_str().unwrap_or("") {
                            "n" => gdk::WindowEdge::North,
                            "s" => gdk::WindowEdge::South,
                            "e" => gdk::WindowEdge::East,
                            "w" => gdk::WindowEdge::West,
                            "ne" => gdk::WindowEdge::NorthEast,
                            "nw" => gdk::WindowEdge::NorthWest,
                            "se" => gdk::WindowEdge::SouthEast,
                            "sw" => gdk::WindowEdge::SouthWest,
                            _ => return,
                        };
                        if let Some((x, y)) = pointer_xy() {
                            win.begin_resize_drag(edge, 1, x, y, gtk::current_event_time());
                        }
                    }
                    "pick_images" => {
                        let dlg = gtk::FileChooserDialog::with_buttons(
                            Some("Attach images"),
                            Some(&win),
                            gtk::FileChooserAction::Open,
                            &[("Cancel", gtk::ResponseType::Cancel), ("Attach", gtk::ResponseType::Accept)],
                        );
                        dlg.set_select_multiple(true);
                        dlg.set_modal(true);
                        let filter = gtk::FileFilter::new();
                        filter.set_name(Some("Images"));
                        filter.add_mime_type("image/*");
                        for pat in ["*.png", "*.jpg", "*.jpeg", "*.gif", "*.webp", "*.bmp", "*.svg"] {
                            filter.add_pattern(pat);
                        }
                        dlg.add_filter(filter);
                        let view2 = ipc_view.clone();
                        dlg.connect_response(move |d, resp| {
                            if resp == gtk::ResponseType::Accept {
                                let paths: Vec<String> =
                                    d.filenames().iter().map(|p| p.to_string_lossy().into_owned()).collect();
                                if let Some(view) = &*view2.borrow() {
                                    let _ = view.evaluate_script(&format!(
                                        "window.__picked && window.__picked({})",
                                        serde_json::to_string(&paths).unwrap()
                                    ));
                                }
                            }
                            d.close();
                        });
                        dlg.show_all();
                    }
                    "pick_folder" => {
                        let dlg = gtk::FileChooserDialog::with_buttons(
                            Some("Choose folder"),
                            Some(&win),
                            gtk::FileChooserAction::SelectFolder,
                            &[("Cancel", gtk::ResponseType::Cancel), ("Select", gtk::ResponseType::Accept)],
                        );
                        dlg.set_modal(true);
                        dlg.set_current_folder(home());
                        let view2 = ipc_view.clone();
                        dlg.connect_response(move |d, resp| {
                            if resp == gtk::ResponseType::Accept {
                                if let Some(p) = d.filename() {
                                    let p = p.to_string_lossy().into_owned();
                                    if let Some(view) = &*view2.borrow() {
                                        let _ = view.evaluate_script(&format!(
                                            "window.__pickedFolder && window.__pickedFolder({})",
                                            serde_json::to_string(&p).unwrap()
                                        ));
                                    }
                                }
                            }
                            d.close();
                        });
                        dlg.show_all();
                    }
                    "pick_folders" => {
                        let dlg = gtk::FileChooserDialog::with_buttons(
                            Some("Choose folders"),
                            Some(&win),
                            gtk::FileChooserAction::SelectFolder,
                            &[("Cancel", gtk::ResponseType::Cancel), ("Add", gtk::ResponseType::Accept)],
                        );
                        dlg.set_modal(true);
                        dlg.set_select_multiple(true);
                        dlg.set_current_folder(home());
                        let view2 = ipc_view.clone();
                        dlg.connect_response(move |d, resp| {
                            let paths: Vec<String> = if resp == gtk::ResponseType::Accept {
                                d.filenames().iter().map(|p| p.to_string_lossy().into_owned()).collect()
                            } else {
                                Vec::new()
                            };
                            if let Some(view) = &*view2.borrow() {
                                let _ = view.evaluate_script(&format!(
                                    "window.__pickedFolders && window.__pickedFolders({})",
                                    serde_json::to_string(&paths).unwrap()
                                ));
                            }
                            d.close();
                        });
                        dlg.show_all();
                    }
                    "files_list" => {
                        let id = msg["id"].as_u64().unwrap_or(0);
                        let path = msg["path"].as_str().unwrap_or("").to_string();
                        let hidden = msg["hidden"].as_bool().unwrap_or(false);
                        let tx = js_tx_ui.clone();
                        std::thread::spawn(move || {
                            let payload = files_listing(&path, hidden);
                            let _ = tx.send(format!(
                                "window.__filesList && window.__filesList({}, {})", id, payload
                            ));
                        });
                    }
                    "git_changes" => {
                        let id = msg["id"].as_str().unwrap_or("").to_string();
                        let tx = js_tx_ui.clone();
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
                        let tx = js_tx_ui.clone();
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
                            match Command::new("arecord")
                                .args(["-q", "-f", "S16_LE", "-r", "16000", "-c", "1", "-t", "wav"])
                                .arg(&wav)
                                .stdin(Stdio::null())
                                .stdout(Stdio::null())
                                .stderr(Stdio::null())
                                .spawn()
                            {
                                Ok(child) => {
                                    *voice_rec.borrow_mut() = Some((child, wav));
                                    VOICE_RECORDING.store(true, Ordering::Relaxed);
                                    eval("window.__voice && window.__voice({state:\"recording\"})");
                                }
                                Err(e) => eval(&format!(
                                    "window.__voice && window.__voice({})",
                                    json!({ "state": "error", "error": e.to_string() })
                                )),
                            }
                        }
                    }
                    "voice_stop" => {
                        if let Some((mut child, wav)) = voice_rec.borrow_mut().take() {
                            VOICE_RECORDING.store(false, Ordering::Relaxed);
                            // SIGINT lets arecord finalize the WAV header before tinyasr reads it.
                            let _ = Command::new("kill")
                                .args(["-INT", &child.id().to_string()])
                                .status();
                            eval("window.__voice && window.__voice({state:\"transcribing\"})");
                            let tx = js_tx_ui.clone();
                            std::thread::spawn(move || {
                                let _ = child.wait();
                                let payload = transcribe_voice(&wav);
                                let _ = std::fs::remove_file(&wav);
                                let _ = tx.send(format!("window.__voice && window.__voice({})", payload));
                            });
                        }
                    }
                    "voice_cancel" => {
                        if let Some((mut child, wav)) = voice_rec.borrow_mut().take() {
                            VOICE_RECORDING.store(false, Ordering::Relaxed);
                            let _ = child.kill();
                            let _ = child.wait();
                            let _ = std::fs::remove_file(&wav);
                        }
                        eval("window.__voice && window.__voice({state:\"idle\"})");
                    }
                    _ => {}
                }
            })
            .build_gtk(&root)
            .expect("failed to create webview");
        let _ = view.zoom(load_config()["zoom"].as_f64().unwrap_or(1.0).clamp(0.5, 2.0));
        *webview.borrow_mut() = Some(view);
        platform::register_global_shortcuts(js_tx_shortcut.clone());
        let wake_cfg = load_config();
        let wake_on = wake_cfg["wakeWord"].as_bool().unwrap_or(true);
        WAKE_ENABLED.store(wake_on, Ordering::Relaxed);
        if wake_on && wake_cfg["wakeNoticed"].as_bool() != Some(true) {
            let _ = Command::new("notify-send")
                .args([
                    "-a", "Hermes",
                    "شنیدن «هی هرمس» فعال است — کاملاً آفلاین",
                    "میکروفون همیشه گوش می‌دهد؛ صدا فقط روی همین لپ‌تاپ پردازش می‌شود و جایی فرستاده یا ذخیره نمی‌شود. هنگام صحبت کسی نزدیک دستگاه، پردازش کوتاهی روی CPU انجام می‌شود (هزینهٔ باتری). هر کسی نزدیک دستگاه با گفتن «هی هرمس» می‌تواند پنجره را باز کند و ضبط را شروع کند؛ خاموش‌کردن: تنظیمات ← عمومی.",
                ])
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status();
            let mut cfg = wake_cfg;
            if let Some(obj) = cfg.as_object_mut() {
                obj.insert("wakeNoticed".into(), json!(true));
            }
            save_config(&cfg);
        }
        start_wake_listener(js_tx_shortcut);
        watch_os_theme(js_tx.clone());

        // Preview bridge: the unix-socket shim (scripts/preview_mcp.py) drives any tab.
        let pv_br = pvctl.clone();
        let popup_rx = Rc::new(RefCell::new(popup_rx));
        let bridge_rx = bridge_rx.clone();
        let eval_waits_br = eval_waits.clone();
        gtk::glib::timeout_add_local(Duration::from_millis(16), move || {
            // Popup windows (window.open / target=_blank) open as new preview tabs.
            let popup_urls: Vec<String> = popup_rx.borrow_mut().try_iter().collect();
            for u in popup_urls {
                let id = pv_br.add_tab(&u);
                pv_br.select(id);
                pv_br.show();
            }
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
                            // Visual cue like Hermes desktop: frame the page while the agent reads it.
                            let _ = t.view.evaluate_script(
                                "(() => { const d = document.createElement('div'); d.style.cssText = 'position:fixed;inset:0;border:2px solid rgba(59,130,246,.55);pointer-events:none;z-index:2147483647;border-radius:2px;'; const l = document.createElement('div'); l.textContent = 'read'; l.style.cssText = 'position:absolute;left:6px;top:6px;background:#3b82f6;color:#fff;font:600 10px/16px sans-serif;padding:0 5px;border-radius:4px;'; d.appendChild(l); document.documentElement.appendChild(d); setTimeout(() => { d.style.transition = 'opacity .3s'; d.style.opacity = '0'; }, 450); setTimeout(() => d.remove(), 800); })()"
                            );
                            let r = reply.clone();
                            let _ = t.view.evaluate_script_with_callback(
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
                                let r = match action.as_str() {
                                    "back" => t.view.go_back(),
                                    "forward" => t.view.go_forward(),
                                    _ => t.view.reload(),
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
                            let mut o = serde_json::Map::new();
                            o.insert("action".into(), Value::String(action.clone()));
                            for key in ["ref", "selector", "text", "submit", "key", "amount", "to", "max"] {
                                if !params[key].is_null() {
                                    o.insert(key.to_string(), params[key].clone());
                                }
                            }
                            let js = format!("({})({});", PREVIEW_JS, Value::Object(o));
                            let r = reply.clone();
                            let _ = t.view.evaluate_script_with_callback(&js, move |out| {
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
                            let id = format!("e{}", EVAL_SEQ.fetch_add(1, Ordering::Relaxed));
                            // Expression first (`document.title`, `await fetch(...)`); anything else
                            // runs as an async function body, so `await` and `return` both work.
                            let js = format!(
                                "window.__hlEvals = window.__hlEvals || {{}}; (async () => {{ let o; try {{ let fn = null; try {{ fn = new Function('return (' + {code} + ')'); }} catch (e) {{}} const r = fn ? await fn() : await new (Object.getPrototypeOf(async function(){{}}).constructor)({code})(); let s; try {{ s = JSON.stringify(r); }} catch (e) {{ s = JSON.stringify(String(r)); }} if (s === undefined) s = 'null'; o = {{ ok: true, json: s }}; }} catch (e) {{ o = {{ ok: false, error: String((e && e.stack) || e) }}; }} window.__hlEvals[{id}] = o; }})();",
                                code = serde_json::to_string(&code).unwrap(),
                                id = serde_json::to_string(&id).unwrap(),
                            );
                            let _ = t.view.evaluate_script(&js);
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
                        let full = params["full"].as_bool().unwrap_or(false);
                        let res = pv_br.with_tab(tab, |t| {
                            let wv = t.wv.clone();
                            let region = if full { webkit2gtk::SnapshotRegion::FullDocument } else { webkit2gtk::SnapshotRegion::Visible };
                            let r = reply.clone();
                            wv.snapshot(region, webkit2gtk::SnapshotOptions::empty(), None::<&gtk::gio::Cancellable>, move |res| {
                                let out = match res {
                                    Ok(surface) => {
                                        let mut png: Vec<u8> = Vec::new();
                                        match surface.write_to_png(&mut png) {
                                            Ok(()) => {
                                                let (w, h) = png_size(&png);
                                                json!({ "ok": true, "result": {
                                                    "success": true, "width": w, "height": h,
                                                    "png": base64::engine::general_purpose::STANDARD.encode(&png),
                                                }}).to_string()
                                            }
                                            Err(e) => json!({ "ok": false, "error": format!("png encode failed: {e}") }).to_string(),
                                        }
                                    }
                                    Err(e) => json!({ "ok": false, "error": format!("snapshot failed: {e}") }).to_string(),
                                };
                                let _ = r.send(out);
                            });
                        });
                        if res.is_none() {
                            let _ = reply.send(err("no such preview tab (see desktop_preview action=tabs)"));
                        }
                    }
                    _ => {
                        let _ = reply.send(err("unknown preview bridge method"));
                    }
                }
            }
            gtk::glib::ControlFlow::Continue
        });
        // Channel -> main loop -> JS.
        let pump_view = webview.clone();
        let pump_rx = js_rx.clone();
        gtk::glib::timeout_add_local(std::time::Duration::from_millis(16), move || {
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
            gtk::glib::ControlFlow::Continue
        });

        let eval_waits_p = eval_waits.clone();
        let pv_poll = pvctl.clone();
        gtk::glib::timeout_add_local(Duration::from_millis(60), move || {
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
                    let _ = t.view.evaluate_script_with_callback(&js, move |out| {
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
            gtk::glib::ControlFlow::Continue
        });

        // Keep the custom titlebar's maximize button in sync with the window.
        let state_view = webview.clone();
        window.connect_window_state_event(move |w, _| {
            if let Some(view) = &*state_view.borrow() {
                let _ = view.evaluate_script(&format!(
                    "window.__winState && window.__winState({})",
                    w.is_maximized()
                ));
            }
            gtk::glib::Propagation::Proceed
        });

        let quitting = Rc::new(std::cell::Cell::new(false));
        let quitting_del = quitting.clone();
        window.connect_delete_event(move |w, _| {
            save_geometry(w);
            if quitting_del.get() {
                return gtk::glib::Propagation::Proceed;
            }
            // Closing keeps Hermes alive in the tray; real quit is the tray's «خروج».
            w.hide();
            gtk::glib::Propagation::Stop
        });

        let tray_win = window.clone();
        let quitting_tray = quitting.clone();
        let tray_rx = tray_rx.clone();
        gtk::glib::timeout_add_local(Duration::from_millis(120), move || {
            while let Ok(cmd) = tray_rx.borrow_mut().try_recv() {
                match cmd {
                    TrayCmd::Toggle if tray_win.is_visible() => {
                        save_geometry(&tray_win);
                        tray_win.hide();
                    }
                    TrayCmd::Toggle | TrayCmd::Show => {
                        tray_win.show_all();
                        tray_win.deiconify();
                        tray_win.present();
                    }
                    TrayCmd::Quit => {
                        quitting_tray.set(true);
                        tray_win.close();
                    }
                }
            }
            gtk::glib::ControlFlow::Continue
        });

        window.show_all();
        window.present();
    });

    let _ = app.run();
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
        std::os::unix::fs::symlink(dir.join("b.txt"), dir.join("l.txt")).unwrap();
        std::os::unix::fs::symlink(dir.join("b_dir"), dir.join("l_dir")).unwrap();
        std::os::unix::fs::symlink(dir.join("nope"), dir.join("broken")).unwrap();
        let v = files_listing(&dir.to_string_lossy(), false);
        assert_eq!(v["ok"], json!(true));
        let names: Vec<&str> = v["entries"].as_array().unwrap().iter()
            .map(|e| e["name"].as_str().unwrap()).collect();
        assert_eq!(names, vec!["b_dir", "l_dir", "A.txt", "b.txt", "broken", "l.txt"]);
        let entries = v["entries"].as_array().unwrap();
        let by = |n: &str| entries.iter().find(|e| e["name"] == n).unwrap();
        assert_eq!(by("l_dir")["dir"], json!(true));
        assert_eq!(by("l_dir")["symlink"], json!(true));
        assert_eq!(by("l.txt")["size"], json!(2));
        assert_eq!(by("broken")["broken"], json!(true));
        let h = files_listing(&dir.to_string_lossy(), true);
        let hidden_names: Vec<&str> = h["entries"].as_array().unwrap().iter()
            .map(|e| e["name"].as_str().unwrap()).collect();
        assert!(hidden_names.contains(&".git") && hidden_names.contains(&".env"));
        assert!(!files_listing("/definitely/not/a/dir", false)["ok"].as_bool().unwrap());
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
    fn theme_resolution_follows_config_and_portal_scheme() {
        assert_eq!(portal_scheme_theme("(<<uint32 1>>,)"), "dark");
        assert_eq!(portal_scheme_theme("(<<uint32 2>>,)"), "light");
        assert_eq!(portal_scheme_theme(""), "light");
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
    fn history_prefix_suggestions_dedupe_and_cap() {
        let mut v: Vec<Value> = Vec::new();
        history_upsert(&mut v, "https://example.com/a", "Example A");
        history_upsert(&mut v, "https://www.najm.ac/team", "Najm Team");
        history_upsert(&mut v, "https://example.com/a", "Example A2");
        assert_eq!(v.len(), 2);
        assert_eq!(v[0]["url"], json!("https://example.com/a"));
        assert_eq!(v[0]["title"], json!("Example A2"));
        assert_eq!(history_matches(&v, "exam", 8).len(), 1);
        assert_eq!(history_matches(&v, "https://ex", 8).len(), 1);
        assert_eq!(history_matches(&v, "najm", 8).len(), 1);
        assert_eq!(history_matches(&v, "www.najm", 8).len(), 1);
        assert_eq!(history_matches(&v, "Example", 8).len(), 1);
        assert_eq!(history_matches(&v, "tea", 8).len(), 0);
        assert_eq!(history_matches(&v, "", 1).len(), 1);
        for i in 0..(HISTORY_MAX + 5) { history_upsert(&mut v, &format!("https://s{i}.example/"), "T"); }
        assert_eq!(v.len(), HISTORY_MAX);
    }

    #[test]
    fn bookmarks_toggle_adds_removes_and_caps() {
        let mut v: Vec<Value> = Vec::new();
        assert!(bookmarks_toggle(&mut v, "https://a.example/", "A"));
        assert!(bookmarks_contains(&v, "https://a.example/"));
        assert!(!bookmarks_toggle(&mut v, "https://a.example/", "A"));
        assert!(!bookmarks_contains(&v, "https://a.example/"));
        assert!(!bookmarks_toggle(&mut v, "about:blank", ""));
        assert!(v.is_empty());
        for i in 0..(BOOKMARKS_MAX + 3) {
            bookmarks_toggle(&mut v, &format!("https://b{i}.example/"), "B");
        }
        assert_eq!(v.len(), BOOKMARKS_MAX);
        assert!(bookmarks_remove(&mut v, "https://b5.example/"));
        assert!(!bookmarks_remove(&mut v, "https://b5.example/"));
        assert!(!bookmarks_contains(&v, "https://b5.example/"));
    }

    #[test]
    fn thumbnail_downscale_keeps_aspect_and_is_png() {
        let src = cairo::ImageSurface::create(cairo::Format::ARgb32, 100, 50).unwrap();
        let ctx = cairo::Context::new(&src).unwrap();
        ctx.set_source_rgb(1.0, 0.0, 0.0);
        ctx.paint().unwrap();
        let png = downscale_surface_png(src.as_ref(), 40).unwrap();
        assert_eq!(png_size(&png), (40, 20));
        assert!(downscale_surface_png(src.as_ref(), 400).is_some());
        assert_ne!(thumb_path("https://a.example/"), thumb_path("https://b.example/"));
        assert_eq!(thumb_path("https://a.example/"), thumb_path("https://a.example/"));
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
}
