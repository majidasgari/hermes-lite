//! Light wake engine: openWakeWord (melspectrogram -> embedding -> wake model) gated by
//! Silero VAD, every graph run by tract (pure Rust ONNX, no external runtime).
//!
//! Ported from the Linux GTK branch's `mod light_wake` (which drove `arecord`). On Windows
//! the 16 kHz mono s16 stream comes from `crate::audio::start_mic_reader()` (cpal/WASAPI),
//! exposed as a blocking `Read` exactly like `arecord`'s stdout, so the DSP pipeline is
//! unchanged. ~3% CPU idle (VAD only); the mel/embedding/wake graphs only run while speech
//! is active.
//!
//! Public API:
//!   * `apply_config(&serde_json::Value)` — read `wakeEngine` / `wakeModel` from the UI config.
//!   * `listen_light(&Sender<String>) -> bool` — one listen pass; `false` means "not
//!     available / not selected", so the caller falls back to the tinyasr engine.
//!   * `LightWake` — the ONNX pipeline itself (`load(model)` + `scan(reader, keep_going)`).
//!
//! Models are embedded in the binary and unpacked on first use next to the tinyasr cache
//! (`~/.local/share/hermes-lite/wake`, same base dir as `crate::tinyasr_dir`). Nothing is
//! downloaded at runtime.

use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU8, AtomicU64, Ordering};
use std::sync::mpsc;
use std::sync::Arc;

use serde_json::Value;
use tract_onnx::prelude::*;

// ---------- embedded openWakeWord assets (vendor/openwakeword, ~5.3 MB) ----------
const OWW_MEL: &[u8] = include_bytes!("../vendor/openwakeword/melspectrogram.onnx");
const OWW_EMBEDDING: &[u8] = include_bytes!("../vendor/openwakeword/embedding_model.onnx");
const OWW_WAKE_MODELS: [&[u8]; 3] = [
    include_bytes!("../vendor/openwakeword/hey_jarvis_v0.1.onnx"),
    include_bytes!("../vendor/openwakeword/alexa_v0.1.onnx"),
    include_bytes!("../vendor/openwakeword/hey_mycroft_v0.1.onnx"),
];
/// `wakeModel` config value -> index into `OWW_WAKE_MODELS`.
pub const OWW_WAKE_FILES: [&str; 3] = ["hey_jarvis_v0.1.onnx", "alexa_v0.1.onnx", "hey_mycroft_v0.1.onnx"];

// Engine selection: 0 = «هی هرمس» (tinyasr), 1 = light (openWakeWord).
static LIGHT_ENGINE: AtomicU8 = AtomicU8::new(0);
/// 0 = hey_jarvis, 1 = alexa, 2 = hey_mycroft
static WAKE_MODEL: AtomicU8 = AtomicU8::new(0);
/// Bumped when the engine/model changes so a running scan stops and restarts.
static WAKE_GEN: AtomicU64 = AtomicU64::new(0);
/// Set once the ONNX graphs are known to be loadable, so a failure only logs once.
static LOGGED_FAIL: AtomicBool = AtomicBool::new(false);

/// Read `wakeEngine` / `wakeModel` from the UI config JSON (same keys main's GTK build uses).
pub fn apply_config(cfg: &Value) {
    let engine = if cfg["wakeEngine"].as_str() == Some("light") { 1 } else { 0 };
    let model = match cfg["wakeModel"].as_str() {
        Some("alexa") => 1,
        Some("hey_mycroft") => 2,
        _ => 0,
    };
    if LIGHT_ENGINE.load(Ordering::Relaxed) != engine || WAKE_MODEL.load(Ordering::Relaxed) != model {
        LIGHT_ENGINE.store(engine, Ordering::Relaxed);
        WAKE_MODEL.store(model, Ordering::Relaxed);
        WAKE_GEN.fetch_add(1, Ordering::Relaxed);
    }
}

/// True when the UI selected the light engine.
pub fn engine_is_light() -> bool {
    LIGHT_ENGINE.load(Ordering::Relaxed) == 1
}

/// Selected openWakeWord model index (0 = hey_jarvis, 1 = alexa, 2 = hey_mycroft).
pub fn selected_model() -> u8 {
    WAKE_MODEL.load(Ordering::Relaxed)
}

