//! Microphone capture for hermes-lite on Windows (WASAPI through cpal).
//!
//! Used by the voice-command recorder (`arecord` on Linux), the always-on wake-word
//! listener and the music-wave overlay. Everything downstream works on 16 kHz mono
//! s16 PCM, so the capture thread converts the device's native format (any rate, any
//! channel count, f32/i16/u16 samples) into that stream.

use std::io::Read;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::Duration;

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{SampleFormat, StreamConfig};

pub const RATE: u32 = 16000;

/// Linear-interpolation resampler feeding mono frames at the device rate into 16 kHz.
struct Resampler {
    step: f32,
    pos: f32,
    prev: f32,
    started: bool,
}

impl Resampler {
    fn new(in_rate: u32, out_rate: u32) -> Self {
        Self {
            step: in_rate as f32 / out_rate.max(1) as f32,
            pos: 0.0,
            prev: 0.0,
            started: false,
        }
    }
    fn push(&mut self, x: f32, out: &mut Vec<i16>) {
        if !self.started {
            self.prev = x;
            self.started = true;
            self.pos = 0.0;
        }
        while self.pos < 1.0 {
            let v = self.prev + (x - self.prev) * self.pos;
            out.push((v.clamp(-1.0, 1.0) * 32767.0) as i16);
            self.pos += self.step;
        }
        self.pos -= 1.0;
        self.prev = x;
    }
}

struct Proc {
    channels: usize,
    rs: Resampler,
    out: Vec<i16>,
    sink: Box<dyn FnMut(&[i16]) + Send>,
}

impl Proc {
    fn process(&mut self, samples: &[f32]) {
        self.out.clear();
        for frame in samples.chunks_exact(self.channels.max(1)) {
            let mono = frame.iter().sum::<f32>() / self.channels.max(1) as f32;
            self.rs.push(mono, &mut self.out);
        }
        if !self.out.is_empty() {
            (self.sink)(&self.out);
        }
    }
}

pub struct Capture {
    stop: Arc<AtomicBool>,
    join: Option<std::thread::JoinHandle<()>>,
    finish: Option<Box<dyn FnOnce() + Send>>,
}

impl Capture {
    pub fn stop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
        if let Some(j) = self.join.take() {
            let _ = j.join();
        }
        if let Some(f) = self.finish.take() {
            f();
        }
    }
}

impl Drop for Capture {
    fn drop(&mut self) {
        self.stop();
    }
}

/// Start capturing the default input device, converted to 16 kHz mono s16 and handed to
/// `sink` in chunks. Returns None when there is no usable microphone.
pub fn start_capture(
    sink: Box<dyn FnMut(&[i16]) + Send>,
    finish: Option<Box<dyn FnOnce() + Send>>,
) -> Option<Capture> {
    let stop = Arc::new(AtomicBool::new(false));
    let stop_t = stop.clone();
    let (ready_tx, ready_rx) = mpsc::channel::<Result<(), String>>();
    let join = std::thread::spawn(move || {
        let host = cpal::default_host();
        let Some(device) = host.default_input_device() else {
            let _ = ready_tx.send(Err("no microphone found".into()));
            return;
        };
        let Ok(supported) = device.default_input_config() else {
            let _ = ready_tx.send(Err("microphone has no input format".into()));
            return;
        };
        let in_rate = supported.sample_rate();
        let channels = supported.channels() as usize;
        let fmt = supported.sample_format();
        let config: StreamConfig = supported.into();
        let proc = Arc::new(Mutex::new(Proc {
            channels,
            rs: Resampler::new(in_rate, RATE),
            out: Vec::new(),
            sink,
        }));
        let err_fn = |e| eprintln!("audio capture error: {e}");
        // Larger buffers smooth over scheduling hiccups between processing ticks.
        let _ = &config;
        let stream = match fmt {
            SampleFormat::F32 => {
                let p = proc.clone();
                device.build_input_stream(
                    config,
                    move |d: &[f32], _| {
                        if let Ok(mut p) = p.lock() {
                            p.process(d);
                        }
                    },
                    err_fn,
                    None,
                )
            }
            SampleFormat::I16 => {
                let p = proc.clone();
                device.build_input_stream(
                    config,
                    move |d: &[i16], _| {
                        let f: Vec<f32> = d.iter().map(|&x| x as f32 / 32768.0).collect();
                        if let Ok(mut p) = p.lock() {
                            p.process(&f);
                        }
                    },
                    err_fn,
                    None,
                )
            }
            SampleFormat::U16 => {
                let p = proc.clone();
                device.build_input_stream(
                    config,
                    move |d: &[u16], _| {
                        let f: Vec<f32> = d.iter().map(|&x| (x as f32 - 32768.0) / 32768.0).collect();
                        if let Ok(mut p) = p.lock() {
                            p.process(&f);
                        }
                    },
                    err_fn,
                    None,
                )
            }
            other => {
                let _ = ready_tx.send(Err(format!("unsupported sample format {other:?}")));
                return;
            }
        };
        let stream = match stream {
            Ok(s) => s,
            Err(e) => {
                let _ = ready_tx.send(Err(format!("could not open microphone: {e}")));
                return;
            }
        };
        if let Err(e) = stream.play() {
            let _ = ready_tx.send(Err(format!("could not start microphone: {e}")));
            return;
        }
        let _ = ready_tx.send(Ok(()));
        while !stop_t.load(Ordering::SeqCst) {
            std::thread::sleep(Duration::from_millis(40));
        }
        drop(stream);
    });
    match ready_rx.recv_timeout(Duration::from_secs(5)) {
        Ok(Ok(())) => Some(Capture {
            stop,
            join: Some(join),
            finish,
        }),
        _ => {
            stop.store(true, Ordering::SeqCst);
            None
        }
    }
}