/// Cache dir for the unpacked ONNX files; same base as `tinyasr_dir` on this branch.
fn models_dir() -> Option<PathBuf> {
    let dir = crate::home().join(".local/share/hermes-lite/wake");
    std::fs::create_dir_all(&dir).ok()?;
    // silero_vad.onnx is the file main.rs already embeds for tinyasr: reuse those bytes so
    // the binary carries one copy. The openWakeWord graphs come from vendor/openwakeword.
    let files: Vec<(String, &[u8])> = vec![
        ("silero_vad.onnx".to_string(), crate::TINYASR_VAD),
        ("oww-melspectrogram.onnx".to_string(), OWW_MEL),
        ("oww-embedding_model.onnx".to_string(), OWW_EMBEDDING),
        ("oww-hey_jarvis_v0.1.onnx".to_string(), OWW_WAKE_MODELS[0]),
        ("oww-alexa_v0.1.onnx".to_string(), OWW_WAKE_MODELS[1]),
        ("oww-hey_mycroft_v0.1.onnx".to_string(), OWW_WAKE_MODELS[2]),
    ];
    for (name, bytes) in files {
        let path = dir.join(&name);
        if std::fs::metadata(&path).map(|m| m.len()).unwrap_or(0) != bytes.len() as u64 {
            std::fs::write(&path, bytes).ok()?;
        }
    }
    Some(dir)
}

/// Last light-engine detection, for support: `~/.cache/hermes-lite/wake-last.txt`
/// (the same diagnostic file the tinyasr engine writes its transcript to).
fn log_last(line: &str) {
    let path = crate::home().join(".cache/hermes-lite/wake-last.txt");
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let _ = std::fs::write(path, line);
}

// ---------- pipeline constants (identical to main's light_wake) ----------
const VAD_CHUNK: usize = 512;
const VAD_CONTEXT: usize = 64;
const PRE_ROLL_FRAMES: usize = 50;
const START_THRESHOLD: f32 = 0.5;
const START_STREAK: usize = 2;
const END_THRESHOLD: f32 = 0.35;
const HANGOVER_FRAMES: usize = 15;
const OWW_CHUNK: usize = 1280;
const OWW_TAIL: usize = 480;
const OWW_MEL_FRAMES: usize = 76;
const OWW_MEL_BINS: usize = 32;
const OWW_FEATURE_DIM: usize = 96;
const OWW_FEATURE_WINDOW: usize = 16;
const MAX_FEATURE_ROWS: usize = 120;
const WAKE_THRESHOLD: f32 = 0.5;
const WAKE_PATIENCE: usize = 2;

fn load(path: &Path, facts: Vec<TypedFact>) -> Option<Arc<TypedRunnableModel>> {
    let mut m = tract_onnx::onnx().model_for_path(path).ok()?;
    for (i, f) in facts.into_iter().enumerate() {
        m = m.with_input_fact(i, InferenceFact::from(f)).ok()?;
    }
    m.into_optimized().ok()?.into_runnable().ok()
}

pub struct LightWake {
    vad: Arc<TypedRunnableModel>,
    mel: Arc<TypedRunnableModel>,
    emb: Arc<TypedRunnableModel>,
    wake: Arc<TypedRunnableModel>,
    mel_buf: Vec<f32>,
    mel_rows: usize,
    feat_rows: Vec<Vec<f32>>,
    tail: Vec<f32>,
    pending: Vec<f32>,
    pred_count: usize,
    above: usize,
    last_score: f32,
    model: usize,
}

impl LightWake {
    /// Unpack (if needed) and load the four ONNX graphs for `model` (clamped to the list).
    pub fn load_model(model: u8) -> Option<Self> {
        let dir = models_dir()?;
        let m = (model as usize).min(OWW_WAKE_FILES.len() - 1);
        let wake_file = format!("oww-{}", OWW_WAKE_FILES[m]);
        Some(LightWake {
            vad: load(
                &dir.join("silero_vad.onnx"),
                vec![f32::fact(&[1, VAD_CONTEXT + VAD_CHUNK]), f32::fact(&[2, 1, 128]), i64::fact([0usize; 0])],
            )?,
            mel: load(&dir.join("oww-melspectrogram.onnx"), vec![f32::fact(&[1, OWW_TAIL + OWW_CHUNK])])?,
            emb: load(&dir.join("oww-embedding_model.onnx"), vec![f32::fact(&[1, OWW_MEL_FRAMES, OWW_MEL_BINS, 1])])?,
            wake: load(&dir.join(&wake_file), vec![f32::fact(&[1, OWW_FEATURE_WINDOW, OWW_FEATURE_DIM])])?,
            mel_buf: vec![1.0; OWW_MEL_FRAMES * OWW_MEL_BINS],
            mel_rows: OWW_MEL_FRAMES,
            feat_rows: Vec::new(),
            // An empty tail; zero padding keeps the mel input fixed at 1760.
            tail: vec![0.0; OWW_TAIL],
            pending: Vec::new(),
            pred_count: 0,
            above: 0,
            last_score: 0.0,
            model: m,
        })
    }

    fn reset(&mut self) {
        self.mel_buf = vec![1.0; OWW_MEL_FRAMES * OWW_MEL_BINS];
        self.mel_rows = OWW_MEL_FRAMES;
        self.feat_rows.clear();
        self.tail = vec![0.0; OWW_TAIL];
        self.pending.clear();
        self.pred_count = 0;
        self.above = 0;
        self.last_score = 0.0;
    }

    /// Feed normalized 16 kHz samples; true once the wake model fires.
    fn push(&mut self, samples: &[f32]) -> TractResult<bool> {
        self.pending.extend_from_slice(samples);
        let mut detected = false;
        while self.pending.len() >= OWW_CHUNK && !detected {
            let chunk: Vec<f32> = self.pending.drain(..OWW_CHUNK).collect();
            let pcm: Vec<f32> = chunk.iter().map(|v| (v * 32768.0).clamp(-32768.0, 32767.0)).collect();
            let mut mel_input = Vec::with_capacity(self.tail.len() + pcm.len());
            mel_input.extend_from_slice(&self.tail);
            mel_input.extend_from_slice(&pcm);
            let tl = mel_input.len().min(OWW_TAIL);
            self.tail = mel_input[mel_input.len() - tl..].to_vec();
            let mel_in: TValue = tract_ndarray::Array2::from_shape_vec((1, mel_input.len()), mel_input)?
                .into_tensor()
                .into();
            let mel_out = self.mel.run(tvec!(mel_in))?;
            let mel_data: Vec<f32> = mel_out[0].to_plain_array_view::<f32>()?.iter().cloned().collect();
            let frames = mel_data.len() / OWW_MEL_BINS;
            if frames > 0 {
                let total_rows = (self.mel_rows + frames).min(OWW_MEL_FRAMES + 24);
                let mut next = vec![0f32; total_rows * OWW_MEL_BINS];
                let keep = self.mel_rows.min(total_rows.saturating_sub(frames));
                let src_offset = (self.mel_rows - keep) * OWW_MEL_BINS;
                next[..keep * OWW_MEL_BINS].copy_from_slice(&self.mel_buf[src_offset..src_offset + keep * OWW_MEL_BINS]);
                for f in 0..frames {
                    for b in 0..OWW_MEL_BINS {
                        next[(keep + f) * OWW_MEL_BINS + b] = mel_data[f * OWW_MEL_BINS + b] / 10.0 + 2.0;
                    }
                }
                self.mel_buf = next;
                self.mel_rows = keep + frames;
            }
            if self.mel_rows < OWW_MEL_FRAMES {
                continue;
            }
            let start_row = self.mel_rows - OWW_MEL_FRAMES;
            let window = self.mel_buf[start_row * OWW_MEL_BINS..(start_row + OWW_MEL_FRAMES) * OWW_MEL_BINS].to_vec();
            let emb_in: TValue = tract_ndarray::Array4::from_shape_vec((1, OWW_MEL_FRAMES, OWW_MEL_BINS, 1), window)?
                .into_tensor()
                .into();
            let emb_out = self.emb.run(tvec!(emb_in))?;
            let feat: Vec<f32> = emb_out[0].to_plain_array_view::<f32>()?.iter().take(OWW_FEATURE_DIM).cloned().collect();
            self.feat_rows.push(feat);
            if self.feat_rows.len() > MAX_FEATURE_ROWS {
                let n = self.feat_rows.len() - MAX_FEATURE_ROWS;
                self.feat_rows.drain(..n);
            }
            if self.feat_rows.len() < OWW_FEATURE_WINDOW {
                continue;
            }
            let first = self.feat_rows.len() - OWW_FEATURE_WINDOW;
            let wake_input: Vec<f32> = self.feat_rows[first..].iter().flatten().cloned().collect();
            let wake_in: TValue =
                tract_ndarray::Array3::from_shape_vec((1, OWW_FEATURE_WINDOW, OWW_FEATURE_DIM), wake_input)?
                    .into_tensor()
                    .into();
            let wake_out = self.wake.run(tvec!(wake_in))?;
            let score = wake_out[0].to_plain_array_view::<f32>()?[[0, 0]];
            self.last_score = score;
            self.pred_count += 1;
            // The first 5 predictions use an all-silence feature window.
            let effective = if self.pred_count <= 5 { 0.0 } else { score };
            if effective >= WAKE_THRESHOLD {
                self.above += 1;
            } else {
                self.above = 0;
            }
            if effective >= WAKE_THRESHOLD && self.above >= WAKE_PATIENCE {
                detected = true;
            }
        }
        Ok(detected)
    }