/// Blocking `Read` of 16 kHz mono s16 little-endian bytes, like `arecord`'s stdout.
pub struct MicReader {
    rx: mpsc::Receiver<Vec<i16>>,
    pending: Vec<u8>,
    pos: usize,
    cap: Option<Capture>,
}

impl Read for MicReader {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        while self.pos >= self.pending.len() {
            match self.rx.recv() {
                Ok(chunk) => {
                    self.pending.clear();
                    self.pending.reserve(chunk.len() * 2);
                    for s in chunk {
                        self.pending.extend_from_slice(&s.to_le_bytes());
                    }
                    self.pos = 0;
                }
                Err(_) => return Ok(0),
            }
        }
        let n = (self.pending.len() - self.pos).min(buf.len());
        buf[..n].copy_from_slice(&self.pending[self.pos..self.pos + n]);
        self.pos += n;
        Ok(n)
    }
}

/// Start a microphone capture exposed as a byte stream (keep the reader alive while reading).
pub fn start_mic_reader() -> Option<MicReader> {
    let (tx, rx) = mpsc::channel::<Vec<i16>>();
    let cap = start_capture(
        Box::new(move |pcm| {
            let _ = tx.send(pcm.to_vec());
        }),
        None,
    )?;
    Some(MicReader {
        rx,
        pending: Vec::new(),
        pos: 0,
        cap: Some(cap),
    })
}

pub fn mic_reader_stop(mut r: MicReader) {
    if let Some(mut c) = r.cap.take() {
        c.stop();
    }
}

// ---------- WAV recording (voice commands) ----------

struct WavState {
    file: std::fs::File,
    data_bytes: u32,
}

fn wav_header(data_len: u32) -> [u8; 44] {
    let mut b = [0u8; 44];
    b[0..4].copy_from_slice(b"RIFF");
    b[4..8].copy_from_slice(&(36u32.wrapping_add(data_len)).to_le_bytes());
    b[8..12].copy_from_slice(b"WAVEfmt ");
    b[12..16].copy_from_slice(&16u32.to_le_bytes());
    b[16..18].copy_from_slice(&1u16.to_le_bytes()); // PCM
    b[18..20].copy_from_slice(&1u16.to_le_bytes()); // mono
    b[20..24].copy_from_slice(&RATE.to_le_bytes());
    b[24..28].copy_from_slice(&(RATE * 2).to_le_bytes());
    b[28..30].copy_from_slice(&2u16.to_le_bytes());
    b[30..32].copy_from_slice(&16u16.to_le_bytes());
    b[32..36].copy_from_slice(b"data");
    b[36..40].copy_from_slice(&data_len.to_le_bytes());
    b
}

pub struct WavRecorder {
    pub path: PathBuf,
    cap: Option<Capture>,
}

impl WavRecorder {
    /// Stop capturing and finalize the WAV header. Returns false if nothing was written.
    pub fn stop(mut self) -> bool {
        if let Some(mut c) = self.cap.take() {
            c.stop();
        }
        std::fs::metadata(&self.path).map(|m| m.len() > 44).unwrap_or(false)
    }
}

/// Record the default microphone to a 16 kHz mono s16 WAV file.
pub fn start_wav(path: PathBuf) -> Option<WavRecorder> {
    if let Some(dir) = path.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    let mut file = std::fs::File::create(&path).ok()?;
    use std::io::Write;
    file.write_all(&wav_header(0)).ok()?;
    let state = Arc::new(Mutex::new(WavState { file, data_bytes: 0 }));
    let st = state.clone();
    let cap = start_capture(
        Box::new(move |pcm| {
            let Ok(mut s) = st.lock() else { return };
            let mut bytes = Vec::with_capacity(pcm.len() * 2);
            for v in pcm {
                bytes.extend_from_slice(&v.to_le_bytes());
            }
            if s.file.write_all(&bytes).is_ok() {
                s.data_bytes = s.data_bytes.wrapping_add(bytes.len() as u32);
            }
        }),
        Some(Box::new(move || {
            if let Ok(mut s) = state.lock() {
                use std::io::{Seek, SeekFrom, Write};
                let _ = s.file.flush();
                let _ = s.file.seek(SeekFrom::Start(0));
                let hdr = wav_header(s.data_bytes);
                let _ = s.file.write_all(&hdr);
                let _ = s.file.flush();
            }
        })),
    )?;
    Some(WavRecorder {
        path,
        cap: Some(cap),
    })
}