    /// Raw 16 kHz mono s16le PCM until the wake phrase fires or `keep_going` turns false.
    /// Works on any blocking `Read` (here `audio::MicReader`, on Linux `arecord`'s stdout).
    pub fn scan<R: Read>(&mut self, r: &mut R, keep_going: impl Fn() -> bool) -> bool {
        let mut raw = [0u8; VAD_CHUNK * 2];
        let mut vad_ctx = vec![0f32; VAD_CONTEXT];
        let mut vad_state = vec![0f32; 2 * 128];
        let mut streak = 0usize;
        let mut silence = 0usize;
        let mut active = false;
        let mut ring: Vec<Vec<f32>> = Vec::new();
        while keep_going() {
            if r.read_exact(&mut raw).is_err() {
                break;
            }
            let frame: Vec<f32> = raw
                .chunks_exact(2)
                .map(|b| i16::from_le_bytes([b[0], b[1]]) as f32 / 32768.0)
                .collect();
            let mut vin = vec![0f32; VAD_CONTEXT + VAD_CHUNK];
            vin[..VAD_CONTEXT].copy_from_slice(&vad_ctx);
            vin[VAD_CONTEXT..].copy_from_slice(&frame);
            let vad_in: TValue = match tract_ndarray::Array2::from_shape_vec((1, VAD_CONTEXT + VAD_CHUNK), vin) {
                Ok(a) => a.into_tensor().into(),
                Err(_) => break,
            };
            let st: TValue = match tract_ndarray::Array3::from_shape_vec((2, 1, 128), vad_state.clone()) {
                Ok(a) => a.into_tensor().into(),
                Err(_) => break,
            };
            let sr_t: TValue = tract_ndarray::arr0(16000i64).into_tensor().into();
            let out = match self.vad.run(tvec!(vad_in, st, sr_t)) {
                Ok(o) => o,
                Err(_) => break,
            };
            let Ok(score_view) = out[0].to_plain_array_view::<f32>() else { break };
            let score = score_view[[0, 0]];
            if let Ok(state_view) = out[1].to_plain_array_view::<f32>() {
                vad_state = state_view.iter().cloned().collect();
            }
            vad_ctx.copy_from_slice(&frame[VAD_CHUNK - VAD_CONTEXT..]);

            if !active {
                if score >= START_THRESHOLD {
                    streak += 1;
                    if streak >= START_STREAK {
                        active = true;
                        streak = 0;
                        silence = 0;
                        let pre_count = ring.len().min(PRE_ROLL_FRAMES);
                        let mut preroll: Vec<f32> = Vec::new();
                        for f in &ring[ring.len() - pre_count..] {
                            preroll.extend_from_slice(f);
                        }
                        self.reset();
                        if self.push(&preroll).unwrap_or(false) || self.push(&frame).unwrap_or(false) {
                            return true;
                        }
                    }
                } else {
                    streak = 0;
                }
            } else {
                if score >= END_THRESHOLD {
                    silence = 0;
                } else {
                    silence += 1;
                }
                if self.push(&frame).unwrap_or(false) {
                    return true;
                }
                if silence >= HANGOVER_FRAMES {
                    active = false;
                    silence = 0;
                    streak = 0;
                }
            }
            ring.push(frame);
            if ring.len() > PRE_ROLL_FRAMES {
                ring.remove(0);
            }
        }
        false
    }

    /// openWakeWord model name of this instance (for logs).
    pub fn model_name(&self) -> &'static str {
        OWW_WAKE_FILES[self.model]
    }
}

/// JS main's engine sends on a hit: the same voice shortcut the Meta+Shift+H path uses.
const WAKE_JS: &str = "window.__shortcut && window.__shortcut(\"voice\")";

/// One light-engine listen pass on the cpal microphone stream.
///
/// Returns `false` when the light engine is not selected or cannot run (no microphone,
/// models unloadable) — the caller then falls back to the tinyasr path. Returns `true`
/// when it actually listened (whether or not the phrase fired).
pub fn listen_light(js_tx: &mpsc::Sender<String>) -> bool {
    if !engine_is_light() {
        return false;
    }
    let model = selected_model();
    let gen = WAKE_GEN.load(Ordering::Relaxed);
    let Some(reader) = crate::audio::start_mic_reader() else {
        if !LOGGED_FAIL.swap(true, Ordering::Relaxed) {
            eprintln!("light wake: no microphone available");
        }
        return false;
    };
    let Some(mut lw) = LightWake::load_model(model) else {
        crate::audio::mic_reader_stop(reader);
        if !LOGGED_FAIL.swap(true, Ordering::Relaxed) {
            eprintln!("light wake: could not load openWakeWord models");
        }
        return false;
    };
    let mut reader = reader;
    let keep = || {
        crate::WAKE_ENABLED.load(Ordering::Relaxed)
            && !crate::VOICE_RECORDING.load(Ordering::Relaxed)
            && WAKE_GEN.load(Ordering::Relaxed) == gen
            && LIGHT_ENGINE.load(Ordering::Relaxed) == 1
    };
    let fired = lw.scan(&mut reader, keep);
    crate::audio::mic_reader_stop(reader);
    if fired {
        log_last(&format!(
            "light openWakeWord: model={} score={:.3}",
            lw.model_name(),
            lw.last_score
        ));
        let _ = js_tx.send(WAKE_JS.to_string());
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The alexa clip wakes the alexa model only. Runs the real ONNX graphs through tract:
    /// proves the embedded models unpack and that the pipeline matches openWakeWord.
    #[test]
    fn light_wake_detects_matching_openwakeword_model_only() {
        let wav = include_bytes!("../vendor/openwakeword/alexa_test.wav");
        let start = wav.windows(4).position(|w| w == b"data").expect("wav data chunk");
        let len = u32::from_le_bytes(wav[start + 4..start + 8].try_into().unwrap()) as usize;
        let mut pcm = vec![0u8; 2 * 32000]; // 2 s of silence before the clip
        pcm.extend_from_slice(&wav[start + 8..start + 8 + len]);
        let mut alexa = LightWake::load_model(1).expect("alexa model loads");
        assert!(
            alexa.scan(&mut std::io::Cursor::new(pcm.clone()), || true),
            "alexa clip must wake the alexa model"
        );
        let mut jarvis = LightWake::load_model(0).expect("hey_jarvis model loads");
        assert!(
            !jarvis.scan(&mut std::io::Cursor::new(pcm), || true),
            "alexa clip must not wake the hey_jarvis model"
        );
    }

    #[test]
    fn apply_config_maps_engine_and_model_names() {
        apply_config(&serde_json::json!({ "wakeEngine": "light", "wakeModel": "alexa" }));
        assert!(engine_is_light());
        assert_eq!(selected_model(), 1);
        apply_config(&serde_json::json!({ "wakeEngine": "hermes", "wakeModel": "hey_mycroft" }));
        assert!(!engine_is_light());
        assert_eq!(selected_model(), 2);
        apply_config(&serde_json::json!({ "wakeEngine": "light" }));
        assert_eq!(selected_model(), 0);
        // Restore the default selection for the rest of the test binary.
        apply_config(&serde_json::json!({}));
    }
}
