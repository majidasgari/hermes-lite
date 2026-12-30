// hermes-lite: a tiny Antigravity-style shell around `hermes acp`.
// Rust only does the plumbing: spawn ACP, pipe JSON-RPC lines to/from the web UI,
// serve config, fonts, images, file snapshots and the sidebar's session list.

use std::cell::{Cell, RefCell};
use std::collections::{hash_map::DefaultHasher, BTreeSet, HashMap, HashSet};
use std::hash::{Hash, Hasher};
use std::io::{BufRead, BufReader, Read, Write};
use std::os::unix::fs::PermissionsExt;
use std::os::unix::net::UnixListener;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::rc::Rc;
use std::sync::atomic::{AtomicBool, AtomicU16, AtomicU64, AtomicU8, Ordering};
use std::sync::{mpsc, Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use base64::Engine;
use serde_json::{json, Value};

mod browser_db;
mod dashboard;
mod launcher;
mod platform;
mod qt_ffi;

use qt_ffi::{
    HqDownload, HqFindBar, HqHost, HqPermReq, HqProfile, HqRect, HqSplitFrame, HqSplitHint,
    HqStatusPill, HqWebHandlers, HqWebView, HqWin, HQ_MOD_ALT, HQ_MOD_CTRL, HQ_MOD_SHIFT,
    HQ_MOD_SUPER,
};

const ICON: &[u8] = include_bytes!("../assets/icon.png");
const BROWSER_ICON: &[u8] = include_bytes!("../assets/browser-icon.png");
const HTML: &str = include_str!("../ui/index.html");
const CSS: &str = include_str!("../ui/app.css");
const APP_JS: &str = include_str!("../ui/app.js");
const MD_JS: &str = include_str!("../ui/markdown.js");
const COLOR_JS: &str = include_str!("../ui/session-color.js");
const PURE_JS: &str = include_str!("../ui/pure-icons.js");

const MAX_TEXT_READ: u64 = 2 * 1024 * 1024;
const MAX_IMAGE_READ: u64 = 20 * 1024 * 1024;
const PREVIEW_MCP: &str = include_str!("../scripts/preview_mcp.py");
const PREVIEW_JS: &str = include_str!("../ui/preview.js");
const PIP_JS: &str = include_str!("../ui/pip.js");
const PIP_PLAYER_HTML: &str = include_str!("../ui/pip-player.html");
const ADBLOCK_RULES_JSON: &str = include_str!("../assets/adblock-rules.json");
const IDENTITY_SPOOF_JS: &str = include_str!("../assets/identity-spoof.js");

// ---------- Phase 1 browser helpers: Ad Blocker, Downloads, Shortcuts, Closed Tabs ----------

fn adblock_store_dir() -> PathBuf {
    home().join(".cache/hermes-lite/adblock-store")
}

fn adblock_filter_id() -> String {
    let mut h = DefaultHasher::new();
    ADBLOCK_RULES_JSON.hash(&mut h);
    format!("hermes-adblock-{:016x}", h.finish())
}

const DOWNLOADS_MAX: usize = 100;
const CLOSED_TABS_MAX: usize = 20;

fn downloads_path() -> PathBuf {
    home().join(".local/share/hermes-lite/downloads.json")
}

fn downloads_normalize_loaded(mut entries: Vec<Value>) -> Vec<Value> {
    for e in &mut entries {
        if e["state"].as_str() == Some("active") {
            e["state"] = json!("failed");
            if e["error"].as_str().unwrap_or("").is_empty() {
                e["error"] = json!("interrupted");
            }
        }
    }
    entries.truncate(DOWNLOADS_MAX);
    entries
}

fn downloads_load() -> Vec<Value> {
    let entries = std::fs::read_to_string(downloads_path())
        .ok()
        .and_then(|s| serde_json::from_str::<Vec<Value>>(&s).ok())
        .unwrap_or_default();
    downloads_normalize_loaded(entries)
}

fn downloads_save(entries: &[Value]) {
    let p = downloads_path();
    if let Some(dir) = p.parent() { let _ = std::fs::create_dir_all(dir); }
    if let Ok(s) = serde_json::to_string(entries) {
        let tmp = p.with_extension("json.tmp");
        if std::fs::write(&tmp, s).is_ok() { let _ = std::fs::rename(tmp, p); }
    }
}

fn downloads_insert(entries: &mut Vec<Value>, entry: Value) {
    entries.insert(0, entry);
    entries.truncate(DOWNLOADS_MAX);
}

fn downloads_clear_finished(entries: &mut Vec<Value>) {
    entries.retain(|e| e["state"].as_str() == Some("active"));
}

struct DlState {
    entries: Vec<Value>,
    active: HashMap<u64, HqDownload>,
    next_id: u64,
}

impl DlState {
    fn load() -> Self {
        let entries = downloads_load();
        let next_id = entries.iter().filter_map(|e| e["id"].as_u64()).max().unwrap_or(0) + 1;
        Self { entries, active: HashMap::new(), next_id }
    }
    fn active_count(&self) -> usize {
        self.active.len()
    }
    fn payload(&self) -> Value {
        json!({ "items": self.entries, "activeCount": self.active.len() })
    }
}

fn closed_tabs_push(stack: &mut Vec<(String, String, u64)>, kind: &str, url: &str, container: u64) {
    stack.push((kind.to_string(), url.to_string(), container));
    if stack.len() > CLOSED_TABS_MAX {
        let drop_n = stack.len() - CLOSED_TABS_MAX;
        stack.drain(0..drop_n);
    }
}

fn tab_display_order(tabs: &[PvTab]) -> Vec<u64> {
    let mut out = Vec::with_capacity(tabs.len());
    for t in tabs { if t.pinned { out.push(t.id); } }
    for t in tabs { if !t.pinned { out.push(t.id); } }
    out
}

fn tab_display_order_for_session(tabs: &[PvTab], session: u64) -> Vec<u64> {
    let mut out = Vec::new();
    for t in tabs { if t.session == session && t.pinned { out.push(t.id); } }
    for t in tabs { if t.session == session && !t.pinned { out.push(t.id); } }
    out
}

fn vtab_strip_width(vertical: bool, collapsed: bool, hover: bool, width: i32, avail_w: i32) -> i32 {
    if !vertical {
        return 0;
    }
    let w = width.clamp(PV_VTAB_MIN, PV_VTAB_MAX);
    let want = if collapsed && !hover { PV_VTAB_COLLAPSED } else { w };
    if avail_w > 0 {
        want.min((avail_w - 180).max(PV_VTAB_COLLAPSED))
    } else {
        want
    }
}

/// Exact allocation rectangle for the docked preview host inside the main window's `GtkOverlay`.
/// Using `get-child-position` forces GTK to cap the width instead of letting WebKitGTK keep a
/// wider natural width remembered from a previously maximized/fullscreen detached window.
fn docked_host_rect(
    ow: i32,
    oh: i32,
    pane_w: i32,
    rtl: bool,
    strip: i32,
    fill: bool,
    html_fs: bool,
) -> HqRect {
    if fill || html_fs {
        return HqRect::new(0, 0, ow.max(1), oh.max(1));
    }
    let strip = strip.max(0);
    let content_w = (pane_w - 14 - strip).max(160);
    if rtl {
        let alloc_w = (content_w + 10 + strip).min(ow).max(1);
        HqRect::new(0, 0, alloc_w, oh.max(1))
    } else {
        let alloc_w = (content_w + 10).min(ow).max(1);
        let x = (ow - alloc_w).max(0);
        HqRect::new(x, 0, alloc_w, oh.max(1))
    }
}

fn detached_chrome_bounds(ow: i32, oh: i32) -> HqRect {
    HqRect::new(0, 0, ow.max(1), oh.max(1))
}

fn detached_chrome_rect(ow: i32, oh: i32, extra: i32, full: bool) -> HqRect {
    let h = if full { oh } else { (PV_WIDE_TOP + extra).min(oh) };
    HqRect::new(0, 0, ow.max(1), h.max(1))
}

fn detached_chrome_rects(
    ow: i32,
    oh: i32,
    extra: i32,
    full: bool,
    vertical: bool,
    strip_w: i32,
) -> Vec<HqRect> {
    if full {
        return vec![detached_chrome_rect(ow, oh, extra, true)];
    }
    if !vertical {
        return vec![detached_chrome_rect(ow, oh, extra, false)];
    }
    let top_h = (PV_VERT_WIDE_TOP + extra).min(oh).max(1);
    let mut rects = vec![HqRect::new(0, 0, ow.max(1), top_h)];
    let side_w = (strip_w + 4).min(ow).max(0);
    let side_h = (oh - top_h).max(0);
    if side_w > 0 && side_h > 0 {
        rects.push(HqRect::new(0, top_h, side_w, side_h));
    }
    rects
}

/// WebKitGTK's accelerated compositing (and threaded scrolling) is on for Hermes Browser
/// pages by default; only an explicit opt-out — Settings → «شتاب سخت‌افزاری صفحه‌ها»
/// (`pvAccel: false`) or HERMES_LITE_PV_NO_ACCEL set in the environment — forces the
/// non-composited Cairo path.
fn preview_no_accel(cfg: &Value, env_flag: bool) -> bool {
    env_flag || cfg["pvAccel"].as_bool() == Some(false)
}

fn has_nvidia_gpu() -> bool {
    Path::new("/proc/driver/nvidia/version").exists()
        || Path::new("/sys/module/nvidia").exists()
}

/// Only force WebKitGTK's SHM readback fallback when NVIDIA proprietary drivers are present
/// (where DMA-BUF can render blank) or when the user explicitly requests `pvForceShm: true`.
/// On Intel/AMD Mesa stacks, zero-copy DMA-BUF avoids GPU->CPU frame readback on every frame.
fn should_force_dmabuf_shm(cfg: &Value, has_nvidia: bool, env_shm_set: bool, env_disable_set: bool) -> bool {
    if env_shm_set || env_disable_set {
        return false;
    }
    match cfg["pvForceShm"].as_bool() {
        Some(v) => v,
        None => has_nvidia,
    }
}

/// Opaque colour painted behind the detached browser's chrome/page layers. Matches the
/// light/dark GTK preview card (`preview_css`) so a transient unpainted WebKit frame shows the
/// card colour instead of the desktop through the RGBA window.
fn browser_backdrop_rgb(dark: bool) -> (f64, f64, f64) {
    let v = if dark { 0x1e } else { 0xf5 } as f64 / 255.0;
    (v, v, v)
}

// ---------- Phase 3 helpers: PDF viewer, Hermes AI context menu, UserScripts & UserStyles ----------

fn is_pdf_mime(mime: &str) -> bool {
    let m = mime.split(';').next().unwrap_or("").trim().to_ascii_lowercase();
    matches!(m.as_str(), "application/pdf" | "application/x-pdf" | "application/acrobat")
}

fn web_pdf_cache_path(url: &str) -> PathBuf {
    let dir = home().join(".cache/hermes-lite/web-pdfs");
    let _ = std::fs::create_dir_all(&dir);
    let mut h: u64 = 0xcbf29ce484222325;
    for b in url.bytes() {
        h ^= b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    let ts = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    dir.join(format!("{h:016x}-{ts}.pdf"))
}

fn pdf_title_from_url(url: &str) -> String {
    let no_q = url.split('?').next().unwrap_or(url).split('#').next().unwrap_or(url);
    let last = no_q.rsplit('/').next().unwrap_or("document.pdf");
    let dec = pct_decode(last);
    if dec.trim().is_empty() { "document.pdf".into() } else { dec }
}

fn build_pdf_viewer_url(local_pdf_path: &Path, dark: bool, lang: &str) -> String {
    let (port, _) = file_server();
    let furl = file_url_for(&local_pdf_path.to_string_lossy());
    let theme = if dark { "dark" } else { "light" };
    let l = if lang == "fa" { "fa" } else { "en" };
    format!(
        "http://127.0.0.1:{port}/v/viewer.html?k=pdf&u={}&theme={theme}&lang={l}&z=1",
        crate::launcher::percent_encode(&furl)
    )
}

fn build_hermes_web_prompt(
    action: &str,
    text: &str,
    title: &str,
    url: &str,
    snippet: &str,
    lang_fa: bool,
) -> Option<String> {
    let sel = text.trim();
    let page_meta = match (title.trim().is_empty(), url.trim().is_empty()) {
        (true, true) => String::new(),
        (false, true) => title.trim().to_string(),
        (true, false) => url.trim().to_string(),
        (false, false) => format!("{} ({})", title.trim(), url.trim()),
    };
    let body = if !sel.is_empty() { sel } else { snippet.trim() };
    match action {
        "ask" => {
            if !sel.is_empty() {
                if lang_fa {
                    Some(format!("این متن انتخاب‌شده از صفحه «{page_meta}» را برایم توضیح بده:\n\n{sel}"))
                } else {
                    Some(format!("Explain this selected text from \"{page_meta}\":\n\n{sel}"))
                }
            } else if lang_fa {
                Some(format!("درباره این صفحه وب برایم توضیح بده:\n{page_meta}\n\n{body}"))
            } else {
                Some(format!("Tell me about this web page:\n{page_meta}\n\n{body}"))
            }
        }
        "translate" => {
            if body.is_empty() { return None; }
            Some(format!("متن زیر را به فارسی روان و طبیعی ترجمه کن:\n\n{body}"))
        }
        "summarize" => {
            if lang_fa {
                Some(format!("این محتوا از «{page_meta}» را به صورت خلاصه و نکته‌وار به فارسی جمع‌بندی کن:\n\n{body}"))
            } else {
                Some(format!("Summarize this content from \"{page_meta}\" concisely in bullet points:\n\n{body}"))
            }
        }
        _ => None,
    }
}

fn userscripts_path() -> PathBuf {
    home().join(".config/hermes-lite/userscripts.json")
}

static USERSCRIPTS_CACHE: OnceLock<Mutex<Option<Vec<Value>>>> = OnceLock::new();

fn userscripts_load() -> Vec<Value> {
    let cache = USERSCRIPTS_CACHE.get_or_init(|| Mutex::new(None));
    if let Some(v) = cache.lock().unwrap_or_else(|e| e.into_inner()).as_ref() {
        return v.clone();
    }
    let loaded = std::fs::read_to_string(userscripts_path())
        .ok()
        .and_then(|s| serde_json::from_str::<Vec<Value>>(&s).ok())
        .unwrap_or_default();
    *cache.lock().unwrap_or_else(|e| e.into_inner()) = Some(loaded.clone());
    loaded
}

fn userscripts_save(entries: &[Value]) {
    let cache = USERSCRIPTS_CACHE.get_or_init(|| Mutex::new(None));
    *cache.lock().unwrap_or_else(|e| e.into_inner()) = Some(entries.to_vec());
    let p = userscripts_path();
    if let Some(dir) = p.parent() { let _ = std::fs::create_dir_all(dir); }
    if let Ok(s) = serde_json::to_string_pretty(entries) {
        let tmp = p.with_extension("json.tmp");
        if std::fs::write(&tmp, s).is_ok() { let _ = std::fs::rename(tmp, p); }
    }
}

fn glob_match(pattern: &str, text: &str) -> bool {
    let p: Vec<char> = pattern.chars().collect();
    let t: Vec<char> = text.chars().collect();
    let (mut pi, mut ti) = (0usize, 0usize);
    let (mut star_p, mut star_t) = (None::<usize>, 0usize);
    while ti < t.len() {
        if pi < p.len() && p[pi] == t[ti] {
            pi += 1;
            ti += 1;
        } else if pi < p.len() && p[pi] == '*' {
            star_p = Some(pi);
            pi += 1;
            star_t = ti;
        } else if let Some(sp) = star_p {
            pi = sp + 1;
            star_t += 1;
            ti = star_t;
        } else {
            return false;
        }
    }
    while pi < p.len() && p[pi] == '*' { pi += 1; }
    pi == p.len()
}

fn userscript_matches_url(pattern: &str, url: &str) -> bool {
    let pat = pattern.trim().to_ascii_lowercase();
    let u = url.trim().to_ascii_lowercase();
    if !(u.starts_with("http://") || u.starts_with("https://")) {
        return false;
    }
    if pat.is_empty() || pat == "*" || pat == "*://*/*" {
        return true;
    }
    if pat.contains("://") || pat.contains('/') {
        glob_match(&pat, &u)
    } else {
        let host = url_host(&u);
        if pat.contains('*') {
            glob_match(&pat, &host)
        } else {
            host == pat || host.ends_with(&format!(".{pat}"))
        }
    }
}

fn userscript_webkit_allowlist(pattern: &str) -> Vec<String> {
    let pat = pattern.trim().to_ascii_lowercase();
    if pat.is_empty() || pat == "*" || pat == "*://*/*" {
        return Vec::new();
    }
    if pat.contains("://") || pat.contains('/') {
        vec![pat]
    } else if pat.starts_with("*.") {
        let bare = pat.trim_start_matches("*.");
        vec![
            format!("http://{bare}/*"),
            format!("https://{bare}/*"),
            format!("http://*.{bare}/*"),
            format!("https://*.{bare}/*"),
        ]
    } else {
        vec![
            format!("http://{pat}/*"),
            format!("https://{pat}/*"),
            format!("http://*.{pat}/*"),
            format!("https://*.{pat}/*"),
        ]
    }
}

fn persian_web_font_css(font_family: &str) -> String {
    let clean = font_family.replace('\'', "").replace('"', "").replace(';', "");
    let f = if clean.trim().is_empty() { "Vazirmatn" } else { clean.trim() };
    format!(
        ":root, body, p, div, span, a, li, td, th, h1, h2, h3, h4, h5, h6, input, textarea, button, select {{\n\
           font-family: '{f}', 'Vazirmatn', 'Noto Sans Arabic', system-ui, sans-serif !important;\n\
         }}\n\
         code, pre, kbd, samp, tt, .monospace {{\n\
           font-family: 'JetBrains Mono', ui-monospace, monospace !important;\n\
         }}\n\
         [class*=\"fa-\"], .fa, .fas, .far, .fab, .material-icons, .material-symbols-outlined, .material-symbols-rounded {{\n\
           font-family: revert !important;\n\
         }}"
    )
}

fn force_dark_css() -> String {
    "html {\n\
       filter: invert(0.92) hue-rotate(180deg) !important;\n\
       background: #111 !important;\n\
       color-scheme: dark !important;\n\
     }\n\
     img, video, picture, canvas, iframe, [style*=\"background-image\"] {\n\
       filter: invert(1) hue-rotate(180deg) !important;\n\
     }".into()
}

fn apply_user_content_to_view(
    wv: &HqWebView,
    persian_font: bool,
    force_dark: bool,
    font_name: &str,
    scripts: &[Value],
) {
    let mut css = String::new();
    if persian_font {
        css.push_str(&persian_web_font_css(font_name));
        css.push('\n');
    }
    if force_dark {
        css.push_str(&force_dark_css());
        css.push('\n');
    }
    for item in scripts {
        if item["enabled"].as_bool() == Some(false) { continue; }
        if item["kind"].as_str() != Some("css") { continue; }
        let code = item["code"].as_str().unwrap_or("");
        if code.trim().is_empty() { continue; }
        let pat = item["match"].as_str().unwrap_or("").trim();
        if pat.is_empty() || pat == "*" || pat == "*://*/*" {
            css.push_str(code);
            css.push('\n');
        }
    }
    wv.set_user_styles(&css);
}

fn new_ctx_nonce(tab_id: u64) -> String {
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    format!(
        "{:x}-{tab_id}-{:x}",
        (nanos as u64) ^ (std::process::id() as u64).wrapping_mul(0x9e3779b97f4a7c15),
        (nanos >> 64) as u64
    )
}

fn ctx_action_js(nonce: &str, action: &str) -> String {
    let n = serde_json::to_string(nonce).unwrap_or_else(|_| "\"\"".into());
    let a = serde_json::to_string(action).unwrap_or_else(|_| "\"\"".into());
    format!(
        "(function(){{try{{var s=(window.getSelection&&window.getSelection().toString()||'').trim();\
         var sn=(document.body&&document.body.innerText||'').trim().slice(0,4000);\
         window.ipc.postMessage(JSON.stringify({{cmd:'ctx_action',nonce:{n},action:{a},text:s,title:document.title||'',url:location.href||'',snippet:sn}}));\
         }}catch(e){{}}}})()"
    )
}

// Voice command: Telegram's tinyasr engine + en-fa model + Silero VAD, embedded in the binary
// and unpacked under the icon cache dir so the app needs no network or extra install.
const TINYASR_CLI: &[u8] = include_bytes!("../vendor/tinyasr/tinyasr-cli");
const TINYASR_MODEL: &[u8] = include_bytes!("../vendor/tinyasr/en-fa.tzf");
const TINYASR_VAD: &[u8] = include_bytes!("../vendor/tinyasr/silero_vad.onnx");

// Light wake engine (openWakeWord, same pipeline as the Najm portal's light assistant mode).
const OWW_MEL: &[u8] = include_bytes!("../vendor/openwakeword/melspectrogram.onnx");
const OWW_EMBEDDING: &[u8] = include_bytes!("../vendor/openwakeword/embedding_model.onnx");
const OWW_WAKE_MODELS: [&[u8]; 3] = [
    include_bytes!("../vendor/openwakeword/hey_jarvis_v0.1.onnx"),
    include_bytes!("../vendor/openwakeword/alexa_v0.1.onnx"),
    include_bytes!("../vendor/openwakeword/hey_mycroft_v0.1.onnx"),
];
const OWW_WAKE_FILES: [&str; 3] = ["hey_jarvis_v0.1.onnx", "alexa_v0.1.onnx", "hey_mycroft_v0.1.onnx"];

fn tinyasr_dir() -> Option<PathBuf> {
    let dir = home().join(".local/share/hermes-lite/tinyasr");
    std::fs::create_dir_all(&dir).ok()?;
    for (name, bytes, mode) in [
        ("tinyasr-cli", TINYASR_CLI, 0o755),
        ("en-fa.tzf", TINYASR_MODEL, 0o644),
        ("silero_vad.onnx", TINYASR_VAD, 0o644),
        ("oww-melspectrogram.onnx", OWW_MEL, 0o644),
        ("oww-embedding_model.onnx", OWW_EMBEDDING, 0o644),
        ("oww-hey_jarvis_v0.1.onnx", OWW_WAKE_MODELS[0], 0o644),
        ("oww-alexa_v0.1.onnx", OWW_WAKE_MODELS[1], 0o644),
        ("oww-hey_mycroft_v0.1.onnx", OWW_WAKE_MODELS[2], 0o644),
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
/// 0 = «هی هرمس» (bundled tinyasr), 1 = light (openWakeWord ONNX)
static WAKE_ENGINE: AtomicU8 = AtomicU8::new(0);
/// 0 = hey_jarvis, 1 = alexa, 2 = hey_mycroft
static WAKE_MODEL: AtomicU8 = AtomicU8::new(0);
/// Bumped when the engine/model changes so a running scan restarts on the new engine.
static WAKE_GEN: AtomicU64 = AtomicU64::new(0);
/// "saved session" option: persist restored tabs while enabled (config `savedSession`).
static SAVE_SESSION_ENABLED: AtomicBool = AtomicBool::new(true);
static VOICE_RECORDING: AtomicBool = AtomicBool::new(false);

fn apply_wake_config(cfg: &Value) {
    let engine = if cfg["wakeEngine"].as_str() == Some("light") { 1 } else { 0 };
    let model = match cfg["wakeModel"].as_str() {
        Some("alexa") => 1,
        Some("hey_mycroft") => 2,
        _ => 0,
    };
    if WAKE_ENGINE.load(Ordering::Relaxed) != engine || WAKE_MODEL.load(Ordering::Relaxed) != model {
        WAKE_ENGINE.store(engine, Ordering::Relaxed);
        WAKE_MODEL.store(model, Ordering::Relaxed);
        WAKE_GEN.fetch_add(1, Ordering::Relaxed);
    }
}

fn wake_keep_going(gen: u64) -> bool {
    WAKE_ENABLED.load(Ordering::Relaxed)
        && !VOICE_RECORDING.load(Ordering::Relaxed)
        && WAKE_GEN.load(Ordering::Relaxed) == gen
}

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

/// Light wake engine (openWakeWord): Silero VAD gates 80 ms chunks through melspectrogram ->
/// embedding -> wake model, all tiny ONNX graphs run by tract (pure Rust, no extra runtime).
/// Port of the Najm portal `wake-worker.js` light pipeline; ~3% CPU idle (VAD only).
mod light_wake {
    use super::*;
    use tract_onnx::prelude::*;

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
    }

    impl LightWake {
        pub fn new(model: u8) -> Option<Self> {
            let dir = tinyasr_dir()?;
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
                // JS starts with an empty tail; zero padding keeps the mel input fixed at 1760.
                tail: vec![0.0; OWW_TAIL],
                pending: Vec::new(),
                pred_count: 0,
                above: 0,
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
    }
}

fn wake_scan<R: Read>(r: &mut R, js_tx: &mpsc::Sender<String>) -> bool {
    let gen = WAKE_GEN.load(Ordering::Relaxed);
    scan_audio(
        r,
        || wake_keep_going(gen),
        wake_phrase,
        "window.__shortcut && window.__shortcut(\"voice\")",
        js_tx,
    )
}

/// Light-engine listen loop: openWakeWord ONNX + Silero VAD on the same raw arecord stream.
fn wake_listen_light(js_tx: &mpsc::Sender<String>) -> bool {
    let Some(mut child) = raw_arecord() else {
        return false;
    };
    let model = WAKE_MODEL.load(Ordering::Relaxed);
    let gen = WAKE_GEN.load(Ordering::Relaxed);
    let mut loaded = false;
    if let Some(mut out) = child.stdout.take() {
        if let Some(mut lw) = light_wake::LightWake::new(model) {
            loaded = true;
            if lw.scan(&mut out, || wake_keep_going(gen) && WAKE_ENGINE.load(Ordering::Relaxed) == 1) {
                let _ = js_tx.send("window.__shortcut && window.__shortcut(\"voice\")".into());
            }
        }
    }
    let _ = child.kill();
    let _ = child.wait();
    loaded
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
        let light = WAKE_ENGINE.load(Ordering::Relaxed) == 1;
        if !(if light { wake_listen_light(&js_tx) } else { wake_listen_once(&js_tx) }) {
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
    fn light_wake_detects_matching_openwakeword_model_only() {
        let wav = include_bytes!("../vendor/openwakeword/alexa_test.wav");
        let start = wav.windows(4).position(|w| w == b"data").expect("wav data chunk");
        let len = u32::from_le_bytes(wav[start + 4..start + 8].try_into().unwrap()) as usize;
        let mut pcm = vec![0u8; 2 * 32000]; // 2 s of silence before the clip
        pcm.extend_from_slice(&wav[start + 8..start + 8 + len]);
        assert!(
            light_wake::LightWake::new(1)
                .expect("alexa model loads")
                .scan(&mut std::io::Cursor::new(pcm.clone()), || true),
            "alexa clip must wake the alexa model"
        );
        assert!(
            !light_wake::LightWake::new(0)
                .expect("hey_jarvis model loads")
                .scan(&mut std::io::Cursor::new(pcm), || true),
            "alexa clip must not wake the hey_jarvis model"
        );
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
fn icon_file(data: &[u8], name: &str) -> Option<PathBuf> {
    let dir = home().join(".local/share/hermes-lite");
    let path = dir.join(name);
    if std::fs::metadata(&path).map(|m| m.len()).unwrap_or(0) != data.len() as u64 {
        std::fs::create_dir_all(&dir).ok()?;
        std::fs::write(&path, data).ok()?;
    }
    Some(path)
}

fn icon_path() -> Option<PathBuf> {
    icon_file(ICON, "icon.png")
}

/// Icon of the detached Hermes Browser window: the same portrait plus a flat globe badge,
/// so the taskbar/Alt-Tab entry differs from the chat window. Pairs with WM_CLASS
/// `hermes-lite-browser` → ~/.local/share/applications/ac.najm.hermes-lite-browser.desktop.
fn browser_icon_path() -> Option<PathBuf> {
    icon_file(BROWSER_ICON, "browser-icon.png")
}

fn config_path() -> PathBuf {
    home().join(".config/hermes-lite/config.json")
}

static CONFIG_CACHE: OnceLock<Mutex<Option<(PathBuf, Option<(u64, u128)>, Value)>>> = OnceLock::new();

fn file_stamp(path: &Path) -> Option<(u64, u128)> {
    let md = std::fs::metadata(path).ok()?;
    let mtime = md
        .modified()
        .ok()?
        .duration_since(std::time::UNIX_EPOCH)
        .ok()?
        .as_nanos();
    Some((md.len(), mtime))
}

fn load_config() -> Value {
    let path = config_path();
    let stamp = file_stamp(&path);
    let cache = CONFIG_CACHE.get_or_init(|| Mutex::new(None));
    {
        let guard = cache.lock().unwrap_or_else(|e| e.into_inner());
        if let Some((cp, cs, val)) = guard.as_ref() {
            if *cp == path && *cs == stamp {
                return val.clone();
            }
        }
    }
    let val = std::fs::read_to_string(&path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_else(|| json!({
            "font": "Inter", "mono": "JetBrains Mono", "size": 15, "theme": "light",
            "vaultEnabled": false, "vaultNotes": false, "vaultRecentFolders": [], "vaultLearnLast": false,
            "vaultSyncBrowser": false, "vaultSyncChats": false, "vaultSyncInterval": 30,
            "vaultSyncTrigger": true, "vaultSyncThinking": false
        }));
    *cache.lock().unwrap_or_else(|e| e.into_inner()) = Some((path, stamp, val.clone()));
    val
}

// ---------- routing proxy (xray) ----------
// Local HTTP proxy 127.0.0.1:PROXY_PORT run as the systemd user unit `hermes-proxy`:
// Iran + the user's own list go direct, everything else through the upstream proxy
// (Max's VPN). The in-app browser and the gateway's LLM traffic both point here.
const PROXY_PORT: u16 = 10990;

fn proxy_config_file() -> PathBuf {
    home().join(".config/hermes-lite/proxy.json")
}

fn proxy_geo_dir() -> PathBuf {
    home().join(".local/share/hermes-lite/geo")
}

fn proxy_unit_file() -> PathBuf {
    home().join(".config/systemd/user/hermes-proxy.service")
}

fn xray_bin() -> PathBuf {
    let local = home().join(".local/bin/xray");
    if local.exists() { local } else { PathBuf::from("xray") }
}

/// xray reads geoip.dat/geosite.dat from XRAY_LOCATION_ASSET; borrow v2rayN's copies once
/// instead of downloading (Iran direct = geoip:ir + geosite:category-ir).
fn ensure_geo_assets() -> Result<(), String> {
    let dir = proxy_geo_dir();
    let missing: Vec<&str> = ["geoip.dat", "geosite.dat"]
        .iter()
        .copied()
        .filter(|f| !dir.join(f).exists())
        .collect();
    if missing.is_empty() {
        return Ok(());
    }
    let src = home().join(".local/share/v2rayN/bin");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    for f in missing {
        std::fs::copy(src.join(f), dir.join(f)).map_err(|e| format!("{f}: {e}"))?;
    }
    Ok(())
}

/// "socks5://127.0.0.1:10808" (or a bare host:port) -> xray outbound; empty = no upstream.
fn upstream_outbound(url: &str) -> Option<Value> {
    let url = url.trim();
    if url.is_empty() {
        return None;
    }
    let (scheme, rest) = match url.split_once("://") {
        Some((s, r)) => (s.to_ascii_lowercase(), r),
        None => ("socks".to_string(), url),
    };
    let (host, port) = rest.trim_end_matches('/').rsplit_once(':')?;
    let port: u16 = port.parse().ok()?;
    if host.trim().is_empty() {
        return None;
    }
    let proto = if scheme.starts_with("http") { "http" } else { "socks" };
    Some(json!({"tag": "vpn", "protocol": proto, "settings": {"servers": [{"address": host.trim(), "port": port}]}}))
}

/// One entry per line: a domain ("example.com" -> domain:example.com), a v2ray rule
/// token (domain:/full:/keyword:/geosite:/geoip:), or a CIDR/IP.
fn split_direct(text: &str) -> (Vec<String>, Vec<String>) {
    let (mut domains, mut ips) = (Vec::new(), Vec::new());
    for line in text.lines() {
        let l = line.trim();
        if l.is_empty() || l.starts_with('#') {
            continue;
        }
        let low = l.to_ascii_lowercase();
        if ["domain:", "full:", "keyword:", "regexp:", "geosite:"].iter().any(|p| low.starts_with(p)) {
            domains.push(l.to_string());
        } else if low.starts_with("geoip:") {
            ips.push(l.to_string());
        } else if l.contains('/') || l.contains(':') || l.chars().all(|c| c.is_ascii_digit() || c == '.') {
            ips.push(l.to_string());
        } else {
            domains.push(format!("domain:{l}"));
        }
    }
    (domains, ips)
}

fn build_proxy_config(cfg: &Value) -> Value {
    let upstream = if cfg["proxyOn"].as_bool().unwrap_or(true) {
        cfg["proxyUpstream"].as_str().unwrap_or("")
    } else {
        ""
    };
    let (cdoms, cips) = split_direct(cfg["proxyDirect"].as_str().unwrap_or(""));
    let up = upstream_outbound(upstream);
    let has_up = up.is_some();
    let mut outbounds = Vec::new();
    if let Some(up) = up {
        outbounds.push(up);
    }
    outbounds.push(json!({"tag": "direct", "protocol": "freedom"}));
    let mut rules = Vec::new();
    if !cdoms.is_empty() {
        rules.push(json!({"type": "field", "domain": cdoms, "outboundTag": "direct"}));
    }
    if !cips.is_empty() {
        rules.push(json!({"type": "field", "ip": cips, "outboundTag": "direct"}));
    }
    // Iranian ISPs answer filtered domains with a 10.10.34.x sinkhole; trusting that answer
    // would send the site "direct" to a dead IP (and geoip:private would match it anyway).
    if has_up {
        rules.push(json!({"type": "field", "ip": ["10.10.34.0/24"], "outboundTag": "vpn"}));
    }
    if cfg["proxyIran"].as_bool().unwrap_or(true) {
        rules.push(json!({"type": "field", "domain": ["geosite:category-ir", "regexp:\\.ir$"], "outboundTag": "direct"}));
        rules.push(json!({"type": "field", "ip": ["geoip:ir"], "outboundTag": "direct"}));
    }
    rules.push(json!({"type": "field", "ip": ["geoip:private"], "outboundTag": "direct"}));
    json!({
        "log": {"loglevel": "warning"},
        "inbounds": [{"tag": "in", "listen": "127.0.0.1", "port": PROXY_PORT, "protocol": "http", "settings": {}}],
        "outbounds": outbounds,
        "routing": {"domainStrategy": "AsIs", "rules": rules}
    })
}

/// Write proxy.json + the systemd unit and restart the service. Skipped when the generated
/// config is identical (the UI saves the whole config object on every unrelated change).
fn apply_proxy(cfg: &Value) -> Result<(), String> {
    let text = serde_json::to_string_pretty(&build_proxy_config(cfg)).unwrap();
    let file = proxy_config_file();
    let unit = proxy_unit_file();
    let old = std::fs::read_to_string(&file).ok();
    if old.as_deref() == Some(text.as_str()) && unit.exists() {
        return Ok(());
    }
    ensure_geo_assets()?;
    std::fs::create_dir_all(file.parent().unwrap()).map_err(|e| e.to_string())?;
    std::fs::write(&file, &text).map_err(|e| e.to_string())?;
    let test = Command::new(xray_bin())
        .args(["run", "-test", "-config"])
        .arg(&file)
        .env("XRAY_LOCATION_ASSET", proxy_geo_dir())
        .output();
    if !matches!(&test, Ok(o) if o.status.success()) {
        // Keep the last working rules; the running service must not lose its config.
        match &old {
            Some(o) => { let _ = std::fs::write(&file, o); }
            None => { let _ = std::fs::remove_file(&file); }
        }
        let raw = match test {
            Ok(o) => format!("{}{}", String::from_utf8_lossy(&o.stdout), String::from_utf8_lossy(&o.stderr)),
            Err(e) => e.to_string(),
        };
        let tail = raw.lines().rev().find(|l| !l.trim().is_empty()).unwrap_or("invalid config");
        return Err(format!("xray: {}", tail.trim()));
    }
    std::fs::create_dir_all(unit.parent().unwrap()).map_err(|e| e.to_string())?;
    let unit_txt = format!(
        "[Unit]\nDescription=Hermes routing proxy (hermes-lite)\nAfter=network-online.target\n\n[Service]\nType=simple\nEnvironment=XRAY_LOCATION_ASSET={}\nExecStart={} run -config {}\nRestart=always\nRestartSec=2\n\n[Install]\nWantedBy=default.target\n",
        proxy_geo_dir().display(),
        xray_bin().display(),
        file.display()
    );
    std::fs::write(&unit, unit_txt).map_err(|e| e.to_string())?;
    for args in [&["--user", "daemon-reload"][..], &["--user", "enable", "hermes-proxy"][..], &["--user", "restart", "hermes-proxy"][..]] {
        let out = Command::new("systemctl").args(args).output().map_err(|e| e.to_string())?;
        if !out.status.success() {
            return Err(format!("systemctl {}: {}", args.join(" "), String::from_utf8_lossy(&out.stderr).trim()));
        }
    }
    Ok(())
}

// ---------- SSH SOCKS tunnel ----------
// A separate systemd user unit brings up `ssh -D 127.0.0.1:10800` for the host picked in
// Settings → Proxy; the routing proxy above then uses it as its upstream.
const SSH_PROXY_PORT: u16 = 10800;

fn ssh_unit_file() -> PathBuf {
    home().join(".config/systemd/user/hermes-ssh-proxy.service")
}

/// Parse the Host blocks of an OpenSSH client config into UI rows.
/// Blocks without HostName, with ProxyCommand, or with wildcard aliases are skipped;
/// duplicates by (host, port, user) keep the first.
fn ssh_hosts_from(text: &str) -> Vec<Value> {
    #[derive(Default)]
    struct Block {
        name: String,
        host: String,
        user: String,
        port: u16,
        proxy_command: bool,
        wildcard: bool,
    }
    fn flush(out: &mut Vec<Value>, seen: &mut HashSet<(String, u16, String)>, block: Option<Block>) {
        let Some(b) = block else { return };
        if b.name.is_empty() || b.wildcard || b.host.is_empty() || b.proxy_command {
            return;
        }
        if !seen.insert((b.host.clone(), b.port, b.user.clone())) {
            return;
        }
        out.push(json!({"name": b.name, "host": b.host, "user": b.user, "port": b.port}));
    }
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    let mut cur: Option<Block> = None;
    for raw in text.lines() {
        let line = raw.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let (key, rest) = match line.split_once(char::is_whitespace) {
            Some((k, r)) => (k.to_ascii_lowercase(), r.trim()),
            None => (line.to_ascii_lowercase(), ""),
        };
        match key.as_str() {
            "host" => {
                flush(&mut out, &mut seen, cur.take());
                let aliases: Vec<&str> = rest.split_whitespace().collect();
                let name = aliases.first().copied().unwrap_or("").to_string();
                let wildcard = aliases.is_empty()
                    || aliases.iter().any(|a| a.chars().any(|c| matches!(c, '*' | '?' | '!' | '[')));
                cur = Some(Block { name, port: 22, wildcard, ..Default::default() });
            }
            "match" => {
                flush(&mut out, &mut seen, cur.take());
            }
            "hostname" => {
                if let Some(b) = cur.as_mut() {
                    b.host = rest.to_string();
                }
            }
            "user" => {
                if let Some(b) = cur.as_mut() {
                    b.user = rest.to_string();
                }
            }
            "port" => {
                if let Some(b) = cur.as_mut() {
                    b.port = rest.parse::<u16>().unwrap_or(22);
                }
            }
            "proxycommand" => {
                if let Some(b) = cur.as_mut() {
                    b.proxy_command = true;
                }
            }
            _ => {}
        }
    }
    flush(&mut out, &mut seen, cur);
    out
}

fn ssh_hosts() -> Vec<Value> {
    let text = std::fs::read_to_string(home().join(".ssh/config")).unwrap_or_default();
    ssh_hosts_from(&text)
}

fn ssh_unit_text(host: &str) -> String {
    format!(
        "[Unit]\nDescription=Hermes SSH SOCKS proxy (hermes-lite)\nAfter=network-online.target\n\n[Service]\nType=simple\nExecStart=/usr/bin/ssh -N -D 127.0.0.1:{} -o ExitOnForwardFailure=yes -o BatchMode=yes -o ServerAliveInterval=30 -o ServerAliveCountMax=3 {}\nRestart=always\nRestartSec=5\n\n[Install]\nWantedBy=default.target\n",
        SSH_PROXY_PORT, host
    )
}

fn ssh_systemctl(args: &[&str]) -> Result<(), String> {
    let out = Command::new("systemctl")
        .arg("--user")
        .args(args)
        .output()
        .map_err(|e| e.to_string())?;
    if !out.status.success() {
        return Err(format!(
            "systemctl --user {}: {}",
            args.join(" "),
            String::from_utf8_lossy(&out.stderr).trim()
        ));
    }
    Ok(())
}

fn apply_ssh_proxy(cfg: &Value) -> Result<(), String> {
    let host = cfg["sshProxyHost"].as_str().unwrap_or("").trim();
    let unit = ssh_unit_file();
    if host.is_empty() {
        if unit.exists() {
            let _ = Command::new("systemctl")
                .args(["--user", "disable", "--now", "hermes-ssh-proxy"])
                .output();
            let _ = std::fs::remove_file(&unit);
            let _ = Command::new("systemctl").args(["--user", "daemon-reload"]).output();
        }
        return Ok(());
    }
    if !ssh_hosts().iter().any(|h| h["name"].as_str() == Some(host)) {
        return Err(format!("ssh host not found: {host}"));
    }
    let text = ssh_unit_text(host);
    let old = std::fs::read_to_string(&unit).ok();
    let changed = old.as_deref() != Some(text.as_str());
    if changed {
        std::fs::create_dir_all(unit.parent().unwrap()).map_err(|e| e.to_string())?;
        std::fs::write(&unit, &text).map_err(|e| e.to_string())?;
        ssh_systemctl(&["daemon-reload"])?;
    }
    ssh_systemctl(&["enable", "hermes-ssh-proxy"])?;
    let action = if changed { "restart" } else { "start" };
    ssh_systemctl(&[action, "hermes-ssh-proxy"])?;
    Ok(())
}

/// Hosts the preview WebViews reach WITHOUT the routing proxy: a WebSocket upgrade sent
/// through an HTTP proxy (xray's inbound) is answered 404, so loopback pages (dsh web on
/// 127.0.0.1:3080, a dev server on localhost) only work when WebKit dials them directly.
/// Mirrors the gateway drop-in's NO_PROXY (localhost,127.0.0.1,::1).
fn proxy_bypass_hosts() -> &'static [&'static str] {
    &["localhost", "127.0.0.1", "::1"]
}

#[allow(dead_code)]
fn apply_proxy_with_bypass(_wv: &HqWebView) {
    // QtWebEngine applies --proxy-server and --proxy-bypass-list globally at startup in hq_app_init.
}

/// Only the proxy keys; everything else in config.json re-saves on unrelated actions.
fn proxy_sig(cfg: &Value) -> String {
    json!([cfg["proxyUpstream"], cfg["proxyIran"], cfg["proxyDirect"], cfg["proxyOn"], cfg["sshProxyHost"]]).to_string()
}

// ---------- Identity & Location (fingerprint spoofing) ----------
//
// The same host rule is implemented three times (Rust here, the Qt header interceptor in
// qt/hermes_qt.cpp and the in-page shim in assets/identity-spoof.js). Keep them in sync:
// a host is direct when it is empty/local/private, matches a `proxyDirect` line (simple
// domain, `domain:`, `full:` or `keyword:`; regexp:/geosite:/geoip: are not evaluable
// locally and are ignored), or is an Iranian `.ir` host while `proxyIran` is on.

const EGRESS_PROBE_URLS: [&str; 3] = [
    "https://icanhazip.com",
    "https://api.ip.sb/ip",
    "https://checkip.amazonaws.com",
];

struct IdentityOs {
    token: &'static str,
    platform: &'static str,
    sec_platform: &'static str,
    platform_version: &'static str,
    mobile: bool,
    architecture: &'static str,
    model: &'static str,
}

fn identity_os_info(os: &str) -> IdentityOs {
    match os {
        "win11" => IdentityOs {
            token: "Windows NT 10.0; Win64; x64",
            platform: "Win32",
            sec_platform: "Windows",
            platform_version: "15.0.0",
            mobile: false,
            architecture: "x86",
            model: "",
        },
        "win10" => IdentityOs {
            token: "Windows NT 10.0; Win64; x64",
            platform: "Win32",
            sec_platform: "Windows",
            platform_version: "10.0.0",
            mobile: false,
            architecture: "x86",
            model: "",
        },
        "macos" => IdentityOs {
            token: "Macintosh; Intel Mac OS X 10_15_7",
            platform: "MacIntel",
            sec_platform: "macOS",
            platform_version: "15.0.0",
            mobile: false,
            architecture: "x86",
            model: "",
        },
        "android" => IdentityOs {
            token: "Linux; Android 14; Pixel 8",
            platform: "Linux armv8l",
            sec_platform: "Android",
            platform_version: "14.0.0",
            mobile: true,
            architecture: "arm",
            model: "Pixel 8",
        },
        "ios" => IdentityOs {
            token: "iPhone; CPU iPhone OS 18_0 like Mac OS X",
            platform: "iPhone",
            sec_platform: "iOS",
            platform_version: "18.0.0",
            mobile: true,
            architecture: "arm",
            model: "iPhone",
        },
        _ => IdentityOs {
            token: "X11; Linux x86_64",
            platform: "Linux x86_64",
            sec_platform: "Linux",
            platform_version: "6.0.0",
            mobile: false,
            architecture: "x86",
            model: "",
        },
    }
}

fn identity_browser(browser: &str) -> &'static str {
    match browser {
        "edge" => "edge",
        "firefox" => "firefox",
        "safari" => "safari",
        _ => "chrome",
    }
}

fn identity_ua(browser: &str, os: &str) -> String {
    let os_key = match os {
        "win11" | "win10" | "macos" | "linux" | "android" | "ios" => os,
        _ => "linux",
    };
    let info = identity_os_info(os_key);
    let token = info.token;
    match identity_browser(browser) {
        "firefox" => {
            if os_key == "android" {
                "Mozilla/5.0 (Android 14; Mobile; rv:133.0) Gecko/133.0 Firefox/133.0".to_string()
            } else if os_key == "ios" {
                format!(
                    "Mozilla/5.0 ({token}) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/133.0 Mobile/15E148 Safari/605.1.15"
                )
            } else {
                format!("Mozilla/5.0 ({token}; rv:133.0) Gecko/20100101 Firefox/133.0")
            }
        }
        "safari" => {
            if os_key == "ios" {
                format!(
                    "Mozilla/5.0 ({token}) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1"
                )
            } else {
                format!(
                    "Mozilla/5.0 ({token}) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15"
                )
            }
        }
        "edge" => {
            let base = identity_ua("chrome", os_key);
            match os_key {
                "android" => format!("{base} EdgA/134.0.0.0"),
                "ios" => format!("{base} EdgiOS/134.0.0.0"),
                _ => format!("{base} Edg/134.0.0.0"),
            }
        }
        _ => {
            if os_key == "android" {
                format!(
                    "Mozilla/5.0 ({token}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Mobile Safari/537.36"
                )
            } else if os_key == "ios" {
                format!(
                    "Mozilla/5.0 ({token}) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/134.0.0.0 Mobile/15E148 Safari/604.1"
                )
            } else {
                format!(
                    "Mozilla/5.0 ({token}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36"
                )
            }
        }
    }
}

fn identity_brand_rows(browser: &str, full: bool) -> Vec<Vec<&'static str>> {
    let (third, v, fv) = ("Not_A Brand", "24", "24.0.0.0");
    let second = if browser == "edge" { "Microsoft Edge" } else { "Google Chrome" };
    if full {
        vec![
            vec!["Chromium", "134.0.0.0"],
            vec![second, "134.0.0.0"],
            vec![third, fv],
        ]
    } else {
        vec![vec!["Chromium", "134"], vec![second, "134"], vec![third, v]]
    }
}

fn identity_payload(cfg: &Value) -> Value {
    let browser = identity_browser(cfg["idBrowser"].as_str().unwrap_or("chrome"));
    let os_key = match cfg["idOs"].as_str().unwrap_or("linux") {
        "win11" | "win10" | "macos" | "linux" | "android" | "ios" => cfg["idOs"].as_str().unwrap_or("linux"),
        _ => "linux",
    };
    let os = identity_os_info(os_key);
    let proxy_active = identity_proxy_active(cfg);
    let loc = identity_loc(cfg);
    let ua_data = if browser == "firefox" || browser == "safari" {
        Value::Null
    } else {
        json!({
            "platform": os.sec_platform,
            "mobile": os.mobile,
            "brands": identity_brand_rows(browser, false),
            "hi": {
                "architecture": os.architecture,
                "bitness": "64",
                "model": os.model,
                "platformVersion": os.platform_version,
                "uaFullVersion": "134.0.0.0",
                "fullVersionList": identity_brand_rows(browser, true),
            }
        })
    };
    json!({
        "on": cfg["idEnabled"].as_bool() == Some(true),
        "scope": if cfg["idScope"].as_str() == Some("all") { "all" } else { "proxy" },
        "proxyActive": proxy_active,
        "proxyIran": cfg["proxyIran"].as_bool() != Some(false),
        "proxyDirect": cfg["proxyDirect"].as_str().unwrap_or(""),
        "tz": cfg["idTz"].as_str().unwrap_or("").trim(),
        "loc": loc.map(|(lat, lon)| json!([lat, lon])).unwrap_or(Value::Null),
        "ua": identity_ua(browser, os_key),
        "platform": os.platform,
        "uaData": ua_data,
    })
}

/// Config handed to the Qt header interceptor (the same JSON payload the in-page shim reads).
fn identity_http_config(cfg: &Value) -> Value {
    identity_payload(cfg)
}

fn identity_spoof_js(cfg: &Value) -> String {
    format!("window.__hlIdentityCfg = {};\n{}", identity_payload(cfg), IDENTITY_SPOOF_JS)
}

/// Signature of every config key that can change the spoofed identity or the host rule.
fn identity_sig(cfg: &Value) -> String {
    json!([
        cfg["idEnabled"],
        cfg["idScope"],
        cfg["idTz"],
        cfg["idLat"],
        cfg["idLon"],
        cfg["idBrowser"],
        cfg["idOs"],
        cfg["idMacEnabled"],
        cfg["idMacSeed"],
        cfg["proxyOn"],
        cfg["proxyUpstream"],
        cfg["proxyIran"],
        cfg["proxyDirect"],
    ])
    .to_string()
}

fn identity_norm_host(host: &str) -> String {
    let mut s = host.trim().to_ascii_lowercase();
    if s.starts_with('[') {
        if let Some(end) = s.find(']') {
            s = s[1..end].to_string();
        }
    } else if let Some(first) = s.find(':') {
        if Some(first) == s.rfind(':') {
            let port = &s[first + 1..];
            if !port.is_empty() && port.chars().all(|c| c.is_ascii_digit()) {
                s.truncate(first);
            }
        }
    }
    while s.len() > 1 && s.ends_with('.') {
        s.pop();
    }
    s
}

fn identity_ipv4(s: &str) -> Option<[u8; 4]> {
    let parts: Vec<&str> = s.split('.').collect();
    if parts.len() != 4 {
        return None;
    }
    let mut out = [0u8; 4];
    for (i, p) in parts.iter().enumerate() {
        if p.is_empty() || p.len() > 3 || !p.chars().all(|c| c.is_ascii_digit()) {
            return None;
        }
        let n: u32 = p.parse().ok()?;
        if n > 255 {
            return None;
        }
        out[i] = n as u8;
    }
    Some(out)
}

fn identity_proxy_active(cfg: &Value) -> bool {
    cfg["proxyOn"].as_bool() != Some(false)
        && !cfg["proxyUpstream"].as_str().unwrap_or("").trim().is_empty()
}

fn identity_host_is_direct(cfg: &Value, host: &str) -> bool {
    let host = identity_norm_host(host);
    if host.is_empty() {
        return true;
    }
    if host == "localhost" || host.ends_with(".localhost") {
        return true;
    }
    if host == "::1" {
        return true;
    }
    if host.ends_with(".local") {
        return true;
    }
    if let Some(ip) = identity_ipv4(&host) {
        if ip[0] == 127
            || ip[0] == 10
            || (ip[0] == 172 && (16..=31).contains(&ip[1]))
            || (ip[0] == 192 && ip[1] == 168)
        {
            return true;
        }
    }
    let direct = cfg["proxyDirect"].as_str().unwrap_or("");
    for raw in direct.lines() {
        let t = raw.trim();
        if t.is_empty() || t.starts_with('#') || t.starts_with("//") {
            continue;
        }
        if t.starts_with("regexp:") || t.starts_with("geosite:") || t.starts_with("geoip:") {
            continue;
        }
        if let Some(rest) = t.strip_prefix("domain:") {
            let r = rest.trim().to_ascii_lowercase();
            if !r.is_empty() && (host == r || host.ends_with(&format!(".{r}"))) {
                return true;
            }
            continue;
        }
        if let Some(rest) = t.strip_prefix("full:") {
            let r = rest.trim().to_ascii_lowercase();
            if !r.is_empty() && host == r {
                return true;
            }
            continue;
        }
        if let Some(rest) = t.strip_prefix("keyword:") {
            let r = rest.trim().to_ascii_lowercase();
            if !r.is_empty() && host.contains(&r) {
                return true;
            }
            continue;
        }
        if t.contains('/') || t.contains(':') {
            continue;
        }
        let token = t.to_ascii_lowercase();
        if token.chars().all(|c| c.is_ascii_digit() || c == '.') {
            if identity_ipv4(&token).is_some() && host == token {
                return true;
            }
        } else if host == token || host.ends_with(&format!(".{token}")) {
            return true;
        }
    }
    if cfg["proxyIran"].as_bool() != Some(false) && (host == "ir" || host.ends_with(".ir")) {
        return true;
    }
    false
}

fn identity_site_is_proxied(cfg: &Value, host: &str) -> bool {
    identity_proxy_active(cfg) && !identity_host_is_direct(cfg, host)
}

fn identity_applies(cfg: &Value, host: &str) -> bool {
    cfg["idEnabled"].as_bool() == Some(true)
        && (cfg["idScope"].as_str() == Some("all") || identity_site_is_proxied(cfg, host))
}

/// parseFloat()-like number prefix (the UI stores lat/lon as strings).
fn identity_parse_f64(raw: &str) -> Option<f64> {
    let s = raw.trim();
    if s.is_empty() {
        return None;
    }
    let bytes = s.as_bytes();
    let mut i = 0usize;
    if bytes[i] == b'+' || bytes[i] == b'-' {
        i += 1;
    }
    let mut saw_digit = false;
    while i < bytes.len() && bytes[i].is_ascii_digit() {
        i += 1;
        saw_digit = true;
    }
    if i < bytes.len() && bytes[i] == b'.' {
        i += 1;
        while i < bytes.len() && bytes[i].is_ascii_digit() {
            i += 1;
            saw_digit = true;
        }
    }
    if !saw_digit {
        return None;
    }
    if i < bytes.len() && (bytes[i] == b'e' || bytes[i] == b'E') {
        let mut j = i + 1;
        if j < bytes.len() && (bytes[j] == b'+' || bytes[j] == b'-') {
            j += 1;
        }
        let mut exp_digit = false;
        while j < bytes.len() && bytes[j].is_ascii_digit() {
            j += 1;
            exp_digit = true;
        }
        if exp_digit {
            i = j;
        }
    }
    let n = s[..i].parse::<f64>().ok()?;
    if n.is_finite() {
        Some(n)
    } else {
        None
    }
}

fn identity_loc(cfg: &Value) -> Option<(f64, f64)> {
    let lat = identity_parse_f64(cfg["idLat"].as_str().unwrap_or(""))?;
    let lon = identity_parse_f64(cfg["idLon"].as_str().unwrap_or(""))?;
    if (-90.0..=90.0).contains(&lat) && (-180.0..=180.0).contains(&lon) {
        Some((lat, lon))
    } else {
        None
    }
}

fn identity_valid_ipv4(s: &str) -> bool {
    identity_ipv4(s).is_some()
}

fn identity_valid_ip(s: &str) -> bool {
    identity_valid_ipv4(s) || s.parse::<std::net::Ipv6Addr>().is_ok()
}

/// First non-empty, non-JSON response line that looks like an IP (IPv4 or simple IPv6).
fn identity_parse_ip(text: &str) -> Option<String> {
    for raw in text.lines() {
        let line = raw.trim();
        if line.is_empty() {
            continue;
        }
        if line.starts_with('{') {
            if let Ok(v) = serde_json::from_str::<Value>(line) {
                for key in ["ip", "origin", "address"] {
                    if let Some(ip) = v[key].as_str() {
                        let ip = ip.trim();
                        if identity_valid_ip(ip) {
                            return Some(ip.to_string());
                        }
                    }
                }
            }
            continue;
        }
        if line.starts_with('[') {
            continue;
        }
        if identity_valid_ip(line) {
            return Some(line.to_string());
        }
        return None;
    }
    None
}

fn identity_fetch_ip(proxy: Option<&str>) -> Result<String, String> {
    let mut builder = ureq::Agent::config_builder().timeout_global(Some(Duration::from_secs(4)));
    match proxy {
        Some(p) => {
            let px = ureq::Proxy::new(p).map_err(|e| format!("proxy: {e}"))?;
            builder = builder.proxy(Some(px));
        }
        // Never inherit HTTP_PROXY/HTTPS_PROXY for the direct probe.
        None => {
            builder = builder.proxy(None);
        }
    }
    let agent = builder.build().new_agent();
    let mut last_err = "no response".to_string();
    for url in EGRESS_PROBE_URLS {
        match agent
            .get(url)
            .header("User-Agent", "Mozilla/5.0 (X11; Linux x86_64)")
            .call()
        {
            Ok(mut resp) => {
                if resp.status().as_u16() != 200 {
                    last_err = format!("{url}: HTTP {}", resp.status().as_u16());
                    continue;
                }
                match resp.body_mut().read_to_string() {
                    Ok(body) => match identity_parse_ip(&body) {
                        Some(ip) => return Ok(ip),
                        None => last_err = format!("{url}: invalid IP response"),
                    },
                    Err(e) => last_err = format!("{url}: {e}"),
                }
            }
            Err(e) => last_err = format!("{url}: {e}"),
        }
    }
    Err(last_err)
}

const EGRESS_IP_TTL: Duration = Duration::from_secs(60);
static EGRESS_IP_CACHE: OnceLock<Mutex<(std::time::Instant, HashMap<&'static str, Result<String, String>>)>> =
    OnceLock::new();

fn identity_egress_ip(route: &'static str) -> Result<String, String> {
    let cache = EGRESS_IP_CACHE.get_or_init(|| Mutex::new((std::time::Instant::now(), HashMap::new())));
    {
        let guard = cache.lock().unwrap_or_else(|e| e.into_inner());
        if guard.0.elapsed() < EGRESS_IP_TTL {
            if let Some(res) = guard.1.get(route) {
                return res.clone();
            }
        }
    }
    let proxy_url = if route == "proxy" {
        Some(format!("http://127.0.0.1:{PROXY_PORT}"))
    } else {
        None
    };
    let result = identity_fetch_ip(proxy_url.as_deref());
    let mut guard = cache.lock().unwrap_or_else(|e| e.into_inner());
    if guard.0.elapsed() >= EGRESS_IP_TTL {
        guard.1.clear();
        guard.0 = std::time::Instant::now();
    }
    guard.1.insert(route, result.clone());
    result
}

fn identity_egress_cache_clear() {
    if let Some(cache) = EGRESS_IP_CACHE.get() {
        let mut guard = cache.lock().unwrap_or_else(|e| e.into_inner());
        guard.1.clear();
        guard.0 = std::time::Instant::now();
    }
}

/// ISO 6709 numeric coordinate pair (e.g. `+3541+05122`, `+353916+1394441`, `-3352+15113`).
fn parse_iso6709(s: &str) -> Option<(f64, f64)> {
    let s = s.trim();
    let bytes = s.as_bytes();
    if bytes.len() < 5 {
        return None;
    }
    let lat_sign = match bytes[0] {
        b'+' => 1.0,
        b'-' => -1.0,
        _ => return None,
    };
    let mut sep = None;
    for (i, b) in bytes.iter().enumerate().skip(1) {
        if *b == b'+' || *b == b'-' {
            sep = Some(i);
            break;
        }
    }
    let sep = sep?;
    let lat_digits = &s[1..sep];
    let lon_part = &s[sep..];
    let lon_sign = match lon_part.as_bytes()[0] {
        b'+' => 1.0,
        b'-' => -1.0,
        _ => return None,
    };
    let lon_digits = &lon_part[1..];
    if !lat_digits.bytes().all(|c| c.is_ascii_digit()) || !lon_digits.bytes().all(|c| c.is_ascii_digit()) {
        return None;
    }
    if !matches!(lat_digits.len(), 2 | 4 | 6) || !matches!(lon_digits.len(), 3 | 5 | 7) {
        return None;
    }
    let lat_deg = lat_digits[..2].parse::<f64>().ok()?;
    let lat_min = if lat_digits.len() >= 4 { lat_digits[2..4].parse::<f64>().ok()? } else { 0.0 };
    let lat_sec = if lat_digits.len() == 6 { lat_digits[4..6].parse::<f64>().ok()? } else { 0.0 };
    let lon_deg = lon_digits[..3].parse::<f64>().ok()?;
    let lon_min = if lon_digits.len() >= 5 { lon_digits[3..5].parse::<f64>().ok()? } else { 0.0 };
    let lon_sec = if lon_digits.len() == 7 { lon_digits[5..7].parse::<f64>().ok()? } else { 0.0 };
    if lat_min >= 60.0 || lat_sec >= 60.0 || lon_min >= 60.0 || lon_sec >= 60.0 {
        return None;
    }
    let lat = lat_sign * (lat_deg + lat_min / 60.0 + lat_sec / 3600.0);
    let lon = lon_sign * (lon_deg + lon_min / 60.0 + lon_sec / 3600.0);
    if !(-90.0..=90.0).contains(&lat) || !(-180.0..=180.0).contains(&lon) {
        return None;
    }
    Some((lat, lon))
}

fn identity_round6(v: f64) -> f64 {
    (v * 1_000_000.0).round() / 1_000_000.0
}

/// Representative coordinates per IANA timezone from the system tzdb (`zone.tab` first,
/// then `zone1970.tab`; the first source wins on duplicates). Empty object when neither
/// file is readable.
fn identity_tz_coords() -> Value {
    let mut map = serde_json::Map::new();
    let mut read_any = false;
    for path in ["/usr/share/zoneinfo/zone.tab", "/usr/share/zoneinfo/zone1970.tab"] {
        let Ok(text) = std::fs::read_to_string(path) else { continue };
        read_any = true;
        for line in text.lines() {
            let line = line.trim();
            if line.is_empty() || line.starts_with('#') {
                continue;
            }
            let cols: Vec<&str> = line.split('\t').collect();
            if cols.len() < 3 {
                continue;
            }
            let tz = cols[2].trim();
            if tz.is_empty() || map.contains_key(tz) {
                continue;
            }
            let Some((lat, lon)) = parse_iso6709(cols[1].trim()) else { continue };
            map.insert(tz.to_string(), json!([identity_round6(lat), identity_round6(lon)]));
        }
    }
    if !read_any {
        return Value::Object(map);
    }
    for tz in ["UTC", "Etc/UTC"] {
        if !map.contains_key(tz) {
            map.insert(tz.to_string(), json!([0.0, 0.0]));
        }
    }
    Value::Object(map)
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

fn is_dark_theme(name: &str) -> bool {
    matches!(
        name,
        "dark"
            | "midnight"
            | "forest"
            | "nord"
            | "amethyst"
            | "solarized-dark"
            | "gruvbox-dark"
            | "catppuccin-mocha"
            | "dracula"
            | "tokyo-night"
            | "one-dark"
            | "everforest"
    )
}

/// Config theme value -> concrete theme ("system" follows the desktop preference).
fn resolved_theme(cfg: &Value) -> &'static str {
    match cfg["theme"].as_str().unwrap_or("light") {
        "system" => os_theme(),
        t if is_dark_theme(t) => "dark",
        _ => "light",
    }
}

/// Config browser theme value -> concrete light/dark ("auto" follows the app theme).
fn resolved_browser_theme(cfg: &Value) -> &'static str {
    match cfg["pvTheme"].as_str().unwrap_or("auto") {
        "" | "auto" => resolved_theme(cfg),
        "system" => os_theme(),
        t if is_dark_theme(t) => "dark",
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

/// Extract the provider name stored on a session row (preferring model_config over billing_provider).
fn extract_session_provider(model_config: &str, billing_provider: &str) -> String {
    if !model_config.is_empty() {
        if let Ok(v) = serde_json::from_str::<Value>(model_config) {
            for cand in [
                v["provider"].as_str(),
                v["_context_route"]["provider"].as_str(),
                v["gateway_runtime"]["provider"].as_str(),
            ] {
                if let Some(s) = cand.map(str::trim).filter(|s| !s.is_empty()) {
                    return s.to_string();
                }
            }
        }
    }
    billing_provider.trim().to_string()
}

/// Recently used `(provider, model)` pairs ordered by latest session activity.
fn recent_models_in(conn: &rusqlite::Connection) -> Vec<Value> {
    let Ok(mut stmt) = conn.prepare(
        "SELECT model, COALESCE(billing_provider, ''), COALESCE(model_config, '')
         FROM sessions
         WHERE message_count > 0 AND hidden = 0 AND source NOT LIKE 'cron%'
           AND source NOT IN ('oneshot', 'tool')
           AND COALESCE(model, '') != ''
         ORDER BY COALESCE(last_activity_at, started_at) DESC",
    ) else {
        return Vec::new();
    };
    let mut seen = std::collections::HashSet::new();
    let mut out = Vec::new();
    let Ok(rows) = stmt.query_map([], |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, String>(2)?,
        ))
    }) else {
        return Vec::new();
    };
    for row in rows.flatten() {
        let model = row.0.trim().to_string();
        if model.is_empty() {
            continue;
        }
        let provider = extract_session_provider(&row.2, &row.1);
        if model == "default" && provider.is_empty() {
            continue;
        }
        if seen.insert((provider.clone(), model.clone())) {
            out.push(json!({ "model": model, "provider": provider }));
            if out.len() >= 40 {
                break;
            }
        }
    }
    out
}

/// Read recently used models from Hermes' state.db. Empty array when state.db is missing.
fn recent_models_from_db() -> Value {
    let Ok(conn) = rusqlite::Connection::open(home().join(".hermes/state.db")) else {
        return json!([]);
    };
    Value::Array(recent_models_in(&conn))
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
    let branch = git_out(&root, &["rev-parse", "--abbrev-ref", "HEAD"]).unwrap_or_default();
    json!({ "ok": true, "root": root, "branch": branch, "added": added_total, "removed": removed_total, "files": files })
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

/// Rename a conversation (state.db `sessions.title`, source `user` so the auto-titler keeps off it).
/// Titles are unique: a row already holding the wanted title is cleared first.
fn rename_session_in(conn: &mut rusqlite::Connection, sid: &str, title: &str) -> bool {
    let Ok(tx) = conn.transaction() else { return false };
    tx.execute(
        "UPDATE sessions SET title = NULL, title_source = NULL WHERE title = ?1 AND id != ?2",
        rusqlite::params![title, sid],
    )
    .is_ok()
        && tx
            .execute(
                "UPDATE sessions SET title = ?1, title_source = 'user' WHERE id = ?2",
                rusqlite::params![title, sid],
            )
            .map(|n| n > 0)
            .unwrap_or(false)
        && tx.commit().is_ok()
}

fn set_session_title(sid: &str, title: &str) -> bool {
    let title: String = title.chars().take(100).collect();
    let Ok(mut conn) = rusqlite::Connection::open(home().join(".hermes/state.db")) else {
        return false;
    };
    let _ = conn.busy_timeout(std::time::Duration::from_secs(3));
    rename_session_in(&mut conn, sid, &title)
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
        let _ = std::fs::write(&path, text);
    }
    let stamp = file_stamp(&path);
    let cache = CONFIG_CACHE.get_or_init(|| Mutex::new(None));
    *cache.lock().unwrap_or_else(|e| e.into_inner()) = Some((path, stamp, cfg.clone()));
}

fn geometry_path() -> PathBuf {
    home().join(".config/hermes-lite/window.json")
}

/// True when the custom 36px titlebar (the only place to drag the undecorated window)
/// lands inside a currently connected monitor's workarea.
fn geometry_visible(_x: i32, _y: i32, _w: i32) -> bool {
    true
}

fn browser_geometry_path() -> PathBuf {
    home().join(".config/hermes-lite/browser-window.json")
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
struct BrowserDockState {
    open: bool,
    undocked: bool,
    fill: bool,
}

impl BrowserDockState {
    fn normalized(self) -> Self {
        let open = self.open || self.undocked;
        let fill = open && self.fill;
        Self { open, undocked: self.undocked, fill }
    }
}

fn read_json_object(path: &Path) -> Option<Value> {
    std::fs::read_to_string(path)
        .ok()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok())
        .filter(|v| v.is_object())
}

fn write_json_atomic(path: &Path, v: &Value) {
    if let Some(dir) = path.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    if let Ok(text) = serde_json::to_string(v) {
        let tmp = path.with_extension("json.tmp");
        if std::fs::write(&tmp, text).is_ok() {
            let _ = std::fs::rename(tmp, path);
        }
    }
}

fn merge_geometry_json(existing: Option<Value>, w: i32, h: i32, maximized: bool) -> Option<Value> {
    let mut v = existing.filter(|x| x.is_object()).unwrap_or_else(|| json!({}));
    if maximized {
        v["max"] = json!(true);
        return Some(v);
    }
    if w < 400 || h < 300 {
        return None;
    }
    v["w"] = json!(w);
    v["h"] = json!(h);
    v["max"] = json!(false);
    Some(v)
}

fn merge_browser_dock_state_json(existing: Option<Value>, state: BrowserDockState) -> Value {
    let st = state.normalized();
    let mut v = existing.filter(|x| x.is_object()).unwrap_or_else(|| json!({}));
    v["open"] = json!(st.open);
    v["undocked"] = json!(st.undocked);
    v["fill"] = json!(st.fill);
    v
}

fn save_browser_dock_state_to(path: &Path, state: BrowserDockState) {
    let v = merge_browser_dock_state_json(read_json_object(path), state);
    write_json_atomic(path, &v);
}

fn resolve_browser_dock_state(
    browser_win_json: Option<&Value>,
    session_json: Option<&Value>,
    restore_session_enabled: bool,
) -> BrowserDockState {
    if let Some(bw) = browser_win_json {
        if bw["open"].is_boolean() || bw["undocked"].is_boolean() {
            let undocked = bw["undocked"].as_bool().unwrap_or(false);
            let open = bw["open"].as_bool().unwrap_or(undocked);
            let fill = bw["fill"].as_bool().unwrap_or(false);
            return BrowserDockState { open, undocked, fill }.normalized();
        }
    }
    if restore_session_enabled {
        if let Some(sess) = session_json {
            let undocked = sess["undocked"].as_bool().unwrap_or(false);
            let open = sess["open"].as_bool().unwrap_or(undocked);
            let fill = sess["fill"].as_bool().unwrap_or(false);
            return BrowserDockState { open, undocked, fill }.normalized();
        }
    }
    BrowserDockState::default()
}

fn save_geometry_to(w: &HqWin, path: &Path) {
    if w.is_fullscreen() {
        return;
    }
    let (ww, hh) = w.size();
    if let Some(v) = merge_geometry_json(read_json_object(path), ww, hh, w.is_maximized()) {
        write_json_atomic(path, &v);
    }
}

fn restore_geometry_from(w: &HqWin, path: &Path) -> bool {
    let mut start_maximized = false;
    if let Some(g) = std::fs::read_to_string(path).ok().and_then(|s| serde_json::from_str::<Value>(&s).ok()) {
        if let (Some(ww), Some(hh)) = (g["w"].as_i64(), g["h"].as_i64()) {
            let (ww, hh) = (ww as i32, hh as i32);
            if ww >= 400 && hh >= 300 {
                w.resize(ww, hh);
            }
        }
        start_maximized = g["max"].as_bool().unwrap_or(false);
    }
    start_maximized
}

fn save_geometry(w: &HqWin) {
    save_geometry_to(w, &geometry_path());
}

fn font_families() -> Vec<String> {
    // UI text is Persian: a family without Arabic glyphs silently falls back for it.
    fc_families(&[":lang=fa", "family"])
}

fn latin_font_families() -> Vec<String> {
    fc_families(&[":lang=en", "family"])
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
    tail_rows_at(&home().join(".hermes/state.db"), sid, before, after, limit)
}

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
                // No clip here: a cut body (or cut tool_calls JSON) is what made reopened
                // chats look half-rendered; history must match the live transcript.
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
           AND s.source NOT IN ('oneshot', 'tool')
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
           AND source NOT IN ('oneshot', 'tool')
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
        "avif" => "image/avif",
        "ico" => "image/x-icon",
        "pdf" => "application/pdf",
        "epub" => "application/epub+zip",
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        "ogg" | "opus" => "audio/ogg",
        "flac" => "audio/flac",
        "m4a" => "audio/mp4",
        "mp4" | "m4v" => "video/mp4",
        "webm" => "video/webm",
        "mkv" => "video/x-matroska",
        "mov" => "video/quicktime",
        "ogv" => "video/ogg",
        "avi" => "video/x-msvideo",
        "html" | "htm" => "text/html; charset=utf-8",
        "xhtml" => "text/html; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "json" => "application/json",
        "xml" => "application/xml",
        "wasm" => "application/wasm",
        "woff2" => "font/woff2",
        "woff" => "font/woff",
        "ttf" => "font/ttf",
        "otf" => "font/otf",
        "txt" => "text/plain; charset=utf-8",
        "md" | "markdown" | "csv" | "log" | "ini" | "yaml" | "yml" | "toml" => {
            "text/plain; charset=utf-8"
        }
        _ => "application/octet-stream",
    }
}

fn pointer_xy() -> Option<(i32, i32)> {
    None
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
    let (card, border, rim, muted, fg, input_bg, hover) = if theme == "dark" {
        ("#1e1e1e", "#2e2e2e", "#3c3f44", "#c9c9c7", "#eaeaea", "#2a2a2a", "#323232")
    } else {
        ("#f5f5f5", "#e0e0e0", "#c2c4c8", "#3c4043", "#1f1f1f", "#ffffff", "#e8eaed")
    };
    format!(
        r#"
#pv-side {{ padding: 0; }}
#pv-card {{ background-color: {card}; border: 1px solid {border}; border-top: none;
            border-radius: 0 0 12px 12px; }}
#pv-card.plain {{ border: none; border-radius: 0; }}
/* Detached browser window: the page host draws the left/right/bottom part of the 1px rim
   (the HTML chrome draws the top part). */
#pv-card.browser {{ background-color: {card}; border: 1px solid {rim}; border-top: none;
                    border-radius: 0 0 12px 12px; }}
#pv-handle {{ background-color: transparent; }}
#pip-handle {{ background-color: transparent; }}
/* Bottom-left page status pill ("Loading…") shown over the native page while loading. */
#pv-statuslabel {{ background-color: {card}; border: 1px solid {border};
                   border-radius: 8px; padding: 4px 9px; }}
#pv-statuslabel label {{ color: {muted}; font-size: 11px; }}
/* Floating top-right Find-in-Page pill (native GTK overlay so it floats over live pages). */
#pv-findbar-gtk {{ background-color: {card}; border: 1px solid {border}; padding: 5px 8px;
                   border-radius: 10px; box-shadow: 0 6px 18px rgba(0, 0, 0, 0.18); }}
#pv-find-entry {{ background-color: {input_bg}; color: {fg}; border: 1px solid {border};
                  border-radius: 7px; padding: 2px 8px; min-height: 24px; font-size: 12px; box-shadow: none; }}
#pv-find-count {{ color: {muted}; font-size: 11px; min-width: 34px; }}
#pv-find-btn {{ background: transparent; border: none; box-shadow: none; color: {fg};
                border-radius: 6px; padding: 2px 6px; min-width: 24px; min-height: 24px; font-size: 11px; }}
#pv-find-btn:hover {{ background-color: {hover}; }}
/* Native GTK popup menus for browser chrome so live pages never get unmapped/white. */
#pv-native-menu {{ background-color: {card}; border: 1px solid {border}; border-radius: 10px;
                   padding: 5px; box-shadow: 0 12px 28px rgba(0, 0, 0, 0.22); }}
#pv-native-menu menuitem {{ padding: 6px 10px; border-radius: 6px; color: {fg}; font-size: 12.5px; }}
#pv-native-menu menuitem:hover {{ background-color: {hover}; }}
#pv-native-menu menuitem:disabled {{ color: {muted}; opacity: 0.5; }}
#pv-native-menu separator {{ background-color: {border}; margin: 4px 6px; min-height: 1px; }}
#pv-menu-kbd {{ color: {muted}; font-size: 10.5px; font-family: monospace; }}
#pv-menu-hdr label {{ color: {muted}; font-size: 11px; font-weight: 600; }}
"#
    )
}

fn apply_native_dark(dark: bool) {
    qt_ffi::set_dark_theme(dark);
}

fn preview_bg_rgba(dark: bool) -> (u8, u8, u8, u8) {
    if dark { (0x1e, 0x1e, 0x1e, 255) } else { (0xff, 0xff, 0xff, 255) }
}

fn preview_bg_f64(dark: bool) -> (f64, f64, f64) {
    if dark { (0.118, 0.118, 0.118) } else { (1.0, 1.0, 1.0) }
}

/// Search engines offered in Settings (`config.searchEngine`); key -> URL prefix.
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

fn is_local_or_private_host(host: &str) -> bool {
    let low = host.to_ascii_lowercase();
    if low == "localhost" || low == "0.0.0.0" || low == "[::1]" {
        return true;
    }
    let mut parts = low.split('.');
    let (Some(a), Some(b), Some(c), Some(d), None) = (
        parts.next().and_then(|s| s.parse::<u8>().ok()),
        parts.next().and_then(|s| s.parse::<u8>().ok()),
        parts.next().and_then(|s| s.parse::<u8>().ok()),
        parts.next().and_then(|s| s.parse::<u8>().ok()),
        parts.next(),
    ) else {
        return false;
    };
    let _ = (c, d);
    a == 127 || a == 10 || (a == 192 && b == 168) || (a == 172 && (16..=31).contains(&b))
}

fn has_valid_host_port(authority: &str) -> bool {
    let Some((host, port_str)) = authority.split_once(':') else {
        return false;
    };
    if host.is_empty()
        || !host.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
        || !host.chars().any(|c| c.is_ascii_alphabetic())
    {
        return false;
    }
    if port_str.is_empty() || port_str.len() > 5 || !port_str.chars().all(|c| c.is_ascii_digit()) {
        return false;
    }
    matches!(port_str.parse::<u32>(), Ok(1..=65535))
}

fn internal_default_url(kind: &str) -> Option<&'static str> {
    match kind {
        "settings" => Some("hermes://settings"),
        "downloads" => Some("hermes://downloads"),
        "bookmarks" => Some("hermes://bookmarks"),
        "history" => Some("hermes://history"),
        _ => None,
    }
}

fn parse_internal_page_url(raw: &str) -> Option<(&'static str, String)> {
    let trimmed = raw.trim().trim_end_matches('/');
    if trimmed.len() < 9 || !trimmed[..9].eq_ignore_ascii_case("hermes://") {
        return None;
    }
    let rest = &trimmed[9..];
    let (host_raw, sub_raw) = match rest.find('/') {
        Some(i) => (&rest[..i], &rest[i + 1..]),
        None => (rest, ""),
    };
    let host = host_raw.to_ascii_lowercase();
    let sub = sub_raw.trim_end_matches('/').to_ascii_lowercase();
    match host.as_str() {
        "settings" => {
            if matches!(
                sub.as_str(),
                "appearance" | "dashboard" | "reading" | "privacy" | "identity" | "sessions" | "containers" | "scripts" | "shortcuts" | "vault"
            ) {
                Some(("settings", format!("hermes://settings/{sub}")))
            } else {
                Some(("settings", "hermes://settings".to_string()))
            }
        }
        "downloads" => Some(("downloads", "hermes://downloads".to_string())),
        "bookmarks" => Some(("bookmarks", "hermes://bookmarks".to_string())),
        "history" => match sub.as_str() {
            "clear" => Some(("history", "hermes://history/clear".to_string())),
            "permissions" | "perms" => Some(("history", "hermes://history/permissions".to_string())),
            _ => Some(("history", "hermes://history".to_string())),
        },
        _ => None,
    }
}

/// Bare address typed by the user -> absolute URL (same rules as preview_mcp.py's normalize_target).
/// Anything that is not a URL becomes a search for the configured default engine.
fn normalize_url(raw: &str) -> String {
    let v = raw.trim();
    if v.is_empty() {
        return String::new();
    }
    let low = v.to_lowercase();
    if low.starts_with("http://") || low.starts_with("https://") || low.starts_with("file://") || low.starts_with("about:") || low.starts_with("hermes://") {
        return v.to_string();
    }
    if v.starts_with('/') || v.starts_with("~/") {
        let p = match v.strip_prefix("~/") {
            Some(rest) => home().join(rest),
            None => PathBuf::from(v),
        };
        return format!("file://{}", p.display());
    }
    if !v.contains(' ') {
        let authority = v.split(['/', '?', '#']).next().unwrap_or("");
        let host = if authority.starts_with('[') {
            if let Some(end) = authority.find(']') {
                &authority[..=end]
            } else {
                authority
            }
        } else {
            authority.split(':').next().unwrap_or("")
        };
        if is_local_or_private_host(host) {
            return format!("http://{v}");
        }
        if v.contains('.') {
            return format!("https://{v}");
        }
        if has_valid_host_port(authority) {
            return format!("http://{v}");
        }
    }
    let engine = load_config()["searchEngine"].as_str().unwrap_or("google").to_string();
    search_url(v, &engine)
}

fn percent_decode_path(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(hex) = std::str::from_utf8(&bytes[i + 1..i + 3]) {
                if let Ok(val) = u8::from_str_radix(hex, 16) {
                    out.push(val);
                    i += 3;
                    continue;
                }
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// If the user typed a local filesystem path (`/foo`, `~`, `~/foo`, or `file://...`), return it
/// as a `PathBuf` so the browser can open it in the built-in Files module.
fn local_path_from_nav(raw: &str) -> Option<PathBuf> {
    let v = raw.trim();
    if v.is_empty() {
        return None;
    }
    if v == "~" {
        return Some(home());
    }
    if let Some(rest) = v.strip_prefix("~/") {
        return Some(home().join(rest));
    }
    if v.starts_with('/') {
        return Some(PathBuf::from(v));
    }
    if v.len() >= 7 && v[..7].eq_ignore_ascii_case("file://") {
        let mut rest = &v[7..];
        if rest.len() >= 9 && rest[..9].eq_ignore_ascii_case("localhost") {
            let after = &rest[9..];
            if after.is_empty() || after.starts_with('/') {
                rest = after;
            }
        }
        if let Some(q) = rest.find(&['?', '#'][..]) {
            rest = &rest[..q];
        }
        let decoded = percent_decode_path(rest);
        if decoded.is_empty() {
            return None;
        }
        let p = if decoded.starts_with('/') { decoded } else { format!("/{decoded}") };
        return Some(PathBuf::from(p));
    }
    None
}

/// Only `.html`, `.htm` and `.xhtml` files that actually exist on disk.
fn is_webpage_file(path: &Path) -> bool {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    matches!(ext.as_str(), "html" | "htm" | "xhtml") && path.is_file()
}

/// Lower-case hex of `bytes` random bytes (16 chars for 8 bytes), used as capability tokens.
fn random_hex_token(bytes: usize) -> String {
    let mut raw = vec![0u8; bytes];
    let filled = std::fs::File::open("/dev/urandom")
        .and_then(|mut f| f.read_exact(&mut raw))
        .is_ok();
    if !filled {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos() as u64)
            .unwrap_or(0);
        let mut x = nanos ^ (std::process::id() as u64).wrapping_mul(0x9e3779b97f4a7c15);
        for b in raw.iter_mut() {
            x = x.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
            *b = (x >> 33) as u8;
        }
    }
    raw.iter().map(|b| format!("{b:02x}")).collect()
}

fn site_roots_path() -> PathBuf {
    home().join(".cache/hermes-lite/site-roots.json")
}

static SITE_ROOTS: OnceLock<Mutex<HashMap<String, PathBuf>>> = OnceLock::new();

fn site_roots() -> &'static Mutex<HashMap<String, PathBuf>> {
    SITE_ROOTS.get_or_init(|| {
        let map = std::fs::read_to_string(site_roots_path())
            .ok()
            .and_then(|s| serde_json::from_str::<HashMap<String, String>>(&s).ok())
            .map(|m| m.into_iter().map(|(k, v)| (k, PathBuf::from(v))).collect())
            .unwrap_or_default();
        Mutex::new(map)
    })
}

fn save_site_roots(map: &HashMap<String, PathBuf>) {
    let path = site_roots_path();
    if let Some(dir) = path.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    let entries: HashMap<String, String> = map
        .iter()
        .map(|(k, v)| (k.clone(), v.to_string_lossy().into_owned()))
        .collect();
    if let Ok(body) = serde_json::to_string(&entries) {
        let tmp = path.with_file_name(format!(".site-roots.json.tmp.{}", std::process::id()));
        if std::fs::write(&tmp, body).is_ok() {
            let _ = std::fs::rename(&tmp, &path);
        }
    }
}

/// Stable 16-char lower-case hex token for one absolute site root. The `token -> root` mapping
/// is cached in memory and persisted atomically to `~/.cache/hermes-lite/site-roots.json`, so
/// `/site/…` serves only roots this process registered and never a caller-supplied path.
fn site_root_token(dir: &Path) -> String {
    let root = if dir.is_absolute() {
        dir.to_path_buf()
    } else {
        std::env::current_dir().unwrap_or_default().join(dir)
    };
    let root = std::fs::canonicalize(&root).unwrap_or(root);
    let mut map = site_roots()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    if let Some((token, _)) = map.iter().find(|(_, p)| **p == root) {
        return token.clone();
    }
    // Another process may have registered roots since we loaded the cache; keep its entries.
    if let Ok(raw) = std::fs::read_to_string(site_roots_path()) {
        if let Ok(disk) = serde_json::from_str::<HashMap<String, String>>(&raw) {
            for (token, root_s) in disk {
                map.entry(token).or_insert_with(|| PathBuf::from(root_s));
            }
        }
        if let Some((token, _)) = map.iter().find(|(_, p)| **p == root) {
            return token.clone();
        }
    }
    let token = loop {
        let token = random_hex_token(8);
        if !map.contains_key(&token) {
            break token;
        }
    };
    map.insert(token.clone(), root);
    save_site_roots(&map);
    token
}

/// Percent-encode one URL path segment for `/site/…` (space is `%20`, `/` is `%2F`).
fn site_pct_encode(s: &str) -> String {
    const HEX: &[u8; 16] = b"0123456789ABCDEF";
    let mut out = String::with_capacity(s.len());
    for b in s.as_bytes() {
        match *b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(*b as char);
            }
            _ => {
                out.push('%');
                out.push(HEX[(b >> 4) as usize] as char);
                out.push(HEX[(b & 0x0f) as usize] as char);
            }
        }
    }
    out
}

/// `http://127.0.0.1:{port}/site/{root-token}/{pct(filename)}`: the file's parent folder is the
/// site root and its per-root token is looked up/registered in `site-roots.json`. The global
/// loopback token never appears in a site URL, so a served page cannot reach `/f` or other roots.
fn site_url_for_file(path: &Path) -> String {
    let (port, _) = file_server();
    let root = path.parent().unwrap_or_else(|| Path::new(""));
    let name = path
        .file_name()
        .map(|n| site_pct_encode(&n.to_string_lossy()))
        .unwrap_or_default();
    format!("http://127.0.0.1:{port}/site/{}/{name}", site_root_token(root))
}

/// If `raw` is a local path / `file://` URL naming an existing webpage file, return its loopback
/// site URL; otherwise `None` (folders, other files, missing paths, http/https, plain text).
fn local_site_url(raw: &str) -> Option<String> {
    let path = local_path_from_nav(raw)?;
    if !is_webpage_file(&path) {
        return None;
    }
    Some(site_url_for_file(&path))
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
    let mut entries: Vec<(bool, String, u64, Option<String>, bool, u64)> = Vec::new();
    let mut truncated = false;
    for e in rd.flatten() {
        let name = e.file_name().to_string_lossy().into_owned();
        if !hidden && name.starts_with('.') { continue; }
        let is_link = e.file_type().map(|t| t.is_symlink()).unwrap_or(false);
        let meta = std::fs::metadata(e.path()).ok();
        let is_dir = meta.as_ref().map(|m| m.is_dir()).unwrap_or(false);
        let size = if is_dir { 0 } else { meta.as_ref().map(|m| m.len()).unwrap_or(0) };
        let mtime = meta.as_ref()
            .and_then(|m| m.modified().ok())
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_secs())
            .unwrap_or(0);
        let link = if is_link {
            Some(std::fs::read_link(e.path()).map(|t| t.to_string_lossy().into_owned()).unwrap_or_default())
        } else {
            None
        };
        entries.push((is_dir, name, size, link, is_link && meta.is_none(), mtime));
    }
    entries.sort_by_key(|(is_dir, name, ..)| (!*is_dir, name.to_lowercase()));
    if entries.len() > FILES_MAX_ENTRIES {
        entries.truncate(FILES_MAX_ENTRIES);
        truncated = true;
    }
    let list: Vec<Value> = entries.into_iter()
        .map(|(dir, name, size, link, broken, mtime)| {
            let mut v = json!({ "name": name, "dir": dir, "size": size, "symlink": link.is_some(), "broken": broken, "mtime": mtime });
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

// ---------- preview file server: viewers (PDF/EPUB), media streaming, archive listing ----------
// The viewer libraries live in vendor/viewer/ (packed into viewer.tar by build.rs and embedded),
// so a preview iframe can import them from the same origin that streams the local file.

const VIEWER_TAR: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/viewer.tar"));

/// Embedded viewer tar: relative path -> (offset, length) inside VIEWER_TAR.
fn viewer_assets() -> &'static HashMap<String, (usize, usize)> {
    static MAP: OnceLock<HashMap<String, (usize, usize)>> = OnceLock::new();
    MAP.get_or_init(|| {
        let mut m = HashMap::new();
        let mut off = 0usize;
        while off + 512 <= VIEWER_TAR.len() {
            let h = &VIEWER_TAR[off..off + 512];
            if h[0] == 0 {
                break;
            }
            let name_end = h[..100].iter().position(|&b| b == 0).unwrap_or(100);
            let name = String::from_utf8_lossy(&h[..name_end]).trim_start_matches("./").to_string();
            let size_s = String::from_utf8_lossy(&h[124..136])
                .trim_matches(|c: char| c == '\0' || c == ' ')
                .to_string();
            let size = usize::from_str_radix(&size_s, 8).unwrap_or(0);
            let start = off + 512;
            if !name.is_empty() && start + size <= VIEWER_TAR.len() {
                m.insert(name, (start, size));
            }
            off = start + (size + 511) / 512 * 512;
        }
        m
    })
}

fn viewer_mime(name: &str) -> &'static str {
    match name.rsplit('.').next().unwrap_or("").to_ascii_lowercase().as_str() {
        "html" => "text/html; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" => "application/json",
        "wasm" => "application/wasm",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "woff" => "font/woff",
        "woff2" => "font/woff2",
        "ttf" => "font/ttf",
        _ => "application/octet-stream",
    }
}

fn pct_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

static FILE_SRV: OnceLock<(u16, String)> = OnceLock::new();

/// Validate the persisted loopback-server config: port 1-65535 and a non-empty lower-case hex
/// token. Anything else counts as missing, so a fresh port/token is generated.
fn parse_file_server_cfg(raw: &str) -> Option<(u16, String)> {
    let v: Value = serde_json::from_str(raw).ok()?;
    let port = v.get("port")?.as_u64()?;
    if port == 0 || port > u16::MAX as u64 {
        return None;
    }
    let token = v.get("token")?.as_str()?;
    if token.is_empty() || !token.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f')) {
        return None;
    }
    Some((port as u16, token.to_string()))
}

fn write_file_server_cfg(cfg_path: &Path, port: u16, token: &str) {
    if let Some(dir) = cfg_path.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    let tmp = cfg_path.with_file_name(format!(".file-server.json.tmp.{}", std::process::id()));
    let body = json!({ "port": port, "token": token }).to_string();
    if std::fs::write(&tmp, body).is_ok() {
        let _ = std::fs::rename(&tmp, cfg_path);
    }
}

/// Loopback HTTP server (random port + token) that serves local files (with byte ranges) and
/// the embedded viewer assets. Started on first use, lives for the process lifetime.
fn file_server() -> &'static (u16, String) {
    FILE_SRV.get_or_init(|| {
        let cfg_path = home().join(".cache/hermes-lite/file-server.json");
        let saved = std::fs::read_to_string(&cfg_path)
            .ok()
            .and_then(|s| parse_file_server_cfg(&s));
        let mut listener: Option<std::net::TcpListener> = None;
        let mut reused_token: Option<String> = None;
        if let Some((port, token)) = &saved {
            if let Ok(l) = std::net::TcpListener::bind(("127.0.0.1", *port)) {
                listener = Some(l);
                reused_token = Some(token.clone());
            }
        }
        let listener = listener.unwrap_or_else(|| {
            std::net::TcpListener::bind(("127.0.0.1", 0)).expect("bind preview file server")
        });
        let port = listener.local_addr().map(|a| a.port()).unwrap_or(0);
        let token = if let Some(token) = reused_token {
            token
        } else {
            let token = random_hex_token(16);
            // A valid config whose port was taken by another process stays untouched; only a
            // missing/invalid file is (re)written.
            if saved.is_none() {
                write_file_server_cfg(&cfg_path, port, &token);
            }
            token
        };
        let tok = token.clone();
        std::thread::spawn(move || {
            for stream in listener.incoming().flatten() {
                let tok = tok.clone();
                std::thread::spawn(move || handle_http(stream, &tok));
            }
        });
        (port, token)
    })
}

fn file_url_for(path: &str) -> String {
    let (port, tok) = file_server();
    format!(
        "http://127.0.0.1:{port}/f?t={tok}&p={}",
        crate::launcher::percent_encode(path)
    )
}

fn http_404(stream: &mut std::net::TcpStream) {
    use std::io::Write;
    let _ = stream.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
}

// ---------- system font catalog for the office viewers (fontconfig, same source as max-file-manager) ----------

#[derive(Clone)]
struct FcFace {
    file: String,
    families: Vec<String>,
    weight: u32,
    italic: bool,
}

fn fc_css_weight(fc: u32) -> u32 {
    if fc == 0 {
        400
    } else if fc <= 80 {
        (400.0 * (fc as f64 / 80.0)).round() as u32
    } else if fc >= 200 {
        700
    } else {
        (400.0 + ((fc as f64 - 80.0) / 120.0) * 300.0).round() as u32
    }
}

fn parse_fc_faces(stdout: &str) -> Vec<FcFace> {
    let mut faces = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for line in stdout.lines() {
        let mut it = line.split('|');
        let (Some(fam), Some(file), Some(_style), Some(weight), Some(slant)) =
            (it.next(), it.next(), it.next(), it.next(), it.next())
        else {
            continue;
        };
        let file = file.trim().to_string();
        let lower = file.to_lowercase();
        if !(lower.ends_with(".ttf") || lower.ends_with(".otf") || lower.ends_with(".ttc")) {
            continue;
        }
        let families: Vec<String> = fam
            .split(',')
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .collect();
        if families.is_empty() {
            continue;
        }
        let weight = fc_css_weight(weight.trim().parse().unwrap_or(80));
        let italic = slant.trim().parse::<f64>().unwrap_or(0.0) > 0.0;
        if !seen.insert(format!("{file}|{weight}|{italic}")) {
            continue;
        }
        faces.push(FcFace { file, families, weight, italic });
    }
    faces
}

fn font_catalog() -> Vec<FcFace> {
    static CACHE: OnceLock<Mutex<(std::time::Instant, Vec<FcFace>)>> = OnceLock::new();
    let m = CACHE.get_or_init(|| Mutex::new((std::time::Instant::now(), Vec::new())));
    let mut g = m.lock().unwrap();
    if !g.1.is_empty() && g.0.elapsed() < Duration::from_secs(30) {
        return g.1.clone();
    }
    let out = Command::new("fc-list")
        .args(["--format=%{family}|%{file}|%{style}|%{weight}|%{slant}\n"])
        .output()
        .ok()
        .map(|o| parse_fc_faces(&String::from_utf8_lossy(&o.stdout)))
        .unwrap_or_default();
    *g = (std::time::Instant::now(), out.clone());
    out
}

fn font_family_list(faces: &[FcFace]) -> Vec<String> {
    let mut names: Vec<String> = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for face in faces {
        if let Some(first) = face.families.first() {
            if seen.insert(first.to_lowercase()) {
                names.push(first.clone());
            }
        }
    }
    names.sort_by_key(|n| n.to_lowercase());
    names
}

fn pick_fc_face<'a>(faces: &'a [FcFace], family: &str, weight: u32, italic: bool) -> Option<&'a FcFace> {
    let wanted = family.trim().to_lowercase();
    if wanted.is_empty() {
        return None;
    }
    let mut matches: Vec<&FcFace> = faces
        .iter()
        .filter(|f| f.families.iter().any(|a| a.trim().to_lowercase() == wanted))
        .collect();
    if matches.is_empty() {
        return None;
    }
    let styled: Vec<&FcFace> = matches.iter().copied().filter(|f| f.italic == italic).collect();
    if !styled.is_empty() {
        matches = styled;
    }
    let target = weight.clamp(1, 1000) as i64;
    matches
        .into_iter()
        .min_by_key(|f| (f.weight as i64 - target).abs())
}

fn font_content_type(file: &str) -> &'static str {
    let lower = file.to_lowercase();
    if lower.ends_with(".otf") {
        "font/otf"
    } else if lower.ends_with(".ttc") {
        "font/collection"
    } else {
        "font/ttf"
    }
}

fn arabic_mark_shift(name: &str) -> Option<i16> {
    match name {
        "maddaar" => Some(255),
        "gafsarkashabovear" => Some(220),
        "gafsarkashabovear.short" => Some(164),
        "threedotsupabovear" => Some(-115),
        "fathaar" => Some(-280),
        "dammaar" => Some(-280),
        "kasraar" => Some(-180),
        "shaddaar" => Some(-42),
        _ => None,
    }
}

fn shift_glyf_y(gb: &[u8], dy: i16) -> Option<Vec<u8>> {
    if gb.len() < 10 || dy == 0 {
        return Some(gb.to_vec());
    }
    let read_i16 = |b: &[u8], off: usize| -> Option<i16> {
        Some(i16::from_be_bytes([*b.get(off)?, *b.get(off + 1)?]))
    };
    let read_u16 = |b: &[u8], off: usize| -> Option<u16> {
        Some(u16::from_be_bytes([*b.get(off)?, *b.get(off + 1)?]))
    };
    let nc = read_i16(gb, 0)?;
    let y1 = read_i16(gb, 4)?;
    let y2 = read_i16(gb, 8)?;
    if nc < 0 {
        // Composite glyph
        let mut out = Vec::with_capacity(gb.len() + 8);
        out.extend_from_slice(&gb[..10]);
        out[4..6].copy_from_slice(&y1.wrapping_add(dy).to_be_bytes());
        out[8..10].copy_from_slice(&y2.wrapping_add(dy).to_be_bytes());
        let mut pos = 10;
        while pos + 4 <= gb.len() {
            let flags = read_u16(gb, pos)?;
            let gid = read_u16(gb, pos + 2)?;
            pos += 4;
            let flag_pos = out.len();
            out.extend_from_slice(&flags.to_be_bytes());
            out.extend_from_slice(&gid.to_be_bytes());
            if flags & 0x0002 != 0 {
                // ARGS_ARE_XY_VALUES
                if flags & 0x0001 != 0 {
                    // ARG_1_AND_2_ARE_WORDS
                    let dx = read_i16(gb, pos)?;
                    let cy = read_i16(gb, pos + 2)?;
                    pos += 4;
                    out.extend_from_slice(&dx.to_be_bytes());
                    out.extend_from_slice(&cy.wrapping_add(dy).to_be_bytes());
                } else {
                    let dx = *gb.get(pos)? as i8;
                    let cy = *gb.get(pos + 1)? as i8;
                    pos += 2;
                    let ny = cy as i16 + dy;
                    if (-128..=127).contains(&ny) {
                        out.push(dx as u8);
                        out.push(ny as i8 as u8);
                    } else {
                        out[flag_pos..flag_pos + 2]
                            .copy_from_slice(&(flags | 0x0001).to_be_bytes());
                        out.extend_from_slice(&(dx as i16).to_be_bytes());
                        out.extend_from_slice(&ny.to_be_bytes());
                    }
                }
            } else {
                let n = if flags & 0x0001 != 0 { 4 } else { 2 };
                out.extend_from_slice(gb.get(pos..pos + n)?);
                pos += n;
            }
            let extra = if flags & 0x0008 != 0 {
                2
            } else if flags & 0x0040 != 0 {
                4
            } else if flags & 0x0080 != 0 {
                8
            } else {
                0
            };
            if extra > 0 {
                out.extend_from_slice(gb.get(pos..pos + extra)?);
                pos += extra;
            }
            if flags & 0x0020 == 0 {
                break;
            }
        }
        if pos < gb.len() {
            out.extend_from_slice(&gb[pos..]);
        }
        while out.len() % 4 != 0 {
            out.push(0);
        }
        return Some(out);
    }

    // Simple glyph
    let nc = nc as usize;
    if nc == 0 {
        return Some(gb.to_vec());
    }
    let end_pts_end = 10 + nc * 2;
    if gb.len() < end_pts_end + 2 {
        return None;
    }
    let last_pt = read_u16(gb, end_pts_end - 2)? as usize;
    let n_pts = last_pt + 1;
    let inst_len = read_u16(gb, end_pts_end)? as usize;
    let flags_start = end_pts_end + 2 + inst_len;
    if flags_start > gb.len() {
        return None;
    }
    let mut pos = flags_start;
    let mut flags = Vec::with_capacity(n_pts);
    while flags.len() < n_pts {
        let f = *gb.get(pos)?;
        pos += 1;
        flags.push(f);
        if f & 0x08 != 0 {
            let rep = *gb.get(pos)? as usize;
            pos += 1;
            for _ in 0..rep {
                flags.push(f);
            }
        }
    }
    if flags.len() != n_pts {
        return None;
    }
    let x_start = pos;
    for &f in &flags {
        if f & 0x02 != 0 {
            pos += 1;
        } else if f & 0x10 == 0 {
            pos += 2;
        }
    }
    let y_start = pos;
    if y_start > gb.len() {
        return None;
    }
    let mut ys = Vec::with_capacity(n_pts);
    for &f in &flags {
        if f & 0x04 != 0 {
            let v = *gb.get(pos)? as i16;
            pos += 1;
            ys.push(if f & 0x20 != 0 { v } else { -v });
        } else if f & 0x20 != 0 {
            ys.push(0);
        } else {
            ys.push(read_i16(gb, pos)?);
            pos += 2;
        }
    }
    // Only shift point 0; all subsequent points are relative deltas.
    ys[0] = ys[0].wrapping_add(dy);
    let mut new_flags = Vec::with_capacity(n_pts);
    let mut new_y = Vec::with_capacity(n_pts * 2);
    for (&f, &yv) in flags.iter().zip(ys.iter()) {
        let mut nf = f & !(0x08 | 0x04 | 0x20);
        if yv == 0 {
            nf |= 0x20;
        } else if (-255..=255).contains(&yv) {
            nf |= 0x04;
            if yv > 0 {
                nf |= 0x20;
            }
            new_y.push(yv.unsigned_abs() as u8);
        } else {
            new_y.extend_from_slice(&yv.to_be_bytes());
        }
        new_flags.push(nf);
    }
    let mut out = Vec::with_capacity(gb.len() + n_pts);
    out.extend_from_slice(&gb[..10]);
    out[4..6].copy_from_slice(&y1.wrapping_add(dy).to_be_bytes());
    out[8..10].copy_from_slice(&y2.wrapping_add(dy).to_be_bytes());
    out.extend_from_slice(&gb[10..flags_start]);
    out.extend_from_slice(&new_flags);
    out.extend_from_slice(&gb[x_start..y_start]);
    out.extend_from_slice(&new_y);
    while out.len() % 4 != 0 {
        out.push(0);
    }
    Some(out)
}

fn sfnt_checksum(data: &[u8]) -> u32 {
    let mut sum = 0u32;
    let mut i = 0;
    while i < data.len() {
        let mut word = [0u8; 4];
        for j in 0..4 {
            if i + j < data.len() {
                word[j] = data[i + j];
            }
        }
        sum = sum.wrapping_add(u32::from_be_bytes(word));
        i += 4;
    }
    sum
}

/// WebKitGTK 2.52.6 drops HarfBuzz `y_offset` for Arabic GPOS marks, collapsing `آ` and `گ`
/// in fonts that decompose them via `ccmp` + `mark` (e.g. `Google Sans 18pt`). Bake those
/// vertical offsets directly into the font's `glyf` outlines in memory without touching disk.
fn patch_webkit_arabic_marks(raw: &[u8]) -> Option<Vec<u8>> {
    if raw.len() < 12 {
        return None;
    }
    let nt = u16::from_be_bytes([raw[4], raw[5]]) as usize;
    if raw.len() < 12 + nt * 16 {
        return None;
    }
    let mut tbls: std::collections::BTreeMap<[u8; 4], Vec<u8>> = std::collections::BTreeMap::new();
    for i in 0..nt {
        let e = 12 + i * 16;
        let tag = [raw[e], raw[e + 1], raw[e + 2], raw[e + 3]];
        let off = u32::from_be_bytes([raw[e + 8], raw[e + 9], raw[e + 10], raw[e + 11]]) as usize;
        let len = u32::from_be_bytes([raw[e + 12], raw[e + 13], raw[e + 14], raw[e + 15]]) as usize;
        if off.checked_add(len)? > raw.len() {
            return None;
        }
        tbls.insert(tag, raw[off..off + len].to_vec());
    }
    let post = tbls.get(b"post")?;
    if post.len() < 34 || u32::from_be_bytes([post[0], post[1], post[2], post[3]]) != 0x0002_0000 {
        return None;
    }
    let num_glyphs_post = u16::from_be_bytes([post[32], post[33]]) as usize;
    let names_start = 34 + num_glyphs_post * 2;
    if post.len() < names_start {
        return None;
    }
    let mut extra_names = Vec::new();
    let mut p = names_start;
    while p < post.len() {
        let ln = post[p] as usize;
        p += 1;
        if p + ln > post.len() {
            break;
        }
        extra_names.push(std::str::from_utf8(&post[p..p + ln]).unwrap_or(""));
        p += ln;
    }
    let mut shifts: HashMap<usize, i16> = HashMap::new();
    for gid in 0..num_glyphs_post {
        let idx = u16::from_be_bytes([post[34 + gid * 2], post[35 + gid * 2]]) as usize;
        if idx >= 258 {
            if let Some(name) = extra_names.get(idx - 258) {
                if let Some(dy) = arabic_mark_shift(name) {
                    shifts.insert(gid, dy);
                }
            }
        }
    }
    if shifts.is_empty() {
        return None;
    }

    let head = tbls.get(b"head")?;
    let loca = tbls.get(b"loca")?;
    let glyf = tbls.get(b"glyf")?;
    if head.len() < 54 {
        return None;
    }
    let loc_fmt = i16::from_be_bytes([head[50], head[51]]);
    let offsets: Vec<usize> = match loc_fmt {
        0 => {
            if loca.len() < 4 || loca.len() % 2 != 0 {
                return None;
            }
            (0..loca.len() / 2)
                .map(|i| u16::from_be_bytes([loca[i * 2], loca[i * 2 + 1]]) as usize * 2)
                .collect()
        }
        1 => {
            if loca.len() < 8 || loca.len() % 4 != 0 {
                return None;
            }
            (0..loca.len() / 4)
                .map(|i| {
                    u32::from_be_bytes([
                        loca[i * 4],
                        loca[i * 4 + 1],
                        loca[i * 4 + 2],
                        loca[i * 4 + 3],
                    ]) as usize
                })
                .collect()
        }
        _ => return None,
    };
    let num_g = offsets.len() - 1;
    let mut new_glyf = Vec::with_capacity(glyf.len() + 256);
    let mut new_offsets = Vec::with_capacity(num_g + 1);
    for gid in 0..num_g {
        new_offsets.push(new_glyf.len() as u32);
        let start = offsets[gid];
        let end = offsets[gid + 1];
        if start > end || end > glyf.len() {
            return None;
        }
        let gb = &glyf[start..end];
        if let Some(&dy) = shifts.get(&gid) {
            let shifted = shift_glyf_y(gb, dy)?;
            new_glyf.extend_from_slice(&shifted);
        } else {
            new_glyf.extend_from_slice(gb);
            while new_glyf.len() % 4 != 0 {
                new_glyf.push(0);
            }
        }
    }
    new_offsets.push(new_glyf.len() as u32);
    let mut new_loca = Vec::with_capacity(new_offsets.len() * 4);
    for o in new_offsets {
        new_loca.extend_from_slice(&o.to_be_bytes());
    }
    let mut new_head = head.clone();
    new_head[8..12].copy_from_slice(&[0u8; 4]);
    new_head[50..52].copy_from_slice(&1i16.to_be_bytes());
    let upm = u16::from_be_bytes([new_head[18], new_head[19]]);
    tbls.insert(*b"head", new_head);
    tbls.insert(*b"loca", new_loca);
    tbls.insert(*b"glyf", new_glyf);

    // Google Sans 18pt Arabic ships Latin vertical metrics (descender = -286 while Arabic
    // descenders and below-dots like چ/پ/ر/و/ن extend to ~-450), causing native <select> and
    // <button> controls in WebKitGTK to sit low and clip the bottom. Expand descender to -46%
    // of UPM in hhea and OS/2 (in memory only; file on disk is untouched).
    if upm > 0 {
        let min_desc = -((upm as i32 * 460) / 1000) as i16;
        if let Some(hhea) = tbls.get_mut(b"hhea") {
            if hhea.len() >= 8 {
                let cur = i16::from_be_bytes([hhea[6], hhea[7]]);
                if cur > min_desc {
                    hhea[6..8].copy_from_slice(&min_desc.to_be_bytes());
                }
            }
        }
        if let Some(os2) = tbls.get_mut(b"OS/2") {
            if os2.len() >= 72 {
                let cur = i16::from_be_bytes([os2[70], os2[71]]);
                if cur > min_desc {
                    os2[70..72].copy_from_slice(&min_desc.to_be_bytes());
                }
            }
        }
    }

    let nt = tbls.len() as u16;
    let mut entry_sel = 0u16;
    while (1u32 << (entry_sel + 1)) <= nt as u32 {
        entry_sel += 1;
    }
    let search_range = (1u16 << entry_sel) * 16;
    let range_shift = nt * 16 - search_range;

    let mut out = Vec::with_capacity(raw.len() + 2048);
    out.extend_from_slice(&0x0001_0000u32.to_be_bytes());
    out.extend_from_slice(&nt.to_be_bytes());
    out.extend_from_slice(&search_range.to_be_bytes());
    out.extend_from_slice(&entry_sel.to_be_bytes());
    out.extend_from_slice(&range_shift.to_be_bytes());

    let dir_start = out.len();
    out.resize(dir_start + nt as usize * 16, 0);
    let mut head_file_off = 0usize;
    for (idx, (tag, data)) in tbls.iter().enumerate() {
        let off = out.len();
        if tag == b"head" {
            head_file_off = off;
        }
        let len = data.len();
        let cs = sfnt_checksum(data);
        out.extend_from_slice(data);
        while out.len() % 4 != 0 {
            out.push(0);
        }
        let e = dir_start + idx * 16;
        out[e..e + 4].copy_from_slice(tag);
        out[e + 4..e + 8].copy_from_slice(&cs.to_be_bytes());
        out[e + 8..e + 12].copy_from_slice(&(off as u32).to_be_bytes());
        out[e + 12..e + 16].copy_from_slice(&(len as u32).to_be_bytes());
    }
    let total = sfnt_checksum(&out);
    let adj = 0xB1B0_AFBAu32.wrapping_sub(total);
    out[head_file_off + 8..head_file_off + 12].copy_from_slice(&adj.to_be_bytes());
    Some(out)
}

fn webkit_font_fix_bytes() -> &'static Option<Vec<u8>> {
    static PATCHED: OnceLock<Option<Vec<u8>>> = OnceLock::new();
    PATCHED.get_or_init(|| {
        let path = pick_fc_face(&font_catalog(), "google sans 18pt", 400, false)
            .map(|f| f.file.clone())
            .or_else(|| {
                Command::new("fc-match")
                    .args(["-f", "%{file}", "Google Sans 18pt"])
                    .output()
                    .ok()
                    .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
                    .filter(|s| !s.is_empty())
            })?;
        let raw = std::fs::read(&path).ok()?;
        patch_webkit_arabic_marks(&raw)
    })
}

fn webkit_font_fix_css() -> String {
    let Some(bytes) = webkit_font_fix_bytes().as_ref() else {
        return String::new();
    };
    let b64 = base64::engine::general_purpose::STANDARD.encode(bytes);
    format!(
        "@font-face {{\n  font-family: \"Google Sans 18pt\";\n  src: url(\"data:font/ttf;base64,{b64}\") format(\"truetype\");\n  font-weight: 400 700;\n  font-style: normal;\n}}\n"
    )
}

fn http_fonts(stream: &mut std::net::TcpStream, route: &str, q: &HashMap<&str, &str>, head_only: bool) {
    if route == "/fonts/families" {
        let body = json!(font_family_list(&font_catalog())).to_string();
        let hdr = format!(
            "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\nAccess-Control-Allow-Origin: *\r\n\r\n",
            body.len()
        );
        let _ = stream.write_all(hdr.as_bytes());
        if !head_only {
            let _ = stream.write_all(body.as_bytes());
        }
        return;
    }
    let family = pct_decode(q.get("family").copied().unwrap_or(""));
    let weight: u32 = q.get("weight").and_then(|s| s.parse().ok()).unwrap_or(400);
    let italic = q.get("style").copied().unwrap_or("normal") == "italic";
    let faces = font_catalog();
    let Some(face) = pick_fc_face(&faces, &family, weight, italic).cloned() else {
        return http_404(stream);
    };
    let bytes: std::borrow::Cow<'_, [u8]> = if family.eq_ignore_ascii_case("google sans 18pt") {
        if let Some(patched) = webkit_font_fix_bytes().as_ref() {
            std::borrow::Cow::Borrowed(patched.as_slice())
        } else {
            let Ok(b) = std::fs::read(&face.file) else {
                return http_404(stream);
            };
            std::borrow::Cow::Owned(b)
        }
    } else {
        let Ok(b) = std::fs::read(&face.file) else {
            return http_404(stream);
        };
        std::borrow::Cow::Owned(b)
    };
    let hdr = format!(
        "HTTP/1.1 200 OK\r\nContent-Type: {}\r\nContent-Length: {}\r\nConnection: close\r\nAccess-Control-Allow-Origin: *\r\n\r\n",
        font_content_type(&face.file),
        bytes.len()
    );
    let _ = stream.write_all(hdr.as_bytes());
    if !head_only {
        let _ = stream.write_all(&bytes);
    }
}

/// Atomic write for the markdown editor: temp file in the same folder, keep the original mode,
/// then rename over the target (never truncates the live file on failure).
fn save_file(path: &str, text: &[u8]) -> Result<(), String> {
    let p = PathBuf::from(path);
    let meta = std::fs::metadata(&p).map_err(|e| e.to_string())?;
    if !meta.is_file() {
        return Err("not a file".into());
    }
    let tmp = p.with_file_name(format!(
        ".{}.hl-tmp-{}",
        p.file_name().and_then(|n| n.to_str()).unwrap_or("file"),
        std::process::id()
    ));
    std::fs::write(&tmp, text).map_err(|e| e.to_string())?;
    let _ = std::fs::set_permissions(&tmp, meta.permissions());
    std::fs::rename(&tmp, &p).map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        e.to_string()
    })
}

fn handle_http(mut stream: std::net::TcpStream, token: &str) {
    use std::io::{Read, Seek, SeekFrom, Write};
    let mut buf = [0u8; 8192];
    let n = match stream.read(&mut buf) {
        Ok(n) if n > 0 => n,
        _ => return,
    };
    let req = String::from_utf8_lossy(&buf[..n]).into_owned();
    let mut lines = req.lines();
    let first = lines.next().unwrap_or("");
    let mut parts = first.split_whitespace();
    let method = parts.next().unwrap_or("");
    let target = parts.next().unwrap_or("");
    let mut range = String::new();
    let mut content_length = 0usize;
    for l in lines {
        if let Some((k, v)) = l.split_once(':') {
            if k.eq_ignore_ascii_case("range") {
                range = v.trim().to_string();
            } else if k.eq_ignore_ascii_case("content-length") {
                content_length = v.trim().parse().unwrap_or(0);
            }
        }
    }
    let head_only = method == "HEAD";
    let (path_part, query) = target.split_once('?').unwrap_or((target, ""));
    let mut q: HashMap<&str, &str> = HashMap::new();
    for kv in query.split('&') {
        if let Some((k, v)) = kv.split_once('=') {
            q.insert(k, v);
        }
    }
    if method == "POST" && path_part == "/s" {
        if q.get("t").copied().unwrap_or("") != token {
            return http_404(&mut stream);
        }
        if content_length > 64 * 1024 * 1024 {
            return http_404(&mut stream);
        }
        let head_end = req.find("\r\n\r\n").map(|i| i + 4).unwrap_or(n);
        let mut body: Vec<u8> = buf[head_end.min(n)..n].to_vec();
        while body.len() < content_length {
            let mut more = [0u8; 16384];
            match stream.read(&mut more) {
                Ok(0) => break,
                Ok(k) => body.extend_from_slice(&more[..k]),
                Err(_) => break,
            }
        }
        body.truncate(content_length);
        let path = pct_decode(q.get("p").copied().unwrap_or(""));
        let payload = match save_file(&path, &body) {
            Ok(()) => json!({ "ok": true }),
            Err(e) => json!({ "ok": false, "error": e }),
        };
        let text = payload.to_string();
        let hdr = format!(
            "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\nAccess-Control-Allow-Origin: *\r\n\r\n",
            text.len()
        );
        let _ = stream.write_all(hdr.as_bytes());
        let _ = stream.write_all(text.as_bytes());
        return;
    }
    if method != "GET" && method != "HEAD" {
        let _ = stream
            .write_all(b"HTTP/1.1 405 Method Not Allowed\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
        return;
    }
    if let Some(rel) = path_part.strip_prefix("/v/") {
        let rel = pct_decode(rel);
        let Some(&(off, len)) = viewer_assets().get(&rel) else {
            return http_404(&mut stream);
        };
        let body = &VIEWER_TAR[off..off + len];
        let hdr = format!(
            "HTTP/1.1 200 OK\r\nContent-Type: {}\r\nContent-Length: {}\r\nConnection: close\r\nCache-Control: no-cache\r\nAccess-Control-Allow-Origin: *\r\n\r\n",
            viewer_mime(&rel),
            len
        );
        let _ = stream.write_all(hdr.as_bytes());
        if !head_only {
            let _ = stream.write_all(body);
        }
        return;
    }
    if path_part == "/dashboard/theme.css" {
        if q.get("t").copied().unwrap_or("") != token {
            return http_404(&mut stream);
        }
        let snap = dashboard::resolve_theme_snapshot(&load_config(), os_theme(), token);
        let body = dashboard::render_theme_css(&snap);
        let hdr = format!(
            "HTTP/1.1 200 OK\r\nContent-Type: text/css; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\nCache-Control: no-store\r\nAccess-Control-Allow-Origin: *\r\n\r\n",
            body.len()
        );
        let _ = stream.write_all(hdr.as_bytes());
        if !head_only {
            let _ = stream.write_all(body.as_bytes());
        }
        return;
    }
    if path_part == "/dashboard" {
        if q.get("t").copied().unwrap_or("") != token {
            return http_404(&mut stream);
        }
        let Some(raw_html) = dashboard::read_saved_html() else {
            return http_404(&mut stream);
        };
        let snap = dashboard::resolve_theme_snapshot(&load_config(), os_theme(), token);
        let body = dashboard::prepare_served_html(&raw_html, &snap, token, dashboard::theme_version());
        let hdr = format!(
            "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\nCache-Control: no-store\r\nAccess-Control-Allow-Origin: *\r\n\r\n",
            body.len()
        );
        let _ = stream.write_all(hdr.as_bytes());
        if !head_only {
            let _ = stream.write_all(body.as_bytes());
        }
        return;
    }
    if path_part == "/fonts/families" || path_part == "/fonts/face" {
        if q.get("t").copied().unwrap_or("") != token {
            return http_404(&mut stream);
        }
        return http_fonts(&mut stream, path_part, &q, head_only);
    }
    if let Some(rest) = path_part.strip_prefix("/site/") {
        let Some((root_tok, rel)) = rest.split_once('/') else {
            return http_404(&mut stream);
        };
        let root = {
            let map = site_roots()
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            map.get(root_tok).cloned()
        };
        let Some(root) = root else {
            return http_404(&mut stream);
        };
        if !root.is_absolute() || !root.is_dir() {
            return http_404(&mut stream);
        }
        let rel_ends_slash = path_part.ends_with('/');
        let mut rel_path = PathBuf::new();
        let mut rel_decoded: Vec<String> = Vec::new();
        for seg in rel.split('/') {
            if seg.is_empty() {
                continue;
            }
            let dec = pct_decode(seg);
            if dec == "."
                || dec == ".."
                || dec.as_bytes().contains(&0)
                || dec.contains('/')
                || dec.contains('\\')
            {
                return http_404(&mut stream);
            }
            rel_path.push(&dec);
            rel_decoded.push(dec);
        }
        let target = root.join(&rel_path);
        let Ok(canon_root) = std::fs::canonicalize(&root) else {
            return http_404(&mut stream);
        };
        let Ok(canon_target) = std::fs::canonicalize(&target) else {
            return http_404(&mut stream);
        };
        if !canon_target.starts_with(&canon_root) {
            return http_404(&mut stream);
        }
        if target.is_dir() {
            if !rel_ends_slash {
                let hdr = format!(
                    "HTTP/1.1 301 Moved Permanently\r\nLocation: {path_part}/\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                );
                let _ = stream.write_all(hdr.as_bytes());
                return;
            }
            let Ok(rd) = std::fs::read_dir(&target) else {
                return http_404(&mut stream);
            };
            let mut entries: Vec<(bool, String)> = Vec::new();
            for e in rd.flatten() {
                let name = e.file_name().to_string_lossy().into_owned();
                if name == "." || name == ".." {
                    continue;
                }
                let is_dir = e.metadata().map(|m| m.is_dir()).unwrap_or(false);
                entries.push((is_dir, name));
            }
            entries.sort_by_key(|(is_dir, name)| (!*is_dir, name.to_lowercase()));
            let mut rel_title = rel_decoded.join("/");
            if !rel_title.is_empty() && rel_ends_slash {
                rel_title.push('/');
            }
            let esc = |s: &str| {
                s.replace('&', "&amp;")
                    .replace('<', "&lt;")
                    .replace('>', "&gt;")
                    .replace('"', "&quot;")
            };
            let mut body = format!(
                "<!doctype html><meta charset=\"utf-8\"><title>Index of /{}</title><h1>Index of /{}</h1><ul>",
                esc(&rel_title),
                esc(&rel_title)
            );
            for (is_dir, name) in entries {
                body.push_str(&format!(
                    "<li><a href=\"{}{}\">{}</a></li>",
                    site_pct_encode(&name),
                    if is_dir { "/" } else { "" },
                    esc(&name)
                ));
            }
            body.push_str("</ul>");
            let hdr = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n",
                body.len()
            );
            let _ = stream.write_all(hdr.as_bytes());
            if !head_only {
                let _ = stream.write_all(body.as_bytes());
            }
            return;
        }
        if target.is_file() {
            let Ok(mut f) = std::fs::File::open(&target) else {
                return http_404(&mut stream);
            };
            let Ok(meta) = f.metadata() else {
                return http_404(&mut stream);
            };
            if !meta.is_file() {
                return http_404(&mut stream);
            }
            let size = meta.len();
            let (mut start, mut end) = (0u64, size.saturating_sub(1));
            let mut status = "200 OK";
            let mut extra = String::new();
            if let Some(spec) = range.strip_prefix("bytes=") {
                if let Some((a, b)) = spec.split_once('-') {
                    let parsed = if a.is_empty() {
                        b.parse::<u64>()
                            .ok()
                            .map(|suf| (size.saturating_sub(suf), size.saturating_sub(1)))
                    } else {
                        let s = a.parse::<u64>().unwrap_or(size);
                        let e = if b.is_empty() {
                            size.saturating_sub(1)
                        } else {
                            b.parse::<u64>().unwrap_or(size.saturating_sub(1)).min(size.saturating_sub(1))
                        };
                        Some((s, e))
                    };
                    if let Some((s, e)) = parsed {
                        if s <= e && s < size {
                            start = s;
                            end = e;
                            status = "206 Partial Content";
                            extra = format!("Content-Range: bytes {start}-{end}/{size}\r\n");
                        }
                    }
                }
            }
            let len = if size == 0 || end < start { 0 } else { end - start + 1 };
            let hdr = format!(
                "HTTP/1.1 {status}\r\nContent-Type: {}\r\nContent-Length: {len}\r\nAccept-Ranges: bytes\r\nCache-Control: no-store\r\n{extra}Connection: close\r\nAccess-Control-Allow-Origin: *\r\n\r\n",
                mime_for(&target.to_string_lossy())
            );
            if stream.write_all(hdr.as_bytes()).is_err() {
                return;
            }
            if head_only {
                return;
            }
            if f.seek(SeekFrom::Start(start)).is_err() {
                return;
            }
            let mut left = len;
            let mut chunk = [0u8; 65536];
            while left > 0 {
                let want = left.min(chunk.len() as u64) as usize;
                match f.read(&mut chunk[..want]) {
                    Ok(0) => break,
                    Ok(n) => {
                        if stream.write_all(&chunk[..n]).is_err() {
                            break;
                        }
                        left -= n as u64;
                    }
                    Err(_) => break,
                }
            }
            return;
        }
        return http_404(&mut stream);
    }
    if path_part == "/f" {
        if q.get("t").copied().unwrap_or("") != token {
            return http_404(&mut stream);
        }
        let path = pct_decode(q.get("p").copied().unwrap_or(""));
        let Ok(mut f) = std::fs::File::open(&path) else {
            return http_404(&mut stream);
        };
        let Ok(meta) = f.metadata() else {
            return http_404(&mut stream);
        };
        if !meta.is_file() {
            return http_404(&mut stream);
        }
        let size = meta.len();
        let (mut start, mut end) = (0u64, size.saturating_sub(1));
        let mut status = "200 OK";
        let mut extra = String::new();
        if let Some(spec) = range.strip_prefix("bytes=") {
            if let Some((a, b)) = spec.split_once('-') {
                let parsed = if a.is_empty() {
                    b.parse::<u64>()
                        .ok()
                        .map(|suf| (size.saturating_sub(suf), size.saturating_sub(1)))
                } else {
                    let s = a.parse::<u64>().unwrap_or(size);
                    let e = if b.is_empty() {
                        size.saturating_sub(1)
                    } else {
                        b.parse::<u64>().unwrap_or(size.saturating_sub(1)).min(size.saturating_sub(1))
                    };
                    Some((s, e))
                };
                if let Some((s, e)) = parsed {
                    if s <= e && s < size {
                        start = s;
                        end = e;
                        status = "206 Partial Content";
                        extra = format!("Content-Range: bytes {start}-{end}/{size}\r\n");
                    }
                }
            }
        }
        let len = if size == 0 || end < start { 0 } else { end - start + 1 };
        let hdr = format!(
            "HTTP/1.1 {status}\r\nContent-Type: {}\r\nContent-Length: {len}\r\nAccept-Ranges: bytes\r\n{extra}Connection: close\r\nAccess-Control-Allow-Origin: *\r\n\r\n",
            mime_for(&path)
        );
        if stream.write_all(hdr.as_bytes()).is_err() {
            return;
        }
        if head_only {
            return;
        }
        if f.seek(SeekFrom::Start(start)).is_err() {
            return;
        }
        let mut left = len;
        let mut chunk = [0u8; 65536];
        while left > 0 {
            let want = left.min(chunk.len() as u64) as usize;
            match f.read(&mut chunk[..want]) {
                Ok(0) => break,
                Ok(n) => {
                    if stream.write_all(&chunk[..n]).is_err() {
                        break;
                    }
                    left -= n as u64;
                }
                Err(_) => break,
            }
        }
        return;
    }
    http_404(&mut stream);
}

/// Prepare a video WebKit cannot demux/decode: remux the streams into MP4 (fast, lossless)
/// or transcode to H.264/AAC when copying fails. Cached per path+size+mtime.
fn video_prepare(path: &str) -> Value {
    let (size, mtime) = std::fs::metadata(path)
        .ok()
        .map(|m| {
            (
                m.len(),
                m.modified()
                    .ok()
                    .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                    .map(|d| d.as_secs())
                    .unwrap_or(0),
            )
        })
        .unwrap_or((0, 0));
    let mut h = DefaultHasher::new();
    path.hash(&mut h);
    size.hash(&mut h);
    mtime.hash(&mut h);
    let key = format!("{:016x}", h.finish());
    let dir = home().join(".cache/hermes-lite/video-cache");
    let _ = std::fs::create_dir_all(&dir);
    let out = dir.join(format!("{key}.mp4"));
    if !out.exists() {
        let tmp = dir.join(format!("{key}.part.mp4"));
        let _ = std::fs::remove_file(&tmp);
        let run = |args: &[&str]| {
            Command::new("ffmpeg")
                .args(["-y", "-nostdin", "-v", "error", "-i", path])
                .args(args)
                .arg(&tmp)
                .status()
                .ok()
                .map(|s| s.success())
                .unwrap_or(false)
        };
        let mut ok = run(&["-c", "copy", "-movflags", "+faststart"]);
        if !ok {
            let _ = std::fs::remove_file(&tmp);
            ok = run(&[
                "-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-pix_fmt", "yuv420p",
                "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart",
            ]);
        }
        if !ok {
            let _ = std::fs::remove_file(&tmp);
            return json!({ "ok": false, "error": "ffmpeg failed" });
        }
        let _ = std::fs::rename(&tmp, &out);
    }
    json!({ "ok": true, "url": file_url_for(&out.to_string_lossy()) })
}

const ARCHIVE_PREVIEW_MAX: usize = 500;

/// Archive preview: list the members with the system `7z` (same binary max-file-manager uses),
/// capped like its preview panel. Runs in a worker thread: callers spawn it.
fn list_archive(path: &str) -> Value {
    let out = Command::new("7z")
        .args(["l", "-slt", "-p-", "--", path])
        .output()
        .or_else(|_| Command::new("7za").args(["l", "-slt", "-p-", "--", path]).output());
    let out = match out {
        Ok(o) => o,
        Err(_) => return json!({ "ok": false, "error": "7z is not installed" }),
    };
    let text = String::from_utf8_lossy(&out.stdout);
    let format = text
        .lines()
        .find_map(|l| l.strip_prefix("Type = ").map(|s| s.trim().to_string()))
        .unwrap_or_default();
    let mut entries: Vec<(String, u64, bool)> = Vec::new();
    let mut cur: Option<(String, u64, bool)> = None;
    let mut header_done = false;
    for line in text.lines() {
        let line = line.trim_end();
        let Some((k, v)) = line.split_once(" = ") else {
            continue;
        };
        if k == "Path" {
            if let Some(e) = cur.take() {
                entries.push(e);
            }
            if !header_done {
                // the first block describes the archive itself, not a member
                header_done = true;
                cur = None;
            } else {
                cur = Some((v.to_string(), 0, false));
            }
        } else if let Some(c) = cur.as_mut() {
            if k == "Size" {
                c.1 = v.parse().unwrap_or(0);
            } else if k == "Folder" {
                if v.trim() == "+" {
                    c.2 = true;
                }
            } else if k == "Attributes" && v.trim_start().to_ascii_uppercase().starts_with('D') {
                c.2 = true;
            }
        }
    }
    if let Some(e) = cur.take() {
        entries.push(e);
    }
    let base = path.rsplit('/').next().unwrap_or("");
    entries.retain(|(name, _, _)| name != base && name != path);
    let count = entries.len();
    let capped = count > ARCHIVE_PREVIEW_MAX;
    let list: Vec<Value> = entries
        .into_iter()
        .take(ARCHIVE_PREVIEW_MAX)
        .map(|(name, size, dir)| json!({ "name": name, "size": size, "dir": dir }))
        .collect();
    let ok = out.status.success();
    let err = if ok {
        String::new()
    } else {
        text.lines()
            .rev()
            .find(|l| !l.trim().is_empty())
            .unwrap_or("7z failed")
            .trim()
            .to_string()
    };
    json!({ "ok": ok, "format": format, "entries": list, "count": count, "capped": capped, "error": err })
}

/// Reserve/restore the left strip of the chat UI (below its titlebar) for the overlaid pane.
fn set_chat_preview_space(view: &HqWebView, open: bool, width: i32) {
    view.eval(&format!(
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

/// One browser tab in the preview pane (its own WebKit view inside the GtkStack).
/// `kind` is "web" or a built-in panel ("files", "git") whose UI lives in the chat
/// webview: the GTK stack is hidden for those and they never navigate their WebKit view.
struct ContainerCtx {
    profile: HqProfile,
    downloads_wired: bool,
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct PvLoadError {
    url: String,
    host: String,
    category: &'static str,
    code: i32,
    domain: i32,
    raw_error: String,
    is_local: bool,
}

fn classify_load_error(url: &str, domain: i32, code: i32, raw_error: &str) -> Option<PvLoadError> {
    let raw_upper = raw_error.to_ascii_uppercase();
    if code == -3 || raw_upper.contains("ERR_ABORTED") {
        return None;
    }
    let trimmed = url.trim();
    if trimmed.is_empty()
        || trimmed.eq_ignore_ascii_case("about:blank")
        || trimmed.starts_with("hermes-ui://")
        || trimmed.starts_with("chrome-error://")
    {
        return None;
    }
    let host = url_host(trimmed);
    let is_local = is_local_or_private_host(&host);
    let category = if domain == 99 || raw_upper.contains("RENDER_PROCESS") {
        "crashed"
    } else if code == -20 || raw_upper.contains("ERR_BLOCKED_BY_CLIENT") {
        "blocked"
    } else if matches!(code, -106 | -21 | -331)
        || raw_upper.contains("ERR_INTERNET_DISCONNECTED")
        || raw_upper.contains("ERR_NETWORK_CHANGED")
        || raw_upper.contains("ERR_NETWORK_IO_SUSPENDED")
    {
        "offline"
    } else if matches!(code, -300 | -301 | -302 | -4)
        || raw_upper.contains("ERR_INVALID_URL")
        || raw_upper.contains("ERR_DISALLOWED_URL_SCHEME")
        || raw_upper.contains("ERR_UNKNOWN_URL_SCHEME")
    {
        "invalid_url"
    } else if matches!(code, -130 | -131 | -111 | -120 | -127 | -336)
        || raw_upper.contains("ERR_PROXY_")
        || raw_upper.contains("ERR_TUNNEL_CONNECTION_FAILED")
        || raw_upper.contains("ERR_SOCKS_CONNECTION_FAILED")
        || raw_upper.contains("ERR_NO_SUPPORTED_PROXIES")
    {
        "proxy"
    } else if domain == 6
        || matches!(code, -105 | -137)
        || raw_upper.contains("ERR_NAME_NOT_RESOLVED")
        || raw_upper.contains("ERR_NAME_RESOLUTION_FAILED")
    {
        "dns"
    } else if matches!(code, -118 | -7)
        || raw_upper.contains("ERR_CONNECTION_TIMED_OUT")
        || raw_upper.contains("ERR_TIMED_OUT")
    {
        "timeout"
    } else if domain == 3
        || (-299..=-200).contains(&code)
        || matches!(code, -107 | -113 | -117 | -126 | -148 | -159 | -180)
        || raw_upper.contains("ERR_CERT_")
        || raw_upper.contains("ERR_SSL_")
    {
        "ssl"
    } else if domain == 7
        || domain == 4
        || matches!(code, -310 | -321)
        || raw_upper.contains("ERR_TOO_MANY_REDIRECTS")
        || raw_upper.contains("ERR_INVALID_HTTP_RESPONSE")
        || raw_upper.contains("ERR_HTTP_")
    {
        "http"
    } else if domain == 2
        || matches!(code, -100 | -101 | -102 | -103 | -104 | -108 | -109 | -324)
        || raw_upper.contains("ERR_CONNECTION_")
        || raw_upper.contains("ERR_ADDRESS_")
        || raw_upper.contains("ERR_EMPTY_RESPONSE")
    {
        "refused"
    } else {
        "generic"
    };
    Some(PvLoadError {
        url: trimmed.to_string(),
        host,
        category,
        code,
        domain,
        raw_error: raw_error.to_string(),
        is_local,
    })
}

struct PvTab {
    id: u64,
    kind: &'static str,
    private: bool,
    wv: HqWebView,
    url: Rc<RefCell<String>>,
    title: Rc<RefCell<String>>,
    /// Load phase shown in the chrome: "" | "connecting" | "redirecting" | "loading" | "failed".
    status: Rc<RefCell<String>>,
    /// Last fatal page-load error for this tab, shown in the themed `#pv-error` panel.
    error: Rc<RefCell<Option<PvLoadError>>>,
    /// Pinned tabs stay compact at the start of the strip (like Chrome) and persist.
    pinned: bool,
    /// PNG data URL of the page favicon, filled lazily from the WebView.
    favicon: Rc<RefCell<String>>,
    /// Currently hovered link URI for the bottom-left preview pill.
    hover_url: Rc<RefCell<String>>,
    /// Find-in-page match counters for this tab.
    find_total: Rc<Cell<u32>>,
    find_idx: Rc<Cell<u32>>,
    /// True for lazily restored tabs that have not yet loaded their URL.
    unloaded: Cell<bool>,
    /// Browser container id (0 = no container; always 0 for private and built-in panels).
    container: u64,
    /// Tab group id (0 = no group; always 0 for private and pinned tabs).
    group: u64,
    /// Browser session (workspace) id this tab belongs to.
    session: u64,
    /// Split-view partner tab id (0 = not in a split). Both sides carry each other's id.
    split: u64,
    /// Axis of the split pair: false = side-by-side (left/right), true = stacked (top/bottom).
    split_axis: bool,
    /// Fraction of the page area given to the first (left/top) view, clamped to 0.25..=0.75.
    split_ratio: f64,
}

#[derive(Clone, Debug, PartialEq)]
struct PvGroup {
    id: u64,
    name: String,
    color: String,
    collapsed: bool,
    session: u64,
}

#[derive(Clone, Debug, PartialEq)]
struct PvSession {
    id: u64,
    name: String,       // "" for default unnamed session -> UI localizes to "Default"/"عمومی"
    color: String,      // one of SESSION_COLORS
    active_tab: u64,    // last active tab id in this session (0 if none)
    project_id: String, // linked Hermes Lite project id, or ""
}

struct PvState {
    tabs: Vec<PvTab>,
    active: u64,
    next_id: u64,
    width: i32,
    open: bool,
    /// True while the browser lives in its own top-level window instead of the chat pane.
    undocked: bool,
    /// True while the docked browser fills the whole chat window instead of the side strip.
    fill: bool,
    /// True while an HTML overlay (tab sheet / address suggestions) covers the pane, so the
    /// native WebKit view is hidden and those HTML layers are actually visible/clickable.
    overlay: bool,
    /// UI direction, for the pane's outer edge geometry.
    rtl: bool,
    /// Vertical tab strip (Edge-style sidebar) instead of the horizontal tab row.
    vertical: bool,
    /// Whether the vertical tab strip is collapsed to icon-only rail.
    vtab_collapsed: bool,
    /// Saved width of the expanded vertical tab strip (px).
    vtab_width: i32,
    /// True while hovering over a collapsed vertical tab strip with auto-expand enabled.
    vtab_hover: bool,
    /// Login captured from a page submit and waiting for the user's Save/Never answer.
    pending_cred: Option<Value>,
    /// Closed tabs stack (kind, url, container), newest last (unified across UI and Ctrl+W).
    closed_tabs: Vec<(String, String, u64)>,
    /// Saved browsers containers and the next id to allocate (never reused after deletion).
    containers: Vec<PvContainer>,
    container_next: u64,
    /// Tab groups (Chrome-style coloured, named groups of tabs).
    groups: Vec<PvGroup>,
    group_next: u64,
    /// Browser sessions (named, colour-coded workspaces, each with its own tabs).
    sessions: Vec<PvSession>,
    active_session: u64,
    session_next: u64,
    /// Flat "all sessions" view: every session's tabs in one strip with no session labels.
    /// Not persisted in session.json.
    all_view: bool,
    /// Auto-create/switch sessions per Hermes Lite project (config `pvAutoProjectSession`).
    auto_project_session: bool,
    /// Hibernated groups (raw JSON records like entries) and the next id to allocate.
    hib_groups: Vec<Value>,
    hib_next: u64,
    /// Ad blocker toggle state (persisted in config.json `adBlock`).
    adblock: bool,
    /// Bookmarks bar toggle state (persisted in config.json `showBookmarksBar`).
    show_bmbar: bool,
    /// Status bar toggle state (persisted in config.json `showStatusBar`, default on).
    show_statusbar: bool,
    /// Built-in web reading styles (persisted in config.json).
    web_persian_font: bool,
    web_force_dark: bool,
    /// Find-in-page bar state.
    find_open: bool,
    find_query: String,
    /// HTML5 video fullscreen state.
    html_fullscreen: bool,
    was_win_fullscreen: bool,
    /// Active project id + files root of the chat, mirrored for panels drawn in the
    /// detached browser window (its own webview has no session/project state).
    panel_project: String,
    panel_project_name: String,
    panel_project_color: String,
    panel_root: String,
    /// Monotonic sequence + target local path for the built-in Files browser.
    /// Delivered inside `push_state()` so freshly booted chrome webviews (cold CLI launch or
    /// `undock()`) open the requested path reliably without racing `evaluate_script`.
    files_open_seq: u64,
    files_open: Option<(u64, String, bool)>,
    /// Last allocation rectangle handed to the native page host (device px). Mirrored to the
    /// HTML chrome so the PiP placeholder card lands exactly where the moved page used to be.
    host_rect: HqRect,
    /// Full page-area rectangle before a split divides it (device px).
    area_rect: HqRect,
    /// Cached split layout mode (narrow one-pane switcher / wide two-pane view).
    split_narrow: bool,
    split_wide: bool,
    /// Edge of the native drag hint currently visible ("left"/"right"/"bottom"); empty when hidden.
    split_hint_edge: String,
}

/// Localized loading-status text (the bottom-left page status pill).
fn pv_status_text(status: &str, fa: bool) -> &'static str {
    match (status, fa) {
        ("connecting", true) => "در حال اتصال…",
        ("redirecting", true) => "در حال هدایت…",
        ("loading", true) => "در حال بارگذاری…",
        ("failed", true) => "اتصال ناموفق",
        ("connecting", false) => "Connecting…",
        ("redirecting", false) => "Redirecting…",
        ("loading", false) => "Loading…",
        ("failed", false) => "Connection failed",
        _ => "",
    }
}

/// Widths and heights for the Edge-style vertical tab sidebar.
const PV_VTAB_COLLAPSED: i32 = 48;
const PV_VTAB_DEFAULT: i32 = 240;
const PV_VTAB_MIN: i32 = 180;
const PV_VTAB_MAX: i32 = 380;
/// Single toolbar row height in wide vertical mode (detached window & fill mode).
const PV_VERT_WIDE_TOP: i32 = 46;
/// Top of the WebKit host below the titlebar: 36 titlebar + chrome + 10 gap. The chrome is
/// 108px, or 74px with vertical tabs (its button row folds next to the address row), plus
/// 30px while the save-password row shows.
const PV_TOP: i32 = 156;
/// Wide chrome (fill / detached window): tab strip 40 + gap 4 + address row 28 + padding 6,
/// i.e. the action buttons ride beside the address bar instead of on a third row.
const PV_WIDE_TOP: i32 = 78;
/// Bottom status bar height in device px across docked, fill, and detached modes.
const PV_STATUSBAR_H: i32 = 26;
/// Gap between the two split panes (device px); the HTML divider sits in this gap.
const SPLIT_GAP: i32 = 6;
/// Below this page-area width (CSS px) a split renders as one pane + a switcher bar.
const SPLIT_NARROW_W: i32 = 720;
/// Height of the narrow-mode split switcher bar added to the chrome (same unit as --pv-extra).
const SPLIT_BAR_H: i32 = 30;
const SPLIT_MIN_RATIO: f64 = 0.25;
const SPLIT_MAX_RATIO: f64 = 0.75;

fn split_ratio_clamp(r: f64) -> f64 {
    if !r.is_finite() {
        0.5
    } else {
        r.clamp(SPLIT_MIN_RATIO, SPLIT_MAX_RATIO)
    }
}

/// (left/top rect, right/bottom rect) inside `area` for an axis ('h' side-by-side, 'v' stacked).
fn split_pane_rects(area: HqRect, stacked: bool, ratio: f64) -> (HqRect, HqRect) {
    let ratio = split_ratio_clamp(ratio);
    if stacked {
        let usable = (area.height() - SPLIT_GAP).max(2);
        let h1 = ((usable as f64 * ratio).round() as i32).clamp(1, usable - 1);
        (
            HqRect::new(area.x(), area.y(), area.width(), h1),
            HqRect::new(area.x(), area.y() + h1 + SPLIT_GAP, area.width(), usable - h1),
        )
    } else {
        let usable = (area.width() - SPLIT_GAP).max(2);
        let w1 = ((usable as f64 * ratio).round() as i32).clamp(1, usable - 1);
        (
            HqRect::new(area.x(), area.y(), w1, area.height()),
            HqRect::new(area.x() + w1 + SPLIT_GAP, area.y(), usable - w1, area.height()),
        )
    }
}

/// Whether a tab may join a split view (kind/private/pinned/url only; error/unloaded checked at render time).
fn split_eligible(kind: &str, private: bool, pinned: bool, url: &str) -> bool {
    kind == "web"
        && !private
        && !pinned
        && !url.is_empty()
        && url != "about:blank"
        && (url.starts_with("http://") || url.starts_with("https://"))
}
fn pv_statusbar_height(show: bool, html_fs: bool) -> i32 {
    if show && !html_fs { PV_STATUSBAR_H } else { 0 }
}
/// Docked vertical-tab chrome is 74px (no tab row), i.e. 36px shorter than the 110px 3-row chrome.
const PV_VERT_CHROME: i32 = 74;
fn pv_top(vertical: bool, prompt: bool) -> i32 {
    PV_TOP - if vertical { 110 - PV_VERT_CHROME } else { 0 } + if prompt { 30 } else { 0 }
}

/// Browser keyboard shortcuts. Matched on physical X11 US hardware keycodes where letters
/// are used so they work identically on the Persian layout.
#[derive(Debug, PartialEq, Eq)]
enum PvShortcut {
    NewTab,
    ReopenTab,
    NewPrivateTab,
    FocusAddress,
    CloseTab,
    Find,
    Reload,
    ReloadHard,
    Print,
    Bookmark,
    Bookmarks,
    BookmarksBar,
    StatusBar,
    History,
    Downloads,
    NextTab,
    PrevTab,
    TabIndex(usize),
    TabLast,
    Back,
    Forward,
    ToggleVerticalTabs,
    ToggleSessions,
    PrevSession,
    NextSession,
    SplitView,
}

fn is_paste_shortcut(key: u32, sc: u32, mods: u32) -> bool {
    let ctrl = (mods & HQ_MOD_CTRL) != 0;
    let shift = (mods & HQ_MOD_SHIFT) != 0;
    let alt = (mods & HQ_MOD_ALT) != 0;
    let super_m = (mods & HQ_MOD_SUPER) != 0;
    // Qt::Key_V = 0x56, Qt::Key_Insert = 0x01000006, Arabic ra = 0x0631, X11 scancode V = 55
    if ctrl && !alt && !super_m && !shift {
        return key == 0x56 || key == 0x76 || key == 0x0631 || sc == 55;
    }
    shift && !ctrl && !alt && !super_m && key == 0x01000006
}

fn is_pasteable_image_path(p: &Path) -> bool {
    let ext = p
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();
    matches!(ext.as_str(), "png" | "jpg" | "jpeg" | "webp" | "gif" | "bmp" | "avif")
}

fn uri_to_local_path(uri: &str) -> Option<PathBuf> {
    let rest = uri.strip_prefix("file://")?;
    let mut out = Vec::with_capacity(rest.len());
    let b = rest.as_bytes();
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let Ok(hex) = std::str::from_utf8(&b[i + 1..i + 3]) {
                if let Ok(v) = u8::from_str_radix(hex, 16) {
                    out.push(v);
                    i += 3;
                    continue;
                }
            }
        }
        out.push(b[i]);
        i += 1;
    }
    Some(PathBuf::from(String::from_utf8_lossy(&out).into_owned()))
}

fn read_clipboard_images() -> Vec<(String, String, String)> {
    if qt_ffi::clipboard_has_image() {
        if let Some(bytes) = qt_ffi::clipboard_read_image_png() {
            if !bytes.is_empty() && bytes.len() as u64 <= MAX_IMAGE_READ {
                let b64 = base64::engine::general_purpose::STANDARD.encode(&bytes);
                return vec![("image/png".into(), "pasted-image.png".into(), b64)];
            }
        }
    }
    let uris = qt_ffi::clipboard_read_uris();
    if !uris.is_empty() {
        let mut out = Vec::new();
        for uri in uris.into_iter().take(10) {
            let Some(path) = uri_to_local_path(&uri) else { continue };
            if !is_pasteable_image_path(&path) { continue; }
            let Ok(meta) = std::fs::metadata(&path) else { continue };
            if !meta.is_file() || meta.len() == 0 || meta.len() > MAX_IMAGE_READ { continue; }
            let Ok(bytes) = std::fs::read(&path) else { continue };
            let name = path
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_else(|| "pasted-image.png".into());
            let mime = mime_for(&path.to_string_lossy()).to_string();
            let b64 = base64::engine::general_purpose::STANDARD.encode(&bytes);
            out.push((mime, name, b64));
        }
        if !out.is_empty() {
            return out;
        }
    }
    Vec::new()
}

fn clipboard_image_paste_js(files: &[(String, String, String)]) -> String {
    let payload: Vec<Value> = files
        .iter()
        .map(|(mime, name, b64)| json!({ "mime": mime, "name": name, "b64": b64 }))
        .collect();
    let json_str = serde_json::to_string(&payload).unwrap_or_else(|_| "[]".into());
    format!(
        r#"(function(items){{
  try {{
    var target = document.activeElement || document.body || document;
    while (target) {{
      if (target.shadowRoot && target.shadowRoot.activeElement) {{
        target = target.shadowRoot.activeElement;
        continue;
      }}
      if (target.tagName === 'IFRAME') {{
        try {{
          var doc = target.contentDocument;
          if (doc && doc.activeElement) {{ target = doc.activeElement; continue; }}
        }} catch (_) {{}}
      }}
      break;
    }}
    var targetDoc = target.ownerDocument || document;
    var targetWin = targetDoc.defaultView || window;
    var dt = new targetWin.DataTransfer();
    for (var i = 0; i < items.length; i++) {{
      var it = items[i];
      var bin = atob(it.b64);
      var arr = new Uint8Array(bin.length);
      for (var j = 0; j < bin.length; j++) arr[j] = bin.charCodeAt(j);
      var file = new targetWin.File([arr], it.name, {{ type: it.mime }});
      dt.items.add(file);
    }}
    var ev;
    try {{
      ev = new targetWin.ClipboardEvent('paste', {{ bubbles: true, cancelable: true, composed: true, clipboardData: dt }});
    }} catch (_) {{
      ev = new targetWin.Event('paste', {{ bubbles: true, cancelable: true, composed: true }});
    }}
    if (!ev.clipboardData || !ev.clipboardData.files || ev.clipboardData.files.length === 0) {{
      Object.defineProperty(ev, 'clipboardData', {{ value: dt, configurable: true }});
    }}
    target.dispatchEvent(ev);
  }} catch (_) {{}}
}})({json_str});"#
    )
}

fn pv_key_shortcut(key: u32, sc: u32, mods: u32) -> Option<PvShortcut> {
    let ctrl = (mods & HQ_MOD_CTRL) != 0;
    let shift = (mods & HQ_MOD_SHIFT) != 0;
    let alt = (mods & HQ_MOD_ALT) != 0;

    // Qt::Key_F5 = 0x01000034, Left = 0x01000012, Right = 0x01000014, Tab = 0x01000001, Backtab = 0x01000002
    if key == 0x01000034 && !alt {
        return Some(if ctrl || shift { PvShortcut::ReloadHard } else { PvShortcut::Reload });
    }
    if alt && !ctrl && !shift {
        return match key {
            0x01000012 => Some(PvShortcut::Back),
            0x01000014 => Some(PvShortcut::Forward),
            _ => None,
        };
    }
    if shift && alt && !ctrl && (sc == 57 || key == 0x4e || key == 0x6e) {
        return Some(PvShortcut::SplitView);
    }
    if ctrl && !alt && !shift {
        if key == 0x01000001 {
            return Some(PvShortcut::NextTab);
        }
        return match sc {
            28 => Some(PvShortcut::NewTab),
            46 => Some(PvShortcut::FocusAddress),
            25 => Some(PvShortcut::CloseTab),
            41 => Some(PvShortcut::Find),
            27 => Some(PvShortcut::Reload),
            33 => Some(PvShortcut::Print),
            40 => Some(PvShortcut::Bookmark),
            43 => Some(PvShortcut::History),
            44 => Some(PvShortcut::Downloads),
            10..=17 => Some(PvShortcut::TabIndex((sc - 10) as usize)),
            18 => Some(PvShortcut::TabLast),
            _ => match key {
                0x54 | 0x74 => Some(PvShortcut::NewTab),
                0x4c | 0x6c => Some(PvShortcut::FocusAddress),
                0x57 | 0x77 => Some(PvShortcut::CloseTab),
                0x46 | 0x66 => Some(PvShortcut::Find),
                0x52 | 0x72 => Some(PvShortcut::Reload),
                0x50 | 0x70 => Some(PvShortcut::Print),
                0x44 | 0x64 => Some(PvShortcut::Bookmark),
                0x48 | 0x68 => Some(PvShortcut::History),
                0x4a | 0x6a => Some(PvShortcut::Downloads),
                0x31..=0x38 => Some(PvShortcut::TabIndex((key - 0x31) as usize)),
                0x39 => Some(PvShortcut::TabLast),
                _ => None,
            },
        };
    }
    if ctrl && shift && !alt {
        if key == 0x01000001 || key == 0x01000002 {
            return Some(PvShortcut::PrevTab);
        }
        return match sc {
            28 => Some(PvShortcut::ReopenTab),
            32 => Some(PvShortcut::Bookmarks),
            56 => Some(PvShortcut::BookmarksBar),
            39 => Some(PvShortcut::StatusBar),
            57 => Some(PvShortcut::NewPrivateTab),
            27 => Some(PvShortcut::ReloadHard),
            59 => Some(PvShortcut::ToggleVerticalTabs),
            26 => Some(PvShortcut::ToggleSessions),
            34 => Some(PvShortcut::PrevSession),
            35 => Some(PvShortcut::NextSession),
            _ => match key {
                0x54 => Some(PvShortcut::ReopenTab),
                0x4f | 0x6f => Some(PvShortcut::Bookmarks),
                0x42 => Some(PvShortcut::BookmarksBar),
                0x53 | 0x73 => Some(PvShortcut::StatusBar),
                0x4e => Some(PvShortcut::NewPrivateTab),
                0x52 => Some(PvShortcut::ReloadHard),
                0x56 => Some(PvShortcut::ToggleVerticalTabs),
                0x45 => Some(PvShortcut::ToggleSessions),
                0x5b | 0x7b => Some(PvShortcut::PrevSession),
                0x5d | 0x7d => Some(PvShortcut::NextSession),
                _ => None,
            },
        };
    }
    None
}

fn is_fullscreen(w: &HqWin) -> bool {
    w.is_fullscreen()
}

/// The detached browser window: a second QtWebEngine view loads `hermes-ui://browser/`
/// and the page host is reparented into it.
struct UndockWin {
    win: HqWin,
    chrome: HqWebView,
    /// True while an open HTML popup/panel owns the whole window's input area.
    full: Rc<Cell<bool>>,
}

/// A rounded-rectangle cairo region (1px scanlines) used to clip the frameless browser window.
fn round_window_region(w: i32, h: i32, r: i32) -> cairo::Region {
    let reg = cairo::Region::create();
    if w <= 0 || h <= 0 { return reg; }
    let r = r.clamp(0, w.min(h) / 2);
    if r == 0 {
        let _ = reg.union_rectangle(&cairo::RectangleInt::new(0, 0, w, h));
        return reg;
    }
    for y in 0..h {
        let dy = if y < r {
            (r - y) as f64 - 0.5
        } else if y >= h - r {
            (y - (h - r)) as f64 + 0.5
        } else {
            0.0
        };
        let dx = if dy > 0.0 {
            ((r as f64) - ((r * r) as f64 - dy * dy).max(0.0).sqrt()).ceil() as i32
        } else {
            0
        };
        let ww = w - 2 * dx;
        if ww > 0 {
            let _ = reg.union_rectangle(&cairo::RectangleInt::new(dx, y, ww, 1));
        }
    }
    reg
}

/// Frameless detached browser: KWin/Qt manages window clipping on Wayland.
#[allow(dead_code)]
fn apply_browser_shape(_w: &HqWin) {}

/// Legacy content-mode classifier kept for its pure unit test; the live PiP path no
/// longer reloads pages (web tabs are re-parented, files use the mini player).
#[allow(dead_code)]
fn pip_mode(src: &str) -> &'static str {
    if src.starts_with("http://") || src.starts_with("https://") || src.starts_with("file://") {
        "media"
    } else {
        "page"
    }
}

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

#[allow(dead_code)]
enum PipKind {
    /// A live web tab moved into the PiP window without reloading.
    Reparent {
        wv: HqWebView,
    },
    /// The self-contained player for the files tab (direct media URL).
    Player {
        wv: HqWebView,
        time: Rc<Cell<f64>>,
        paused: Rc<Cell<bool>>,
        src: String,
    },
}

#[allow(dead_code)]
struct PipWin {
    win: HqWin,
    kind: PipKind,
    source: PipSource,
    /// The page-attach config for a live web tab; re-evaluated after every navigation of
    /// the hosted tab because a new document loses the attached state and toolbar.
    attach_cfg: Value,
}

impl PipWin {
    fn reattach_script(&self, tab_id: u64) -> Option<String> {
        match (&self.kind, self.source) {
            (PipKind::Reparent { .. }, PipSource::Web(id)) if id == tab_id => Some(format!(
                "{PIP_JS}\n;window.__hlPipPageAttach && window.__hlPipPageAttach({});",
                self.attach_cfg
            )),
            _ => None,
        }
    }
}

/// Tabbed in-app browser built on Qt 6 + QtWebEngine (Chromium).
#[derive(Clone)]
struct PreviewCtl {
    st: Rc<RefCell<PvState>>,
    host: HqHost,
    /// Second native page host for the inactive split pane.
    split_host: HqHost,
    window: HqWin,
    chat: Rc<RefCell<Option<HqWebView>>>,
    popups: mpsc::Sender<(String, bool, u64, bool)>,
    /// JS channel to the chat UI; panel callbacks are mirrored to the detached chrome by the pump.
    js_tx: mpsc::Sender<String>,
    /// Shared QtWebEngine profile for normal tabs.
    default_profile: HqProfile,
    /// Extra profiles, one per container (lazy): each has its own cookie jar, storage and cache.
    container_ctxs: Rc<RefCell<HashMap<u64, ContainerCtx>>>,
    /// Coalescing flags for UI state pushes and debounced session saves.
    push_pending: Rc<Cell<bool>>,
    push_soon_pending: Rc<Cell<bool>>,
    session_save_pending: Rc<Cell<bool>>,
    /// Monotonic version for cached slow metadata (bookmarks, top sites, creds, favicons).
    meta_ver: Rc<Cell<u64>>,
    meta_cache: Rc<RefCell<Option<(u64, Value, Value, Value, Value, std::collections::HashSet<String>)>>>,
    chat_meta_ver: Rc<Cell<u64>>,
    det_meta_ver: Rc<Cell<u64>>,
    /// Last proxy/identity config signatures seen by either window's config handler.
    last_proxy_sig: Rc<RefCell<String>>,
    last_identity_sig: Rc<RefCell<String>>,
    /// Set while the browser lives in its own top-level window.
    undock: Rc<RefCell<Option<UndockWin>>>,
    /// Inlined app HTML, reused for the detached window's chrome webview.
    html: Rc<String>,
    /// Native Qt status pill floating bottom-left over the page while loading/hovering.
    status_pill: HqStatusPill,
    /// Native overlays for the split view: active-frame, drag hint, inactive-pane URL chip.
    split_frame: HqSplitFrame,
    split_hint: HqSplitHint,
    split_chip: HqStatusPill,
    /// Download entries and active QtWebEngine download handles.
    downloads: Rc<RefCell<DlState>>,
    /// Native Qt compact floating Find-in-Page overlay at top-right of the browser page.
    find_bar: HqFindBar,
    /// Pending web PDF response URLs mapped to the tab id that should open them in viewer.html.
    pending_pdf_tabs: Rc<RefCell<HashMap<String, u64>>>,
    /// The single floating Picture-in-Picture window (media player or page mirror).
    pip: Rc<RefCell<Option<PipWin>>>,
    /// Optional Secure Vault bridge state (memory only: port + browser token).
    vault: VaultShared,
    /// Replies destined for a page's own webview (`window.__svReply(id, json)`).
    page_tx: mpsc::Sender<(u64, String)>,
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
    let t = if title.trim().is_empty() { tab_caption(url) } else { title.trim().to_string() };
    browser_db::history_record(url, &t, &url_host(url));
}

fn passwords_enc_path() -> PathBuf {
    home().join(".local/share/hermes-lite/passwords.enc")
}

fn passwords_path() -> PathBuf {
    home().join(".local/share/hermes-lite/passwords.json")
}

static PASSWORDS_CACHE: OnceLock<Mutex<Option<Vec<Value>>>> = OnceLock::new();
static PASSWORDS_ENCRYPTED: AtomicBool = AtomicBool::new(false);

fn passwords_is_encrypted() -> bool {
    PASSWORDS_ENCRYPTED.load(Ordering::Relaxed)
}

fn passwords_tmp_plain_path() -> PathBuf {
    let dir = cookie_runtime_dir();
    let _ = std::fs::create_dir_all(&dir);
    let _ = std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o700));
    let ns = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    dir.join(format!("pw-{}-{ns}.json", std::process::id()))
}

/// Saved logins: [{host, username, password, ts}], one entry per host+username.
/// Encrypted with GPG + OS keyring key into `passwords.enc` (same mechanism as cookies),
/// decrypted only transiently into RAM tmpfs and cached in memory while running.
fn passwords_load() -> Vec<Value> {
    let cache = PASSWORDS_CACHE.get_or_init(|| Mutex::new(None));
    if let Some(cached) = cache.lock().unwrap().as_ref() {
        return cached.clone();
    }
    let mut loaded: Option<Vec<Value>> = None;
    let enc = passwords_enc_path();
    if enc.exists() {
        if let Some(key) = cookie_key() {
            let tmp = passwords_tmp_plain_path();
            if gpg_cookie(&enc, &tmp, &key, false) {
                chmod600(&tmp);
                if let Ok(s) = std::fs::read_to_string(&tmp) {
                    loaded = serde_json::from_str::<Vec<Value>>(&s).ok();
                }
                PASSWORDS_ENCRYPTED.store(true, Ordering::Relaxed);
            }
            let _ = std::fs::remove_file(&tmp);
        }
    }
    if loaded.is_none() {
        let legacy = passwords_path();
        if legacy.exists() {
            let entries = std::fs::read_to_string(&legacy).ok()
                .and_then(|s| serde_json::from_str::<Vec<Value>>(&s).ok())
                .unwrap_or_default();
            // Auto-migrate plaintext passwords.json -> passwords.enc when keyring/gpg work.
            passwords_save(&entries);
            return entries;
        }
    }
    let out = loaded.unwrap_or_default();
    *cache.lock().unwrap() = Some(out.clone());
    out
}

fn passwords_save(entries: &[Value]) {
    let cache = PASSWORDS_CACHE.get_or_init(|| Mutex::new(None));
    *cache.lock().unwrap() = Some(entries.to_vec());
    let Ok(s) = serde_json::to_string(entries) else { return; };
    let enc = passwords_enc_path();
    let legacy = passwords_path();
    if let Some(dir) = enc.parent() { let _ = std::fs::create_dir_all(dir); }
    if let Some(key) = cookie_key() {
        let tmp_plain = passwords_tmp_plain_path();
        if std::fs::write(&tmp_plain, &s).is_ok() {
            chmod600(&tmp_plain);
            let enc_tmp = enc.with_extension("enc.tmp");
            let ok = gpg_cookie(&tmp_plain, &enc_tmp, &key, true);
            let _ = std::fs::remove_file(&tmp_plain);
            if ok {
                chmod600(&enc_tmp);
                if std::fs::rename(&enc_tmp, &enc).is_ok() {
                    let _ = std::fs::remove_file(&legacy);
                    PASSWORDS_ENCRYPTED.store(true, Ordering::Relaxed);
                    return;
                }
            }
            let _ = std::fs::remove_file(&enc_tmp);
        }
    }
    // Fallback when no keyring/gpg is reachable.
    if let Some(dir) = legacy.parent() { let _ = std::fs::create_dir_all(dir); }
    let tmp = legacy.with_extension("json.tmp");
    if std::fs::write(&tmp, s).is_ok() {
        chmod600(&tmp);
        let _ = std::fs::rename(tmp, legacy);
        PASSWORDS_ENCRYPTED.store(false, Ordering::Relaxed);
    }
}

/// Host key for credential matching: lowercase host without `www.` (no port, no userinfo).
fn url_host(url: &str) -> String {
    let rest = url.split("://").nth(1).unwrap_or(url);
    let authority = rest.split('/').next().unwrap_or("");
    let host = authority.rsplit('@').next().unwrap_or("").split(':').next().unwrap_or("").to_lowercase();
    host.strip_prefix("www.").unwrap_or(&host).to_string()
}

/// Exact origin host (no www stripping), matching QUrl::host() used by native permissions.
fn origin_host(url: &str) -> String {
    let rest = url.split("://").nth(1).unwrap_or(url);
    let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
    let hostport = authority.rsplit('@').next().unwrap_or("");
    if let Some(v6) = hostport.strip_prefix('[') {
        return v6.split(']').next().unwrap_or("").to_lowercase();
    }
    hostport.split(':').next().unwrap_or("").to_lowercase()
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

/// Owner-only permissions on the existing browser profile: WebKit's cookie jar is a plain
/// text file (old installs created it 0664); new files get 0600 from the 0077 umask.
fn lock_down_profile() {
    use std::os::unix::fs::PermissionsExt;
    let root = home().join(".local/share/hermes-lite");
    for (path, mode) in [(root.clone(), 0o700), (root.join("webdata"), 0o700), (root.join("webdata/cookies"), 0o600)] {
        if path.exists() {
            let _ = std::fs::set_permissions(&path, std::fs::Permissions::from_mode(mode));
        }
    }
}

const COOKIE_KEY_PY: &str = include_str!("../scripts/cookie_key.py");

/// The live cookie jar lives in RAM while the app runs ($XDG_RUNTIME_DIR is tmpfs); only the
/// gpg-encrypted snapshot touches the persistent disk.
fn cookie_runtime_dir() -> PathBuf {
    let base = std::env::var("XDG_RUNTIME_DIR").map(PathBuf::from)
        .unwrap_or_else(|_| std::env::temp_dir().join(format!("hermes-lite-{}", unsafe { libc::getuid() })));
    base.join("hermes-lite")
}
fn container_data_dir(cid: u64) -> PathBuf {
    home().join(format!(".local/share/hermes-lite/webdata-c/{cid}"))
}
fn qt_profile_data_dir(cid: u64) -> PathBuf {
    if cid == 0 {
        home().join(".local/share/hermes-lite/qt-webdata")
    } else {
        home().join(format!(".local/share/hermes-lite/qt-webdata-c/{cid}"))
    }
}
fn import_netscape_cookies_into_chromium_db(data_dir: &Path, jar_path: &Path) -> Option<usize> {
    let db_path = data_dir.join("Cookies");
    if !db_path.exists() || !jar_path.exists() {
        return None;
    }
    let mut conn = rusqlite::Connection::open(&db_path).ok()?;
    let ver: String = conn
        .query_row("SELECT value FROM meta WHERE key = 'version'", [], |r| r.get(0))
        .ok()?;
    if ver != "24" {
        return None;
    }
    let raw = std::fs::read(jar_path).ok()?;
    let now_unix = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);
    const CHROME_EPOCH_OFFSET: i64 = 11_644_473_600;

    let tx = conn.transaction().ok()?;
    let mut inserted = 0usize;
    {
        let mut stmt = tx
            .prepare(
                "INSERT OR IGNORE INTO cookies (
                    creation_utc, host_key, top_frame_site_key, name, value, encrypted_value,
                    path, expires_utc, is_secure, is_httponly, last_access_utc, has_expires,
                    is_persistent, priority, samesite, source_scheme, source_port,
                    last_update_utc, source_type, has_cross_site_ancestor
                ) VALUES (?1, ?2, '', ?3, ?4, X'', ?5, ?6, ?7, ?8, ?1, ?9, ?10, 1, ?11, ?12, ?13, ?1, 2, 1)",
            )
            .ok()?;

        for (idx, line_raw) in raw.split(|&b| b == b'\n').enumerate() {
            let line = line_raw.strip_suffix(b"\r").unwrap_or(line_raw);
            if line.is_empty() {
                continue;
            }
            let (http_only, body) = if let Some(rest) = line.strip_prefix(b"#HttpOnly_") {
                (1i64, rest)
            } else if line.starts_with(b"#") {
                continue;
            } else {
                (0i64, line)
            };
            let cols: Vec<&[u8]> = body.split(|&b| b == b'\t').collect();
            if cols.len() < 7 {
                continue;
            }
            let domain_raw = String::from_utf8_lossy(cols[0]).trim().to_string();
            let include_subdomains = cols[1].eq_ignore_ascii_case(b"TRUE");
            let path_raw = String::from_utf8_lossy(cols[2]).trim().to_string();
            let path = if path_raw.is_empty() { "/".to_string() } else { path_raw };
            let secure = cols[3].eq_ignore_ascii_case(b"TRUE");
            let expires: i64 = String::from_utf8_lossy(cols[4]).trim().parse().unwrap_or(0);
            let name = String::from_utf8_lossy(cols[5]).to_string();
            let value = String::from_utf8_lossy(cols[6]).to_string();
            if domain_raw.is_empty() || name.is_empty() {
                continue;
            }
            if expires > 0 && expires <= now_unix {
                continue;
            }
            let samesite: i64 = if cols.len() >= 8 {
                let ss = cols[7].trim_ascii();
                if ss.eq_ignore_ascii_case(b"Strict") {
                    2
                } else if ss.eq_ignore_ascii_case(b"Lax") {
                    1
                } else if ss.eq_ignore_ascii_case(b"None") && secure {
                    0
                } else {
                    -1
                }
            } else {
                -1
            };
            let clean_host = domain_raw.trim_start_matches('.');
            if clean_host.is_empty() {
                continue;
            }
            let host_key = if include_subdomains {
                format!(".{clean_host}")
            } else {
                clean_host.to_string()
            };
            let creation_utc = (now_unix + CHROME_EPOCH_OFFSET) * 1_000_000 + (idx as i64);
            let has_expires = if expires > 0 { 1i64 } else { 0i64 };
            let expires_utc = if expires > 0 {
                (expires + CHROME_EPOCH_OFFSET) * 1_000_000
            } else {
                0
            };
            let is_secure = if secure { 1i64 } else { 0i64 };
            let source_scheme = if secure { 2i64 } else { 1i64 };
            let source_port = if secure { 443i64 } else { 80i64 };

            if let Ok(1) = stmt.execute(rusqlite::params![
                creation_utc,
                host_key,
                name,
                value,
                path,
                expires_utc,
                is_secure,
                http_only,
                has_expires,
                has_expires,
                samesite,
                source_scheme,
                source_port,
            ]) {
                inserted += 1;
            }
        }
    }
    tx.commit().ok()?;
    Some(inserted)
}

fn migrate_webkit_cookies_pre_open(cid: u64) -> Option<usize> {
    let data_dir = qt_profile_data_dir(cid);
    let marker = data_dir.join(".cookies-imported");
    if marker.exists() {
        return Some(0);
    }
    let _ = std::fs::create_dir_all(&data_dir);
    prepare_cookie_jar_for(cid);
    let jar = cookie_jar_file_for(cid);
    if !jar.exists() {
        let _ = std::fs::write(&marker, "imported=0\n");
        chmod600(&marker);
        return Some(0);
    }
    let n = import_netscape_cookies_into_chromium_db(&data_dir, &jar)?;
    let _ = std::fs::write(&marker, format!("imported={n}\n"));
    chmod600(&marker);
    Some(n)
}

fn migrate_webkit_cookies_post_open(profile: &HqProfile, cid: u64) {
    let data_dir = qt_profile_data_dir(cid);
    let marker = data_dir.join(".cookies-imported");
    if marker.exists() {
        return;
    }
    let _ = std::fs::create_dir_all(&data_dir);
    prepare_cookie_jar_for(cid);
    let jar = cookie_jar_file_for(cid);
    let n = if jar.exists() {
        profile.import_netscape_cookies(&jar)
    } else {
        0
    };
    let _ = std::fs::write(&marker, format!("imported={n}\n"));
    chmod600(&marker);
}
fn cookie_jar_file_for(cid: u64) -> PathBuf {
    if cid == 0 {
        cookie_runtime_dir().join("cookies.txt")
    } else {
        cookie_runtime_dir().join(format!("cookies-c{cid}.txt"))
    }
}
fn cookie_enc_file_for(cid: u64) -> PathBuf {
    if cid == 0 {
        home().join(".local/share/hermes-lite/webdata/cookies.enc")
    } else {
        container_data_dir(cid).join("cookies.enc")
    }
}
fn cookie_legacy_file_for(cid: u64) -> PathBuf {
    if cid == 0 {
        home().join(".local/share/hermes-lite/webdata/cookies")
    } else {
        container_data_dir(cid).join("cookies")
    }
}
fn cookie_jar_file() -> PathBuf { cookie_jar_file_for(0) }
fn cookie_enc_file() -> PathBuf { cookie_enc_file_for(0) }
fn cookie_legacy_file() -> PathBuf { cookie_legacy_file_for(0) }

fn chmod600(path: &Path) {
    use std::os::unix::fs::PermissionsExt;
    let _ = std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600));
}

/// Hex key in the OS secret service (org.freedesktop.secrets → KWallet/keyring), generated and
/// stored on first use; None when no secret service is reachable.
fn cookie_key() -> Option<String> {
    let helper = home().join(".cache/hermes-lite/cookie_key.py");
    if std::fs::read_to_string(&helper).ok().as_deref() != Some(COOKIE_KEY_PY) {
        std::fs::create_dir_all(helper.parent()?).ok()?;
        std::fs::write(&helper, COOKIE_KEY_PY).ok()?;
    }
    let get = || -> Option<String> {
        let out = Command::new("/usr/bin/python3").arg(&helper).arg("get").output().ok()?;
        let key = String::from_utf8_lossy(&out.stdout).trim().to_string();
        (key.len() == 64 && key.chars().all(|c| c.is_ascii_hexdigit())).then_some(key)
    };
    if let Some(key) = get() { return Some(key); }
    let mut raw = [0u8; 32];
    std::fs::File::open("/dev/urandom").ok()?.read_exact(&mut raw).ok()?;
    let key: String = raw.iter().map(|b| format!("{b:02x}")).collect();
    let mut child = Command::new("/usr/bin/python3").arg(&helper).arg("set")
        .stdin(Stdio::piped()).stdout(Stdio::null()).stderr(Stdio::null()).spawn().ok()?;
    child.stdin.take()?.write_all(key.as_bytes()).ok()?;
    if !child.wait().ok()?.success() { return None; }
    (get().as_deref() == Some(key.as_str())).then_some(key)
}

/// gpg symmetric round-trip, passphrase on stdin (never in argv).
fn gpg_cookie(input: &Path, output: &Path, key: &str, encrypt: bool) -> bool {
    let mut cmd = Command::new("gpg");
    cmd.args(["--batch", "--yes", "--quiet", "--pinentry-mode", "loopback", "--passphrase-fd", "0"]);
    if encrypt { cmd.args(["--symmetric", "--cipher-algo", "AES256", "--output"]); }
    else { cmd.arg("--decrypt").arg("--output"); }
    cmd.arg(output).arg(input).stdin(Stdio::piped()).stdout(Stdio::null()).stderr(Stdio::null());
    let Ok(mut child) = cmd.spawn() else { return false; };
    if child.stdin.take().map(|mut s| s.write_all(format!("{key}\n").as_bytes()).is_err()).unwrap_or(true) {
        let _ = child.wait();
        return false;
    }
    child.wait().map(|s| s.success()).unwrap_or(false)
}

/// Encrypt the live (RAM) cookie jar to `webdata/cookies.enc` (atomic, 0600). Without a key or
/// gpg it falls back to a 0600 plaintext copy so logins survive a restart instead of vanishing.
fn snapshot_cookie_jar() { snapshot_cookie_jar_for(0); }
fn snapshot_cookie_jar_for(cid: u64) {
    let src = cookie_jar_file_for(cid);
    if !src.exists() { return; }
    let enc = cookie_enc_file_for(cid);
    if let Some(parent) = enc.parent() { let _ = std::fs::create_dir_all(parent); }
    if let Some(key) = cookie_key() {
        let tmp = enc.with_extension("enc.tmp");
        if gpg_cookie(&src, &tmp, &key, true) {
            chmod600(&tmp);
            if std::fs::rename(&tmp, &enc).is_ok() { return; }
        }
        let _ = std::fs::remove_file(&tmp);
    }
    let legacy = cookie_legacy_file_for(cid);
    if std::fs::copy(&src, &legacy).is_ok() { chmod600(&legacy); }
}

/// Before any webview loads: decrypt `cookies.enc` (or migrate the old plaintext
/// `webdata/cookies`) into the RAM cookie jar and drop the plaintext from disk.
fn prepare_cookie_jar() { prepare_cookie_jar_for(0); }
fn prepare_cookie_jar_for(cid: u64) {
    use std::os::unix::fs::PermissionsExt;
    let dir = cookie_runtime_dir();
    let _ = std::fs::create_dir_all(&dir);
    let _ = std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o700));
    if cid != 0 {
        let cdir = container_data_dir(cid);
        let _ = std::fs::create_dir_all(&cdir);
        let _ = std::fs::set_permissions(&cdir, std::fs::Permissions::from_mode(0o700));
    }
    let jar = cookie_jar_file_for(cid);
    if jar.exists() { return; }
    let enc = cookie_enc_file_for(cid);
    if enc.exists() {
        if let Some(key) = cookie_key() {
            if gpg_cookie(&enc, &jar, &key, false) { chmod600(&jar); return; }
            let _ = std::fs::remove_file(&jar);
        }
    }
    let legacy = cookie_legacy_file_for(cid);
    if legacy.exists() && std::fs::copy(&legacy, &jar).is_ok() {
        chmod600(&jar);
        let _ = std::fs::remove_file(&legacy);
    }
}

/// Suggested filename for a download, reduced to a safe base name.
fn download_suggested_name(suggested: &str) -> String {
    let base = suggested.rsplit('/').next().unwrap_or("").trim().trim_start_matches('.');
    if base.is_empty() { "download".to_string() } else { base.to_string() }
}

fn downloads_default_dir() -> PathBuf {
    let dir = home().join("Downloads");
    let _ = std::fs::create_dir_all(&dir);
    dir
}

/// Desktop notification through notify-send (best effort, never blocks the UI).
fn notify(title: &str, body: &str) {
    let (t, b) = (title.to_string(), body.to_string());
    std::thread::spawn(move || {
        let _ = Command::new("notify-send").args(["-a", "Hermes Browser", "--", &t, &b]).status();
    });
}

/// Answer a page permission request: persistent decision from browser.db, else a modal
/// question (deny is the default).
fn ask_permission(parent: &HqWin, req: HqPermReq, kind_key: &str, host: &str) {
    let label = match kind_key {
        "media_av" => "میکروفون و دوربین",
        "camera" => "دوربین",
        "mic" => "میکروفون",
        "screen" => "اشتراک صفحه",
        "geolocation" => "موقعیت مکانی",
        "notifications" => "اعلان‌ها",
        "pointer_lock" => "قفل نشانگر ماوس",
        _ => {
            req.reply(false);
            return;
        }
    };
    if let Some(allow) = browser_db::perm_get(host, kind_key) {
        req.reply(allow);
        return;
    }
    let host_owned = host.to_string();
    let kind_owned = kind_key.to_string();
    qt_ffi::confirm_dialog(
        parent,
        "هرمس براوزر",
        &format!("سایت {host} اجازه‌ی دسترسی به {label} را می‌خواهد."),
        "اجازه",
        "رد کردن",
        move |allow| {
            browser_db::perm_set(&host_owned, &kind_owned, allow);
            req.reply(allow);
        },
    );
}

fn passwords_match_all(entries: &[Value], host: &str) -> Vec<Value> {
    entries.iter().filter(|e| e["host"].as_str() == Some(host)).cloned().collect()
}

fn passwords_upsert(entries: &mut Vec<Value>, host: &str, username: &str, password: &str) {
    entries.retain(|e| !(e["host"].as_str() == Some(host) && e["username"].as_str() == Some(username)));
    let ts = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs()).unwrap_or(0);
    entries.insert(0, json!({ "host": host, "username": username, "password": password, "ts": ts }));
}

fn passwords_remove(entries: &mut Vec<Value>, host: &str, username: &str) -> bool {
    let before = entries.len();
    entries.retain(|e| !(e["host"].as_str() == Some(host) && e["username"].as_str() == Some(username)));
    entries.len() != before
}

/// Credentials as the chat UI may see them: never the passwords themselves.
fn passwords_public(entries: &[Value]) -> Vec<Value> {
    let favs = favicons_load();
    entries.iter().map(|e| {
        let host = e["host"].as_str().unwrap_or("");
        json!({
            "host": e["host"], "username": e["username"],
            "favicon": favs.get(host).cloned().unwrap_or_default(),
        })
    }).collect()
}
/// Password for an exact host+username pair (only for the reveal/copy commands).
fn cred_password(host: &str, username: &str) -> Option<String> {
    passwords_load().into_iter()
        .find(|e| e["host"].as_str() == Some(host) && e["username"].as_str() == Some(username))
        .and_then(|e| e["password"].as_str().map(String::from))
}
/// Normalize a user-typed site for a new credential: strips scheme, path, port and www.
fn normalize_cred_host(input: &str) -> String {
    let t = input.trim();
    if t.is_empty() { return String::new(); }
    let s = if t.contains("://") { t.to_string() } else { format!("https://{}", t) };
    let h = url_host(&s);
    if h.is_empty() || h.chars().any(|c| c.is_whitespace()) { String::new() } else { h }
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

const FAVICON_MAX_PX: i32 = 32;

// ---------------------------------------------------------------------------
// Optional Secure Vault integration (browser password manager + notes).
// The token lives in memory only; every HTTP call runs on a worker thread.
// ---------------------------------------------------------------------------

const VAULT_PORT_FIRST: u16 = 8788;
const VAULT_PORT_LAST: u16 = 8798;
const VAULT_APP_BIN: &str = "/data/Codes/secure-vault/bin/secure-vault";

static VAULT_LAST_PORT: AtomicU16 = AtomicU16::new(0);
static VAULT_STATUS_BUSY: AtomicBool = AtomicBool::new(false);

#[derive(Clone, Debug)]
struct VaultClient {
    port: u16,
    token: Option<String>,
    unlocked: Option<bool>,
}

#[derive(Clone, Debug)]
struct VaultErr {
    code: String,
    status: u16,
    message: String,
}

impl VaultErr {
    fn new(code: &str, status: u16, message: &str) -> Self {
        Self { code: code.to_string(), status, message: message.to_string() }
    }
}

#[derive(Clone)]
struct VaultShared {
    client: Arc<Mutex<Option<VaultClient>>>,
    ignored: Arc<Mutex<HashSet<String>>>,
    notes_available: Arc<Mutex<Option<(u16, bool)>>>,
    pending_login: Arc<Mutex<PendingLogins>>,
}

const LOGIN_PENDING_TTL: Duration = Duration::from_secs(300);
const LOGIN_MAX_USERNAME: usize = 256;
const LOGIN_MAX_PASSWORD: usize = 512;
const LOGIN_MAX_TITLE: usize = 200;
const LOGIN_MAX_URL: usize = 2048;

fn login_clip(value: &str, max_chars: usize) -> String {
    value.chars().take(max_chars).collect()
}

#[derive(Clone)]
struct PendingLogin {
    host: String,
    username: String,
    password: String,
    title: String,
    url: String,
    path: String,
    at: Instant,
}

#[derive(Default)]
struct PendingLogins {
    entries: HashMap<u64, PendingLogin>,
    revisions: HashMap<u64, u64>,
    inflight: HashMap<u64, (Instant, u64)>,
}

impl PendingLogins {
    fn new() -> Self {
        Self::default()
    }
    fn purge(&mut self, now: Instant) {
        self.entries
            .retain(|_, entry| now.saturating_duration_since(entry.at) < LOGIN_PENDING_TTL);
    }
    fn bump(&mut self, tab: u64) -> u64 {
        let rev = self.revisions.entry(tab).or_insert(0);
        *rev = rev.wrapping_add(1);
        *rev
    }
    fn store(&mut self, tab: u64, mut entry: PendingLogin, now: Instant) {
        self.purge(now);
        entry.at = now;
        self.entries.insert(tab, entry);
        self.bump(tab);
        self.inflight.remove(&tab);
    }
    fn get(&mut self, tab: u64, now: Instant) -> Option<PendingLogin> {
        self.purge(now);
        self.entries.get(&tab).cloned()
    }
    fn take(&mut self, tab: u64, now: Instant) -> Option<PendingLogin> {
        self.purge(now);
        let entry = self.entries.remove(&tab)?;
        let rev = self.bump(tab);
        self.inflight.insert(tab, (entry.at, rev));
        Some(entry)
    }
    fn take_for_host(&mut self, tab: u64, host: &str, now: Instant) -> Option<PendingLogin> {
        self.purge(now);
        let mismatched = self.entries.get(&tab).map(|e| e.host != host).unwrap_or(false);
        if mismatched {
            self.clear(tab);
            return None;
        }
        self.take(tab, now)
    }
    fn clear(&mut self, tab: u64) {
        self.entries.remove(&tab);
        self.bump(tab);
        self.inflight.remove(&tab);
    }
    /// Put a pending entry back after a failed save only if nothing else touched its tab
    /// while the request was in flight. The original `at` is kept so restore does not
    /// extend the pending TTL.
    fn restore(&mut self, tab: u64, entry: PendingLogin, now: Instant) {
        self.purge(now);
        // A newer login_attempt already occupies the tab; never replace it with the old one.
        if self.entries.contains_key(&tab) {
            return;
        }
        let Some(&(at, rev)) = self.inflight.get(&tab) else { return; };
        // Another save (or a dismiss/new attempt) took over while this one was in flight.
        if at != entry.at || self.revisions.get(&tab).copied().unwrap_or(0) != rev {
            return;
        }
        if now.saturating_duration_since(entry.at) < LOGIN_PENDING_TTL {
            self.entries.insert(tab, entry);
        }
        self.inflight.remove(&tab);
    }
    fn set_path(&mut self, tab: u64, path: String, now: Instant) {
        self.purge(now);
        if let Some(entry) = self.entries.get_mut(&tab) {
            entry.path = path;
        }
    }
}

impl VaultShared {
    fn new() -> Self {
        Self {
            client: Arc::new(Mutex::new(None)),
            ignored: Arc::new(Mutex::new(HashSet::new())),
            notes_available: Arc::new(Mutex::new(None)),
            pending_login: Arc::new(Mutex::new(PendingLogins::new())),
        }
    }
    fn port(&self) -> Option<u16> {
        self.client.lock().unwrap_or_else(|e| e.into_inner()).as_ref().map(|c| c.port)
    }
    fn set_client(&self, client: VaultClient) {
        *self.client.lock().unwrap_or_else(|e| e.into_inner()) = Some(client);
    }
    fn set_token(&self, port: u16, token: Option<String>) {
        let mut guard = self.client.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(c) = guard.as_mut() {
            if c.port == port {
                c.token = token;
                return;
            }
        }
        *guard = Some(VaultClient { port, token, unlocked: None });
    }
    fn set_unlocked(&self, port: u16, value: Option<bool>) {
        let mut guard = self.client.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(c) = guard.as_mut() {
            if c.port == port {
                c.unlocked = value;
            }
        }
    }
    fn login_store(&self, tab: u64, entry: PendingLogin) {
        let now = Instant::now();
        self.pending_login.lock().unwrap_or_else(|e| e.into_inner()).store(tab, entry, now);
    }
    fn login_get(&self, tab: u64) -> Option<PendingLogin> {
        let now = Instant::now();
        self.pending_login.lock().unwrap_or_else(|e| e.into_inner()).get(tab, now)
    }
    fn login_take_for_host(&self, tab: u64, host: &str) -> Option<PendingLogin> {
        let now = Instant::now();
        self.pending_login.lock().unwrap_or_else(|e| e.into_inner()).take_for_host(tab, host, now)
    }
    fn login_restore(&self, tab: u64, entry: PendingLogin) {
        let now = Instant::now();
        self.pending_login.lock().unwrap_or_else(|e| e.into_inner()).restore(tab, entry, now);
    }
    fn login_clear(&self, tab: u64) {
        self.pending_login.lock().unwrap_or_else(|e| e.into_inner()).clear(tab);
    }
    fn login_set_path(&self, tab: u64, path: String) {
        let now = Instant::now();
        self.pending_login.lock().unwrap_or_else(|e| e.into_inner()).set_path(tab, path, now);
    }
    fn clear_client(&self) {
        *self.client.lock().unwrap_or_else(|e| e.into_inner()) = None;
        *self.notes_available.lock().unwrap_or_else(|e| e.into_inner()) = None;
    }
    fn is_ignored(&self, host: &str) -> bool {
        self.ignored.lock().unwrap_or_else(|e| e.into_inner()).contains(host)
    }
    fn ignore_host(&self, host: &str) {
        if !host.is_empty() {
            self.ignored.lock().unwrap_or_else(|e| e.into_inner()).insert(host.to_string());
        }
    }
    fn notes_available_for(&self, port: u16) -> Option<bool> {
        self.notes_available.lock().unwrap_or_else(|e| e.into_inner())
            .and_then(|(p, v)| if p == port { Some(v) } else { None })
    }
    fn set_notes_available(&self, port: u16, value: bool) {
        *self.notes_available.lock().unwrap_or_else(|e| e.into_inner()) = Some((port, value));
    }
}

fn vault_agent(timeout: Duration) -> ureq::Agent {
    ureq::Agent::config_builder()
        .timeout_global(Some(timeout))
        .http_status_as_error(false)
        .proxy(None)
        .build()
        .new_agent()
}

fn vault_i18n_ok(data: &Value) -> bool {
    data.get("_languages").map(|v| v.is_array()).unwrap_or(false)
        && data.get("app.title").and_then(|v| v.as_str()).is_some()
}

fn vault_probe_port(port: u16) -> bool {
    let agent = vault_agent(Duration::from_millis(800));
    let url = format!("http://127.0.0.1:{port}/api/i18n?lang=fa");
    let Ok(mut resp) = agent.get(&url).call() else { return false; };
    if resp.status().as_u16() != 200 { return false; }
    let Ok(text) = resp.body_mut().read_to_string() else { return false; };
    let Ok(data) = serde_json::from_str::<Value>(&text) else { return false; };
    vault_i18n_ok(&data)
}

/// Find a Secure Vault listener: the remembered port first, then 8788..=8798.
fn vault_probe() -> Option<u16> {
    let previous = VAULT_LAST_PORT.load(Ordering::Relaxed);
    if previous != 0 && vault_probe_port(previous) {
        return Some(previous);
    }
    for port in VAULT_PORT_FIRST..=VAULT_PORT_LAST {
        if port == previous { continue; }
        if vault_probe_port(port) {
            VAULT_LAST_PORT.store(port, Ordering::Relaxed);
            return Some(port);
        }
    }
    None
}

fn vault_claim_from_response(status: u16, data: &Value) -> Result<(String, Option<bool>), VaultErr> {
    if status == 401 || status == 403 {
        return Err(VaultErr::new("CLAIM_DENIED", status, "claim_denied"));
    }
    if status == 404 || status == 503 {
        return Err(VaultErr::new("BRIDGE_MISSING", status, "bridge_missing"));
    }
    if data.get("ok").and_then(|v| v.as_bool()) != Some(true) {
        let info = data.get("error").cloned().unwrap_or(Value::Null);
        let code = info.get("code").and_then(|v| v.as_str()).unwrap_or("");
        let msg = info.get("message").and_then(|v| v.as_str()).unwrap_or("");
        if code == "PROVIDER_UNAVAILABLE" || msg == "browser_bridge_unavailable" {
            return Err(VaultErr::new("BRIDGE_MISSING", status, msg));
        }
        return Err(VaultErr::new("CLAIM_DENIED", status, msg));
    }
    // A vault built before the browser scope existed answers with the *web* token; never use it.
    if data.get("scope").and_then(|v| v.as_str()) != Some("browser") {
        return Err(VaultErr::new("BRIDGE_MISSING", status, "wrong_scope"));
    }
    let token = data.get("token").and_then(|v| v.as_str()).unwrap_or("");
    if token.is_empty() {
        return Err(VaultErr::new("BRIDGE_MISSING", status, "missing_token"));
    }
    Ok((token.to_string(), data.get("unlocked").and_then(|v| v.as_bool())))
}

fn vault_claim_info(port: u16) -> Result<(String, Option<bool>), VaultErr> {
    let agent = vault_agent(Duration::from_secs(5));
    let url = format!("http://127.0.0.1:{port}/api/session/claim");
    let body = serde_json::json!({ "scope": "browser" }).to_string();
    let resp = agent
        .post(&url)
        .header("Content-Type", "application/json")
        .header("X-Vault-Claim", "1")
        .send(body.as_str());
    let Ok(mut response) = resp else {
        return Err(VaultErr::new("VAULT_NOT_RUNNING", 0, "vault_not_running"));
    };
    let status = response.status().as_u16();
    let text = response.body_mut().read_to_string().unwrap_or_default();
    let data = serde_json::from_str::<Value>(&text).unwrap_or(Value::Null);
    vault_claim_from_response(status, &data)
}

#[allow(dead_code)]
fn vault_claim(port: u16) -> Result<String, String> {
    vault_claim_info(port).map(|(token, _)| token).map_err(|e| e.code)
}

fn vault_request(
    port: u16,
    method: &str,
    path: &str,
    token: Option<&str>,
    body: Option<&Value>,
) -> Result<Value, VaultErr> {
    vault_request_timeout(port, method, path, token, body, 5)
}

fn vault_request_timeout(
    port: u16,
    method: &str,
    path: &str,
    token: Option<&str>,
    body: Option<&Value>,
    secs: u64,
) -> Result<Value, VaultErr> {
    let agent = vault_agent(Duration::from_secs(secs.max(1)));
    let url = format!("http://127.0.0.1:{port}{path}");
    let resp = if method.eq_ignore_ascii_case("POST") {
        let mut req = agent.post(&url);
        if let Some(tok) = token { req = req.header("X-Vault-Token", tok); }
        if let Some(b) = body {
            req = req.header("Content-Type", "application/json");
            let text = b.to_string();
            req.send(text.as_str())
        } else {
            req.send("{}")
        }
    } else {
        let mut req = agent.get(&url);
        if let Some(tok) = token { req = req.header("X-Vault-Token", tok); }
        req.call()
    };
    let Ok(mut response) = resp else {
        return Err(VaultErr::new("VAULT_NOT_RUNNING", 0, "vault_not_running"));
    };
    let status = response.status().as_u16();
    let text = response.body_mut().read_to_string().unwrap_or_default();
    let data = serde_json::from_str::<Value>(&text).unwrap_or(Value::Null);
    if status == 401 {
        return Err(VaultErr::new("UNAUTHORIZED", status, "unauthorized"));
    }
    if status == 429 {
        return Err(VaultErr::new("RATE_LIMITED", status, "rate_limited"));
    }
    if status == 404 {
        if path.starts_with("/api/notes/") {
            return Err(VaultErr::new("NOTE_UNAVAILABLE", status, "note_unavailable"));
        }
        if path.starts_with("/api/autofill/") {
            return Err(VaultErr::new("BRIDGE_MISSING", status, "bridge_missing"));
        }
        if path.starts_with("/api/sync/") {
            return Err(VaultErr::new("BRIDGE_MISSING", status, "bridge_missing"));
        }
    }
    if data.is_null() {
        return Err(VaultErr::new("INVALID_RESPONSE", status, "invalid_response"));
    }
    if data.get("ok").and_then(|v| v.as_bool()) != Some(true) {
        let info = data.get("error").cloned().unwrap_or(Value::Null);
        let raw_code = info.get("code").and_then(|v| v.as_str()).unwrap_or("");
        let msg = info.get("message").and_then(|v| v.as_str()).unwrap_or("");
        let code = if status == 423 || raw_code == "VAULT_LOCKED" {
            "VAULT_LOCKED"
        } else if raw_code == "PERMISSION_DENIED" && msg.starts_with("too_many_") {
            "RATE_LIMITED"
        } else if raw_code == "UNAUTHORIZED" {
            "UNAUTHORIZED"
        } else if raw_code.is_empty() {
            "ERROR"
        } else {
            raw_code
        };
        return Err(VaultErr::new(code, status, msg));
    }
    Ok(data.get("result").cloned().unwrap_or(Value::Null))
}

impl VaultShared {
    fn ensure_client(&self) -> Result<VaultClient, VaultErr> {
        let existing = self.client.lock().unwrap_or_else(|e| e.into_inner()).clone();
        if let Some(client) = existing {
            if client.token.is_some() {
                return Ok(client);
            }
            match vault_claim_info(client.port) {
                Ok((token, unlocked)) => {
                    let c = VaultClient {
                        port: client.port,
                        token: Some(token),
                        unlocked,
                    };
                    self.set_client(c.clone());
                    return Ok(c);
                }
                Err(e) if e.code == "VAULT_NOT_RUNNING" => {
                    self.clear_client();
                }
                Err(e) => return Err(e),
            }
        }
        let port = vault_probe().ok_or_else(|| VaultErr::new("VAULT_NOT_RUNNING", 0, "vault_not_running"))?;
        let (token, unlocked) = vault_claim_info(port).map_err(|e| {
            if e.code == "VAULT_NOT_RUNNING" { self.clear_client(); }
            e
        })?;
        let client = VaultClient { port, token: Some(token), unlocked };
        self.set_client(client.clone());
        Ok(client)
    }

    /// One authenticated bridge call; on 401 the token is dropped and claimed once more.
    fn vault_call(&self, method: &str, path: &str, body: Option<&Value>) -> Result<Value, VaultErr> {
        self.vault_call_timeout(method, path, body, 5)
    }

    /// Same as `vault_call`, with an explicit request timeout (history/chats can be large).
    fn vault_call_timeout(
        &self,
        method: &str,
        path: &str,
        body: Option<&Value>,
        secs: u64,
    ) -> Result<Value, VaultErr> {
        let mut retried = false;
        loop {
            let client = self.ensure_client()?;
            let token = client.token.clone().unwrap_or_default();
            match vault_request_timeout(client.port, method, path, Some(&token), body, secs) {
                Ok(value) => return Ok(value),
                Err(e) if e.code == "UNAUTHORIZED" && !retried => {
                    retried = true;
                    self.set_token(client.port, None);
                }
                Err(e) => {
                    if e.code == "VAULT_NOT_RUNNING" {
                        self.clear_client();
                    }
                    return Err(e);
                }
            }
        }
    }

    fn notes_available(&self, port: u16, query: bool) -> bool {
        if let Some(v) = self.notes_available_for(port) {
            return v;
        }
        if !query {
            return false;
        }
        match self.vault_call("GET", "/api/notes/folders", None) {
            Ok(_) => {
                self.set_notes_available(port, true);
                true
            }
            Err(e) if e.code == "NOTE_UNAVAILABLE" => {
                self.set_notes_available(port, false);
                false
            }
            Err(e) if e.code == "VAULT_LOCKED" => true,
            Err(_) => false,
        }
    }
}

fn vault_error_text(code: &str, message: &str) -> String {
    match code {
        "VAULT_NOT_RUNNING" => "گاوصندوق در حال اجرا نیست.".into(),
        "CLAIM_DENIED" => "دسترسی گاوصندوق رد شد.".into(),
        "BRIDGE_MISSING" => "این نسخهٔ گاوصندوق پل مرورگر را ندارد؛ برنامه را به‌روز کن.".into(),
        "VAULT_LOCKED" => "گاوصندوق قفل است؛ در برنامه بازش کن.".into(),
        "RATE_LIMITED" => "تعداد درخواست‌ها زیاد شد؛ کمی بعد دوباره امتحان کن.".into(),
        "NOTE_UNAVAILABLE" => "این نسخهٔ گاوصندوق این قابلیت را ندارد.".into(),
        "NO_PENDING" => "اطلاعات ورود در حافظه نیست؛ دوباره وارد شو.".into(),
        "DISABLED" => "این قابلیت گاوصندوق خاموش است.".into(),
        "UNKNOWN_METHOD" => "خطای نامشخص".into(),
        "NOT_FOUND" => "ورودی پیدا نشد.".into(),
        "PERMISSION_DENIED" => match message {
            "too_many_reveals" | "too_many_checks" | "too_many_saves" | "too_many_notes" =>
                "تعداد درخواست‌ها زیاد شد؛ کمی بعد دوباره امتحان کن.".into(),
            "browser_autofill_disabled" => "مدیر رمز گاوصندوق خاموش است.".into(),
            "browser_save_disabled" => "ذخیره از مرورگر در گاوصندوق خاموش است.".into(),
            "host_mismatch" | "path_not_for_host" => "این ورودی به این سایت تعلق ندارد.".into(),
            "note_in_credential_tree" => "ذخیرهٔ یادداشت در پوشهٔ رمزها مجاز نیست.".into(),
            _ => {
                if message.is_empty() { "دسترسی گاوصندوق رد شد.".into() }
                else { format!("خطای گاوصندوق: {message}") }
            }
        },
        "BAD_REQUEST" => match message {
            "folder_not_found" => "پوشهٔ انتخاب‌شده پیدا نشد.".into(),
            "note_title_invalid" => "عنوان یادداشت نامعتبر است.".into(),
            "note_empty" => "متن یادداشت خالی است.".into(),
            "note_too_long" => "متن یادداشت بیش از حد طولانی است.".into(),
            "missing_host" => "نشانی سایت مشخص نیست.".into(),
            "missing_password" => "گذرواژه خالی است.".into(),
            "not_a_card" => "این ورودی کارت بانکی نیست.".into(),
            "missing_token" => "نشانی سایت مشخص نیست.".into(),
            _ => {
                if message.is_empty() { "درخواست نامعتبر است.".into() }
                else { format!("خطای گاوصندوق: {message}") }
            }
        },
        "UNAUTHORIZED" => "دسترسی گاوصندوق رد شد.".into(),
        _ => {
            if message.is_empty() { "خطای نامشخص".into() }
            else { format!("خطای گاوصندوق: {message}") }
        }
    }
}

fn vault_error_json(err: &VaultErr) -> Value {
    json!({
        "code": err.code,
        "text": vault_error_text(&err.code, &err.message),
    })
}

fn vault_err_response(err: &VaultErr) -> Value {
    json!({ "ok": false, "error": vault_error_json(err) })
}

fn vault_state_for_error(err: &VaultErr) -> &'static str {
    match err.code.as_str() {
        "VAULT_LOCKED" => "locked",
        "BRIDGE_MISSING" | "CLAIM_DENIED" => "bridge_missing",
        _ => "down",
    }
}

fn vault_parse_note_folders(result: &Value) -> Vec<Value> {
    result
        .get("folders")
        .and_then(|v| v.as_array())
        .map(|items| {
            items
                .iter()
                .filter_map(|f| {
                    let path = f.get("path").and_then(|v| v.as_str()).map(str::trim).unwrap_or("");
                    if path.is_empty() { return None; }
                    let name = f
                        .get("name")
                        .and_then(|v| v.as_str())
                        .filter(|s| !s.is_empty())
                        .unwrap_or_else(|| path.rsplit('/').next().unwrap_or(path));
                    Some(json!({ "path": path, "name": name }))
                })
                .collect()
        })
        .unwrap_or_default()
}

fn vault_status_payload(shared: &VaultShared, cfg: &Value) -> Value {
    let enabled = cfg["vaultEnabled"].as_bool().unwrap_or(false);
    let notes = cfg["vaultNotes"].as_bool().unwrap_or(false);
    if !enabled && !notes {
        return json!({ "state": "off", "port": null, "notesAvailable": false });
    }
    if enabled {
        match shared.vault_call("GET", "/api/autofill/status", None) {
            Ok(result) => {
                let locked = result["locked"].as_bool().unwrap_or(false);
                let port = shared.port();
                let available = if notes && !locked {
                    port.map(|p| shared.notes_available(p, true)).unwrap_or(false)
                } else {
                    false
                };
                json!({
                    "state": if locked { "locked" } else { "ok" },
                    "port": port,
                    "notesAvailable": available,
                })
            }
            Err(e) => json!({
                "state": vault_state_for_error(&e),
                "port": shared.port(),
                "notesAvailable": false,
            }),
        }
    } else {
        // Only the notes feature is on: never touch /api/autofill/*; the claim answer tells us
        // whether the vault is unlocked. Reuse the token so the 5-second poll does not claim
        // again; only probe /api/notes/folders while locked to notice an unlock.
        match shared.ensure_client() {
            Ok(client) => {
                let mut locked = client.unlocked == Some(false);
                if locked {
                    match shared.vault_call("GET", "/api/notes/folders", None) {
                        Ok(_) => {
                            locked = false;
                            shared.set_unlocked(client.port, Some(true));
                            shared.set_notes_available(client.port, true);
                        }
                        Err(e) if e.code == "NOTE_UNAVAILABLE" => {
                            locked = false;
                            shared.set_unlocked(client.port, Some(true));
                            shared.set_notes_available(client.port, false);
                        }
                        Err(e) if e.code == "VAULT_LOCKED" => {}
                        Err(_) => {}
                    }
                }
                let available = if !locked { shared.notes_available(client.port, true) } else { false };
                json!({
                    "state": if locked { "locked" } else { "ok" },
                    "port": client.port,
                    "notesAvailable": available,
                })
            }
            Err(e) => json!({
                "state": vault_state_for_error(&e),
                "port": shared.port(),
                "notesAvailable": false,
            }),
        }
    }
}

fn vault_spawn_status(tx: mpsc::Sender<String>, shared: VaultShared, cfg: Value) {
    if VAULT_STATUS_BUSY.swap(true, Ordering::Relaxed) {
        return;
    }
    std::thread::spawn(move || {
        let payload = vault_status_payload(&shared, &cfg);
        let _ = tx.send(format!("window.__vaultStatus && window.__vaultStatus({payload})"));
        VAULT_STATUS_BUSY.store(false, Ordering::Relaxed);
    });
}

fn vault_spawn_folders(
    tx: mpsc::Sender<String>,
    shared: VaultShared,
    cfg: Value,
    req_id: Option<u64>,
) {
    if !cfg["vaultNotes"].as_bool().unwrap_or(false) {
        let _ = tx.send(format!(
            "window.__vaultFolders && window.__vaultFolders({})",
            json!({
                "id": req_id,
                "ok": false,
                "folders": [],
                "error": { "code": "NOTE_UNAVAILABLE", "text": "این نسخهٔ گاوصندوق این قابلیت را ندارد." }
            })
        ));
        return;
    }
    std::thread::spawn(move || {
        let payload = match shared.vault_call("GET", "/api/notes/folders", None) {
            Ok(result) => {
                if let Some(port) = shared.port() {
                    shared.set_notes_available(port, true);
                }
                json!({ "id": req_id, "ok": true, "folders": vault_parse_note_folders(&result), "error": null })
            }
            Err(e) => {
                if e.code == "NOTE_UNAVAILABLE" {
                    if let Some(port) = shared.port() {
                        shared.set_notes_available(port, false);
                    }
                }
                json!({ "id": req_id, "ok": false, "folders": [], "error": vault_error_json(&e) })
            }
        };
        let _ = tx.send(format!("window.__vaultFolders && window.__vaultFolders({payload})"));
    });
}

fn vault_spawn_note_save(tx: mpsc::Sender<String>, shared: VaultShared, cfg: Value, msg: Value) {
    let req_id = msg["id"].as_u64();
    if !cfg["vaultNotes"].as_bool().unwrap_or(false) {
        let _ = tx.send(format!(
            "window.__vaultNoteSaved && window.__vaultNoteSaved({})",
            json!({
                "id": req_id,
                "ok": false,
                "path": "",
                "learning": false,
                "error": { "code": "NOTE_UNAVAILABLE", "text": "این نسخهٔ گاوصندوق این قابلیت را ندارد." }
            })
        ));
        return;
    }
    let folder = msg["folder"].as_str().unwrap_or("").to_string();
    let title = msg["title"].as_str().unwrap_or("").to_string();
    let content = msg["content"].as_str().unwrap_or("").to_string();
    let learning = msg["learning"].as_bool().unwrap_or(false);
    std::thread::spawn(move || {
        let body = json!({ "folder": folder, "title": title, "content": content, "learning": learning });
        let payload = match shared.vault_call("POST", "/api/notes/save", Some(&body)) {
            Ok(result) => json!({
                "id": req_id,
                "ok": true,
                "path": result["path"].as_str().unwrap_or(""),
                "learning": result["learning"].as_bool().unwrap_or(false),
                "error": null,
            }),
            Err(e) => {
                if e.code == "NOTE_UNAVAILABLE" {
                    if let Some(port) = shared.port() {
                        shared.set_notes_available(port, false);
                    }
                }
                json!({
                    "id": req_id,
                    "ok": false,
                    "path": "",
                    "learning": false,
                    "error": vault_error_json(&e),
                })
            }
        };
        let _ = tx.send(format!("window.__vaultNoteSaved && window.__vaultNoteSaved({payload})"));
    });
}

fn vault_launch_app() -> bool {
    let path = Path::new(VAULT_APP_BIN);
    let Ok(meta) = std::fs::metadata(path) else { return false; };
    if !meta.is_file() || (meta.permissions().mode() & 0o111) == 0 {
        return false;
    }
    Command::new(path)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .is_ok()
}

fn vault_note_open_payload(args: &Value) -> Value {
    json!({
        "kind": "page",
        "text": args["text"].as_str().unwrap_or(""),
        "sourceTitle": args["title"].as_str().unwrap_or(""),
        "url": args["url"].as_str().unwrap_or(""),
    })
}

fn vault_page_call(
    shared: &VaultShared,
    tab_id: u64,
    method: &str,
    args: &Value,
    host: &str,
    now_secs: u64,
) -> Value {
    let replies = |value: Value| value;
    match method {
        "match" => {
            let body = json!({ "host": host });
            match shared.vault_call("POST", "/api/autofill/match", Some(&body)) {
                Ok(result) => {
                    let candidates: Vec<Value> = result["candidates"]
                        .as_array()
                        .map(|items| {
                            items.iter().map(|c| json!({
                                "path": c["path"], "title": c["title"], "site": c["site"],
                                "url": c["url"], "username": c["username"],
                                "has_password": c["has_password"], "has_otp": c["has_otp"],
                                "score": c["score"],
                            })).collect()
                        })
                        .unwrap_or_default();
                    replies(json!({
                        "ok": true,
                        "host": result["host"].as_str().unwrap_or(host),
                        "candidates": candidates,
                    }))
                }
                Err(e) => vault_err_response(&e),
            }
        }
        "reveal" => {
            let path = args["path"].as_str().unwrap_or("");
            if path.is_empty() {
                return vault_err_response(&VaultErr::new("BAD_REQUEST", 0, "missing_path"));
            }
            let body = json!({ "path": path, "host": host });
            match shared.vault_call("POST", "/api/autofill/reveal", Some(&body)) {
                Ok(result) => {
                    let otp = result["otp"].as_str().unwrap_or("");
                    let totp = crate::totp_now(otp, now_secs)
                        .map(|c| json!({ "code": c.code, "display": c.display, "remaining": c.remaining }))
                        .unwrap_or(Value::Null);
                    replies(json!({
                        "ok": true,
                        "fields": {
                            "username": result["username"].as_str().unwrap_or(""),
                            "password": result["password"].as_str().unwrap_or(""),
                        },
                        "totp": totp,
                    }))
                }
                Err(e) => vault_err_response(&e),
            }
        }
        "cards" => match shared.vault_call("POST", "/api/autofill/cards", Some(&json!({}))) {
            Ok(result) => {
                let cards: Vec<Value> = result["cards"]
                    .as_array()
                    .map(|items| {
                        items.iter().map(|c| json!({
                            "path": c["path"], "title": c["title"], "bank": c["bank"],
                            "last4": c["last4"], "holder": c["holder"],
                            "has_cvv2": c["has_cvv2"],
                        })).collect()
                    })
                    .unwrap_or_default();
                replies(json!({ "ok": true, "cards": cards }))
            }
            Err(e) => vault_err_response(&e),
        },
        "reveal_card" => {
            let path = args["path"].as_str().unwrap_or("");
            if path.is_empty() {
                return vault_err_response(&VaultErr::new("BAD_REQUEST", 0, "missing_path"));
            }
            let body = json!({ "path": path });
            match shared.vault_call("POST", "/api/autofill/reveal-card", Some(&body)) {
                Ok(result) => replies(json!({
                    "ok": true,
                    "fields": {
                        "number": result["number"].as_str().unwrap_or(""),
                        "expiry": result["expiry"].as_str().unwrap_or(""),
                        "cvv2": result["cvv2"].as_str().unwrap_or(""),
                        "pin2": result["pin2"].as_str().unwrap_or(""),
                        "holder": result["holder"].as_str().unwrap_or(""),
                    },
                })),
                Err(e) => vault_err_response(&e),
            }
        }
        "save_check" | "save" => {
            let username = args["username"].as_str().unwrap_or("");
            let password = args["password"].as_str().unwrap_or("");
            let url = args["url"].as_str().unwrap_or("");
            let title = args["title"].as_str().unwrap_or("");
            let (path, body) = if method == "save_check" {
                (
                    "/api/autofill/save-check",
                    json!({
                        "host": host, "username": username, "password": password,
                        "url": url, "title": title,
                    }),
                )
            } else {
                let mut body = json!({
                    "host": host, "username": username, "password": password,
                    "url": url, "title": title,
                });
                if let Some(p) = args["path"].as_str().filter(|p| !p.is_empty()) {
                    body["path"] = json!(p);
                }
                ("/api/autofill/save", body)
            };
            match shared.vault_call("POST", path, Some(&body)) {
                Ok(result) => {
                    if method == "save_check" {
                        replies(json!({
                            "ok": true,
                            "state": result["state"].as_str().unwrap_or(""),
                            "path": result["path"].as_str().unwrap_or(""),
                        }))
                    } else {
                        replies(json!({
                            "ok": true,
                            "state": result["state"].as_str().unwrap_or(""),
                            "saved": result["saved"].as_bool().unwrap_or(false),
                        }))
                    }
                }
                Err(e) => vault_err_response(&e),
            }
        }
        "login_attempt" => {
            let username = args["username"].as_str().unwrap_or("");
            let password = args["password"].as_str().unwrap_or("");
            if password.is_empty() {
                return vault_err_response(&VaultErr::new("BAD_REQUEST", 0, "missing_password"));
            }
            if host.is_empty() {
                return vault_err_response(&VaultErr::new("BAD_REQUEST", 0, "missing_host"));
            }
            shared.login_store(
                tab_id,
                PendingLogin {
                    host: host.to_string(),
                    username: login_clip(username, LOGIN_MAX_USERNAME),
                    password: login_clip(password, LOGIN_MAX_PASSWORD),
                    title: login_clip(args["title"].as_str().unwrap_or(""), LOGIN_MAX_TITLE),
                    url: login_clip(args["url"].as_str().unwrap_or(""), LOGIN_MAX_URL),
                    path: String::new(),
                    at: Instant::now(),
                },
            );
            replies(json!({ "ok": true }))
        }
        "login_outcome" => {
            let Some(pending) = shared.login_get(tab_id) else {
                return replies(json!({ "ok": true, "prompt": null }));
            };
            if pending.host != host {
                shared.login_clear(tab_id);
                return replies(json!({ "ok": true, "prompt": null }));
            }
            if shared.is_ignored(host) {
                shared.login_clear(tab_id);
                return replies(json!({ "ok": true, "prompt": null }));
            }
            let body = json!({
                "host": host,
                "username": pending.username.as_str(),
                "password": pending.password.as_str(),
                "url": pending.url.as_str(),
                "title": pending.title.as_str(),
            });
            match shared.vault_call("POST", "/api/autofill/save-check", Some(&body)) {
                Ok(result) => {
                    let state = result["state"].as_str().unwrap_or("fresh");
                    if state == "same" {
                        shared.login_clear(tab_id);
                        return replies(json!({ "ok": true, "prompt": null }));
                    }
                    let kind = if state == "changed" { "changed" } else { "fresh" };
                    let path = if state == "changed" {
                        result["path"].as_str().unwrap_or("").to_string()
                    } else {
                        String::new()
                    };
                    shared.login_set_path(tab_id, path.clone());
                    replies(json!({
                        "ok": true,
                        "prompt": {
                            "kind": kind,
                            "host": host,
                            "username": pending.username.as_str(),
                            "title": pending.title.as_str(),
                            "path": path,
                        }
                    }))
                }
                Err(e) if e.code == "VAULT_LOCKED" => replies(json!({
                    "ok": true,
                    "prompt": {
                        "kind": "locked",
                        "host": host,
                        "username": pending.username.as_str(),
                        "title": pending.title.as_str(),
                        "text": vault_error_text(&e.code, &e.message),
                    }
                })),
                Err(e) => vault_err_response(&e),
            }
        }
        "login_save" => {
            let Some(pending) = shared.login_take_for_host(tab_id, host) else {
                return vault_err_response(&VaultErr::new("NO_PENDING", 0, "no_pending"));
            };
            let mut body = json!({
                "host": host,
                "username": pending.username.as_str(),
                "password": pending.password.as_str(),
                "url": pending.url.as_str(),
                "title": pending.title.as_str(),
            });
            if !pending.path.is_empty() {
                body["path"] = json!(pending.path.as_str());
            }
            match shared.vault_call("POST", "/api/autofill/save", Some(&body)) {
                Ok(result) => replies(json!({
                    "ok": true,
                    "state": result["state"].as_str().unwrap_or(""),
                    "saved": result["saved"].as_bool().unwrap_or(false),
                })),
                Err(e) => {
                    shared.login_restore(tab_id, pending);
                    vault_err_response(&e)
                }
            }
        }
        "login_dismiss" => {
            shared.login_clear(tab_id);
            if args["mode"].as_str() == Some("never") {
                shared.ignore_host(host);
            }
            replies(json!({ "ok": true }))
        }
        "note_folders" => match shared.vault_call("GET", "/api/notes/folders", None) {
            Ok(result) => {
                if let Some(port) = shared.port() {
                    shared.set_notes_available(port, true);
                }
                replies(json!({ "ok": true, "folders": vault_parse_note_folders(&result) }))
            }
            Err(e) => {
                if e.code == "NOTE_UNAVAILABLE" {
                    if let Some(port) = shared.port() {
                        shared.set_notes_available(port, false);
                    }
                }
                vault_err_response(&e)
            }
        },
        "note_status" => match shared.ensure_client() {
            Ok(client) => match shared.vault_call("GET", "/api/notes/folders", None) {
                Ok(_) => replies(json!({ "ok": true, "available": true })),
                Err(e) if e.code == "NOTE_UNAVAILABLE" => replies(json!({ "ok": true, "available": false })),
                Err(e) if e.code == "VAULT_LOCKED" => replies(json!({ "ok": true, "available": true })),
                Err(e) => {
                    let _ = client;
                    vault_err_response(&e)
                }
            },
            Err(e) => vault_err_response(&e),
        },
        _ => vault_err_response(&VaultErr::new("UNKNOWN_METHOD", 0, "unknown_method")),
    }
}

// ---------------------------------------------------------------------------
// TOTP (pure Rust SHA-1 + HMAC-SHA1 + Base32), no extra crates.
// ---------------------------------------------------------------------------

#[derive(Clone, Debug, PartialEq)]
struct TotpDescriptor {
    secret: String,
    algorithm: String,
    digits: u32,
    period: u32,
    issuer: String,
    label: String,
}

#[derive(Clone, Debug, PartialEq)]
struct TotpCode {
    code: String,
    display: String,
    remaining: u32,
    period: u32,
}

fn sha1(data: &[u8]) -> [u8; 20] {
    let mut h: [u32; 5] = [0x67452301, 0xEFCDAB89, 0x98BADCFE, 0x10325476, 0xC3D2E1F0];
    let bit_len = (data.len() as u64).wrapping_mul(8);
    let mut msg = data.to_vec();
    msg.push(0x80);
    while msg.len() % 64 != 56 {
        msg.push(0);
    }
    msg.extend_from_slice(&bit_len.to_be_bytes());
    for chunk in msg.chunks_exact(64) {
        let mut w = [0u32; 80];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([
                chunk[i * 4], chunk[i * 4 + 1], chunk[i * 4 + 2], chunk[i * 4 + 3],
            ]);
        }
        for i in 16..80 {
            w[i] = (w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16]).rotate_left(1);
        }
        let (mut a, mut b, mut c, mut d, mut e) = (h[0], h[1], h[2], h[3], h[4]);
        for i in 0..80 {
            let (f, k) = match i {
                0..=19 => ((b & c) | ((!b) & d), 0x5A827999u32),
                20..=39 => (b ^ c ^ d, 0x6ED9EBA1u32),
                40..=59 => ((b & c) | (b & d) | (c & d), 0x8F1BBCDCu32),
                _ => (b ^ c ^ d, 0xCA62C1D6u32),
            };
            let temp = a
                .rotate_left(5)
                .wrapping_add(f)
                .wrapping_add(e)
                .wrapping_add(k)
                .wrapping_add(w[i]);
            e = d;
            d = c;
            c = b.rotate_left(30);
            b = a;
            a = temp;
        }
        h[0] = h[0].wrapping_add(a);
        h[1] = h[1].wrapping_add(b);
        h[2] = h[2].wrapping_add(c);
        h[3] = h[3].wrapping_add(d);
        h[4] = h[4].wrapping_add(e);
    }
    let mut out = [0u8; 20];
    for (i, word) in h.iter().enumerate() {
        out[i * 4..i * 4 + 4].copy_from_slice(&word.to_be_bytes());
    }
    out
}

fn hmac_sha1(key: &[u8], msg: &[u8]) -> [u8; 20] {
    let mut block = [0u8; 64];
    if key.len() > 64 {
        block[..20].copy_from_slice(&sha1(key));
    } else {
        block[..key.len()].copy_from_slice(key);
    }
    let mut inner = Vec::with_capacity(64 + msg.len());
    for b in block.iter() { inner.push(b ^ 0x36); }
    inner.extend_from_slice(msg);
    let inner_hash = sha1(&inner);
    let mut outer = Vec::with_capacity(64 + 20);
    for b in block.iter() { outer.push(b ^ 0x5c); }
    outer.extend_from_slice(&inner_hash);
    sha1(&outer)
}

fn base32_decode(input: &str) -> Option<Vec<u8>> {
    const ALPHABET: &[u8; 32] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
    let clean: Vec<u8> = input
        .chars()
        .filter(|c| !c.is_whitespace() && *c != '-' && *c != '=')
        .map(|c| c.to_ascii_uppercase() as u8)
        .collect();
    if clean.is_empty() { return Some(Vec::new()); }
    let mut bits = 0u32;
    let mut value = 0u32;
    let mut out = Vec::new();
    for ch in clean {
        let index = ALPHABET.iter().position(|&b| b == ch)? as u32;
        value = (value << 5) | index;
        bits += 5;
        if bits >= 8 {
            bits -= 8;
            out.push(((value >> bits) & 0xff) as u8);
        }
    }
    Some(out)
}

fn percent_decode(value: &str) -> String {
    let bytes = value.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hi = (bytes[i + 1] as char).to_digit(16);
            let lo = (bytes[i + 2] as char).to_digit(16);
            if let (Some(h), Some(l)) = (hi, lo) {
                out.push((h * 16 + l) as u8);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn parse_otpauth(uri: &str) -> Option<TotpDescriptor> {
    let text = uri.trim();
    let lower = text.to_ascii_lowercase();
    if !lower.starts_with("otpauth://") { return None; }
    let rest = &text["otpauth://".len()..];
    let (before_query, query) = match rest.split_once('?') {
        Some((a, b)) => (a, b),
        None => (rest, ""),
    };
    let (host_part, path_part) = match before_query.split_once('/') {
        Some((h, p)) => (h, p),
        None => (before_query, ""),
    };
    if !host_part.eq_ignore_ascii_case("totp") { return None; }
    let mut secret = String::new();
    let mut algorithm = "SHA1".to_string();
    let mut digits: u32 = 6;
    let mut period: u32 = 30;
    let mut issuer = String::new();
    for pair in query.split('&').filter(|p| !p.is_empty()) {
        let (key, value) = pair.split_once('=').unwrap_or((pair, ""));
        match key {
            "secret" => secret = percent_decode(value),
            "algorithm" => {
                let decoded = percent_decode(value);
                if !decoded.is_empty() { algorithm = decoded.to_ascii_uppercase(); }
            }
            "digits" => {
                if let Ok(n) = percent_decode(value).parse::<u32>() { digits = n.clamp(4, 10); }
            }
            "period" => {
                if let Ok(n) = percent_decode(value).parse::<u32>() { period = n.max(5); }
            }
            "issuer" => issuer = percent_decode(value),
            _ => {}
        }
    }
    if secret.is_empty() { return None; }
    Some(TotpDescriptor {
        secret,
        algorithm,
        digits,
        period,
        issuer,
        label: percent_decode(path_part.trim_start_matches('/')),
    })
}

fn looks_like_secret(text: &str) -> bool {
    let clean = text.trim().trim_end_matches('=').to_ascii_uppercase();
    clean.len() >= 16 && clean.bytes().all(|b| (b'A'..=b'Z').contains(&b) || (b'2'..=b'7').contains(&b))
}

fn group_totp_digits(code: &str) -> String {
    match code.len() {
        6 => format!("{} {}", &code[..3], &code[3..]),
        8 => format!("{} {}", &code[..4], &code[4..]),
        9 => format!("{} {} {}", &code[..3], &code[3..6], &code[6..]),
        _ => code.to_string(),
    }
}

fn totp_generate(descriptor: &TotpDescriptor, now_secs: u64) -> Option<TotpCode> {
    if !descriptor.algorithm.eq_ignore_ascii_case("SHA1") { return None; }
    let key = base32_decode(&descriptor.secret)?;
    if key.is_empty() { return None; }
    let period = descriptor.period.max(5) as u64;
    let step = now_secs / period;
    let mac = hmac_sha1(&key, &step.to_be_bytes());
    let offset = (mac[19] & 0x0f) as usize;
    let binary = (((mac[offset] & 0x7f) as u64) << 24)
        | ((mac[offset + 1] as u64) << 16)
        | ((mac[offset + 2] as u64) << 8)
        | (mac[offset + 3] as u64);
    let modulus = 10u64.pow(descriptor.digits);
    let code = format!("{:0width$}", binary % modulus, width = descriptor.digits as usize);
    let remaining = (period - (now_secs % period)) as u32;
    Some(TotpCode {
        display: group_totp_digits(&code),
        code,
        remaining,
        period: period as u32,
    })
}

fn totp_now(value: &str, now_secs: u64) -> Option<TotpCode> {
    let text = value.trim();
    if text.is_empty() || text == "—" { return None; }
    if let Some(descriptor) = parse_otpauth(text) {
        return totp_generate(&descriptor, now_secs);
    }
    if (4..=10).contains(&text.len()) && text.bytes().all(|b| b.is_ascii_digit()) {
        return Some(TotpCode {
            code: text.to_string(),
            display: text.to_string(),
            remaining: 0,
            period: 0,
        });
    }
    if looks_like_secret(text) {
        let descriptor = TotpDescriptor {
            secret: text.to_string(),
            algorithm: "SHA1".into(),
            digits: 6,
            period: 30,
            issuer: String::new(),
            label: String::new(),
        };
        return totp_generate(&descriptor, now_secs);
    }
    None
}

/// Messages that are machine-generated system rows, never a real chat message.
fn chat_rows_filter(content: &str) -> bool {
    let text = content.trim_start();
    if text.is_empty() { return false; }
    const DROP: [&str; 6] = [
        "[IMPORTANT:",
        "[System:",
        "[CONTEXT COMPACTION",
        "[PRIOR CONTEXT",
        "[Cron delivery:",
        "[The user attempted",
    ];
    !DROP.iter().any(|prefix| text.starts_with(prefix))
}

fn chat_rows_at(path: &Path, sid: &str) -> Vec<Value> {
    let Ok(conn) = rusqlite::Connection::open(path) else {
        return Vec::new();
    };
    let _ = conn.busy_timeout(Duration::from_secs(3));
    let Ok(mut stmt) = conn.prepare(
        "SELECT role, COALESCE(content, '') FROM messages
         WHERE session_id = ?1 AND role IN ('user','assistant')
           AND content IS NOT NULL AND content != '' AND display_kind IS NULL
         ORDER BY id ASC",
    ) else {
        return Vec::new();
    };
    stmt.query_map(rusqlite::params![sid], |r| {
        Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
    })
    .map(|it| {
        it.filter_map(|r| r.ok())
            .filter(|(_, content)| chat_rows_filter(content))
            .map(|(role, content)| json!({ "role": role, "content": content }))
            .collect()
    })
    .unwrap_or_default()
}

fn chat_rows(sid: &str) -> Vec<Value> {
    chat_rows_at(&home().join(".hermes/state.db"), sid)
}

fn vault_spawn_chat_rows(tx: mpsc::Sender<String>, sid: String) {
    std::thread::spawn(move || {
        let rows = chat_rows(&sid);
        let payload = serde_json::to_string(&rows).unwrap_or_else(|_| "[]".into());
        let _ = tx.send(format!(
            "window.__chatRows && window.__chatRows({}, {})",
            serde_json::to_string(&sid).unwrap_or_else(|_| "\"\"".into()),
            payload
        ));
    });
}

// ---------------------------------------------------------------------------
// Optional automatic sync into Secure Vault (Hermes Browser data + Hermes chats).
// The worker runs on its own thread; the UI never waits on it.
// ---------------------------------------------------------------------------

const VAULT_SYNC_INTERVALS: [u64; 7] = [15, 30, 60, 180, 360, 720, 1440];
const VAULT_SYNC_HISTORY_CHUNK: usize = 500;
const VAULT_SYNC_BOOKMARK_CHUNK: usize = 500;
const VAULT_SYNC_REMOVE_CHUNK: usize = 500;
const VAULT_SYNC_CHAT_BATCH: usize = 20;
const VAULT_SYNC_CHAT_MAX_CHARS: usize = 2_500_000;
const VAULT_SYNC_CHAT_TOO_LARGE_CODE: &str = "chat_too_large";
const VAULT_SYNC_REQUEST_SECS: u64 = 120;

static VAULT_SYNC_RUNNING: AtomicBool = AtomicBool::new(false);
static VAULT_SYNC_FORCE: AtomicBool = AtomicBool::new(false);
static VAULT_SYNC_STATUS_BUSY: AtomicBool = AtomicBool::new(false);

#[derive(Clone, Debug, Default)]
struct VaultHistoryRow {
    url: String,
    title: String,
    last_visit: i64,
    visit_count: i64,
}

#[derive(Clone, Debug, Default)]
struct VaultBookmarkRow {
    url: String,
    title: String,
    category: String,
}

#[derive(Clone, Debug, Default)]
struct VaultSyncMessage {
    role: String,
    content: String,
    timestamp_ms: u64,
    thinking: Option<String>,
}

#[derive(Clone, Debug, Default)]
struct VaultChat {
    id: String,
    title: String,
    chat_time: u64,
    project: String,
    model: String,
    tags: Vec<String>,
    messages: Vec<VaultSyncMessage>,
}

#[derive(Clone, Debug)]
struct VaultChatPending {
    chat: VaultChat,
    sig: Vec<u64>,
}

fn vault_sync_state_path() -> PathBuf {
    home().join(".local/share/hermes-lite/vault-sync.json")
}

fn vault_sync_state_default() -> Value {
    json!({
        "last_attempt_ms": 0,
        "last_ok_ms": 0,
        "last_error": "",
        "last_sent": { "bookmarks": 0, "history": 0, "chats": 0 },
        "history": {},
        "bookmarks": {},
        "chats": {},
    })
}

fn vault_sync_state_load() -> Value {
    let mut state = std::fs::read_to_string(vault_sync_state_path())
        .ok()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok())
        .filter(|v| v.is_object())
        .unwrap_or_else(vault_sync_state_default);
    for key in ["last_attempt_ms", "last_ok_ms"] {
        if !state.get(key).map(|v| v.is_u64()).unwrap_or(false) {
            state[key] = json!(0);
        }
    }
    if !state.get("last_error").map(|v| v.is_string()).unwrap_or(false) {
        state["last_error"] = json!("");
    }
    if !state.get("last_sent").map(|v| v.is_object()).unwrap_or(false) {
        state["last_sent"] = json!({ "bookmarks": 0, "history": 0, "chats": 0 });
    }
    if let Some(sent) = state.get_mut("last_sent").and_then(|v| v.as_object_mut()) {
        for key in ["bookmarks", "history", "chats"] {
            if !sent.get(key).map(|v| v.is_u64()).unwrap_or(false) {
                sent.insert(key.to_string(), json!(0));
            }
        }
    }
    for key in ["history", "bookmarks", "chats"] {
        if !state.get(key).map(|v| v.is_object()).unwrap_or(false) {
            state[key] = json!({});
        }
    }
    state
}

fn vault_sync_state_save(state: &Value) {
    let path = vault_sync_state_path();
    if let Some(dir) = path.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    if let Ok(text) = serde_json::to_string(state) {
        let tmp = path.with_extension("json.tmp");
        if std::fs::write(&tmp, text).is_ok() {
            let _ = std::fs::rename(tmp, path);
        }
    }
}

fn vault_sync_now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn vault_sync_interval_minutes(cfg: &Value) -> u64 {
    let raw = &cfg["vaultSyncInterval"];
    let value = raw
        .as_u64()
        .or_else(|| raw.as_f64().filter(|f| f.fract() == 0.0).map(|f| f as u64))
        .or_else(|| raw.as_str().and_then(|s| s.trim().parse::<u64>().ok()));
    match value {
        Some(v) if VAULT_SYNC_INTERVALS.contains(&v) => v,
        _ => 30,
    }
}

fn vault_sync_next_due(last_attempt_ms: u64, interval_min: u64) -> u64 {
    if last_attempt_ms == 0 {
        return 0;
    }
    last_attempt_ms.saturating_add(interval_min.saturating_mul(60_000))
}

fn vault_sync_due(now_ms: u64, last_attempt_ms: u64, interval_min: u64) -> bool {
    now_ms >= vault_sync_next_due(last_attempt_ms, interval_min)
}

fn vault_sync_http_url(url: &str) -> bool {
    let lower = url.to_ascii_lowercase();
    lower.starts_with("http://") || lower.starts_with("https://")
}

fn vault_sync_decode_content(content: &str) -> String {
    let Some(rest) = content.strip_prefix("\u{0}json:") else { return content.to_string(); };
    match serde_json::from_str::<Value>(rest) {
        Ok(Value::Array(parts)) => parts
            .iter()
            .filter_map(|p| {
                if p.get("type").and_then(|v| v.as_str()) == Some("text") {
                    Some(p.get("text").and_then(|v| v.as_str()).unwrap_or("").to_string())
                } else {
                    None
                }
            })
            .collect::<Vec<_>>()
            .join("\n"),
        Ok(_) => String::new(),
        Err(_) => rest.to_string(),
    }
}

fn vault_sync_clean_user(text: &str) -> Option<String> {
    const DROP_U: [&str; 9] = [
        "[IMPORTANT:",
        "[System:",
        "[System note:",
        "[CONTEXT COMPACTION",
        "[Background process proc_",
        "[Cron delivery:",
        "[The user attempted",
        "[The user sent a document",
        "[The user sent a voice message",
    ];
    let t = text.trim();
    if DROP_U.iter().any(|p| t.starts_with(p)) {
        return None;
    }
    if t.starts_with("[STILL IN PROGRESS") {
        let start = t.find(']').map(|i| i + 1).unwrap_or(0);
        let rest = t[start..].trim();
        return if rest.is_empty() { None } else { Some(rest.to_string()) };
    }
    if t.starts_with("[OUT-OF-BAND USER MESSAGE") {
        let start = t.find('\n').map(|i| i + 1).unwrap_or(0);
        let rest = t[start..].trim_end();
        let rest = rest.strip_suffix("[/OUT-OF-BAND USER MESSAGE]").unwrap_or(rest).trim();
        return if rest.is_empty() { None } else { Some(rest.to_string()) };
    }
    if t.starts_with("[The user attached an image")
        || t.starts_with("[The user sent an image:")
        || t.starts_with("[The user sent an image but")
    {
        let start = t.find(']').map(|i| i + 1).unwrap_or(0);
        let rest = t[start..].trim();
        return Some(if rest.is_empty() { "📷 تصویر".to_string() } else { rest.to_string() });
    }
    if t.starts_with("[The user sent an image~ Here's what I can see:") {
        let prefix = "[The user sent an image~ Here's what I can see:";
        let body = &t[prefix.len()..];
        let body = match body.find("\n[If you need a closer look") {
            Some(i) => &body[..i],
            None => body,
        };
        let body = body.trim();
        return Some(if body.is_empty() {
            "📷 تصویر".to_string()
        } else {
            format!("📷 {body}")
        });
    }
    Some(t.to_string())
}

fn vault_sync_ms(value: Option<f64>) -> u64 {
    let Some(mut v) = value else { return 0; };
    if !v.is_finite() || v <= 0.0 {
        return 0;
    }
    if v < 10_000_000_000.0 {
        v *= 1000.0;
    }
    v as u64
}

fn vault_sync_message(
    role: &str,
    content: Option<&str>,
    display_kind: Option<&str>,
    timestamp: Option<f64>,
    reasoning: Option<&str>,
    include_thinking: bool,
) -> Option<VaultSyncMessage> {
    const DROP_A: [&str; 2] = [
        "[PRIOR CONTEXT — for reference only",
        "[CONTEXT COMPACTION",
    ];
    let raw = content?;
    if display_kind.is_some() || raw.is_empty() {
        return None;
    }
    let decoded = vault_sync_decode_content(raw);
    let trimmed = decoded.trim();
    if trimmed.is_empty() {
        return None;
    }
    let content = match role {
        "user" => vault_sync_clean_user(trimmed)?,
        "assistant" => {
            if DROP_A.iter().any(|p| trimmed.starts_with(p)) {
                return None;
            }
            trimmed.to_string()
        }
        _ => return None,
    };
    let thinking = if include_thinking && role == "assistant" {
        reasoning
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
    } else {
        None
    };
    Some(VaultSyncMessage {
        role: role.to_string(),
        content,
        timestamp_ms: vault_sync_ms(timestamp),
        thinking,
    })
}

fn vault_sync_message_json(msg: &VaultSyncMessage) -> Value {
    let mut out = serde_json::Map::new();
    out.insert("role".into(), json!(msg.role));
    out.insert("content".into(), json!(msg.content));
    if msg.timestamp_ms > 0 {
        out.insert("timestamp".into(), json!(msg.timestamp_ms));
    }
    if let Some(thinking) = &msg.thinking {
        out.insert("thinking".into(), json!(thinking));
    }
    Value::Object(out)
}

fn vault_sync_project_for(cwd: Option<&str>) -> String {
    let Some(cwd) = cwd else { return String::new(); };
    if cwd.is_empty() {
        return String::new();
    }
    let p = Path::new(cwd);
    if p == home().as_path()
        || cwd == "/home/maxv"
        || cwd == "/tmp"
        || cwd == "/"
        || cwd.starts_with("/tmp/")
    {
        return String::new();
    }
    let parts: Vec<String> = p
        .components()
        .filter_map(|c| match c {
            std::path::Component::Normal(s) => Some(s.to_string_lossy().into_owned()),
            _ => None,
        })
        .collect();
    for marker in ["Codes", "code", "Projects", "projects"] {
        if let Some(i) = parts.iter().position(|x| x == marker) {
            let tail = &parts[i + 1..];
            if tail.len() >= 2 && (tail[0] == "performai" || tail[0] == "max") {
                return tail[1].clone();
            }
            if let Some(first) = tail.first() {
                return first.clone();
            }
        }
    }
    p.file_name()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_default()
}

fn vault_sync_open_ro(path: &Path) -> Option<rusqlite::Connection> {
    let conn = rusqlite::Connection::open_with_flags(
        path,
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
    )
    .ok()?;
    let _ = conn.busy_timeout(Duration::from_millis(1000));
    Some(conn)
}

fn vault_sync_read_history(path: &Path) -> Vec<VaultHistoryRow> {
    let Some(conn) = vault_sync_open_ro(path) else { return Vec::new(); };
    let Ok(mut stmt) = conn.prepare("SELECT url, title, last_visit, visit_count FROM history") else {
        return Vec::new();
    };
    let Ok(rows) = stmt.query_map([], |r| {
        Ok(VaultHistoryRow {
            url: r.get::<_, String>(0)?,
            title: r.get::<_, Option<String>>(1)?.unwrap_or_default(),
            last_visit: r.get::<_, i64>(2)?,
            visit_count: r.get::<_, i64>(3)?,
        })
    }) else {
        return Vec::new();
    };
    rows.filter_map(Result::ok).collect()
}

fn vault_sync_read_bookmarks(path: &Path) -> Vec<VaultBookmarkRow> {
    let Some(conn) = vault_sync_open_ro(path) else { return Vec::new(); };
    let Ok(mut stmt) = conn.prepare("SELECT url, title, folder FROM bookmarks") else {
        return Vec::new();
    };
    let Ok(rows) = stmt.query_map([], |r| {
        let folder = r.get::<_, Option<String>>(2)?.unwrap_or_default();
        Ok(VaultBookmarkRow {
            url: r.get::<_, String>(0)?,
            title: r.get::<_, Option<String>>(1)?.unwrap_or_default(),
            category: folder.trim().to_string(),
        })
    }) else {
        return Vec::new();
    };
    rows.filter_map(Result::ok).collect()
}

fn vault_sync_history_changes(rows: &[VaultHistoryRow], state: &Value) -> Vec<VaultHistoryRow> {
    let history = state.get("history");
    rows.iter()
        .filter(|r| vault_sync_http_url(&r.url))
        .filter(|r| {
            let same = history
                .and_then(|h| h.get(&r.url))
                .and_then(|v| v.as_i64())
                == Some(r.last_visit);
            !same
        })
        .cloned()
        .collect()
}

fn vault_sync_bookmark_value(row: &VaultBookmarkRow) -> String {
    format!("{}\u{0}{}", row.title, row.category)
}

fn vault_sync_bookmark_changes(
    rows: &[VaultBookmarkRow],
    state: &Value,
) -> (Vec<VaultBookmarkRow>, Vec<String>) {
    let saved = state.get("bookmarks");
    let mut seen = HashSet::new();
    let mut changed = Vec::new();
    for row in rows {
        if !vault_sync_http_url(&row.url) {
            continue;
        }
        let mut row = row.clone();
        row.category = row.category.trim().to_string();
        seen.insert(row.url.clone());
        let value = vault_sync_bookmark_value(&row);
        let same = saved
            .and_then(|b| b.get(&row.url))
            .and_then(|v| v.as_str())
            == Some(value.as_str());
        if !same {
            changed.push(row.clone());
        }
    }
    let mut remove = Vec::new();
    if let Some(saved) = saved.and_then(|v| v.as_object()) {
        for url in saved.keys() {
            if !seen.contains(url) {
                remove.push(url.clone());
            }
        }
    }
    remove.sort();
    (changed, remove)
}

fn vault_sync_build_chats_at(path: &Path, include_thinking: bool) -> Vec<VaultChat> {
    let Some(conn) = vault_sync_open_ro(path) else { return Vec::new(); };
    let sessions: Vec<(String, String, Option<String>, Option<f64>, Option<String>, Option<String>)> = {
        let Ok(mut stmt) = conn.prepare(
            "SELECT id, source, title, started_at, model, cwd FROM sessions \
             WHERE source IN ('desktop','local','telegram','cli','acp') ORDER BY started_at ASC",
        ) else {
            return Vec::new();
        };
        let Ok(rows) = stmt.query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, Option<String>>(2)?,
                r.get::<_, Option<f64>>(3)?,
                r.get::<_, Option<String>>(4)?,
                r.get::<_, Option<String>>(5)?,
            ))
        }) else {
            return Vec::new();
        };
        rows.filter_map(Result::ok).collect()
    };
    let now = vault_sync_now_ms();
    let mut chats = Vec::new();
    for (sid, source, title, started_at, model, cwd) in sessions {
        let Ok(mut stmt) = conn.prepare(
            "SELECT role, content, display_kind, timestamp, reasoning FROM messages \
             WHERE session_id=?1 AND role IN ('user','assistant') ORDER BY id ASC",
        ) else {
            continue;
        };
        let Ok(rows) = stmt.query_map(rusqlite::params![&sid], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, Option<String>>(1)?,
                r.get::<_, Option<String>>(2)?,
                r.get::<_, Option<f64>>(3)?,
                r.get::<_, Option<String>>(4)?,
            ))
        }) else {
            continue;
        };
        let mut messages = Vec::new();
        for row in rows.filter_map(Result::ok) {
            if let Some(msg) = vault_sync_message(
                &row.0,
                row.1.as_deref(),
                row.2.as_deref(),
                row.3,
                row.4.as_deref(),
                include_thinking,
            ) {
                messages.push(msg);
            }
        }
        if messages.is_empty() {
            continue;
        }
        let mut chat_title = title.unwrap_or_default().trim().to_string();
        if chat_title.is_empty() {
            let first = messages
                .iter()
                .find(|m| m.role == "user")
                .map(|m| m.content.clone())
                .unwrap_or_else(|| messages[0].content.clone());
            let collapsed = first.split_whitespace().collect::<Vec<_>>().join(" ");
            chat_title = collapsed.chars().take(80).collect();
            if chat_title.is_empty() {
                chat_title = "چت هرمس".to_string();
            }
        }
        chat_title = chat_title.chars().take(300).collect();
        let started_ms = vault_sync_ms(started_at);
        let first_ts = messages.first().map(|m| m.timestamp_ms).unwrap_or(0);
        let chat_time = if started_ms > 0 {
            started_ms
        } else if first_ts > 0 {
            first_ts
        } else {
            now
        };
        let tags = match source.as_str() {
            "desktop" | "local" => vec!["دسکتاپ".to_string()],
            "telegram" => vec!["تلگرام".to_string()],
            "acp" => vec!["ACP".to_string()],
            "cli" => vec!["CLI".to_string()],
            _ => Vec::new(),
        };
        chats.push(VaultChat {
            id: format!("hermes-{sid}"),
            title: chat_title,
            chat_time,
            project: vault_sync_project_for(cwd.as_deref()),
            model: model.unwrap_or_default(),
            tags,
            messages,
        });
    }
    chats
}

fn vault_sync_chat_signature(chat: &VaultChat, include_thinking: bool) -> Vec<u64> {
    let count = chat.messages.len() as u64;
    let last_ts = chat.messages.last().map(|m| m.timestamp_ms).unwrap_or(0);
    let last_len = chat
        .messages
        .last()
        .map(|m| m.content.chars().count() as u64)
        .unwrap_or(0);
    let thinking_len = if include_thinking {
        chat.messages
            .iter()
            .filter_map(|m| m.thinking.as_ref())
            .map(|t| t.chars().count() as u64)
            .sum()
    } else {
        0
    };
    vec![count, last_ts, last_len, thinking_len]
}

fn vault_sync_chat_sig_matches(
    previous: Option<&Value>,
    sig: &[u64],
    include_thinking: bool,
) -> bool {
    let Some(previous) = previous else { return false; };
    let Some(arr) = previous.as_array() else { return false; };
    if arr.len() < 3 || sig.len() < 4 {
        return false;
    }
    for i in 0..3 {
        if arr.get(i).and_then(|v| v.as_u64()) != Some(sig[i]) {
            return false;
        }
    }
    if !include_thinking {
        return true;
    }
    let previous_thinking = arr.get(3).and_then(|v| v.as_u64()).unwrap_or(0);
    // A checkpoint saved while thinking was off carries 0; enabling the switch must not
    // re-send every old chat. Only checkpoints that already hold thinking compare it.
    if previous_thinking == 0 {
        return true;
    }
    previous_thinking == sig[3]
}

fn vault_sync_changed_chats(
    chats: Vec<VaultChat>,
    state: &Value,
    include_thinking: bool,
) -> Vec<VaultChatPending> {
    let saved = state.get("chats");
    chats
        .into_iter()
        .filter_map(|chat| {
            let sig = vault_sync_chat_signature(&chat, include_thinking);
            let previous = saved.and_then(|m| m.get(&chat.id));
            if vault_sync_chat_sig_matches(previous, &sig, include_thinking) {
                None
            } else {
                Some(VaultChatPending { chat, sig })
            }
        })
        .collect()
}

fn vault_sync_chat_chars(chat: &VaultChat) -> usize {
    chat.messages.iter().map(|m| m.content.chars().count()).sum()
}

fn vault_sync_chat_json(chat: &VaultChat) -> Value {
    let messages: Vec<Value> = chat.messages.iter().map(vault_sync_message_json).collect();
    json!({
        "id": chat.id,
        "title": chat.title,
        "chat_time": chat.chat_time,
        "source": "hermes",
        "project": chat.project,
        "model": chat.model,
        "tags": chat.tags,
        "messages": messages,
    })
}

struct VaultSyncChatOutcome {
    saved_any: bool,
    failed_ids: HashSet<String>,
}

/// Reads the interesting parts of `/api/sync/chats`: only a positive `saved` count means this
/// batch actually persisted something. Skipped or per-chat failed entries are checkpoints only.
fn vault_sync_chat_outcome(result: &Value) -> VaultSyncChatOutcome {
    let saved_any = result.get("saved").and_then(|v| v.as_u64()).unwrap_or(0) > 0;
    let failed_ids = result
        .get("failed")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|f| f.get("id").and_then(|v| v.as_str()).map(str::to_string))
                .collect()
        })
        .unwrap_or_default();
    VaultSyncChatOutcome {
        saved_any,
        failed_ids,
    }
}

fn vault_sync_chat_oversized(chars: &[usize]) -> bool {
    chars.iter().any(|&n| n > VAULT_SYNC_CHAT_MAX_CHARS)
}

fn vault_sync_chat_batches(chars: &[usize]) -> Vec<Vec<usize>> {
    let mut out = Vec::new();
    let mut current: Vec<usize> = Vec::new();
    let mut current_chars = 0usize;
    for (i, &n) in chars.iter().enumerate() {
        if n > VAULT_SYNC_CHAT_MAX_CHARS {
            if !current.is_empty() {
                out.push(std::mem::take(&mut current));
                current_chars = 0;
            }
            continue;
        }
        if !current.is_empty()
            && (current.len() >= VAULT_SYNC_CHAT_BATCH
                || current_chars.saturating_add(n) > VAULT_SYNC_CHAT_MAX_CHARS)
        {
            out.push(std::mem::take(&mut current));
            current_chars = 0;
        }
        current.push(i);
        current_chars = current_chars.saturating_add(n);
        if current.len() >= VAULT_SYNC_CHAT_BATCH {
            out.push(std::mem::take(&mut current));
            current_chars = 0;
        }
    }
    if !current.is_empty() {
        out.push(current);
    }
    out
}

fn vault_sync_chunks<T>(items: &[T], max: usize) -> Vec<&[T]> {
    if max == 0 {
        return Vec::new();
    }
    items.chunks(max).collect()
}

fn vault_sync_apply_history(state: &mut Value, chunk: &[VaultHistoryRow]) {
    if !state.get("history").map(|v| v.is_object()).unwrap_or(false) {
        state["history"] = json!({});
    }
    if let Some(obj) = state.get_mut("history").and_then(|v| v.as_object_mut()) {
        for row in chunk {
            obj.insert(row.url.clone(), json!(row.last_visit));
        }
    }
}

fn vault_sync_apply_bookmarks(
    state: &mut Value,
    rows: &[VaultBookmarkRow],
    remove: &[String],
) {
    if !state.get("bookmarks").map(|v| v.is_object()).unwrap_or(false) {
        state["bookmarks"] = json!({});
    }
    if let Some(obj) = state.get_mut("bookmarks").and_then(|v| v.as_object_mut()) {
        for row in rows {
            obj.insert(row.url.clone(), json!(vault_sync_bookmark_value(row)));
        }
        for url in remove {
            obj.remove(url);
        }
    }
}

fn vault_sync_set_state_value(state: &mut Value, area: &str, key: &str, value: Value) {
    if !state.get(area).map(|v| v.is_object()).unwrap_or(false) {
        state[area] = json!({});
    }
    if let Some(obj) = state.get_mut(area).and_then(|v| v.as_object_mut()) {
        obj.insert(key.to_string(), value);
    }
}

fn vault_sync_commit_success(
    state: &mut Value,
    now: u64,
    wrote_any: bool,
    sent_history: u64,
    sent_bookmarks: u64,
    sent_chats: u64,
) {
    if !wrote_any {
        return;
    }
    state["last_sent"] = json!({
        "bookmarks": sent_bookmarks,
        "history": sent_history,
        "chats": sent_chats,
    });
    state["last_ok_ms"] = json!(now);
    state["last_error"] = json!("");
}

fn vault_sync_tick(shared: &VaultShared, force: bool) {
    let cfg = load_config();
    let sync_browser = cfg["vaultSyncBrowser"].as_bool().unwrap_or(false);
    let sync_chats = cfg["vaultSyncChats"].as_bool().unwrap_or(false);
    if !sync_browser && !sync_chats {
        VAULT_SYNC_FORCE.store(false, Ordering::Relaxed);
        return;
    }
    let pending_force = VAULT_SYNC_FORCE.swap(false, Ordering::Relaxed);
    let force = force || pending_force;
    let now = vault_sync_now_ms();
    let interval = vault_sync_interval_minutes(&cfg);
    let mut state = vault_sync_state_load();
    let last_attempt = state["last_attempt_ms"].as_u64().unwrap_or(0);
    if !force && !vault_sync_due(now, last_attempt, interval) {
        return;
    }
    if VAULT_SYNC_RUNNING
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        if force {
            VAULT_SYNC_FORCE.store(true, Ordering::Relaxed);
        }
        return;
    }
    struct RunningGuard;
    impl Drop for RunningGuard {
        fn drop(&mut self) {
            VAULT_SYNC_RUNNING.store(false, Ordering::SeqCst);
        }
    }
    let _running = RunningGuard;

    state["last_attempt_ms"] = json!(now);
    vault_sync_state_save(&state);

    let include_thinking = cfg["vaultSyncThinking"].as_bool().unwrap_or(false);
    let trigger = cfg["vaultSyncTrigger"].as_bool().unwrap_or(true);
    let mut sent_history: u64 = 0;
    let mut sent_bookmarks: u64 = 0;
    let mut sent_chats: u64 = 0;
    let mut wrote_any = false;
    let mut chat_too_large = false;

    let mut history_batches: Vec<Vec<VaultHistoryRow>> = Vec::new();
    let mut bookmark_work: Vec<(Vec<VaultBookmarkRow>, Vec<String>)> = Vec::new();
    let browser_db = home().join(".local/share/hermes-lite/browser.db");
    if sync_browser {
        let history_rows = vault_sync_read_history(&browser_db);
        let changes = vault_sync_history_changes(&history_rows, &state);
        history_batches = vault_sync_chunks(&changes, VAULT_SYNC_HISTORY_CHUNK)
            .into_iter()
            .map(|chunk| chunk.to_vec())
            .collect();
        let bookmark_rows = vault_sync_read_bookmarks(&browser_db);
        let (changed, remove) = vault_sync_bookmark_changes(&bookmark_rows, &state);
        let bm_chunks: Vec<&[VaultBookmarkRow]> =
            changed.chunks(VAULT_SYNC_BOOKMARK_CHUNK).collect();
        let remove_chunks: Vec<&[String]> =
            remove.chunks(VAULT_SYNC_REMOVE_CHUNK).collect();
        let count = bm_chunks.len().max(remove_chunks.len());
        for i in 0..count {
            bookmark_work.push((
                bm_chunks.get(i).map(|c| c.to_vec()).unwrap_or_default(),
                remove_chunks.get(i).map(|c| c.to_vec()).unwrap_or_default(),
            ));
        }
    }
    let mut chat_pending: Vec<VaultChatPending> = Vec::new();
    let mut chat_chars: Vec<usize> = Vec::new();
    if sync_chats {
        let chats =
            vault_sync_build_chats_at(&home().join(".hermes/state.db"), include_thinking);
        chat_pending = vault_sync_changed_chats(chats, &state, include_thinking);
        chat_chars = chat_pending
            .iter()
            .map(|pending| vault_sync_chat_chars(&pending.chat))
            .collect();
        chat_too_large = vault_sync_chat_oversized(&chat_chars);
    }

    if history_batches.is_empty() && bookmark_work.is_empty() && chat_pending.is_empty() {
        state["last_ok_ms"] = json!(now);
        state["last_error"] = json!("");
        vault_sync_state_save(&state);
        return;
    }

    let mut failure: Option<String> = None;

    if sync_browser {
        for chunk in history_batches {
            let entries: Vec<Value> = chunk
                .iter()
                .map(|row| {
                    json!({
                        "url": row.url,
                        "title": row.title,
                        "visited_at": row.last_visit.saturating_mul(1000),
                        "visit_count": row.visit_count,
                    })
                })
                .collect();
            let body = json!({ "entries": entries });
            match shared.vault_call_timeout(
                "POST",
                "/api/sync/history",
                Some(&body),
                VAULT_SYNC_REQUEST_SECS,
            ) {
                Ok(_) => {
                    vault_sync_apply_history(&mut state, &chunk);
                    sent_history += chunk.len() as u64;
                    wrote_any = true;
                    vault_sync_state_save(&state);
                }
                Err(e) => {
                    failure = Some(e.code);
                    break;
                }
            }
        }
    }

    if failure.is_none() && sync_browser {
        for (bookmarks, remove) in bookmark_work {
            let items: Vec<Value> = bookmarks
                .iter()
                .map(|row| {
                    json!({
                        "url": row.url,
                        "title": row.title,
                        "category": row.category,
                    })
                })
                .collect();
            let body = json!({ "bookmarks": items, "remove": remove });
            match shared.vault_call_timeout(
                "POST",
                "/api/sync/bookmarks",
                Some(&body),
                VAULT_SYNC_REQUEST_SECS,
            ) {
                Ok(_) => {
                    vault_sync_apply_bookmarks(&mut state, &bookmarks, &remove);
                    sent_bookmarks += (bookmarks.len() + remove.len()) as u64;
                    wrote_any = true;
                    vault_sync_state_save(&state);
                }
                Err(e) => {
                    failure = Some(e.code);
                    break;
                }
            }
        }
    }

    if failure.is_none() && sync_chats {
        let plans = vault_sync_chat_batches(&chat_chars);
        'chats: for plan in plans {
            let chats: Vec<Value> = plan
                .iter()
                .map(|&i| vault_sync_chat_json(&chat_pending[i].chat))
                .collect();
            let body = json!({ "chats": chats });
            let mut done: Option<Value> = None;
            let mut last_err: Option<VaultErr> = None;
            for _attempt in 0..2 {
                match shared.vault_call_timeout(
                    "POST",
                    "/api/sync/chats",
                    Some(&body),
                    VAULT_SYNC_REQUEST_SECS,
                ) {
                    Ok(result) => {
                        done = Some(result);
                        last_err = None;
                        break;
                    }
                    Err(e) => {
                        last_err = Some(e);
                    }
                }
            }
            match done {
                Some(result) => {
                    let outcome = vault_sync_chat_outcome(&result);
                    let mut plan_sent = 0u64;
                    for &i in &plan {
                        let pending = &chat_pending[i];
                        if !outcome.failed_ids.contains(&pending.chat.id) {
                            vault_sync_set_state_value(
                                &mut state,
                                "chats",
                                &pending.chat.id,
                                json!(pending.sig),
                            );
                            plan_sent += 1;
                        }
                    }
                    sent_chats += plan_sent;
                    if outcome.saved_any {
                        wrote_any = true;
                    }
                    vault_sync_state_save(&state);
                }
                None => {
                    failure = Some(
                        last_err
                            .map(|e| e.code)
                            .unwrap_or_else(|| "ERROR".to_string()),
                    );
                    break 'chats;
                }
            }
        }
    }

    if wrote_any && trigger {
        let _ = shared.vault_call("POST", "/api/sync/vault-now", Some(&json!({})));
    }

    match failure {
        Some(code) => {
            state["last_error"] = json!(code);
            vault_sync_state_save(&state);
        }
        None => {
            vault_sync_commit_success(
                &mut state,
                now,
                wrote_any,
                sent_history,
                sent_bookmarks,
                sent_chats,
            );
            if chat_too_large {
                state["last_error"] = json!(VAULT_SYNC_CHAT_TOO_LARGE_CODE);
            }
            vault_sync_state_save(&state);
        }
    }
}

fn vault_sync_loop(shared: VaultShared) {
    std::thread::spawn(move || loop {
        vault_sync_tick(&shared, false);
        std::thread::sleep(Duration::from_secs(20));
    });
}

fn vault_sync_spawn_now(shared: VaultShared) {
    let cfg = load_config();
    if !cfg["vaultSyncBrowser"].as_bool().unwrap_or(false)
        && !cfg["vaultSyncChats"].as_bool().unwrap_or(false)
    {
        return;
    }
    VAULT_SYNC_FORCE.store(true, Ordering::Relaxed);
    std::thread::spawn(move || {
        vault_sync_tick(&shared, true);
    });
}

fn vault_sync_status_payload(shared: &VaultShared, cfg: &Value) -> Value {
    let state = vault_sync_state_load();
    let running = VAULT_SYNC_RUNNING.load(Ordering::Relaxed);
    let last = state["last_ok_ms"].as_u64().unwrap_or(0);
    let sent = state["last_sent"].clone();
    let error = state["last_error"].as_str().unwrap_or("").to_string();
    let sync_browser = cfg["vaultSyncBrowser"].as_bool().unwrap_or(false);
    let sync_chats = cfg["vaultSyncChats"].as_bool().unwrap_or(false);
    let status = if !sync_browser && !sync_chats {
        "off".to_string()
    } else {
        match shared.ensure_client() {
            Ok(client) => {
                if client.unlocked == Some(false) {
                    "locked".to_string()
                } else if error == "BRIDGE_MISSING" {
                    "bridge_missing".to_string()
                } else {
                    "ok".to_string()
                }
            }
            Err(e) => vault_state_for_error(&e).to_string(),
        }
    };
    json!({
        "state": status,
        "running": running,
        "last": last,
        "sent": sent,
        "error": error,
    })
}

fn vault_spawn_sync_status(tx: mpsc::Sender<String>, shared: VaultShared, cfg: Value) {
    if VAULT_SYNC_STATUS_BUSY.swap(true, Ordering::Relaxed) {
        return;
    }
    std::thread::spawn(move || {
        let payload = vault_sync_status_payload(&shared, &cfg);
        let _ = tx.send(format!(
            "window.__vaultSyncStatus && window.__vaultSyncStatus({payload})"
        ));
        VAULT_SYNC_STATUS_BUSY.store(false, Ordering::Relaxed);
    });
}

// The in-page UI (icons, panel, save bar and their texts/styles) is copied from the
// Secure Vault Firefox extension's content.js; only the transport is replaced by svCall.
const VAULT_CRED_STYLE: &str = r##"*{box-sizing:border-box;font-family:Vazirmatn,system-ui,-apple-system,'Segoe UI',Tahoma,sans-serif}
.icon{position:fixed;z-index:2147483646;width:22px;height:22px;padding:0;border:1px solid rgba(0,0,0,.25);border-radius:6px;background:#111827;color:#f9fafb;cursor:pointer;display:flex;align-items:center;justify-content:center;line-height:1;box-shadow:0 1px 3px rgba(0,0,0,.35);opacity:.9}
.icon:hover{opacity:1;transform:scale(1.06)}
.icon svg{width:14px;height:14px;fill:none;stroke:currentColor;stroke-width:1.7}
.panel{position:fixed;z-index:2147483646;min-width:240px;max-width:340px;max-height:320px;overflow:auto;background:#0f172a;color:#e5e7eb;border:1px solid #334155;border-radius:10px;padding:8px;direction:rtl;text-align:right;box-shadow:0 8px 24px rgba(0,0,0,.45);font-size:13px}
.panel .head{display:flex;align-items:center;gap:6px;padding:2px 4px 8px;color:#94a3b8;font-size:12px}
.item{display:block;width:100%;text-align:right;background:transparent;border:0;border-radius:8px;padding:8px;color:inherit;cursor:pointer;font-size:13px}
.item:hover,.item:focus{background:#1e293b;outline:none}
.item .t{font-weight:600}
.item .s{color:#94a3b8;font-size:11px;margin-inline-start:6px}
.item .u{color:#cbd5f5;font-size:12px;direction:ltr;text-align:left;display:block;margin-top:2px}
.msg{padding:6px 4px;color:#fca5a5;font-size:12px;line-height:1.7}
.msg.ok{color:#86efac}
.row{display:flex;gap:6px;align-items:center;padding:6px 4px 2px;border-top:1px solid #1e293b;margin-top:6px}
.ghost{flex:1;background:transparent;border:1px solid #334155;border-radius:8px;color:#cbd5f5;padding:5px 8px;font-size:12px;cursor:pointer}
.badge{background:#1e293b;border-radius:999px;padding:1px 7px;font-size:11px;color:#cbd5f5}
.save{position:fixed;z-index:2147483646;top:12px;right:12px;max-width:360px;background:#0f172a;color:#e5e7eb;border:1px solid #334155;border-radius:10px;padding:10px;direction:rtl;text-align:right;box-shadow:0 10px 28px rgba(0,0,0,.5);font-size:13px;display:flex;flex-direction:column;gap:8px}
.save .save-head{font-weight:700;font-size:12px;color:#93c5fd}
.save .save-text{line-height:1.9}
.save .save-text.err{color:#fca5a5}
.save .save-meta{color:#94a3b8;font-size:11px;direction:ltr;text-align:left;word-break:break-all}
.save .save-row{display:flex;gap:6px;flex-wrap:wrap}
.save .save-primary{background:#1d4ed8;border:0;border-radius:8px;color:#fff;padding:6px 10px;font-size:12px;cursor:pointer;font-family:inherit}
.save .save-ghost{background:transparent;border:1px solid #334155;border-radius:8px;color:#cbd5f5;padding:6px 10px;font-size:12px;cursor:pointer;font-family:inherit}"##;

const VAULT_NOTE_STYLE: &str = r##".sv-pill{position:fixed;z-index:2147483647;display:inline-flex;align-items:center;gap:6px;background:#111827;color:#f9fafb;border:1px solid rgba(0,0,0,.25);border-radius:999px;padding:4px 10px 4px 9px;font-size:12px;font-family:Vazirmatn,system-ui,-apple-system,'Segoe UI',Tahoma,sans-serif;box-shadow:0 4px 14px rgba(0,0,0,.35);cursor:pointer}
.sv-pill svg{width:14px;height:14px;fill:none;stroke:currentColor;stroke-width:1.7}
.sv-toast{position:fixed;z-index:2147483647;left:50%;bottom:18px;transform:translateX(-50%);max-width:calc(100vw - 32px);background:#0f172a;color:#e5e7eb;border:1px solid #334155;border-radius:10px;padding:8px 12px;direction:rtl;text-align:right;font-size:12px;line-height:1.7;box-shadow:0 8px 24px rgba(0,0,0,.45);font-family:Vazirmatn,system-ui,-apple-system,'Segoe UI',Tahoma,sans-serif}"##;

const VAULT_CORE_JS: &str = r##"
  const HOST_ID = "secure-vault-autofill-root";
  let svRoot = null;
  function ensureRoot() {
    if (svRoot && svRoot.host && svRoot.host.isConnected) return svRoot;
    const host = document.createElement("div");
    host.id = HOST_ID;
    host.style.cssText = "all:initial";
    const shadow = host.attachShadow({ mode: "closed" });
    const style = document.createElement("style");
    style.textContent = STYLE;
    shadow.appendChild(style);
    svRoot = shadow;
    (document.body || document.documentElement).appendChild(host);
    return shadow;
  }
  function buildShieldIcon() {
    const NS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    const shield = document.createElementNS(NS, "path");
    shield.setAttribute("d", "M12 3l7 3v5.5c0 4.2-2.9 7.6-7 8.5-4.1-.9-7-4.3-7-8.5V6l7-3z");
    const stem = document.createElementNS(NS, "path");
    stem.setAttribute("d", "M12 10.2v3.1");
    const hole = document.createElementNS(NS, "circle");
    hole.setAttribute("cx", "12");
    hole.setAttribute("cy", "13.9");
    hole.setAttribute("r", "1.3");
    svg.appendChild(shield);
    svg.appendChild(stem);
    svg.appendChild(hole);
    return svg;
  }
  const svPending = new Map();
  let svSeq = 0;
  const SV_OFFLINE = "ارتباط با گاوصندوق برقرار نشد.";
  window.__svReply = function (id, response) {
    const p = svPending.get(id);
    if (!p) return;
    svPending.delete(id);
    clearTimeout(p.timer);
    p.resolve(response || { ok: false, error: { code: "INVALID_RESPONSE", text: SV_OFFLINE } });
  };
  function svCall(method, args) {
    return new Promise(function (resolve) {
      const id = ++svSeq;
      const timer = setTimeout(function () {
        if (!svPending.has(id)) return;
        svPending.delete(id);
        resolve({ ok: false, error: { code: "VAULT_NOT_RUNNING", text: SV_OFFLINE } });
      }, 10000);
      svPending.set(id, { resolve: resolve, timer: timer });
      try {
        window.ipc.postMessage(JSON.stringify({ cmd: "sv_call", host: location.hostname, id: id, method: method, args: args || {} }));
      } catch (error) {
        clearTimeout(timer);
        svPending.delete(id);
        resolve({ ok: false, error: { code: "VAULT_NOT_RUNNING", text: SV_OFFLINE } });
      }
    });
  }
"##;

const VAULT_CRED_JS: &str = r##"
  const TEXT = {
    fill: "پر کردن از گاوصندوق امن",
    title: "گاوصندوق امن",
    empty: "برای این سایت ورودی‌ای در گاوصندوق نیست.",
    filled: "نام کاربری و گذرواژه پر شد",
    filledPartial: "ورودی پر شد (این ورودی نام کاربری یا گذرواژه ندارد)",
    otpFilled: "کد یکبارمصرف هم پر شد",
    offline: "ارتباط با افزونه برقرار نشد.",
    unknown: "خطای نامشخص",
    close: "بستن",
    cardFill: "پر کردن کارت از گاوصندوق امن",
    cardTitle: "گاوصندوق امن — کارت بانکی",
    cardEmpty: "کارتی در گاوصندوق نیست (برنامه ← پرونده ← کارت بانکی جدید).",
    cardFilled: "اطلاعات کارت پر شد",
    cardPartial: "بخشی از اطلاعات کارت پر شد"
  };
  function etext(response, fallback) {
    return (response && response.error && (response.error.text || response.error.message)) || fallback;
  }
  function isVisible(element) {
    if (!element || element.disabled || element.readOnly) return false;
    const style = window.getComputedStyle(element);
    if (!style || style.display === "none" || style.visibility === "hidden" || style.opacity === "0") return false;
    const rect = element.getBoundingClientRect();
    return rect.width > 8 && rect.height > 8;
  }
  function passwordFields(root) {
    const scope = root || document;
    return Array.prototype.slice.call(scope.querySelectorAll('input[type="password"]')).filter(isVisible);
  }
  const USERNAME_TYPES = ["text", "email", "tel", "username"];
  function usernameFieldFor(password, root) {
    const scope = (password.form && password.form.contains(password) ? password.form : root || document);
    const candidates = Array.prototype.slice.call(scope.querySelectorAll("input")).filter(function (element) {
      if (element === password || !isVisible(element)) return false;
      const type = String(element.type || "text").toLowerCase();
      if (USERNAME_TYPES.indexOf(type) < 0) return false;
      if (element.autocomplete === "new-password" || element.autocomplete === "one-time-code") return false;
      return true;
    });
    const before = candidates.filter(function (element) {
      return password.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_PRECEDING;
    });
    if (before.length) return before[before.length - 1];
    return candidates.length ? candidates[0] : null;
  }
  function otpFieldFor(password, root) {
    const scope = (password && password.form) || root || document;
    const candidates = Array.prototype.slice.call(scope.querySelectorAll("input")).filter(isVisible);
    for (const element of candidates) {
      const hint = [element.autocomplete, element.name, element.id, element.getAttribute("aria-label"), element.getAttribute("placeholder")]
        .filter(Boolean).join(" ").toLowerCase();
      if (/one-time-code|otp|totp|2fa|verification|code|کد/.test(hint)) {
        const max = Number(element.maxLength || 0);
        if (!max || max <= 10) return element;
      }
    }
    return null;
  }
  function usernameOnlyFields(root) {
    const scope = root || document;
    return Array.prototype.slice.call(scope.querySelectorAll('input[autocomplete="username"], input[type="email"]')).filter(isVisible);
  }
  function otpOnlyFields(root) {
    const scope = root || document;
    return Array.prototype.slice.call(scope.querySelectorAll("input")).filter(function (element) {
      if (!isVisible(element)) return false;
      if (element.type === "password") return false;
      const hint = [element.autocomplete, element.name, element.id, element.getAttribute("aria-label"), element.getAttribute("placeholder")]
        .filter(Boolean).join(" ").toLowerCase();
      const looksLikeCode = /one-time-code|otp|totp|2fa|verification|^code|\bcode\b|کد/.test(hint) ||
        (element.inputMode === "numeric" && Number(element.maxLength || 0) >= 4 && Number(element.maxLength || 0) <= 8);
      if (!looksLikeCode) return false;
      const max = Number(element.maxLength || 0);
      return !max || max <= 10;
    });
  }
  function fieldHint(element) {
    return [element.autocomplete, element.name, element.id, element.getAttribute("aria-label"), element.getAttribute("placeholder"), element.getAttribute("data-mask")]
      .filter(Boolean).join(" ").toLowerCase();
  }
  const CARD_NUMBER_HINT = /cc-number|cardnumber|card-number|card_number|cardnum|pan\b|شماره کارت|شماره‌ی کارت|شماره كارت/;
  const EXPIRY_HINT = /cc-exp|expiry|expire|exp-|exp_|mm\s*\/\s*yy|تاریخ انقضا|انقضا|ماه|سال/;
  const MONTH_HINT = /cc-exp-month|exp(?:iry)?[-_]?month|month|ماه/;
  const YEAR_HINT = /cc-exp-year|exp(?:iry)?[-_]?year|year|سال/;
  const CVV_HINT = /cc-csc|cvv2|cvv|cvc|cv2|کد امنیتی|کد cvv|cvv2/;
  const PIN_HINT = /رمز دوم|رمز اینترنتی|رمز پویا|second password|pin2|pin\b|password|رمز/;
  const HOLDER_HINT = /cc-name|cardholder|card-holder|holder|صاحب|نام دارنده/;
  function looksLikeCardNumber(element) {
    if (CARD_NUMBER_HINT.test(fieldHint(element))) return true;
    const max = Number(element.maxLength || 0);
    if (max !== 16 && max !== 19) return false;
    if (/cvv|cvc|csc|رمز|otp|code/.test(fieldHint(element))) return false;
    return element.inputMode === "numeric" || element.type === "tel" || element.type === "text";
  }
  function splitCardBoxes(root) {
    const inputs = Array.prototype.slice.call((root || document).querySelectorAll("input")).filter(function (element) {
      return isVisible(element) && Number(element.maxLength || 0) === 4 && !element.type.match(/password|hidden/i);
    });
    const hinted = inputs.filter(function (element) { return /card|شماره|pan/.test(fieldHint(element)); });
    if (hinted.length === 4) return hinted;
    if (inputs.length >= 4 && inputs.length <= 6) {
      const group = inputs.slice(0, 4);
      const cvv = inputs.slice(4).some(function (element) {
        return CVV_HINT.test(fieldHint(element)) || Number(element.maxLength || 0) === 4;
      });
      if (cvv) return group;
    }
    return null;
  }
  function findCardForms(root) {
    const scope = root || document;
    const forms = [];
    const split = splitCardBoxes(scope);
    if (split) {
      const host = split[0].form || document;
      forms.push(companionsFor(host, null, split));
      return forms;
    }
    Array.prototype.slice.call(scope.querySelectorAll("input"))
      .filter(function (element) { return isVisible(element) && looksLikeCardNumber(element); })
      .forEach(function (element) { forms.push(companionsFor(element.form || document, element, null)); });
    return forms;
  }
  function companionsFor(scope, number, split) {
    const form = { number: number, split: split, expiry: null, month: null, year: null, cvv2: null, pin2: null, holder: null };
    const boxes = Array.prototype.slice.call(scope.querySelectorAll("input, select")).filter(isVisible);
    boxes.forEach(function (element) {
      if (element === number || (split && split.indexOf(element) >= 0)) return;
      const hint = fieldHint(element);
      const isSelect = element.tagName === "SELECT";
      if (isSelect && MONTH_HINT.test(hint) && !form.month) { form.month = element; return; }
      if (isSelect && YEAR_HINT.test(hint) && !form.year) { form.year = element; return; }
      if (CVV_HINT.test(hint) && !form.cvv2) { form.cvv2 = element; return; }
      if (element.type === "password" || PIN_HINT.test(hint)) {
        if (!form.pin2 && !CVV_HINT.test(hint)) form.pin2 = element;
        return;
      }
      if (HOLDER_HINT.test(hint) && !form.holder) { form.holder = element; return; }
      if (EXPIRY_HINT.test(hint) && !form.expiry && !MONTH_HINT.test(hint) && !YEAR_HINT.test(hint)) form.expiry = element;
    });
    return form;
  }
  function setSelect(select, want) {
    if (!select || !want) return false;
    const digits = String(want).replace(/[۰-۹]/g, function (digit) { return String("۰۱۲۳۴۵۶۷۸۹".indexOf(digit)); });
    const target = digits.replace(/^0(?=\d)/, "");
    let match = null;
    for (const option of Array.prototype.slice.call(select.options)) {
      const value = String(option.value || "").trim();
      const label = String(option.textContent || "").trim();
      if (value === digits || label === digits || value === target || label === target) { match = option; break; }
      if (!match && (value.replace(/^0(?=\d)/, "") === target || label.replace(/^0(?=\d)/, "") === target)) match = option;
    }
    if (!match) return false;
    select.value = match.value;
    select.dispatchEvent(new Event("input", { bubbles: true }));
    select.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  }
  function setValue(field, value) {
    if (!field || value === undefined || value === null || value === "") return false;
    const descriptor = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value");
    const setter = descriptor && descriptor.set;
    if (setter) setter.call(field, String(value)); else field.value = String(value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
    field.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  }
  function fillCardFields(form, card) {
    const filled = [];
    const number = String((card && card.number) || "");
    if (form.split && number) {
      const groups = number.match(/.{1,4}/g) || [];
      groups.slice(0, 4).forEach(function (chunk, index) { if (setValue(form.split[index], chunk)) filled.push("number" + index); });
    } else if (setValue(form.number, number)) filled.push("number");
    const expiry = String((card && card.expiry) || "").trim();
    const parts = expiry.split(/[\/\-\s]+/).filter(Boolean);
    if (form.expiry && expiry && setValue(form.expiry, expiry)) filled.push("expiry");
    if (form.month && parts[0] && setSelect(form.month, parts[0])) filled.push("month");
    if (form.year && parts[1] && setSelect(form.year, parts[1])) filled.push("year");
    if (card && card.cvv2 && setValue(form.cvv2, card.cvv2)) filled.push("cvv2");
    if (card && card.pin2 && setValue(form.pin2, card.pin2)) filled.push("pin2");
    if (card && card.holder && setValue(form.holder, card.holder)) filled.push("holder");
    return filled;
  }
  function findLoginForms(root) {
    const passwords = passwordFields(root);
    const forms = passwords.map(function (password) {
      return { password: password, username: usernameFieldFor(password, root), otp: otpFieldFor(password, root) };
    });
    const paired = new Set(forms.map(function (form) { return form.username; }));
    usernameOnlyFields(root).forEach(function (field) {
      if (paired.has(field)) return;
      forms.push({ password: null, username: field, otp: null });
    });
    const codePaired = new Set(forms.map(function (form) { return form.otp; }));
    otpOnlyFields(root).forEach(function (field) {
      if (codePaired.has(field)) return;
      forms.push({ password: null, username: null, otp: field });
    });
    try {
      const cardFields = new Set();
      findCardForms(document).forEach(function (form) {
        [form.number, form.expiry, form.month, form.year, form.cvv2, form.pin2, form.holder]
          .concat(form.split || []).filter(Boolean).forEach(function (element) { cardFields.add(element); });
      });
      return forms.filter(function (form) {
        if (form.password) return !cardFields.has(form.password);
        return !(cardFields.has(form.username) || cardFields.has(form.otp));
      });
    } catch (error) { return forms; }
  }
  const state = { host: window.location.hostname, forms: [], icons: new Map(), cardForms: [], cardIcons: new Map(), busy: false };
  let panelElement = null;
  let sweepTimer = 0;
  let pending = false;
  let retries = 0;
  function placeIcon(icon, field) {
    if (!field || !field.isConnected) { icon.hidden = true; return false; }
    const rect = field.getBoundingClientRect();
    if (rect.width < 8 || rect.height < 8) { icon.hidden = true; return false; }
    const size = 22;
    const top = Math.max(0, Math.min(window.innerHeight - size, rect.top + (rect.height - size) / 2));
    const left = Math.max(0, Math.min(window.innerWidth - size - 2, rect.right - size - 4));
    icon.style.top = top + "px";
    icon.style.left = left + "px";
    icon.hidden = false;
    return true;
  }
  function reposition() {
    state.icons.forEach(function (icon, field) { placeIcon(icon, field); });
    if (panelElement && panelElement.anchor && panelElement.anchor.isConnected) positionPanel(panelElement, panelElement.anchor);
  }
  function positionPanel(panel, anchor) {
    const rect = anchor.getBoundingClientRect();
    const width = panel.element.offsetWidth || 260;
    const height = panel.element.offsetHeight || 160;
    let left = Math.min(window.innerWidth - width - 8, Math.max(8, rect.right - width));
    let top = rect.bottom + 6;
    if (top + height > window.innerHeight - 8) top = Math.max(8, rect.top - height - 6);
    panel.element.style.left = left + "px";
    panel.element.style.top = top + "px";
  }
  function closePanel() {
    if (!panelElement) return;
    if (panelElement.element.parentNode) panelElement.element.parentNode.removeChild(panelElement.element);
    panelElement = null;
  }
  async function openPanel(field) {
    closePanel();
    const shadow = ensureRoot();
    const element = document.createElement("div");
    element.className = "panel";
    const head = document.createElement("div");
    head.className = "head";
    head.textContent = TEXT.title + " — " + (field.form && field.form.getAttribute("name") ? field.form.getAttribute("name") : state.host);
    element.appendChild(head);
    const list = document.createElement("div");
    element.appendChild(list);
    shadow.appendChild(element);
    panelElement = { element: element, anchor: field, list: list };
    positionPanel(panelElement, field);
    const message = document.createElement("div");
    message.className = "msg";
    message.textContent = "…";
    list.appendChild(message);
    let response = null;
    try { response = await svCall("match", { host: state.host }); }
    catch (error) { response = { ok: false, error: { text: TEXT.offline } }; }
    list.textContent = "";
    if (!response || !response.ok) {
      const failure = document.createElement("div");
      failure.className = "msg";
      failure.textContent = etext(response, TEXT.unknown);
      list.appendChild(failure);
      addCloseRow(list);
      return;
    }
    const candidates = response.candidates || [];
    if (!candidates.length) {
      const empty = document.createElement("div");
      empty.className = "msg";
      empty.textContent = TEXT.empty;
      list.appendChild(empty);
      addCloseRow(list);
      return;
    }
    head.textContent = TEXT.title + " — " + response.host + " (" + candidates.length + ")";
    candidates.forEach(function (candidate) { list.appendChild(candidateRow(candidate, field)); });
    addCloseRow(list);
    positionPanel(panelElement, field);
  }
  function candidateRow(candidate, field) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "item";
    const title = document.createElement("span");
    title.className = "t";
    title.dir = "auto";
    title.textContent = candidate.title || candidate.site || candidate.path;
    const score = document.createElement("span");
    score.className = "s";
    score.textContent = candidate.has_password ? "" : "(بدون گذرواژه)";
    title.appendChild(score);
    button.appendChild(title);
    if (candidate.username) {
      const username = document.createElement("span");
      username.className = "u";
      username.textContent = candidate.username;
      button.appendChild(username);
    }
    button.addEventListener("click", function (event) { event.preventDefault(); event.stopPropagation(); fillFrom(candidate, field); });
    return button;
  }
  function addCloseRow(container) {
    const row = document.createElement("div");
    row.className = "row";
    const openVault = document.createElement("button");
    openVault.type = "button";
    openVault.className = "ghost";
    openVault.textContent = SAVE_TEXT.openVault;
    openVault.addEventListener("click", function (event) {
      event.stopPropagation();
      svCall("open_vault", {}).catch(function () {});
    });
    row.appendChild(openVault);
    const close = document.createElement("button");
    close.type = "button";
    close.className = "ghost";
    close.textContent = TEXT.close;
    close.addEventListener("click", function (event) { event.stopPropagation(); closePanel(); });
    row.appendChild(close);
    container.appendChild(row);
  }
  let lastFill = null;
  async function fillFrom(candidate, field) {
    if (state.busy) return { ok: false, reason: "busy", text: TEXT.unknown };
    state.busy = true;
    let response = null;
    try { response = await svCall("reveal", { path: candidate.path, host: state.host }); }
    catch (error) { response = { ok: false, error: { text: TEXT.offline } }; }
    state.busy = false;
    if (!response || !response.ok) {
      if (panelElement) {
        const failure = document.createElement("div");
        failure.className = "msg";
        failure.textContent = etext(response, TEXT.unknown);
        panelElement.list.appendChild(failure);
      }
      return { ok: false, reason: "vault", text: etext(response, TEXT.unknown) };
    }
    const form = state.forms.find(function (item) {
      return item.password === field || item.username === field || item.otp === field;
    }) || { password: null, username: null, otp: null };
    const entry = response.fields || {};
    const filledUsername = setValue(form.username || (form.password ? usernameFieldFor(form.password) : null), entry.username);
    const filledPassword = setValue(form.password, entry.password);
    let filledOtp = false;
    if (response.totp && response.totp.code) {
      const otpTarget = form.otp || (form.password ? otpFieldFor(form.password) : null);
      filledOtp = setValue(otpTarget, response.totp.code);
    }
    closePanel();
    lastFill = { username: String(entry.username || ""), password: String(entry.password || "") };
    showToast(filledUsername || filledPassword ? TEXT.filled : TEXT.filledPartial);
    if (filledOtp) showToast(TEXT.otpFilled, "ok");
    const parts = [];
    if (filledUsername) parts.push("username");
    if (filledPassword) parts.push("password");
    if (filledOtp) parts.push("otp");
    return {
      ok: true,
      filled: parts.join("+") || "none",
      reason: parts.length ? "" : "nothing_to_fill",
      text: parts.length ? "" : TEXT.filledPartial
    };
  }
  async function openCardPanel(field) {
    closePanel();
    const shadow = ensureRoot();
    const element = document.createElement("div");
    element.className = "panel";
    const head = document.createElement("div");
    head.className = "head";
    head.textContent = TEXT.cardTitle;
    element.appendChild(head);
    const list = document.createElement("div");
    element.appendChild(list);
    shadow.appendChild(element);
    panelElement = { element: element, anchor: field, list: list };
    positionPanel(panelElement, field);
    const message = document.createElement("div");
    message.className = "msg";
    message.textContent = "…";
    list.appendChild(message);
    let response = null;
    try { response = await svCall("cards", {}); }
    catch (error) { response = { ok: false, error: { text: TEXT.offline } }; }
    list.textContent = "";
    if (!response || !response.ok) {
      const failure = document.createElement("div");
      failure.className = "msg";
      failure.textContent = etext(response, TEXT.unknown);
      list.appendChild(failure);
      addCloseRow(list);
      return;
    }
    const cards = response.cards || [];
    if (!cards.length) {
      const empty = document.createElement("div");
      empty.className = "msg";
      empty.textContent = TEXT.cardEmpty;
      list.appendChild(empty);
      addCloseRow(list);
      return;
    }
    head.textContent = TEXT.cardTitle + " (" + cards.length + ")";
    cards.forEach(function (card) { list.appendChild(cardRow(card, field)); });
    addCloseRow(list);
    positionPanel(panelElement, field);
  }
  function cardRow(card, field) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "item";
    const title = document.createElement("span");
    title.className = "t";
    title.dir = "auto";
    title.textContent = card.title || card.bank || card.path;
    const tag = document.createElement("span");
    tag.className = "s";
    tag.textContent = (card.last4 ? "•••• " + card.last4 : "") + (card.has_cvv2 ? "" : " (بدون CVV2)");
    title.appendChild(tag);
    button.appendChild(title);
    if (card.holder) {
      const holder = document.createElement("span");
      holder.className = "u";
      holder.dir = "auto";
      holder.textContent = card.holder;
      button.appendChild(holder);
    }
    button.addEventListener("click", function (event) { event.preventDefault(); event.stopPropagation(); fillCardFrom(card, field); });
    return button;
  }
  async function fillCardFrom(card, field) {
    if (state.busy) return { ok: false };
    state.busy = true;
    let response = null;
    try { response = await svCall("reveal_card", { path: card.path }); }
    catch (error) { response = { ok: false, error: { text: TEXT.offline } }; }
    state.busy = false;
    if (!response || !response.ok) {
      if (panelElement) {
        const failure = document.createElement("div");
        failure.className = "msg";
        failure.textContent = etext(response, TEXT.unknown);
        panelElement.list.appendChild(failure);
      }
      return { ok: false };
    }
    const form = state.cardForms.find(function (item) {
      return item.number === field || (item.split && item.split.indexOf(field) >= 0);
    });
    const filled = form ? fillCardFields(form, response.fields || {}) : [];
    closePanel();
    showToast(filled.length ? TEXT.cardFilled : TEXT.cardPartial, filled.length ? "ok" : "");
    return { ok: true, filled: filled.length };
  }
  function showToast(message, kind) {
    const shadow = ensureRoot();
    const toast = document.createElement("div");
    toast.className = "panel";
    toast.style.position = "fixed";
    toast.style.bottom = "16px";
    toast.style.right = "16px";
    toast.style.left = "auto";
    toast.style.top = "auto";
    toast.style.minWidth = "0";
    const line = document.createElement("div");
    line.className = "msg" + (kind === "ok" ? " ok" : "");
    line.style.color = kind === "ok" ? "#86fca5" : "#e5e7eb";
    line.textContent = message;
    toast.appendChild(line);
    shadow.appendChild(toast);
    window.setTimeout(function () { if (toast.parentNode) toast.parentNode.removeChild(toast); }, 3200);
  }
  const SAVE_TEXT = {
    title: "گاوصندوق امن",
    save: "ذخیره در گاوصندوق",
    update: "به‌روزرسانی گذرواژه",
    later: "الان نه",
    never: "هرگز برای این سایت",
    fresh: "نام کاربری و گذرواژهٔ این ورود در گاوصندوق ذخیره شود؟",
    changed: "گذرواژهٔ این سایت عوض شده؛ در گاوصندوق به‌روز شود؟",
    saving: "در حال ذخیره…",
    openVault: "باز کردن گاوصندوق",
    saved: "در گاوصندوق ذخیره شد."
  };
  const FAILURE_TEXT = /(رمز عبور|گذرواژه|نام کاربری|ایمیل)[^.\n]{0,30}(اشتباه|نادرست|نامعتبر|منقضی)|incorrect|invalid|wrong (password|username|credentials)|login failed|authentication failed|try again|too many (attempts|tries)/i;
  let lastAttempt = null;
  const OUTCOME_DELAY_MS = 1500;
  let outcomeTimer = 0;
  let outcomeChecks = 0;
  let saveBar = null;
  function looksSignedIn() {
    const body = document.body;
    const text = body ? String(body.innerText || "").slice(0, 20000) : "";
    if (FAILURE_TEXT.test(text)) return false;
    if (passwordFields(document).some(function (field) { return Boolean(field.value); })) return false;
    return !findLoginForms(document).some(function (form) { return Boolean(form.password); });
  }
  async function announceOutcome() {
    let response = null;
    try { response = await svCall("login_outcome", {}); }
    catch (error) { response = null; }
    if (response && response.ok && response.prompt) showSaveBar(response.prompt);
    return response;
  }
  function captureSubmit() {
    const form = findLoginForms(document).filter(function (item) { return item.password && item.password.value; })[0];
    if (!form) return false;
    const username = form.username && form.username.value ? String(form.username.value) : "";
    const password = String(form.password.value);
    if (!password) return false;
    if (lastFill && lastFill.password === password && lastFill.username === username) return false;
    const now = Date.now();
    if (lastAttempt && lastAttempt.username === username && lastAttempt.password === password && now - lastAttempt.at < 5000) return false;
    lastAttempt = { username: username, password: password, title: String(document.title || "").slice(0, 200), url: location.href, at: now };
    svCall("login_attempt", {
      username: username,
      password: password,
      title: lastAttempt.title,
      url: lastAttempt.url
    });
    outcomeChecks = 0;
    window.clearTimeout(outcomeTimer);
    outcomeTimer = window.setTimeout(checkAfterSubmit, OUTCOME_DELAY_MS);
    return true;
  }
  function checkAfterSubmit() {
    if (looksSignedIn()) { announceOutcome(); return; }
    outcomeChecks += 1;
    if (outcomeChecks < 8) outcomeTimer = window.setTimeout(checkAfterSubmit, 900);
  }
  function closeSaveBar() {
    if (saveBar && saveBar.parentNode) saveBar.parentNode.removeChild(saveBar);
    saveBar = null;
  }
  function barButton(label, className, onClick) {
    const element = document.createElement("button");
    element.type = "button";
    element.className = className;
    element.textContent = label;
    element.addEventListener("click", function (event) { event.preventDefault(); event.stopPropagation(); onClick(); });
    return element;
  }
  function showSaveBar(prompt) {
    closeSaveBar();
    const shadow = ensureRoot();
    const bar = document.createElement("div");
    bar.className = "save";
    const head = document.createElement("div");
    head.className = "save-head";
    head.textContent = SAVE_TEXT.title;
    const message = document.createElement("div");
    message.className = "save-text";
    message.textContent = prompt.kind === "locked" ? prompt.text || "گاوصندوق امن قفل است." :
      prompt.kind === "changed" ? SAVE_TEXT.changed : SAVE_TEXT.fresh;
    const meta = document.createElement("div");
    meta.className = "save-meta";
    meta.textContent = [prompt.username, prompt.title && prompt.title !== prompt.host ? prompt.title : ""].filter(Boolean).join(" · ");
    if (!meta.textContent) meta.hidden = true;
    const row = document.createElement("div");
    row.className = "save-row";
    if (prompt.kind === "locked") {
      row.appendChild(barButton(SAVE_TEXT.openVault, "save-primary", function () { svCall("open_vault", {}).catch(function () {}); closeSaveBar(); }));
      row.appendChild(barButton(SAVE_TEXT.later, "save-ghost", function () { dismissSave("later", prompt); }));
    } else {
      row.appendChild(barButton(prompt.kind === "changed" ? SAVE_TEXT.update : SAVE_TEXT.save, "save-primary", function () { saveCredential(prompt, row, message); }));
      row.appendChild(barButton(SAVE_TEXT.later, "save-ghost", function () { dismissSave("later", prompt); }));
      row.appendChild(barButton(SAVE_TEXT.never, "save-ghost", function () { dismissSave("never", prompt); }));
    }
    bar.appendChild(head);
    bar.appendChild(message);
    bar.appendChild(meta);
    bar.appendChild(row);
    shadow.appendChild(bar);
    saveBar = bar;
  }
  async function saveCredential(prompt, row, message) {
    row.textContent = "";
    message.className = "save-text";
    message.textContent = SAVE_TEXT.saving;
    let response = null;
    try { response = await svCall("login_save", {}); }
    catch (error) { response = null; }
    if (response && response.ok) {
      message.textContent = SAVE_TEXT.saved;
      lastAttempt = null;
      window.setTimeout(closeSaveBar, 3200);
      return;
    }
    const failure = response && response.error ? response.error : null;
    message.className = "save-text err";
    message.textContent = (failure && (failure.text || failure.message)) || TEXT.offline;
    window.setTimeout(closeSaveBar, 4000);
  }
  function dismissSave(mode, prompt) {
    svCall("login_dismiss", { mode: mode }).catch(function () {});
    lastAttempt = null;
    closeSaveBar();
  }
  function sweep() {
    pending = false;
    if (!document.body) return;
    const forms = findLoginForms(document);
    state.forms = forms;
    if (!forms.length && retries < 10) {
      retries += 1;
      window.clearTimeout(sweepTimer);
      sweepTimer = window.setTimeout(sweep, 400);
    } else if (forms.length) {
      retries = 0;
    }
    const seen = new Set();
    const shadow = forms.length ? ensureRoot() : null;
    forms.forEach(function (form) {
      const anchor = form.username && !form.password ? form.username : form.password || form.username || form.otp;
      if (!anchor) return;
      seen.add(anchor);
      let icon = state.icons.get(anchor);
      if (!icon) {
        icon = document.createElement("button");
        icon.type = "button";
        icon.className = "icon";
        icon.title = TEXT.fill;
        icon.setAttribute("aria-label", TEXT.fill);
        icon.appendChild(buildShieldIcon());
        icon.addEventListener("click", function (event) { event.preventDefault(); event.stopPropagation(); openPanel(anchor); });
        shadow.appendChild(icon);
        state.icons.set(anchor, icon);
      }
      placeIcon(icon, anchor);
    });
    state.icons.forEach(function (icon, field) {
      if (seen.has(field) && field.isConnected) return;
      if (icon.parentNode) icon.parentNode.removeChild(icon);
      state.icons.delete(field);
    });
    const cardForms = findCardForms(document);
    state.cardForms = cardForms;
    if (cardForms.length) ensureRoot();
    const seenCards = new Set();
    cardForms.forEach(function (form) {
      const anchor = (form.split && form.split[0]) || form.number;
      if (!anchor) return;
      seenCards.add(anchor);
      let icon = state.cardIcons.get(anchor);
      if (!icon) {
        icon = document.createElement("button");
        icon.type = "button";
        icon.className = "icon";
        icon.title = TEXT.cardFill;
        icon.setAttribute("aria-label", TEXT.cardFill);
        icon.appendChild(buildShieldIcon());
        icon.addEventListener("click", function (event) { event.preventDefault(); event.stopPropagation(); openCardPanel(anchor); });
        ensureRoot().appendChild(icon);
        state.cardIcons.set(anchor, icon);
      }
      placeIcon(icon, anchor);
    });
    state.cardIcons.forEach(function (icon, field) {
      if (seenCards.has(field) && field.isConnected) return;
      if (icon.parentNode) icon.parentNode.removeChild(icon);
      state.cardIcons.delete(field);
    });
  }
  function scheduleSweep() {
    if (pending) return;
    pending = true;
    window.requestAnimationFrame(function () { window.setTimeout(sweep, 60); });
  }
  function initCred() {
    if (!document.body) { document.addEventListener("DOMContentLoaded", initCred); return; }
    if (window.__svCredInit) return;
    window.__svCredInit = true;
    if (!findLoginForms(document).length && looksSignedIn()) announceOutcome();
    sweep();
    const observer = new MutationObserver(function () { scheduleSweep(); });
    observer.observe(document.documentElement, {
      childList: true, subtree: true, attributes: true,
      attributeFilter: ["style", "class", "hidden", "type", "autocomplete", "disabled", "readonly"]
    });
    window.addEventListener("scroll", reposition, { passive: true, capture: true });
    window.addEventListener("resize", reposition, { passive: true });
    document.addEventListener("click", function (event) {
      if (panelElement && !event.composedPath().includes(ensureRoot().host)) closePanel();
    }, true);
    document.addEventListener("keydown", function (event) { if (event.key === "Escape") closePanel(); });
    document.addEventListener("submit", function () { captureSubmit(); }, true);
    document.addEventListener("keydown", function (event) {
      if (event.key === "Enter" && event.target && event.target.type === "password") captureSubmit();
    }, true);
    document.addEventListener("click", function (event) {
      const path = event.composedPath ? event.composedPath() : [];
      for (let index = 0; index < path.length; index += 1) {
        const node = path[index];
        if (!node || node.nodeType !== 1) continue;
        if (node.tagName === "BUTTON" && String(node.type || "").toLowerCase() === "submit") { captureSubmit(); return; }
      }
    }, true);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initCred);
  else initCred();
"##;

const VAULT_NOTE_JS: &str = r##"
  const NOTE_TEXT = {
    save: "ذخیره در گاوصندوق",
    unavailable: "این نسخهٔ گاوصندوق این قابلیت را ندارد.",
    locked: "گاوصندوق قفل است؛ در برنامه بازش کن.",
    offline: "ارتباط با گاوصندوق برقرار نشد."
  };
  let notePill = null;
  let noteSelTimer = 0;
  function noteToast(message) {
    const shadow = ensureRoot();
    const box = document.createElement("div");
    box.className = "sv-toast";
    box.textContent = message;
    shadow.appendChild(box);
    window.setTimeout(function () { if (box.parentNode) box.parentNode.removeChild(box); }, 3200);
  }
  function hideNotePill() {
    if (notePill && notePill.parentNode) notePill.parentNode.removeChild(notePill);
    notePill = null;
  }
  function selectionInsideForm(sel) {
    const node = sel && sel.anchorNode;
    const el = node && (node.nodeType === 1 ? node : node.parentElement);
    return !!(el && el.closest && el.closest("input,textarea,[contenteditable='true'],[contenteditable='']"));
  }
  function showNotePill(text, rect) {
    hideNotePill();
    const shadow = ensureRoot();
    const pill = document.createElement("button");
    pill.type = "button";
    pill.className = "sv-pill";
    pill.appendChild(buildShieldIcon());
    const label = document.createElement("span");
    label.textContent = NOTE_TEXT.save;
    pill.appendChild(label);
    pill.style.left = "0px";
    pill.style.top = "0px";
    pill.style.visibility = "hidden";
    pill._svText = text;
    pill.addEventListener("mousedown", function (event) { event.preventDefault(); event.stopPropagation(); });
    pill.addEventListener("click", async function (event) {
      event.preventDefault();
      event.stopPropagation();
      const selected = pill._svText || "";
      hideNotePill();
      const probe = await svCall("note_folders", {});
      if (!probe || !probe.ok) {
        const code = probe && probe.error && probe.error.code;
        let message = NOTE_TEXT.offline;
        if (code === "NOTE_UNAVAILABLE") message = NOTE_TEXT.unavailable;
        else if (code === "VAULT_LOCKED") message = NOTE_TEXT.locked;
        else if (code === "VAULT_NOT_RUNNING") message = NOTE_TEXT.offline;
        else if (probe && probe.error) message = probe.error.text || probe.error.message || NOTE_TEXT.offline;
        noteToast(message);
        return;
      }
      const response = await svCall("note_open", { text: selected, title: String(document.title || ""), url: location.href });
      if (response && !response.ok) {
        const code = response.error && response.error.code;
        noteToast(code === "NOTE_UNAVAILABLE" ? NOTE_TEXT.unavailable : ((response.error && (response.error.text || response.error.message)) || NOTE_TEXT.offline));
      }
    });
    shadow.appendChild(pill);
    const width = pill.offsetWidth || 150;
    const height = pill.offsetHeight || 28;
    let left = rect.left + rect.width / 2 - width / 2;
    left = Math.max(4, Math.min(window.innerWidth - width - 4, left));
    let top = rect.top - height - 8;
    if (top < 4) top = Math.min(window.innerHeight - height - 4, rect.bottom + 8);
    top = Math.max(4, top);
    pill.style.left = left + "px";
    pill.style.top = top + "px";
    pill.style.visibility = "visible";
    notePill = pill;
  }
  function updateNotePill() {
    const sel = window.getSelection ? window.getSelection() : null;
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) { hideNotePill(); return; }
    const text = String(sel.toString() || "").trim();
    if (text.length < 2 || selectionInsideForm(sel)) { hideNotePill(); return; }
    let rect = null;
    try { rect = sel.getRangeAt(0).getBoundingClientRect(); } catch (error) { rect = null; }
    if (!rect || (rect.width === 0 && rect.height === 0)) { hideNotePill(); return; }
    showNotePill(text, rect);
  }
  window.addEventListener("mouseup", function () { window.setTimeout(updateNotePill, 0); }, true);
  document.addEventListener("selectionchange", function () {
    window.clearTimeout(noteSelTimer);
    noteSelTimer = window.setTimeout(updateNotePill, 180);
  });
  window.addEventListener("scroll", hideNotePill, true);
  window.addEventListener("resize", hideNotePill);
  document.addEventListener("mousedown", function (event) {
    if (notePill && !event.composedPath().includes(ensureRoot().host)) hideNotePill();
  }, true);
  document.addEventListener("keydown", function (event) { if (event.key === "Escape") hideNotePill(); }, true);
"##;

fn vault_script(vault_enabled: bool, vault_notes: bool) -> String {
    let mut style = String::new();
    if vault_enabled { style.push_str(VAULT_CRED_STYLE); }
    if vault_notes {
        if !style.is_empty() { style.push('\n'); }
        style.push_str(VAULT_NOTE_STYLE);
    }
    let mut js = String::new();
    js.push_str("(function(){\n  if (window.__svInit) return;\n  window.__svInit = true;\n");
    js.push_str(&format!(
        "  const STYLE = {};\n",
        serde_json::to_string(&style).unwrap_or_else(|_| "\"\"".into())
    ));
    js.push_str(VAULT_CORE_JS);
    if vault_enabled { js.push_str(VAULT_CRED_JS); }
    if vault_notes { js.push_str(VAULT_NOTE_JS); }
    js.push_str("\n})();");
    js
}

/// Scale a favicon image surface down to at most `max_dim` on its longest edge and PNG-encode it.
fn downscale_icon_image_png(mapped: &cairo::ImageSurface, max_dim: i32) -> Option<Vec<u8>> {
    let (w, h) = (mapped.width(), mapped.height());
    if w <= 0 || h <= 0 {
        return None;
    }
    let mut png = Vec::new();
    if w <= max_dim && h <= max_dim {
        mapped.write_to_png(&mut png).ok()?;
        return Some(png);
    }
    let scale = (max_dim as f64 / w.max(h) as f64).min(1.0);
    let tw = ((w as f64) * scale).round().max(1.0) as i32;
    let th = ((h as f64) * scale).round().max(1.0) as i32;
    let target = cairo::ImageSurface::create(cairo::Format::ARgb32, tw, th).ok()?;
    let ctx = cairo::Context::new(&target).ok()?;
    ctx.scale(tw as f64 / w as f64, th as f64 / h as f64);
    ctx.set_source_surface(mapped, 0.0, 0.0).ok()?;
    ctx.source().set_filter(cairo::Filter::Best);
    ctx.paint().ok()?;
    target.write_to_png(&mut png).ok()?;
    Some(png)
}

/// A favicon surface as a compact (max 32x32) PNG data URL for the tab strip.
fn surface_png_data_url(surface: &cairo::Surface) -> String {
    let png = match surface.map_to_image(None) {
        Ok(mapped) => downscale_icon_image_png(&mapped, FAVICON_MAX_PX),
        Err(_) => None,
    }
    .or_else(|| {
        let mut buf = Vec::new();
        surface.write_to_png(&mut buf).ok()?;
        Some(buf)
    });
    let Some(png) = png else { return String::new(); };
    format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(&png))
}

/// Compact an oversized base64 PNG favicon data URL down to max 32x32.
fn compact_oversized_favicon_data_url(data: &str) -> Option<String> {
    const PREFIX: &str = "data:image/png;base64,";
    if data.len() <= 8192 || !data.starts_with(PREFIX) {
        return None;
    }
    let raw = base64::engine::general_purpose::STANDARD.decode(&data[PREFIX.len()..]).ok()?;
    let mut cursor = std::io::Cursor::new(raw);
    let img = cairo::ImageSurface::create_from_png(&mut cursor).ok()?;
    let png = downscale_icon_image_png(&img, FAVICON_MAX_PX)?;
    let out = format!("{PREFIX}{}", base64::engine::general_purpose::STANDARD.encode(&png));
    if out.len() < data.len() { Some(out) } else { None }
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

// ---------- browser containers (Firefox-style cookie/storage isolation) ----------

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
/// Errors: "empty" | "too_long" | "duplicate" | "too_many". Pure.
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

// ---------- browser sessions (named, color-coded tab workspaces) ----------

const SESSION_COLORS: [&str; 8] = ["blue", "purple", "pink", "red", "orange", "yellow", "green", "teal"];
const SESSION_NAME_MAX: usize = 40;
const SESSION_MAX: usize = 32;

fn default_session() -> PvSession {
    PvSession {
        id: 1,
        name: String::new(),
        color: "blue".to_string(),
        active_tab: 0,
        project_id: String::new(),
    }
}

fn is_default_session_id(sid: u64, list: &[PvSession]) -> bool {
    if list.iter().any(|s| s.id == 1) {
        sid == 1
    } else {
        list.first().map(|s| s.id == sid).unwrap_or(false)
    }
}

fn is_blank_new_tab_info(kind: &str, url: &str) -> bool {
    let u = url.trim();
    kind == "web" && (u.is_empty() || u.eq_ignore_ascii_case("about:blank"))
}

fn session_color(color: &str) -> String {
    if SESSION_COLORS.contains(&color) { color.to_string() } else { "blue".to_string() }
}

fn hue_to_session_color(hue: f64) -> String {
    let h = ((hue % 360.0) + 360.0) % 360.0;
    let name = if h >= 345.0 || h < 18.0 {
        "red"
    } else if h < 42.0 {
        "orange"
    } else if h < 70.0 {
        "yellow"
    } else if h < 158.0 {
        "green"
    } else if h < 198.0 {
        "teal"
    } else if h < 252.0 {
        "blue"
    } else if h < 300.0 {
        "purple"
    } else {
        "pink"
    };
    name.to_string()
}

fn rgb_to_hue(r: f64, g: f64, b: f64) -> Option<f64> {
    let max = r.max(g).max(b);
    let min = r.min(g).min(b);
    let d = max - min;
    if d < 1e-6 { return None; }
    let h = if (max - r).abs() < 1e-6 {
        ((g - b) / d) % 6.0
    } else if (max - g).abs() < 1e-6 {
        (b - r) / d + 2.0
    } else {
        (r - g) / d + 4.0
    };
    Some(((h * 60.0) + 360.0) % 360.0)
}

fn session_color_from_hint(hint: &str) -> Option<String> {
    let s = hint.trim().to_ascii_lowercase();
    if s.is_empty() { return None; }
    if SESSION_COLORS.contains(&s.as_str()) {
        return Some(s);
    }
    if let Some(rest) = s.strip_prefix("hsl(") {
        let num_str: String = rest
            .chars()
            .skip_while(|c| c.is_whitespace())
            .take_while(|c| c.is_ascii_digit() || *c == '.' || *c == '-')
            .collect();
        if let Ok(h) = num_str.parse::<f64>() {
            return Some(hue_to_session_color(h));
        }
    }
    if let Some(hex) = s.strip_prefix('#') {
        if hex.len() == 6 && hex.chars().all(|c| c.is_ascii_hexdigit()) {
            let r = u8::from_str_radix(&hex[0..2], 16).ok()? as f64 / 255.0;
            let g = u8::from_str_radix(&hex[2..4], 16).ok()? as f64 / 255.0;
            let b = u8::from_str_radix(&hex[4..6], 16).ok()? as f64 / 255.0;
            return rgb_to_hue(r, g, b).map(hue_to_session_color);
        }
    }
    None
}

fn session_next_color(list: &[PvSession]) -> String {
    for c in SESSION_COLORS {
        if !list.iter().any(|s| s.color == c) {
            return c.to_string();
        }
    }
    SESSION_COLORS[list.len() % SESSION_COLORS.len()].to_string()
}

fn session_name_clean(name: &str) -> String {
    name.trim().chars().take(SESSION_NAME_MAX).collect()
}

fn session_validate(name: &str, color: &str, editing_id: u64, list: &[PvSession]) -> Result<(String, String), &'static str> {
    let name = name.trim();
    if name.is_empty() { return Err("empty"); }
    if name.chars().count() > SESSION_NAME_MAX { return Err("too_long"); }
    let lower = name.to_lowercase();
    if list.iter().any(|s| s.id != editing_id && !s.name.is_empty() && s.name.to_lowercase() == lower) {
        return Err("duplicate");
    }
    Ok((name.to_string(), session_color(color)))
}

fn resolve_session_ref(raw: &str, list: &[PvSession]) -> Option<u64> {
    let s = raw.trim();
    if s.is_empty() { return None; }
    if let Ok(n) = s.parse::<u64>() {
        return list.iter().find(|x| x.id == n).map(|x| x.id);
    }
    let lower = s.to_lowercase();
    if let Some(found) = list.iter().find(|x| !x.name.is_empty() && x.name.to_lowercase() == lower) {
        return Some(found.id);
    }
    if matches!(lower.as_str(), "default" | "general" | "عمومی" | "اصلی" | "پیش‌فرض") {
        return list.iter().find(|x| x.name.is_empty()).or_else(|| list.first()).map(|x| x.id);
    }
    None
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
    s.groups.retain(|g| s.tabs.iter().any(|t| t.session == g.session && t.group == g.id));
    let valid: Vec<(u64, u64)> = s.groups.iter().map(|g| (g.id, g.session)).collect();
    for t in s.tabs.iter_mut() {
        if t.group != 0 && !valid.contains(&(t.group, t.session)) {
            t.group = 0;
        }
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
/// tab id of the group. Private tabs are collected only; blank web tabs are saved with
/// an empty url so they come back as empty tabs instead of disappearing.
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
fn save_thumbnail(wv: &HqWebView, url: &str) {
    let path = thumb_path(url);
    if let Ok(md) = std::fs::metadata(&path) {
        if let Ok(age) = md.modified().and_then(|t| t.elapsed().map_err(|_| std::io::Error::other("clock"))) {
            if age < Duration::from_secs(21_600) {
                return;
            }
        }
    }
    let Some(png) = wv.snapshot_png(320) else { return; };
    std::thread::spawn(move || {
        if let Some(dir) = path.parent() { let _ = std::fs::create_dir_all(dir); }
        let tmp = path.with_extension("png.tmp");
        // Atomic replace so a half-written thumbnail never renders as a broken image.
        if std::fs::write(&tmp, png).is_ok() { let _ = std::fs::rename(tmp, path); }
    });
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

/// Panel search: every whitespace-separated token must appear in the title or the URL.
fn history_filter(entries: &[Value], query: &str) -> Vec<Value> {
    let tokens: Vec<String> = query.split_whitespace().map(|t| t.to_lowercase()).collect();
    if tokens.is_empty() { return entries.to_vec(); }
    entries.iter().filter(|e| {
        let hay = format!("{} {}", e["title"].as_str().unwrap_or(""), e["url"].as_str().unwrap_or("")).to_lowercase();
        tokens.iter().all(|t| hay.contains(t))
    }).cloned().collect()
}

/// One page of history for the history panel: newest first, 0-based `page`.
fn history_page(entries: &[Value], query: &str, page: usize, limit: usize) -> Value {
    let limit = limit.clamp(1, HISTORY_MAX);
    let hits = history_filter(entries, query);
    let start = page.saturating_mul(limit);
    let items: Vec<Value> = hits.iter().skip(start).take(limit).cloned().collect();
    json!({ "page": page, "limit": limit, "total": hits.len(), "items": items })
}

/// Drop the given URLs from history; returns how many entries went.
fn history_remove(entries: &mut Vec<Value>, urls: &[String]) -> usize {
    let before = entries.len();
    entries.retain(|e| !urls.iter().any(|u| e["url"].as_str() == Some(u.as_str())));
    before - entries.len()
}

/// JS call that answers the history panel with one page plus each item's cached favicon.
fn history_page_js(id: u64, query: &str, page: usize, limit: usize) -> String {
    let mut data = browser_db::history_page(query, page, limit);
    let favs = favicons_load();
    if let Some(items) = data["items"].as_array_mut() {
        for it in items {
            let u = it["url"].as_str().unwrap_or("");
            it["favicon"] = json!(favs.get(&url_host(u)).cloned().unwrap_or_default());
        }
    }
    format!("window.__pvHistoryPage && window.__pvHistoryPage({id}, {})",
        serde_json::to_string(&data).unwrap_or_else(|_| "null".into()))
}

fn favicons_path() -> PathBuf {
    home().join(".local/share/hermes-lite/favicons.json")
}

static FAVICONS_CACHE: OnceLock<Mutex<Option<HashMap<String, String>>>> = OnceLock::new();
static FAVICONS_WRITE_LOCK: OnceLock<Mutex<()>> = OnceLock::new();

/// Per-host favicon PNG data URLs — the WebKit favicon database is in-memory only, so the
/// history panel can only draw icons for hosts visited in this process unless we keep them.
fn favicons_load() -> HashMap<String, String> {
    let cache = FAVICONS_CACHE.get_or_init(|| Mutex::new(None));
    if let Some(m) = cache.lock().unwrap_or_else(|e| e.into_inner()).as_ref() {
        return m.clone();
    }
    let loaded = std::fs::read_to_string(favicons_path()).ok()
        .and_then(|s| serde_json::from_str::<HashMap<String, String>>(&s).ok())
        .unwrap_or_default();
    *cache.lock().unwrap_or_else(|e| e.into_inner()) = Some(loaded.clone());
    loaded
}

fn favicons_save(map: &HashMap<String, String>) {
    let cache = FAVICONS_CACHE.get_or_init(|| Mutex::new(None));
    *cache.lock().unwrap_or_else(|e| e.into_inner()) = Some(map.clone());
    let snap = map.clone();
    std::thread::spawn(move || {
        let wlock = FAVICONS_WRITE_LOCK.get_or_init(|| Mutex::new(()));
        let _g = wlock.lock().unwrap_or_else(|e| e.into_inner());
        let p = favicons_path();
        if let Some(dir) = p.parent() { let _ = std::fs::create_dir_all(dir); }
        if let Ok(s) = serde_json::to_string(&snap) {
            let tmp = p.with_extension("json.tmp");
            if std::fs::write(&tmp, s).is_ok() { let _ = std::fs::rename(tmp, p); }
        }
    });
}

fn favicon_store(url: &str, data: &str) {
    let host = url_host(url);
    if host.is_empty() || data.is_empty() { return; }
    let mut m = favicons_load();
    if m.get(&host).map(String::as_str) == Some(data) { return; }
    m.insert(host, data.to_string());
    favicons_save(&m);
}

fn favicon_lookup(url: &str) -> String {
    let host = url_host(url);
    if host.is_empty() { return String::new(); }
    let cache = FAVICONS_CACHE.get_or_init(|| Mutex::new(None));
    {
        let guard = cache.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(m) = guard.as_ref() {
            return m.get(&host).cloned().unwrap_or_default();
        }
    }
    let m = favicons_load();
    m.get(&host).cloned().unwrap_or_default()
}

/// Cached favicon for a URL's host (lowercase, `www.` stripped) from the on-disk map.
fn favicon_for(map: &HashMap<String, String>, url: &str) -> String {
    let host = url_host(url);
    if host.is_empty() { return String::new(); }
    map.get(&host).cloned().unwrap_or_default()
}

/// Chrome's page zoom ladder (factor 1.0 = 100%).
const PAGE_ZOOMS: [f64; 17] = [
    0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1.0, 1.1, 1.25, 1.5, 1.75, 2.0, 2.5, 3.0, 4.0, 5.0,
];

fn pagezoom_path() -> PathBuf {
    home().join(".local/share/hermes-lite/pagezoom.json")
}

static PAGEZOOM_CACHE: OnceLock<Mutex<Option<HashMap<String, f64>>>> = OnceLock::new();

/// Per-host page zoom factors (Chrome-style: each site remembers its zoom).
fn pagezoom_load() -> HashMap<String, f64> {
    let cache = PAGEZOOM_CACHE.get_or_init(|| Mutex::new(None));
    if let Some(m) = cache.lock().unwrap_or_else(|e| e.into_inner()).as_ref() {
        return m.clone();
    }
    let loaded = std::fs::read_to_string(pagezoom_path()).ok()
        .and_then(|s| serde_json::from_str::<HashMap<String, f64>>(&s).ok())
        .unwrap_or_default();
    *cache.lock().unwrap_or_else(|e| e.into_inner()) = Some(loaded.clone());
    loaded
}

fn pagezoom_save(map: &HashMap<String, f64>) {
    let cache = PAGEZOOM_CACHE.get_or_init(|| Mutex::new(None));
    *cache.lock().unwrap_or_else(|e| e.into_inner()) = Some(map.clone());
    let p = pagezoom_path();
    if let Some(dir) = p.parent() { let _ = std::fs::create_dir_all(dir); }
    if let Ok(s) = serde_json::to_string(map) {
        let tmp = p.with_extension("json.tmp");
        if std::fs::write(&tmp, s).is_ok() { let _ = std::fs::rename(tmp, p); }
    }
}

fn pagezoom_for_url(url: &str) -> f64 {
    let host = url_host(url);
    if host.is_empty() { return 1.0; }
    let cache = PAGEZOOM_CACHE.get_or_init(|| Mutex::new(None));
    {
        let guard = cache.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(m) = guard.as_ref() {
            return m.get(&host).copied().filter(|z| z.is_finite()).unwrap_or(1.0).clamp(0.25, 5.0);
        }
    }
    pagezoom_for(&pagezoom_load(), url)
}

fn pagezoom_for(map: &HashMap<String, f64>, url: &str) -> f64 {
    let host = url_host(url);
    if host.is_empty() { return 1.0; }
    map.get(&host).copied().filter(|z| z.is_finite()).unwrap_or(1.0).clamp(0.25, 5.0)
}

fn zoom_step(cur: f64, dir: i32) -> f64 {
    let cur = cur.clamp(*PAGE_ZOOMS.first().unwrap(), *PAGE_ZOOMS.last().unwrap());
    if dir > 0 {
        PAGE_ZOOMS.iter().copied().find(|&l| l > cur + 1e-6).unwrap_or(*PAGE_ZOOMS.last().unwrap())
    } else if dir < 0 {
        PAGE_ZOOMS.iter().rev().copied().find(|&l| l < cur - 1e-6).unwrap_or(*PAGE_ZOOMS.first().unwrap())
    } else {
        1.0
    }
}

/// Ctrl+plus / Ctrl+minus / Ctrl+0 (physical US scancodes fallback so Persian layout still zooms).
fn pv_zoom_shortcut(key: u32, sc: u32, mods: u32) -> Option<i32> {
    if (mods & HQ_MOD_CTRL) == 0 || (mods & HQ_MOD_ALT) != 0 {
        return None;
    }
    let by_key = match key {
        0x2b | 0x3d => Some(1),
        0x2d | 0x5f => Some(-1),
        0x30 => Some(0),
        _ => None,
    };
    by_key.or_else(|| match sc {
        21 | 86 => Some(1),
        20 | 82 => Some(-1),
        19 | 90 => Some(0),
        _ => None,
    })
}

impl PreviewCtl {
    fn eval_chrome(&self, js: &str) {
        if let Some(chat) = &*self.chat.borrow() {
            chat.eval(js);
        }
        if let Some(u) = &*self.undock.borrow() {
            u.chrome.eval(js);
        }
    }
    /// Evaluate JS only in the detached browser window's chrome webview (when open).
    fn eval_detached(&self, js: &str) {
        if let Some(u) = &*self.undock.borrow() { u.chrome.eval(js); }
    }
    /// Secure Vault notes have their dialog in whichever window the user is looking at.
    fn eval_notes_ui(&self, js: &str) {
        if self.undock.borrow().is_some() {
            self.eval_detached(js);
        } else if let Some(chat) = &*self.chat.borrow() {
            chat.eval(js);
        }
    }
    fn sv_reply_now(&self, tab: u64, id: u64, payload: &Value) {
        let js = format!(
            "window.__svReply && window.__svReply({}, {})",
            id,
            serde_json::to_string(payload).unwrap_or_else(|_| "null".into())
        );
        let _ = self.with_tab(Some(tab), |t| t.wv.eval(&js));
    }
    fn forward_note_open(&self, payload: &Value) {
        let js = format!(
            "window.__vaultNoteOpen && window.__vaultNoteOpen({})",
            serde_json::to_string(payload).unwrap_or_else(|_| "null".into())
        );
        self.eval_notes_ui(&js);
    }
    /// Launch the vault desktop app; without the binary, open its loopback page in a new tab.
    fn open_vault_app(&self) {
        if vault_launch_app() { return; }
        if let Some(port) = self.vault.port() {
            let url = format!("http://127.0.0.1:{port}/");
            let id = self.add_tab_in(&url, 0);
            self.select(id);
            self.show();
            return;
        }
        let cfg = load_config();
        let any = cfg["vaultEnabled"].as_bool().unwrap_or(false)
            || cfg["vaultNotes"].as_bool().unwrap_or(false);
        if any {
            let tx = self.js_tx.clone();
            std::thread::spawn(move || {
                let port = vault_probe().unwrap_or(VAULT_PORT_FIRST);
                let _ = tx.send(format!(
                    "window.__vaultOpenUrl && window.__vaultOpenUrl({})",
                    json!(format!("http://127.0.0.1:{port}/"))
                ));
            });
            return;
        }
        let id = self.add_tab_in(&format!("http://127.0.0.1:{VAULT_PORT_FIRST}/"), 0);
        self.select(id);
        self.show();
    }
    /// Remove a page view from both native stacks (it may currently live in either split pane).
    fn remove_webview_all(&self, wv: &HqWebView) {
        self.host.remove_webview(wv);
        self.split_host.remove_webview(wv);
    }
    fn split_partner(&self, id: u64) -> Option<u64> {
        let s = self.st.borrow();
        let tab = s.tabs.iter().find(|t| t.id == id)?;
        let partner = tab.split;
        if partner == 0 || partner == id {
            return None;
        }
        if s.tabs.iter().any(|t| t.id == partner && t.split == id) {
            Some(partner)
        } else {
            None
        }
    }
    fn split_clear(&self, id: u64) {
        let mut s = self.st.borrow_mut();
        let partner = s.tabs.iter().find(|t| t.id == id).map(|t| t.split).unwrap_or(0);
        for t in s.tabs.iter_mut() {
            if t.id == id
                || (partner != 0 && t.id == partner)
                || t.split == id
                || (partner != 0 && t.split == partner)
            {
                t.split = 0;
            }
        }
    }
    /// Make sure a split partner has its page loaded before it is rendered in its pane.
    fn split_ensure_loaded(&self, id: u64) {
        let url = {
            let s = self.st.borrow();
            let Some(t) = s.tabs.iter().find(|t| t.id == id) else { return; };
            if t.kind != "web" || !t.unloaded.get() {
                return;
            }
            let url = t.url.borrow().clone();
            if url.is_empty() || url == "about:blank" {
                return;
            }
            t.unloaded.set(false);
            url
        };
        self.load_tab(id, &url);
    }
    fn split_pair(&self, a: u64, b: u64, stacked: bool) -> bool {
        if a == b {
            return false;
        }
        {
            let s = self.st.borrow();
            let (Some(ta), Some(tb)) = (
                s.tabs.iter().find(|t| t.id == a),
                s.tabs.iter().find(|t| t.id == b),
            ) else {
                return false;
            };
            let ua = ta.url.borrow();
            let ub = tb.url.borrow();
            if ta.session != tb.session
                || !split_eligible(ta.kind, ta.private, ta.pinned, &ua)
                || !split_eligible(tb.kind, tb.private, tb.pinned, &ub)
            {
                return false;
            }
        }
        self.split_clear(a);
        self.split_clear(b);
        {
            let mut s = self.st.borrow_mut();
            let Some(b_pos) = s.tabs.iter().position(|t| t.id == b) else {
                return false;
            };
            let mut tab = s.tabs.remove(b_pos);
            let Some(a_pos) = s.tabs.iter().position(|t| t.id == a) else {
                let at = b_pos.min(s.tabs.len());
                s.tabs.insert(at, tab);
                return false;
            };
            let group = s.tabs[a_pos].group;
            let tab_id = tab.id;
            tab.group = group;
            tab.split = a;
            tab.split_axis = stacked;
            tab.split_ratio = 0.5;
            s.tabs.insert(a_pos + 1, tab);
            if let Some(ta) = s.tabs.iter_mut().find(|t| t.id == a) {
                ta.split = tab_id;
                ta.split_axis = stacked;
                ta.split_ratio = 0.5;
            }
            if let Some(tb) = s.tabs.iter_mut().find(|t| t.id == tab_id) {
                tb.split = a;
                tb.split_axis = stacked;
                tb.split_ratio = 0.5;
                tb.group = group;
            }
            prune_groups_in(&mut s);
        }
        self.split_ensure_loaded(b);
        true
    }
    fn split_active_pair(&self) -> Option<(u64, u64, bool, f64)> {
        let s = self.st.borrow();
        let active = s.tabs.iter().find(|t| t.id == s.active)?;
        if active.split == 0 || active.split == active.id {
            return None;
        }
        let partner = s.tabs.iter().find(|t| t.id == active.split)?;
        if partner.split != active.id {
            return None;
        }
        let ai = s.tabs.iter().position(|t| t.id == active.id)?;
        let pi = s.tabs.iter().position(|t| t.id == partner.id)?;
        let (left, right) = if ai < pi {
            (active.id, partner.id)
        } else {
            (partner.id, active.id)
        };
        Some((left, right, active.split_axis, split_ratio_clamp(active.split_ratio)))
    }
    /// Width of the page area in CSS px decides whether a split collapses to one pane.
    fn split_should_narrow(&self) -> bool {
        let (undocked, fill, width) = {
            let s = self.st.borrow();
            (s.undocked, s.fill, s.width)
        };
        let ww = if undocked {
            self.undock.borrow().as_ref().map(|u| u.win.size().0).unwrap_or(1100)
        } else {
            self.window.size().0
        };
        let strip = self.current_vtab_strip();
        let width_device = if undocked || fill {
            (ww - strip).max(160)
        } else {
            (width - 14 - strip).max(160)
        };
        let zoom = if undocked {
            1.0
        } else {
            load_config()["zoom"].as_f64().filter(|z| z.is_finite() && *z > 0.0).unwrap_or(1.0)
        };
        width_device as f64 / zoom < SPLIT_NARROW_W as f64
    }
    fn split_renderable(&self, id: u64) -> bool {
        let pip_id = match self.pip.borrow().as_ref() {
            Some(p) => match (&p.kind, p.source) {
                (PipKind::Reparent { .. }, PipSource::Web(pid)) => Some(pid),
                _ => None,
            },
            None => None,
        };
        let s = self.st.borrow();
        let Some(t) = s.tabs.iter().find(|t| t.id == id) else { return false; };
        let url = t.url.borrow();
        t.kind == "web"
            && !url.is_empty()
            && url.as_str() != "about:blank"
            && t.session == s.active_session
            && t.error.borrow().is_none()
            && !t.unloaded.get()
            && !t.private
            && pip_id != Some(id)
    }
    /// An active tab that may be paired or receive a link in a new split view.
    fn split_active_ready(&self) -> Option<u64> {
        let id = self.active_id()?;
        let eligible = {
            let s = self.st.borrow();
            s.tabs.iter().find(|t| t.id == id).map(|t| {
                split_eligible(t.kind, t.private, t.pinned, &t.url.borrow())
            }).unwrap_or(false)
        };
        if eligible && self.split_renderable(id) { Some(id) } else { None }
    }
    /// (narrow mode, wide two-pane mode) from the current layout and active tab.
    fn split_flags(&self) -> (bool, bool) {
        let pair = self.split_active_pair();
        let (open, overlay, html_fs) = {
            let s = self.st.borrow();
            (s.open, s.overlay, s.html_fullscreen)
        };
        let narrow = pair.is_some() && open && !html_fs && self.split_should_narrow();
        let wide = pair.is_some()
            && open
            && !html_fs
            && !overlay
            && !narrow
            && pair
                .map(|(l, r, _, _)| self.split_renderable(l) && self.split_renderable(r))
                .unwrap_or(false);
        (narrow, wide)
    }
    fn split_accent_rgb(&self, cfg: &Value) -> (i32, i32, i32) {
        let raw = cfg["pvAccent"].as_str().unwrap_or("");
        if raw.len() == 7 && raw.starts_with('#') && raw[1..].chars().all(|c| c.is_ascii_hexdigit()) {
            let r = i32::from_str_radix(&raw[1..3], 16).unwrap_or(59);
            let g = i32::from_str_radix(&raw[3..5], 16).unwrap_or(130);
            let b = i32::from_str_radix(&raw[5..7], 16).unwrap_or(246);
            (r, g, b)
        } else {
            (59, 130, 246)
        }
    }
    /// Hide the native drag hint and forget which edge it was showing.
    fn hide_split_hint(&self) {
        let was = !std::mem::take(&mut self.st.borrow_mut().split_hint_edge).is_empty();
        if was {
            self.split_hint.hide();
        }
    }
    /// Native split overlays: active-pane frame, inactive-pane URL chip, drag hint.
    fn sync_split_overlays(&self, wide: bool, active_id: u64, partner_id: u64) {
        if !wide {
            self.split_frame.set_visible(false);
            self.split_chip.update_right("", false, 0, 0, 1, false, false);
            return;
        }
        let cfg = load_config();
        let dark = resolved_browser_theme(&cfg) == "dark";
        let (win_w, win_h) = if let Some(u) = &*self.undock.borrow() {
            u.win.size()
        } else {
            self.window.size()
        };
        let (area, stacked, ratio, active_first, partner_url, partner_title) = {
            let s = self.st.borrow();
            let ai = s.tabs.iter().position(|t| t.id == active_id);
            let pi = s.tabs.iter().position(|t| t.id == partner_id);
            let (Some(ai), Some(pi)) = (ai, pi) else {
                self.split_frame.set_visible(false);
                self.split_chip.update_right("", false, 0, 0, 1, false, false);
                return;
            };
            let (stacked, ratio) = s
                .tabs
                .iter()
                .find(|t| t.id == active_id)
                .map(|t| (t.split_axis, split_ratio_clamp(t.split_ratio)))
                .unwrap_or((false, 0.5));
            let (url, title) = s
                .tabs
                .iter()
                .find(|t| t.id == partner_id)
                .map(|t| (t.url.borrow().clone(), t.title.borrow().clone()))
                .unwrap_or_default();
            (s.area_rect, stacked, ratio, ai < pi, url, title)
        };
        let (r1, r2) = split_pane_rects(area, stacked, ratio);
        let (active_rect, inactive_rect) = if active_first { (r1, r2) } else { (r2, r1) };
        let (ar, ag, ab) = self.split_accent_rgb(&cfg);
        self.split_frame.set_rect(active_rect);
        self.split_frame.set_color(ar, ag, ab);
        self.split_frame.set_visible(true);
        let chip_text = if !partner_url.is_empty() && partner_url != "about:blank" {
            partner_url.clone()
        } else if !partner_title.trim().is_empty() {
            partner_title
        } else {
            tab_caption(&partner_url)
        };
        let right_px = (win_w - (inactive_rect.x() + inactive_rect.width())) + 10;
        let bottom_px = (win_h - (inactive_rect.y() + inactive_rect.height())) + 10;
        let maxw = (inactive_rect.width() - 20).max(40);
        self.split_chip
            .update_right(&chip_text, false, right_px, bottom_px, maxw, true, dark);
    }
    fn chrome_extra_h(&self) -> i32 {
        let (bmbar, cred, html_fs, open) = {
            let s = self.st.borrow();
            (s.show_bmbar, s.pending_cred.is_some(), s.html_fullscreen, s.open)
        };
        let split_bar = self.split_active_pair().is_some()
            && open
            && !html_fs
            && self.split_should_narrow();
        (if bmbar { 26 } else { 0 })
            + (if cred { 30 } else { 0 })
            + (if split_bar { SPLIT_BAR_H } else { 0 })
    }
    fn current_vtab_strip(&self) -> i32 {
        let (undocked, fill, vertical, collapsed, hover, vtab_w, width) = {
            let s = self.st.borrow();
            (s.undocked, s.fill, s.vertical, s.vtab_collapsed, s.vtab_hover, s.vtab_width, s.width)
        };
        let avail_w = if undocked {
            self.undock.borrow().as_ref().map(|u| u.win.size().0).unwrap_or(0)
        } else if fill {
            self.window.size().0
        } else {
            width - 14
        };
        vtab_strip_width(vertical, collapsed, hover, vtab_w, avail_w)
    }
    /// In QtWebEngine mode, the detached window hosts chrome in its own transparent base webview
    /// and the native QStackedWidget host is positioned below the chrome bar (or hidden when an
    /// HTML overlay is open).
    fn apply_detached_chrome_input(&self) {
        self.apply_geometry();
        self.sync_content();
    }
    /// Update the opaque window backdrop after a light/dark switch.
    fn refresh_detached_backdrop(&self) {
        if let Some(u) = &*self.undock.borrow() {
            let dark = resolved_browser_theme(&load_config()) == "dark";
            let (r, g, b) = browser_backdrop_rgb(dark);
            u.win.set_backdrop(true, r, g, b);
        }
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
        self.sync_host_top();
        self.push_state();
    }
    fn set_statusbar(&self, on: bool, persist_cfg: bool) {
        let changed = {
            let mut s = self.st.borrow_mut();
            let c = s.show_statusbar != on;
            s.show_statusbar = on;
            c
        };
        if !changed && !persist_cfg { return; }
        if persist_cfg {
            let mut cfg = load_config();
            if let Some(obj) = cfg.as_object_mut() {
                obj.insert("showStatusBar".into(), json!(on));
            }
            save_config(&cfg);
            self.eval_chrome(&format!(
                "window.__pvConfigSync && window.__pvConfigSync({})",
                json!({ "showStatusBar": on })
            ));
        }
        self.apply_geometry();
        self.sync_status();
        self.push_state();
    }
    fn toggle_proxy(&self) {
        let mut cfg = load_config();
        let next = !cfg["proxyOn"].as_bool().unwrap_or(true);
        if let Some(obj) = cfg.as_object_mut() {
            obj.insert("proxyOn".into(), json!(next));
        }
        save_config(&cfg);
        self.apply_identity(&cfg);
        let cfg2 = cfg.clone();
        let tx = self.js_tx.clone();
        std::thread::spawn(move || {
            if let Err(e) = apply_proxy(&cfg2) {
                let _ = tx.send(format!(
                    "window.__proxyError && window.__proxyError({})",
                    serde_json::to_string(&e).unwrap_or_else(|_| "\"proxy error\"".into())
                ));
            }
        });
        self.eval_chrome(&format!(
            "window.__pvConfigSync && window.__pvConfigSync({})",
            json!({ "proxyOn": next })
        ));
        self.push_state();
    }
    fn cred_edit(&self, old_host: &str, old_user: &str, new_host: &str, new_user: &str, new_pass: &str) {
        let nh = normalize_cred_host(new_host);
        if nh.is_empty() { return; }
        let mut entries = passwords_load();
        let kept_pass = if new_pass.is_empty() {
            entries.iter()
                .find(|e| e["host"].as_str() == Some(old_host) && e["username"].as_str() == Some(old_user))
                .and_then(|e| e["password"].as_str().map(String::from))
                .unwrap_or_default()
        } else {
            new_pass.to_string()
        };
        if kept_pass.is_empty() { return; }
        passwords_remove(&mut entries, old_host, old_user);
        passwords_upsert(&mut entries, &nh, new_user.trim(), &kept_pass);
        passwords_save(&entries);
        self.push_state();
    }
    /// Every distinct non-private profile: shared default + all containers.
    fn distinct_profiles(&self) -> Vec<HqProfile> {
        let mut out = vec![self.default_profile.clone()];
        for e in self.container_ctxs.borrow().values() {
            out.push(e.profile.clone());
        }
        out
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
            for p in self.distinct_profiles() {
                p.clear_data(clear_cookies, clear_cache);
            }
        }
        if clear_cache || (clear_cookies && range_secs == 0) {
            let ids: Vec<u64> = {
                let s = self.st.borrow();
                s.containers.iter().map(|c| c.id).collect()
            };
            let live: Vec<u64> = self.container_ctxs.borrow().keys().copied().collect();
            for cid in ids {
                if !live.contains(&cid) {
                    let _ = std::fs::remove_dir_all(container_data_dir(cid));
                }
            }
        }
        self.eval_chrome("window.__pvDataCleared && window.__pvDataCleared()");
    }
    fn clear_site_data(&self, host: &str) {
        let target = normalize_cred_host(host);
        if target.is_empty() { return; }
        for p in self.distinct_profiles() {
            p.clear_site_cookies(&target);
        }
        self.eval_chrome(&format!(
            "window.__pvSiteCleared && window.__pvSiteCleared({})",
            serde_json::to_string(&target).unwrap_or_else(|_| "\"\"".into())
        ));
    }
    fn active_parent_window(&self) -> HqWin {
        if let Some(u) = &*self.undock.borrow() {
            u.win.clone()
        } else {
            self.window.clone()
        }
    }
    fn show_popup_menu(&self, msg: &Value) {
        let Some(items) = msg["items"].as_array() else { return };
        let menu_id = msg["id"].as_u64().unwrap_or(0);
        let rtl = msg["rtl"].as_bool().unwrap_or(false);
        let align_end = msg["alignEnd"].as_bool().unwrap_or(false);
        let parent = self.active_parent_window();
        let (pw_i, ph_i) = parent.size();
        let pw = pw_i.max(1) as f64;
        let ph = ph_i.max(1) as f64;
        let vw = msg["vw"].as_f64().unwrap_or(pw);
        let vh = msg["vh"].as_f64().unwrap_or(ph);
        let sx = if vw > 0.0 { pw / vw } else { 1.0 };
        let sy = if vh > 0.0 { ph / vh } else { 1.0 };
        let x = (msg["x"].as_f64().unwrap_or(0.0) * sx).round() as i32;
        let y = (msg["y"].as_f64().unwrap_or(0.0) * sy).round() as i32;
        let h = (msg["h"].as_f64().unwrap_or(1.0) * sy).round().max(1.0) as i32;
        let items_json = serde_json::to_string(items).unwrap_or_else(|_| "[]".into());
        let pv = self.clone();
        qt_ffi::popup_menu(&parent, &items_json, x, y + h, rtl, align_end, move |item_id| {
            let js = format!(
                "window.__pvPopupPick && window.__pvPopupPick({}, {})",
                menu_id,
                serde_json::to_string(item_id).unwrap_or_else(|_| "\"\"".into())
            );
            if let Some(u) = &*pv.undock.borrow() {
                u.chrome.eval(&js);
            } else if let Some(chat) = &*pv.chat.borrow() {
                chat.eval(&js);
            }
        });
    }
    fn open_local_path(&self, path: &Path) -> u64 {
        self.maybe_ensure_project_session(true);
        let is_dir = path.is_dir() || !path.exists();
        let p_str = path.to_string_lossy().into_owned();
        {
            let mut s = self.st.borrow_mut();
            s.files_open_seq = s.files_open_seq.wrapping_add(1).max(1);
            let seq = s.files_open_seq;
            s.files_open = Some((seq, p_str, is_dir));
        }
        let id = self.open_kind_tab("files");
        if let Some(u) = &*self.undock.borrow() {
            u.win.present();
        }
        id
    }
    /// Unified IPC handler for all `pv_*` browser commands (shared between chat and detached window).
    fn handle_browser_ipc(&self, msg: &Value, eval: &dyn Fn(&str)) -> bool {
        match msg["cmd"].as_str().unwrap_or("") {
            "pv_files_tab" => {
                self.st.borrow_mut().files_open = None;
                let _ = self.open_kind_tab("files");
            }
            "pv_git_tab" => { let _ = self.open_kind_tab("git"); }
            "pv_downloads_tab" => { let _ = self.open_internal_tab("downloads", "hermes://downloads"); }
            "pv_bookmarks_tab" => { let _ = self.open_internal_tab("bookmarks", "hermes://bookmarks"); }
            "pv_history_tab" => {
                let view = msg["view"].as_str().unwrap_or("");
                let url = match view {
                    "clear" => "hermes://history/clear",
                    "perms" | "permissions" => "hermes://history/permissions",
                    _ => "hermes://history",
                };
                let _ = self.open_internal_tab("history", url);
            }
            "pv_settings_tab" => {
                let section = msg["section"].as_str().unwrap_or("");
                let url = if section.is_empty() || section == "general" {
                    "hermes://settings".to_string()
                } else {
                    format!("hermes://settings/{section}")
                };
                let _ = self.open_internal_tab("settings", &url);
            }
            "pv_egress_ip" => {
                let host = identity_norm_host(msg["host"].as_str().unwrap_or(""));
                let seq = msg["seq"].clone();
                let tx = self.js_tx.clone();
                std::thread::spawn(move || {
                    let cfg = load_config();
                    let route = if host.is_empty() {
                        "none"
                    } else if identity_site_is_proxied(&cfg, &host) {
                        "proxy"
                    } else {
                        "direct"
                    };
                    let (ip, error) = if route == "none" {
                        (None, None)
                    } else {
                        match identity_egress_ip(route) {
                            Ok(ip) => (Some(ip), None),
                            Err(e) => (None, Some(e)),
                        }
                    };
                    let payload = json!({
                        "host": host,
                        "route": route,
                        "ip": ip,
                        "error": error,
                        "seq": seq,
                    });
                    let _ = tx.send(format!(
                        "window.__egressIp && window.__egressIp({})",
                        payload
                    ));
                });
            }
            "pv_set_internal_url" => {
                let raw = msg["url"].as_str().unwrap_or("").trim();
                if let Some((kind, canonical)) = parse_internal_page_url(raw) {
                    let updated = {
                        let s = self.st.borrow();
                        if let Some(t) = s.tabs.iter().find(|t| t.id == s.active && t.kind == kind) {
                            let mut u = t.url.borrow_mut();
                            if *u != canonical {
                                *u = canonical;
                                true
                            } else {
                                false
                            }
                        } else {
                            false
                        }
                    };
                    if updated {
                        self.push_state();
                        self.schedule_save_session();
                    }
                }
            }
            "pv_popup_menu" => self.show_popup_menu(msg),
            "pv_open_file" => {
                let raw = msg["path"].as_str().unwrap_or("").trim();
                if !raw.is_empty() {
                    if let Some(site) = local_site_url(raw) {
                        if msg["new_tab"].as_bool().unwrap_or(false) {
                            self.open_url(&site, true);
                        } else if let Some(id) = self.active_id() {
                            self.load_tab(id, &site);
                            self.show();
                        } else {
                            self.open_url(&site, true);
                        }
                        return true;
                    }
                    let p = local_path_from_nav(raw).unwrap_or_else(|| PathBuf::from(raw));
                    let _ = self.open_local_path(&p);
                }
            }
            "pv_navigate" => {
                let raw = msg["url"].as_str().unwrap_or("").trim();
                if let Some((kind, canonical)) = parse_internal_page_url(raw) {
                    let _ = self.open_internal_tab(kind, &canonical);
                    return true;
                }
                if raw.eq_ignore_ascii_case("hermes://files") {
                    self.st.borrow_mut().files_open = None;
                    let _ = self.open_kind_tab("files");
                    return true;
                }
                if let Some(site) = local_site_url(raw) {
                    if msg["new_tab"].as_bool().unwrap_or(false) {
                        self.open_url(&site, true);
                    } else if let Some(id) = self.active_id() {
                        self.load_tab(id, &site);
                        self.show();
                    } else {
                        self.open_url(&site, true);
                    }
                    return true;
                }
                if let Some(local_path) = local_path_from_nav(raw) {
                    let _ = self.open_local_path(&local_path);
                    return true;
                }
                let url = normalize_url(raw);
                if !url.is_empty() {
                    if msg["new_tab"].as_bool().unwrap_or(false) { self.open_url(&url, true); }
                    else if let Some(id) = self.active_id() { self.load_tab(id, &url); self.show(); }
                    else { self.open_url(&url, true); }
                }
            }
            "pv_back" => { let _ = self.nav_tab(None, "back"); }
            "pv_forward" => { let _ = self.nav_tab(None, "forward"); }
            "pv_stop" => { self.with_tab(None, |t| if t.kind == "web" { t.wv.stop(); }); }
            "pv_reload" => { let _ = self.nav_tab(None, "reload"); }
            "pv_reload_hard" => {
                let retry_url = self.with_tab(None, |t| {
                    if t.kind != "web" {
                        return None;
                    }
                    if let Some(err) = t.error.borrow_mut().take() {
                        if !err.url.is_empty() {
                            return Some((t.wv.clone(), err.url));
                        }
                    }
                    t.wv.reload_hard();
                    None
                }).flatten();
                if let Some((wv, u)) = retry_url {
                    wv.load_url(&u);
                    self.sync_content();
                    self.push_state();
                }
            }
            "pv_error_search" => {
                let q = msg["query"].as_str().unwrap_or("").trim();
                if !q.is_empty() {
                    let engine = load_config()["searchEngine"].as_str().unwrap_or("google").to_string();
                    let url = search_url(q, &engine);
                    if let Some(id) = self.active_id() {
                        self.load_tab(id, &url);
                        self.show();
                    } else {
                        self.open_url(&url, true);
                    }
                }
            }
            "pv_reopen_tab" => self.reopen_closed_tab(),
            "pv_print" => self.print_active_tab(),
            "pv_find_open" => self.find_open(),
            "pv_find" => self.find_query(msg["query"].as_str().unwrap_or("")),
            "pv_find_step" => self.find_step(msg["next"].as_bool().unwrap_or(true)),
            "pv_find_close" => self.find_close(),
            "pv_adblock_toggle" => {
                let next = !self.st.borrow().adblock;
                self.set_adblock(next, true);
            }
            "pv_bmbar_toggle" => {
                let next = !self.st.borrow().show_bmbar;
                self.set_bmbar(next, true);
            }
            "pv_statusbar_toggle" => {
                let next = !self.st.borrow().show_statusbar;
                self.set_statusbar(next, true);
            }
            "pv_proxy_toggle" => self.toggle_proxy(),
            "pv_zoom" => self.zoom_tab(None, msg["dir"].as_i64().unwrap_or(0) as i32),
            "pv_zoom_set" => self.set_zoom_factor(None, msg["zoom"].as_f64().unwrap_or(1.0)),
            "pv_new_tab" => self.new_tab(),
            "pv_new_private_tab" => self.new_private_tab(),
            "pv_new_tab_in" => {
                if let Some(cid) = msg["container"].as_u64() {
                    let valid = cid == 0 || self.st.borrow().containers.iter().any(|c| c.id == cid);
                    if valid { self.new_tab_in(cid); }
                }
            }
            "pv_move_tab" => {
                if let (Some(tab), Some(cid)) = (msg["tab"].as_u64(), msg["container"].as_u64()) {
                    self.move_tab_to_container(tab, cid);
                }
            }
            "pv_container_save" => {
                let id = msg["id"].as_u64().unwrap_or(0);
                let name = msg["name"].as_str().unwrap_or("");
                let color = msg["color"].as_str().unwrap_or("");
                let payload = match self.container_save(id, name, color) {
                    Ok(id2) => json!({ "ok": true, "id": id2 }),
                    Err(e) => json!({ "ok": false, "error": e }),
                };
                eval(&format!(
                    "window.__pvContainerSaved && window.__pvContainerSaved({})",
                    payload
                ));
            }
            "pv_container_delete" => {
                if let Some(id) = msg["id"].as_u64() { self.delete_container(id); }
            }
            "pv_select_tab" => {
                if let Some(id) = msg["tab"].as_u64() {
                    self.select(id);
                    self.show();
                    if let Some(u) = &*self.undock.borrow() {
                        u.win.present();
                    }
                }
            }
            "pv_mute_tab" => {
                if let Some(id) = msg["tab"].as_u64() {
                    self.mute_tab(id, msg["muted"].as_bool());
                }
            }
            "pv_userscripts_list" => {
                let list = userscripts_load();
                eval(&format!(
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
                    let mut list = userscripts_load();
                    let sid = if id_in.is_empty() {
                        format!("us-{}", new_ctx_nonce(0))
                    } else {
                        id_in
                    };
                    let item = json!({
                        "id": sid,
                        "name": name,
                        "kind": kind,
                        "match": if pat.is_empty() { "*".to_string() } else { pat },
                        "code": code,
                        "enabled": enabled,
                    });
                    if let Some(pos) = list.iter().position(|x| x["id"].as_str() == Some(sid.as_str())) {
                        list[pos] = item;
                    } else {
                        list.push(item);
                    }
                    userscripts_save(&list);
                    self.reapply_all_user_content();
                    self.eval_chrome(&format!(
                        "window.__pvUserscriptsData && window.__pvUserscriptsData({})",
                        serde_json::to_string(&list).unwrap_or_else(|_| "[]".into())
                    ));
                }
            }
            "pv_userscript_toggle" => {
                let sid = msg["id"].as_str().unwrap_or("");
                let mut list = userscripts_load();
                if let Some(it) = list.iter_mut().find(|x| x["id"].as_str() == Some(sid)) {
                    let cur = it["enabled"].as_bool().unwrap_or(true);
                    let next = msg["enabled"].as_bool().unwrap_or(!cur);
                    it["enabled"] = json!(next);
                    userscripts_save(&list);
                    self.reapply_all_user_content();
                }
                self.eval_chrome(&format!(
                    "window.__pvUserscriptsData && window.__pvUserscriptsData({})",
                    serde_json::to_string(&list).unwrap_or_else(|_| "[]".into())
                ));
            }
            "pv_userscript_delete" => {
                let sid = msg["id"].as_str().unwrap_or("");
                let mut list = userscripts_load();
                list.retain(|x| x["id"].as_str() != Some(sid));
                userscripts_save(&list);
                self.reapply_all_user_content();
                self.eval_chrome(&format!(
                    "window.__pvUserscriptsData && window.__pvUserscriptsData({})",
                    serde_json::to_string(&list).unwrap_or_else(|_| "[]".into())
                ));
            }
            "pv_vtab_width" => {
                let w = msg["width"].as_i64().unwrap_or(PV_VTAB_DEFAULT as i64) as i32;
                self.set_vtab_width(w);
            }
            "pv_vtab_hover" => {
                self.set_vtab_hover(msg["hover"].as_bool().unwrap_or(false));
            }
            "pv_set_config_key" => {
                let key = msg["key"].as_str().unwrap_or("");
                let val = &msg["value"];
                let allowed = matches!(
                    key,
                    "searchEngine"
                        | "savedSession"
                        | "pvVertical"
                        | "pvVtabCollapsed"
                        | "pvVtabWidth"
                        | "pvVtabAutoExpand"
                        | "adBlock"
                        | "showBookmarksBar"
                        | "showStatusBar"
                        | "proxyOn"
                        | "webPersianFont"
                        | "webForceDark"
                        | "pvTheme"
                        | "pvAccent"
                        | "pvChromeStyle"
                        | "pvBgPreset"
                        | "pvBgCustom"
                        | "pvBgBlur"
                        | "pvBgDim"
                        | "pvNtShowClock"
                        | "pvNtShowSearch"
                        | "pvNtShowTopSites"
                        | "pvNtShowBookmarks"
                        | "pvNtCardStyle"
                        | "pvAutoProjectSession"
                        | "pvDashEnabled"
                        | "pvDashPrompt"
                        | "pvDashIntervalHours"
                        | "pvSplitDrag"
                        | "vaultEnabled"
                        | "vaultNotes"
                        | "vaultRecentFolders"
                        | "vaultLearnLast"
                        | "vaultSyncBrowser"
                        | "vaultSyncChats"
                        | "vaultSyncInterval"
                        | "vaultSyncTrigger"
                        | "vaultSyncThinking"
                );
                if allowed {
                    let mut cfg = load_config();
                    if let Some(obj) = cfg.as_object_mut() {
                        obj.insert(key.to_string(), val.clone());
                    }
                    save_config(&cfg);
                    match key {
                        "savedSession" => {
                            SAVE_SESSION_ENABLED.store(val.as_bool().unwrap_or(true), Ordering::Relaxed);
                        }
                        "pvAutoProjectSession" => {
                            self.st.borrow_mut().auto_project_session = val.as_bool().unwrap_or(true);
                        }
                        "pvVertical" => self.set_vertical(val.as_bool().unwrap_or(false)),
                        "pvVtabCollapsed" => self.set_vtab_collapsed(val.as_bool().unwrap_or(false)),
                        "pvVtabWidth" => self.set_vtab_width(val.as_i64().unwrap_or(PV_VTAB_DEFAULT as i64) as i32),
                        "adBlock" => self.set_adblock(val.as_bool().unwrap_or(true), false),
                        "showBookmarksBar" => self.set_bmbar(val.as_bool().unwrap_or(false), false),
                        "showStatusBar" => self.set_statusbar(val.as_bool().unwrap_or(true), false),
                        "proxyOn" => {
                            let cfg2 = cfg.clone();
                            let tx = self.js_tx.clone();
                            std::thread::spawn(move || {
                                if let Err(e) = apply_proxy(&cfg2) {
                                    let _ = tx.send(format!(
                                        "window.__proxyError && window.__proxyError({})",
                                        serde_json::to_string(&e).unwrap_or_else(|_| "\"proxy error\"".into())
                                    ));
                                }
                            });
                            self.apply_identity(&cfg);
                        }
                        "webPersianFont" | "webForceDark" => {
                            self.set_reading_styles(
                                cfg["webPersianFont"].as_bool().unwrap_or(false),
                                cfg["webForceDark"].as_bool().unwrap_or(false),
                            );
                        }
                        "pvTheme" => {
                            let bt = resolved_browser_theme(&cfg);
                            let dark = bt == "dark";
                            apply_native_dark(dark);
                            self.refresh_detached_backdrop();
                            self.set_tabs_background(dark);
                            dashboard::bump_theme_version();
                        }
                        "pvAccent" | "pvBgPreset" | "pvBgCustom" | "pvBgBlur" | "pvBgDim" => {
                            dashboard::bump_theme_version();
                        }
                        "pvDashEnabled" | "pvDashPrompt" | "pvDashIntervalHours" => {
                            dashboard::notify_config_changed();
                            let st_json = dashboard::status_json(&cfg, file_server());
                            self.eval_chrome(&format!(
                                "window.__pvDashboardState && window.__pvDashboardState({st_json})"
                            ));
                        }
                        "vaultEnabled" => {
                            if val.as_bool().unwrap_or(false) {
                                self.st.borrow_mut().pending_cred = None;
                                self.push_state();
                            }
                        }
                        _ => {}
                    }
                    let mut patch = serde_json::Map::new();
                    patch.insert(key.to_string(), val.clone());
                    self.eval_chrome(&format!(
                        "window.__pvConfigSync && window.__pvConfigSync({})",
                        Value::Object(patch)
                    ));
                    self.push_state();
                }
            }
            "pv_pick_bg" => {
                let parent = self.active_parent_window();
                let files = qt_ffi::file_dialog(
                    &parent, 0, "Choose wallpaper image", "", "",
                    "Images (*.png *.jpg *.jpeg *.gif *.webp *.bmp *.svg)",
                );
                if let Some(path) = files.into_iter().next() {
                    let mut cfg = load_config();
                    if let Some(obj) = cfg.as_object_mut() {
                        obj.insert("pvBgCustom".into(), json!(path));
                        obj.insert("pvBgPreset".into(), json!("custom"));
                    }
                    save_config(&cfg);
                    dashboard::bump_theme_version();
                    self.eval_chrome(&format!(
                        "window.__pvConfigSync && window.__pvConfigSync({})",
                        json!({ "pvBgCustom": path, "pvBgPreset": "custom" })
                    ));
                }
            }
            "pv_dash_status" => {
                let st_json = dashboard::status_json(&load_config(), file_server());
                eval(&format!("window.__pvDashboardState && window.__pvDashboardState({st_json})"));
            }
            "pv_dash_save" => {
                let mut cfg = load_config();
                let mut patch = serde_json::Map::new();
                if let Some(obj) = cfg.as_object_mut() {
                    if let Some(v) = msg.get("enabled") {
                        let b = v.as_bool().unwrap_or(false);
                        obj.insert("pvDashEnabled".into(), json!(b));
                        patch.insert("pvDashEnabled".into(), json!(b));
                    }
                    if let Some(v) = msg.get("prompt") {
                        let s = v.as_str().unwrap_or("").to_string();
                        obj.insert("pvDashPrompt".into(), json!(s));
                        patch.insert("pvDashPrompt".into(), json!(s));
                    }
                    if let Some(v) = msg.get("intervalHours") {
                        let h = v.as_f64().unwrap_or(6.0).clamp(0.25, 168.0);
                        obj.insert("pvDashIntervalHours".into(), json!(h));
                        patch.insert("pvDashIntervalHours".into(), json!(h));
                    }
                }
                save_config(&cfg);
                dashboard::notify_config_changed();
                if msg["refresh"].as_bool() == Some(true) {
                    dashboard::trigger_now();
                }
                if !patch.is_empty() {
                    self.eval_chrome(&format!(
                        "window.__pvConfigSync && window.__pvConfigSync({})",
                        Value::Object(patch)
                    ));
                }
                let st_json = dashboard::status_json(&cfg, file_server());
                self.eval_chrome(&format!(
                    "window.__pvDashboardState && window.__pvDashboardState({st_json})"
                ));
            }
            "pv_dash_refresh" => {
                dashboard::trigger_now();
                let st_json = dashboard::status_json(&load_config(), file_server());
                self.eval_chrome(&format!(
                    "window.__pvDashboardState && window.__pvDashboardState({st_json})"
                ));
            }
            "pv_dash_cancel" => {
                dashboard::cancel_running();
                let st_json = dashboard::status_json(&load_config(), file_server());
                self.eval_chrome(&format!(
                    "window.__pvDashboardState && window.__pvDashboardState({st_json})"
                ));
            }
            "pv_dash_preview_prompt" => {
                let text = dashboard::preview_prompt(
                    &load_config(),
                    os_theme(),
                    &file_server().1,
                    msg["prompt"].as_str(),
                    msg["intervalHours"].as_f64(),
                );
                let encoded = serde_json::to_string(&text).unwrap_or_else(|_| "\"\"".into());
                eval(&format!("window.__pvDashboardPromptPreview && window.__pvDashboardPromptPreview({encoded})"));
            }
            "pv_read_image" => {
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
            "pv_about_info" => {
                let (qt_ver, chromium_ver) = qt_ffi::versions();
                let rules_count = serde_json::from_str::<Vec<Value>>(ADBLOCK_RULES_JSON)
                    .map(|v| v.len())
                    .unwrap_or(0);
                let info = json!({
                    "version": env!("CARGO_PKG_VERSION"),
                    "webkit": format!("QtWebEngine (Chromium {chromium_ver})"),
                    "gtk": format!("Qt {qt_ver}"),
                    "adblock": self.st.borrow().adblock,
                    "adblockRules": rules_count,
                    "passwordsEncrypted": passwords_is_encrypted(),
                    "db": browser_db::db_stats(),
                    "proxyPort": PROXY_PORT,
                    "userscriptsCount": userscripts_load().len(),
                });
                eval(&format!(
                    "window.__pvAboutInfo && window.__pvAboutInfo({})",
                    serde_json::to_string(&info).unwrap_or_else(|_| "{}".into())
                ));
            }
            "pv_close_tab" => { if let Some(id) = msg["tab"].as_u64() { self.close_tab(id); } }
            "pv_pin_tab" => {
                if let Some(id) = msg["tab"].as_u64() {
                    self.set_pinned(id, msg["pinned"].as_bool().unwrap_or(false));
                }
            }
            "pv_group_new" => {
                let tabs: Vec<u64> = msg["tabs"].as_array()
                    .map(|a| a.iter().filter_map(|v| v.as_u64()).collect())
                    .unwrap_or_default();
                let color = msg["color"].as_str().unwrap_or("");
                let name = msg["name"].as_str().unwrap_or("");
                if let Some(gid) = self.pv_group_new(&tabs, color, name) {
                    eval(&format!(
                        "window.__pvGroupCreated && window.__pvGroupCreated({})",
                        gid
                    ));
                }
            }
            "pv_group_update" => {
                if let Some(gid) = msg["group"].as_u64() {
                    self.pv_group_update(gid, msg["name"].as_str(), msg["color"].as_str());
                }
            }
            "pv_group_collapse" => {
                if let Some(gid) = msg["group"].as_u64() {
                    self.pv_group_collapse(gid, msg["collapsed"].as_bool().unwrap_or(false));
                }
            }
            "pv_group_ungroup" => {
                if let Some(gid) = msg["group"].as_u64() { self.pv_group_ungroup(gid); }
            }
            "pv_group_close" => {
                if let Some(gid) = msg["group"].as_u64() { self.pv_group_close(gid); }
            }
            "pv_group_hibernate" => {
                if let Some(gid) = msg["group"].as_u64() { self.pv_group_hibernate(gid); }
            }
            "pv_group_restore" => {
                if let Some(hid) = msg["id"].as_u64() { self.pv_group_restore(hid); }
            }
            "pv_group_delete_h" => {
                if let Some(hid) = msg["id"].as_u64() { self.pv_group_delete_h(hid); }
            }
            "pv_hibernate_all_groups" => self.pv_hibernate_all_groups(),
            "pv_group_new_tab" => {
                if let Some(gid) = msg["group"].as_u64() { self.pv_group_new_tab(gid); }
            }
            "pv_tab_group" => {
                if let (Some(tab), Some(gid)) = (msg["tab"].as_u64(), msg["group"].as_u64()) {
                    self.pv_tab_group(tab, gid);
                }
            }
            "pv_tab_drop" => {
                if let Some(tab) = msg["tab"].as_u64() {
                    self.pv_tab_drop(tab, msg["before"].as_u64(), msg["group"].as_u64().unwrap_or(0));
                }
            }
            "pv_split_with" => {
                let left = msg["left"].as_u64().unwrap_or(0);
                let right = msg["right"].as_u64().unwrap_or(0);
                let stacked = msg["axis"].as_str() == Some("v");
                if left != 0 && right != 0 && self.split_pair(left, right, stacked) {
                    self.select(left);
                    self.show();
                    self.push_state();
                } else {
                    self.push_state();
                }
            }
            "pv_split_axis" => {
                let stacked = msg["axis"].as_str() == Some("v");
                if let Some((left, right, _, _)) = self.split_active_pair() {
                    {
                        let mut s = self.st.borrow_mut();
                        for t in s.tabs.iter_mut() {
                            if t.id == left || t.id == right {
                                t.split_axis = stacked;
                            }
                        }
                    }
                    self.apply_geometry();
                    self.push_state();
                }
            }
            "pv_split_reverse" => {
                if let Some((left, right, _, _)) = self.split_active_pair() {
                    {
                        let mut s = self.st.borrow_mut();
                        if let (Some(a), Some(b)) = (
                            s.tabs.iter().position(|t| t.id == left),
                            s.tabs.iter().position(|t| t.id == right),
                        ) {
                            s.tabs.swap(a, b);
                        }
                    }
                    self.apply_geometry();
                    self.push_state();
                }
            }
            "pv_split_separate" => {
                if let Some(tab) = msg["tab"].as_u64() {
                    self.split_clear(tab);
                    self.apply_geometry();
                    self.sync_content();
                    self.push_state();
                }
            }
            "pv_split_close_other" => {
                if let Some(tab) = msg["tab"].as_u64() {
                    if let Some(partner) = self.split_partner(tab) {
                        self.close_tab(partner);
                    }
                }
            }
            "pv_split_ratio" => {
                let ratio = split_ratio_clamp(msg["ratio"].as_f64().unwrap_or(0.5));
                if let Some((left, right, _, _)) = self.split_active_pair() {
                    {
                        let mut s = self.st.borrow_mut();
                        for t in s.tabs.iter_mut() {
                            if t.id == left || t.id == right {
                                t.split_ratio = ratio;
                            }
                        }
                    }
                    self.apply_geometry();
                    self.schedule_save_session();
                }
            }
            "pv_split_hint" => {
                let edge = msg["edge"].as_str().unwrap_or("");
                let cfg = load_config();
                let want = cfg["pvSplitDrag"].as_bool().unwrap_or(true)
                    && matches!(edge, "left" | "right" | "bottom")
                    && self.split_active_ready().is_some();
                let mut shown = false;
                if want {
                    let (area, open, html_fs) = {
                        let s = self.st.borrow();
                        (s.area_rect, s.open, s.html_fullscreen)
                    };
                    if open && !html_fs && area.width() > 0 && area.height() > 0 {
                        let w2 = area.width() / 2;
                        let h2 = area.height() / 2;
                        let (x, y, w, h) = match edge {
                            "left" => (area.x(), area.y(), w2, area.height()),
                            "right" => (area.x() + w2, area.y(), area.width() - w2, area.height()),
                            _ => (area.x(), area.y() + h2, area.width(), area.height() - h2),
                        };
                        if w > 0 && h > 0 {
                            let fa = cfg["lang"].as_str() == Some("fa");
                            let label = if fa { "ایجاد نمای تقسیم‌شده" } else { "Create split view" };
                            let dark = resolved_browser_theme(&cfg) == "dark";
                            self.st.borrow_mut().split_hint_edge = edge.to_string();
                            self.split_hint.show(x, y, w, h, label, dark);
                            shown = true;
                        }
                    }
                }
                if !shown {
                    self.hide_split_hint();
                }
            }
            "pv_split_drop" => {
                let tab_id = msg["tab"].as_u64().unwrap_or(0);
                let edge = msg["edge"].as_str().unwrap_or("");
                self.hide_split_hint();
                let cfg = load_config();
                let cur = self.st.borrow().active;
                if cfg["pvSplitDrag"].as_bool().unwrap_or(true)
                    && tab_id != 0
                    && tab_id != cur
                    && matches!(edge, "left" | "right" | "bottom")
                {
                    let valid = {
                        let s = self.st.borrow();
                        let ok = |id: u64| {
                            s.tabs.iter().find(|t| t.id == id).map(|t| {
                                split_eligible(t.kind, t.private, t.pinned, &t.url.borrow())
                            }).unwrap_or(false)
                        };
                        ok(tab_id) && ok(cur)
                    };
                    if valid {
                        let paired = match edge {
                            "left" => self.split_pair(tab_id, cur, false),
                            "right" => self.split_pair(cur, tab_id, false),
                            _ => self.split_pair(cur, tab_id, true),
                        };
                        if paired {
                            self.select(tab_id);
                            self.show();
                            self.push_state();
                        }
                    }
                }
            }
            "pv_session_create" => {
                let name = msg["name"].as_str().unwrap_or("");
                let color = msg["color"].as_str().unwrap_or("");
                let project_id = msg["projectId"].as_str().unwrap_or("");
                let switch = msg["switch"].as_bool().unwrap_or(true);
                let focus = msg["focus"].as_bool().unwrap_or(true);
                let payload = match self.session_create(name, color, project_id, switch, focus) {
                    Ok(id) => json!({ "ok": true, "op": "create", "id": id }),
                    Err(e) => json!({ "ok": false, "op": "create", "error": e }),
                };
                eval(&format!("window.__pvSessionResult && window.__pvSessionResult({})", payload));
            }
            "pv_session_switch" => {
                if let Some(sid) = msg["session"].as_u64() {
                    self.session_switch(sid);
                }
            }
            "pv_all_view" => {
                let on = msg["on"].as_bool().unwrap_or(false);
                let changed = {
                    let mut s = self.st.borrow_mut();
                    let c = s.all_view != on;
                    s.all_view = on;
                    c
                };
                if changed { self.push_state(); }
            }
            "pv_session_update" => {
                let sid = msg["session"].as_u64().unwrap_or(0);
                let payload = match self.session_update(sid, msg["name"].as_str(), msg["color"].as_str()) {
                    Ok(()) => json!({ "ok": true, "op": "update", "id": sid }),
                    Err(e) => json!({ "ok": false, "op": "update", "id": sid, "error": e }),
                };
                eval(&format!("window.__pvSessionResult && window.__pvSessionResult({})", payload));
            }
            "pv_session_delete" => {
                let sid = msg["session"].as_u64().unwrap_or(0);
                let move_to = msg["moveTo"].as_u64().filter(|&x| x > 0);
                let payload = match self.session_delete(sid, move_to) {
                    Ok(()) => json!({ "ok": true, "op": "delete", "id": sid }),
                    Err(e) => json!({ "ok": false, "op": "delete", "id": sid, "error": e }),
                };
                eval(&format!("window.__pvSessionResult && window.__pvSessionResult({})", payload));
            }
            "pv_tab_to_session" => {
                if let (Some(tab), Some(sid)) = (msg["tab"].as_u64(), msg["session"].as_u64()) {
                    self.move_tab_to_session(tab, sid);
                }
            }
            "pv_bookmark_toggle" => self.toggle_bookmark(),
            "pv_bookmark_remove" => {
                if let Some(u) = msg["url"].as_str() { self.remove_bookmark(u); }
            }
            "pv_bookmark_remove_id" => {
                if let Some(id) = msg["id"].as_i64() {
                    if browser_db::bookmarks_remove_id(id) { self.bump_meta(); self.push_state(); }
                }
            }
            "pv_bookmark_add" => {
                let url = normalize_url(msg["url"].as_str().unwrap_or(""));
                let title = msg["title"].as_str().unwrap_or("");
                let folder = msg["folder"].as_str().unwrap_or("");
                let on_bar = msg["on_bar"].as_bool().unwrap_or(true);
                if browser_db::bookmarks_upsert(&url, title, folder, on_bar) {
                    self.bump_meta();
                    self.push_state();
                }
            }
            "pv_bookmark_update" => {
                let id = msg["id"].as_i64().unwrap_or(0);
                let url = normalize_url(msg["url"].as_str().unwrap_or(""));
                let title = msg["title"].as_str().unwrap_or("");
                let folder = msg["folder"].as_str().unwrap_or("");
                let on_bar = msg["on_bar"].as_bool().unwrap_or(true);
                if id > 0 && browser_db::bookmarks_update(id, title, &url, folder, on_bar) {
                    self.bump_meta();
                    self.push_state();
                }
            }
            "pv_bookmark_import_sources" => {
                let sources = browser_db::discover_import_sources();
                eval(&format!(
                    "window.__pvImportSources && window.__pvImportSources({})",
                    serde_json::to_string(&sources).unwrap_or_else(|_| "[]".into())
                ));
            }
            "pv_bookmark_import" => {
                let source_id = msg["sourceId"].as_str().unwrap_or("");
                match browser_db::import_bookmarks_from_source(source_id) {
                    Ok(count) => {
                        self.bump_meta();
                        self.push_state();
                        self.eval_chrome(&format!(
                            "window.__pvImportDone && window.__pvImportDone({})",
                            json!({ "kind": "bookmarks", "ok": true, "count": count })
                        ));
                    }
                    Err(e) => {
                        self.eval_chrome(&format!(
                            "window.__pvImportDone && window.__pvImportDone({})",
                            json!({ "kind": "bookmarks", "ok": false, "error": e })
                        ));
                    }
                }
            }
            "pv_bookmark_import_html" => {
                let parent = self.active_parent_window();
                let files = qt_ffi::file_dialog(
                    &parent, 0, "Import bookmarks HTML", "", "",
                    "HTML Bookmarks (*.html *.htm)",
                );
                if let Some(p) = files.into_iter().next() {
                    if let Ok(raw) = std::fs::read_to_string(&p) {
                        let items = browser_db::parse_html_bookmarks(&raw);
                        let count = browser_db::import_bookmarks_from_items(items);
                        self.bump_meta();
                        self.push_state();
                        self.eval_chrome(&format!(
                            "window.__pvImportDone && window.__pvImportDone({})",
                            json!({ "kind": "bookmarks", "ok": true, "count": count })
                        ));
                    }
                }
            }
            "pv_bookmark_export_html" => {
                let parent = self.active_parent_window();
                let files = qt_ffi::file_dialog(
                    &parent, 2, "Export bookmarks HTML", "", "bookmarks.html",
                    "HTML (*.html)",
                );
                if let Some(p) = files.into_iter().next() {
                    let list = browser_db::bookmarks_list();
                    let items = list["items"].as_array().cloned().unwrap_or_default();
                    let html = browser_db::export_bookmarks_html(&items);
                    let _ = std::fs::write(&p, html);
                }
            }
            "pv_cred_save" => self.cred_save(),
            "pv_cred_dismiss" => self.cred_dismiss(),
            "pv_cred_delete" => self.cred_delete(
                msg["host"].as_str().unwrap_or(""),
                msg["username"].as_str().unwrap_or(""),
            ),
            "pv_cred_edit" => self.cred_edit(
                msg["oldHost"].as_str().unwrap_or(""),
                msg["oldUsername"].as_str().unwrap_or(""),
                msg["host"].as_str().unwrap_or(""),
                msg["username"].as_str().unwrap_or(""),
                msg["password"].as_str().unwrap_or(""),
            ),
            "pv_cred_import_csv" => {
                let parent = self.active_parent_window();
                let files = qt_ffi::file_dialog(
                    &parent, 0, "Import passwords CSV", "", "",
                    "CSV files (*.csv)",
                );
                if let Some(p) = files.into_iter().next() {
                    if let Ok(raw) = std::fs::read_to_string(&p) {
                        let rows = browser_db::parse_passwords_csv(&raw);
                        let count = rows.len();
                        if count > 0 {
                            let mut entries = passwords_load();
                            for (h, u, pw) in rows {
                                passwords_upsert(&mut entries, &h, &u, &pw);
                            }
                            passwords_save(&entries);
                            self.push_state();
                        }
                        self.eval_chrome(&format!(
                            "window.__pvImportDone && window.__pvImportDone({})",
                            json!({ "kind": "passwords", "ok": true, "count": count })
                        ));
                    }
                }
            }
            "pv_cred_reveal" => {
                let id = msg["id"].as_u64().unwrap_or(0);
                let pw = cred_password(msg["host"].as_str().unwrap_or(""), msg["username"].as_str().unwrap_or(""))
                    .unwrap_or_default();
                eval(&format!(
                    "window.__pvCredPass && window.__pvCredPass({id}, {})",
                    serde_json::to_string(&pw).unwrap()
                ));
            }
            "pv_cred_copy" => {
                let id = msg["id"].as_u64().unwrap_or(0);
                let field = msg["field"].as_str().unwrap_or("password");
                let host = msg["host"].as_str().unwrap_or("");
                let user = msg["username"].as_str().unwrap_or("");
                let text = if field == "username" { user.to_string() } else { cred_password(host, user).unwrap_or_default() };
                if !text.is_empty() {
                    qt_ffi::clipboard_set_text(&text);
                }
                eval(&format!(
                    "window.__pvCredCopied && window.__pvCredCopied({id}, {})",
                    serde_json::to_string(field).unwrap()
                ));
            }
            "pv_cred_add" => {
                let host = normalize_cred_host(msg["host"].as_str().unwrap_or(""));
                let password = msg["password"].as_str().unwrap_or("");
                let ok = !host.is_empty() && !password.is_empty();
                if ok {
                    let mut entries = passwords_load();
                    passwords_upsert(&mut entries, &host, msg["username"].as_str().unwrap_or("").trim(), password);
                    passwords_save(&entries);
                    self.bump_meta();
                    self.push_state();
                }
                eval(&format!("window.__pvCredAdded && window.__pvCredAdded({ok})"));
            }
            "pv_history" => {
                let id = msg["id"].as_u64().unwrap_or(0);
                let query = msg["query"].as_str().unwrap_or("");
                let limit = msg["limit"].as_u64().unwrap_or(8).clamp(1, 30) as usize;
                let (open_tabs, tab_sessions, active_sid) = {
                    let s = self.st.borrow();
                    let ot: Vec<(u64, String, String)> = s.tabs.iter()
                        .filter(|t| t.kind == "web")
                        .map(|t| (t.id, t.url.borrow().clone(), t.title.borrow().clone()))
                        .collect();
                    let ts: HashMap<u64, (u64, String, String)> = s.tabs.iter()
                        .map(|t| {
                            let (sname, scol) = s.sessions.iter()
                                .find(|x| x.id == t.session)
                                .map(|x| (x.name.clone(), x.color.clone()))
                                .unwrap_or_default();
                            (t.id, (t.session, sname, scol))
                        })
                        .collect();
                    (ot, ts, s.active_session)
                };
                let mut items = browser_db::omnibox_suggest(query, &open_tabs, limit);
                let favs = favicons_load();
                for it in &mut items {
                    let u = it["url"].as_str().unwrap_or("");
                    it["favicon"] = json!(favs.get(&url_host(u)).cloned().unwrap_or_default());
                    if it["kind"].as_str() == Some("tab") {
                        if let Some(tid) = it["tabId"].as_u64() {
                            if let Some((sid, sname, scol)) = tab_sessions.get(&tid) {
                                if *sid != active_sid {
                                    it["session"] = json!(sid);
                                    it["sessionName"] = json!(if sname.is_empty() { "Default" } else { sname.as_str() });
                                    it["sessionColor"] = json!(scol);
                                }
                            }
                        }
                    }
                }
                eval(&format!(
                    "window.__pvHistory && window.__pvHistory({id}, {})",
                    serde_json::to_string(&items).unwrap_or_else(|_| "[]".into())
                ));
            }
            "pv_suggest" => {
                let id = msg["id"].as_u64().unwrap_or(0);
                let query = msg["query"].as_str().unwrap_or("").to_string();
                let engine = msg["engine"].as_str().unwrap_or("google").to_string();
                let hl = msg["hl"].as_str().unwrap_or("en").to_string();
                let proxy = if load_config()["proxyOn"].as_bool().unwrap_or(true) {
                    Some(format!("http://127.0.0.1:{}", PROXY_PORT))
                } else {
                    None
                };
                let tx = self.js_tx.clone();
                std::thread::spawn(move || {
                    let list = browser_db::remote_suggest(&engine, &query, &hl, proxy.as_deref());
                    let _ = tx.send(format!(
                        "window.__pvSuggest && window.__pvSuggest({id}, {})",
                        serde_json::to_string(&list).unwrap_or_else(|_| "[]".into())
                    ));
                });
            }
            "pv_history_page" => {
                let id = msg["id"].as_u64().unwrap_or(0);
                eval(&history_page_js(
                    id,
                    msg["query"].as_str().unwrap_or(""),
                    msg["page"].as_u64().unwrap_or(0) as usize,
                    msg["limit"].as_u64().unwrap_or(25) as usize,
                ));
            }
            "pv_history_delete" => {
                let id = msg["id"].as_u64().unwrap_or(0);
                let urls: Vec<String> = msg["urls"].as_array()
                    .map(|a| a.iter().filter_map(|v| v.as_str().map(String::from)).collect())
                    .unwrap_or_default();
                browser_db::history_remove(&urls);
                eval(&history_page_js(
                    id,
                    msg["query"].as_str().unwrap_or(""),
                    msg["page"].as_u64().unwrap_or(0) as usize,
                    msg["limit"].as_u64().unwrap_or(25) as usize,
                ));
            }
            "pv_history_clear" => {
                let id = msg["id"].as_u64().unwrap_or(0);
                browser_db::history_clear(None);
                eval(&history_page_js(
                    id,
                    msg["query"].as_str().unwrap_or(""),
                    msg["page"].as_u64().unwrap_or(0) as usize,
                    msg["limit"].as_u64().unwrap_or(25) as usize,
                ));
            }
            "pv_perms_list" => {
                let list = browser_db::perm_list();
                eval(&format!(
                    "window.__pvPerms && window.__pvPerms({})",
                    serde_json::to_string(&list).unwrap_or_else(|_| "[]".into())
                ));
            }
            "pv_perm_set" => {
                let host = msg["host"].as_str().unwrap_or("");
                let kind = msg["kind"].as_str().unwrap_or("");
                let allow = msg["allow"].as_bool().unwrap_or(false);
                browser_db::perm_set(host, kind, allow);
                let list = browser_db::perm_list();
                eval(&format!(
                    "window.__pvPerms && window.__pvPerms({})",
                    serde_json::to_string(&list).unwrap_or_else(|_| "[]".into())
                ));
            }
            "pv_perm_delete" => {
                let host = msg["host"].as_str().unwrap_or("");
                let kind = msg["kind"].as_str().unwrap_or("");
                browser_db::perm_delete(host, kind);
                let list = browser_db::perm_list();
                eval(&format!(
                    "window.__pvPerms && window.__pvPerms({})",
                    serde_json::to_string(&list).unwrap_or_else(|_| "[]".into())
                ));
            }
            "pv_clear_browsing_data" => {
                let range_secs = msg["rangeSecs"].as_u64().unwrap_or(0);
                let clear_history = msg["history"].as_bool().unwrap_or(false);
                let clear_cookies = msg["cookies"].as_bool().unwrap_or(false);
                let clear_cache = msg["cache"].as_bool().unwrap_or(false);
                self.clear_browsing_data(range_secs, clear_history, clear_cookies, clear_cache);
            }
            "pv_clear_site_data" => {
                let host = msg["host"].as_str().unwrap_or("");
                self.clear_site_data(host);
            }
            "pv_downloads_list" => self.push_downloads(),
            "pv_download_cancel" => {
                if let Some(id) = msg["id"].as_u64() { self.cancel_download(id); }
            }
            "pv_download_open" => {
                let path = msg["path"].as_str().unwrap_or("").to_string();
                if !path.is_empty() && Path::new(&path).exists() {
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
                if let Some(id) = msg["id"].as_u64() { self.remove_download(id); }
            }
            "pv_download_clear" => self.clear_downloads(),
            "copy" => {
                let text = msg["text"].as_str().unwrap_or("");
                qt_ffi::clipboard_set_text(text);
            }
            "clipboard_text" => {
                let id = msg["id"].as_u64().unwrap_or(0);
                let text = qt_ffi::clipboard_read_text().unwrap_or_default();
                let js = format!(
                    "window.__clipboardText && window.__clipboardText({}, {})",
                    id,
                    serde_json::to_string(&text).unwrap()
                );
                eval(&js);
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
            "files_list" => {
                let id = msg["id"].as_u64().unwrap_or(0);
                let path = msg["path"].as_str().unwrap_or("").to_string();
                let hidden = msg["hidden"].as_bool().unwrap_or(false);
                let tx = self.js_tx.clone();
                std::thread::spawn(move || {
                    let payload = files_listing(&path, hidden);
                    let _ = tx.send(format!(
                        "window.__filesList && window.__filesList({}, {})", id, payload
                    ));
                });
            }
            "file_url" => {
                let id = msg["id"].as_u64().unwrap_or(0);
                let path = msg["path"].as_str().unwrap_or("");
                let (port, _) = file_server();
                let payload = json!({
                    "url": file_url_for(path),
                    "base": format!("http://127.0.0.1:{port}")
                });
                eval(&format!("window.__fileUrl && window.__fileUrl({}, {})", id, payload));
            }
            "file_archive" => {
                let id = msg["id"].as_u64().unwrap_or(0);
                let path = msg["path"].as_str().unwrap_or("").to_string();
                let tx = self.js_tx.clone();
                std::thread::spawn(move || {
                    let payload = list_archive(&path);
                    let _ = tx.send(format!(
                        "window.__fileArchive && window.__fileArchive({}, {})", id, payload
                    ));
                });
            }
            "video_prepare" => {
                let id = msg["id"].as_u64().unwrap_or(0);
                let path = msg["path"].as_str().unwrap_or("").to_string();
                let tx = self.js_tx.clone();
                std::thread::spawn(move || {
                    let payload = video_prepare(&path);
                    let _ = tx.send(format!(
                        "window.__videoPrepare && window.__videoPrepare({}, {})", id, payload
                    ));
                });
            }
            "git_changes" => {
                let id = msg["id"].as_str().unwrap_or("").to_string();
                let tx = self.js_tx.clone();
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
                let tx = self.js_tx.clone();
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
            _ => return false,
        }
        true
    }
    /// Load adblock rules directly into the QtWebEngine IO-thread request interceptor.
    fn init_adblock(&self) {
        qt_ffi::adblock_set_rules(ADBLOCK_RULES_JSON);
        qt_ffi::adblock_set_enabled(self.st.borrow().adblock);
    }
    /// Push the fingerprint config to the Qt header interceptor, inject the JS shim into
    /// every open web tab (the shim is idempotent) and drop the cached egress IP.
    fn apply_identity(&self, cfg: &Value) {
        let http_cfg = identity_http_config(cfg);
        qt_ffi::identity_set_config(&http_cfg.to_string());
        let js = identity_spoof_js(cfg);
        let views: Vec<HqWebView> = self
            .st
            .borrow()
            .tabs
            .iter()
            .filter(|t| t.kind == "web")
            .map(|t| t.wv.clone())
            .collect();
        for wv in views {
            wv.set_identity_script(&js);
            wv.eval(&js);
        }
        identity_egress_cache_clear();
    }
    fn set_adblock(&self, enabled: bool, persist_cfg: bool) {
        let changed = {
            let mut s = self.st.borrow_mut();
            let c = s.adblock != enabled;
            s.adblock = enabled;
            c
        };
        if !changed && !persist_cfg { return; }
        qt_ffi::adblock_set_enabled(enabled);
        if persist_cfg {
            let mut cfg = load_config();
            if let Some(obj) = cfg.as_object_mut() {
                obj.insert("adBlock".into(), json!(enabled));
            }
            save_config(&cfg);
            self.eval_chrome(&format!(
                "window.__pvConfigSync && window.__pvConfigSync({})",
                json!({ "adBlock": enabled })
            ));
        }
        self.push_state();
    }
    fn push_downloads(&self) {
        let payload = self.downloads.borrow().payload();
        self.eval_chrome(&format!("window.__pvDownloads && window.__pvDownloads({})", payload));
    }
    fn cancel_download(&self, id: u64) {
        let dl = {
            let mut d = self.downloads.borrow_mut();
            if let Some(e) = d.entries.iter_mut().find(|x| x["id"].as_u64() == Some(id)) {
                if e["state"].as_str() == Some("active") {
                    e["state"] = json!("cancelled");
                    e["error"] = json!("");
                }
            }
            d.active.remove(&id)
        };
        if let Some(dl) = dl {
            dl.cancel();
        }
        downloads_save(&self.downloads.borrow().entries);
        self.push_downloads();
        self.push_state();
    }
    fn remove_download(&self, id: u64) {
        let mut d = self.downloads.borrow_mut();
        if d.active.contains_key(&id) { return; }
        d.entries.retain(|x| x["id"].as_u64() != Some(id));
        downloads_save(&d.entries);
        drop(d);
        self.push_downloads();
        self.push_state();
    }
    fn clear_downloads(&self) {
        let mut d = self.downloads.borrow_mut();
        downloads_clear_finished(&mut d.entries);
        downloads_save(&d.entries);
        drop(d);
        self.push_downloads();
        self.push_state();
    }
    /// Attach QtWebEngine download tracking directly on a HqProfile.
    fn attach_downloads_once(&self, profile: &HqProfile) {
        let pv = self.clone();
        profile.set_download_cb(move |dl, url, suggested, _mime, total_hint| {
            let url = url.to_string();
            let pending_pdf = pv.pending_pdf_tabs.borrow_mut().remove(&url);
            if let Some(pdf_tab_id) = pending_pdf {
                let cache_path = web_pdf_cache_path(&url);
                if let Some(parent) = cache_path.parent() {
                    let _ = std::fs::create_dir_all(parent);
                }
                let fname = cache_path.file_name().map(|s| s.to_string_lossy().into_owned()).unwrap_or_else(|| "doc.pdf".into());
                let dir = cache_path.parent().unwrap_or_else(|| Path::new("/tmp")).to_path_buf();
                let pv_pdf = pv.clone();
                let url_pdf = url.clone();
                dl.set_callbacks(
                    |_, _| {},
                    move |state, _err| {
                        if state != 1 { return; } // 1 = Completed
                        let path = web_pdf_cache_path(&url_pdf);
                        if !std::fs::metadata(&path).map(|m| m.len() > 0).unwrap_or(false) { return; }
                        let cfg = load_config();
                        let dark = resolved_theme(&cfg) == "dark";
                        let lang = cfg["lang"].as_str().unwrap_or("en");
                        let viewer_url = build_pdf_viewer_url(&path, dark, lang);
                        let pdf_title = pdf_title_from_url(&url_pdf);
                        pv_pdf.load_tab(pdf_tab_id, &viewer_url);
                        let s = pv_pdf.st.borrow();
                        if let Some(t) = s.tabs.iter().find(|t| t.id == pdf_tab_id) {
                            *t.title.borrow_mut() = pdf_title;
                        }
                        drop(s);
                        pv_pdf.push_state();
                    },
                );
                dl.accept(&dir, &fname);
                return;
            }
            let dir = downloads_default_dir();
            let fname = download_suggested_name(suggested);
            let mut dest = dir.join(&fname);
            let mut idx = 1u32;
            while dest.exists() {
                let stem = Path::new(&fname).file_stem().and_then(|s| s.to_str()).unwrap_or("download");
                let ext = Path::new(&fname).extension().and_then(|s| s.to_str()).map(|e| format!(".{e}")).unwrap_or_default();
                dest = dir.join(format!("{stem} ({idx}){ext}"));
                idx += 1;
            }
            let final_name = dest.file_name().map(|s| s.to_string_lossy().into_owned()).unwrap_or_else(|| fname.clone());
            let ts = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_secs()).unwrap_or(0);
            let id = {
                let mut d = pv.downloads.borrow_mut();
                let id = d.next_id;
                d.next_id += 1;
                let entry = json!({
                    "id": id,
                    "url": url,
                    "filename": final_name,
                    "path": dest.to_string_lossy().into_owned(),
                    "total": total_hint.max(0) as u64,
                    "received": 0u64,
                    "progress": 0.0f64,
                    "state": "active",
                    "error": "",
                    "ts": ts,
                });
                downloads_insert(&mut d.entries, entry);
                d.active.insert(id, dl.clone());
                id
            };
            pv.push_downloads();
            pv.push_state();

            let pv_prog = pv.clone();
            let last_push = Rc::new(Cell::new(std::time::Instant::now()));
            let pv_fin = pv.clone();
            dl.set_callbacks(
                move |received, total| {
                    let now = std::time::Instant::now();
                    if now.duration_since(last_push.get()) < Duration::from_millis(250) { return; }
                    last_push.set(now);
                    let r = received.max(0) as u64;
                    let t = total.max(0) as u64;
                    let progress = if t > 0 { (r as f64 / t as f64).clamp(0.0, 1.0) } else { 0.0 };
                    {
                        let mut d = pv_prog.downloads.borrow_mut();
                        if let Some(e) = d.entries.iter_mut().find(|x| x["id"].as_u64() == Some(id)) {
                            e["received"] = json!(r);
                            e["total"] = json!(t);
                            e["progress"] = json!(progress);
                        }
                    }
                    pv_prog.push_downloads();
                },
                move |state_code, err| {
                    // QtWebEngine: 1 = Completed, 2 = Cancelled, 3 = Interrupted
                    let (state, fname) = {
                        let mut d = pv_fin.downloads.borrow_mut();
                        d.active.remove(&id);
                        let mut out_state = String::new();
                        let mut out_name = String::new();
                        if let Some(e) = d.entries.iter_mut().find(|x| x["id"].as_u64() == Some(id)) {
                            if state_code == 1 {
                                e["state"] = json!("done");
                                e["progress"] = json!(1.0f64);
                            } else if state_code == 2 {
                                e["state"] = json!("cancelled");
                            } else if e["state"].as_str() != Some("cancelled") {
                                e["state"] = json!("failed");
                                e["error"] = json!(err);
                            }
                            out_state = e["state"].as_str().unwrap_or("").to_string();
                            out_name = e["filename"].as_str().unwrap_or("").to_string();
                        }
                        downloads_save(&d.entries);
                        (out_state, out_name)
                    };
                    if state == "done" {
                        notify("دانلود تمام شد", &fname);
                    } else if state == "failed" {
                        notify("دانلود ناموفق", &fname);
                    }
                    pv_fin.push_downloads();
                    pv_fin.push_state();
                },
            );
            dl.accept(&dir, &final_name);
        });
    }
    fn update_find_count(&self, idx: u32, total: u32) {
        let empty_q = self.find_bar.text().is_empty();
        if empty_q {
            self.find_bar.set_count("");
        } else if total == 0 {
            self.find_bar.set_count("0 / 0");
        } else if total >= u32::MAX {
            self.find_bar.set_count(&format!("{idx} / 1000+"));
        } else {
            self.find_bar.set_count(&format!("{idx} / {total}"));
        }
    }
    fn sync_find_pos(&self) {
        let extra = self.chrome_extra_h();
        let (undocked, fill, rtl, vertical, width, html_fs) = {
            let s = self.st.borrow();
            (s.undocked, s.fill, s.rtl, s.vertical, s.width, s.html_fullscreen)
        };
        if html_fs {
            self.find_bar.hide();
            return;
        }
        let (top, right) = if undocked {
            let base = if vertical { PV_VERT_WIDE_TOP } else { PV_WIDE_TOP };
            (base + extra + 8, 14)
        } else if fill {
            let base = 36 + if vertical { PV_VERT_WIDE_TOP } else { PV_WIDE_TOP };
            (base + extra + 8, 14)
        } else if !rtl {
            (pv_top(vertical, false) + extra + 8, 18)
        } else {
            let (ww, _) = self.window.size();
            (pv_top(vertical, false) + extra + 8, (ww - width + 18).max(14))
        };
        self.find_bar.set_pos(top, right);
    }
    fn find_open(&self) {
        let is_web = {
            let s = self.st.borrow();
            s.tabs.iter().find(|t| t.id == s.active).map(|t| {
                let u = t.url.borrow();
                t.kind == "web" && !u.is_empty() && u.as_str() != "about:blank"
            }).unwrap_or(false)
        };
        if !is_web { return; }
        let cfg = load_config();
        let fa = cfg["lang"].as_str() == Some("fa");
        let dark = resolved_browser_theme(&cfg) == "dark";
        self.find_bar.set_dark(dark);
        self.st.borrow_mut().find_open = true;
        self.sync_find_pos();
        self.find_bar.show(if fa { "جستجو در صفحه…" } else { "Find in page…" });
        let q = self.find_bar.text();
        if !q.is_empty() {
            self.find_query(&q);
        }
    }
    fn find_query(&self, q: &str) {
        self.st.borrow_mut().find_query = q.to_string();
        let active = {
            let s = self.st.borrow();
            s.tabs.iter().find(|t| t.id == s.active && t.kind == "web")
                .map(|t| (t.wv.clone(), t.find_idx.clone(), t.find_total.clone()))
        };
        let Some((wv, fidx, ftotal)) = active else { return; };
        if q.is_empty() {
            wv.find_stop();
            fidx.set(0);
            ftotal.set(0);
            self.update_find_count(0, 0);
            return;
        }
        wv.find(q, true);
    }
    fn find_step(&self, next: bool) {
        let q = self.st.borrow().find_query.clone();
        if q.is_empty() { return; }
        let active = {
            let s = self.st.borrow();
            s.tabs.iter().find(|t| t.id == s.active && t.kind == "web")
                .map(|t| t.wv.clone())
        };
        let Some(wv) = active else { return; };
        wv.find(&q, next);
    }
    fn find_close(&self) {
        self.st.borrow_mut().find_open = false;
        self.find_bar.hide();
        self.find_bar.set_count("");
        let active_wv = {
            let s = self.st.borrow();
            s.tabs.iter().find(|t| t.id == s.active && t.kind == "web").map(|t| t.wv.clone())
        };
        if let Some(wv) = active_wv {
            wv.find_stop();
            wv.focus();
        }
    }
    fn reopen_closed_tab(&self) {
        let last = self.st.borrow_mut().closed_tabs.pop();
        let Some((kind, url, container)) = last else { return; };
        match kind.as_str() {
            "files" => { let _ = self.open_kind_tab("files"); }
            "git" => { let _ = self.open_kind_tab("git"); }
            "downloads" => { let _ = self.open_internal_tab("downloads", if url.is_empty() { "hermes://downloads" } else { &url }); }
            "settings" => { let _ = self.open_internal_tab("settings", if url.is_empty() { "hermes://settings" } else { &url }); }
            "bookmarks" => { let _ = self.open_internal_tab("bookmarks", if url.is_empty() { "hermes://bookmarks" } else { &url }); }
            "history" => { let _ = self.open_internal_tab("history", if url.is_empty() { "hermes://history" } else { &url }); }
            _ if !url.is_empty() => {
                if let Some(site) = local_site_url(&url) {
                    let _ = self.open_url(&site, true);
                    return;
                }
                if let Some(local_path) = local_path_from_nav(&url) {
                    let _ = self.open_local_path(&local_path);
                    return;
                }
                let cid = if container != 0 && self.st.borrow().containers.iter().any(|c| c.id == container) {
                    container
                } else {
                    0
                };
                let id = self.add_tab_in(&url, cid);
                self.select(id);
                self.show();
            }
            _ => {}
        }
    }
    fn add_tab_background(&self, url: &str, private: bool, container: u64) -> u64 {
        if let Some((kind, canonical)) = parse_internal_page_url(url) {
            let id = self.add_tab_kind(&canonical, kind);
            self.push_state();
            return id;
        }
        let id = if private { self.add_private_tab(url) } else { self.add_tab_in(url, container) };
        self.push_state();
        id
    }
    fn print_active_tab(&self) {
        let wv = {
            let s = self.st.borrow();
            s.tabs.iter().find(|t| t.id == s.active && t.kind == "web").map(|t| t.wv.clone())
        };
        let Some(wv) = wv else { return; };
        let parent = self.active_parent_window();
        wv.print(&parent);
    }
    fn enter_html_fullscreen(&self) {
        let undocked = {
            let mut s = self.st.borrow_mut();
            if s.html_fullscreen { return; }
            s.html_fullscreen = true;
            s.undocked
        };
        self.hide_split_hint();
        self.status_pill.update("", false, 0, 0, false, false);
        self.find_bar.hide();
        if undocked {
            if let Some(u) = &*self.undock.borrow() {
                self.st.borrow_mut().was_win_fullscreen = is_fullscreen(&u.win);
                let (ww, hh) = u.win.size();
                self.set_host_rect(HqRect::new(0, 0, ww, hh));
                u.win.fullscreen();
            }
        } else {
            self.st.borrow_mut().was_win_fullscreen = is_fullscreen(&self.window);
            self.eval_chrome("window.__pvFullscreen && window.__pvFullscreen(true)");
            let (ww, hh) = self.window.size();
            self.set_host_rect(HqRect::new(0, 0, ww, hh));
            self.window.fullscreen();
        }
        self.sync_content();
        self.push_state();
    }
    fn leave_html_fullscreen(&self) {
        let (was_fs, undocked) = {
            let mut s = self.st.borrow_mut();
            if !s.html_fullscreen { return; }
            s.html_fullscreen = false;
            (s.was_win_fullscreen, s.undocked)
        };
        if undocked {
            if let Some(u) = &*self.undock.borrow() {
                if !was_fs { u.win.unfullscreen(); }
            }
        } else {
            if !was_fs { self.window.unfullscreen(); }
            self.eval_chrome("window.__pvFullscreen && window.__pvFullscreen(false)");
        }
        self.apply_geometry();
        self.sync_content();
        self.sync_host_top();
        self.sync_status();
        self.sync_find_pos();
        if self.st.borrow().find_open {
            let cfg = load_config();
            let fa = cfg["lang"].as_str() == Some("fa");
            self.find_bar.show(if fa { "جستجو در صفحه…" } else { "Find in page…" });
        }
        self.push_state();
    }
    fn handle_shortcut(&self, sc: PvShortcut) -> bool {
        let active_open = { let s = self.st.borrow(); s.open || s.undocked };
        match sc {
            PvShortcut::NewTab => { self.new_tab(); true }
            PvShortcut::FocusAddress => { self.focus_address(); true }
            PvShortcut::NewPrivateTab => { self.new_private_tab(); true }
            _ if !active_open => false,
            PvShortcut::SplitView => {
                if let Some(active) = self.active_id() {
                    if self.split_active_pair().is_some() {
                        self.split_clear(active);
                        self.apply_geometry();
                        self.sync_content();
                        self.push_state();
                    } else if self.split_active_ready().is_some() {
                        self.eval_chrome("window.__pvSplitPicker && window.__pvSplitPicker()");
                    }
                }
                true
            }
            PvShortcut::CloseTab => { self.close_active_tab(); true }
            PvShortcut::ReopenTab => { self.reopen_closed_tab(); true }
            PvShortcut::Find => { self.find_open(); true }
            PvShortcut::Reload => { let _ = self.nav_tab(None, "reload"); true }
            PvShortcut::ReloadHard => {
                self.with_tab(None, |t| if t.kind == "web" { t.wv.reload_hard(); });
                true
            }
            PvShortcut::Print => { self.print_active_tab(); true }
            PvShortcut::Bookmark => { self.toggle_bookmark(); true }
            PvShortcut::Bookmarks => {
                self.open_internal_tab("bookmarks", "hermes://bookmarks");
                true
            }
            PvShortcut::BookmarksBar => {
                let next = !self.st.borrow().show_bmbar;
                self.set_bmbar(next, true);
                true
            }
            PvShortcut::StatusBar => {
                let next = !self.st.borrow().show_statusbar;
                self.set_statusbar(next, true);
                true
            }
            PvShortcut::History => {
                self.open_internal_tab("history", "hermes://history");
                true
            }
            PvShortcut::Downloads => {
                self.open_internal_tab("downloads", "hermes://downloads");
                true
            }
            PvShortcut::Back => { let _ = self.nav_tab(None, "back"); true }
            PvShortcut::Forward => { let _ = self.nav_tab(None, "forward"); true }
            PvShortcut::NextTab | PvShortcut::PrevTab => {
                let target = {
                    let s = self.st.borrow();
                    let order = if s.all_view {
                        tab_display_order(&s.tabs)
                    } else {
                        tab_display_order_for_session(&s.tabs, s.active_session)
                    };
                    if order.len() < 2 { None } else {
                        let pos = order.iter().position(|&id| id == s.active).unwrap_or(0);
                        let next = if sc == PvShortcut::NextTab {
                            (pos + 1) % order.len()
                        } else {
                            (pos + order.len() - 1) % order.len()
                        };
                        Some(order[next])
                    }
                };
                if let Some(id) = target { self.select(id); }
                true
            }
            PvShortcut::TabIndex(i) => {
                let target = {
                    let s = self.st.borrow();
                    let order = if s.all_view {
                        tab_display_order(&s.tabs)
                    } else {
                        tab_display_order_for_session(&s.tabs, s.active_session)
                    };
                    order.get(i).copied()
                };
                if let Some(id) = target { self.select(id); }
                true
            }
            PvShortcut::TabLast => {
                let target = {
                    let s = self.st.borrow();
                    let order = if s.all_view {
                        tab_display_order(&s.tabs)
                    } else {
                        tab_display_order_for_session(&s.tabs, s.active_session)
                    };
                    order.last().copied()
                };
                if let Some(id) = target { self.select(id); }
                true
            }
            PvShortcut::ToggleSessions => {
                self.show();
                self.eval_chrome("window.__pvToggleSessions && window.__pvToggleSessions()");
                true
            }
            PvShortcut::PrevSession | PvShortcut::NextSession => {
                let target = {
                    let s = self.st.borrow();
                    if s.sessions.len() < 2 { None } else {
                        let pos = s.sessions.iter().position(|x| x.id == s.active_session).unwrap_or(0);
                        let next = if sc == PvShortcut::NextSession {
                            (pos + 1) % s.sessions.len()
                        } else {
                            (pos + s.sessions.len() - 1) % s.sessions.len()
                        };
                        Some(s.sessions[next].id)
                    }
                };
                if let Some(sid) = target { self.session_switch(sid); }
                true
            }
            PvShortcut::ToggleVerticalTabs => {
                let next = !self.st.borrow().vertical;
                let mut cfg = load_config();
                if let Some(obj) = cfg.as_object_mut() {
                    obj.insert("pvVertical".into(), json!(next));
                }
                save_config(&cfg);
                self.set_vertical(next);
                self.eval_chrome(&format!(
                    "window.__pvConfigSync && window.__pvConfigSync({})",
                    json!({ "pvVertical": next })
                ));
                true
            }
        }
    }
    fn reapply_all_user_content(&self) {
        let cfg = load_config();
        let (pf, fd) = {
            let s = self.st.borrow();
            (s.web_persian_font, s.web_force_dark)
        };
        let font = cfg["font"].as_str().unwrap_or("Vazirmatn").to_string();
        let scripts = userscripts_load();
        let s = self.st.borrow();
        for t in &s.tabs {
            if t.kind == "web" {
                apply_user_content_to_view(&t.wv, pf, fd, &font, &scripts);
            }
        }
    }
    fn set_reading_styles(&self, persian_font: bool, force_dark: bool) {
        let changed = {
            let mut s = self.st.borrow_mut();
            let c = s.web_persian_font != persian_font || s.web_force_dark != force_dark;
            s.web_persian_font = persian_font;
            s.web_force_dark = force_dark;
            c
        };
        if changed {
            self.reapply_all_user_content();
            self.push_state();
        }
    }
    fn mute_tab(&self, id: u64, muted: Option<bool>) {
        let changed = {
            let s = self.st.borrow();
            if let Some(t) = s.tabs.iter().find(|x| x.id == id && x.kind == "web") {
                let next = muted.unwrap_or_else(|| !t.wv.is_muted());
                t.wv.set_muted(next);
                true
            } else {
                false
            }
        };
        if changed { self.push_state(); }
    }
    fn ask_hermes(&self, prompt: &str) {
        self.window.present();
        if let Some(chat) = &*self.chat.borrow() {
            let js = format!(
                "window.__askHermesFromBrowser && window.__askHermesFromBrowser({})",
                serde_json::to_string(prompt).unwrap_or_else(|_| "\"\"".into())
            );
            chat.eval(&js);
        }
    }
    fn set_panel_ctx(&self, project: &str, root: &str, project_name: &str, project_color: &str) {
        let (changed, switch_to, auto_create) = {
            let mut s = self.st.borrow_mut();
            let proj_changed = s.panel_project != project;
            let any_changed = proj_changed
                || s.panel_root != root
                || s.panel_project_name != project_name
                || s.panel_project_color != project_color;
            if any_changed {
                s.panel_project = project.to_string();
                s.panel_root = root.to_string();
                s.panel_project_name = project_name.to_string();
                s.panel_project_color = project_color.to_string();
            }
            let mut switch_to: Option<u64> = None;
            let mut auto_create = false;
            if proj_changed && s.auto_project_session {
                let cur_proj = s.sessions.iter()
                    .find(|x| x.id == s.active_session)
                    .map(|x| x.project_id.clone())
                    .unwrap_or_default();
                if !project.is_empty() {
                    let pname_trim = project_name.trim();
                    let found_id = s.sessions.iter().find(|x| x.project_id == project).map(|x| x.id)
                        .or_else(|| {
                            if pname_trim.is_empty() {
                                None
                            } else {
                                let pos = s.sessions.iter().position(|x| {
                                    x.project_id.is_empty()
                                        && !x.name.is_empty()
                                        && x.name.eq_ignore_ascii_case(pname_trim)
                                });
                                if let Some(p) = pos {
                                    s.sessions[p].project_id = project.to_string();
                                    Some(s.sessions[p].id)
                                } else {
                                    None
                                }
                            }
                        });
                    if let Some(fid) = found_id {
                        if fid != s.active_session {
                            switch_to = Some(fid);
                        }
                    } else if (s.open || s.undocked) && !cur_proj.is_empty() && cur_proj != project && !pname_trim.is_empty() {
                        auto_create = true;
                    }
                } else if !cur_proj.is_empty() {
                    if let Some(def) = s.sessions.iter().find(|x| x.project_id.is_empty()) {
                        if def.id != s.active_session {
                            switch_to = Some(def.id);
                        }
                    }
                }
            }
            (any_changed, switch_to, auto_create)
        };
        if let Some(sid) = switch_to {
            self.session_switch(sid);
        } else if auto_create {
            let _ = self.ensure_project_session(project, project_name, project_color, true);
        } else if changed {
            self.push_state();
        }
    }
    fn maybe_ensure_project_session(&self, create_if_missing: bool) -> Option<u64> {
        let (enabled, pid, pname, pcol) = {
            let s = self.st.borrow();
            (s.auto_project_session, s.panel_project.clone(), s.panel_project_name.clone(), s.panel_project_color.clone())
        };
        if !enabled || pid.is_empty() || pname.trim().is_empty() {
            return None;
        }
        self.ensure_project_session(&pid, &pname, &pcol, create_if_missing)
    }
    fn ensure_project_session(&self, project_id: &str, name: &str, color_hint: &str, create_if_missing: bool) -> Option<u64> {
        let existing = {
            let mut s = self.st.borrow_mut();
            if let Some(found) = s.sessions.iter().find(|x| x.project_id == project_id) {
                Some(found.id)
            } else {
                let lower = name.trim().to_lowercase();
                if !lower.is_empty() {
                    if let Some(pos) = s.sessions.iter().position(|x| !x.name.is_empty() && x.name.to_lowercase() == lower) {
                        if s.sessions[pos].project_id.is_empty() {
                            s.sessions[pos].project_id = project_id.to_string();
                        }
                        Some(s.sessions[pos].id)
                    } else {
                        None
                    }
                } else {
                    None
                }
            }
        };
        if let Some(sid) = existing {
            if self.st.borrow().active_session != sid {
                self.session_switch(sid);
            }
            return Some(sid);
        }
        if !create_if_missing || name.trim().is_empty() {
            return None;
        }
        let color = session_color_from_hint(color_hint).unwrap_or_else(|| session_next_color(&self.st.borrow().sessions));
        self.session_create(name, &color, project_id, true, false).ok()
    }
    fn session_create(&self, name: &str, color: &str, project_id: &str, switch: bool, focus_addr: bool) -> Result<u64, &'static str> {
        let sid = {
            let mut s = self.st.borrow_mut();
            if s.sessions.len() >= SESSION_MAX {
                return Err("too_many");
            }
            let chosen_color = if color.trim().is_empty() {
                session_next_color(&s.sessions)
            } else {
                session_color(color.trim())
            };
            let (clean_name, clean_color) = session_validate(name, &chosen_color, 0, &s.sessions)?;
            let sid = s.session_next.max(1);
            s.session_next = sid + 1;
            s.sessions.push(PvSession {
                id: sid,
                name: clean_name,
                color: clean_color,
                active_tab: 0,
                project_id: project_id.trim().to_string(),
            });
            sid
        };
        if switch {
            self.session_switch(sid);
            if focus_addr {
                self.focus_address();
            }
        } else {
            self.push_state();
        }
        Ok(sid)
    }
    fn session_switch(&self, sid: u64) -> bool {
        let (ok, target_opt) = {
            let mut s = self.st.borrow_mut();
            if !s.sessions.iter().any(|x| x.id == sid) {
                return false;
            }
            let prev_sid = s.active_session;
            let prev_active = s.active;
            if prev_sid != sid && s.tabs.iter().any(|t| t.id == prev_active && t.session == prev_sid) {
                if let Some(prev) = s.sessions.iter_mut().find(|x| x.id == prev_sid) {
                    prev.active_tab = prev_active;
                }
            }
            s.active_session = sid;
            s.all_view = false;
            let saved_tab = s.sessions.iter().find(|x| x.id == sid).map(|x| x.active_tab).unwrap_or(0);
            let target = if saved_tab != 0 && s.tabs.iter().any(|t| t.id == saved_tab && t.session == sid) {
                Some(saved_tab)
            } else {
                s.tabs.iter().find(|t| t.session == sid).map(|t| t.id)
            };
            (true, target)
        };
        if !ok { return false; }
        let tid = match target_opt {
            Some(id) => id,
            None => self.add_tab("about:blank"),
        };
        self.select(tid);
        true
    }
    fn session_update(&self, sid: u64, name: Option<&str>, color: Option<&str>) -> Result<(), &'static str> {
        {
            let mut s = self.st.borrow_mut();
            let Some(pos) = s.sessions.iter().position(|x| x.id == sid) else {
                return Err("missing");
            };
            let want_name = name.map(str::trim);
            let want_color = color.map(str::trim).filter(|c| !c.is_empty());
            if let Some(n) = want_name {
                if n.is_empty() && s.sessions[pos].name.is_empty() {
                    // Keeping the unnamed default session unnamed is fine when only changing color.
                } else {
                    let c_ref = want_color.unwrap_or(&s.sessions[pos].color);
                    let (clean_name, _) = session_validate(n, c_ref, sid, &s.sessions)?;
                    s.sessions[pos].name = clean_name;
                }
            }
            if let Some(c) = want_color {
                s.sessions[pos].color = session_color(c);
            }
        }
        self.push_state();
        Ok(())
    }
    fn session_delete(&self, sid: u64, move_to: Option<u64>) -> Result<(), &'static str> {
        let (close_ids, was_active, prev_active, next_sid) = {
            let s = self.st.borrow();
            if is_default_session_id(sid, &s.sessions) {
                return Err("default_session");
            }
            if s.sessions.len() <= 1 {
                return Err("last_session");
            }
            let Some(pos) = s.sessions.iter().position(|x| x.id == sid) else {
                return Err("missing");
            };
            if let Some(dst) = move_to {
                if dst == sid || !s.sessions.iter().any(|x| x.id == dst) {
                    return Err("invalid_target");
                }
                let blank_ids: Vec<u64> = s.tabs.iter()
                    .filter(|t| t.session == sid && is_blank_new_tab_info(t.kind, &t.url.borrow()))
                    .map(|t| t.id)
                    .collect();
                (blank_ids, s.active_session == sid, s.active, dst)
            } else {
                let ids: Vec<u64> = s.tabs.iter().filter(|t| t.session == sid).map(|t| t.id).collect();
                let was_active = s.active_session == sid;
                let remaining: Vec<u64> = s.sessions.iter().filter(|x| x.id != sid).map(|x| x.id).collect();
                let next_sid = remaining[pos.min(remaining.len() - 1)];
                (ids, was_active, s.active, next_sid)
            }
        };
        for id in &close_ids {
            self.pip_release_tab(*id);
        }
        let (removed, select_after) = if let Some(dst) = move_to {
            let mut s = self.st.borrow_mut();
            let mut rem = Vec::new();
            let mut kept = Vec::new();
            let mut first_moved: Option<u64> = None;
            let mut prev_active_moved = false;
            for mut t in s.tabs.drain(..) {
                if t.session == sid {
                    if is_blank_new_tab_info(t.kind, &t.url.borrow()) {
                        rem.push(t);
                    } else {
                        if first_moved.is_none() {
                            first_moved = Some(t.id);
                        }
                        if t.id == prev_active {
                            prev_active_moved = true;
                        }
                        t.session = dst;
                        kept.push(t);
                    }
                } else {
                    kept.push(t);
                }
            }
            s.tabs = kept;
            for g in &mut s.groups {
                if g.session == sid {
                    g.session = dst;
                }
            }
            s.sessions.retain(|x| x.id != sid);
            prune_groups_in(&mut s);
            let sel = if was_active {
                s.active_session = dst;
                s.all_view = false;
                if prev_active_moved {
                    if let Some(d) = s.sessions.iter_mut().find(|x| x.id == dst) {
                        d.active_tab = prev_active;
                    }
                    Some(prev_active)
                } else if let Some(fid) = first_moved {
                    if let Some(d) = s.sessions.iter_mut().find(|x| x.id == dst) {
                        d.active_tab = fid;
                    }
                    Some(fid)
                } else {
                    None
                }
            } else {
                let dst_valid = s.sessions.iter()
                    .find(|x| x.id == dst)
                    .map(|x| x.active_tab != 0 && s.tabs.iter().any(|t| t.id == x.active_tab && t.session == dst))
                    .unwrap_or(false);
                if !dst_valid {
                    if let Some(fid) = first_moved {
                        if let Some(d) = s.sessions.iter_mut().find(|x| x.id == dst) {
                            d.active_tab = fid;
                        }
                    }
                }
                None
            };
            (rem, sel)
        } else {
            let mut s = self.st.borrow_mut();
            let (rem, kept): (Vec<PvTab>, Vec<PvTab>) = s.tabs.drain(..).partition(|t| t.session == sid);
            s.tabs = kept;
            s.groups.retain(|g| g.session != sid);
            s.sessions.retain(|x| x.id != sid);
            if was_active {
                s.active_session = next_sid;
                s.all_view = false;
            }
            prune_groups_in(&mut s);
            (rem, None)
        };
        for tab in &removed {
            self.vault.login_clear(tab.id);
        }
        for tab in removed {
            self.remove_webview_all(&tab.wv);
            tab.wv.destroy();
        }
        if was_active {
            if let Some(tid) = select_after {
                self.select(tid);
            } else {
                self.session_switch(next_sid);
            }
        } else {
            self.apply_geometry();
            self.sync_content();
            self.push_state();
        }
        Ok(())
    }
    fn move_tab_to_session(&self, tab_id: u64, target_sid: u64) -> bool {
        let had_split = {
            let s = self.st.borrow();
            if !s.sessions.iter().any(|x| x.id == target_sid) {
                return false;
            }
            let Some(t) = s.tabs.iter().find(|t| t.id == tab_id) else {
                return false;
            };
            if t.session == target_sid {
                return false;
            }
            t.split != 0
        };
        if had_split {
            self.split_clear(tab_id);
        }
        let (was_active, old_sid, next_in_old) = {
            let mut s = self.st.borrow_mut();
            if !s.sessions.iter().any(|x| x.id == target_sid) {
                return false;
            }
            let Some(pos) = s.tabs.iter().position(|t| t.id == tab_id) else {
                return false;
            };
            let old_sid = s.tabs[pos].session;
            if old_sid == target_sid {
                return false;
            }
            let was_active = s.active == tab_id;
            s.tabs[pos].session = target_sid;
            s.tabs[pos].group = 0;
            prune_groups_in(&mut s);
            let target_active_ok = s.sessions.iter()
                .find(|x| x.id == target_sid)
                .map(|x| x.active_tab != 0 && s.tabs.iter().any(|t| t.id == x.active_tab && t.session == target_sid))
                .unwrap_or(false);
            if !target_active_ok {
                if let Some(target_sess) = s.sessions.iter_mut().find(|x| x.id == target_sid) {
                    target_sess.active_tab = tab_id;
                }
            }
            let next_in_old = if was_active {
                s.tabs.iter().find(|t| t.session == old_sid).map(|t| t.id)
            } else {
                None
            };
            (was_active, old_sid, next_in_old)
        };
        if was_active {
            let nid = match next_in_old {
                Some(id) => id,
                None => {
                    let id = self.add_tab("about:blank");
                    if let Some(t) = self.st.borrow_mut().tabs.iter_mut().find(|x| x.id == id) {
                        t.session = old_sid;
                    }
                    id
                }
            };
            self.select(nid);
        } else {
            if had_split {
                self.apply_geometry();
                self.sync_content();
            }
            self.push_state();
        }
        true
    }
    fn set_tab_session(&self, id: u64, sid: u64) {
        if let Some(t) = self.st.borrow_mut().tabs.iter_mut().find(|x| x.id == id) {
            t.session = sid;
        }
    }
    fn bump_meta(&self) {
        self.meta_ver.set(self.meta_ver.get().wrapping_add(1).max(1));
    }
    fn push_state(&self) {
        if self.push_pending.replace(true) {
            return;
        }
        let ctl = self.clone();
        qt_ffi::post_idle(move || ctl.push_state_now());
    }
    fn push_state_soon(&self) {
        if self.push_pending.get() || self.push_soon_pending.replace(true) {
            return;
        }
        let ctl = self.clone();
        qt_ffi::timeout_once(Duration::from_millis(32), move || ctl.push_state_now());
    }
    fn schedule_save_session(&self) {
        if !SAVE_SESSION_ENABLED.load(Ordering::Relaxed) { return; }
        if self.session_save_pending.replace(true) { return; }
        let ctl = self.clone();
        qt_ffi::timeout_once(Duration::from_millis(600), move || {
            ctl.session_save_pending.set(false);
            ctl.save_session();
        });
    }
    fn push_state_now(&self) {
        self.push_pending.set(false);
        self.push_soon_pending.set(false);
        // Refresh the native host geometry before reading the saved rects: a chrome-extra row
        // (save-password bar, split switcher) changes areaRect and must be in this payload.
        self.sync_host_top();
        let (split_narrow, split_wide) = self.split_flags();
        let active_dl = self.downloads.borrow().active_count();
        let cur_ver = self.meta_ver.get();
        let (bms_val, bm_folders, top_sites_val, creds_val, bm_urls) = {
            let mut mc = self.meta_cache.borrow_mut();
            let valid = mc.as_ref().map(|t| t.0 == cur_ver).unwrap_or(false);
            if !valid {
                let bm_data = browser_db::bookmarks_list();
                let favs = favicons_load();
                let bms: Vec<Value> = bm_data["items"]
                    .as_array()
                    .cloned()
                    .unwrap_or_default()
                    .into_iter()
                    .map(|mut item| {
                        if let Some(obj) = item.as_object_mut() {
                            let url = obj.get("url").and_then(|v| v.as_str()).unwrap_or("").to_string();
                            if !url.is_empty() && obj.get("favicon").and_then(|v| v.as_str()).unwrap_or("").is_empty() {
                                let fav = favicon_for(&favs, &url);
                                if !fav.is_empty() {
                                    obj.insert("favicon".into(), json!(fav));
                                }
                            }
                        }
                        item
                    })
                    .collect();
                let bm_folders = bm_data["folders"].clone();
                let bm_urls: std::collections::HashSet<String> = bms
                    .iter()
                    .filter_map(|e| e["url"].as_str().map(String::from))
                    .collect();
                let top_sites: Vec<Value> = browser_db::history_top_sites(8)
                    .as_array()
                    .cloned()
                    .unwrap_or_default()
                    .into_iter()
                    .map(|mut item| {
                        if let Some(obj) = item.as_object_mut() {
                            let url = obj.get("url").and_then(|v| v.as_str()).unwrap_or("").to_string();
                            if !url.is_empty() {
                                let fav = favicon_for(&favs, &url);
                                if !fav.is_empty() {
                                    obj.insert("favicon".into(), json!(fav));
                                }
                            }
                        }
                        item
                    })
                    .collect();
                let creds = Value::Array(passwords_public(&passwords_load()));
                *mc = Some((cur_ver, Value::Array(bms), bm_folders, Value::Array(top_sites), creds, bm_urls));
            }
            let c = mc.as_ref().unwrap();
            (c.1.clone(), c.2.clone(), c.3.clone(), c.4.clone(), c.5.clone())
        };
        let payload = {
            let s = self.st.borrow();
            let in_all = s.all_view;
            let pip_tab = match self.pip.borrow().as_ref() {
                Some(p) => match (&p.kind, p.source) {
                    (PipKind::Reparent { .. }, PipSource::Web(id)) => Some(id),
                    _ => None,
                },
                None => None,
            };
            let pip = pip_tab.map(|id| json!({ "web": true, "tab": id, "active": id == s.active }));
            let host_rect = s.host_rect;
            let pending = s.pending_cred.as_ref().map(|p| json!({ "host": p["host"], "username": p["username"] }));
            let containers: Vec<Value> = s.containers.iter()
                .map(|c| json!({ "id": c.id, "name": c.name, "color": c.color }))
                .collect();
            let groups: Vec<Value> = s.groups.iter()
                .filter(|g| in_all || g.session == s.active_session)
                .map(|g| json!({ "id": g.id, "name": g.name, "color": g.color, "collapsed": g.collapsed }))
                .collect();
            let sessions: Vec<Value> = s.sessions.iter().map(|sess| {
                let tab_count = s.tabs.iter().filter(|t| t.session == sess.id).count();
                let content_tab_count = s.tabs.iter()
                    .filter(|t| t.session == sess.id && !is_blank_new_tab_info(t.kind, &t.url.borrow()))
                    .count();
                let pinned_count = s.tabs.iter().filter(|t| t.session == sess.id && t.pinned).count();
                let playing_audio = s.tabs.iter().any(|t| t.session == sess.id && t.kind == "web" && t.wv.is_playing_audio());
                json!({
                    "id": sess.id,
                    "name": sess.name,
                    "color": sess.color,
                    "active": !in_all && sess.id == s.active_session,
                    "isDefault": is_default_session_id(sess.id, &s.sessions),
                    "tabCount": tab_count,
                    "contentTabCount": content_tab_count,
                    "pinnedCount": pinned_count,
                    "playingAudio": playing_audio,
                    "projectId": sess.project_id,
                })
            }).collect();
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
            let tab_json = |t: &PvTab| -> Value {
                let tab_url = t.url.borrow().clone();
                let fav = {
                    let mut f = t.favicon.borrow_mut();
                    // Restored/pinned tabs show their cached icon immediately, before load.
                    if t.kind == "web" && f.is_empty() && !t.private {
                        let cached = favicon_lookup(&tab_url);
                        if !cached.is_empty() { *f = cached; }
                    }
                    (*f).clone()
                };
                let st_str = t.status.borrow().clone();
                let loading = t.kind == "web" && matches!(st_str.as_str(), "connecting" | "redirecting" | "loading");
                let err_val = t.error.borrow().as_ref().map(|e| json!({
                    "url": e.url,
                    "host": e.host,
                    "category": e.category,
                    "code": e.code,
                    "domain": e.domain,
                    "rawError": e.raw_error,
                    "isLocal": e.is_local,
                }));
                json!({
                    "id": t.id,
                    "kind": t.kind,
                    "private": t.private,
                    "url": tab_url,
                    "title": t.title.borrow().clone(),
                    "status": st_str,
                    "error": err_val,
                    "loading": loading,
                    "active": t.id == s.active,
                    "can_back": t.kind == "web" && t.wv.can_back(),
                    "can_forward": t.kind == "web" && t.wv.can_forward(),
                    "bookmarked": t.kind == "web" && bm_urls.contains(tab_url.as_str()),
                    "pinned": t.pinned,
                    "unloaded": t.unloaded.get(),
                    "playingAudio": t.kind == "web" && t.wv.is_playing_audio(),
                    "muted": t.kind == "web" && t.wv.is_muted(),
                    "favicon": fav,
                    "zoom": if t.kind == "web" { t.wv.zoom() } else { 1.0 },
                    "container": t.container,
                    "group": t.group,
                    "split": t.split,
                    "splitAxis": if t.split_axis { "v" } else { "h" },
                    "splitRatio": split_ratio_clamp(t.split_ratio),
                    "session": t.session,
                })
            };
            let all_tabs: Vec<Value> = s.tabs.iter().map(&tab_json).collect();
            let tabs: Vec<Value> = if in_all {
                all_tabs.clone()
            } else {
                all_tabs.iter().filter(|v| v["session"] == json!(s.active_session)).cloned().collect()
            };
            let extra_h = (if s.show_bmbar { 26 } else { 0 })
                + (if s.pending_cred.is_some() { 30 } else { 0 })
                + (if split_narrow { SPLIT_BAR_H } else { 0 });
            let active_hover = s.tabs.iter().find(|t| t.id == s.active)
                .map(|t| if t.kind == "web" { t.hover_url.borrow().clone() } else { String::new() })
                .unwrap_or_default();
            let proxy_on = load_config()["proxyOn"].as_bool().unwrap_or(true);
            let adblock_blocked = qt_ffi::adblock_blocked_count();
            let area_rect = s.area_rect;
            json!({
                "open": s.open && !s.undocked,
                "undocked": s.undocked,
                "panelProject": s.panel_project,
                "panelProjectName": s.panel_project_name,
                "panelProjectColor": s.panel_project_color,
                "panelRoot": s.panel_root,
                "filesOpen": s.files_open.as_ref().map(|(seq, path, is_dir)| json!({
                    "seq": seq,
                    "path": path,
                    "isDir": is_dir,
                })),
                "overlay": s.overlay,
                "fill": s.fill,
                "width": s.width,
                "active": s.active,
                "activeSession": s.active_session,
                "sessions": sessions,
                "tabs": tabs,
                "allTabs": all_tabs,
                "allView": in_all,
                "containers": containers,
                "groups": groups,
                "hibernated": hibernated,
                "hibTabs": hib_tabs,
                "showBookmarksBar": s.show_bmbar,
                "showStatusBar": s.show_statusbar,
                "statusBarH": PV_STATUSBAR_H,
                "adblockBlocked": adblock_blocked,
                "proxyOn": proxy_on,
                "hoverUrl": active_hover,
                "chromeExtra": extra_h,
                "passwordsEncrypted": passwords_is_encrypted(),
                "pendingCred": pending,
                "findOpen": s.find_open,
                "adblock": s.adblock,
                "webPersianFont": s.web_persian_font,
                "webForceDark": s.web_force_dark,
                "activeDownloads": active_dl,
                "canReopen": !s.closed_tabs.is_empty(),
                "hostRect": {
                    "x": host_rect.x(),
                    "y": host_rect.y(),
                    "w": host_rect.width(),
                    "h": host_rect.height(),
                },
                "areaRect": {
                    "x": area_rect.x(),
                    "y": area_rect.y(),
                    "w": area_rect.width(),
                    "h": area_rect.height(),
                },
                "splitNarrow": split_narrow,
                "splitWide": split_wide,
                "pip": pip,
            })
        };
        self.sync_status();
        if split_wide {
            if let Some((left, right, _, _)) = self.split_active_pair() {
                let active = self.st.borrow().active;
                let partner = if active == left { right } else { left };
                self.sync_split_overlays(true, active, partner);
            }
        }
        if let Some(chat) = &*self.chat.borrow() {
            let mut p = payload.clone();
            if let Some(o) = p.as_object_mut() {
                if self.chat_meta_ver.get() != cur_ver {
                    o.insert("bookmarks".into(), bms_val.clone());
                    o.insert("bookmarkFolders".into(), bm_folders.clone());
                    o.insert("topSites".into(), top_sites_val.clone());
                    o.insert("creds".into(), creds_val.clone());
                    self.chat_meta_ver.set(cur_ver);
                } else {
                    o.insert("metaSkipped".into(), json!(true));
                }
            }
            chat.eval(&format!(
                "window.__previewState && window.__previewState({})", p
            ));
            // Persist the open tabs for the next launch (only once the UI is attached, so the
            // startup restore over a half-built tab list never overwrites the saved session).
            self.schedule_save_session();
        }
        // The detached window's chrome is a second copy of the same HTML: keep it in step.
        if let Some(u) = &*self.undock.borrow() {
            let mut p = payload;
            if let Some(o) = p.as_object_mut() {
                o.insert("open".into(), json!(true));
                if self.det_meta_ver.get() != cur_ver {
                    o.insert("bookmarks".into(), bms_val);
                    o.insert("bookmarkFolders".into(), bm_folders);
                    o.insert("topSites".into(), top_sites_val);
                    o.insert("creds".into(), creds_val);
                    self.det_meta_ver.set(cur_ver);
                } else {
                    o.insert("metaSkipped".into(), json!(true));
                }
            }
            u.chrome.eval(&format!(
                "window.__previewState && window.__previewState({})", p
            ));
        }
    }
    /// Place/show the bottom-left status pill for the active tab's load phase or hovered link URL.
    fn sync_status(&self) {
        let (open, undocked, fill, rtl, width, html_fs, show_sb, status, hover) = {
            let s = self.st.borrow();
            let active = s.tabs.iter().find(|t| t.id == s.active);
            let st = active
                .map(|t| if t.kind == "web" { t.status.borrow().clone() } else { String::new() })
                .unwrap_or_default();
            let hv = active
                .map(|t| if t.kind == "web" { t.hover_url.borrow().clone() } else { String::new() })
                .unwrap_or_default();
            (s.open, s.undocked, s.fill, s.rtl, s.width, s.html_fullscreen, s.show_statusbar, st, hv)
        };
        if html_fs {
            self.status_pill.update("", false, 0, 0, false, false);
            self.find_bar.hide();
            return;
        }
        let cfg = load_config();
        let fa = cfg["lang"].as_str() == Some("fa");
        let dark = resolved_browser_theme(&cfg) == "dark";
        let load_text = pv_status_text(&status, fa);
        if show_sb && (open || undocked) {
            self.status_pill.update("", false, 0, 0, false, dark);
            let payload = json!({
                "status": status,
                "text": load_text,
                "hover": hover,
                "blocked": qt_ffi::adblock_blocked_count(),
            });
            self.eval_chrome(&format!(
                "window.__pvStatusBar && window.__pvStatusBar({})",
                payload
            ));
            return;
        }
        let (text, is_rtl) = if !load_text.is_empty() {
            (load_text.to_string(), fa)
        } else if !hover.is_empty() {
            (hover, false)
        } else {
            (String::new(), false)
        };
        let show = (open || undocked) && !text.is_empty();
        if !show {
            self.status_pill.update("", false, 0, 0, false, dark);
            return;
        }
        let strip = self.current_vtab_strip();
        let (left, bottom) = if undocked {
            (12 + strip, 12)
        } else if fill {
            (12 + strip, 12)
        } else if rtl {
            (24 + strip, 24)
        } else {
            let (ww, _) = self.window.size();
            ((ww - width + 18 + strip).max(12), 24)
        };
        self.status_pill.update(&text, is_rtl, left, bottom, true, dark);
    }
    /// The save-password and bookmarks bars each grow the HTML chrome; the native host follows.
    fn sync_host_top(&self) {
        self.apply_geometry();
        self.sync_find_pos();
    }
    fn new_tab(&self) {
        let c = self.new_tab_container();
        let id = self.add_tab_in("about:blank", c);
        self.select(id);
        // Same as Ctrl+L: the new page's WebView takes keyboard focus, so the address bar
        // only gets typing after the UI WebView grabs focus back (JS focus() alone can't).
        self.focus_address();
    }
    fn new_private_tab(&self) {
        let id = self.add_private_tab("about:blank");
        self.select(id);
        self.focus_address();
    }
    /// Ctrl+W: close the active tab (its `close_tab` hides the pane when it was the last one).
    fn close_active_tab(&self) {
        if !self.st.borrow().open { return; }
        if let Some(id) = self.active_id() { self.close_tab(id); }
    }
    /// Ctrl+L: open the browser if needed and put keyboard focus on the address bar, selected.
    fn focus_address(&self) {
        if self.active_id().is_none() {
            let id = self.add_tab("about:blank");
            self.select(id);
        }
        self.show();
        if let Some(u) = &*self.undock.borrow() {
            u.chrome.focus();
            u.chrome.eval("window.__focusAddress && window.__focusAddress()");
            return;
        }
        if let Some(chat) = &*self.chat.borrow() {
            chat.focus();
            chat.eval("window.__focusAddress && window.__focusAddress()");
        }
    }
    fn set_pinned(&self, id: u64, pinned: bool) {
        let had_split = self.st.borrow().tabs.iter().any(|t| t.id == id && t.split != 0);
        if had_split {
            self.split_clear(id);
        }
        let found = {
            let mut s = self.st.borrow_mut();
            match s.tabs.iter().position(|t| t.id == id) {
                Some(pos) => {
                    {
                        let t = &mut s.tabs[pos];
                        t.pinned = pinned;
                        if pinned { t.group = 0; }
                    }
                    prune_groups_in(&mut s);
                    true
                }
                None => false,
            }
        };
        if found && had_split {
            self.apply_geometry();
            self.sync_content();
        }
        if found { self.push_state(); }
    }
    fn pv_group_new(&self, tabs: &[u64], color: &str, name: &str) -> Option<u64> {
        let had_split = {
            let s = self.st.borrow();
            let sid = s.active_session;
            let eligible = tabs.iter().any(|id| {
                s.tabs.iter().any(|t| t.id == *id && t.session == sid && !t.private && !t.pinned)
            });
            if !eligible {
                return None;
            }
            s.tabs.iter().any(|t| tabs.contains(&t.id) && t.split != 0)
        };
        if had_split {
            for id in tabs {
                self.split_clear(*id);
            }
        }
        let gid = {
            let mut s = self.st.borrow_mut();
            let sid = s.active_session;
            let eligible = tabs.iter().any(|id| {
                s.tabs.iter().any(|t| t.id == *id && t.session == sid && !t.private && !t.pinned)
            });
            if !eligible { return None; }
            let gid = s.group_next.max(1);
            s.group_next = gid + 1;
            s.groups.push(PvGroup {
                id: gid,
                name: group_name_clean(name),
                color: group_color(color),
                collapsed: false,
                session: sid,
            });
            let old = std::mem::take(&mut s.tabs);
            let mut rest = Vec::with_capacity(old.len());
            let mut block = Vec::new();
            let mut insert_at: Option<usize> = None;
            for t in old {
                let selected = tabs.contains(&t.id) && t.session == sid && !t.private && !t.pinned;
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
        if had_split {
            self.apply_geometry();
            self.sync_content();
        }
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
                let sid = s.groups[idx].session;
                if s.tabs.iter().any(|t| t.id == s.active && t.session == sid && t.group == gid) {
                    let ai = s.tabs.iter().position(|t| t.id == s.active).unwrap_or(0);
                    let hidden_groups: Vec<u64> = s.groups.iter().filter(|g| g.session == sid && g.collapsed).map(|g| g.id).collect();
                    let mut visible: Option<(usize, u64)> = None;
                    let mut any_out: Option<(usize, u64)> = None;
                    for (i, t) in s.tabs.iter().enumerate() {
                        if t.session != sid || t.group == gid { continue; }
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
                        // Every outside tab is in a collapsed group: pick the nearest hard tab
                        // anyway and re-open its group so the selection is actually visible.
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
        {
            let ids: Vec<u64> = {
                let s = self.st.borrow();
                if !s.groups.iter().any(|g| g.id == gid) { return; }
                s.tabs.iter().filter(|t| t.group == gid).map(|t| t.id).collect()
            };
            for id in ids { self.pip_release_tab(id); }
        }
        let (removed, was_active, next) = {
            let mut s = self.st.borrow_mut();
            let Some(gsid) = s.groups.iter().find(|g| g.id == gid).map(|g| g.session) else { return; };
            let was_active = s.tabs.iter().any(|t| t.id == s.active && t.group == gid && t.session == gsid);
            let at = s.tabs.iter().position(|t| t.group == gid && t.session == gsid).unwrap_or(0);
            let mut removed = Vec::new();
            let mut i = 0;
            while i < s.tabs.len() {
                if s.tabs[i].group != gid || s.tabs[i].session != gsid { i += 1; continue; }
                let tab = s.tabs.remove(i);
                self.vault.login_clear(tab.id);
                if !tab.private {
                    let u = tab.url.borrow().clone();
                    if tab.kind != "web" || (!u.is_empty() && u != "about:blank") {
                        closed_tabs_push(&mut s.closed_tabs, tab.kind, &u, tab.container);
                    }
                }
                removed.push(tab);
            }
            prune_groups_in(&mut s);
            let sess_tabs: Vec<u64> = s.tabs.iter().filter(|t| t.session == gsid).map(|t| t.id).collect();
            let next = if sess_tabs.is_empty() {
                None
            } else {
                Some(sess_tabs[at.min(sess_tabs.len() - 1)])
            };
            (removed, was_active, next)
        };
        for tab in removed {
            self.remove_webview_all(&tab.wv);
            tab.wv.destroy();
        }
        match next {
            Some(nid) => {
                if was_active {
                    self.select(nid);
                } else {
                    self.apply_geometry();
                    self.sync_content();
                    self.push_state();
                }
            }
            None => { self.hide(); }
        }
    }
    fn pull_tabs_for_hibernate(&self, ids: &[u64], gids: &[u64]) -> (Vec<PvTab>, Option<u64>, bool) {
        let mut s = self.st.borrow_mut();
        let active_removed = ids.contains(&s.active);
        let active_idx = s.tabs.iter().position(|t| t.id == s.active).unwrap_or(0);
        let (mut removed, kept): (Vec<PvTab>, Vec<PvTab>) = s.tabs.drain(..).partition(|t| ids.contains(&t.id));
        for t in &removed {
            self.vault.login_clear(t.id);
        }
        s.tabs = kept;
        for t in s.tabs.iter_mut() {
            if t.split != 0 && ids.contains(&t.split) {
                t.split = 0;
            }
        }
        for t in removed.iter_mut() {
            t.split = 0;
        }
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
        for t in removed {
            self.remove_webview_all(&t.wv);
            t.wv.destroy();
        }
        if empty { self.new_tab(); }
        else if let Some(id) = next { self.select(id); }
        else {
            self.apply_geometry();
            self.sync_content();
            self.push_state();
        }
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
            } else if let Some(def_url) = internal_default_url(kind) {
                let raw_u = t["url"].as_str().unwrap_or("");
                let u = parse_internal_page_url(raw_u)
                    .filter(|(k, _)| *k == kind)
                    .map(|(_, c)| c)
                    .unwrap_or_else(|| def_url.to_string());
                let static_kind: &'static str = match kind {
                    "settings" => "settings",
                    "downloads" => "downloads",
                    "bookmarks" => "bookmarks",
                    "history" => "history",
                    _ => "downloads",
                };
                self.add_tab_kind(&u, static_kind)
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
                let sid = s.active_session;
                s.groups.push(PvGroup { id: gid, name, color, collapsed: false, session: sid });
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
        for t in removed {
            self.remove_webview_all(&t.wv);
            t.wv.destroy();
        }
        if empty { self.new_tab(); }
        else if let Some(id) = next { self.select(id); }
        else {
            self.apply_geometry();
            self.sync_content();
            self.push_state();
        }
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
        self.focus_address();
    }
    fn pv_tab_group(&self, tab_id: u64, group: u64) {
        let had_split = {
            let s = self.st.borrow();
            let Some(t) = s.tabs.iter().find(|t| t.id == tab_id) else { return; };
            if t.private || t.pinned { return; }
            if group != 0 && !s.groups.iter().any(|g| g.id == group) { return; }
            t.split != 0
        };
        if had_split {
            self.split_clear(tab_id);
        }
        {
            let mut s = self.st.borrow_mut();
            let Some(pos) = s.tabs.iter().position(|t| t.id == tab_id) else { return; };
            if s.tabs[pos].private || s.tabs[pos].pinned { return; }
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
        if had_split {
            self.apply_geometry();
            self.sync_content();
        }
        self.push_state();
    }
    fn pv_tab_drop(&self, tab_id: u64, before: Option<u64>, group: u64) {
        let mut before = before;
        let (order, pinned, private, old_group, target_pinned, had_split) = {
            let s = self.st.borrow();
            let Some(t) = s.tabs.iter().find(|t| t.id == tab_id) else { return; };
            if let Some(b) = before {
                if b != tab_id {
                    if let Some(bi) = s.tabs.iter().position(|x| x.id == b) {
                        let partner = s.tabs[bi].split;
                        if partner != 0
                            && partner != b
                            && partner != tab_id
                            && bi > 0
                            && s.tabs[bi - 1].id == partner
                        {
                            before = Some(partner);
                        }
                    }
                }
            }
            let target_pinned = match before {
                Some(b) if b != tab_id => s.tabs.iter().find(|t| t.id == b).map(|t| t.pinned),
                _ => None,
            };
            (
                s.tabs.iter().map(|t| t.id).collect::<Vec<u64>>(),
                t.pinned,
                t.private,
                t.group,
                target_pinned,
                t.split != 0,
            )
        };
        if pinned && !matches!(before, Some(b) if b != tab_id && target_pinned == Some(true)) {
            return;
        }
        if had_split {
            self.split_clear(tab_id);
        }
        let new_order = tab_drop_order(&order, tab_id, before);
        {
            let mut s = self.st.borrow_mut();
            let new_group = if pinned || private {
                0
            } else if group == 0 || s.groups.iter().any(|g| g.id == group) {
                group
            } else {
                0
            };
            let mut by_id: HashMap<u64, PvTab> = s.tabs.drain(..).map(|t| (t.id, t)).collect();
            let mut tabs: Vec<PvTab> = new_order.iter().filter_map(|id| by_id.remove(id)).collect();
            tabs.extend(by_id.into_values());
            if let Some(i) = tabs.iter().position(|t| t.id == tab_id) {
                tabs[i].group = new_group;
                if new_group != 0 && new_group != old_group {
                    let t = tabs.remove(i);
                    let last = tabs.iter().rposition(|x| x.group == new_group).map(|p| p + 1).unwrap_or(tabs.len());
                    tabs.insert(last, t);
                }
            }
            s.tabs = tabs;
            prune_groups_in(&mut s);
        }
        if had_split {
            self.apply_geometry();
            self.sync_content();
        }
        self.push_state();
    }
    /// Push only the zoom factor to the chrome (cheap: Ctrl+wheel fires many steps).
    fn push_zoom(&self, id: u64, zoom: f64) {
        let js = format!("window.__pvZoom && window.__pvZoom({id}, {zoom})");
        if let Some(chat) = &*self.chat.borrow() {
            chat.eval(&js);
        }
        if let Some(u) = &*self.undock.borrow() {
            u.chrome.eval(&js);
        }
    }
    /// Zoom the page of `tab_id` (or the active tab): dir +1/-1 steps the Chrome zoom ladder,
    /// 0 resets to 100%. Saved per host so reloads/restarts keep the site's zoom.
    fn zoom_tab(&self, tab_id: Option<u64>, dir: i32) {
        let (id, url, cur, private) = {
            let s = self.st.borrow();
            let t = match tab_id {
                Some(id) => s.tabs.iter().find(|t| t.id == id),
                None => s.tabs.iter().find(|t| t.id == s.active),
            };
            let Some(t) = t else { return; };
            if t.kind != "web" { return; }
            let out = (t.id, t.url.borrow().clone(), t.wv.zoom(), t.private);
            out
        };
        let next = if dir == 0 { 1.0 } else { zoom_step(cur, dir) };
        if (next - cur).abs() < 1e-6 { return; }
        {
            let s = self.st.borrow();
            if let Some(t) = s.tabs.iter().find(|t| t.id == id) {
                t.wv.set_zoom(next);
            }
        }
        let host = url_host(&url);
        if !host.is_empty() && !private {
            let mut m = pagezoom_load();
            if (next - 1.0).abs() < 0.001 { m.remove(&host); } else { m.insert(host, next); }
            pagezoom_save(&m);
        }
        self.push_zoom(id, next);
    }
    fn set_zoom_factor(&self, tab_id: Option<u64>, factor: f64) {
        let next = factor.clamp(0.25, 3.0);
        let (id, url, cur, private) = {
            let s = self.st.borrow();
            let t = match tab_id {
                Some(id) => s.tabs.iter().find(|t| t.id == id),
                None => s.tabs.iter().find(|t| t.id == s.active),
            };
            let Some(t) = t else { return; };
            if t.kind != "web" { return; }
            let out = (t.id, t.url.borrow().clone(), t.wv.zoom(), t.private);
            out
        };
        if (next - cur).abs() < 1e-4 { return; }
        {
            let s = self.st.borrow();
            if let Some(t) = s.tabs.iter().find(|t| t.id == id) {
                t.wv.set_zoom(next);
            }
        }
        let host = url_host(&url);
        if !host.is_empty() && !private {
            let mut m = pagezoom_load();
            if (next - 1.0).abs() < 0.001 { m.remove(&host); } else { m.insert(host, next); }
            pagezoom_save(&m);
        }
        self.push_zoom(id, next);
    }
    /// A page reported its `<link rel=icon>`; keep it as the tab icon only while WebKit has
    /// none of its own (SVG icons never show up through `WebView::favicon`).
    fn tab_icon(&self, host: &str, href: &str) {
        let host = url_host(&format!("https://{}", host));
        if host.is_empty() || href.is_empty() { return; }
        let mut changed = false;
        {
            let s = self.st.borrow();
            for t in &s.tabs {
                if t.kind == "web" && !t.private && url_host(&t.url.borrow()) == host {
                    let mut f = t.favicon.borrow_mut();
                    if f.is_empty() {
                        *f = href.to_string();
                        favicon_store(&t.url.borrow(), f.as_str());
                        changed = true;
                    }
                }
            }
        }
        if changed { self.bump_meta(); self.push_state_soon(); }
    }
    fn cred_found(&self, host: &str, username: &str, password: &str) {
        if load_config()["vaultEnabled"].as_bool().unwrap_or(false) {
            self.st.borrow_mut().pending_cred = None;
            return;
        }
        let host = url_host(&format!("https://{}", host));
        if host.is_empty() || password.is_empty() { return; }
        let same = passwords_load().iter().any(|e| {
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
            let mut entries = passwords_load();
            passwords_upsert(
                &mut entries,
                p["host"].as_str().unwrap_or(""),
                p["username"].as_str().unwrap_or(""),
                p["password"].as_str().unwrap_or(""),
            );
            passwords_save(&entries);
            self.bump_meta();
        }
        self.push_state();
    }
    fn cred_dismiss(&self) {
        self.st.borrow_mut().pending_cred = None;
        self.push_state();
    }
    fn cred_delete(&self, host: &str, username: &str) {
        let mut entries = passwords_load();
        if passwords_remove(&mut entries, host, username) {
            passwords_save(&entries);
            self.bump_meta();
        }
        self.push_state();
    }
    fn dock_state(&self) -> BrowserDockState {
        let s = self.st.borrow();
        BrowserDockState { open: s.open, undocked: s.undocked, fill: s.fill }.normalized()
    }
    fn save_dock_state(&self) {
        save_browser_dock_state_to(&browser_geometry_path(), self.dock_state());
    }
    fn save_session(&self) {
        if !SAVE_SESSION_ENABLED.load(Ordering::Relaxed) { return; }
        let s = self.st.borrow();
        let mut tabs = Vec::new();
        let mut saved_ids: Vec<u64> = Vec::new();
        let mut active = 0usize;
        let active_idx = s.tabs.iter().position(|t| t.id == s.active).unwrap_or(0);
        // Track saved tab index per session so each session remembers its active tab.
        let mut sess_saved_indices: HashMap<u64, Vec<u64>> = HashMap::new();
        for (i, t) in s.tabs.iter().enumerate() {
            // Private tabs are never written to session.json (and never restored).
            if t.private { continue; }
            let url = t.url.borrow().clone();
            if t.kind == "web" && (url.is_empty() || url == "about:blank") {
                continue;
            }
            if t.session == s.active_session && i <= active_idx { active = sess_saved_indices.get(&t.session).map(|v| v.len()).unwrap_or(0); }
            let mut entry = json!({
                "kind": t.kind,
                "url": url,
                "title": t.title.borrow().clone(),
                "pinned": t.pinned,
                "container": t.container,
                "group": t.group,
                "session": t.session,
            });
            if t.pinned && t.kind == "web" {
                let fv = t.favicon.borrow().clone();
                if !fv.is_empty() { entry["favicon"] = json!(fv); }
            }
            sess_saved_indices.entry(t.session).or_default().push(t.id);
            saved_ids.push(t.id);
            tabs.push(entry);
        }
        if tabs.is_empty() { active = 0; }
        let saved_index_by_id: HashMap<u64, i64> = saved_ids
            .iter()
            .enumerate()
            .map(|(i, &id)| (id, i as i64))
            .collect();
        for (i, entry) in tabs.iter_mut().enumerate() {
            let id = saved_ids[i];
            let (partner, axis, ratio) = s
                .tabs
                .iter()
                .find(|t| t.id == id)
                .map(|t| {
                    let partner = if t.split != 0 && t.split != id {
                        saved_index_by_id.get(&t.split).copied().unwrap_or(-1)
                    } else {
                        -1
                    };
                    (partner, if t.split_axis { "v" } else { "h" }, split_ratio_clamp(t.split_ratio))
                })
                .unwrap_or((-1, "h", 0.5));
            entry["split"] = json!(partner);
            entry["splitAxis"] = json!(axis);
            entry["splitRatio"] = json!(ratio);
        }
        let sessions: Vec<Value> = s.sessions.iter().map(|sess| {
            let want_id = if sess.id == s.active_session { s.active } else { sess.active_tab };
            let s_tabs = sess_saved_indices.get(&sess.id);
            let s_active = s_tabs
                .and_then(|v| v.iter().position(|&id| id == want_id))
                .unwrap_or(0);
            json!({
                "id": sess.id,
                "name": sess.name,
                "color": sess.color,
                "activeTab": s_active,
                "projectId": sess.project_id,
            })
        }).collect();
        let groups: Vec<Value> = s.groups.iter()
            .map(|g| json!({ "id": g.id, "name": g.name, "color": g.color, "collapsed": g.collapsed, "session": g.session }))
            .collect();
        session_save(&json!({
            "version": 2,
            "open": s.open,
            "undocked": s.undocked,
            "fill": s.fill,
            "activeSession": s.active_session,
            "sessionNext": s.session_next,
            "sessions": sessions,
            "active": active,
            "tabs": tabs,
            "groups": groups,
        }));
    }
    /// "saved session" option: reload the previous session's tabs at launch (config
    /// `savedSession: false` disables it). Returns the browser dock state to apply once
    /// the main window is shown.
    fn restore_session(&self) -> BrowserDockState {
        let cfg = load_config();
        let enabled = cfg["savedSession"].as_bool().unwrap_or(true);
        SAVE_SESSION_ENABLED.store(enabled, Ordering::Relaxed);
        let saved = if enabled { session_load() } else { None };
        let dock_state = resolve_browser_dock_state(
            read_json_object(&browser_geometry_path()).as_ref(),
            saved.as_ref(),
            enabled,
        );
        let Some(saved) = saved else { return dock_state };
        let tabs = saved["tabs"].as_array().cloned().unwrap_or_default();
        let want_active_legacy = saved["active"].as_u64().unwrap_or(0) as usize;
        // Restore sessions list first (even if there are 0 saved URL tabs).
        let mut sess_want_active: HashMap<u64, usize> = HashMap::new();
        let restored_sessions: Vec<PvSession> = {
            let mut seen = std::collections::HashSet::new();
            saved["sessions"].as_array().map(|arr| arr.iter().filter_map(|ss| {
                let id = ss["id"].as_u64()?;
                if id == 0 || !seen.insert(id) { return None; }
                let name = session_name_clean(ss["name"].as_str().unwrap_or(""));
                let color = session_color(ss["color"].as_str().unwrap_or(""));
                let project_id = ss["projectId"].as_str().unwrap_or("").to_string();
                let active_tab_idx = ss["activeTab"].as_u64().unwrap_or(0) as usize;
                sess_want_active.insert(id, active_tab_idx);
                Some(PvSession { id, name, color, active_tab: 0, project_id })
            }).collect()).unwrap_or_default()
        };
        let default_sid = if !restored_sessions.is_empty() {
            let max_sid = restored_sessions.iter().map(|x| x.id).max().unwrap_or(1);
            let want_as = saved["activeSession"].as_u64().unwrap_or(restored_sessions[0].id);
            let active_sid = if restored_sessions.iter().any(|x| x.id == want_as) { want_as } else { restored_sessions[0].id };
            let next_sid = saved["sessionNext"].as_u64().unwrap_or(1).max(max_sid.saturating_add(1)).max(2);
            let mut s = self.st.borrow_mut();
            s.sessions = restored_sessions;
            s.active_session = active_sid;
            s.session_next = next_sid;
            active_sid
        } else {
            sess_want_active.insert(1, want_active_legacy);
            self.st.borrow().active_session
        };
        let first_sid = self.st.borrow().sessions.first().map(|x| x.id).unwrap_or(1);
        let valid_sids: std::collections::HashSet<u64> = self.st.borrow().sessions.iter().map(|x| x.id).collect();
        let saved_groups: Vec<PvGroup> = {
            let mut seen = std::collections::HashSet::new();
            saved["groups"].as_array().map(|arr| arr.iter().filter_map(|g| {
                let id = g["id"].as_u64()?;
                if id == 0 || !seen.insert(id) { return None; }
                let name = group_name_clean(g["name"].as_str().unwrap_or(""));
                let color = group_color(g["color"].as_str().unwrap_or(""));
                let collapsed = g["collapsed"].as_bool().unwrap_or(false);
                let gs = g["session"].as_u64().filter(|x| valid_sids.contains(x)).unwrap_or(first_sid);
                Some(PvGroup { id, name, color, collapsed, session: gs })
            }).collect()).unwrap_or_default()
        };
        let saved_group_map: HashMap<u64, u64> = saved_groups.iter().map(|g| (g.id, g.session)).collect();
        let mut sess_tab_ids: HashMap<u64, Vec<u64>> = HashMap::new();
        let mut want_groups: Vec<(u64, u64, u64)> = Vec::new();
        let mut files_tab_by_sess: HashMap<u64, u64> = HashMap::new();
        let mut saved_new_ids: HashMap<usize, u64> = HashMap::new();
        let split_specs: Vec<(usize, usize, bool, f64)> = {
            let mut out = Vec::new();
            for (i, t) in tabs.iter().enumerate() {
                let partner = t["split"].as_i64().unwrap_or(-1);
                if partner < 0 {
                    continue;
                }
                let partner = partner as usize;
                if partner <= i || partner >= tabs.len() {
                    continue;
                }
                out.push((
                    i,
                    partner,
                    t["splitAxis"].as_str() == Some("v"),
                    t["splitRatio"].as_f64().unwrap_or(0.5),
                ));
            }
            out
        };
        let mut any_id = false;
        for (saved_i, t) in tabs.into_iter().enumerate() {
            let kind = t["kind"].as_str().unwrap_or("web");
            let url = t["url"].as_str().unwrap_or("");
            let title = t["title"].as_str().unwrap_or("");
            let fv = t["favicon"].as_str().unwrap_or("");
            let ts = t["session"].as_u64().filter(|x| valid_sids.contains(x)).unwrap_or(first_sid);
            let id = match kind {
                "files" => {
                    let id = *files_tab_by_sess.entry(ts).or_insert_with(|| {
                        let nid = self.add_tab_kind("", "files");
                        self.set_tab_session(nid, ts);
                        nid
                    });
                    id
                }
                "git" => {
                    let nid = self.add_tab_kind("", "git");
                    self.set_tab_session(nid, ts);
                    nid
                }
                "downloads" => {
                    let u = parse_internal_page_url(url)
                        .filter(|(k, _)| *k == "downloads")
                        .map(|(_, c)| c)
                        .unwrap_or_else(|| "hermes://downloads".to_string());
                    let nid = self.add_tab_kind(&u, "downloads");
                    self.set_tab_session(nid, ts);
                    nid
                }
                "settings" => {
                    let u = parse_internal_page_url(url)
                        .filter(|(k, _)| *k == "settings")
                        .map(|(_, c)| c)
                        .unwrap_or_else(|| "hermes://settings".to_string());
                    let nid = self.add_tab_kind(&u, "settings");
                    self.set_tab_session(nid, ts);
                    nid
                }
                "bookmarks" => {
                    let u = parse_internal_page_url(url)
                        .filter(|(k, _)| *k == "bookmarks")
                        .map(|(_, c)| c)
                        .unwrap_or_else(|| "hermes://bookmarks".to_string());
                    let nid = self.add_tab_kind(&u, "bookmarks");
                    self.set_tab_session(nid, ts);
                    nid
                }
                "history" => {
                    let u = parse_internal_page_url(url)
                        .filter(|(k, _)| *k == "history")
                        .map(|(_, c)| c)
                        .unwrap_or_else(|| "hermes://history".to_string());
                    let nid = self.add_tab_kind(&u, "history");
                    self.set_tab_session(nid, ts);
                    nid
                }
                _ => {
                    if url.is_empty() || url == "about:blank" { continue; }
                    if let Some((ikind, canonical)) = parse_internal_page_url(url) {
                        let nid = self.add_tab_kind(&canonical, ikind);
                        self.set_tab_session(nid, ts);
                        nid
                    } else if let Some(site) = local_site_url(url) {
                        let cid = t["container"].as_u64().unwrap_or(0);
                        let cid = if cid != 0 && self.st.borrow().containers.iter().any(|c| c.id == cid) { cid } else { 0 };
                        // Restore old file:// tabs as live web tabs on the loopback site server.
                        let nid = self.add_tab_lazy(&site, title, fv, cid);
                        self.set_tab_session(nid, ts);
                        nid
                    } else if let Some(local_path) = local_path_from_nav(url) {
                        let is_dir = local_path.is_dir() || !local_path.exists();
                        let p_str = local_path.to_string_lossy().into_owned();
                        {
                            let mut s = self.st.borrow_mut();
                            s.files_open_seq = s.files_open_seq.wrapping_add(1).max(1);
                            let seq = s.files_open_seq;
                            s.files_open = Some((seq, p_str, is_dir));
                        }
                        *files_tab_by_sess.entry(ts).or_insert_with(|| {
                            let nid = self.add_tab_kind("", "files");
                            self.set_tab_session(nid, ts);
                            nid
                        })
                    } else {
                        let cid = t["container"].as_u64().unwrap_or(0);
                        let cid = if cid != 0 && self.st.borrow().containers.iter().any(|c| c.id == cid) { cid } else { 0 };
                        // Lazy restore: only the active tab actually loads its URL at startup.
                        let nid = self.add_tab_lazy(url, title, fv, cid);
                        self.set_tab_session(nid, ts);
                        nid
                    }
                }
            };
            any_id = true;
            saved_new_ids.insert(saved_i, id);
            let gid = t["group"].as_u64().unwrap_or(0);
            let pinned = t["pinned"].as_bool().unwrap_or(false);
            if pinned {
                self.set_pinned(id, true);
            }
            let list = sess_tab_ids.entry(ts).or_default();
            if !list.contains(&id) {
                list.push(id);
            }
            if !pinned && gid > 0 && saved_group_map.get(&gid) == Some(&ts) {
                want_groups.push((id, gid, ts));
            }
        }
        if !any_id {
            return dock_state;
        }
        {
            let mut used: std::collections::HashSet<u64> = std::collections::HashSet::new();
            let mut s = self.st.borrow_mut();
            for (tid, gid, ts) in want_groups {
                if let Some(tab) = s.tabs.iter_mut().find(|x| x.id == tid && x.session == ts) {
                    if tab.private || tab.pinned { continue; }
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
            for sess in s.sessions.iter_mut() {
                if let Some(list) = sess_tab_ids.get(&sess.id) {
                    if !list.is_empty() {
                        let wi = sess_want_active.get(&sess.id).copied().unwrap_or(0);
                        sess.active_tab = list.get(wi.min(list.len() - 1)).copied().unwrap_or(list[0]);
                    }
                }
            }
        }
        for (saved_i, partner_i, stacked, ratio) in split_specs {
            let (Some(&a), Some(&b)) = (
                saved_new_ids.get(&saved_i),
                saved_new_ids.get(&partner_i),
            ) else {
                continue;
            };
            if a == b || !self.split_pair(a, b, stacked) {
                continue;
            }
            {
                let mut s = self.st.borrow_mut();
                let ratio = split_ratio_clamp(ratio);
                for t in s.tabs.iter_mut() {
                    if t.id == a || t.id == b {
                        t.split_axis = stacked;
                        t.split_ratio = ratio;
                    }
                }
            }
            // Restored tabs are lazy: both panes must load, not only the active one, or
            // split_renderable() stays false for the missing side and the split never shows.
            self.split_ensure_loaded(a);
            self.split_ensure_loaded(b);
        }
        let active_opt = sess_tab_ids.get(&default_sid).and_then(|list| {
            if list.is_empty() { return None; }
            let wi = sess_want_active.get(&default_sid).copied().unwrap_or(0);
            list.get(wi.min(list.len() - 1)).copied().or_else(|| list.first().copied())
        });
        if let Some(active) = active_opt {
            {
                let mut s = self.st.borrow_mut();
                let gid = s.tabs.iter().find(|t| t.id == active).map(|t| t.group).unwrap_or(0);
                if gid != 0 {
                    if let Some(g) = s.groups.iter_mut().find(|g| g.id == gid) { g.collapsed = false; }
                }
            }
            self.select(active);
        }
        dock_state
    }
    fn apply_restored_dock_state(&self, dock: BrowserDockState) {
        let dock = dock.normalized();
        if !dock.open {
            self.push_state();
            return;
        }
        if self.active_id().is_none() {
            let id = self.add_tab("about:blank");
            self.select(id);
        }
        self.st.borrow_mut().fill = dock.fill;
        if dock.undocked {
            self.undock();
        } else {
            self.show();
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
            chat.eval("window.__previewSave && window.__previewSave()");
        }
    }
    /// The GTK stack only carries loaded web pages; built-in panels AND the blank new-tab
    /// bookmarks start page are HTML in the chat webview.
    fn sync_content(&self) {
        let pair = self.split_active_pair();
        let (_, split_wide) = self.split_flags();
        let (open, undocked, overlay, active, show_find) = {
            let s = self.st.borrow();
            let active = s.tabs.iter().find(|t| t.id == s.active);
            (
                s.open,
                s.undocked,
                s.overlay,
                active.map(|t| {
                    let u = t.url.borrow();
                    (
                        t.id,
                        t.wv.clone(),
                        t.kind == "web"
                            && !u.is_empty()
                            && u.as_str() != "about:blank"
                            && !s.overlay
                            && t.error.borrow().is_none(),
                    )
                }),
                s.find_open && !s.html_fullscreen,
            )
        };
        let hosted = match self.pip.borrow().as_ref() {
            Some(p) => matches!(&p.kind, PipKind::Reparent { .. })
                && active.as_ref().map(|a| matches!(p.source, PipSource::Web(pid) if pid == a.0)).unwrap_or(false),
            None => false,
        };
        let active_wv = if hosted { None } else { active.as_ref().map(|a| a.1.clone()) };
        let web = active.as_ref().map(|a| a.2).unwrap_or(false);
        let det_full = self.undock.borrow().as_ref().map(|u| u.full.get()).unwrap_or(false);
        let host_on = (open || undocked) && web && !overlay && !(undocked && det_full) && active_wv.is_some();
        let active_id = active.as_ref().map(|a| a.0).unwrap_or(0);
        let partner_wv = if split_wide {
            pair.and_then(|(left, right, _, _)| {
                let partner_id = if active_id == left { right } else { left };
                self.st
                    .borrow()
                    .tabs
                    .iter()
                    .find(|t| t.id == partner_id)
                    .map(|t| t.wv.clone())
            })
        } else {
            None
        };
        if host_on {
            self.apply_geometry();
            if let Some(wv) = active_wv {
                self.host.set_active_webview(&wv);
            }
            self.host.set_visible(true);
            if split_wide && partner_wv.is_some() {
                if let Some(pwv) = &partner_wv {
                    self.split_host.set_active_webview(pwv);
                }
                self.split_host.set_visible(true);
                let (l, r, _, _) = pair.unwrap_or((0, 0, false, 0.5));
                let pid = if active_id == l { r } else { l };
                self.sync_split_overlays(true, active_id, pid);
            } else {
                self.split_host.set_visible(false);
                self.sync_split_overlays(false, 0, 0);
            }
            if show_find {
                self.sync_find_pos();
                let fa = load_config()["lang"].as_str() == Some("fa");
                self.find_bar.show(if fa { "جستجو در صفحه…" } else { "Find in page…" });
            } else {
                self.find_bar.hide();
            }
        } else {
            self.find_bar.hide();
            self.host.set_visible(false);
            self.split_host.set_visible(false);
            self.sync_split_overlays(false, 0, 0);
        }
    }
    fn set_overlay(&self, overlay: bool) {
        self.st.borrow_mut().overlay = overlay;
        if overlay {
            self.hide_split_hint();
        }
        self.sync_content();
        if overlay && !self.st.borrow().undocked {
            if let Some(chat) = &*self.chat.borrow() {
                chat.focus();
            }
        }
        self.push_state();
    }
    fn show(&self) {
        self.st.borrow_mut().open = true;
        self.save_dock_state();
        self.apply_geometry();
        self.sync_host_top();
        self.sync_content();
        self.sync_chat();
        self.push_state();
    }
    fn hide(&self) {
        self.hide_split_hint();
        self.close_undock();
        self.host.set_visible(false);
        self.split_host.set_visible(false);
        {
            let mut s = self.st.borrow_mut();
            s.open = false;
            s.overlay = false;
            s.fill = false;
        }
        self.save_dock_state();
        self.apply_geometry();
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
        let empty = {
            let s = self.st.borrow();
            !s.tabs.iter().any(|t| t.session == s.active_session)
        };
        if empty {
            let id = self.add_tab("about:blank");
            self.select(id);
        }
        self.show();
    }
    fn active_id(&self) -> Option<u64> {
        let s = self.st.borrow();
        if s.tabs.iter().any(|t| t.id == s.active && t.session == s.active_session) {
            Some(s.active)
        } else {
            None
        }
    }
    fn set_width(&self, w: i32) {
        let w = w.max(280);
        self.st.borrow_mut().width = w;
        self.apply_geometry();
        self.sync_chat();
    }
    /// Position the native page host and mirror the same device-pixel rectangle to the HTML
    /// chrome (the PiP placeholder card uses it while the active web page lives in PiP).
    fn set_host_rect(&self, r: HqRect) {
        self.host.set_rect(r);
        self.st.borrow_mut().host_rect = r;
        let js = format!(
            "window.__previewHostRect && window.__previewHostRect({}, {}, {}, {})",
            r.x(), r.y(), r.width(), r.height()
        );
        self.eval_chrome(&js);
    }
    /// Pane geometry for the native QtWebEngine host.
    fn apply_geometry(&self) {
        let (w, undocked, rtl, fill, vertical, html_fs, show_sb) = {
            let s = self.st.borrow();
            (s.width, s.undocked, s.rtl, s.fill, s.vertical, s.html_fullscreen, s.show_statusbar)
        };
        let extra = self.chrome_extra_h();
        let strip = self.current_vtab_strip();
        let sb = pv_statusbar_height(show_sb, html_fs);
        let (area, fullscreen_early) = if html_fs {
            let (ww, hh) = if let Some(u) = &*self.undock.borrow() {
                u.win.size()
            } else {
                self.window.size()
            };
            (HqRect::new(0, 0, ww, hh), true)
        } else if undocked {
            let (ww, hh) = self.undock.borrow().as_ref().map(|u| u.win.size()).unwrap_or((1100, 780));
            let top = (if vertical { PV_VERT_WIDE_TOP } else { PV_WIDE_TOP }) + extra;
            (HqRect::new(strip, top, (ww - strip).max(160), (hh - top - sb).max(80)), false)
        } else {
            let (ww, hh) = self.window.size();
            let base = if fill {
                36 + if vertical { PV_VERT_WIDE_TOP } else { PV_WIDE_TOP }
            } else {
                pv_top(vertical, false)
            };
            let top = base + extra;
            if fill {
                (HqRect::new(strip, top, (ww - strip).max(160), (hh - top - sb).max(80)), false)
            } else {
                let host_w = (w - 14 - strip).max(160);
                let x = if rtl { 10 + strip } else { (ww - 10 - host_w).max(0) };
                let h = (hh - top - 10 - sb).max(80);
                (HqRect::new(x, top, host_w, h), false)
            }
        };
        let prev_area_rect = self.st.borrow().area_rect;
        let prev_host_rect = self.st.borrow().host_rect;
        let pair = self.split_active_pair();
        let (split_narrow, split_wide) = self.split_flags();
        let was_wide = self.st.borrow().split_wide;
        self.st.borrow_mut().area_rect = area;
        if split_wide {
            if let Some((left, right, stacked, ratio)) = pair {
                let (r1, r2) = split_pane_rects(area, stacked, ratio);
                let active = self.st.borrow().active;
                let (active_rect, other_rect, partner_id) = if active == left {
                    (r1, r2, right)
                } else {
                    (r2, r1, left)
                };
                self.set_host_rect(active_rect);
                self.split_host.set_rect(other_rect);
                if self.host.is_visible() {
                    let partner_wv = self
                        .st
                        .borrow()
                        .tabs
                        .iter()
                        .find(|t| t.id == partner_id)
                        .map(|t| t.wv.clone());
                    if let Some(wv) = partner_wv {
                        self.split_host.set_active_webview(&wv);
                        self.split_host.set_visible(true);
                    }
                    self.sync_split_overlays(true, active, partner_id);
                }
            } else {
                self.set_host_rect(area);
            }
        } else {
            self.set_host_rect(area);
            if was_wide || self.split_host.is_visible() {
                self.split_host.set_visible(false);
                self.sync_split_overlays(false, 0, 0);
            }
        }
        let flags_changed = {
            let mut s = self.st.borrow_mut();
            let changed = s.split_narrow != split_narrow || s.split_wide != split_wide;
            s.split_narrow = split_narrow;
            s.split_wide = split_wide;
            changed
        };
        // A split's geometry also depends on the raw area rect (window resize, panel width drag,
        // RTL side flip, vertical-tab strip). The flags can stay the same while the rect moves,
        // so keep the UI's areaRect/hostRect fresh too (push_state_soon coalesces).
        let geometry_changed = {
            let s = self.st.borrow();
            s.area_rect != prev_area_rect || s.host_rect != prev_host_rect
        };
        let rect_changed = self.split_active_pair().is_some() && geometry_changed;
        if flags_changed || rect_changed {
            self.push_state_soon();
        }
        if geometry_changed || flags_changed || fullscreen_early {
            self.hide_split_hint();
        }
        if fullscreen_early {
            return;
        }
        self.sync_status();
        self.sync_find_pos();
    }
    /// Dock the browser across the whole chat window, or back to the side strip.
    fn toggle_fill(&self) {
        if self.st.borrow().undocked { return; }
        let fill = !self.st.borrow().fill;
        self.st.borrow_mut().fill = fill;
        self.save_dock_state();
        self.apply_geometry();
        self.sync_host_top();
        self.sync_chat();
        self.push_state();
    }
    /// Pop the browser out into its own top-level window, or dock it back.
    fn toggle_undock(&self) {
        if self.undock.borrow().is_some() { self.dock(); } else { self.undock(); }
    }
    fn undock(&self) {
        if self.undock.borrow().is_some() { return; }
        let target = {
            let s = self.st.borrow();
            s.tabs.iter().find(|t| t.id == s.active).map(|t| t.id)
                .or_else(|| s.tabs.first().map(|t| t.id))
        };
        let Some(target) = target else { return };
        let cfg = load_config();
        let title = if cfg["lang"].as_str() == Some("fa") { "مرورگر هرمس" } else { "Hermes Browser" };
        let dark = resolved_browser_theme(&cfg) == "dark";
        let icon = browser_icon_path();
        let win = HqWin::new(title, 1100, 780, true, false, "ac.najm.hermes-lite-browser", icon.as_deref(), false);
        let (br, bg, bb) = browser_backdrop_rgb(dark);
        win.set_backdrop(true, br, bg, bb);
        let start_max = restore_geometry_from(&win, &browser_geometry_path());
        let full = Rc::new(Cell::new(false));
        let pv_ipc = self.clone();
        let on_ipc: Rc<dyn Fn(&str)> = Rc::new(move |body: &str| pv_ipc.detached_ipc(body));
        let chrome = HqWebView::new(&self.default_profile, true, false, Some(on_ipc));
        chrome.set_bg(0, 0, 0, 0);
        {
            let mut ch = HqWebHandlers::default();
            let popups_c = self.popups.clone();
            ch.on_new_window = Some(Box::new(move |u, bg| {
                let _ = popups_c.send((u.to_string(), false, 0, bg));
            }));
            let pv_cm = self.clone();
            let win_cm = win.clone();
            ch.on_context_menu = Some(Box::new(move |x, y, link, _media, _mt, _ed, _sel| {
                if link.is_empty() || (!link.starts_with("http://") && !link.starts_with("https://")) {
                    return;
                }
                let fa = load_config()["lang"].as_str() == Some("fa");
                let items = json!([
                    {"id": "open_new", "label": if fa { "باز کردن پیوند در تب جدید" } else { "Open link in new tab" }},
                    {"id": "open_bg", "label": if fa { "باز کردن در تب پس‌زمینه" } else { "Open link in background tab" }},
                    {"id": "open_priv", "label": if fa { "باز کردن در تب ناشناس" } else { "Open link in private tab" }},
                    {"id": "open_split", "label": if fa { "باز کردن پیوند در نمای تقسیم‌شده" } else { "Open link in split view" }},
                    {"id": "copy_link", "label": if fa { "کپی نشانی پیوند" } else { "Copy link address" }}
                ]);
                let ij = serde_json::to_string(&items).unwrap_or_else(|_| "[]".into());
                let link_o = link.to_string();
                let ctl_a = pv_cm.clone();
                qt_ffi::popup_menu(&win_cm, &ij, x, y, fa, false, move |picked| {
                    match picked {
                        "open_new" => {
                            let tid = ctl_a.add_tab_in(&link_o, 0);
                            ctl_a.select(tid);
                            ctl_a.show();
                        }
                        "open_bg" => { ctl_a.add_tab_background(&link_o, false, 0); }
                        "open_priv" => {
                            let tid = ctl_a.add_private_tab(&link_o);
                            ctl_a.select(tid);
                            ctl_a.show();
                        }
                        "open_split" => {
                            let active_before = ctl_a.split_active_ready();
                            let tid = ctl_a.add_tab_in(&link_o, 0);
                            if let Some(aid) = active_before {
                                ctl_a.split_pair(aid, tid, false);
                            }
                            ctl_a.select(tid);
                            ctl_a.show();
                        }
                        "copy_link" => qt_ffi::clipboard_set_text(&link_o),
                        _ => {}
                    }
                });
            }));
            chrome.set_handlers(ch);
        }
        chrome.load_url("hermes-ui://browser/");
        win.set_base_webview(&chrome);
        win.add_resize_handles();
        self.host.reparent(&win);
        self.split_host.reparent(&win);
        self.status_pill.reparent(&win);
        self.find_bar.reparent(&win);
        self.split_chip.reparent(&win);
        self.split_frame.reparent(&win);
        self.hide_split_hint();
        self.split_hint.reparent(&win);
        win.raise_overlays();
        {
            let pv = self.clone();
            let w_key = win.clone();
            win.set_key_cb(move |key, sc, mods| {
                // Qt::Key_F11 = 0x0100003A, Qt::Key_Escape = 0x01000000
                if key == 0x0100003A {
                    if is_fullscreen(&w_key) { w_key.unfullscreen(); } else { w_key.fullscreen(); }
                    return true;
                }
                if key == 0x01000000 && !pv.st.borrow().html_fullscreen && is_fullscreen(&w_key) {
                    w_key.unfullscreen();
                    return true;
                }
                if let Some(dir) = pv_zoom_shortcut(key, sc, mods) {
                    pv.zoom_tab(None, dir);
                    return true;
                }
                if let Some(shortcut) = pv_key_shortcut(key, sc, mods) {
                    if pv.handle_shortcut(shortcut) {
                        return true;
                    }
                }
                false
            });
        }
        let bgeo_pending = Rc::new(Cell::new(false));
        let schedule_bsave = {
            let w = win.clone();
            let pending = bgeo_pending.clone();
            Rc::new(move || {
                if pending.get() { return; }
                pending.set(true);
                let w = w.clone();
                let pending = pending.clone();
                qt_ffi::timeout_once(Duration::from_millis(250), move || {
                    pending.set(false);
                    if w.is_visible() {
                        save_geometry_to(&w, &browser_geometry_path());
                    }
                });
            })
        };
        {
            let pv = self.clone();
            let s = schedule_bsave.clone();
            win.set_resize_cb(move |_w, _h| {
                if pv.undock.borrow().is_some() {
                    s();
                    pv.apply_geometry();
                }
            });
        }
        {
            let pv = self.clone();
            let s = schedule_bsave.clone();
            let w_st = win.clone();
            win.set_state_cb(move |mx, _fs| {
                s();
                if let Some(u) = &*pv.undock.borrow() {
                    u.chrome.eval(&format!("window.__winState && window.__winState({})", mx || w_st.is_maximized()));
                }
                pv.apply_geometry();
            });
        }
        {
            let pv = self.clone();
            let w_cl = win.clone();
            win.set_close_cb(move || {
                save_geometry_to(&w_cl, &browser_geometry_path());
                if pv.undock.borrow().is_some() {
                    pv.hide();
                }
                true
            });
        }
        self.det_meta_ver.set(0);
        *self.undock.borrow_mut() = Some(UndockWin { win: win.clone(), chrome, full });
        { let mut s = self.st.borrow_mut(); s.undocked = true; s.open = true; }
        self.save_dock_state();
        win.show();
        if start_max { win.maximize(); }
        self.apply_geometry();
        self.select(target);
        self.sync_content();
        self.sync_chat();
        self.push_state();
    }
    /// Bring the detached browser back into the chat window's preview pane.
    fn dock(&self) {
        if !self.close_undock() { return; }
        self.save_dock_state();
        self.sync_content();
        self.sync_chat();
        self.push_state();
    }
    /// Undo an undock: move the page host back under the chat window and close the detached window.
    fn close_undock(&self) -> bool {
        let Some(u) = self.undock.borrow_mut().take() else { return false };
        save_geometry_to(&u.win, &browser_geometry_path());
        self.host.reparent(&self.window);
        self.split_host.reparent(&self.window);
        self.status_pill.reparent(&self.window);
        self.find_bar.reparent(&self.window);
        self.split_chip.reparent(&self.window);
        self.split_frame.reparent(&self.window);
        self.hide_split_hint();
        self.split_hint.reparent(&self.window);
        self.window.raise_overlays();
        {
            let mut s = self.st.borrow_mut();
            s.undocked = false;
            s.html_fullscreen = false;
        }
        self.apply_geometry();
        u.win.destroy();
        true
    }
    /// Open the single floating Picture-in-Picture window.
    ///
    /// Web tabs move their live `wrap` (the webview that is already playing) into the
    /// window, so the page keeps running with the exact same player, time and no reload.
    /// The files tab keeps using the self-contained `pip-player.html`.
    fn open_pip(&self, source: PipSource, cfg: &Value) {
        if let PipSource::Web(id) = source {
            self.split_clear(id);
            // The active pane may have owned half of the page area; restore the full area so
            // the PiP placeholder card is not left on the former split half.
            self.apply_geometry();
        }
        let web_tab = match source {
            PipSource::Web(id) => {
                let s = self.st.borrow();
                s.tabs.iter()
                    .find(|t| t.id == id && t.kind == "web")
                    .map(|t| t.wv.clone())
            }
            PipSource::Files => None,
        };
        if matches!(source, PipSource::Web(_)) && web_tab.is_none() {
            return;
        }
        let had_pip = self.pip.borrow().is_some();
        if had_pip {
            self.pip_close(true, false);
        }
        let (pw, ph) = pip_size(
            cfg["vw"].as_f64().unwrap_or(0.0),
            cfg["vh"].as_f64().unwrap_or(0.0),
        );
        let work = qt_ffi::monitor_workarea();
        let (px, py) = pip_place(work, pw, ph, 16);

        let title = cfg["title"].as_str().filter(|s| !s.is_empty()).unwrap_or("Picture in picture");
        let win = HqWin::new(title, pw, ph, true, false, "ac.najm.hermes-lite-browser", None, true);
        win.move_to(px, py);
        win.add_resize_handles();
        {
            let ctl_del = self.clone();
            win.set_close_cb(move || {
                ctl_del.pip_close(true, false);
                false
            });
        }

        match source {
            PipSource::Web(_) => {
                let Some(wv) = web_tab else { return; };
                // Re-parent the live page: no new webview/context, no URL load, no reload.
                self.remove_webview_all(&wv);
                wv.reparent_to_win(&win);
                win.raise_overlays();
                let fa = load_config()["lang"].as_str() == Some("fa");
                let attach_cfg = json!({
                    "labels": pip_labels(fa),
                    "src": cfg["src"].as_str().unwrap_or(""),
                });
                *self.pip.borrow_mut() = Some(PipWin {
                    win: win.clone(),
                    kind: PipKind::Reparent { wv: wv.clone() },
                    source,
                    attach_cfg: attach_cfg.clone(),
                });
                self.sync_content();
                win.show();
                self.push_state();
                let js = format!(
                    "{PIP_JS}\n;window.__hlPipPageAttach && window.__hlPipPageAttach({});",
                    attach_cfg
                );
                wv.eval(&js);
            }
            PipSource::Files => {
                let time_c = Rc::new(Cell::new(cfg["time"].as_f64().unwrap_or(0.0)));
                let paused_c = Rc::new(Cell::new(cfg["paused"].as_bool().unwrap_or(true)));
                let ctl = self.clone();
                let time_ipc = time_c.clone();
                let paused_ipc = paused_c.clone();
                let player_html = pip_player_html(cfg);
                let on_ipc: Rc<dyn Fn(&str)> = Rc::new(move |body: &str| {
                    let Ok(m) = serde_json::from_str::<Value>(body) else { return; };
                    if m["cmd"].as_str() == Some("pip_time") {
                        let (t, paused) = pip_time_msg(&m);
                        time_ipc.set(t);
                        paused_ipc.set(paused);
                        return;
                    }
                    ctl.handle_pip_chrome_ipc(&m);
                });
                let wv = HqWebView::new(&self.default_profile, false, false, Some(on_ipc));
                wv.load_html(&player_html, "http://127.0.0.1/");
                win.set_base_webview(&wv);
                win.raise_overlays();
                *self.pip.borrow_mut() = Some(PipWin {
                    win: win.clone(),
                    kind: PipKind::Player {
                        wv,
                        time: time_c,
                        paused: paused_c,
                        src: cfg["src"].as_str().unwrap_or("").to_string(),
                    },
                    source,
                    attach_cfg: Value::Null,
                });
                win.show();
            }
        }
    }

    /// Shared PiP window chrome commands: they arrive either from the live web tab's own
    /// webview (Reparent) or from the files player's webview (Player).
    fn handle_pip_chrome_ipc(&self, m: &Value) {
        match m["cmd"].as_str().unwrap_or("") {
            "pip_close" => self.pip_close(true, false),
            "pip_back" => self.pip_close(true, true),
            "pip_drag" => {
                if let Some(p) = &*self.pip.borrow() {
                    p.win.start_move();
                }
            }
            "pip_resize" => {
                if let Some(p) = &*self.pip.borrow() {
                    p.win.start_resize(m["edge"].as_str().unwrap_or(""));
                }
            }
            _ => {}
        }
    }

    /// Close the PiP window. A moved web tab is returned to `self.host` as-is (its video
    /// was never paused or seeked); the files player reports its time so the source tab
    /// can resume it.
    fn pip_close(&self, restore: bool, select_source: bool) {
        let Some(p) = self.pip.borrow_mut().take() else { return };
        let source = p.source;
        match p.kind {
            PipKind::Reparent { wv } => {
                // Move the webview back first so Detach runs with the host size when
                // possible; the page-side resize listener covers the resize that lands
                // just after it.
                if let PipSource::Web(id) = source {
                    let exists = self.st.borrow().tabs.iter().any(|t| t.id == id);
                    if exists {
                        wv.return_to_host(&self.host);
                    }
                }
                wv.eval("window.__hlPipPageDetach && window.__hlPipPageDetach()");
                p.win.destroy();
            }
            PipKind::Player { time, paused, src, wv } => {
                let t = time.get();
                let play = !paused.get();
                if restore {
                    self.eval_chrome(&format!(
                        "window.__pipReturn && window.__pipReturn({})",
                        json!({ "time": t, "play": play, "src": src })
                    ));
                }
                wv.destroy();
                p.win.destroy();
            }
        }
        if select_source {
            if let PipSource::Web(id) = source {
                let exists = self.st.borrow().tabs.iter().any(|t| t.id == id);
                if exists { self.select(id); }
            }
        } else {
            self.sync_content();
        }
        self.push_state();
    }
    /// IPC from the detached window's own chrome webview: the preview commands, answered
    /// back into that webview instead of the chat UI (everything else belongs to the chat).
    fn detached_ipc(&self, body: &str) {
        let Ok(msg) = serde_json::from_str::<Value>(body) else { return };
        let eval = |js: &str| {
            if let Some(u) = &*self.undock.borrow() { u.chrome.eval(js); }
        };
        match msg["cmd"].as_str().unwrap_or("") {
            "boot" => {
                let data = json!({
                    "config": load_config(),
                    "osTheme": os_theme(),
                    "browserWindow": true,
                    "tzCoords": identity_tz_coords(),
                });
                eval(&format!("window.__boot && window.__boot({})", data));
                let max = self.undock.borrow().as_ref().map(|u| u.win.is_maximized()).unwrap_or(false);
                eval(&format!("window.__winState && window.__winState({max})"));
                self.push_state();
            }
            "config" => {
                let cfg = msg["config"].clone();
                save_config(&cfg);
                let isig = identity_sig(&cfg);
                let identity_changed = {
                    let mut li = self.last_identity_sig.borrow_mut();
                    if *li != isig {
                        *li = isig;
                        true
                    } else {
                        false
                    }
                };
                let psig = proxy_sig(&cfg);
                let proxy_changed = {
                    let mut lp = self.last_proxy_sig.borrow_mut();
                    if *lp != psig {
                        *lp = psig;
                        true
                    } else {
                        false
                    }
                };
                if identity_changed || proxy_changed {
                    self.apply_identity(&cfg);
                }
                if proxy_changed {
                    let tx = self.js_tx.clone();
                    let cfg2 = cfg.clone();
                    std::thread::spawn(move || {
                        if let Err(e) = apply_proxy(&cfg2) {
                            let _ = tx.send(format!(
                                "window.__proxyError && window.__proxyError({})",
                                serde_json::to_string(&e).unwrap_or_else(|_| "\"proxy error\"".into())
                            ));
                            return;
                        }
                        if let Err(e) = apply_ssh_proxy(&cfg2) {
                            let _ = tx.send(format!(
                                "window.__proxyError && window.__proxyError({})",
                                serde_json::to_string(&e).unwrap_or_else(|_| "\"proxy error\"".into())
                            ));
                        }
                    });
                }
                let mut mirror = serde_json::Map::new();
                for k in [
                    "theme", "accent", "lang", "font", "latinFont", "mono",
                    "idEnabled", "idScope", "idTz", "idLat", "idLon",
                    "idBrowser", "idOs", "idMacEnabled", "idMacSeed",
                    "proxyOn", "proxyUpstream", "proxyIran", "proxyDirect",
                    "adBlock", "showStatusBar", "webForceDark", "webPersianFont", "pvSplitDrag",
                    "vaultEnabled", "vaultNotes", "vaultRecentFolders", "vaultLearnLast",
                    "vaultSyncBrowser", "vaultSyncChats", "vaultSyncInterval", "vaultSyncTrigger",
                    "vaultSyncThinking",
                ] {
                    if let Some(v) = cfg.get(k) {
                        mirror.insert(k.to_string(), v.clone());
                    }
                }
                if !mirror.is_empty() {
                    if let Some(chat) = &*self.chat.borrow() {
                        chat.eval(&format!(
                            "window.__pvConfigSync && window.__pvConfigSync({})",
                            Value::Object(mirror)
                        ));
                    }
                }
                self.push_state();
            }
            "win" => {
                let action = msg["action"].as_str().unwrap_or("");
                if let Some(u) = &*self.undock.borrow() {
                    match action {
                        "min" => u.win.minimize(),
                        "max" => {
                            if u.win.is_maximized() { u.win.unmaximize(); } else { u.win.maximize(); }
                        }
                        "close" => u.win.close(),
                        _ => {}
                    }
                }
            }
            "drag" => {
                if let Some(u) = &*self.undock.borrow() {
                    u.win.start_move();
                }
            }
            "resize" => {
                if let Some(u) = &*self.undock.borrow() {
                    u.win.start_resize(msg["edge"].as_str().unwrap_or(""));
                }
            }
            "pip_open" => {
                if let Some(cfg) = pip_cfg_from_msg(&msg) {
                    self.open_pip(PipSource::Files, &cfg);
                }
            }
            "pv_chrome_h" => {
                let full = msg["full"].as_bool().unwrap_or(false);
                if let Some(u) = &*self.undock.borrow() {
                    u.full.set(full);
                }
                self.sync_content();
            }
            "pv_overlay" => self.set_overlay(msg["over"].as_bool().unwrap_or(false)),
            "pv_undock" | "pv_fill" | "preview_toggle" => self.dock(),
            "pv_close_pane" => self.hide(),
            "vault_status" => {
                let cfg = load_config();
                if !cfg["vaultEnabled"].as_bool().unwrap_or(false)
                    && !cfg["vaultNotes"].as_bool().unwrap_or(false)
                {
                    eval("window.__vaultStatus && window.__vaultStatus({state:\"off\",port:null,notesAvailable:false})");
                } else {
                    vault_spawn_status(self.js_tx.clone(), self.vault.clone(), cfg);
                }
            }
            "vault_sync_status" => {
                vault_spawn_sync_status(self.js_tx.clone(), self.vault.clone(), load_config());
            }
            "vault_sync_now" => {
                vault_sync_spawn_now(self.vault.clone());
            }
            "vault_folders" => {
                vault_spawn_folders(
                    self.js_tx.clone(),
                    self.vault.clone(),
                    load_config(),
                    msg["id"].as_u64(),
                );
            }
            "vault_note_save" => {
                vault_spawn_note_save(self.js_tx.clone(), self.vault.clone(), load_config(), msg.clone());
            }
            "session_chat_rows" => {
                let sid = msg["sid"]
                    .as_str()
                    .or_else(|| msg["session"].as_str())
                    .unwrap_or("")
                    .to_string();
                if !sid.is_empty() {
                    vault_spawn_chat_rows(self.js_tx.clone(), sid);
                }
            }
            "vault_open_app" => self.open_vault_app(),
            _ => { self.handle_browser_ipc(&msg, &eval); }
        }
    }
    fn set_side(&self, rtl: bool) {
        if self.st.borrow().undocked { return; }
        self.st.borrow_mut().rtl = rtl;
        self.apply_geometry();
    }
    fn set_vertical(&self, on: bool) {
        if self.st.borrow().vertical == on { return; }
        {
            let mut s = self.st.borrow_mut();
            s.vertical = on;
            s.vtab_hover = false;
        }
        self.apply_geometry();
        self.sync_host_top();
        self.push_state();
    }
    fn set_vtab_collapsed(&self, collapsed: bool) {
        if self.st.borrow().vtab_collapsed == collapsed { return; }
        {
            let mut s = self.st.borrow_mut();
            s.vtab_collapsed = collapsed;
            s.vtab_hover = false;
        }
        self.apply_geometry();
        self.push_state();
    }
    fn set_vtab_width(&self, w: i32) {
        let clamped = w.clamp(PV_VTAB_MIN, PV_VTAB_MAX);
        if self.st.borrow().vtab_width == clamped { return; }
        self.st.borrow_mut().vtab_width = clamped;
        self.apply_geometry();
    }
    fn set_vtab_hover(&self, hover: bool) {
        let want = {
            let s = self.st.borrow();
            hover && s.vertical && s.vtab_collapsed
        };
        if self.st.borrow().vtab_hover == want { return; }
        self.st.borrow_mut().vtab_hover = want;
        self.apply_geometry();
    }
    /// Match every open page's backdrop to the app light/dark theme (also avoids a white
    /// flash before a dark page paints).
    fn set_tabs_background(&self, dark: bool) {
        let (r, g, b, a) = preview_bg_rgba(dark);
        let s = self.st.borrow();
        for t in &s.tabs {
            t.wv.set_bg(r, g, b, a);
        }
    }
    fn select(&self, id: u64) {
        // Clicking the tab that is currently displayed inside the PiP window brings it
        // back: close the PiP window first, otherwise its webview is not in the host stack.
        let reopen = match self.pip.borrow().as_ref() {
            Some(w) => matches!(&w.kind, PipKind::Reparent { .. })
                && matches!(w.source, PipSource::Web(pid) if pid == id),
            None => false,
        };
        if reopen {
            self.pip_close(false, false);
        }
        let split_partner = self.split_partner(id);
        let info = {
            let s = self.st.borrow();
            s.tabs.iter().find(|t| t.id == id).map(|t| {
                let was_unloaded = t.unloaded.replace(false);
                (t.wv.clone(), t.kind, was_unloaded, t.url.borrow().clone(), t.session)
            })
        };
        let Some((wv, kind, was_unloaded, url, tab_session)) = info else { return };
        self.host.set_active_webview(&wv);
        if was_unloaded && kind == "web" && !url.is_empty() && url != "about:blank" {
            if let Some(site) = local_site_url(&url) {
                self.load_tab(id, &site);
            } else if let Some(local_path) = local_path_from_nav(&url) {
                self.remove_tab_quiet(id);
                let _ = self.open_local_path(&local_path);
                return;
            } else {
                self.load_tab(id, &url);
            }
        }
        // Do NOT clear `overlay` here: with accelerated page compositing the page must stay
        // unmapped while an HTML overlay/panel is open. JS owns closing HTML overlays on tab
        // change (ctx menu and panels close on `activeChanged`; the tab sheet stays open) and
        // reports the result through `pv_overlay`.
        let (re_find, fq) = {
            let mut s = self.st.borrow_mut();
            let prev_sid = s.active_session;
            let prev_active = s.active;
            if prev_sid != tab_session && s.tabs.iter().any(|t| t.id == prev_active && t.session == prev_sid) {
                if let Some(prev) = s.sessions.iter_mut().find(|x| x.id == prev_sid) {
                    prev.active_tab = prev_active;
                }
            }
            if s.sessions.iter().any(|x| x.id == tab_session) {
                s.active_session = tab_session;
                if let Some(cur) = s.sessions.iter_mut().find(|x| x.id == tab_session) {
                    cur.active_tab = id;
                }
            }
            s.active = id;
            if s.find_open && kind != "web" {
                s.find_open = false;
                (false, String::new())
            } else {
                (s.find_open && kind == "web" && !s.find_query.is_empty(), s.find_query.clone())
            }
        };
        if re_find { self.find_query(&fq); }
        // Selecting one side of a split also loads a lazy partner so both panes can render.
        if let Some(pid) = split_partner {
            self.split_ensure_loaded(pid);
        }
        self.sync_content();
        self.push_state();
    }
    /// Always open an internal browser page ("settings" / "downloads" / "bookmarks" / "history")
    /// in a brand-new tab with its canonical `hermes://` URL.
    fn open_internal_tab(&self, kind: &'static str, url: &str) -> u64 {
        let canonical = parse_internal_page_url(url)
            .filter(|(k, _)| *k == kind)
            .map(|(_, u)| u)
            .or_else(|| internal_default_url(kind).map(str::to_string))
            .unwrap_or_else(|| url.to_string());
        let id = self.add_tab_kind(&canonical, kind);
        self.select(id);
        self.show();
        if kind == "downloads" {
            self.push_downloads();
        }
        id
    }
    /// Select the existing tab of a built-in panel kind ("files" / "git"), or add one, and open the pane on it.
    fn open_kind_tab(&self, kind: &'static str) -> u64 {
        if matches!(kind, "files" | "git") {
            self.maybe_ensure_project_session(true);
        }
        let existing = {
            let s = self.st.borrow();
            s.tabs.iter().find(|t| t.kind == kind && t.session == s.active_session).map(|t| t.id)
        };
        let url = if kind == "downloads" { "hermes://downloads" } else { "" };
        let id = existing.unwrap_or_else(|| self.add_tab_kind(url, kind));
        self.select(id);
        self.show();
        if kind == "downloads" {
            self.push_downloads();
        }
        id
    }
    /// Close the PiP window if it is currently hosting this tab's live wrapper, so the
    /// widget is moved back out of the window before the tab is closed/hibernated/moved.
    fn pip_release_tab(&self, id: u64) {
        self.split_clear(id);
        let hosted = match self.pip.borrow().as_ref() {
            Some(w) => matches!(w.source, PipSource::Web(pid) if pid == id),
            None => false,
        };
        if hosted {
            self.pip_close(false, false);
        }
    }
    fn remove_tab_quiet(&self, id: u64) {
        self.vault.login_clear(id);
        self.pip_release_tab(id);
        let tab = {
            let mut s = self.st.borrow_mut();
            let Some(pos) = s.tabs.iter().position(|t| t.id == id) else { return; };
            let tab = s.tabs.remove(pos);
            prune_groups_in(&mut s);
            tab
        };
        self.remove_webview_all(&tab.wv);
        tab.wv.destroy();
    }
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
    fn add_tab(&self, url: &str) -> u64 {
        self.add_tab_in(url, 0)
    }
    fn add_tab_in(&self, url: &str, container: u64) -> u64 {
        self.add_tab_kind_full_opt(url, "web", false, false, container)
    }
    fn new_tab_in(&self, container: u64) {
        let id = self.add_tab_in("about:blank", container);
        self.select(id);
        self.focus_address();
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
            (idx, was_active, url, t.pinned, t.split != 0)
        };
        let (idx, was_active, url, pinned, had_split) = info;
        if had_split {
            self.split_clear(id);
        }
        // The wrapper of a tab shown in PiP must go back to the stack before it is dropped.
        self.pip_release_tab(id);
        let nid = self.add_tab_kind_full_opt(&url, "web", false, false, cid);
        let removed = {
            let mut s = self.st.borrow_mut();
            let Some(new_pos) = s.tabs.iter().position(|t| t.id == nid) else { return; };
            let mut new_tab = s.tabs.remove(new_pos);
            new_tab.pinned = pinned;
            let at = idx.min(s.tabs.len());
            s.tabs.insert(at, new_tab);
            s.tabs.iter().position(|t| t.id == id).map(|pos| s.tabs.remove(pos))
        };
        if let Some(old) = removed {
            self.vault.login_clear(old.id);
            self.remove_webview_all(&old.wv);
            old.wv.destroy();
        }
        if was_active {
            self.select(nid);
        } else {
            if had_split {
                self.apply_geometry();
                self.sync_content();
            }
            self.push_state();
        }
    }
    /// Add a lazily restored web tab that keeps its metadata without loading its URL until selected.
    fn add_tab_lazy(&self, url: &str, title: &str, favicon: &str, container: u64) -> u64 {
        let id = self.add_tab_kind_full_opt(url, "web", false, true, container);
        let s = self.st.borrow();
        if let Some(t) = s.tabs.iter().find(|x| x.id == id) {
            if !title.trim().is_empty() {
                *t.title.borrow_mut() = title.trim().to_string();
            }
            if !favicon.is_empty() {
                *t.favicon.borrow_mut() = favicon.to_string();
            }
        }
        id
    }
    /// A private tab gets a fresh ephemeral WebContext of its own from wry (no disk data,
    /// nothing shared with other tabs — private ones included).
    fn add_private_tab(&self, url: &str) -> u64 {
        self.add_tab_kind_full_opt(url, "web", true, false, 0)
    }
    fn add_tab_kind(&self, url: &str, kind: &'static str) -> u64 {
        self.add_tab_kind_full_opt(url, kind, false, false, 0)
    }
    fn add_tab_kind_full_opt(&self, url: &str, kind: &'static str, private: bool, lazy: bool, container: u64) -> u64 {
        let container = if private || kind != "web" {
            0
        } else if container != 0 && !self.st.borrow().containers.iter().any(|c| c.id == container) {
            0
        } else {
            container
        };
        let id = { let mut s = self.st.borrow_mut(); let id = s.next_id; s.next_id += 1; id };
        let url_rc = Rc::new(RefCell::new(url.to_string()));
        let title_rc = Rc::new(RefCell::new(if kind != "web" || url.is_empty() || url == "about:blank" {
            String::new()
        } else {
            tab_caption(url)
        }));
        let status_rc = Rc::new(RefCell::new(String::new()));
        let error_rc: Rc<RefCell<Option<PvLoadError>>> = Rc::new(RefCell::new(None));
        let favicon_rc = Rc::new(RefCell::new(if kind == "web" {
            favicon_lookup(url)
        } else {
            String::new()
        }));
        let hover_rc = Rc::new(RefCell::new(String::new()));
        let find_total_rc = Rc::new(Cell::new(0u32));
        let find_idx_rc = Rc::new(Cell::new(0u32));

        let ctx_nonce = new_ctx_nonce(id);
        let profile = if private {
            let p = HqProfile::new_ephemeral();
            self.attach_downloads_once(&p);
            p
        } else if container == 0 {
            self.default_profile.clone()
        } else {
            let mut map = self.container_ctxs.borrow_mut();
            let entry = map.entry(container).or_insert_with(|| {
                let data_dir = qt_profile_data_dir(container);
                let cache_dir = home().join(format!(".cache/hermes-lite/qt-webdata-c/{container}"));
                let _ = std::fs::create_dir_all(&data_dir);
                let _ = std::fs::create_dir_all(&cache_dir);
                migrate_webkit_cookies_pre_open(container);
                let p = HqProfile::new_persistent(&format!("container-{container}"), &data_dir, &cache_dir);
                migrate_webkit_cookies_post_open(&p, container);
                ContainerCtx { profile: p, downloads_wired: false }
            });
            if !entry.downloads_wired {
                self.attach_downloads_once(&entry.profile);
                entry.downloads_wired = true;
            }
            entry.profile.clone()
        };

        let ctl_ipc = self.clone();
        let url_ipc = url_rc.clone();
        let ctx_nonce_ipc = ctx_nonce.clone();
        let screen_share_wv: Rc<RefCell<Option<HqWebView>>> = Rc::new(RefCell::new(None));
        let screen_share_wv_ipc = screen_share_wv.clone();
        let on_ipc: Option<Rc<dyn Fn(&str)>> = Some(Rc::new(move |body: &str| {
                let Ok(v) = serde_json::from_str::<Value>(body) else { return; };
                let cmd = v["cmd"].as_str().unwrap_or("");
                if cmd == "screen_share_start" {
                    let host = origin_host(&url_ipc.borrow());
                    let wv_now = screen_share_wv_ipc.borrow().clone();
                    let fail = |w: &HqWebView, msg: &str| {
                        let js = format!(
                            "window.__hlScreenShareFail && window.__hlScreenShareFail({});",
                            serde_json::to_string(msg).unwrap_or_else(|_| "\"screen sharing failed\"".into())
                        );
                        w.eval(&js);
                    };
                    match browser_db::perm_get(&host, "screen") {
                        Some(false) => {
                            if let Some(w) = wv_now { fail(&w, "Permission denied"); }
                            return;
                        }
                        Some(true) => {
                            if let Some(w) = wv_now { w.screen_share_start(); }
                            else if let Some(w) = screen_share_wv_ipc.borrow().as_ref() { fail(w, "Tab closed"); }
                            return;
                        }
                        None => {
                            let host_owned = host.clone();
                            let wv_then = wv_now;
                            let parent = ctl_ipc.active_parent_window();
                            qt_ffi::confirm_dialog(
                                &parent,
                                "هرمس براوزر",
                                &format!("سایت {host} اجازه‌ی دسترسی به اشتراک صفحه را می‌خواهد."),
                                "اجازه",
                                "رد کردن",
                                move |allow| {
                                    browser_db::perm_set(&host_owned, "screen", allow);
                                    if let Some(w) = wv_then {
                                        if allow {
                                            w.screen_share_start();
                                        } else {
                                            let js = format!(
                                                "window.__hlScreenShareFail && window.__hlScreenShareFail({});",
                                                serde_json::to_string("Permission denied").unwrap_or_else(|_| "\"Permission denied\"".into())
                                            );
                                            w.eval(&js);
                                        }
                                    }
                                },
                            );
                            return;
                        }
                    }
                }
                if cmd == "screen_share_stop" {
                    if let Some(w) = screen_share_wv_ipc.borrow().as_ref() { w.screen_share_stop(); }
                    return;
                }
                if v["cmd"].as_str() == Some("ctx_action")
                    && v["nonce"].as_str() == Some(ctx_nonce_ipc.as_str())
                {
                    let action = v["action"].as_str().unwrap_or("");
                    let text = v["text"].as_str().unwrap_or("");
                    if action == "search" {
                        let q = text.trim();
                        if !q.is_empty() {
                            let engine = load_config()["searchEngine"].as_str().unwrap_or("google").to_string();
                            ctl_ipc.add_tab_in(&search_url(q, &engine), container);
                        }
                    } else {
                        let title = v["title"].as_str().unwrap_or("");
                        let u = v["url"].as_str().unwrap_or("");
                        let snippet = v["snippet"].as_str().unwrap_or("");
                        let fa = load_config()["lang"].as_str() == Some("fa");
                        if let Some(prompt) = build_hermes_web_prompt(action, text, title, u, snippet, fa) {
                            ctl_ipc.ask_hermes(&prompt);
                        }
                    }
                    return;
                }
                if v["cmd"].as_str() == Some("pip_open") {
                    if let Some(cfg) = pip_cfg_from_msg(&v) {
                        ctl_ipc.open_pip(PipSource::Web(id), &cfg);
                    }
                    return;
                }
                if matches!(
                    v["cmd"].as_str(),
                    Some("pip_close") | Some("pip_back") | Some("pip_drag") | Some("pip_resize")
                ) {
                    ctl_ipc.handle_pip_chrome_ipc(&v);
                    return;
                }
                if private { return; }
                let tab_host = url_host(&url_ipc.borrow());
                let claimed = v["host"].as_str().unwrap_or("");
                if !ipc_host_trusted(&tab_host, claimed) { return; }
                if v["cmd"].as_str() == Some("sv_call") {
                    let tab_id = id;
                    let sv_id = v["id"].as_u64().unwrap_or(0);
                    let method = v["method"].as_str().unwrap_or("").to_string();
                    let args = v["args"].clone();
                    let cfg = load_config();
                    let enabled = cfg["vaultEnabled"].as_bool().unwrap_or(false);
                    let notes = cfg["vaultNotes"].as_bool().unwrap_or(false);
                    if method == "note_open" {
                        if notes {
                            let payload = vault_note_open_payload(&args);
                            ctl_ipc.forward_note_open(&payload);
                            ctl_ipc.sv_reply_now(tab_id, sv_id, &json!({ "ok": true }));
                        } else {
                            ctl_ipc.sv_reply_now(
                                tab_id,
                                sv_id,
                                &vault_err_response(&VaultErr::new("NOTE_UNAVAILABLE", 0, "note_unavailable")),
                            );
                        }
                        return;
                    }
                    if method == "save_ignore" {
                        ctl_ipc.vault.ignore_host(&tab_host);
                        ctl_ipc.sv_reply_now(tab_id, sv_id, &json!({ "ok": true }));
                        return;
                    }
                    if method == "save_allowed" {
                        let ignored = ctl_ipc.vault.is_ignored(&tab_host);
                        ctl_ipc.sv_reply_now(tab_id, sv_id, &json!({ "ok": true, "ignored": ignored }));
                        return;
                    }
                    if method == "open_vault" {
                        if !enabled && !notes {
                            ctl_ipc.sv_reply_now(
                                tab_id,
                                sv_id,
                                &vault_err_response(&VaultErr::new("DISABLED", 0, "vault_disabled")),
                            );
                            return;
                        }
                        ctl_ipc.open_vault_app();
                        ctl_ipc.sv_reply_now(tab_id, sv_id, &json!({ "ok": true }));
                        return;
                    }
                    let is_cred = matches!(
                        method.as_str(),
                        "match"
                            | "reveal"
                            | "cards"
                            | "reveal_card"
                            | "save_check"
                            | "save"
                            | "login_attempt"
                            | "login_outcome"
                            | "login_save"
                            | "login_dismiss"
                    );
                    let is_note = matches!(method.as_str(), "note_folders" | "note_status");
                    if !is_cred && !is_note {
                        ctl_ipc.sv_reply_now(
                            tab_id,
                            sv_id,
                            &vault_err_response(&VaultErr::new("UNKNOWN_METHOD", 0, "unknown_method")),
                        );
                        return;
                    }
                    if is_cred && !enabled {
                        ctl_ipc.sv_reply_now(
                            tab_id,
                            sv_id,
                            &vault_err_response(&VaultErr::new("DISABLED", 0, "vault_disabled")),
                        );
                        return;
                    }
                    if is_note && !notes {
                        ctl_ipc.sv_reply_now(
                            tab_id,
                            sv_id,
                            &vault_err_response(&VaultErr::new("NOTE_UNAVAILABLE", 0, "note_unavailable")),
                        );
                        return;
                    }
                    let shared = ctl_ipc.vault.clone();
                    let tx = ctl_ipc.page_tx.clone();
                    let host = tab_host;
                    std::thread::spawn(move || {
                        let now = std::time::SystemTime::now()
                            .duration_since(std::time::UNIX_EPOCH)
                            .map(|d| d.as_secs())
                            .unwrap_or(0);
                        let payload = vault_page_call(&shared, tab_id, &method, &args, &host, now);
                        let js = format!(
                            "window.__svReply && window.__svReply({}, {})",
                            sv_id,
                            serde_json::to_string(&payload).unwrap_or_else(|_| "null".into())
                        );
                        let _ = tx.send((tab_id, js));
                    });
                    return;
                }
                if v["cmd"].as_str() == Some("cred_found") {
                    ctl_ipc.cred_found(
                        claimed,
                        v["username"].as_str().unwrap_or(""),
                        v["password"].as_str().unwrap_or(""),
                    );
                } else if v["cmd"].as_str() == Some("icon") {
                    let href = v["href"].as_str().unwrap_or("");
                    if ipc_icon_ok(href) { ctl_ipc.tab_icon(claimed, href); }
                }
            }));

        let wv = HqWebView::new(&profile, false, true, on_ipc);
        *screen_share_wv.borrow_mut() = Some(wv.clone());
        self.host.add_webview(&wv);
        if kind == "web" {
            wv.set_identity_script(&identity_spoof_js(&load_config()));
        }

        let cfg = load_config();
        let dark_bg = resolved_browser_theme(&cfg) == "dark";
        let (br, bg, bb, ba) = preview_bg_rgba(dark_bg);
        wv.set_bg(br, bg, bb, ba);
        wv.set_zoom(pagezoom_for_url(url));

        if kind == "web" {
            let (pf, fd) = {
                let s = self.st.borrow();
                (s.web_persian_font, s.web_force_dark)
            };
            let font = cfg["font"].as_str().unwrap_or("Vazirmatn");
            apply_user_content_to_view(&wv, pf, fd, font, &userscripts_load());
        }
        {
            let fa = cfg["lang"].as_str() == Some("fa");
            let label = pip_labels(fa)["pip"].as_str().unwrap_or("Picture in picture").to_string();
            let pip_src = format!(
                "{PIP_JS}\n;window.__hlPipInstall && window.__hlPipInstall({{label:{}}});",
                json!(&label)
            );
            wv.set_pip_script(&pip_src);
        }

        // Build QtWebEngine callbacks (attach on every PvTab so converted panel tabs also have them).
        let mut h = HqWebHandlers::default();
        {
            let popups = self.popups.clone();
            h.on_new_window = Some(Box::new(move |u, bg| {
                let _ = popups.send((u.to_string(), private, if private { 0 } else { container }, bg));
            }));

            let ctl_nav = self.clone();
            h.on_nav_request = Some(Box::new(move |uri, _is_main| {
                if uri.len() >= 7 && uri[..7].eq_ignore_ascii_case("file://") {
                    if let Some(site) = local_site_url(uri) {
                        let _ = ctl_nav.open_url(&site, false);
                        return false;
                    }
                    if let Some(local_path) = local_path_from_nav(uri) {
                        let _ = ctl_nav.open_local_path(&local_path);
                        return false;
                    }
                }
                true
            }));

            let ctl_aud = self.clone();
            h.on_audio = Some(Box::new(move |_| ctl_aud.push_state_soon()));
            let ctl_mut = self.clone();
            h.on_muted = Some(Box::new(move |_| ctl_mut.push_state_soon()));

            let hover_m = hover_rc.clone();
            let ctl_m = self.clone();
            h.on_hover = Some(Box::new(move |uri| {
                let changed = {
                    let mut hv = hover_m.borrow_mut();
                    if *hv != uri { *hv = uri.to_string(); true } else { false }
                };
                if changed { ctl_m.sync_status(); }
            }));

            let ctl_fs = self.clone();
            h.on_fullscreen = Some(Box::new(move |enter| {
                if enter { ctl_fs.enter_html_fullscreen(); } else { ctl_fs.leave_html_fullscreen(); }
            }));

            let ctl_fc = self.clone();
            let ft = find_total_rc.clone();
            let fi = find_idx_rc.clone();
            h.on_find_result = Some(Box::new(move |active, total| {
                ft.set(total);
                fi.set(active);
                if ctl_fc.active_id() == Some(id) {
                    ctl_fc.update_find_count(active, total);
                }
            }));

            let ctl_z = self.clone();
            h.on_wheel_zoom = Some(Box::new(move |dir| {
                ctl_z.zoom_tab(Some(id), dir);
            }));

            let ctl_perm = self.clone();
            h.on_permission = Some(Box::new(move |host, kind_key, req| {
                let parent = ctl_perm.active_parent_window();
                ask_permission(&parent, req, kind_key, host);
            }));
            h.on_desktop_media = Some(Box::new(move |host, req| {
                let fa = load_config()["lang"].as_str() == Some("fa");
                if browser_db::perm_get(host, "screen") == Some(false) {
                    req.cancel();
                    return;
                }
                req.pick(
                    if fa { "اشتراک صفحه" } else { "Share screen" },
                    if fa { "صفحه‌ها" } else { "Screens" },
                    if fa { "پنجره‌ها" } else { "Windows" },
                    if fa { "اشتراک" } else { "Share" },
                    if fa { "لغو" } else { "Cancel" },
                    fa,
                );
            }));

            let ctl_cm = self.clone();
            let wv_cm = wv.clone();
            let nonce_cm = ctx_nonce.clone();
            h.on_context_menu = Some(Box::new(move |x, y, link, media, media_type, editable, has_sel| {
                let fa = load_config()["lang"].as_str() == Some("fa");
                let mut items: Vec<Value> = Vec::new();
                if !link.is_empty() && (link.starts_with("http://") || link.starts_with("https://")) {
                    items.push(json!({"id": "open_new", "label": if fa { "باز کردن پیوند در تب جدید" } else { "Open link in new tab" }}));
                    items.push(json!({"id": "open_bg", "label": if fa { "باز کردن در تب پس‌زمینه" } else { "Open link in background tab" }}));
                    items.push(json!({"id": "open_priv", "label": if fa { "باز کردن در تب ناشناس" } else { "Open link in private tab" }}));
                    items.push(json!({"id": "open_split", "label": if fa { "باز کردن پیوند در نمای تقسیم‌شده" } else { "Open link in split view" }}));
                    for c in &ctl_cm.st.borrow().containers {
                        let lbl = if fa {
                            format!("باز کردن پیوند در کانتینر «{}»", c.name)
                        } else {
                            format!("Open link in container “{}”", c.name)
                        };
                        items.push(json!({"id": format!("open_ctx:{}", c.id), "label": lbl}));
                    }
                    items.push(json!({"id": "copy_link", "label": if fa { "کپی نشانی پیوند" } else { "Copy link address" }}));
                    items.push(json!({"sep": true}));
                }
                if wv_cm.can_back() {
                    items.push(json!({"id": "back", "label": if fa { "بازگشت" } else { "Back" }}));
                }
                if wv_cm.can_forward() {
                    items.push(json!({"id": "forward", "label": if fa { "جلو" } else { "Forward" }}));
                }
                items.push(json!({"id": "reload", "label": if fa { "بارگذاری مجدد" } else { "Reload" }}));
                items.push(json!({"sep": true}));
                if media_type == 1 && !media.is_empty() {
                    items.push(json!({"id": "copy_img", "label": if fa { "کپی نشانی تصویر" } else { "Copy image address" }}));
                }
                if media_type == 2 || (media_type == 3 && !media.is_empty()) {
                    let lbl = pip_labels(fa)["pip"].as_str().unwrap_or("Picture in picture").to_string();
                    items.push(json!({"id": "pip", "label": lbl}));
                }
                if has_sel {
                    items.push(json!({"id": "copy", "label": if fa { "کپی" } else { "Copy" }}));
                    items.push(json!({"id": "search_sel", "label": if fa { "جستجوی متن انتخاب‌شده در وب" } else { "Search web for selection" }}));
                    items.push(json!({"id": "ask_sel", "label": if fa { "از هرمس بپرس" } else { "Ask Hermes about selection" }}));
                    items.push(json!({"id": "tr_sel", "label": if fa { "ترجمه به فارسی با هرمس" } else { "Translate to Persian with Hermes" }}));
                    items.push(json!({"id": "sum_sel", "label": if fa { "خلاصه با هرمس" } else { "Summarize with Hermes" }}));
                } else {
                    items.push(json!({"id": "sum_page", "label": if fa { "خلاصه‌کردن این صفحه با هرمس" } else { "Summarize this page with Hermes" }}));
                    items.push(json!({"id": "ask_page", "label": if fa { "از هرمس درباره این صفحه بپرس" } else { "Ask Hermes about this page" }}));
                }
                if editable {
                    items.push(json!({"id": "paste", "label": if fa { "چسباندن" } else { "Paste" }}));
                    if qt_ffi::clipboard_has_image() {
                        items.push(json!({"id": "paste_img", "label": if fa { "چسباندن تصویر" } else { "Paste image" }}));
                    }
                }
                items.push(json!({"sep": true}));
                items.push(json!({"id": "devtools", "label": if fa { "بررسی عنصر (DevTools)" } else { "Inspect (DevTools)" }}));

                let parent = ctl_cm.active_parent_window();
                let ij = serde_json::to_string(&items).unwrap_or_else(|_| "[]".into());
                let link_o = link.to_string();
                let media_o = media.to_string();
                let wv_a = wv_cm.clone();
                let ctl_a = ctl_cm.clone();
                let nonce_a = nonce_cm.clone();
                qt_ffi::popup_menu(&parent, &ij, x, y, fa, false, move |picked| {
                    if let Some(cid_s) = picked.strip_prefix("open_ctx:") {
                        if let Ok(cid) = cid_s.parse::<u64>() {
                            let tid = ctl_a.add_tab_in(&link_o, cid);
                            ctl_a.select(tid);
                            ctl_a.show();
                        }
                        return;
                    }
                    match picked {
                        "open_new" => {
                            let tid = if private { ctl_a.add_private_tab(&link_o) } else { ctl_a.add_tab_in(&link_o, container) };
                            ctl_a.select(tid);
                            ctl_a.show();
                        }
                        "open_bg" => { ctl_a.add_tab_background(&link_o, private, container); }
                        "open_priv" => {
                            let tid = ctl_a.add_private_tab(&link_o);
                            ctl_a.select(tid);
                            ctl_a.show();
                        }
                        "open_split" => {
                            let active_before = ctl_a.split_active_ready();
                            let tid = if private { ctl_a.add_private_tab(&link_o) } else { ctl_a.add_tab_in(&link_o, container) };
                            if let Some(aid) = active_before {
                                ctl_a.split_pair(aid, tid, false);
                            }
                            ctl_a.select(tid);
                            ctl_a.show();
                        }
                        "back" => wv_a.back(),
                        "forward" => wv_a.forward(),
                        "reload" => wv_a.reload(),
                        "copy_link" => qt_ffi::clipboard_set_text(&link_o),
                        "copy_img" => qt_ffi::clipboard_set_text(&media_o),
                        "copy" => wv_a.std_action(3),
                        "paste" => wv_a.std_action(5),
                        "paste_img" => {
                            let imgs = read_clipboard_images();
                            if !imgs.is_empty() { wv_a.eval(&clipboard_image_paste_js(&imgs)); }
                        }
                        "pip" => {
                            let src_js = serde_json::to_string(&media_o).unwrap_or_else(|_| "\"\"".into());
                            let js = format!("if (!window.__hlPipRequest) {{\n{PIP_JS}\n}}\nwindow.__hlPipRequest && window.__hlPipRequest({{src: {src_js}}});");
                            wv_a.eval(&js);
                        }
                        "search_sel" => wv_a.eval(&ctx_action_js(&nonce_a, "search")),
                        "ask_sel" | "ask_page" => wv_a.eval(&ctx_action_js(&nonce_a, "ask")),
                        "tr_sel" => wv_a.eval(&ctx_action_js(&nonce_a, "translate")),
                        "sum_sel" | "sum_page" => wv_a.eval(&ctx_action_js(&nonce_a, "summarize")),
                        "devtools" => wv_a.open_devtools(),
                        _ => {}
                    }
                });
            }));

            let ctl_fav = self.clone();
            let fav_rc_n = favicon_rc.clone();
            let url_rc_n = url_rc.clone();
            h.on_icon = Some(Box::new(move |png| {
                if png.is_empty() { return; }
                let d = format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(png));
                let changed = {
                    let mut f = fav_rc_n.borrow_mut();
                    if *f != d { *f = d.clone(); true } else { false }
                };
                if changed {
                    if !private {
                        favicon_store(&url_rc_n.borrow(), &d);
                        ctl_fav.bump_meta();
                    }
                    ctl_fav.push_state_soon();
                }
            }));
        }

        let title_t = title_rc.clone();
        let url_t = url_rc.clone();
        let error_t = error_rc.clone();
        let ctl_t = self.clone();
        h.on_title = Some(Box::new(move |t| {
            if t.starts_with("chrome-error://") || error_t.borrow().is_some() {
                return;
            }
            if !t.is_empty() {
                *title_t.borrow_mut() = t.to_string();
                let u = url_t.borrow().clone();
                if kind == "web" && !private {
                    history_record(&u, t);
                    ctl_t.bump_meta();
                }
                ctl_t.push_state_soon();
            }
        }));

        let status_l = status_rc.clone();
        let error_l = error_rc.clone();
        let hover_l = hover_rc.clone();
        let url_l = url_rc.clone();
        let title_l = title_rc.clone();
        let ctl_l = self.clone();
        let wv_l = wv.clone();
        h.on_load = Some(Box::new(move |phase, u| {
            // phase: 0 = started, 1 = committed/loading, 2 = finished, 3 = failed
            if phase == 0 {
                hover_l.borrow_mut().clear();
                if error_l.borrow_mut().take().is_some() {
                    ctl_l.sync_content();
                }
            }
            if !u.is_empty() && u != "about:blank" && !u.starts_with("chrome-error://") {
                *url_l.borrow_mut() = u.to_string();
                let z = pagezoom_for_url(u);
                if (wv_l.zoom() - z).abs() > 1e-4 {
                    wv_l.set_zoom(z);
                    ctl_l.push_zoom(id, z);
                }
            }
            let next = match phase {
                0 => "connecting",
                1 => "loading",
                2 => "",
                3 => "failed",
                _ => return,
            };
            if phase == 2 && u.starts_with("chrome-error://") {
                return;
            }
            if phase == 2 && error_l.borrow_mut().take().is_some() {
                ctl_l.sync_content();
            }
            if phase == 2 && !u.is_empty() && u != "about:blank" {
                if title_l.borrow().is_empty() {
                    *title_l.borrow_mut() = tab_caption(u);
                }
                if !private {
                    let t_now = title_l.borrow().clone();
                    history_record(u, &t_now);
                    ctl_l.bump_meta();
                    let ctl_th = ctl_l.clone();
                    let u_th = u.to_string();
                    qt_ffi::timeout_once(Duration::from_millis(900), move || {
                        let _ = ctl_th.with_tab(Some(id), |t| {
                            if t.kind == "web" && t.url.borrow().as_str() == u_th {
                                save_thumbnail(&t.wv, &u_th);
                            }
                        });
                    });
                }
                if !u.starts_with("http://127.0.0.1:") {
                    for item in userscripts_load() {
                        if item["enabled"].as_bool() == Some(false) { continue; }
                        if item["kind"].as_str() != Some("js") { continue; }
                        let pat = item["match"].as_str().unwrap_or("");
                        let code = item["code"].as_str().unwrap_or("");
                        if !code.trim().is_empty() && userscript_matches_url(pat, u) {
                            wv_l.eval(code);
                        }
                    }
                }
                if !private {
                    let cfg_p = load_config();
                    let vault_enabled = cfg_p["vaultEnabled"].as_bool().unwrap_or(false);
                    let vault_notes = cfg_p["vaultNotes"].as_bool().unwrap_or(false);
                    if !vault_enabled {
                        let creds = passwords_match_all(&passwords_load(), &url_host(u));
                        wv_l.eval(&cred_script(&creds));
                    }
                    if kind == "web"
                        && !u.starts_with("http://127.0.0.1:")
                        && (vault_enabled || vault_notes)
                    {
                        wv_l.eval(&vault_script(vault_enabled, vault_notes));
                    }
                }
            }
            if phase == 2 {
                // A navigation in the tab hosted by PiP (link click, reload, omnibox, ...)
                // replaces the document, including the attached state and toolbar. Re-run
                // the page attach once the fresh document has finished loading.
                let script = {
                    let pip = ctl_l.pip.borrow();
                    pip.as_ref().and_then(|p| p.reattach_script(id))
                };
                if let Some(js) = script { wv_l.eval(&js); }
            }
            {
                let mut st = status_l.borrow_mut();
                if st.as_str() == next || (next.is_empty() && st.as_str() == "failed") { return; }
                *st = next.to_string();
            }
            ctl_l.push_state_soon();
        }));

        let error_e = error_rc.clone();
        let status_e = status_rc.clone();
        let url_e = url_rc.clone();
        let title_e = title_rc.clone();
        let ctl_e = self.clone();
        h.on_load_error = Some(Box::new(move |u, domain, code, raw_err| {
            let fallback_url = url_e.borrow().clone();
            let target_url = if u.is_empty() || u.starts_with("chrome-error://") {
                fallback_url.as_str()
            } else {
                u
            };
            let Some(err) = classify_load_error(target_url, domain, code, raw_err) else {
                return;
            };
            *url_e.borrow_mut() = err.url.clone();
            if title_e.borrow().is_empty() {
                *title_e.borrow_mut() = tab_caption(&err.url);
            }
            *status_e.borrow_mut() = "failed".to_string();
            *error_e.borrow_mut() = Some(err);
            ctl_e.sync_content();
            ctl_e.push_state();
        }));

        if kind == "web" {
            let ctl_click = self.clone();
            h.on_pointer_down = Some(Box::new(move || {
                let activate = {
                    let s = ctl_click.st.borrow();
                    if !s.split_wide || s.active == id {
                        false
                    } else {
                        let Some(tab) = s.tabs.iter().find(|t| t.id == id) else { return; };
                        tab.split != 0
                            && s.tabs.iter().any(|t| t.id == s.active && t.split == id)
                    }
                };
                if activate {
                    ctl_click.select(id);
                }
            }));
        }
        wv.set_handlers(h);
        {
            let mut s = self.st.borrow_mut();
            let sid = s.active_session;
            s.tabs.push(PvTab {
                id,
                kind,
                private,
                wv,
                url: url_rc,
                title: title_rc,
                status: status_rc,
                error: error_rc,
                pinned: false,
                favicon: favicon_rc,
                hover_url: hover_rc,
                find_total: find_total_rc,
                find_idx: find_idx_rc,
                unloaded: Cell::new(lazy),
                container,
                group: 0,
                session: sid,
                split: 0,
                split_axis: false,
                split_ratio: 0.5,
            });
        }
        if kind == "web" && !lazy && !url.is_empty() && url != "about:blank" {
            self.load_tab(id, url);
        }
        id
    }
    fn load_tab(&self, id: u64, url: &str) {
        if let Some((kind, canonical)) = parse_internal_page_url(url) {
            let _ = self.open_internal_tab(kind, &canonical);
            return;
        }
        let site = local_site_url(url);
        let url = site.as_deref().unwrap_or(url);
        if let Some(local_path) = local_path_from_nav(url) {
            let _ = self.open_local_path(&local_path);
            return;
        }
        {
            let mut s = self.st.borrow_mut();
            if let Some(t) = s.tabs.iter_mut().find(|t| t.id == id) {
                if t.kind != "web" {
                    t.kind = "web";
                    *t.title.borrow_mut() = tab_caption(url);
                }
                *t.url.borrow_mut() = url.to_string();
                *t.error.borrow_mut() = None;
                t.wv.load_url(url);
            }
        }
        self.push_state();
        self.sync_content();
    }
    /// History navigation for a web tab (panel tabs are HTML and never touch WebKit).
    fn nav_tab(&self, tab: Option<u64>, action: &str) -> Result<(), String> {
        let res = self.with_tab(tab, |t| {
            if t.kind != "web" {
                return (false, None);
            }
            match action {
                "back" => {
                    let had = t.error.borrow_mut().take().is_some();
                    t.wv.back();
                    (had, None)
                }
                "forward" => {
                    let had = t.error.borrow_mut().take().is_some();
                    t.wv.forward();
                    (had, None)
                }
                _ => {
                    if let Some(err) = t.error.borrow_mut().take() {
                        if !err.url.is_empty() {
                            return (true, Some((t.wv.clone(), err.url)));
                        }
                    }
                    t.wv.reload();
                    (false, None)
                }
            }
        });
        match res {
            Some((had_err, retry)) => {
                if let Some((wv, u)) = retry {
                    wv.load_url(&u);
                }
                if had_err {
                    self.sync_content();
                    self.push_state();
                }
                Ok(())
            }
            None => Err("no preview tab".into()),
        }
    }
    fn toggle_bookmark(&self) {
        let info = {
            let s = self.st.borrow();
            s.tabs.iter().find(|t| t.id == s.active && t.kind == "web")
                .map(|t| (t.url.borrow().clone(), t.title.borrow().clone()))
        };
        let Some((url, title)) = info else { return };
        if url.is_empty() || url == "about:blank" { return; }
        browser_db::bookmarks_toggle(&url, &title);
        self.bump_meta();
        self.push_state();
    }
    fn remove_bookmark(&self, url: &str) {
        if browser_db::bookmarks_remove_url(url) {
            self.bump_meta();
            self.push_state();
        }
    }
    fn close_tab(&self, id: u64) {
        self.vault.login_clear(id);
        let split_partner_id = self.split_partner(id);
        let had_split = split_partner_id.is_some();
        self.pip_release_tab(id);
        let info = {
            let s = self.st.borrow();
            let Some(t) = s.tabs.iter().find(|x| x.id == id) else { return };
            let sid = t.session;
            let idx = s.tabs.iter().filter(|x| x.session == sid).position(|x| x.id == id).unwrap_or(0);
            (idx, s.active == id, sid)
        };
        let (idx, was_active, tab_sid) = info;
        let tab = {
            let mut s = self.st.borrow_mut();
            let Some(abs_i) = s.tabs.iter().position(|t| t.id == id) else { return };
            let tab = s.tabs.remove(abs_i);
            prune_groups_in(&mut s);
            tab
        };
        if !tab.private {
            let u = tab.url.borrow().clone();
            if tab.kind != "web" || (!u.is_empty() && u != "about:blank") {
                closed_tabs_push(&mut self.st.borrow_mut().closed_tabs, tab.kind, &u, tab.container);
            }
        }
        let was_blank_web = tab.kind == "web" && {
            let u = tab.url.borrow();
            u.is_empty() || u.as_str() == "about:blank"
        };
        self.host.remove_webview(&tab.wv);
        self.split_host.remove_webview(&tab.wv);
        tab.wv.destroy();
        if had_split {
            self.split_clear(id);
        }
        let (next, multi_sess, is_active_sess) = {
            let s = self.st.borrow();
            let sess_tabs: Vec<u64> = s.tabs.iter().filter(|t| t.session == tab_sid).map(|t| t.id).collect();
            let next = if was_active
                && split_partner_id
                    .map(|pid| s.tabs.iter().any(|t| t.id == pid))
                    .unwrap_or(false)
            {
                split_partner_id
            } else if sess_tabs.is_empty() {
                None
            } else {
                Some(sess_tabs[idx.min(sess_tabs.len() - 1)])
            };
            (next, s.sessions.len() > 1, s.active_session == tab_sid)
        };
        match next {
            Some(nid) => {
                if was_active { self.select(nid); } else {
                    if had_split {
                        self.apply_geometry();
                        self.sync_content();
                    }
                    self.push_state();
                }
            }
            None if multi_sess && !was_blank_web && is_active_sess => {
                let nid = self.add_tab("about:blank");
                self.set_tab_session(nid, tab_sid);
                self.select(nid);
            }
            None if is_active_sess => { self.hide(); }
            None => { self.push_state(); }
        }
    }
    fn open_url(&self, url: &str, new_tab: bool) -> u64 {
        if let Some((kind, canonical)) = parse_internal_page_url(url) {
            return self.open_internal_tab(kind, &canonical);
        }
        let site = local_site_url(url);
        let url = site.as_deref().unwrap_or(url);
        if let Some(local_path) = local_path_from_nav(url) {
            return self.open_local_path(&local_path);
        }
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
    fn sessions_json(&self) -> Value {
        let s = self.st.borrow();
        let sessions: Vec<Value> = s.sessions.iter().map(|sess| {
            let tab_count = s.tabs.iter().filter(|t| t.session == sess.id).count();
            json!({
                "id": sess.id,
                "name": sess.name,
                "display_name": if sess.name.is_empty() { "Default" } else { sess.name.as_str() },
                "color": sess.color,
                "active": sess.id == s.active_session,
                "tab_count": tab_count,
                "project_id": sess.project_id,
            })
        }).collect();
        json!({ "active_session": s.active_session, "sessions": sessions })
    }
    fn tabs_json_filtered(&self, session_ref: Option<&str>, all_sessions: bool) -> Value {
        let s = self.st.borrow();
        let filter_sid = if all_sessions {
            None
        } else if let Some(raw) = session_ref {
            resolve_session_ref(raw, &s.sessions)
        } else {
            Some(s.active_session)
        };
        let tabs: Vec<Value> = s.tabs.iter().filter(|t| {
            match filter_sid {
                Some(sid) => t.session == sid,
                None => true,
            }
        }).map(|t| {
            let container_name = if t.container == 0 {
                "default".to_string()
            } else {
                s.containers.iter().find(|c| c.id == t.container).map(|c| c.name.clone()).unwrap_or_default()
            };
            let session_name = s.sessions.iter()
                .find(|x| x.id == t.session)
                .map(|x| if x.name.is_empty() { "Default".to_string() } else { x.name.clone() })
                .unwrap_or_default();
            json!({
                "id": t.id,
                "kind": t.kind,
                "private": t.private,
                "url": t.url.borrow().clone(),
                "title": t.title.borrow().clone(),
                "active": t.id == s.active,
                "can_back": t.kind == "web" && t.wv.can_back(),
                "container": t.container,
                "container_name": container_name,
                "session": t.session,
                "session_name": session_name,
            })
        }).collect();
        let sessions: Vec<Value> = s.sessions.iter().map(|sess| {
            json!({
                "id": sess.id,
                "name": if sess.name.is_empty() { "Default" } else { sess.name.as_str() },
                "color": sess.color,
                "active": sess.id == s.active_session,
                "tab_count": s.tabs.iter().filter(|t| t.session == sess.id).count(),
            })
        }).collect();
        json!({ "tabs": tabs, "active": s.active, "active_session": s.active_session, "sessions": sessions })
    }
    fn containers_json(&self) -> Value {
        let s = self.st.borrow();
        let containers: Vec<Value> = s.containers.iter().map(|c| {
            let open_tabs = s.tabs.iter()
                .filter(|t| t.kind == "web" && !t.private && t.container == c.id)
                .count();
            json!({ "id": c.id, "name": c.name, "color": c.color, "open_tabs": open_tabs })
        }).collect();
        json!({ "containers": containers })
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
        let _ = std::fs::remove_file(cookie_jar_file_for(cid));
        let _ = std::fs::remove_dir_all(container_data_dir(cid));
        {
            let mut s = self.st.borrow_mut();
            s.containers.retain(|c| c.id != cid);
            containers_save(s.container_next, &s.containers);
        }
        if was_active {
            let next = {
                let s = self.st.borrow();
                let sess_tabs: Vec<u64> = s.tabs.iter().filter(|t| t.session == s.active_session).map(|t| t.id).collect();
                if sess_tabs.is_empty() {
                    None
                } else {
                    Some(sess_tabs[active_idx.min(sess_tabs.len() - 1)])
                }
            };
            match next {
                Some(nid) => self.select(nid),
                None => self.hide(),
            }
        } else {
            self.push_state();
        }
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
        s.tabs.iter().find(|t| t.kind == "web" && !t.private && t.url.borrow().contains("chat.deepseek.com")).map(|t| t.id)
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
    qt_ffi::timeout_repeat(Duration::from_millis(350), move || {
        if fin_t.borrow().is_none() {
            return false;
        }
        while let Ok(out) = rx_out.borrow().try_recv() {
            let Ok(v) = serde_json::from_str::<Value>(out.trim()) else { continue };
            if v["ready"].as_bool().unwrap_or(false) && !injected.get() {
                let path = v["path"].as_str().unwrap_or("");
                if !known.is_empty() && path != known {
                    if !nav_done.get() {
                        nav_done.set(true);
                        let url = format!("https://chat.deepseek.com{}", known);
                        pv_c.load_tab(tab, &url);
                    }
                } else {
                    injected.set(true);
                    let _ = pv_c.with_tab(Some(tab), |t| { t.wv.eval(&ask_js); });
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
            t.wv.eval_cb(probe_js, move |out| { let _ = tx.send(out.to_string()); });
        });
        true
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

/// URL (or local path) passed on the command line — how the desktop entry hands us a link
/// when Hermes Browser is the system default browser. Plain words are ignored.
fn cli_url(args: &[String]) -> Option<String> {
    args.iter().find_map(|raw| {
        let v = raw.trim();
        let low = v.to_lowercase();
        if low.starts_with("http://") || low.starts_with("https://") || low.starts_with("file://")
            || low.starts_with("about:") || v.starts_with('/') || v.starts_with("~/")
        {
            Some(normalize_url(v))
        } else {
            None
        }
    })
}

/// Hand a link to the already-running window over the preview bridge socket (the same path
/// the agent's browser tool uses), so clicking a link never kills the live chat window.
fn forward_url_to_running(url: &str) -> bool {
    use std::os::unix::net::UnixStream;
    let Ok(mut s) = UnixStream::connect(preview_sock_path()) else { return false };
    let _ = s.set_read_timeout(Some(Duration::from_secs(5)));
    let req = json!({ "method": "open", "params": { "url": url, "new_tab": true, "undock": true } });
    if writeln!(s, "{req}").is_err() { return false; }
    let mut line = String::new();
    if BufReader::new(&s).read_line(&mut line).is_err() { return false; }
    serde_json::from_str::<Value>(&line).map(|v| v["ok"].as_bool() == Some(true)).unwrap_or(false)
}

fn parse_proc_environ_var(raw: &[u8], key: &[u8]) -> Option<String> {
    raw.split(|&b| b == 0).find_map(|entry| {
        let rest = entry.strip_prefix(key)?.strip_prefix(b"=")?;
        Some(String::from_utf8_lossy(rest).into_owned())
    })
}

fn normalize_home_dir(p: &str) -> PathBuf {
    let trimmed = p.trim();
    std::fs::canonicalize(trimmed).unwrap_or_else(|_| Path::new(trimmed).components().collect())
}

fn should_kill_instance(
    pid: i32,
    my_pid: i32,
    comm: &str,
    my_comm: &str,
    proc_home: Option<&str>,
    my_home: &str,
) -> bool {
    if pid == my_pid || my_comm.is_empty() || my_home.trim().is_empty() {
        return false;
    }
    if comm.trim() != my_comm {
        return false;
    }
    let Some(other_home) = proc_home else { return false };
    if other_home.trim().is_empty() {
        return false;
    }
    normalize_home_dir(other_home) == normalize_home_dir(my_home)
}

// Single instance by takeover: a fresh launch kills only older processes running the same
// binary name (`comm`) under the same `HOME` (its ACP child exits on stdin EOF).
// Set `HERMES_LITE_NO_KILL=1` to skip takeover explicitly.
fn kill_older_instances() {
    if let Ok(v) = std::env::var("HERMES_LITE_NO_KILL") {
        let v = v.trim();
        if v == "1" || v.eq_ignore_ascii_case("true") || v.eq_ignore_ascii_case("yes") {
            return;
        }
    }
    let my_comm = std::fs::read_to_string("/proc/self/comm")
        .unwrap_or_default()
        .trim()
        .to_string();
    let my_home = std::env::var("HOME").unwrap_or_default();
    if my_comm.is_empty() || my_home.trim().is_empty() {
        return;
    }
    let me = std::process::id() as i32;
    let mut old: Vec<i32> = Vec::new();
    if let Ok(rd) = std::fs::read_dir("/proc") {
        for e in rd.flatten() {
            let Ok(pid) = e.file_name().to_string_lossy().parse::<i32>() else { continue };
            if pid == me { continue; }
            let comm = std::fs::read_to_string(e.path().join("comm")).unwrap_or_default();
            if comm.trim() != my_comm { continue; }
            let proc_home = std::fs::read(e.path().join("environ"))
                .ok()
                .and_then(|raw| parse_proc_environ_var(&raw, b"HOME"));
            if should_kill_instance(pid, me, &comm, &my_comm, proc_home.as_deref(), &my_home) {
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
    let url_arg = cli_url(&std::env::args().skip(1).collect::<Vec<_>>());
    if let Some(u) = &url_arg {
        if forward_url_to_running(u) {
            return;
        }
    }
    kill_older_instances();
    // Everything the app writes (WebKit's plain-text cookie jar, caches, config) is private:
    // 0077 makes every file/dir created by this process (and its WebKit children) owner-only.
    unsafe { libc::umask(0o077); }
    lock_down_profile();
    prepare_cookie_jar();
    for c in containers_load().1 { prepare_cookie_jar_for(c.id); }
    // One-time background compaction of oversized legacy favicon PNGs (>8 KB -> max 32x32).
    std::thread::spawn(|| {
        let mut favs = favicons_load();
        let mut changed = false;
        for val in favs.values_mut() {
            if let Some(compact) = compact_oversized_favicon_data_url(val) {
                *val = compact;
                changed = true;
            }
        }
        if changed {
            favicons_save(&favs);
        }
    });
    // Optional FreeType stem darkening so unhinted/variable fonts match Chromium regular weight.
    if std::env::var_os("FREETYPE_PROPERTIES").is_none() {
        std::env::set_var(
            "FREETYPE_PROPERTIES",
            "autofitter:no-stem-darkening=0 autofitter:darkening-parameters=500,120,1000,80,1667,50,2333,0 cff:no-stem-darkening=0 cff:darkening-parameters=500,120,1000,80,1667,50,2333,0",
        );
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
        .replace("/*__PURE__*/", PURE_JS)
        .replace("/*__APP__*/", APP_JS);
    let browser_html = html.replace(
        "<body data-theme=\"light\">",
        "<body data-theme=\"light\" data-window=\"browser\">",
    );

    let js_tx_ui = js_tx.clone();
    use ksni::blocking::TrayMethods;
    let (tray_tx, tray_rx) = mpsc::channel::<TrayCmd>();
    if let Err(e) = (HermesTray { tx: tray_tx }).spawn() {
        eprintln!("tray unavailable: {e}");
    }
    let tray_rx = Rc::new(RefCell::new(tray_rx));

    let init_cfg = load_config();
    let init_bt = resolved_browser_theme(&init_cfg);
    let proxy_url = format!("http://127.0.0.1:{PROXY_PORT}");
    let proxy_bypass = proxy_bypass_hosts().join(";");
    let disable_gpu = preview_no_accel(&init_cfg, std::env::var_os("HERMES_LITE_PV_NO_ACCEL").is_some());
    qt_ffi::app_init("ac.najm.hermes-lite", &proxy_url, &proxy_bypass, disable_gpu);
    qt_ffi::register_ui_html("chat", &html);
    qt_ffi::register_ui_html("browser", &browser_html);
    apply_native_dark(init_bt == "dark");

    {
        if !*bridge_started.borrow() {
            *bridge_started.borrow_mut() = true;
            start_preview_bridge(bridge_tx.clone());
        }
        let window = HqWin::new(
            "Hermes",
            1180,
            780,
            true,
            true,
            "ac.najm.hermes-lite",
            icon_path().as_deref(),
            false,
        );
        let start_maximized = restore_geometry_from(&window, &geometry_path());

        let webview: Rc<RefCell<Option<HqWebView>>> = Rc::new(RefCell::new(None));
        let qt_data_dir = qt_profile_data_dir(0);
        let qt_cache_dir = home().join(".cache/hermes-lite/qt-webdata");
        let _ = std::fs::create_dir_all(&qt_data_dir);
        let _ = std::fs::create_dir_all(&qt_cache_dir);
        migrate_webkit_cookies_pre_open(0);
        let default_profile = HqProfile::new_persistent("default", &qt_data_dir, &qt_cache_dir);
        migrate_webkit_cookies_post_open(&default_profile, 0);

        let pv_host = HqHost::new(&window);
        let pv_split_host = HqHost::new(&window);
        let status_pill = HqStatusPill::new(&window);
        let split_chip = HqStatusPill::new(&window);
        let split_frame = HqSplitFrame::new(&window);
        let split_hint = HqSplitHint::new(&window);
        let pv_for_find: Rc<RefCell<Option<PreviewCtl>>> = Rc::new(RefCell::new(None));
        let find_bar = {
            let pf1 = pv_for_find.clone();
            let pf2 = pv_for_find.clone();
            let pf3 = pv_for_find.clone();
            HqFindBar::new(
                &window,
                move |q| {
                    if let Some(pv) = pf1.borrow().as_ref() {
                        pv.find_query(q);
                    }
                },
                move |fwd| {
                    if let Some(pv) = pf2.borrow().as_ref() {
                        pv.find_step(fwd);
                    }
                },
                move || {
                    if let Some(pv) = pf3.borrow().as_ref() {
                        pv.find_close();
                    }
                },
            )
        };
        find_bar.set_dark(init_bt == "dark");

        let init_w = init_cfg["previewWidth"].as_i64().map(|v| v as i32).unwrap_or(360).max(280);
        let (popup_tx, popup_rx) = mpsc::channel::<(String, bool, u64, bool)>();
        let (container_next, containers) = containers_load();
        let (hib_next, hib_groups) = hibernated_groups_load();
        let pv_state = Rc::new(RefCell::new(PvState {
            tabs: Vec::new(), active: 0, next_id: 1, width: init_w, open: false, undocked: false, fill: false, overlay: false,
            rtl: false,
            vertical: init_cfg["pvVertical"].as_bool().unwrap_or(false),
            vtab_collapsed: init_cfg["pvVtabCollapsed"].as_bool().unwrap_or(false),
            vtab_width: (init_cfg["pvVtabWidth"].as_i64().unwrap_or(PV_VTAB_DEFAULT as i64) as i32)
                .clamp(PV_VTAB_MIN, PV_VTAB_MAX),
            vtab_hover: false,
            pending_cred: None,
            closed_tabs: Vec::new(),
            containers,
            container_next,
            groups: Vec::new(),
            group_next: 1,
            sessions: vec![default_session()],
            active_session: 1,
            session_next: 2,
            all_view: false,
            auto_project_session: init_cfg["pvAutoProjectSession"].as_bool().unwrap_or(true),
            hib_groups,
            hib_next,
            adblock: init_cfg["adBlock"].as_bool().unwrap_or(true),
            show_bmbar: init_cfg["showBookmarksBar"].as_bool().unwrap_or(false),
            show_statusbar: init_cfg["showStatusBar"].as_bool().unwrap_or(true),
            web_persian_font: init_cfg["webPersianFont"].as_bool().unwrap_or(false),
            web_force_dark: init_cfg["webForceDark"].as_bool().unwrap_or(false),
            find_open: false,
            find_query: String::new(),
            html_fullscreen: false,
            was_win_fullscreen: false,
            panel_project: String::new(),
            panel_project_name: String::new(),
            panel_project_color: String::new(),
            panel_root: String::new(),
            files_open_seq: 0,
            files_open: None,
            host_rect: HqRect::new(0, 0, 0, 0),
            area_rect: HqRect::new(0, 0, 0, 0),
            split_narrow: false,
            split_wide: false,
            split_hint_edge: String::new(),
        }));
        let (page_tx, page_rx) = mpsc::channel::<(u64, String)>();
        let pvctl = PreviewCtl {
            st: pv_state,
            host: pv_host,
            split_host: pv_split_host,
            window: window.clone(),
            chat: webview.clone(),
            popups: popup_tx,
            js_tx: js_tx.clone(),
            default_profile: default_profile.clone(),
            container_ctxs: Rc::new(RefCell::new(HashMap::new())),
            push_pending: Rc::new(Cell::new(false)),
            push_soon_pending: Rc::new(Cell::new(false)),
            session_save_pending: Rc::new(Cell::new(false)),
            meta_ver: Rc::new(Cell::new(1)),
            meta_cache: Rc::new(RefCell::new(None)),
            chat_meta_ver: Rc::new(Cell::new(0)),
            det_meta_ver: Rc::new(Cell::new(0)),
            last_proxy_sig: Rc::new(RefCell::new(proxy_sig(&init_cfg))),
            last_identity_sig: Rc::new(RefCell::new(identity_sig(&init_cfg))),
            undock: Rc::new(RefCell::new(None)),
            html: Rc::new(html.clone()),
            status_pill,
            split_frame,
            split_hint,
            split_chip,
            downloads: Rc::new(RefCell::new(DlState::load())),
            find_bar,
            pending_pdf_tabs: Rc::new(RefCell::new(HashMap::new())),
            pip: Rc::new(RefCell::new(None)),
            vault: VaultShared::new(),
            page_tx: page_tx.clone(),
        };
        *pv_for_find.borrow_mut() = Some(pvctl.clone());
        {
            let ctl = pvctl.clone();
            pvctl.split_chip.set_click_cb(move || {
                if let Some((left, right, _, _)) = ctl.split_active_pair() {
                    let active = ctl.st.borrow().active;
                    let partner = if active == left { right } else { left };
                    ctl.select(partner);
                    ctl.show();
                    ctl.push_state();
                }
            });
        }
        pvctl.attach_downloads_once(&pvctl.default_profile);
        // Pre-import legacy WebKitGTK cookies directly into each container's Chromium SQLite DB.
        for c in containers_load().1 {
            let _ = migrate_webkit_cookies_pre_open(c.id);
        }
        pvctl.set_side(init_cfg["lang"].as_str() == Some("fa"));
        pvctl.init_adblock();
        pvctl.apply_identity(&init_cfg);
        let _ = file_server();
        let restored_dock = pvctl.restore_session();

        {
            let pv = pvctl.clone();
            let w_k = window.clone();
            window.set_key_cb(move |key, sc, mods| {
                // Qt::Key_F11 = 0x0100003A, Qt::Key_Escape = 0x01000000
                if key == 0x0100003A {
                    if is_fullscreen(&w_k) { w_k.unfullscreen(); } else { w_k.fullscreen(); }
                    return true;
                }
                if key == 0x01000000 && is_fullscreen(&w_k) && !pv.st.borrow().html_fullscreen {
                    w_k.unfullscreen();
                    return true;
                }
                if let Some(dir) = pv_zoom_shortcut(key, sc, mods) {
                    pv.zoom_tab(None, dir);
                    return true;
                }
                if let Some(shortcut) = pv_key_shortcut(key, sc, mods) {
                    if pv.handle_shortcut(shortcut) {
                        return true;
                    }
                }
                false
            });
        }
        {
            let cfg0 = load_config();
            std::thread::spawn(move || {
                let _ = apply_proxy(&cfg0);
                let _ = apply_ssh_proxy(&cfg0);
            });
        }
        let ipc_view = webview.clone();
        let pv_ipc = pvctl.clone();
        let pv_pump = pvctl.clone();
        let child_in = child_in.clone();
        let boot_error = boot_error.clone();
        let win = window.clone();
        let js_tx_ui = js_tx_ui.clone();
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

        let on_ipc: Rc<dyn Fn(&str)> = Rc::new(move |body: &str| {
                let Ok(msg) = serde_json::from_str::<Value>(body) else { return };
                let eval = |js: &str| {
                    if let Some(view) = &*ipc_view.borrow() {
                        view.eval(js);
                    }
                };
                match msg["cmd"].as_str().unwrap_or("") {
                    "preview_toggle" => pv_ipc.toggle(),
                    "pv_panel_ctx" => {
                        pv_ipc.set_panel_ctx(
                            msg["project"].as_str().unwrap_or(""),
                            msg["root"].as_str().unwrap_or(""),
                            msg["projectName"].as_str().unwrap_or(""),
                            msg["projectColor"].as_str().unwrap_or(""),
                        );
                    }
                    "pv_overlay" => pv_ipc.set_overlay(msg["over"].as_bool().unwrap_or(false)),
                    "pv_close_pane" => pv_ipc.hide(),
                    "pv_fill" => pv_ipc.toggle_fill(),
                    "pv_undock" => pv_ipc.toggle_undock(),
                    "pip_open" => {
                        if let Some(cfg) = pip_cfg_from_msg(&msg) {
                            pv_ipc.open_pip(PipSource::Files, &cfg);
                        }
                    }
                    "pv_width" => {
                        if let Some(w) = msg["width"].as_i64() {
                            pv_ipc.set_width(w as i32);
                        }
                    }
                    "pv_width_done" => pv_ipc.save_width(),
                    cmd if cmd.starts_with("pv_") => {
                        pv_ipc.handle_browser_ipc(&msg, &eval);
                    }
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
                        apply_wake_config(&msg["config"]);
                        SAVE_SESSION_ENABLED.store(msg["config"]["savedSession"].as_bool().unwrap_or(true), Ordering::Relaxed);
                        let browser_theme = resolved_browser_theme(&msg["config"]);
                        let browser_dark = browser_theme == "dark";
                        apply_native_dark(browser_dark);
                        pv_ipc.find_bar.set_dark(browser_dark);
                        pv_ipc.refresh_detached_backdrop();
                        pv_ipc.set_tabs_background(browser_dark);
                        let mut mirror = serde_json::Map::new();
                        for k in [
                            "theme", "accent", "lang", "font", "latinFont", "mono",
                            "idEnabled", "idScope", "idTz", "idLat", "idLon",
                            "idBrowser", "idOs", "idMacEnabled", "idMacSeed",
                            "proxyOn", "proxyUpstream", "proxyIran", "proxyDirect",
                            "pvSplitDrag",
                            "vaultEnabled", "vaultNotes", "vaultRecentFolders", "vaultLearnLast",
                            "vaultSyncBrowser", "vaultSyncChats", "vaultSyncInterval", "vaultSyncTrigger",
                            "vaultSyncThinking",
                        ] {
                            if let Some(v) = msg["config"].get(k) {
                                mirror.insert(k.to_string(), v.clone());
                            }
                        }
                        if !mirror.is_empty() {
                            dashboard::bump_theme_version();
                            pv_ipc.eval_detached(&format!(
                                "window.__pvConfigSync && window.__pvConfigSync({})",
                                Value::Object(mirror)
                            ));
                        }
                        pv_ipc.set_side(msg["config"]["lang"].as_str() == Some("fa"));
                        pv_ipc.set_vertical(msg["config"]["pvVertical"].as_bool().unwrap_or(false));
                        pv_ipc.set_adblock(msg["config"]["adBlock"].as_bool().unwrap_or(true), false);
                        pv_ipc.set_bmbar(msg["config"]["showBookmarksBar"].as_bool().unwrap_or(false), false);
                        pv_ipc.set_statusbar(msg["config"]["showStatusBar"].as_bool().unwrap_or(true), false);
                        pv_ipc.set_reading_styles(
                            msg["config"]["webPersianFont"].as_bool().unwrap_or(false),
                            msg["config"]["webForceDark"].as_bool().unwrap_or(false),
                        );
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
                        let psig = proxy_sig(&msg["config"]);
                        let proxy_changed = {
                            let mut lp = pv_ipc.last_proxy_sig.borrow_mut();
                            if *lp != psig {
                                *lp = psig;
                                true
                            } else {
                                false
                            }
                        };
                        if proxy_changed {
                            let tx = js_tx_ui.clone();
                            let cfg = msg["config"].clone();
                            std::thread::spawn(move || {
                                if let Err(e) = apply_proxy(&cfg) {
                                    let _ = tx.send(format!(
                                        "window.__proxyError && window.__proxyError({})",
                                        serde_json::to_string(&e).unwrap_or_else(|_| "\"proxy error\"".into())
                                    ));
                                    return;
                                }
                                if let Err(e) = apply_ssh_proxy(&cfg) {
                                    let _ = tx.send(format!(
                                        "window.__proxyError && window.__proxyError({})",
                                        serde_json::to_string(&e).unwrap_or_else(|_| "\"proxy error\"".into())
                                    ));
                                }
                            });
                        }
                        let isig = identity_sig(&msg["config"]);
                        let identity_changed = {
                            let mut li = pv_ipc.last_identity_sig.borrow_mut();
                            if *li != isig {
                                *li = isig;
                                true
                            } else {
                                false
                            }
                        };
                        if identity_changed || proxy_changed {
                            pv_ipc.apply_identity(&msg["config"]);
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
                    "vault_status" => {
                        let cfg = load_config();
                        if !cfg["vaultEnabled"].as_bool().unwrap_or(false)
                            && !cfg["vaultNotes"].as_bool().unwrap_or(false)
                        {
                            eval("window.__vaultStatus && window.__vaultStatus({state:\"off\",port:null,notesAvailable:false})");
                        } else {
                            vault_spawn_status(js_tx_ui.clone(), pv_ipc.vault.clone(), cfg);
                        }
                    }
                    "vault_sync_status" => {
                        vault_spawn_sync_status(
                            js_tx_ui.clone(),
                            pv_ipc.vault.clone(),
                            load_config(),
                        );
                    }
                    "vault_sync_now" => {
                        vault_sync_spawn_now(pv_ipc.vault.clone());
                    }
                    "vault_folders" => {
                        vault_spawn_folders(
                            js_tx_ui.clone(),
                            pv_ipc.vault.clone(),
                            load_config(),
                            msg["id"].as_u64(),
                        );
                    }
                    "vault_note_save" => {
                        vault_spawn_note_save(js_tx_ui.clone(), pv_ipc.vault.clone(), load_config(), msg.clone());
                    }
                    "session_chat_rows" => {
                        let sid = msg["sid"]
                            .as_str()
                            .or_else(|| msg["session"].as_str())
                            .unwrap_or("")
                            .to_string();
                        if !sid.is_empty() {
                            vault_spawn_chat_rows(js_tx_ui.clone(), sid);
                        }
                    }
                    "vault_open_app" => pv_ipc.open_vault_app(),
                    "zoom" => {
                        if let Some(z) = msg["zoom"].as_f64() {
                            if let Some(view) = &*ipc_view.borrow() {
                                view.set_zoom(z.clamp(0.5, 2.0));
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
                    "session_rename" => {
                        let sid = msg["session"].as_str().unwrap_or("").to_string();
                        let title = msg["title"].as_str().unwrap_or("").trim().to_string();
                        let ok = !sid.is_empty() && !title.is_empty() && set_session_title(&sid, &title);
                        eval(&format!(
                            "window.__renamed && window.__renamed({}, {}, {})",
                            serde_json::to_string(&sid).unwrap_or_else(|_| "\"\"".into()),
                            serde_json::to_string(&title).unwrap_or_else(|_| "\"\"".into()),
                            ok
                        ));
                    }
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
                    "ssh_hosts" => {
                        let tx = js_tx_ui.clone();
                        std::thread::spawn(move || {
                            let payload = ssh_hosts();
                            let _ = tx.send(format!(
                                "window.__sshHosts && window.__sshHosts({})",
                                serde_json::to_string(&payload).unwrap_or_else(|_| "[]".into())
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
                        qt_ffi::clipboard_set_text(text);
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
                        if let Some(bytes) = qt_ffi::clipboard_read_image_png() {
                            let dir = home().join(".cache/hermes-lite");
                            let _ = std::fs::create_dir_all(&dir);
                            let stamp = std::time::SystemTime::now()
                                .duration_since(std::time::UNIX_EPOCH)
                                .map(|d| d.as_millis())
                                .unwrap_or(0);
                            let path = dir.join(format!("pasted-{}.png", stamp));
                            if std::fs::write(&path, &bytes).is_ok() {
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
                            if let Some(site) = local_site_url(url) {
                                let _ = pv_ipc.open_url(&site, true);
                            } else if let Some(local_path) = local_path_from_nav(url) {
                                let _ = pv_ipc.open_local_path(&local_path);
                            } else if url.starts_with("http://") || url.starts_with("https://") {
                                let _ = Command::new("xdg-open").arg(url).spawn();
                            }
                        }
                    }
                    "boot" => {
                        let data = json!({
                            "config": load_config(),
                            "osTheme": os_theme(),
                            "fonts": font_families(),
                            "latinfonts": latin_font_families(),
                            "monofonts": mono_font_families(),
                            "models": load_models_cache(),
                            "dbRecentModels": recent_models_from_db(),
                            "drafts": load_drafts(),
                            "projects": projects(),
                            "sessions": sessions(),
                            "home": home(),
                            "previewMcp": preview_mcp.clone(),
                            "error": boot_error.clone(),
                            "tzCoords": identity_tz_coords(),
                        });
                        eval(&format!("window.__boot && window.__boot({})", data));
                        // A session restored before the chat page existed is pushed now.
                        pv_ipc.push_state();
                        pv_ipc.sync_chat();
                        start_model_primer(js_tx_ui.clone());
                    }
                    "win" => match msg["action"].as_str().unwrap_or("") {
                        "show" => {
                            win.show();
                            win.present();
                        }
                        "min" => win.minimize(),
                        "max" => {
                            if win.is_maximized() {
                                win.unmaximize();
                            } else {
                                win.maximize();
                            }
                        }
                        "close" => win.close(),
                        "full" => {
                            if is_fullscreen(&win) { win.unfullscreen(); } else { win.fullscreen(); }
                        }
                        _ => {}
                    },
                    "drag" => {
                        win.start_move();
                    }
                    "resize" => {
                        win.start_resize(msg["edge"].as_str().unwrap_or(""));
                    }
                    "pick_images" => {
                        let paths = qt_ffi::file_dialog(
                            &win, 1, "Attach images", "", "",
                            "Images (*.png *.jpg *.jpeg *.gif *.webp *.bmp *.svg)",
                        );
                        eval(&format!(
                            "window.__picked && window.__picked({})",
                            serde_json::to_string(&paths).unwrap()
                        ));
                    }
                    "pick_folder" => {
                        let home_s = home().to_string_lossy().into_owned();
                        let paths = qt_ffi::file_dialog(&win, 3, "Choose folder", &home_s, "", "");
                        if let Some(p) = paths.into_iter().next() {
                            eval(&format!(
                                "window.__pickedFolder && window.__pickedFolder({})",
                                serde_json::to_string(&p).unwrap()
                            ));
                        }
                    }
                    "pick_folders" => {
                        let home_s = home().to_string_lossy().into_owned();
                        let paths = qt_ffi::file_dialog(&win, 4, "Choose folders", &home_s, "", "");
                        eval(&format!(
                            "window.__pickedFolders && window.__pickedFolders({})",
                            serde_json::to_string(&paths).unwrap()
                        ));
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
                    "file_url" => {
                        let id = msg["id"].as_u64().unwrap_or(0);
                        let path = msg["path"].as_str().unwrap_or("");
                        let (port, _) = file_server();
                        let payload = json!({
                            "url": file_url_for(path),
                            "base": format!("http://127.0.0.1:{port}")
                        });
                        eval(&format!("window.__fileUrl && window.__fileUrl({}, {})", id, payload));
                    }
                    "file_archive" => {
                        let id = msg["id"].as_u64().unwrap_or(0);
                        let path = msg["path"].as_str().unwrap_or("").to_string();
                        let tx = js_tx_ui.clone();
                        std::thread::spawn(move || {
                            let payload = list_archive(&path);
                            let _ = tx.send(format!(
                                "window.__fileArchive && window.__fileArchive({}, {})", id, payload
                            ));
                        });
                    }
                    "video_prepare" => {
                        let id = msg["id"].as_u64().unwrap_or(0);
                        let path = msg["path"].as_str().unwrap_or("").to_string();
                        let tx = js_tx_ui.clone();
                        std::thread::spawn(move || {
                            let payload = video_prepare(&path);
                            let _ = tx.send(format!(
                                "window.__videoPrepare && window.__videoPrepare({}, {})", id, payload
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
        });
        let view = HqWebView::new(&default_profile, true, false, Some(on_ipc));
        view.set_bg(0, 0, 0, 0);
        {
            let mut ch = HqWebHandlers::default();
            let popups_chat = pvctl.popups.clone();
            ch.on_new_window = Some(Box::new(move |u, bg| {
                let _ = popups_chat.send((u.to_string(), false, 0, bg));
            }));
            let pv_cm = pvctl.clone();
            let win_cm = window.clone();
            ch.on_context_menu = Some(Box::new(move |x, y, link, _media, _mt, _ed, _sel| {
                if link.is_empty() || (!link.starts_with("http://") && !link.starts_with("https://")) {
                    return;
                }
                let fa = load_config()["lang"].as_str() == Some("fa");
                let items = json!([
                    {"id": "open_new", "label": if fa { "باز کردن پیوند در تب جدید" } else { "Open link in new tab" }},
                    {"id": "open_bg", "label": if fa { "باز کردن در تب پس‌زمینه" } else { "Open link in background tab" }},
                    {"id": "open_priv", "label": if fa { "باز کردن در تب ناشناس" } else { "Open link in private tab" }},
                    {"id": "open_split", "label": if fa { "باز کردن پیوند در نمای تقسیم‌شده" } else { "Open link in split view" }},
                    {"id": "copy_link", "label": if fa { "کپی نشانی پیوند" } else { "Copy link address" }}
                ]);
                let ij = serde_json::to_string(&items).unwrap_or_else(|_| "[]".into());
                let link_o = link.to_string();
                let ctl_a = pv_cm.clone();
                qt_ffi::popup_menu(&win_cm, &ij, x, y, fa, false, move |picked| {
                    match picked {
                        "open_new" => {
                            let tid = ctl_a.add_tab_in(&link_o, 0);
                            ctl_a.select(tid);
                            ctl_a.show();
                        }
                        "open_bg" => { ctl_a.add_tab_background(&link_o, false, 0); }
                        "open_priv" => {
                            let tid = ctl_a.add_private_tab(&link_o);
                            ctl_a.select(tid);
                            ctl_a.show();
                        }
                        "open_split" => {
                            let active_before = ctl_a.split_active_ready();
                            let tid = ctl_a.add_tab_in(&link_o, 0);
                            if let Some(aid) = active_before {
                                ctl_a.split_pair(aid, tid, false);
                            }
                            ctl_a.select(tid);
                            ctl_a.show();
                        }
                        "copy_link" => qt_ffi::clipboard_set_text(&link_o),
                        _ => {}
                    }
                });
            }));
            view.set_handlers(ch);
        }
        view.load_url("hermes-ui://chat/");
        view.set_zoom(load_config()["zoom"].as_f64().unwrap_or(1.0).clamp(0.5, 2.0));
        window.set_base_webview(&view);
        window.add_resize_handles();
        window.raise_overlays();
        *webview.borrow_mut() = Some(view);
        platform::register_global_shortcuts(js_tx_shortcut.clone());
        let wake_cfg = load_config();
        let wake_on = wake_cfg["wakeWord"].as_bool().unwrap_or(true);
        WAKE_ENABLED.store(wake_on, Ordering::Relaxed);
        apply_wake_config(&wake_cfg);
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
        dashboard::start_scheduler(js_tx.clone(), load_config, os_theme, file_server);
        vault_sync_loop(pvctl.vault.clone());

        // Preview bridge: the unix-socket shim (scripts/preview_mcp.py) drives any tab.
        let pv_br = pvctl.clone();
        let popup_rx = Rc::new(RefCell::new(popup_rx));
        let bridge_rx = bridge_rx.clone();
        qt_ffi::timeout_repeat(Duration::from_millis(16), move || {
            // Popup windows (window.open / target=_blank / middle-click / Ctrl+Click) open as new preview tabs.
            let popup_urls: Vec<(String, bool, u64, bool)> = popup_rx.borrow_mut().try_iter().collect();
            for (u, private, container, bg) in popup_urls {
                if let Some(site) = local_site_url(&u) {
                    pv_br.open_url(&site, true);
                    continue;
                }
                if let Some(local_path) = local_path_from_nav(&u) {
                    let _ = pv_br.open_local_path(&local_path);
                    continue;
                }
                if bg {
                    pv_br.add_tab_background(&u, private, container);
                } else {
                    let id = if private { pv_br.add_private_tab(&u) } else { pv_br.add_tab_in(&u, container) };
                    pv_br.select(id);
                    pv_br.show();
                }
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
                        if let Some(site) = local_site_url(&url) {
                            let id = pv_br.open_url(&site, params["new_tab"].as_bool().unwrap_or(false));
                            if params["undock"].as_bool().unwrap_or(false) {
                                if pv_br.undock.borrow().is_none() {
                                    pv_br.undock();
                                } else if let Some(u) = &*pv_br.undock.borrow() {
                                    u.win.present();
                                }
                            }
                            let _ = reply.send(ok(json!({ "success": true, "url": site, "tab": id, "label": params["label"] })));
                            continue;
                        }
                        if let Some(local_path) = local_path_from_nav(&url) {
                            let id = pv_br.open_local_path(&local_path);
                            if params["undock"].as_bool().unwrap_or(false) {
                                if pv_br.undock.borrow().is_none() {
                                    pv_br.undock();
                                } else if let Some(u) = &*pv_br.undock.borrow() {
                                    u.win.present();
                                }
                            }
                            let _ = reply.send(ok(json!({ "success": true, "url": url, "tab": id, "label": params["label"] })));
                            continue;
                        }
                        let private = params["private"].as_bool().unwrap_or(false);
                        if let Some(sref) = params["session"].as_str().map(str::trim).filter(|s| !s.is_empty()) {
                            let color_hint = params["color"].as_str().unwrap_or("");
                            let sid = {
                                let s = pv_br.st.borrow();
                                resolve_session_ref(sref, &s.sessions)
                            };
                            match sid {
                                Some(id) => { pv_br.session_switch(id); }
                                None => {
                                    if sref.parse::<u64>().is_ok() {
                                        let _ = reply.send(err(&format!("no session with id {sref}")));
                                        continue;
                                    }
                                    match pv_br.session_create(sref, color_hint, "", true, false) {
                                        Ok(_) => {}
                                        Err(e) => {
                                            let _ = reply.send(err(&format!("could not create session '{sref}': {e}")));
                                            continue;
                                        }
                                    }
                                }
                            }
                        }
                        let has_container = params.get("container").is_some();
                        let mut cid = 0u64;
                        if has_container && !private {
                            match params["container"].as_str().map(str::trim) {
                                Some(s) if !s.is_empty() => {
                                    match resolve_container_ref(s, &pv_br.st.borrow().containers) {
                                        Some(id) => cid = id,
                                        None => {
                                            let _ = reply.send(err(&format!("no container named {s}")));
                                            continue;
                                        }
                                    }
                                }
                                _ => cid = 0,
                            }
                        }
                        let new_tab = params["new_tab"].as_bool().unwrap_or(false);
                        let id = if private {
                            let id = pv_br.add_private_tab(&url);
                            pv_br.select(id);
                            pv_br.show();
                            id
                        } else if has_container {
                            let id = pv_br.add_tab_in(&url, cid);
                            pv_br.select(id);
                            pv_br.show();
                            id
                        } else {
                            pv_br.open_url(&url, new_tab)
                        };
                        if params["undock"].as_bool().unwrap_or(false) {
                            if pv_br.undock.borrow().is_none() {
                                pv_br.undock();
                            } else if let Some(u) = &*pv_br.undock.borrow() {
                                u.win.present();
                            }
                        }
                        let cur_sid = pv_br.st.borrow().active_session;
                        let cur_sname = pv_br.st.borrow().sessions.iter()
                            .find(|x| x.id == cur_sid)
                            .map(|x| if x.name.is_empty() { "Default".to_string() } else { x.name.clone() })
                            .unwrap_or_default();
                        let _ = reply.send(ok(json!({ "success": true, "url": url, "tab": id, "session": cur_sid, "session_name": cur_sname, "label": params["label"] })));
                    }
                    "new_tab" => {
                        let raw = params["url"].as_str().unwrap_or("");
                        if let Some(sref) = params["session"].as_str().map(str::trim).filter(|s| !s.is_empty()) {
                            let color_hint = params["color"].as_str().unwrap_or("");
                            let sid = {
                                let s = pv_br.st.borrow();
                                resolve_session_ref(sref, &s.sessions)
                            };
                            match sid {
                                Some(id) => { pv_br.session_switch(id); }
                                None => {
                                    if sref.parse::<u64>().is_ok() {
                                        let _ = reply.send(err(&format!("no session with id {sref}")));
                                        continue;
                                    }
                                    if let Err(e) = pv_br.session_create(sref, color_hint, "", true, false) {
                                        let _ = reply.send(err(&format!("could not create session '{sref}': {e}")));
                                        continue;
                                    }
                                }
                            }
                        }
                        if let Some(site) = local_site_url(raw) {
                            let id = pv_br.open_url(&site, true);
                            let _ = reply.send(ok(json!({ "success": true, "tab": id, "url": normalize_url(raw) })));
                            continue;
                        }
                        if let Some(local_path) = local_path_from_nav(raw) {
                            let id = pv_br.open_local_path(&local_path);
                            let _ = reply.send(ok(json!({ "success": true, "tab": id, "url": normalize_url(raw) })));
                            continue;
                        }
                        let url = normalize_url(raw);
                        let u = if url.is_empty() { "about:blank".to_string() } else { url };
                        let private = params["private"].as_bool().unwrap_or(false);
                        let has_container = params.get("container").is_some();
                        let mut cid = 0u64;
                        if has_container && !private {
                            match params["container"].as_str().map(str::trim) {
                                Some(s) if !s.is_empty() => {
                                    match resolve_container_ref(s, &pv_br.st.borrow().containers) {
                                        Some(id) => cid = id,
                                        None => {
                                            let _ = reply.send(err(&format!("no container named {s}")));
                                            continue;
                                        }
                                    }
                                }
                                _ => cid = 0,
                            }
                        }
                        let id = if private {
                            pv_br.add_private_tab(&u)
                        } else if has_container {
                            pv_br.add_tab_in(&u, cid)
                        } else {
                            pv_br.add_tab(&u)
                        };
                        pv_br.select(id);
                        pv_br.show();
                        let cur_sid = pv_br.st.borrow().active_session;
                        let _ = reply.send(ok(json!({ "success": true, "tab": id, "url": u, "session": cur_sid })));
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
                        let all_sessions = params["all_sessions"].as_bool().unwrap_or(false);
                        let sref = params["session"].as_str().map(str::trim).filter(|s| !s.is_empty());
                        let _ = reply.send(ok(pv_br.tabs_json_filtered(sref, all_sessions)));
                    }
                    "sessions" => {
                        let _ = reply.send(ok(pv_br.sessions_json()));
                    }
                    "new_session" => {
                        let name = params["name"].as_str().unwrap_or("").trim().to_string();
                        if name.is_empty() {
                            let _ = reply.send(err("name is required"));
                            continue;
                        }
                        let color = params["color"].as_str().unwrap_or("").to_string();
                        let switch = params["switch"].as_bool().unwrap_or(true);
                        let reuse = params["reuse"].as_bool().unwrap_or(true);
                        let url = params["url"].as_str().map(normalize_url).unwrap_or_default();
                        let existing = if reuse {
                            let s = pv_br.st.borrow();
                            resolve_session_ref(&name, &s.sessions)
                        } else {
                            None
                        };
                        let (sid, reused) = if let Some(id) = existing {
                            if switch { pv_br.session_switch(id); }
                            (id, true)
                        } else {
                            match pv_br.session_create(&name, &color, "", switch, false) {
                                Ok(id) => (id, false),
                                Err(e) => {
                                    let _ = reply.send(err(&format!("could not create session: {e}")));
                                    continue;
                                }
                            }
                        };
                        let mut opened_tab: Option<u64> = None;
                        if !url.is_empty() {
                            if switch {
                                opened_tab = Some(pv_br.open_url(&url, false));
                            } else {
                                let tid = pv_br.add_tab(&url);
                                pv_br.set_tab_session(tid, sid);
                                pv_br.push_state();
                                opened_tab = Some(tid);
                            }
                        } else if switch {
                            pv_br.show();
                        }
                        let (sname, scol) = pv_br.st.borrow().sessions.iter()
                            .find(|x| x.id == sid)
                            .map(|x| (x.name.clone(), x.color.clone()))
                            .unwrap_or_default();
                        let mut out = json!({ "success": true, "session": sid, "name": sname, "color": scol, "reused": reused });
                        if let Some(tid) = opened_tab { out["tab"] = json!(tid); }
                        let _ = reply.send(ok(out));
                    }
                    "switch_session" => {
                        let sref = params["session"].as_str().unwrap_or("").trim();
                        let sid = {
                            let s = pv_br.st.borrow();
                            resolve_session_ref(sref, &s.sessions)
                        };
                        let Some(id) = sid else {
                            let _ = reply.send(err(&format!("no session matching '{sref}' (see desktop_preview action=sessions)")));
                            continue;
                        };
                        pv_br.session_switch(id);
                        pv_br.show();
                        let (sname, scol) = pv_br.st.borrow().sessions.iter()
                            .find(|x| x.id == id)
                            .map(|x| (if x.name.is_empty() { "Default".to_string() } else { x.name.clone() }, x.color.clone()))
                            .unwrap_or_default();
                        let _ = reply.send(ok(json!({ "success": true, "session": id, "name": sname, "color": scol })));
                    }
                    "rename_session" => {
                        let sid = if let Some(sref) = params["session"].as_str().map(str::trim).filter(|s| !s.is_empty()) {
                            let s = pv_br.st.borrow();
                            match resolve_session_ref(sref, &s.sessions) {
                                Some(id) => id,
                                None => {
                                    let _ = reply.send(err(&format!("no session matching '{sref}'")));
                                    continue;
                                }
                            }
                        } else {
                            pv_br.st.borrow().active_session
                        };
                        match pv_br.session_update(sid, params["name"].as_str(), params["color"].as_str()) {
                            Ok(()) => {
                                let (sname, scol) = pv_br.st.borrow().sessions.iter()
                                    .find(|x| x.id == sid)
                                    .map(|x| (x.name.clone(), x.color.clone()))
                                    .unwrap_or_default();
                                let _ = reply.send(ok(json!({ "success": true, "session": sid, "name": sname, "color": scol })));
                            }
                            Err(e) => { let _ = reply.send(err(&format!("could not update session: {e}"))); }
                        }
                    }
                    "delete_session" => {
                        let sref = params["session"].as_str().unwrap_or("").trim();
                        let move_ref = params["move_to"].as_str().unwrap_or("").trim();
                        let (sid, move_to) = {
                            let s = pv_br.st.borrow();
                            let src = resolve_session_ref(sref, &s.sessions);
                            let dst = if move_ref.is_empty() {
                                None
                            } else {
                                resolve_session_ref(move_ref, &s.sessions)
                            };
                            (src, dst)
                        };
                        let Some(id) = sid else {
                            let _ = reply.send(err(&format!("no session matching '{sref}'")));
                            continue;
                        };
                        if !move_ref.is_empty() && move_to.is_none() {
                            let _ = reply.send(err(&format!("no target session matching '{move_ref}'")));
                            continue;
                        }
                        match pv_br.session_delete(id, move_to) {
                            Ok(()) => {
                                let active_s = pv_br.st.borrow().active_session;
                                let _ = reply.send(ok(json!({ "success": true, "deleted": id, "active_session": active_s })));
                            }
                            Err(e) => { let _ = reply.send(err(&format!("could not delete session: {e}"))); }
                        }
                    }
                    "move_tab" => {
                        let sref = params["session"].as_str().unwrap_or("").trim();
                        let sid = {
                            let s = pv_br.st.borrow();
                            resolve_session_ref(sref, &s.sessions)
                        };
                        let Some(target_sid) = sid else {
                            let _ = reply.send(err(&format!("no session matching '{sref}'")));
                            continue;
                        };
                        let Some(tid) = tab.or_else(|| pv_br.active_id()) else {
                            let _ = reply.send(err("no tab to move"));
                            continue;
                        };
                        if pv_br.move_tab_to_session(tid, target_sid) {
                            let _ = reply.send(ok(json!({ "success": true, "tab": tid, "session": target_sid })));
                        } else {
                            let _ = reply.send(err("tab already in session or not found"));
                        }
                    }
                    "containers" => {
                        let _ = reply.send(ok(pv_br.containers_json()));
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
                            t.wv.eval(
                                "(() => { const d = document.createElement('div'); d.style.cssText = 'position:fixed;inset:0;border:2px solid rgba(59,130,246,.55);pointer-events:none;z-index:2147483647;border-radius:2px;'; const l = document.createElement('div'); l.textContent = 'read'; l.style.cssText = 'position:absolute;left:6px;top:6px;background:#3b82f6;color:#fff;font:600 10px/16px sans-serif;padding:0 5px;border-radius:4px;'; d.appendChild(l); document.documentElement.appendChild(d); setTimeout(() => { d.style.transition = 'opacity .3s'; d.style.opacity = '0'; }, 450); setTimeout(() => d.remove(), 800); })()"
                            );
                            let r = reply.clone();
                            t.wv.eval_cb(
                                "({url: location.href, title: document.title, text: document.body ? document.body.innerText : ''})",
                                move |out| { let _ = r.send(read_result_json(out, start, count)); },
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
                                match action.as_str() {
                                    "back" => t.wv.back(),
                                    "forward" => t.wv.forward(),
                                    _ => t.wv.reload(),
                                }
                                ok(json!({ "success": true, "action": action, "tab": t.id }))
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
                            t.wv.eval_cb(&js, move |out| {
                                let _ = r.send(wrap_js_result(out));
                            });
                        });
                        if res.is_none() {
                            let _ = reply.send(err("no such preview tab (see desktop_preview action=tabs)"));
                        }
                    }
                    "screenshot" => {
                        let res = pv_br.with_tab(tab, |t| {
                            let out = match t.wv.snapshot_png(0) {
                                Some(png) => {
                                    let (w, h) = png_size(&png);
                                    json!({ "ok": true, "result": {
                                        "success": true, "width": w, "height": h,
                                        "png": base64::engine::general_purpose::STANDARD.encode(&png),
                                    }}).to_string()
                                }
                                None => json!({ "ok": false, "error": "snapshot failed" }).to_string(),
                            };
                            let _ = reply.send(out);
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
            true
        });
        // Channel -> main loop -> JS.
        const PANEL_CB: [&str; 17] = [
            "window.__filesList", "window.__gitChanges", "window.__gitDiff",
            "window.__readText", "window.__fileUrl", "window.__fileArchive",
            "window.__videoPrepare", "window.__pvSuggest",
            "window.__pvDashboardState", "window.__pvDashboardPromptPreview",
            "window.__egressIp", "window.__proxyError",
            "window.__vaultStatus", "window.__vaultSyncStatus",
            "window.__vaultFolders", "window.__vaultNoteSaved",
            "window.__chatRows",
        ];
        let pump_view = webview.clone();
        let pump_rx = js_rx.clone();
        let pump_pv = pv_pump;
        qt_ffi::timeout_repeat(std::time::Duration::from_millis(16), move || {
            let mut batch = String::new();
            let mut det = String::new();
            while let Ok(js) = pump_rx.borrow().try_recv() {
                if PANEL_CB.into_iter().any(|p| js.starts_with(p)) {
                    det.push_str(&js);
                    det.push('\n');
                }
                batch.push_str(&js);
                batch.push('\n');
            }
            if !batch.is_empty() {
                if let Some(view) = &*pump_view.borrow() {
                    view.eval(&batch);
                }
            }
            if !det.is_empty() {
                pump_pv.eval_detached(&det);
            }
            true
        });

        // Replies for in-page Secure Vault calls must land on the tab's own webview.
        let page_pv = pvctl.clone();
        let page_rx = Rc::new(RefCell::new(page_rx));
        qt_ffi::timeout_repeat(Duration::from_millis(16), move || {
            while let Ok((tid, js)) = page_rx.borrow().try_recv() {
                let _ = page_pv.with_tab(Some(tid), |t| t.wv.eval(&js));
            }
            true
        });

        // Save geometry as it changes, debounced 700ms.
        let geo_pending = Rc::new(std::cell::Cell::new(false));
        let schedule_save = {
            let w = window.clone();
            let pending = geo_pending.clone();
            Rc::new(move || {
                if pending.get() {
                    return;
                }
                pending.set(true);
                let w = w.clone();
                let pending = pending.clone();
                qt_ffi::timeout_once(Duration::from_millis(700), move || {
                    pending.set(false);
                    if w.is_visible() {
                        save_geometry(&w);
                    }
                });
            })
        };
        {
            let s = schedule_save.clone();
            let pv = pvctl.clone();
            window.set_resize_cb(move |_w, _h| {
                s();
                pv.apply_geometry();
            });
        }

        // Keep the custom titlebar's maximize button in sync with the window.
        let state_view = webview.clone();
        let state_save = schedule_save.clone();
        let state_pv = pvctl.clone();
        window.set_state_cb(move |mx, _fs| {
            if let Some(view) = &*state_view.borrow() {
                view.eval(&format!("window.__winState && window.__winState({mx})"));
            }
            state_save();
            state_pv.apply_geometry();
        });

        let quitting = Rc::new(std::cell::Cell::new(false));
        let quitting_del = quitting.clone();
        let pv_quit = pvctl.clone();
        let w_close = window.clone();
        window.set_close_cb(move || {
            save_geometry(&w_close);
            if quitting_del.get() {
                if let Some(u) = &*pv_quit.undock.borrow() {
                    save_geometry_to(&u.win, &browser_geometry_path());
                }
                pv_quit.save_dock_state();
                pv_quit.save_session();
                return true;
            }
            // Closing keeps Hermes alive in the tray; real quit is the tray's «خروج».
            w_close.hide();
            false
        });

        let tray_win = window.clone();
        let pv_tray_quit = pvctl.clone();
        let quitting_tray = quitting.clone();
        let tray_rx = tray_rx.clone();
        qt_ffi::timeout_repeat(Duration::from_millis(50), move || {
            while let Ok(cmd) = tray_rx.borrow_mut().try_recv() {
                match cmd {
                    TrayCmd::Toggle if tray_win.is_visible() => {
                        save_geometry(&tray_win);
                        tray_win.hide();
                    }
                    TrayCmd::Toggle | TrayCmd::Show => {
                        tray_win.show();
                        tray_win.present();
                    }
                    TrayCmd::Quit => {
                        quitting_tray.set(true);
                        save_geometry(&tray_win);
                        if let Some(u) = &*pv_tray_quit.undock.borrow() {
                            save_geometry_to(&u.win, &browser_geometry_path());
                            u.win.hide();
                        }
                        if let Some(p) = &*pv_tray_quit.pip.borrow() {
                            p.win.hide();
                        }
                        tray_win.hide();
                        pv_tray_quit.save_dock_state();
                        pv_tray_quit.save_session();
                        browser_db::close_db();
                        qt_ffi::app_quit();
                        return false;
                    }
                }
            }
            true
        });

        window.show();
        if let Some(u) = &url_arg {
            // Launched for a link (default browser): show only the browser window, keep the
            // chat in the tray — it is still alive and the tray icon brings it back.
            pvctl.open_url(u, true);
            pvctl.undock();
            window.hide();
        } else {
            window.present();
            if start_maximized {
                window.maximize();
            }
            pvctl.apply_restored_dock_state(restored_dock);
        }
    }

    let _ = qt_ffi::app_run();
    if let Some(c) = child.as_mut() {
        let _ = c.kill();
    }
    browser_db::close_db();
    let _ = std::io::Write::flush(&mut std::io::stdout());
    let _ = std::io::Write::flush(&mut std::io::stderr());
    unsafe { libc::_exit(0) };
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::{TcpListener, TcpStream};

    #[test]
    fn identity_ua_chrome_win11() {
        assert_eq!(
            identity_ua("chrome", "win11"),
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36"
        );
    }

    #[test]
    fn identity_ua_edge_win10() {
        assert_eq!(
            identity_ua("edge", "win10"),
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36 Edg/134.0.0.0"
        );
    }

    #[test]
    fn identity_ua_firefox_linux() {
        assert_eq!(
            identity_ua("firefox", "linux"),
            "Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0"
        );
    }

    #[test]
    fn identity_ua_safari_macos() {
        assert_eq!(
            identity_ua("safari", "macos"),
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15"
        );
    }

    #[test]
    fn identity_ua_chrome_android() {
        assert_eq!(
            identity_ua("chrome", "android"),
            "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Mobile Safari/537.36"
        );
    }

    #[test]
    fn identity_host_is_direct_rules() {
        let cfg = json!({
            "proxyOn": true,
            "proxyUpstream": "socks5://127.0.0.1:10800",
            "proxyIran": true,
            "proxyDirect": "najm.ac\nfull:exact.test\nkeyword:sponsor",
        });
        for host in [
            "localhost",
            "127.0.0.1",
            "192.168.1.5",
            "digikala.ir",
            "najm.ac",
            "a.najm.ac",
            "exact.test",
            "my-sponsor-site.com",
        ] {
            assert!(identity_host_is_direct(&cfg, host), "{host} should be direct");
        }
        assert!(!identity_host_is_direct(&cfg, "example.com"));
        assert!(!identity_host_is_direct(&cfg, "sub.exact.test"));

        let mut no_iran = cfg.clone();
        no_iran["proxyIran"] = json!(false);
        assert!(!identity_host_is_direct(&no_iran, "digikala.ir"));

        let ignored = json!({
            "proxyOn": true,
            "proxyUpstream": "socks5://127.0.0.1:10800",
            "proxyIran": false,
            "proxyDirect": "geosite:category-ir\nregexp:\\.ir$\ngeoip:ir",
        });
        assert!(!identity_host_is_direct(&ignored, "digikala.ir"));
        assert!(!identity_host_is_direct(&ignored, "example.com"));
    }

    #[test]
    fn identity_site_is_proxied_requires_upstream() {
        let active = json!({
            "proxyOn": true,
            "proxyUpstream": "socks5://127.0.0.1:10800",
            "proxyIran": true,
            "proxyDirect": "",
            "idEnabled": true,
            "idScope": "proxy",
        });
        assert!(identity_site_is_proxied(&active, "example.com"));
        assert!(!identity_site_is_proxied(&active, "digikala.ir"));

        let mut no_upstream = active.clone();
        no_upstream["proxyUpstream"] = json!("");
        assert!(!identity_site_is_proxied(&no_upstream, "example.com"));

        let mut off = active.clone();
        off["proxyOn"] = json!(false);
        assert!(!identity_site_is_proxied(&off, "example.com"));

        let mut all = active.clone();
        all["idScope"] = json!("all");
        assert!(identity_applies(&all, "digikala.ir"));
        assert!(identity_applies(&all, "example.com"));

        let disabled = json!({
            "proxyOn": true,
            "proxyUpstream": "socks5://127.0.0.1:10800",
            "proxyIran": true,
            "proxyDirect": "",
            "idEnabled": false,
            "idScope": "all",
        });
        assert!(!identity_applies(&disabled, "example.com"));
        assert!(!identity_applies(&disabled, "digikala.ir"));
    }

    #[test]
    fn identity_script_embeds_cfg() {
        let cfg = json!({
            "idEnabled": true,
            "idScope": "proxy",
            "idBrowser": "chrome",
            "idOs": "win11",
            "proxyOn": true,
            "proxyUpstream": "socks5://127.0.0.1:10800",
            "proxyIran": true,
        });
        let js = identity_spoof_js(&cfg);
        assert!(js.starts_with("window.__hlIdentityCfg = "));
        assert!(js.contains(identity_ua("chrome", "win11").as_str()));
        assert!(js.contains(IDENTITY_SPOOF_JS));
    }

    #[test]
    fn identity_parse_ip_cases() {
        assert_eq!(identity_parse_ip(" 20.52.29.153\n"), Some("20.52.29.153".to_string()));
        assert_eq!(identity_parse_ip("37.148.72.91"), Some("37.148.72.91".to_string()));
        assert_eq!(identity_parse_ip("<html>"), None);
        assert_eq!(identity_parse_ip(""), None);
        assert_eq!(identity_parse_ip("1.2.3"), None);
        assert_eq!(identity_parse_ip("300.1.1.1"), None);
        assert_eq!(identity_parse_ip("2001:db8::1"), Some("2001:db8::1".to_string()));
    }

    #[test]
    fn identity_parse_iso6709_cases() {
        let cases = [
            ("+3541+05122", 35.683333, 51.366667),
            ("+353916+1394441", 35.654444, 139.744722),
            ("-3352+15113", -33.866667, 151.216667),
        ];
        for (raw, lat, lon) in cases {
            let (a, b) = parse_iso6709(raw).expect(raw);
            assert!((a - lat).abs() < 1e-4, "{raw}: lat {a} != {lat}");
            assert!((b - lon).abs() < 1e-4, "{raw}: lon {b} != {lon}");
        }
        assert!(parse_iso6709("").is_none());
        assert!(parse_iso6709("garbage").is_none());
        assert!(parse_iso6709("+3541").is_none());
        assert!(parse_iso6709("3541+05122").is_none());
        assert!(parse_iso6709("+3560+05122").is_none());
    }

    #[test]
    fn download_suggested_name_is_safe() {
        assert_eq!(download_suggested_name("dir/report.pdf"), "report.pdf");
        assert_eq!(download_suggested_name(""), "download");
        assert_eq!(download_suggested_name("..hidden"), "hidden");
        assert_eq!(download_suggested_name("a/b/"), "download");
    }

    #[test]
    fn font_catalog_parses_fc_list_and_picks_nearest_weight() {
        let faces = parse_fc_faces(
            "Noto Sans Arabic,Noto Sans Arabic UI|/usr/share/fonts/noto.ttf|Regular|80|0\n\
             Noto Sans Arabic|/usr/share/fonts/noto-bold.ttf|Bold|200|0\n\
             Noto Sans Arabic|/usr/share/fonts/noto-italic.ttf|Italic|80|100\n\
             Bad|not-a-font.txt|x|80|0\n",
        );
        assert_eq!(faces.len(), 3);
        assert_eq!(fc_css_weight(80), 400);
        assert_eq!(fc_css_weight(200), 700);
        assert_eq!(pick_fc_face(&faces, "noto sans arabic", 700, false).unwrap().file, "/usr/share/fonts/noto-bold.ttf");
        assert_eq!(pick_fc_face(&faces, "Noto Sans Arabic UI", 400, false).unwrap().file, "/usr/share/fonts/noto.ttf");
        assert_eq!(pick_fc_face(&faces, "Noto Sans Arabic", 400, true).unwrap().file, "/usr/share/fonts/noto-italic.ttf");
        assert!(pick_fc_face(&faces, "Nope", 400, false).is_none());
        let names = font_family_list(&faces);
        assert_eq!(names, vec!["Noto Sans Arabic".to_string()]);
    }

    #[test]
    fn patch_webkit_arabic_marks_validates_and_fixes_checksum() {
        assert!(patch_webkit_arabic_marks(&[]).is_none());
        assert!(patch_webkit_arabic_marks(b"not a font").is_none());

        let build_minimal_sfnt = |with_mark: bool| -> Vec<u8> {
            let mut head = vec![0u8; 54];
            head[50..52].copy_from_slice(&0i16.to_be_bytes()); // indexToLocFormat = 0

            // Glyph 0: empty, Glyph 1: simple 1-contour 2-point glyph at y=[100..200]
            let mut g1 = Vec::new();
            g1.extend_from_slice(&1i16.to_be_bytes()); // nc
            g1.extend_from_slice(&0i16.to_be_bytes()); // xMin
            g1.extend_from_slice(&100i16.to_be_bytes()); // yMin
            g1.extend_from_slice(&50i16.to_be_bytes()); // xMax
            g1.extend_from_slice(&200i16.to_be_bytes()); // yMax
            g1.extend_from_slice(&1u16.to_be_bytes()); // endPtsOfContours[0] = 1
            g1.extend_from_slice(&0u16.to_be_bytes()); // instLen = 0
            g1.push(0x02 | 0x20 | 0x04 | 0x20); // pt 0: x_short+, y_short+
            g1.push(0x02 | 0x20 | 0x04 | 0x20); // pt 1: x_short+, y_short+
            g1.push(10); // x0
            g1.push(40); // dx1
            g1.push(100); // y0
            g1.push(100); // dy1
            while g1.len() % 4 != 0 {
                g1.push(0);
            }
            let loca: Vec<u8> = [0u16, 0u16, (g1.len() / 2) as u16]
                .iter()
                .flat_map(|v| v.to_be_bytes())
                .collect();

            let mut post = vec![0u8; 32];
            post[0..4].copy_from_slice(&0x0002_0000u32.to_be_bytes());
            post.extend_from_slice(&2u16.to_be_bytes()); // numGlyphs
            post.extend_from_slice(&0u16.to_be_bytes()); // gid 0 -> .notdef
            post.extend_from_slice(&258u16.to_be_bytes()); // gid 1 -> custom name 0
            let name = if with_mark { b"maddaar" } else { b"plainxx" };
            post.push(name.len() as u8);
            post.extend_from_slice(name);

            let mut tbls: std::collections::BTreeMap<[u8; 4], Vec<u8>> =
                std::collections::BTreeMap::new();
            tbls.insert(*b"glyf", g1);
            tbls.insert(*b"head", head);
            tbls.insert(*b"loca", loca);
            tbls.insert(*b"post", post);

            let nt = tbls.len() as u16;
            let mut out = Vec::new();
            out.extend_from_slice(&0x0001_0000u32.to_be_bytes());
            out.extend_from_slice(&nt.to_be_bytes());
            out.extend_from_slice(&64u16.to_be_bytes());
            out.extend_from_slice(&2u16.to_be_bytes());
            out.extend_from_slice(&0u16.to_be_bytes());
            let dir = out.len();
            out.resize(dir + nt as usize * 16, 0);
            for (idx, (tag, data)) in tbls.iter().enumerate() {
                let off = out.len();
                let cs = sfnt_checksum(data);
                out.extend_from_slice(data);
                while out.len() % 4 != 0 {
                    out.push(0);
                }
                let e = dir + idx * 16;
                out[e..e + 4].copy_from_slice(tag);
                out[e + 4..e + 8].copy_from_slice(&cs.to_be_bytes());
                out[e + 8..e + 12].copy_from_slice(&(off as u32).to_be_bytes());
                out[e + 12..e + 16].copy_from_slice(&(data.len() as u32).to_be_bytes());
            }
            out
        };

        assert!(patch_webkit_arabic_marks(&build_minimal_sfnt(false)).is_none());
        let patched = patch_webkit_arabic_marks(&build_minimal_sfnt(true)).unwrap();
        assert_eq!(sfnt_checksum(&patched), 0xB1B0_AFBA);

        // Verify real GoogleSans-18pt-Arabic.ttf if installed on this machine.
        let real = home().join(".local/share/fonts/google-sans/GoogleSans-18pt-Arabic.ttf");
        if let Ok(raw) = std::fs::read(&real) {
            let out = patch_webkit_arabic_marks(&raw).expect("should patch Google Sans 18pt");
            assert_eq!(sfnt_checksum(&out), 0xB1B0_AFBA);
            let nt = u16::from_be_bytes([out[4], out[5]]) as usize;
            let (mut head_off, mut hhea_off, mut os2_off) = (0usize, 0usize, 0usize);
            for i in 0..nt {
                let e = 12 + i * 16;
                let off = u32::from_be_bytes([out[e + 8], out[e + 9], out[e + 10], out[e + 11]]) as usize;
                match &out[e..e + 4] {
                    b"head" => head_off = off,
                    b"hhea" => hhea_off = off,
                    b"OS/2" => os2_off = off,
                    _ => {}
                }
            }
            assert_eq!(i16::from_be_bytes([out[head_off + 50], out[head_off + 51]]), 1);
            assert_eq!(i16::from_be_bytes([out[hhea_off + 6], out[hhea_off + 7]]), -460);
            assert_eq!(i16::from_be_bytes([out[os2_off + 70], out[os2_off + 71]]), -460);
        }
    }

    #[test]
    fn rename_session_sets_user_title_and_frees_a_clash() {
        let mut conn = rusqlite::Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE sessions (id TEXT PRIMARY KEY, title TEXT, title_source TEXT);
             CREATE UNIQUE INDEX idx_sessions_title_unique ON sessions(title) WHERE title IS NOT NULL;
             INSERT INTO sessions VALUES ('a', 'Old', 'llm'), ('b', 'Taken', 'user');",
        )
        .unwrap();
        let get = |c: &rusqlite::Connection, id: &str| -> (String, String) {
            c.query_row(
                "SELECT COALESCE(title,''), COALESCE(title_source,'') FROM sessions WHERE id = ?1",
                [id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap()
        };
        assert!(rename_session_in(&mut conn, "a", "Fresh"));
        assert_eq!(get(&conn, "a"), ("Fresh".into(), "user".into()));
        // taking another row's title frees that row first (unique title index)
        assert!(rename_session_in(&mut conn, "a", "Taken"));
        assert_eq!(get(&conn, "b"), ("".into(), "".into()));
        assert_eq!(get(&conn, "a"), ("Taken".into(), "user".into()));
        assert!(!rename_session_in(&mut conn, "nope", "X"));
        assert_eq!(get(&conn, "a"), ("Taken".into(), "user".into()));
    }

    #[test]
    fn recent_models_in_orders_and_dedups_sessions() {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE sessions (
                id TEXT PRIMARY KEY,
                model TEXT,
                billing_provider TEXT,
                model_config TEXT,
                message_count INTEGER DEFAULT 0,
                hidden INTEGER DEFAULT 0,
                source TEXT DEFAULT 'cli',
                last_activity_at REAL,
                started_at REAL DEFAULT 0
            );
            INSERT INTO sessions VALUES
                ('s1', 'm1', 'bp1', '{\"provider\":\"p1\",\"_context_route\":{\"provider\":\"p2\"},\"gateway_runtime\":{\"provider\":\"p3\"}}', 2, 0, 'cli', 100.0, 10.0),
                ('s2', 'm2', 'bp2', '{\"_context_route\":{\"provider\":\"p2\"},\"gateway_runtime\":{\"provider\":\"p3\"}}', 1, 0, 'cli', 95.0, 10.0),
                ('s3', 'm3', 'bp3', '{\"gateway_runtime\":{\"provider\":\"p3\"}}', 1, 0, 'cli', 90.0, 10.0),
                ('s4', 'm4', 'bp4', '{}', 1, 0, 'cli', NULL, 85.0),
                ('s5', 'm1', 'bp1', '{\"provider\":\"p1\"}', 5, 0, 'cli', 80.0, 10.0),
                ('s6', 'default', '', '', 3, 0, 'cli', 110.0, 10.0),
                ('s7', 'hidden-m', 'p', '', 3, 1, 'cli', 120.0, 10.0),
                ('s8', 'empty-msg', 'p', '', 0, 0, 'cli', 130.0, 10.0),
                ('s9', 'cron-m', 'p', '', 3, 0, 'cron:daily', 140.0, 10.0),
                ('s10', '', 'p', '', 3, 0, 'cli', 150.0, 10.0),
                ('s11', 'oneshot-m', 'p', '', 3, 0, 'oneshot', 160.0, 10.0);",
        )
        .unwrap();
        let got = recent_models_in(&conn);
        assert_eq!(
            got,
            vec![
                json!({ "model": "m1", "provider": "p1" }),
                json!({ "model": "m2", "provider": "p2" }),
                json!({ "model": "m3", "provider": "p3" }),
                json!({ "model": "m4", "provider": "bp4" }),
            ]
        );
    }

    #[test]
    fn viewer_assets_and_file_server_serve_ranges() {
        let map = viewer_assets();
        assert!(map.contains_key("viewer.html"));
        let (off, len) = map.get("viewer.html").unwrap();
        assert!(String::from_utf8_lossy(&VIEWER_TAR[*off..*off + *len]).contains("body.epub #pdf"));
        assert!(map.contains_key("viewer.js"));
        assert!(map.contains_key("office/docx.js"));
        assert!(map.contains_key("office/pptx.css"));
        assert!(map.contains_key("office/xlsx.js"));
        assert!(map.contains_key("office/harfbuzz.wasm"));
        assert!(map.contains_key("office/assets/Carlito-Regular.ttf"));
        assert!(map.contains_key("pdf/embedpdf.js"));
        assert!(map.contains_key("epub/view.js"));
        assert_eq!(pct_decode("a%20b%2Fc"), "a b/c");
        let (port, tok) = file_server();
        let path = std::env::temp_dir().join(format!("hl-viewer-test-{}.txt", std::process::id()));
        std::fs::write(&path, b"0123456789").unwrap();
        let url = file_url_for(&path.to_string_lossy());
        assert!(url.contains(&format!("127.0.0.1:{port}/f?t={tok}&")));
        use std::io::{Read, Write};
        let mut s = std::net::TcpStream::connect(("127.0.0.1", *port)).unwrap();
        let req = format!(
            "GET /f?t={tok}&p={} HTTP/1.1\r\nHost: x\r\nRange: bytes=2-4\r\n\r\n",
            crate::launcher::percent_encode(&path.to_string_lossy())
        );
        s.write_all(req.as_bytes()).unwrap();
        let mut buf = String::new();
        s.read_to_string(&mut buf).unwrap();
        assert!(buf.starts_with("HTTP/1.1 206"), "{buf}");
        assert!(buf.contains("Content-Range: bytes 2-4/10"), "{buf}");
        assert!(buf.ends_with("234"), "{buf}");
        let mut s2 = std::net::TcpStream::connect(("127.0.0.1", *port)).unwrap();
        s2.write_all(b"GET /v/viewer.html HTTP/1.1\r\nHost: x\r\n\r\n").unwrap();
        let mut page = String::new();
        s2.read_to_string(&mut page).unwrap();
        assert!(page.starts_with("HTTP/1.1 200"), "{page}");
        assert!(page.contains("<script type=\"module\""));
        // a wrong token must not open files
        let mut s3 = std::net::TcpStream::connect(("127.0.0.1", *port)).unwrap();
        s3.write_all(format!("GET /f?t=nope&p={} HTTP/1.1\r\nHost: x\r\n\r\n", crate::launcher::percent_encode(&path.to_string_lossy())).as_bytes()).unwrap();
        let mut denied = String::new();
        s3.read_to_string(&mut denied).unwrap();
        assert!(denied.starts_with("HTTP/1.1 404"));
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn local_html_sites_are_served_over_loopback() {
        use std::io::{Read, Write};
        let pid = std::process::id();
        let base = std::env::temp_dir().join(format!("hl-site-test-{pid}"));
        let _ = std::fs::remove_dir_all(&base);
        let site_dir = base.join(format!("site-{pid}"));
        let sub_dir = site_dir.join("sub");
        std::fs::create_dir_all(&sub_dir).unwrap();
        let index_path = site_dir.join("index.html");
        let index_html = "<h1 id=\"x\">سلام</h1>";
        std::fs::write(&index_path, index_html).unwrap();
        std::fs::write(site_dir.join("app.js"), "1;").unwrap();
        std::fs::write(sub_dir.join("page.html"), "<p>sub</p>").unwrap();
        let persian_path = site_dir.join("سلام.html");
        std::fs::write(&persian_path, "<p>سلام</p>").unwrap();
        let secret = base.join(format!("secret-{pid}.txt"));
        std::fs::write(&secret, "TOP SECRET").unwrap();
        // A symlink inside the root that points outside it must never be served.
        let leak = site_dir.join("leak.txt");
        std::os::unix::fs::symlink(&secret, &leak).unwrap();

        let (port, global_tok) = file_server();
        let url = local_site_url(&index_path.to_string_lossy()).expect("absolute html path");
        let prefix = format!("http://127.0.0.1:{port}/site/");
        assert!(url.starts_with(&prefix), "{url}");
        assert!(!url.contains(global_tok), "site URL leaked the global token: {url}");
        let (root_tok, rel) = url.strip_prefix(&prefix).unwrap().split_once('/').unwrap();
        assert_eq!(rel, "index.html", "{url}");
        assert_eq!(root_tok.len(), 16, "{url}");
        assert!(
            root_tok.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f')),
            "{url}"
        );
        let file_url = format!("file://{}", index_path.display());
        assert_eq!(local_site_url(&file_url), Some(url.clone()));
        assert_eq!(local_site_url(&site_dir.to_string_lossy()), None);
        assert_eq!(local_site_url(&secret.to_string_lossy()), None);
        let sub_url = local_site_url(&sub_dir.join("page.html").to_string_lossy()).expect("subpage");
        let (sub_tok, sub_rel) = sub_url.strip_prefix(&prefix).unwrap().split_once('/').unwrap();
        assert_eq!(sub_rel, "page.html", "{sub_url}");
        assert_eq!(sub_tok.len(), 16, "{sub_url}");
        assert_ne!(sub_tok, root_tok, "{sub_url}");
        let persian_url = local_site_url(&persian_path.to_string_lossy()).expect("persian name");
        assert!(persian_url.contains(&site_pct_encode("سلام.html")), "{persian_url}");
        assert!(persian_url.contains("%D8%B3"), "{persian_url}");

        // The per-root token mapping is persisted and points at the absolute root.
        let roots_cfg = home().join(".cache/hermes-lite/site-roots.json");
        let roots: Value = serde_json::from_str(
            &std::fs::read_to_string(&roots_cfg).expect("site-roots.json exists"),
        )
        .expect("site-roots.json parses");
        let abs_site = std::fs::canonicalize(&site_dir).unwrap().to_string_lossy().into_owned();
        assert_eq!(roots.get(root_tok).and_then(|v| v.as_str()), Some(abs_site.as_str()), "{roots}");
        let abs_sub = std::fs::canonicalize(&sub_dir).unwrap().to_string_lossy().into_owned();
        assert_eq!(roots.get(sub_tok).and_then(|v| v.as_str()), Some(abs_sub.as_str()), "{roots}");

        let request = |method: &str, path: &str, extra: &str| -> String {
            let mut s = std::net::TcpStream::connect(("127.0.0.1", *port)).unwrap();
            let req = format!("{method} {path} HTTP/1.1\r\nHost: x\r\n{extra}\r\n");
            s.write_all(req.as_bytes()).unwrap();
            let mut out = String::new();
            s.read_to_string(&mut out).unwrap();
            out
        };
        let get = |path: &str| request("GET", path, "");

        let site_base = format!("/site/{root_tok}");
        let resp = get(&format!("{site_base}/index.html"));
        assert!(resp.starts_with("HTTP/1.1 200"), "{resp}");
        assert!(resp.contains("Content-Type: text/html; charset=utf-8"), "{resp}");
        let body = resp.split_once("\r\n\r\n").map(|(_, b)| b).unwrap_or("");
        assert_eq!(body, index_html, "{resp}");

        let resp = get(&format!("{site_base}/app.js"));
        assert!(resp.starts_with("HTTP/1.1 200"), "{resp}");
        assert!(resp.contains("Content-Type: text/javascript; charset=utf-8"), "{resp}");
        assert!(resp.ends_with("\r\n\r\n1;"), "{resp}");

        let resp = get(&format!("{site_base}/sub/"));
        assert!(resp.starts_with("HTTP/1.1 200"), "{resp}");
        assert!(resp.contains("page.html"), "{resp}");

        let resp = get(&format!("{site_base}/sub"));
        assert!(resp.starts_with("HTTP/1.1 301"), "{resp}");
        assert!(
            resp.lines()
                .any(|l| l.to_ascii_lowercase().starts_with("location:") && l.ends_with("sub/")),
            "{resp}"
        );

        let bad_tok = if root_tok == "0".repeat(16) { "1".repeat(16) } else { "0".repeat(16) };
        let resp = get(&format!("/site/{bad_tok}/index.html"));
        assert!(resp.starts_with("HTTP/1.1 404"), "{resp}");

        let resp = get(&format!("{site_base}/%2e%2e/secret-{pid}.txt"));
        assert!(resp.starts_with("HTTP/1.1 404"), "{resp}");
        assert!(!resp.contains("TOP SECRET"), "{resp}");

        // Encoded slash inside one segment (decodes to `sub/../index.html`) is rejected outright.
        let resp = get(&format!("{site_base}/sub%2F..%2Findex.html"));
        assert!(resp.starts_with("HTTP/1.1 404"), "{resp}");

        // A symlink inside the root pointing outside is refused by the canonical containment check.
        let resp = get(&format!("{site_base}/leak.txt"));
        assert!(resp.starts_with("HTTP/1.1 404"), "{resp}");
        assert!(!resp.contains("TOP SECRET"), "{resp}");

        let resp = request("HEAD", &format!("{site_base}/index.html"), "");
        assert!(resp.starts_with("HTTP/1.1 200"), "{resp}");
        assert!(resp.contains("Content-Type: text/html; charset=utf-8"), "{resp}");
        assert!(resp.contains(&format!("Content-Length: {}", index_html.len())), "{resp}");
        assert_eq!(resp.split_once("\r\n\r\n").map(|(_, b)| b), Some(""), "{resp}");

        let resp = request("GET", &format!("{site_base}/index.html"), "Range: bytes=1-3\r\n");
        assert!(resp.starts_with("HTTP/1.1 206"), "{resp}");
        assert!(resp.contains(&format!("Content-Range: bytes 1-3/{}", index_html.len())), "{resp}");
        assert!(resp.contains("Accept-Ranges: bytes"), "{resp}");
        assert!(resp.ends_with("h1 "), "{resp}");

        let server_cfg = home().join(".cache/hermes-lite/file-server.json");
        let saved_raw = std::fs::read_to_string(&server_cfg).expect("file-server.json exists");
        let saved = parse_file_server_cfg(&saved_raw).expect("file-server.json parses");
        if saved.0 == *port {
            assert_eq!(saved.1, *global_tok, "file-server.json token matches the live server");
        } else {
            // 2-5: a valid config whose port belongs to another process (the running app) must
            // stay untouched; this process falls back to a temporary port and token.
            assert!(
                std::net::TcpListener::bind(("127.0.0.1", saved.0)).is_err(),
                "saved port {} is free, so it should have been reused",
                saved.0
            );
            assert_ne!(saved.1, *global_tok, "temporary token must not overwrite file-server.json");
        }

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn parse_file_server_cfg_accepts_only_valid_config() {
        assert_eq!(
            parse_file_server_cfg(r#"{"port":51234,"token":"abcdef0123456789"}"#),
            Some((51234, "abcdef0123456789".to_string()))
        );
        for bad in [
            "{not json",
            r#"{"port":0,"token":"abc"}"#,
            r#"{"port":65536,"token":"abc"}"#,
            r#"{"port":51234,"token":""}"#,
            r#"{"port":51234,"token":"abc/def"}"#,
            r#"{"port":51234,"token":"abc?def"}"#,
            r#"{"port":51234,"token":"ABC"}"#,
            r#"{"port":51234}"#,
            r#"{"token":"abc"}"#,
        ] {
            assert_eq!(parse_file_server_cfg(bad), None, "{bad}");
        }
    }

    #[test]
    fn local_html_site_server_starts_before_restore_session() {
        // The loopback server must be listening before restore_session() loads saved
        // /site/… tabs, otherwise the very first restored web page can hit connection refused.
        let src = include_str!("main.rs");
        let server = src.find("let _ = file_server();").expect("file_server startup line");
        let restore = src
            .find("let restored_dock = pvctl.restore_session();")
            .expect("restore_session call");
        assert!(
            server < restore,
            "file_server() must start before restore_session()"
        );
    }

    #[test]
    fn video_prepare_makes_a_playable_mp4() {
        if Command::new("ffmpeg").arg("-version").output().map(|o| !o.status.success()).unwrap_or(true) {
            return;
        }
        let dir = std::env::temp_dir().join(format!("hl-video-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let src = dir.join("in.mkv");
        let made = Command::new("ffmpeg")
            .args(["-y", "-v", "error", "-f", "lavfi", "-i", "testsrc=size=160x120:rate=10", "-t", "0.4"])
            .args(["-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p"])
            .arg(&src)
            .status()
            .map(|s| s.success())
            .unwrap_or(false);
        assert!(made, "fixture video");
        let v = video_prepare(&src.to_string_lossy());
        assert_eq!(v["ok"], json!(true), "{v}");
        let url = v["url"].as_str().unwrap();
        let (port, tok) = file_server();
        assert!(url.starts_with(&format!("http://127.0.0.1:{port}/f?t={tok}&")));
        // second call reuses the cache entry
        let again = video_prepare(&src.to_string_lossy());
        assert_eq!(again["url"], v["url"]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn file_server_save_posts_markdown_atomically() {
        use std::io::{Read, Write};
        let (port, tok) = file_server();
        let path = std::env::temp_dir().join(format!("hl-save-test-{}.md", std::process::id()));
        std::fs::write(&path, b"old").unwrap();
        let body = "# سلام\nedited";
        let mut s = std::net::TcpStream::connect(("127.0.0.1", *port)).unwrap();
        let req = format!(
            "POST /s?t={tok}&p={} HTTP/1.1\r\nHost: x\r\nContent-Length: {}\r\n\r\n{}",
            crate::launcher::percent_encode(&path.to_string_lossy()),
            body.len(),
            body
        );
        s.write_all(req.as_bytes()).unwrap();
        let mut reply = String::new();
        s.read_to_string(&mut reply).unwrap();
        assert!(reply.starts_with("HTTP/1.1 200"), "{reply}");
        assert!(reply.contains("\"ok\":true"), "{reply}");
        assert_eq!(std::fs::read_to_string(&path).unwrap(), body);
        // wrong token cannot overwrite
        let mut s2 = std::net::TcpStream::connect(("127.0.0.1", *port)).unwrap();
        let req2 = format!(
            "POST /s?t=bad&p={} HTTP/1.1\r\nHost: x\r\nContent-Length: 3\r\n\r\nxxx",
            crate::launcher::percent_encode(&path.to_string_lossy())
        );
        s2.write_all(req2.as_bytes()).unwrap();
        let mut denied = String::new();
        s2.read_to_string(&mut denied).unwrap();
        assert!(denied.starts_with("HTTP/1.1 404"));
        assert_eq!(std::fs::read_to_string(&path).unwrap(), body);
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn archive_listing_reads_zip_members() {
        if Command::new("zip").arg("-v").output().map(|o| !o.status.success()).unwrap_or(true) {
            return;
        }
        let dir = std::env::temp_dir().join(format!("hl-arch-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("sub")).unwrap();
        std::fs::write(dir.join("a.txt"), b"hello").unwrap();
        std::fs::write(dir.join("sub/b.txt"), b"world!!").unwrap();
        let zip = dir.join("box.zip");
        let st = Command::new("zip").args(["-q", "-r"]).arg(&zip).arg("a.txt").arg("sub").current_dir(&dir).status().unwrap();
        assert!(st.success());
        let v = list_archive(&zip.to_string_lossy());
        assert_eq!(v["ok"], json!(true), "{v}");
        let names: Vec<&str> = v["entries"].as_array().unwrap().iter()
            .map(|e| e["name"].as_str().unwrap()).collect();
        assert!(names.contains(&"a.txt"), "{names:?}");
        assert!(names.contains(&"sub/b.txt"), "{names:?}");
        let entry = v["entries"].as_array().unwrap().iter().find(|e| e["name"] == "a.txt").unwrap();
        assert_eq!(entry["size"], json!(5));
        let _ = std::fs::remove_dir_all(&dir);
    }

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
        assert!(by("b.txt")["mtime"].as_u64().unwrap() > 0);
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
        for t in [
            "solarized-dark",
            "gruvbox-dark",
            "catppuccin-mocha",
            "dracula",
            "tokyo-night",
            "one-dark",
            "everforest",
        ] {
            assert_eq!(resolved_theme(&json!({ "theme": t })), "dark", "{t}");
        }
        for t in ["solarized-light", "gruvbox-light", "catppuccin-latte"] {
            assert_eq!(resolved_theme(&json!({ "theme": t })), "light", "{t}");
        }
        assert_eq!(
            resolved_browser_theme(&json!({ "theme": "light", "pvTheme": "solarized-dark" })),
            "dark"
        );
        assert_eq!(
            resolved_browser_theme(&json!({ "theme": "dark", "pvTheme": "solarized-light" })),
            "light"
        );
        assert_eq!(
            resolved_browser_theme(&json!({ "theme": "dracula", "pvTheme": "auto" })),
            "dark"
        );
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
    fn history_page_slices_and_counts_total() {
        let v: Vec<Value> = (0..55)
            .map(|i| json!({ "url": format!("https://p{i}.example/"), "title": "T", "ts": i }))
            .collect();
        let p0 = history_page(&v, "", 0, 25);
        assert_eq!(p0["total"], 55);
        assert_eq!(p0["items"].as_array().unwrap().len(), 25);
        assert_eq!(p0["items"][0]["url"], "https://p0.example/");
        let p2 = history_page(&v, "", 2, 25);
        assert_eq!(p2["items"].as_array().unwrap().len(), 5);
        assert_eq!(p2["items"][0]["url"], "https://p50.example/");
        assert_eq!(history_page(&v, "", 9, 25)["items"].as_array().unwrap().len(), 0);
        let hits = history_page(&v, "P1 EXAMPLE", 0, 25);
        assert_eq!(hits["total"], 11); // p1, p10..p19
        assert_eq!(hits["items"][0]["url"], "https://p1.example/");
    }

    #[test]
    fn history_remove_drops_only_given_urls() {
        let mut v: Vec<Value> = vec![
            json!({ "url": "https://a.example/", "title": "A", "ts": 1 }),
            json!({ "url": "https://b.example/", "title": "B", "ts": 2 }),
        ];
        let n = history_remove(&mut v, &["https://a.example/".to_string()]);
        assert_eq!(n, 1);
        assert_eq!(v.len(), 1);
        assert_eq!(v[0]["url"], "https://b.example/");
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

    #[test]
    fn url_host_normalises_www_case_port_and_userinfo() {
        assert_eq!(url_host("https://www.Example.com:8443/a/b"), "example.com");
        assert_eq!(url_host("http://user:pw@sub.example.com/x"), "sub.example.com");
        assert_eq!(url_host("https://example.com"), "example.com");
        assert_eq!(url_host(""), "");
        assert_eq!(url_host("https://"), "");
    }

    #[test]
    fn page_zoom_levels_and_per_host_lookup() {
        assert_eq!(zoom_step(1.0, 1), 1.1);
        assert_eq!(zoom_step(1.0, -1), 0.9);
        assert_eq!(zoom_step(1.1, 1), 1.25);
        assert_eq!(zoom_step(0.25, -1), 0.25);
        assert_eq!(zoom_step(5.0, 1), 5.0);
        assert_eq!(zoom_step(1.25, 0), 1.0);
        let mut m = HashMap::new();
        m.insert("example.com".to_string(), 1.25);
        assert_eq!(pagezoom_for(&m, "https://www.Example.com:8443/x"), 1.25);
        assert_eq!(pagezoom_for(&m, "https://other.com/"), 1.0);
        assert_eq!(pagezoom_for(&m, ""), 1.0);
    }

    #[test]
    fn favicon_cache_lookup_normalises_host() {
        let mut m = HashMap::new();
        m.insert("example.com".to_string(), "data:image/png;base64,AAA".to_string());
        assert_eq!(favicon_for(&m, "https://www.Example.com:8443/path"), "data:image/png;base64,AAA");
        assert_eq!(favicon_for(&m, "http://example.com/"), "data:image/png;base64,AAA");
        assert_eq!(favicon_for(&m, "https://other.com"), "");
        assert_eq!(favicon_for(&m, ""), "");
        let reg = round_window_region(100, 80, 12);
        assert!(reg.contains_point(50, 40));
        assert!(!reg.contains_point(0, 0));
        assert!(!reg.contains_point(99, 79));
    }

    #[test]
    fn ipc_host_must_match_the_tab_and_icon_must_be_an_image_url() {
        assert!(ipc_host_trusted("example.com", "example.com"));
        assert!(ipc_host_trusted("example.com", "www.Example.com"));
        assert!(!ipc_host_trusted("bale.ai", "google.com"));
        assert!(!ipc_host_trusted("bale.ai", "bale.ai.google.com"));
        assert!(!ipc_host_trusted("", "example.com"));
        assert!(!ipc_host_trusted("example.com", ""));
        assert!(ipc_icon_ok("https://example.com/favicon.svg"));
        assert!(ipc_icon_ok("data:image/svg+xml;base64,AAAA"));
        assert!(!ipc_icon_ok("javascript:alert(1)"));
        assert!(!ipc_icon_ok("file:///etc/passwd"));
        assert!(!ipc_icon_ok(""));
    }

    #[test]
    fn saved_passwords_upsert_match_remove_and_hide_secrets() {
        let mut v: Vec<Value> = Vec::new();
        passwords_upsert(&mut v, "example.com", "alice", "pw1");
        passwords_upsert(&mut v, "example.com", "bob", "pw2");
        assert_eq!(v.len(), 2);
        assert_eq!(passwords_match_all(&v, "example.com").len(), 2);
        assert!(passwords_match_all(&v, "other.com").is_empty());
        // Same host+username replaces, other usernames stay.
        passwords_upsert(&mut v, "example.com", "alice", "new");
        assert_eq!(v.len(), 2);
        assert!(v.iter().any(|e| e["username"] == "alice" && e["password"] == "new"));
        // The UI-facing list never carries the password field.
        let pubv = passwords_public(&v);
        assert_eq!(pubv.len(), 2);
        assert!(pubv.iter().all(|e| e.get("password").is_none()));
        assert!(passwords_remove(&mut v, "example.com", "alice"));
        assert!(!passwords_remove(&mut v, "example.com", "alice"));
        assert_eq!(v.len(), 1);
    }

    #[test]
    fn cred_script_supports_single_and_multi_account() {
        let single = cred_script(&[json!({ "username": "a\"b", "password": "p\\w" })]);
        assert!(single.contains("window.__hlCredInit"));
        assert!(single.contains(r#""u":"a\"b""#));
        assert!(single.contains(r#""p":"p\\w""#));
        assert!(cred_script(&[]).contains("const list = [];"));
        let multi = cred_script(&[
            json!({ "username": "alice", "password": "p1" }),
            json!({ "username": "bob", "password": "p2" }),
        ]);
        assert!(multi.contains("__hl_acct_picker"));
    }

    #[test]
    fn proxy_config_routes_direct_rules_before_the_upstream() {
        let cfg = json!({
            "proxyUpstream": "socks5://127.0.0.1:10808",
            "proxyIran": true,
            "proxyDirect": "example.com\n# comment\n10.0.0.0/8\nfull:only.test\ngeoip:cn"
        });
        let out = build_proxy_config(&cfg);
        assert_eq!(out["inbounds"][0]["port"], json!(PROXY_PORT));
        assert_eq!(out["outbounds"][0]["protocol"], json!("socks"));
        assert_eq!(out["outbounds"][0]["settings"]["servers"][0]["port"], json!(10808));
        let rules = out["routing"]["rules"].as_array().unwrap();
        assert_eq!(rules[0]["domain"], json!(["domain:example.com", "full:only.test"]));
        assert_eq!(rules[0]["outboundTag"], json!("direct"));
        assert_eq!(rules[1]["ip"], json!(["10.0.0.0/8", "geoip:cn"]));
        assert_eq!(rules[2]["ip"], json!(["10.10.34.0/24"]));
        assert_eq!(rules[2]["outboundTag"], json!("vpn"));
        assert_eq!(out["routing"]["domainStrategy"], json!("AsIs"));
        assert!(rules[3]["domain"].as_array().unwrap().contains(&json!("geosite:category-ir")));
        assert!(rules[3]["domain"].as_array().unwrap().contains(&json!("regexp:\\.ir$")));
        assert!(rules[4]["ip"].as_array().unwrap().contains(&json!("geoip:ir")));
        assert_eq!(rules.last().unwrap()["ip"], json!(["geoip:private"]));
        // No upstream -> only the direct outbound (everything direct).
        let off = build_proxy_config(&json!({ "proxyUpstream": "" }));
        assert_eq!(off["outbounds"].as_array().unwrap().len(), 1);
        assert_eq!(off["outbounds"][0]["tag"], json!("direct"));
        assert!(!off["routing"]["rules"].to_string().contains("10.10.34.0"));
        // Iran toggle off drops both geo rules; an http upstream becomes an http outbound.
        let alt = build_proxy_config(&json!({ "proxyUpstream": "http://127.0.0.1:8080", "proxyIran": false }));
        assert_eq!(alt["outbounds"][0]["protocol"], json!("http"));
        assert!(!alt["routing"]["rules"].to_string().contains("geoip:ir"));
        assert!(upstream_outbound("garbage").is_none());
    }

    #[test]
    fn proxy_switch_disables_upstream() {
        let on = build_proxy_config(&json!({
            "proxyUpstream": "socks5://127.0.0.1:10808", "proxyOn": true
        }));
        let obs = on["outbounds"].as_array().unwrap();
        assert_eq!(obs.len(), 2);
        assert_eq!(obs[0]["tag"], json!("vpn"));

        // کلید غایب = روشن
        let absent = build_proxy_config(&json!({ "proxyUpstream": "socks5://127.0.0.1:10808" }));
        assert_eq!(absent["outbounds"].as_array().unwrap().len(), 2);

        // خاموش = فقط direct، بدون آپ‌استریم
        let off = build_proxy_config(&json!({
            "proxyUpstream": "socks5://127.0.0.1:10808", "proxyOn": false
        }));
        let obs = off["outbounds"].as_array().unwrap();
        assert_eq!(obs.len(), 1);
        assert_eq!(obs[0]["tag"], json!("direct"));
        assert!(off["routing"]["rules"].as_array().unwrap().iter()
            .all(|r| r["outboundTag"] != json!("vpn")));
    }

    #[test]
    fn ssh_hosts_parses_config() {
        let config = r#"
# comment
Host alpha beta
  HostName 10.0.0.5
  User root
  Port 2222

Host gitlab-ssh
  HostName git.example.com
  ProxyCommand ssh -W %h:%p jump

Host nohost
  User ubuntu

Host wild*
  HostName 1.2.3.4

Host services
  HostName 37.32.24.206
  User ubuntu
  IdentityFile ~/.ssh/laptop

Host dup
  HostName 37.32.24.206
  User ubuntu

Match host foo
  HostName 9.9.9.9
"#;
        let hosts = ssh_hosts_from(config);
        assert_eq!(hosts.len(), 2, "{hosts:?}");
        assert_eq!(hosts[0]["name"], json!("alpha"));
        assert_eq!(hosts[0]["host"], json!("10.0.0.5"));
        assert_eq!(hosts[0]["user"], json!("root"));
        assert_eq!(hosts[0]["port"], json!(2222));
        assert_eq!(hosts[1]["name"], json!("services"));
        assert_eq!(hosts[1]["host"], json!("37.32.24.206"));
        assert_eq!(hosts[1]["user"], json!("ubuntu"));
        assert_eq!(hosts[1]["port"], json!(22));
    }

    #[test]
    fn ssh_unit_names_the_alias() {
        let text = ssh_unit_text("h100");
        assert!(text.contains("ExecStart=/usr/bin/ssh -N -D 127.0.0.1:10800"));
        assert!(text.contains("BatchMode=yes"));
        assert!(text.contains("ExitOnForwardFailure=yes"));
        assert!(text.contains("Restart=always"));
        assert!(text.lines().any(|l| l.ends_with(" h100")), "{text}");
    }

    #[test]
    fn cli_url_accepts_only_urls_and_paths() {
        let a = |s: &str| vec![s.to_string()];
        assert_eq!(cli_url(&["--foo".into(), "https://example.com/x".into()]).as_deref(), Some("https://example.com/x"));
        assert_eq!(cli_url(&a("file:///tmp/a.html")).as_deref(), Some("file:///tmp/a.html"));
        assert_eq!(cli_url(&a("/etc/hosts")).as_deref(), Some("file:///etc/hosts"));
        assert_eq!(cli_url(&a("hello")), None);
        assert_eq!(cli_url(&[]), None);
    }

    #[test]
    fn search_url_picks_engine_and_encodes() {
        assert_eq!(search_url("hello world", "google"), "https://www.google.com/search?q=hello+world");
        assert_eq!(search_url("سلام", "duckduckgo"), "https://duckduckgo.com/?q=%D8%B3%D9%84%D8%A7%D9%85");
        assert_eq!(search_url("a&b", "bing"), "https://www.bing.com/search?q=a%26b");
        assert_eq!(search_url("x", "no-such-engine"), "https://www.google.com/search?q=x");
        assert_eq!(normalize_url("   "), "");
        assert_eq!(normalize_url("git.najm.ac"), "https://git.najm.ac");
        assert_eq!(normalize_url("git.najm.ac/maxv/repo"), "https://git.najm.ac/maxv/repo");
        assert_eq!(normalize_url("http://git.najm.ac"), "http://git.najm.ac");
        assert_eq!(normalize_url("localhost:3000"), "http://localhost:3000");
        assert_eq!(normalize_url("192.168.1.1:8080"), "http://192.168.1.1:8080");
        assert_eq!(normalize_url("[::1]:8080"), "http://[::1]:8080");
    }

    #[test]
    fn adblock_rules_json_is_valid_webkit_content_blocker() {
        let rules: Vec<Value> = serde_json::from_str(ADBLOCK_RULES_JSON).expect("valid JSON array");
        assert!(!rules.is_empty());
        for (i, r) in rules.iter().enumerate() {
            let uf = r["trigger"]["url-filter"].as_str().unwrap_or("");
            assert!(!uf.is_empty() && uf.is_ascii(), "rule {i} url-filter invalid: {uf}");
            match r["action"]["type"].as_str() {
                Some("block") => {}
                Some("css-display-none") => {
                    let sel = r["action"]["selector"].as_str().unwrap_or("");
                    assert!(!sel.is_empty(), "rule {i} missing selector");
                }
                other => panic!("rule {i} invalid action type: {other:?}"),
            }
        }
    }

    #[test]
    fn downloads_entry_state_and_cap() {
        let mut entries = vec![
            json!({ "id": 1, "state": "active", "error": "" }),
            json!({ "id": 2, "state": "done", "error": "" }),
        ];
        entries = downloads_normalize_loaded(entries);
        assert_eq!(entries[0]["state"], json!("failed"));
        assert_eq!(entries[0]["error"], json!("interrupted"));
        assert_eq!(entries[1]["state"], json!("done"));

        for i in 3..(DOWNLOADS_MAX + 15) {
            downloads_insert(&mut entries, json!({ "id": i, "state": "done" }));
        }
        assert_eq!(entries.len(), DOWNLOADS_MAX);
        downloads_insert(&mut entries, json!({ "id": 999, "state": "active" }));
        downloads_clear_finished(&mut entries);
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0]["id"], json!(999));
    }

    #[test]
    fn closed_tabs_stack_pushes_caps_and_pops_lifo() {
        let mut stack = Vec::new();
        for i in 0..(CLOSED_TABS_MAX + 5) {
            closed_tabs_push(&mut stack, "web", &format!("https://example.com/{i}"), 0);
        }
        assert_eq!(stack.len(), CLOSED_TABS_MAX);
        assert_eq!(stack.pop().unwrap().1, format!("https://example.com/{}", CLOSED_TABS_MAX + 4));
        assert_eq!(stack.first().unwrap().1, "https://example.com/5");
    }

    #[test]
    fn containers_upsert_validates_names_and_colors() {
        let mut next = 1u64;
        let mut list: Vec<PvContainer> = Vec::new();
        let id = container_upsert(&mut next, &mut list, 0, "  کار  ", "blue").unwrap();
        assert_eq!(id, 1);
        assert_eq!(list[0].name, "کار");
        assert_eq!(container_upsert(&mut next, &mut list, 0, "کار", "red"), Err("duplicate"));
        // Case-insensitive duplicate names.
        assert_eq!(container_upsert(&mut next, &mut list, 0, "  کار ", "red"), Err("duplicate"));
        assert_eq!(container_upsert(&mut next, &mut list, 0, "  ", "blue"), Err("empty"));
        let long = "x".repeat(CONTAINER_NAME_MAX + 1);
        assert_eq!(container_upsert(&mut next, &mut list, 0, &long, "blue"), Err("too_long"));
        let id2 = container_upsert(&mut next, &mut list, 0, "Shop", "not-a-color").unwrap();
        assert_eq!(id2, 2);
        assert_eq!(list[1].color, "blue");
        // Editing keeps the same id and can reuse its own name.
        let id3 = container_upsert(&mut next, &mut list, id2, "shop", "teal").unwrap();
        assert_eq!(id3, 2);
        assert_eq!(list[1].name, "shop");
        assert_eq!(list[1].color, "teal");
        assert_eq!(container_upsert(&mut next, &mut list, 999, "x", "blue"), Err("missing"));
        // Cap at CONTAINER_MAX.
        while list.len() < CONTAINER_MAX {
            let name = format!("c{}", list.len());
            container_upsert(&mut next, &mut list, 0, &name, "green").unwrap();
        }
        assert_eq!(list.len(), CONTAINER_MAX);
        assert_eq!(container_upsert(&mut next, &mut list, 0, "overflow", "green"), Err("too_many"));
    }

    #[test]
    fn container_ref_resolves_name_id_and_default() {
        let list = vec![
            PvContainer { id: 1, name: "کار".into(), color: "blue".into() },
            PvContainer { id: 4, name: "Shop".into(), color: "green".into() },
        ];
        assert_eq!(resolve_container_ref("کار", &list), Some(1));
        assert_eq!(resolve_container_ref("  کار ", &list), Some(1));
        assert_eq!(resolve_container_ref("shop", &list), Some(4));
        assert_eq!(resolve_container_ref("1", &list), Some(1));
        assert_eq!(resolve_container_ref("4", &list), Some(4));
        assert_eq!(resolve_container_ref("default", &list), Some(0));
        assert_eq!(resolve_container_ref("DEFAULT", &list), Some(0));
        assert_eq!(resolve_container_ref("0", &list), Some(0));
        assert_eq!(resolve_container_ref("", &list), Some(0));
        assert_eq!(resolve_container_ref("none", &list), Some(0));
        assert_eq!(resolve_container_ref("ناشناس", &list), None);
        assert_eq!(resolve_container_ref("9", &list), None);
    }

    #[test]
    fn container_cookie_paths_are_per_container() {
        assert_ne!(cookie_jar_file_for(1), cookie_jar_file_for(0));
        assert_ne!(cookie_jar_file_for(1), cookie_jar_file_for(2));
        assert_ne!(cookie_enc_file_for(1), cookie_enc_file_for(0));
        assert!(cookie_enc_file_for(1).starts_with(container_data_dir(1)));
        assert!(container_data_dir(1).ends_with("webdata-c/1"));
        assert_ne!(container_data_dir(2), container_data_dir(1));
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
    fn tab_display_order_puts_pinned_first() {
        let ids_pinned: Vec<(u64, bool)> = vec![(1, false), (2, true), (3, false), (4, true)];
        let mut order = Vec::new();
        for &(id, p) in &ids_pinned { if p { order.push(id); } }
        for &(id, p) in &ids_pinned { if !p { order.push(id); } }
        assert_eq!(order, vec![2, 4, 1, 3]);
    }

    #[test]
    fn docked_host_rect_clamps_width_in_ltr_and_rtl() {
        // LTR docked: width = (500 - 14) + 10 = 496, placed at right edge (1200 - 496 = 704).
        let r_ltr = docked_host_rect(1200, 800, 500, false, 0, false, false);
        assert_eq!((r_ltr.x(), r_ltr.y(), r_ltr.width(), r_ltr.height()), (704, 0, 496, 800));
        // RTL docked: placed at left edge (x = 0).
        let r_rtl = docked_host_rect(1200, 800, 500, true, 0, false, false);
        assert_eq!((r_rtl.x(), r_rtl.y(), r_rtl.width(), r_rtl.height()), (0, 0, 496, 800));
        // Fill mode and HTML fullscreen span the whole overlay.
        let r_fill = docked_host_rect(1200, 800, 500, false, 240, true, false);
        assert_eq!((r_fill.x(), r_fill.y(), r_fill.width(), r_fill.height()), (0, 0, 1200, 800));
        let r_fs = docked_host_rect(1200, 800, 500, true, 240, false, true);
        assert_eq!((r_fs.x(), r_fs.y(), r_fs.width(), r_fs.height()), (0, 0, 1200, 800));
        // Vertical tabs sit on the physical left of the pane in both LTR and RTL.
        let r_vert_ltr = docked_host_rect(1200, 800, 500, false, 200, false, false);
        assert_eq!((r_vert_ltr.x(), r_vert_ltr.width()), (904, 296));
        let r_vert_rtl = docked_host_rect(1200, 800, 500, true, 200, false, false);
        assert_eq!((r_vert_rtl.x(), r_vert_rtl.width()), (0, 496));
        // Narrow window clamps cleanly to overlay width.
        let r_narrow = docked_host_rect(350, 600, 700, false, 0, false, false);
        assert_eq!((r_narrow.x(), r_narrow.width()), (0, 350));
    }

    #[test]
    fn vtab_strip_width_handles_modes_and_clamping() {
        assert_eq!(vtab_strip_width(false, false, false, 240, 1200), 0);
        assert_eq!(vtab_strip_width(true, false, false, 240, 1200), 240);
        assert_eq!(vtab_strip_width(true, false, false, 100, 1200), PV_VTAB_MIN);
        assert_eq!(vtab_strip_width(true, false, false, 500, 1200), PV_VTAB_MAX);
        assert_eq!(vtab_strip_width(true, true, false, 240, 1200), PV_VTAB_COLLAPSED);
        assert_eq!(vtab_strip_width(true, true, true, 240, 1200), 240);
        // Narrow pane reserves at least 180px for content.
        assert_eq!(vtab_strip_width(true, false, false, 300, 400), 220);
        assert_eq!(vtab_strip_width(true, false, false, 300, 200), PV_VTAB_COLLAPSED);
    }

    #[test]
    fn detached_chrome_rects_builds_l_shape_for_vertical_tabs() {
        let full = detached_chrome_rects(1200, 800, 26, true, true, 240);
        assert_eq!(full.len(), 1);
        assert_eq!((full[0].x(), full[0].y(), full[0].width(), full[0].height()), (0, 0, 1200, 800));
        let horiz = detached_chrome_rects(1200, 800, 26, false, false, 240);
        assert_eq!(horiz.len(), 1);
        assert_eq!((horiz[0].x(), horiz[0].y(), horiz[0].width(), horiz[0].height()), (0, 0, 1200, PV_WIDE_TOP + 26));
        let vert = detached_chrome_rects(1200, 800, 26, false, true, 240);
        assert_eq!(vert.len(), 2);
        let top_h = PV_VERT_WIDE_TOP + 26;
        assert_eq!((vert[0].x(), vert[0].y(), vert[0].width(), vert[0].height()), (0, 0, 1200, top_h));
        assert_eq!((vert[1].x(), vert[1].y(), vert[1].width(), vert[1].height()), (0, top_h, 244, 800 - top_h));
    }

    #[test]
    fn detached_chrome_rect_toggles_full_and_bar_height() {
        let bar = detached_chrome_rect(1200, 800, 26, false);
        assert_eq!((bar.x(), bar.y(), bar.width(), bar.height()), (0, 0, 1200, PV_WIDE_TOP + 26));
        let full = detached_chrome_rect(1200, 800, 26, true);
        assert_eq!((full.x(), full.y(), full.width(), full.height()), (0, 0, 1200, 800));
        let tiny = detached_chrome_rect(800, 50, 26, false);
        assert_eq!(tiny.height(), 50);
    }

    #[test]
    fn detached_chrome_bounds_always_fill_the_window() {
        let r = detached_chrome_bounds(1920, 1154);
        assert_eq!((r.x(), r.y(), r.width(), r.height()), (0, 0, 1920, 1154));
        let tiny = detached_chrome_bounds(0, 0);
        assert_eq!((tiny.width(), tiny.height()), (1, 1));
    }

    #[test]
    fn statusbar_height_respects_toggle_and_fullscreen() {
        assert_eq!(pv_statusbar_height(true, false), PV_STATUSBAR_H);
        assert_eq!(pv_statusbar_height(false, false), 0);
        assert_eq!(pv_statusbar_height(true, true), 0);
        assert_eq!(pv_statusbar_height(false, true), 0);
    }

    #[test]
    fn split_pane_rects_side_by_side_keeps_gap_and_sum() {
        let area = HqRect::new(10, 20, 1000, 500);
        let (left, right) = split_pane_rects(area, false, 0.5);
        assert_eq!((left.x(), left.y(), left.width(), left.height()), (10, 20, 497, 500));
        assert_eq!((right.x(), right.y(), right.width(), right.height()), (513, 20, 497, 500));
        assert_eq!(left.width() + SPLIT_GAP + right.width(), area.width());
        assert_eq!(left.height(), area.height());
        assert_eq!(right.height(), area.height());
        assert!(left.x() + left.width() < right.x());
        // A clamped edge ratio still leaves both panes usable.
        let (l2, r2) = split_pane_rects(area, false, 0.01);
        assert!(l2.width() >= 1 && r2.width() >= 1);
        assert_eq!(l2.width() + SPLIT_GAP + r2.width(), area.width());
    }

    #[test]
    fn split_pane_rects_stacked_keeps_gap_and_sum() {
        let area = HqRect::new(30, 40, 800, 600);
        let (top, bottom) = split_pane_rects(area, true, 0.5);
        assert_eq!((top.x(), top.y(), top.width(), top.height()), (30, 40, 800, 297));
        assert_eq!((bottom.x(), bottom.y(), bottom.width(), bottom.height()), (30, 343, 800, 297));
        assert_eq!(top.height() + SPLIT_GAP + bottom.height(), area.height());
        assert_eq!(top.width(), area.width());
        assert_eq!(bottom.width(), area.width());
        assert!(top.y() + top.height() < bottom.y());
    }

    #[test]
    fn split_ratio_clamp_limits_and_defaults() {
        assert_eq!(split_ratio_clamp(0.1), SPLIT_MIN_RATIO);
        assert_eq!(split_ratio_clamp(0.9), SPLIT_MAX_RATIO);
        assert_eq!(split_ratio_clamp(0.5), 0.5);
        assert_eq!(split_ratio_clamp(f64::NAN), 0.5);
        assert_eq!(split_ratio_clamp(f64::INFINITY), 0.5);
        assert_eq!(split_ratio_clamp(f64::NEG_INFINITY), 0.5);
        assert_eq!(split_ratio_clamp(-4.0), SPLIT_MIN_RATIO);
        assert_eq!(split_ratio_clamp(4.0), SPLIT_MAX_RATIO);
    }

    #[test]
    fn split_eligible_rules() {
        assert!(split_eligible("web", false, false, "https://example.com/"));
        assert!(split_eligible("web", false, false, "http://localhost:8080/"));
        assert!(!split_eligible("web", true, false, "https://example.com/"));
        assert!(!split_eligible("web", false, true, "https://example.com/"));
        assert!(!split_eligible("web", false, false, ""));
        assert!(!split_eligible("web", false, false, "about:blank"));
        assert!(!split_eligible("web", false, false, "ftp://example.com/"));
        assert!(!split_eligible("web", false, false, "javascript:alert(1)"));
        assert!(!split_eligible("files", false, false, "https://example.com/"));
        assert!(!split_eligible("git", false, false, "https://example.com/"));
        assert!(!split_eligible("settings", false, false, "hermes://settings"));
    }

    #[test]
    fn split_shortcut_uses_shift_alt_n() {
        assert_eq!(pv_key_shortcut(0x4e, 57, HQ_MOD_SHIFT | HQ_MOD_ALT), Some(PvShortcut::SplitView));
        assert_eq!(pv_key_shortcut(0x6e, 0, HQ_MOD_SHIFT | HQ_MOD_ALT), Some(PvShortcut::SplitView));
        assert_eq!(pv_key_shortcut(0x01000012, 113, HQ_MOD_ALT), Some(PvShortcut::Back));
    }

    #[test]
    fn statusbar_shortcut_matches_ctrl_shift_s() {
        assert_eq!(pv_key_shortcut(0x53, 39, HQ_MOD_CTRL | HQ_MOD_SHIFT), Some(PvShortcut::StatusBar));
        assert_eq!(pv_key_shortcut(0x0633, 39, HQ_MOD_CTRL | HQ_MOD_SHIFT), Some(PvShortcut::StatusBar));
        assert_eq!(pv_key_shortcut(0x53, 0, HQ_MOD_CTRL | HQ_MOD_SHIFT), Some(PvShortcut::StatusBar));
    }

    #[test]
    fn preview_no_accel_defaults_to_accelerated() {
        assert!(!preview_no_accel(&json!({}), false));
        assert!(!preview_no_accel(&json!({"pvAccel": true}), false));
        assert!(preview_no_accel(&json!({"pvAccel": false}), false));
        assert!(preview_no_accel(&json!({"pvAccel": true}), true));
        assert!(preview_no_accel(&json!({}), true));
    }

    #[test]
    fn should_force_dmabuf_shm_only_on_nvidia_or_opt_in() {
        assert!(!should_force_dmabuf_shm(&json!({}), false, false, false));
        assert!(should_force_dmabuf_shm(&json!({}), true, false, false));
        assert!(should_force_dmabuf_shm(&json!({"pvForceShm": true}), false, false, false));
        assert!(!should_force_dmabuf_shm(&json!({"pvForceShm": false}), true, false, false));
        assert!(!should_force_dmabuf_shm(&json!({"pvForceShm": true}), true, true, false));
        assert!(!should_force_dmabuf_shm(&json!({"pvForceShm": true}), true, false, true));
    }

    #[test]
    fn surface_png_data_url_downscales_large_favicons() {
        let src = cairo::ImageSurface::create(cairo::Format::ARgb32, 256, 128).unwrap();
        let ctx = cairo::Context::new(&src).unwrap();
        ctx.set_source_rgb(0.2, 0.5, 0.9);
        ctx.paint().unwrap();
        let url = surface_png_data_url(src.as_ref());
        assert!(url.starts_with("data:image/png;base64,"));
        let raw = base64::engine::general_purpose::STANDARD
            .decode(&url["data:image/png;base64,".len()..])
            .unwrap();
        let (w, h) = png_size(&raw);
        assert!(w <= 32 && h <= 32, "expected <= 32x32, got {w}x{h}");
        assert_eq!((w, h), (32, 16));
        assert!(url.len() < 4096, "expected compact data URL, got {} bytes", url.len());
    }

    #[test]
    fn compact_oversized_favicon_shrinks_large_png() {
        let src = cairo::ImageSurface::create(cairo::Format::ARgb32, 256, 256).unwrap();
        let ctx = cairo::Context::new(&src).unwrap();
        for y in (0..256).step_by(8) {
            for x in (0..256).step_by(8) {
                ctx.set_source_rgb(((x * 7) % 255) as f64 / 255.0, ((y * 13) % 255) as f64 / 255.0, 0.5);
                ctx.rectangle(x as f64, y as f64, 8.0, 8.0);
                let _ = ctx.fill();
            }
        }
        let mut png = Vec::new();
        src.write_to_png(&mut png).unwrap();
        let big = format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(&png));
        // If cairo compresses simple squares under 8 KB, skip assertion; otherwise verify shrink.
        if big.len() > 8192 {
            let small = compact_oversized_favicon_data_url(&big).expect("should compact");
            assert!(small.len() < big.len());
            let raw = base64::engine::general_purpose::STANDARD
                .decode(&small["data:image/png;base64,".len()..])
                .unwrap();
            let (w, h) = png_size(&raw);
            assert!(w <= 32 && h <= 32);
        }
        assert!(compact_oversized_favicon_data_url("data:image/png;base64,AAA").is_none());
    }

    #[test]
    fn browser_backdrop_matches_light_and_dark_cards() {
        let light = browser_backdrop_rgb(false);
        assert_eq!(light, (245.0 / 255.0, 245.0 / 255.0, 245.0 / 255.0));
        let dark = browser_backdrop_rgb(true);
        assert_eq!(dark, (30.0 / 255.0, 30.0 / 255.0, 30.0 / 255.0));
    }

    #[test]
    fn is_pdf_mime_matches_variants() {
        assert!(is_pdf_mime("application/pdf"));
        assert!(is_pdf_mime("Application/PDF; charset=binary"));
        assert!(is_pdf_mime("application/x-pdf"));
        assert!(is_pdf_mime("application/acrobat"));
        assert!(!is_pdf_mime("text/html"));
        assert!(!is_pdf_mime(""));
    }

    #[test]
    fn userscript_matches_url_globs_and_hosts() {
        assert!(userscript_matches_url("*", "https://example.com/a"));
        assert!(userscript_matches_url("", "http://github.com/"));
        assert!(userscript_matches_url("github.com", "https://github.com/rust-lang/rust"));
        assert!(userscript_matches_url("github.com", "https://docs.github.com/en"));
        assert!(userscript_matches_url("*.wikipedia.org", "https://fa.wikipedia.org/wiki/Test"));
        assert!(userscript_matches_url("https://docs.rs/*", "https://docs.rs/serde/latest/serde/"));
        assert!(!userscript_matches_url("github.com", "https://notgithub.com/"));
        assert!(!userscript_matches_url("*", "file:///tmp/x.html"));
    }

    #[test]
    fn userscript_css_generators_non_empty() {
        let pf = persian_web_font_css("Vazirmatn");
        assert!(pf.contains("Vazirmatn"));
        assert!(pf.contains("JetBrains Mono"));
        assert!(pf.contains("revert !important"));
        let fd = force_dark_css();
        assert!(fd.contains("invert(0.92)"));
        assert!(fd.contains("img, video"));
    }

    #[test]
    fn build_hermes_web_prompt_modes() {
        let ask_sel = build_hermes_web_prompt("ask", "hello", "T", "https://x.test", "body", false).unwrap();
        assert!(ask_sel.contains("hello") && ask_sel.contains("https://x.test"));
        let tr = build_hermes_web_prompt("translate", "Good morning", "T", "https://x.test", "", false).unwrap();
        assert!(tr.contains("فارسی") && tr.contains("Good morning"));
        let sum_fa = build_hermes_web_prompt("summarize", "", "صفحه", "https://x.test", "متن طولانی", true).unwrap();
        assert!(sum_fa.contains("متن طولانی") && sum_fa.contains("خلاصه"));
        assert!(build_hermes_web_prompt("translate", "", "T", "https://x.test", "", true).is_none());
        assert!(build_hermes_web_prompt("unknown", "x", "T", "https://x.test", "", false).is_none());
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
        )
        .unwrap();
        let big = "x".repeat(20001);
        let calls = format!("[{{\"id\":\"c1\",\"function\":{{\"name\":\"write_file\",\"arguments\":\"{}\"}}}}]", "y".repeat(20001));
        conn.execute(
            "INSERT INTO messages (session_id, role, content, tool_calls) VALUES ('s', 'assistant', ?1, ?2)",
            rusqlite::params![big, calls],
        )
        .unwrap();
        drop(conn);
        let out = tail_rows_at(&db, "s", None, None, 24);
        assert_eq!(out["rows"][0]["content"].as_str().unwrap().len(), 20001);
        assert_eq!(out["rows"][0]["tool_calls"].as_str().unwrap().len(), calls.len());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn proxy_bypass_covers_loopback_hosts() {
        let h = proxy_bypass_hosts();
        assert!(h.contains(&"localhost"));
        assert!(h.contains(&"127.0.0.1"));
        assert!(h.contains(&"::1"));
        assert!(!h.contains(&"[::1]"));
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
    }

    #[test]
    fn tab_drop_order_missing_before_goes_to_end() {
        assert_eq!(tab_drop_order(&[1, 2, 3], 2, Some(99)), vec![1, 3, 2]);
    }

    #[test]
    fn tab_drop_order_before_self_keeps_order() {
        assert_eq!(tab_drop_order(&[1, 2, 3], 2, Some(2)), vec![1, 2, 3]);
    }

    #[test]
    fn groups_prune_removes_groups_with_no_tabs() {
        let mut groups = vec![
            PvGroup { id: 1, name: "a".into(), color: "blue".into(), collapsed: false, session: 1 },
            PvGroup { id: 2, name: "b".into(), color: "red".into(), collapsed: true, session: 1 },
        ];
        let mut tab_groups = vec![1u64, 0, 1];
        groups_prune(&mut groups, &mut tab_groups);
        assert_eq!(groups.iter().map(|g| g.id).collect::<Vec<_>>(), vec![1]);
        assert_eq!(tab_groups, vec![1, 0, 1]);
    }

    #[test]
    fn groups_prune_clears_missing_group_ids() {
        let mut groups = vec![PvGroup { id: 1, name: "".into(), color: "cyan".into(), collapsed: false, session: 1 }];
        let mut tab_groups = vec![0u64, 1, 7];
        groups_prune(&mut groups, &mut tab_groups);
        assert_eq!(groups.len(), 1);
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
        assert_eq!(loaded[0]["tabs"][0]["url"], json!("https://example.com/"));
        assert!(hib_remove(&mut list, id));
        assert!(!hib_remove(&mut list, id));
        assert!(list.is_empty());
        assert!(hibernated_groups_save_to(&path, next, &list));
        let (_, loaded2) = hibernated_groups_load_from(&path);
        assert!(loaded2.is_empty());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn hib_load_dedupes_duplicate_ids() {
        let dir = std::env::temp_dir().join(format!(
            "hl-hib-dedupe-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        ));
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
    fn group_hib_tabs_keeps_blank_web_tab() {
        let e = hib_tab_entry("web", "", "New tab", "", 3).expect("blank web tab saved");
        assert_eq!(e["kind"], json!("web"));
        assert_eq!(e["url"], json!(""));
        assert_eq!(e["container"], json!(3));
        let e2 = hib_tab_entry("web", "about:blank", "New tab", "", 0).expect("about:blank saved");
        assert_eq!(e2["url"], json!(""));
        assert!(hib_tab_entry("private", "https://example.com/", "x", "", 0).is_none());
        let e3 = hib_tab_entry("web", "https://example.com/", "Example", "data:,", 0).unwrap();
        assert_eq!(e3["url"], json!("https://example.com/"));
    }

    #[test]
    fn pip_mode_media_vs_page() {
        assert_eq!(pip_mode("http://example.com/a.mp4"), "media");
        assert_eq!(pip_mode("https://example.com/a.mp4"), "media");
        assert_eq!(pip_mode("file:///tmp/a.mp4"), "media");
        assert_eq!(pip_mode("blob:https://example.com/1"), "page");
        assert_eq!(pip_mode("data:video/mp4;base64,AAAA"), "page");
        assert_eq!(pip_mode(""), "page");
    }

    #[test]
    fn pip_size_keeps_video_aspect_ratio() {
        assert_eq!(pip_size(1280.0, 720.0), (480, 270));
        assert_eq!(pip_size(1920.0, 1080.0), (480, 270));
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
    fn pip_time_paused_defaults_true() {
        let (t, paused) = pip_time_msg(&json!({ "time": 3.5 }));
        assert_eq!(t, 3.5);
        assert!(paused);
        let (t, paused) = pip_time_msg(&json!({ "time": -2, "paused": false }));
        assert_eq!(t, 0.0);
        assert!(!paused);
        let (t, paused) = pip_time_msg(&json!({ "time": "oops", "paused": "no" }));
        assert_eq!(t, 0.0);
        assert!(paused);
    }

    #[test]
    fn pip_reattach_script_only_for_hosted_web_tab() {
        let cfg = json!({
            "labels": pip_labels(false),
            "src": "https://example.test/movie.mp4",
        });
        let hosted = PipWin {
            win: HqWin::null_for_test(),
            kind: PipKind::Reparent { wv: HqWebView::null_for_test() },
            source: PipSource::Web(7),
            attach_cfg: cfg.clone(),
        };
        let js = hosted.reattach_script(7).expect("hosted PiP tab re-attaches after load");
        assert!(js.contains("window.__hlPipPageAttach"));
        assert!(js.contains("https://example.test/movie.mp4"));
        assert!(hosted.reattach_script(8).is_none(), "other tabs keep normal load handling");

        let player = PipWin {
            win: HqWin::null_for_test(),
            kind: PipKind::Player {
                wv: HqWebView::null_for_test(),
                time: Rc::new(Cell::new(0.0)),
                paused: Rc::new(Cell::new(true)),
                src: "https://example.test/movie.mp4".into(),
            },
            source: PipSource::Files,
            attach_cfg: Value::Null,
        };
        assert!(player.reattach_script(7).is_none(), "files player is not a live web tab");
    }

    #[test]
    fn pip_cfg_from_msg_rejects_empty_and_clamps() {
        assert!(pip_cfg_from_msg(&json!({})).is_none());
        assert!(pip_cfg_from_msg(&json!({ "src": "javascript:alert(1)" })).is_none());
        let c = pip_cfg_from_msg(&json!({
            "src": "https://x/a.mp4", "time": -5, "rate": 99, "volume": 2
        })).unwrap();
        assert_eq!(c["time"].as_f64(), Some(0.0));
        assert_eq!(c["rate"].as_f64(), Some(4.0));
        assert_eq!(c["volume"].as_f64(), Some(1.0));
    }

    #[test]
    fn pip_player_html_escapes_script_close() {
        let cfg = json!({
            "src": "https://x/a.mp4",
            "title": "</script><script>alert(1)</script>"
        });
        let html = pip_player_html(&cfg);
        let start = html.find("const cfg = ").expect("config placeholder");
        let tail = &html[start..];
        let end = tail.find("</script>").expect("script end");
        let block = &tail[..end];
        assert!(!block.contains("</script>"));
        assert!(block.contains("\\u003c/script>"));
    }

    #[test]
    fn kill_older_parses_proc_environ_var() {
        let raw = b"PATH=/usr/bin\0HOME_DIR=/wrong\0HOME=/home/maxv\0EQ=a=b=c\0";
        assert_eq!(parse_proc_environ_var(raw, b"HOME").as_deref(), Some("/home/maxv"));
        assert_eq!(parse_proc_environ_var(raw, b"EQ").as_deref(), Some("a=b=c"));
        assert_eq!(parse_proc_environ_var(raw, b"MISSING"), None);
    }

    #[test]
    fn kill_older_matches_only_same_comm_and_home() {
        assert!(should_kill_instance(200, 100, "hermes-lite\n", "hermes-lite", Some("/home/maxv"), "/home/maxv"));
        assert!(!should_kill_instance(100, 100, "hermes-lite", "hermes-lite", Some("/home/maxv"), "/home/maxv"));
        assert!(!should_kill_instance(200, 100, "hermes-lite", "hl-paint", Some("/home/maxv"), "/home/maxv"));
        assert!(!should_kill_instance(200, 100, "hermes-lite", "hermes-lite", Some("/tmp/hlhome-paint"), "/home/maxv"));
        assert!(!should_kill_instance(200, 100, "hermes-lite", "hermes-lite", None, "/home/maxv"));
        assert!(should_kill_instance(200, 100, "hermes-lite", "hermes-lite", Some("/home/maxv/"), "/home/maxv"));
    }

    #[test]
    fn preview_css_styles_floating_findbar_and_native_menu() {
        for theme in ["light", "dark"] {
            let css = preview_css(theme);
            assert!(css.contains("#pv-findbar-gtk"), "missing findbar style for {theme}");
            assert!(css.contains("box-shadow"), "findbar should float with shadow for {theme}");
            assert!(css.contains("#pv-native-menu"), "missing native menu style for {theme}");
            assert!(css.contains("#pv-menu-kbd"), "missing native menu kbd style for {theme}");
        }
    }

    #[test]
    fn pasteable_image_path_filters_extensions() {
        assert!(is_pasteable_image_path(Path::new("/tmp/a.png")));
        assert!(is_pasteable_image_path(Path::new("/tmp/b.JPG")));
        assert!(is_pasteable_image_path(Path::new("/tmp/c.webp")));
        assert!(is_pasteable_image_path(Path::new("/tmp/d.gif")));
        assert!(!is_pasteable_image_path(Path::new("/tmp/e.txt")));
        assert!(!is_pasteable_image_path(Path::new("/tmp/f.pdf")));
        assert!(!is_pasteable_image_path(Path::new("/tmp/noext")));
    }

    #[test]
    fn clipboard_image_paste_js_builds_datatransfer_and_clipboard_event() {
        let js = clipboard_image_paste_js(&[(
            "image/png".into(),
            "shot.png".into(),
            "iVBORw0KGgo=".into(),
        )]);
        assert!(js.contains("DataTransfer"));
        assert!(js.contains("File("));
        assert!(js.contains("ClipboardEvent('paste'"));
        assert!(js.contains("Object.defineProperty"));
        assert!(js.contains("image/png"));
        assert!(js.contains("shot.png"));
        assert!(js.contains("iVBORw0KGgo="));
    }

    #[test]
    fn local_path_from_nav_parses_paths_and_file_urls() {
        assert_eq!(local_path_from_nav("/etc/hosts"), Some(PathBuf::from("/etc/hosts")));
        assert_eq!(local_path_from_nav("/data/Codes/hermes-lite"), Some(PathBuf::from("/data/Codes/hermes-lite")));
        assert_eq!(local_path_from_nav("~"), Some(home()));
        assert_eq!(local_path_from_nav("~/Downloads"), Some(home().join("Downloads")));
        assert_eq!(local_path_from_nav("file:///tmp/my%20file.txt"), Some(PathBuf::from("/tmp/my file.txt")));
        assert_eq!(local_path_from_nav("file://localhost/etc/hosts"), Some(PathBuf::from("/etc/hosts")));
        assert_eq!(local_path_from_nav("file:///tmp/%D8%B3%D9%84%D8%A7%D9%85.md"), Some(PathBuf::from("/tmp/سلام.md")));
        assert_eq!(local_path_from_nav("file:///data/Codes/najm-portal"), Some(PathBuf::from("/data/Codes/najm-portal")));
        assert_eq!(local_path_from_nav("file:///data/Codes/najm-portal/"), Some(PathBuf::from("/data/Codes/najm-portal/")));
        assert_eq!(local_path_from_nav("file:///"), Some(PathBuf::from("/")));
        assert_eq!(local_path_from_nav("file://"), None);
        assert_eq!(local_path_from_nav("https://example.com"), None);
        assert_eq!(local_path_from_nav("example.com"), None);
        assert_eq!(local_path_from_nav("hello world"), None);
        assert_eq!(local_path_from_nav("about:blank"), None);
    }

    #[test]
    fn session_validation_and_colors() {
        let mut list = vec![default_session()];
        assert_eq!(session_validate("", "blue", 0, &list), Err("empty"));
        assert_eq!(session_validate("   ", "blue", 0, &list), Err("empty"));
        let long_name = "a".repeat(SESSION_NAME_MAX + 1);
        assert_eq!(session_validate(&long_name, "blue", 0, &list), Err("too_long"));
        assert_eq!(
            session_validate("  هوش مصنوعی ", "purple", 0, &list),
            Ok(("هوش مصنوعی".to_string(), "purple".to_string()))
        );
        assert_eq!(session_next_color(&list), "purple");
        list.push(PvSession { id: 2, name: "AI Research".into(), color: "purple".into(), active_tab: 0, project_id: String::new() });
        assert_eq!(session_validate("ai research", "green", 0, &list), Err("duplicate"));
        assert!(session_validate("ai research", "green", 2, &list).is_ok());
        assert_eq!(session_next_color(&list), "pink");
        assert_eq!(session_color_from_hint("teal"), Some("teal".into()));
        assert_eq!(session_color_from_hint("#22c55e"), Some("green".into()));
        assert_eq!(session_color_from_hint("#ef4444"), Some("red".into()));
        assert_eq!(session_color_from_hint("hsl(275 70% 60%)"), Some("purple".into()));
        assert_eq!(session_color_from_hint("invalid"), None);
    }

    #[test]
    fn session_ref_resolution() {
        let list = vec![
            default_session(),
            PvSession { id: 2, name: "شبکه‌ی اجتماعی".into(), color: "pink".into(), active_tab: 0, project_id: String::new() },
            PvSession { id: 3, name: "AI Research".into(), color: "purple".into(), active_tab: 0, project_id: "p1".into() },
        ];
        assert_eq!(resolve_session_ref("1", &list), Some(1));
        assert_eq!(resolve_session_ref("2", &list), Some(2));
        assert_eq!(resolve_session_ref("99", &list), None);
        assert_eq!(resolve_session_ref("شبکه‌ی اجتماعی", &list), Some(2));
        assert_eq!(resolve_session_ref("ai research", &list), Some(3));
        assert_eq!(resolve_session_ref("default", &list), Some(1));
        assert_eq!(resolve_session_ref("عمومی", &list), Some(1));
        assert_eq!(resolve_session_ref("nonexistent", &list), None);
    }

    #[test]
    fn session_default_and_blank_tab_helpers() {
        let list = vec![
            default_session(),
            PvSession { id: 2, name: "Work".into(), color: "purple".into(), active_tab: 0, project_id: String::new() },
        ];
        assert!(is_default_session_id(1, &list));
        assert!(!is_default_session_id(2, &list));

        let no_id1 = vec![
            PvSession { id: 5, name: "First".into(), color: "blue".into(), active_tab: 0, project_id: String::new() },
            PvSession { id: 6, name: "Second".into(), color: "green".into(), active_tab: 0, project_id: String::new() },
        ];
        assert!(is_default_session_id(5, &no_id1));
        assert!(!is_default_session_id(6, &no_id1));

        assert!(is_blank_new_tab_info("web", ""));
        assert!(is_blank_new_tab_info("web", "about:blank"));
        assert!(is_blank_new_tab_info("web", " ABOUT:BLANK "));
        assert!(!is_blank_new_tab_info("web", "https://example.com"));
        assert!(!is_blank_new_tab_info("settings", "hermes://settings"));
        assert!(!is_blank_new_tab_info("downloads", "hermes://downloads"));
        assert!(!is_blank_new_tab_info("bookmarks", "hermes://bookmarks"));
        assert!(!is_blank_new_tab_info("history", "hermes://history"));
    }

    #[test]
    fn qt_profile_data_dir_paths() {
        let p0 = qt_profile_data_dir(0);
        assert!(p0.ends_with(".local/share/hermes-lite/qt-webdata"));
        let p1 = qt_profile_data_dir(1);
        assert!(p1.ends_with(".local/share/hermes-lite/qt-webdata-c/1"));
    }

    #[test]
    fn import_netscape_cookies_to_chromium_v24_db() {
        let stamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("hl-cookie-test-{stamp}"));
        std::fs::create_dir_all(&dir).unwrap();
        let db_path = dir.join("Cookies");
        let jar_path = dir.join("cookies.txt");

        let conn = rusqlite::Connection::open(&db_path).unwrap();
        conn.execute_batch(
            "CREATE TABLE meta(key LONGVARCHAR NOT NULL UNIQUE PRIMARY KEY, value LONGVARCHAR);
             INSERT INTO meta VALUES('version', '24');
             CREATE TABLE cookies(creation_utc INTEGER NOT NULL,host_key TEXT NOT NULL,top_frame_site_key TEXT NOT NULL,name TEXT NOT NULL,value TEXT NOT NULL,encrypted_value BLOB NOT NULL,path TEXT NOT NULL,expires_utc INTEGER NOT NULL,is_secure INTEGER NOT NULL,is_httponly INTEGER NOT NULL,last_access_utc INTEGER NOT NULL,has_expires INTEGER NOT NULL,is_persistent INTEGER NOT NULL,priority INTEGER NOT NULL,samesite INTEGER NOT NULL,source_scheme INTEGER NOT NULL,source_port INTEGER NOT NULL,last_update_utc INTEGER NOT NULL,source_type INTEGER NOT NULL,has_cross_site_ancestor INTEGER NOT NULL);
             CREATE UNIQUE INDEX cookies_unique_index ON cookies(host_key, top_frame_site_key, has_cross_site_ancestor, name, path, source_scheme, source_port);",
        ).unwrap();
        drop(conn);

        let future = 2_000_000_000i64;
        let past = 1_000_000_000i64;
        let jar = format!(
            "# comment\n\
             #HttpOnly_.example.com\tTRUE\t/\tTRUE\t{future}\tsid\tabc\tLax\n\
             app.example.com\tFALSE\t/app\tTRUE\t{future}\thostonly\txyz\tNone\n\
             .old.example.com\tTRUE\t/\tTRUE\t{past}\texpired\tzzz\tStrict\n"
        );
        std::fs::write(&jar_path, jar).unwrap();

        let n1 = import_netscape_cookies_into_chromium_db(&dir, &jar_path).unwrap();
        assert_eq!(n1, 2);
        // Second import is idempotent via INSERT OR IGNORE.
        let n2 = import_netscape_cookies_into_chromium_db(&dir, &jar_path).unwrap();
        assert_eq!(n2, 0);

        let conn = rusqlite::Connection::open(&db_path).unwrap();
        let rows: Vec<(String, String, i64, i64, i64)> = conn
            .prepare("SELECT host_key, name, is_httponly, samesite, has_cross_site_ancestor FROM cookies ORDER BY host_key")
            .unwrap()
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        assert_eq!(rows, vec![
            (".example.com".to_string(), "sid".to_string(), 1, 1, 1),
            ("app.example.com".to_string(), "hostonly".to_string(), 0, 0, 1),
        ]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn internal_page_urls_and_shortcuts() {
        assert_eq!(
            parse_internal_page_url("hermes://settings"),
            Some(("settings", "hermes://settings".to_string()))
        );
        assert_eq!(
            parse_internal_page_url("HERMES://SETTINGS/"),
            Some(("settings", "hermes://settings".to_string()))
        );
        assert_eq!(
            parse_internal_page_url("hermes://settings/general"),
            Some(("settings", "hermes://settings".to_string()))
        );
        assert_eq!(
            parse_internal_page_url("hermes://settings/vault"),
            Some(("settings", "hermes://settings/vault".to_string()))
        );
        assert_eq!(
            parse_internal_page_url("hermes://settings/vault/"),
            Some(("settings", "hermes://settings/vault".to_string()))
        );
        assert_eq!(
            parse_internal_page_url("hermes://settings/appearance/"),
            Some(("settings", "hermes://settings/appearance".to_string()))
        );
        assert_eq!(
            parse_internal_page_url("hermes://settings/dashboard"),
            Some(("settings", "hermes://settings/dashboard".to_string()))
        );
        assert_eq!(
            parse_internal_page_url("hermes://settings/sessions"),
            Some(("settings", "hermes://settings/sessions".to_string()))
        );
        assert_eq!(
            parse_internal_page_url("hermes://settings/containers"),
            Some(("settings", "hermes://settings/containers".to_string()))
        );
        assert_eq!(
            parse_internal_page_url("hermes://settings/unknown"),
            Some(("settings", "hermes://settings".to_string()))
        );
        assert_eq!(
            parse_internal_page_url("hermes://downloads"),
            Some(("downloads", "hermes://downloads".to_string()))
        );
        assert_eq!(
            parse_internal_page_url("hermes://bookmarks/"),
            Some(("bookmarks", "hermes://bookmarks".to_string()))
        );
        assert_eq!(
            parse_internal_page_url("hermes://history"),
            Some(("history", "hermes://history".to_string()))
        );
        assert_eq!(
            parse_internal_page_url("hermes://history/clear"),
            Some(("history", "hermes://history/clear".to_string()))
        );
        assert_eq!(
            parse_internal_page_url("hermes://history/perms"),
            Some(("history", "hermes://history/permissions".to_string()))
        );
        assert_eq!(
            parse_internal_page_url("hermes://history/permissions/"),
            Some(("history", "hermes://history/permissions".to_string()))
        );
        assert_eq!(parse_internal_page_url("hermes://files"), None);
        assert_eq!(parse_internal_page_url("hermes://about"), None);
        assert_eq!(parse_internal_page_url("https://example.com"), None);

        assert_eq!(normalize_url("hermes://settings"), "hermes://settings");
        assert_eq!(normalize_url("hermes://downloads"), "hermes://downloads");
        assert_eq!(normalize_url("hermes://bookmarks"), "hermes://bookmarks");
        assert_eq!(normalize_url("hermes://history"), "hermes://history");

        assert_eq!(pv_key_shortcut(0x48, 43, HQ_MOD_CTRL), Some(PvShortcut::History));
        assert_eq!(pv_key_shortcut(0x4a, 44, HQ_MOD_CTRL), Some(PvShortcut::Downloads));
        assert_eq!(
            pv_key_shortcut(0x4f, 32, HQ_MOD_CTRL | HQ_MOD_SHIFT),
            Some(PvShortcut::Bookmarks)
        );
    }

    #[test]
    fn merge_geometry_preserves_dock_state_and_skips_tiny_sizes() {
        let base = json!({ "w": 1273, "h": 902, "max": false, "open": true, "undocked": true, "fill": false });
        // Non-maximized resize keeps dock keys.
        let resized = merge_geometry_json(Some(base.clone()), 1024, 720, false).unwrap();
        assert_eq!(resized["w"], 1024);
        assert_eq!(resized["h"], 720);
        assert_eq!(resized["max"], false);
        assert_eq!(resized["open"], true);
        assert_eq!(resized["undocked"], true);
        assert_eq!(resized["fill"], false);

        // Maximizing preserves previous unmaximized w/h and dock keys.
        let maxed = merge_geometry_json(Some(resized.clone()), 1920, 1080, true).unwrap();
        assert_eq!(maxed["w"], 1024);
        assert_eq!(maxed["h"], 720);
        assert_eq!(maxed["max"], true);
        assert_eq!(maxed["open"], true);
        assert_eq!(maxed["undocked"], true);
        assert_eq!(maxed["fill"], false);

        // Undersized non-maximized geometry is ignored.
        assert_eq!(merge_geometry_json(Some(base), 320, 240, false), None);
    }

    #[test]
    fn merge_browser_dock_state_preserves_geometry_and_normalizes() {
        let initial = json!({ "w": 1273, "h": 902, "max": true });
        let undocked = merge_browser_dock_state_json(
            Some(initial),
            BrowserDockState { open: false, undocked: true, fill: false },
        );
        assert_eq!(undocked["w"], 1273);
        assert_eq!(undocked["h"], 902);
        assert_eq!(undocked["max"], true);
        assert_eq!(undocked["open"], true);
        assert_eq!(undocked["undocked"], true);
        assert_eq!(undocked["fill"], false);

        let docked_fill = merge_browser_dock_state_json(
            Some(undocked),
            BrowserDockState { open: true, undocked: false, fill: true },
        );
        assert_eq!(docked_fill["w"], 1273);
        assert_eq!(docked_fill["h"], 902);
        assert_eq!(docked_fill["max"], true);
        assert_eq!(docked_fill["open"], true);
        assert_eq!(docked_fill["undocked"], false);
        assert_eq!(docked_fill["fill"], true);

        let closed = merge_browser_dock_state_json(
            Some(docked_fill),
            BrowserDockState { open: false, undocked: false, fill: true },
        );
        assert_eq!(closed["w"], 1273);
        assert_eq!(closed["h"], 902);
        assert_eq!(closed["max"], true);
        assert_eq!(closed["open"], false);
        assert_eq!(closed["undocked"], false);
        assert_eq!(closed["fill"], false);
    }

    #[test]
    fn resolve_browser_dock_state_precedence_and_legacy_fallback() {
        let bw_undocked = json!({ "w": 1100, "h": 780, "max": false, "open": true, "undocked": true, "fill": false });
        let bw_geo_only = json!({ "w": 1100, "h": 780, "max": false });
        let sess_open = json!({ "open": true });
        let sess_undocked = json!({ "open": true, "undocked": true, "fill": false });

        // Explicit browser-window.json wins even when savedSession is false.
        assert_eq!(
            resolve_browser_dock_state(Some(&bw_undocked), Some(&sess_open), false),
            BrowserDockState { open: true, undocked: true, fill: false }
        );

        // Falls back to legacy session.json when browser-window.json has no dock keys.
        assert_eq!(
            resolve_browser_dock_state(Some(&bw_geo_only), Some(&sess_open), true),
            BrowserDockState { open: true, undocked: false, fill: false }
        );
        assert_eq!(
            resolve_browser_dock_state(Some(&bw_geo_only), Some(&sess_undocked), true),
            BrowserDockState { open: true, undocked: true, fill: false }
        );

        // When savedSession is disabled and browser-window.json has no dock keys, stay closed.
        assert_eq!(
            resolve_browser_dock_state(Some(&bw_geo_only), Some(&sess_undocked), false),
            BrowserDockState::default()
        );
        assert_eq!(
            resolve_browser_dock_state(None, None, true),
            BrowserDockState::default()
        );
    }

    #[test]
    fn browser_dock_state_roundtrip_on_disk() {
        let dir = std::env::temp_dir().join(format!("hl-dock-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let path = dir.join("browser-window.json");

        // Save initial geometry, then undock, resize, maximize, dock, and close.
        let g = merge_geometry_json(None, 1200, 820, false).unwrap();
        write_json_atomic(&path, &g);

        save_browser_dock_state_to(&path, BrowserDockState { open: true, undocked: true, fill: false });
        let v1 = read_json_object(&path).unwrap();
        assert_eq!(v1["w"], 1200);
        assert_eq!(v1["h"], 820);
        assert_eq!(v1["open"], true);
        assert_eq!(v1["undocked"], true);

        let g2 = merge_geometry_json(read_json_object(&path), 1300, 860, false).unwrap();
        write_json_atomic(&path, &g2);
        let g3 = merge_geometry_json(read_json_object(&path), 1920, 1080, true).unwrap();
        write_json_atomic(&path, &g3);
        let v2 = read_json_object(&path).unwrap();
        assert_eq!(v2["w"], 1300);
        assert_eq!(v2["h"], 860);
        assert_eq!(v2["max"], true);
        assert_eq!(v2["open"], true);
        assert_eq!(v2["undocked"], true);

        save_browser_dock_state_to(&path, BrowserDockState { open: true, undocked: false, fill: true });
        let v3 = read_json_object(&path).unwrap();
        assert_eq!(v3["w"], 1300);
        assert_eq!(v3["h"], 860);
        assert_eq!(v3["max"], true);
        assert_eq!(v3["open"], true);
        assert_eq!(v3["undocked"], false);
        assert_eq!(v3["fill"], true);

        save_browser_dock_state_to(&path, BrowserDockState { open: false, undocked: false, fill: false });
        let v4 = read_json_object(&path).unwrap();
        assert_eq!(v4["w"], 1300);
        assert_eq!(v4["h"], 860);
        assert_eq!(v4["max"], true);
        assert_eq!(v4["open"], false);
        assert_eq!(v4["undocked"], false);
        assert_eq!(v4["fill"], false);

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn classify_load_error_categories_and_ignores() {
        // Ignored signals: aborted, empty, about:blank, hermes-ui, chrome-error.
        assert_eq!(classify_load_error("https://example.com", 2, -3, "ERR_ABORTED"), None);
        assert_eq!(classify_load_error("https://example.com", 2, -100, "net::ERR_ABORTED"), None);
        assert_eq!(classify_load_error("", 2, -105, "ERR_NAME_NOT_RESOLVED"), None);
        assert_eq!(classify_load_error("about:blank", 2, -105, "ERR_NAME_NOT_RESOLVED"), None);
        assert_eq!(classify_load_error("hermes-ui://browser/", 2, -105, "ERR_NAME_NOT_RESOLVED"), None);
        assert_eq!(classify_load_error("chrome-error://chromewebdata/", 2, -105, "ERR_NAME_NOT_RESOLVED"), None);

        let offline = classify_load_error("https://example.com", 2, -106, "net::ERR_INTERNET_DISCONNECTED").unwrap();
        assert_eq!(offline.category, "offline");
        assert!(!offline.is_local);

        let dns = classify_load_error("https://nosuchdomain.invalid/foo", 6, -105, "ERR_NAME_NOT_RESOLVED").unwrap();
        assert_eq!(dns.category, "dns");
        assert_eq!(dns.host, "nosuchdomain.invalid");

        let inv = classify_load_error("http://:bad", 1, -300, "ERR_INVALID_URL").unwrap();
        assert_eq!(inv.category, "invalid_url");

        let proxy = classify_load_error("https://openai.com", 2, -130, "ERR_PROXY_CONNECTION_FAILED").unwrap();
        assert_eq!(proxy.category, "proxy");

        let timeout = classify_load_error("https://slow.example.com", 2, -118, "ERR_CONNECTION_TIMED_OUT").unwrap();
        assert_eq!(timeout.category, "timeout");

        let refused_remote = classify_load_error("https://example.com:9999", 2, -102, "ERR_CONNECTION_REFUSED").unwrap();
        assert_eq!(refused_remote.category, "refused");
        assert!(!refused_remote.is_local);

        let refused_local = classify_load_error("http://127.0.0.1:8080/api", 2, -102, "ERR_CONNECTION_REFUSED").unwrap();
        assert_eq!(refused_local.category, "refused");
        assert!(refused_local.is_local);

        let ssl = classify_load_error("https://expired.badssl.com", 3, -201, "ERR_CERT_DATE_INVALID").unwrap();
        assert_eq!(ssl.category, "ssl");

        let http = classify_load_error("https://example.com", 7, 502, "Bad Gateway").unwrap();
        assert_eq!(http.category, "http");

        let blocked = classify_load_error("https://ads.example.com", 1, -20, "ERR_BLOCKED_BY_CLIENT").unwrap();
        assert_eq!(blocked.category, "blocked");

        let crashed = classify_load_error("https://heavy.example.com", 99, 11, "RENDER_PROCESS_CRASHED").unwrap();
        assert_eq!(crashed.category, "crashed");

        let generic = classify_load_error("https://example.com", 1, -999, "Some unknown error").unwrap();
        assert_eq!(generic.category, "generic");
    }

    #[test]
    fn totp_matches_rfc6238_vectors() {
        // RFC 6238 Appendix B, SHA-1, 8 digits, secret "12345678901234567890".
        let secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
        let uri = format!("otpauth://totp/test?secret={secret}&digits=8");
        for (time, expected) in [
            (59u64, "94287082"),
            (1_111_111_109, "07081804"),
            (1_111_111_111, "14050471"),
            (1_234_567_890, "89005924"),
            (2_000_000_000, "69279037"),
            (20_000_000_000, "65353130"),
        ] {
            let code = totp_now(&uri, time).expect("valid otpauth");
            assert_eq!(code.code, expected, "RFC 6238 vector at {time}");
            assert_eq!(code.display.len(), expected.len() + 1, "8-digit display grouped 4+4");
        }
    }

    #[test]
    fn totp_parses_uri_static_codes_and_remaining() {
        let descriptor = parse_otpauth(
            "otpauth://totp/Example:alice%40example.com?secret=jbsw%20y3dp%20ehpk%203pxp&issuer=Example&algorithm=sha1&digits=6&period=60",
        )
        .expect("otpauth descriptor");
        assert_eq!(descriptor.secret, "jbsw y3dp ehpk 3pxp");
        assert_eq!(descriptor.algorithm, "SHA1");
        assert_eq!(descriptor.digits, 6);
        assert_eq!(descriptor.period, 60);
        assert_eq!(descriptor.issuer, "Example");
        assert_eq!(descriptor.label, "Example:alice@example.com");
        assert!(parse_otpauth("https://example.com").is_none());
        assert!(parse_otpauth("otpauth://hotp/x?secret=JBSWY3DPEHPK3PXP").is_none());

        let code = totp_now(
            "otpauth://totp/a?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ",
            59,
        )
        .unwrap();
        assert_eq!(code.code, "287082");
        assert_eq!(code.display, "287 082");
        assert_eq!(code.remaining, 1);
        assert_eq!(code.period, 30);

        let static_code = totp_now("123456", 59).unwrap();
        assert_eq!(static_code.code, "123456");
        assert_eq!(static_code.display, "123456");
        assert_eq!(static_code.remaining, 0);

        let bare = totp_now("JBSWY3DPEHPK3PXP", 59).unwrap();
        assert_eq!(bare.code, "996554");
        assert_eq!(bare.display, "996 554");
        assert!(totp_now("hello world", 59).is_none());
        assert!(totp_now("", 59).is_none());
    }

    #[test]
    fn chat_rows_filter_drops_machine_rows() {
        for prefix in [
            "[IMPORTANT: background]",
            "[System: note]",
            "[CONTEXT COMPACTION",
            "[PRIOR CONTEXT — for reference only",
            "[Cron delivery: x]",
            "[The user attempted to x]",
            "   \n[System: indented]",
        ] {
            assert!(!chat_rows_filter(prefix), "machine row kept: {prefix}");
        }
        assert!(chat_rows_filter("سلام، حالت چطور است؟"));
        assert!(chat_rows_filter("[STILL IN PROGRESS] real question"));
        assert!(!chat_rows_filter("   "));
    }

    #[test]
    fn claim_validation_requires_browser_scope_and_token() {
        let ok = json!({ "ok": true, "scope": "browser", "token": "tok", "unlocked": true });
        let (token, unlocked) = vault_claim_from_response(200, &ok).unwrap();
        assert_eq!(token, "tok");
        assert_eq!(unlocked, Some(true));

        let web = json!({ "ok": true, "scope": "vault", "token": "web-token" });
        assert_eq!(vault_claim_from_response(200, &web).unwrap_err().code, "BRIDGE_MISSING");
        let no_token = json!({ "ok": true, "scope": "browser" });
        assert_eq!(vault_claim_from_response(200, &no_token).unwrap_err().code, "BRIDGE_MISSING");
        assert_eq!(vault_claim_from_response(401, &json!({})).unwrap_err().code, "CLAIM_DENIED");
        assert_eq!(vault_claim_from_response(403, &json!({})).unwrap_err().code, "CLAIM_DENIED");
        assert_eq!(vault_claim_from_response(404, &json!({})).unwrap_err().code, "BRIDGE_MISSING");
    }

    #[test]
    fn note_folders_response_parsing() {
        let folders = vault_parse_note_folders(&json!({
            "folders": [
                { "path": "/تحقیقات/ترجمه", "name": "ترجمه" },
                { "path": "/زبان", "name": "" },
                { "path": "" },
                { "name": "no-path" }
            ],
            "root": "/"
        }));
        assert_eq!(folders.len(), 2);
        assert_eq!(folders[0]["path"], "/تحقیقات/ترجمه");
        assert_eq!(folders[0]["name"], "ترجمه");
        assert_eq!(folders[1]["name"], "زبان");
        assert_eq!(vault_parse_note_folders(&json!({})).len(), 0);
        assert_eq!(vault_parse_note_folders(&Value::Null).len(), 0);
    }

    #[test]
    fn vault_script_only_includes_enabled_sections() {
        let both = vault_script(true, true);
        assert!(both.contains("findLoginForms"));
        assert!(both.contains("sv-pill"));
        assert!(both.contains("login_attempt"));
        assert!(both.contains("login_outcome"));
        assert!(both.contains("login_save"));
        assert!(both.contains("login_dismiss"));
        assert!(both.contains("NOTE_TEXT.locked"));
        let notes_only = vault_script(false, true);
        assert!(!notes_only.contains("findLoginForms"));
        assert!(notes_only.contains("sv-pill"));
        assert!(notes_only.contains("note_folders"));
        assert!(notes_only.contains("NOTE_UNAVAILABLE"));
        let cred_only = vault_script(true, false);
        assert!(cred_only.contains("findLoginForms"));
        assert!(!cred_only.contains("sv-pill"));
        assert!(cred_only.contains("window.__svInit"));
    }

    #[test]
    fn vault_status_is_off_without_network_when_both_switches_are_off() {
        let shared = VaultShared::new();
        let out = vault_status_payload(&shared, &json!({ "vaultEnabled": false, "vaultNotes": false }));
        assert_eq!(out["state"], "off");
        assert!(out["port"].is_null());
        assert_eq!(out["notesAvailable"], false);
        assert!(shared.port().is_none());
    }

    #[test]
    fn pending_login_state_machine() {
        let mut pending = PendingLogins::new();
        let t0 = Instant::now();
        let entry = |user: &str| PendingLogin {
            host: "example.com".into(),
            username: user.into(),
            password: format!("pw-{user}"),
            title: "Login".into(),
            url: "https://example.com".into(),
            path: String::new(),
            at: t0,
        };
        pending.store(1, entry("alice"), t0);
        assert_eq!(pending.get(1, t0 + Duration::from_secs(299)).unwrap().username, "alice");
        // TTL: older than 300 seconds is dropped on access.
        assert!(pending.get(1, t0 + Duration::from_secs(300)).is_none());
        // A fresh login_attempt for the same tab replaces the pending entry.
        pending.store(1, entry("alice"), t0);
        pending.store(2, entry("bob"), t0);
        pending.store(1, entry("alice2"), t0 + Duration::from_secs(10));
        assert_eq!(pending.get(1, t0 + Duration::from_secs(11)).unwrap().username, "alice2");
        assert_eq!(pending.get(2, t0 + Duration::from_secs(11)).unwrap().username, "bob");
        // same clears the pending entry.
        pending.clear(1);
        assert!(pending.get(1, t0 + Duration::from_secs(11)).is_none());
        // save takes (and therefore clears) the pending entry.
        assert_eq!(pending.take(2, t0 + Duration::from_secs(11)).unwrap().username, "bob");
        assert!(pending.get(2, t0 + Duration::from_secs(11)).is_none());
        // dismiss clears it.
        pending.store(3, entry("carol"), t0);
        pending.clear(3);
        assert!(pending.get(3, t0 + Duration::from_secs(1)).is_none());
        // closing the tab clears it.
        pending.store(4, entry("dave"), t0);
        pending.clear(4);
        assert!(pending.get(4, t0 + Duration::from_secs(1)).is_none());
        // A host change drops the old site's pending login instead of handing it over.
        pending.store(5, entry("erin"), t0);
        assert!(pending.take_for_host(5, "other.example", t0 + Duration::from_secs(1)).is_none());
        assert!(pending.get(5, t0 + Duration::from_secs(1)).is_none());
        pending.store(6, entry("frank"), t0);
        assert_eq!(
            pending.take_for_host(6, "example.com", t0 + Duration::from_secs(1)).unwrap().username,
            "frank"
        );
    }

    #[test]
    fn pending_login_restore_keeps_at_and_blocks_dismissed_or_replaced_entries() {
        let mut pending = PendingLogins::new();
        let t0 = Instant::now();
        let entry = |user: &str| PendingLogin {
            host: "example.com".into(),
            username: user.into(),
            password: format!("pw-{user}"),
            title: "Login".into(),
            url: "https://example.com".into(),
            path: String::new(),
            at: t0,
        };
        pending.store(1, entry("alice"), t0);
        let taken = pending.take(1, t0 + Duration::from_secs(1)).unwrap();
        pending.restore(1, taken, t0 + Duration::from_secs(2));
        let restored = pending.get(1, t0 + Duration::from_secs(2)).unwrap();
        assert_eq!(restored.at, t0);
        assert!(pending.get(1, t0 + Duration::from_secs(300)).is_none());

        pending.store(2, entry("bob"), t0);
        let taken = pending.take(2, t0 + Duration::from_secs(1)).unwrap();
        pending.clear(2);
        pending.restore(2, taken, t0 + Duration::from_secs(2));
        assert!(pending.get(2, t0 + Duration::from_secs(2)).is_none());

        pending.store(3, entry("carol"), t0);
        let taken = pending.take(3, t0 + Duration::from_secs(1)).unwrap();
        pending.store(3, entry("carol-new"), t0 + Duration::from_secs(2));
        pending.restore(3, taken, t0 + Duration::from_secs(3));
        let current = pending.get(3, t0 + Duration::from_secs(3)).unwrap();
        assert_eq!(current.username, "carol-new");
        assert_eq!(current.at, t0 + Duration::from_secs(2));

        pending.store(4, entry("dave"), t0);
        let taken = pending.take(4, t0 + Duration::from_secs(1)).unwrap();
        pending.restore(4, taken, t0 + Duration::from_secs(300));
        assert!(pending.get(4, t0 + Duration::from_secs(300)).is_none());
    }

    #[test]
    fn chat_rows_reads_temp_state_db_in_id_order() {
        let dir = std::env::temp_dir().join(format!("hl-chatrows-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let db = dir.join("state.db");
        let conn = rusqlite::Connection::open(&db).unwrap();
        conn.execute_batch(
            "CREATE TABLE messages (id INTEGER PRIMARY KEY, session_id TEXT, role TEXT,
               content TEXT, display_kind TEXT);",
        )
        .unwrap();
        let insert = |id: i64, session: &str, role: &str, content: &str, display_kind: Option<&str>| {
            conn.execute(
                "INSERT INTO messages (id, session_id, role, content, display_kind)
                 VALUES (?1, ?2, ?3, ?4, ?5)",
                rusqlite::params![id, session, role, content, display_kind],
            )
            .unwrap();
        };
        insert(4, "s", "assistant", "پاسخ دوم", None);
        insert(1, "s", "user", "سلام", None);
        insert(2, "s", "system", "[System: hidden]", None);
        insert(3, "s", "assistant", "thinking", Some("thinking"));
        insert(5, "s", "assistant", "", None);
        insert(6, "s", "assistant", "[IMPORTANT: machine]", None);
        insert(7, "other", "user", "سشن دیگر", None);
        insert(8, "s", "tool", "tool output", None);
        insert(9, "s", "assistant", "پاسخ سوم", None);
        drop(conn);
        let rows = chat_rows_at(&db, "s");
        let pairs: Vec<(String, String)> = rows
            .iter()
            .map(|r| {
                (
                    r["role"].as_str().unwrap().to_string(),
                    r["content"].as_str().unwrap().to_string(),
                )
            })
            .collect();
        assert_eq!(
            pairs,
            vec![
                ("user".to_string(), "سلام".to_string()),
                ("assistant".to_string(), "پاسخ دوم".to_string()),
                ("assistant".to_string(), "پاسخ سوم".to_string()),
            ]
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn vault_spawn_echoes_request_ids_when_notes_disabled() {
        let shared = VaultShared::new();
        let (tx, rx) = mpsc::channel();
        vault_spawn_folders(tx, shared.clone(), json!({ "vaultNotes": false }), Some(42));
        let folders_reply = rx.recv().unwrap();
        assert!(folders_reply.contains("\"id\":42"), "{folders_reply}");
        let (tx, rx) = mpsc::channel();
        vault_spawn_note_save(
            tx,
            shared,
            json!({ "vaultNotes": false }),
            json!({ "id": 43, "folder": "/x" }),
        );
        let save_reply = rx.recv().unwrap();
        assert!(save_reply.contains("\"id\":43"), "{save_reply}");
    }

    struct MockVault {
        port: u16,
        requests: Arc<Mutex<Vec<(String, Value)>>>,
        stop: Arc<AtomicBool>,
        join: Option<std::thread::JoinHandle<()>>,
    }

    impl MockVault {
        fn start(
            handler: impl Fn(&str, &Value) -> Value + Send + 'static,
        ) -> Self {
            let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
            listener.set_nonblocking(true).unwrap();
            let port = listener.local_addr().unwrap().port();
            let requests = Arc::new(Mutex::new(Vec::new()));
            let stop = Arc::new(AtomicBool::new(false));
            let reqs = requests.clone();
            let stop_thread = stop.clone();
            let join = std::thread::spawn(move || {
                while !stop_thread.load(Ordering::Relaxed) {
                    match listener.accept() {
                        Ok((mut stream, _)) => {
                            let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
                            if let Some((method, path, body)) = mock_read_request(&mut stream) {
                                let _ = method;
                                reqs.lock().unwrap().push((path.clone(), body.clone()));
                                mock_write_json(&mut stream, &handler(&path, &body));
                            }
                        }
                        Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                            std::thread::sleep(Duration::from_millis(2));
                        }
                        Err(_) => break,
                    }
                }
            });
            Self { port, requests, stop, join: Some(join) }
        }
        fn requests(&self) -> Vec<(String, Value)> {
            self.requests.lock().unwrap().clone()
        }
    }

    impl Drop for MockVault {
        fn drop(&mut self) {
            self.stop.store(true, Ordering::Relaxed);
            let _ = TcpStream::connect(("127.0.0.1", self.port));
            if let Some(join) = self.join.take() {
                let _ = join.join();
            }
        }
    }

    fn mock_read_request(stream: &mut TcpStream) -> Option<(String, String, Value)> {
        use std::io::{Read, Write};
        let mut buf = Vec::new();
        let mut tmp = [0u8; 2048];
        let mut header_end = None;
        while header_end.is_none() {
            let n = stream.read(&mut tmp).ok()?;
            if n == 0 {
                return None;
            }
            buf.extend_from_slice(&tmp[..n]);
            header_end = buf.windows(4).position(|w| w == b"\r\n\r\n");
        }
        let header_end = header_end?;
        let head = String::from_utf8_lossy(&buf[..header_end]).to_string();
        let mut lines = head.split("\r\n");
        let mut first = lines.next()?.split_whitespace();
        let method = first.next()?.to_string();
        let path = first.next()?.to_string();
        let mut content_length = 0usize;
        let mut expect_continue = false;
        for line in lines {
            let Some((name, value)) = line.split_once(':') else { continue; };
            if name.trim().eq_ignore_ascii_case("content-length") {
                content_length = value.trim().parse().unwrap_or(0);
            } else if name.trim().eq_ignore_ascii_case("expect")
                && value.trim().eq_ignore_ascii_case("100-continue")
            {
                expect_continue = true;
            }
        }
        if expect_continue {
            stream.write_all(b"HTTP/1.1 100 Continue\r\n\r\n").ok()?;
        }
        let body_start = header_end + 4;
        while buf.len() < body_start + content_length {
            let n = stream.read(&mut tmp).ok()?;
            if n == 0 {
                break;
            }
            buf.extend_from_slice(&tmp[..n]);
        }
        let body_end = (body_start + content_length).min(buf.len());
        let body = if body_end > body_start {
            serde_json::from_slice(&buf[body_start..body_end]).unwrap_or(Value::Null)
        } else {
            Value::Null
        };
        Some((method, path, body))
    }

    fn mock_write_json(stream: &mut TcpStream, value: &Value) {
        use std::io::Write;
        let body = value.to_string();
        let head = format!(
            "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
            body.len()
        );
        let _ = stream.write_all(head.as_bytes());
        let _ = stream.write_all(body.as_bytes());
        let _ = stream.flush();
    }

    fn mock_vault_shared(port: u16) -> VaultShared {
        let shared = VaultShared::new();
        shared.set_client(VaultClient {
            port,
            token: Some("test-token".into()),
            unlocked: Some(true),
        });
        shared
    }

    #[test]
    fn pending_login_host_change_clears_without_vault_call() {
        let vault = MockVault::start(|_, _| json!({ "ok": true, "result": {} }));
        let shared = mock_vault_shared(vault.port);
        let args = json!({
            "username": "alice",
            "password": "pw-a",
            "title": "A",
            "url": "https://a.example/login",
        });
        let out = vault_page_call(&shared, 7, "login_attempt", &args, "a.example", 0);
        assert_eq!(out["ok"], json!(true));
        assert_eq!(shared.login_get(7).unwrap().host, "a.example");

        let out = vault_page_call(&shared, 7, "login_outcome", &json!({}), "b.example", 0);
        assert_eq!(out, json!({ "ok": true, "prompt": null }));
        assert!(shared.login_get(7).is_none());

        let out = vault_page_call(&shared, 7, "login_attempt", &args, "a.example", 0);
        assert_eq!(out["ok"], json!(true));
        let out = vault_page_call(&shared, 7, "login_save", &json!({}), "b.example", 0);
        assert_eq!(out["ok"], json!(false));
        assert_eq!(out["error"]["code"], "NO_PENDING");
        assert!(shared.login_get(7).is_none());
        assert!(vault.requests().is_empty(), "host mismatch must not call the vault");
    }

    #[test]
    fn pending_login_only_sends_path_for_changed_entry() {
        let vault = MockVault::start(|path, body| match path {
            "/api/autofill/save-check" => {
                if body["username"] == "changed" {
                    json!({ "ok": true, "result": { "state": "changed", "path": "/Creds/example.com/1" } })
                } else {
                    json!({ "ok": true, "result": { "state": "new", "path": "/Should/Not/Be/Used" } })
                }
            }
            "/api/autofill/save" => json!({
                "ok": true,
                "result": { "state": "saved", "saved": true },
            }),
            _ => json!({
                "ok": false,
                "error": { "code": "NOT_FOUND", "message": path },
            }),
        });
        let shared = mock_vault_shared(vault.port);

        let fresh = json!({
            "username": "fresh",
            "password": "pw-fresh",
            "title": "Fresh",
            "url": "https://example.com/login",
        });
        let out = vault_page_call(&shared, 11, "login_attempt", &fresh, "example.com", 0);
        assert_eq!(out["ok"], json!(true));
        shared.login_set_path(11, "/Stale/Path".into());
        let out = vault_page_call(&shared, 11, "login_outcome", &json!({}), "example.com", 0);
        assert_eq!(out["prompt"]["kind"], "fresh");
        assert_eq!(out["prompt"]["path"], "");
        assert_eq!(shared.login_get(11).unwrap().path, "");
        let out = vault_page_call(&shared, 11, "login_save", &json!({}), "example.com", 0);
        assert_eq!(out["ok"], json!(true));
        assert!(shared.login_get(11).is_none());

        let changed = json!({
            "username": "changed",
            "password": "pw-changed",
            "title": "Changed",
            "url": "https://example.com/login",
        });
        let out = vault_page_call(&shared, 12, "login_attempt", &changed, "example.com", 0);
        assert_eq!(out["ok"], json!(true));
        let out = vault_page_call(&shared, 12, "login_outcome", &json!({}), "example.com", 0);
        assert_eq!(out["prompt"]["kind"], "changed");
        assert_eq!(out["prompt"]["path"], "/Creds/example.com/1");
        assert_eq!(shared.login_get(12).unwrap().path, "/Creds/example.com/1");
        let out = vault_page_call(&shared, 12, "login_save", &json!({}), "example.com", 0);
        assert_eq!(out["ok"], json!(true));
        assert!(shared.login_get(12).is_none());

        let requests = vault.requests();
        let saves: Vec<Value> = requests
            .iter()
            .filter(|(path, _)| path == "/api/autofill/save")
            .map(|(_, body)| body.clone())
            .collect();
        assert_eq!(saves.len(), 2);
        let saved_fresh = saves.iter().find(|body| body["username"] == "fresh").unwrap();
        assert!(saved_fresh.get("path").is_none(), "fresh save must omit path: {saved_fresh}");
        let saved_changed = saves.iter().find(|body| body["username"] == "changed").unwrap();
        assert_eq!(saved_changed["path"], "/Creds/example.com/1");
    }

    #[test]
    fn pending_login_attempt_rejects_empty_password_and_caps_fields() {
        let shared = VaultShared::new();
        let base = json!({
            "username": "alice",
            "password": "pw",
            "title": "Login",
            "url": "https://example.com/login",
        });
        let out = vault_page_call(&shared, 21, "login_attempt", &base, "example.com", 0);
        assert_eq!(out["ok"], json!(true));
        let empty = json!({
            "username": "alice",
            "password": "",
            "title": "Login",
            "url": "https://example.com/login",
        });
        let out = vault_page_call(&shared, 21, "login_attempt", &empty, "example.com", 0);
        assert_eq!(out["ok"], json!(false));
        assert_eq!(out["error"]["code"], "BAD_REQUEST");
        assert_eq!(shared.login_get(21).unwrap().password, "pw");

        let long = json!({
            "username": "u".repeat(300),
            "password": "p".repeat(600),
            "title": "t".repeat(250),
            "url": format!("https://example.com/{}", "x".repeat(3000)),
        });
        let out = vault_page_call(&shared, 22, "login_attempt", &long, "example.com", 0);
        assert_eq!(out["ok"], json!(true));
        let pending = shared.login_get(22).unwrap();
        assert_eq!(pending.username.chars().count(), 256);
        assert_eq!(pending.password.chars().count(), 512);
        assert_eq!(pending.title.chars().count(), 200);
        assert_eq!(pending.url.chars().count(), 2048);
        assert_eq!(pending.host, "example.com");

        let out = vault_page_call(&shared, 23, "login_attempt", &base, "", 0);
        assert_eq!(out["ok"], json!(false));
        assert_eq!(out["error"]["code"], "BAD_REQUEST");
    }

    #[test]
    fn vault_sync_user_and_assistant_message_filters() {
        for prefix in [
            "[IMPORTANT:",
            "[System:",
            "[System note:",
            "[CONTEXT COMPACTION",
            "[Background process proc_",
            "[Cron delivery:",
            "[The user attempted",
            "[The user sent a document",
            "[The user sent a voice message",
        ] {
            assert_eq!(
                vault_sync_clean_user(&format!("{prefix} machine text")),
                None,
                "{prefix} must be dropped"
            );
        }
        assert_eq!(
            vault_sync_clean_user("[STILL IN PROGRESS — restated]\n  ادامهٔ کار  ").as_deref(),
            Some("ادامهٔ کار")
        );
        assert_eq!(
            vault_sync_clean_user("[STILL IN PROGRESS — nothing after]   "),
            None
        );
        assert_eq!(
            vault_sync_clean_user(
                "[OUT-OF-BAND USER MESSAGE id=7]\nمتن پیام\n[/OUT-OF-BAND USER MESSAGE]"
            )
            .as_deref(),
            Some("متن پیام")
        );
        assert_eq!(
            vault_sync_clean_user(
                "[The user attached an image: a.png]\n[Examine it with vision_analyze]"
            )
            .as_deref(),
            Some("[Examine it with vision_analyze]")
        );
        assert_eq!(
            vault_sync_clean_user("[The user sent an image: a.png]").as_deref(),
            Some("📷 تصویر")
        );
        assert_eq!(
            vault_sync_clean_user("[The user sent an image but it failed]").as_deref(),
            Some("📷 تصویر")
        );
        assert_eq!(
            vault_sync_clean_user(
                "[The user sent an image~ Here's what I can see:\nA cat on a mat\n[If you need a closer look, ask me]\nmore text"
            )
            .as_deref(),
            Some("📷 A cat on a mat")
        );
        assert_eq!(
            vault_sync_clean_user(
                "[The user sent an image~ Here's what I can see:\n"
            )
            .as_deref(),
            Some("📷 تصویر")
        );

        assert!(vault_sync_message(
            "assistant",
            Some("[PRIOR CONTEXT — for reference only; not a new message]\nمتن"),
            None,
            Some(1.0),
            None,
            false
        )
        .is_none());
        assert!(vault_sync_message(
            "assistant",
            Some("[CONTEXT COMPACTION — REFERENCE ONLY] earlier turns"),
            None,
            None,
            None,
            false
        )
        .is_none());
        assert!(vault_sync_message(
            "user",
            Some("سلام"),
            Some("hidden"),
            None,
            None,
            false
        )
        .is_none());
        assert!(vault_sync_message("user", Some(""), None, None, None, false).is_none());
        let reply = vault_sync_message(
            "assistant",
            Some("  پاسخ  "),
            None,
            Some(1.5),
            Some("فکر"),
            false,
        )
        .expect("assistant reply survives");
        assert_eq!(reply.content, "پاسخ");
        assert_eq!(reply.timestamp_ms, 1500);
        assert!(reply.thinking.is_none(), "thinking is off by default");
        let reply_with_thinking = vault_sync_message(
            "assistant",
            Some("پاسخ"),
            None,
            None,
            Some("فکر"),
            true,
        )
        .unwrap();
        assert_eq!(reply_with_thinking.thinking.as_deref(), Some("فکر"));
        let user_with_thinking = vault_sync_message(
            "user",
            Some("سلام"),
            None,
            None,
            Some("فکر"),
            true,
        )
        .unwrap();
        assert!(user_with_thinking.thinking.is_none(), "only assistant thinking is stored");
    }

    #[test]
    fn vault_sync_decodes_nul_json_content_parts() {
        let raw = format!(
            "\u{0}json:{}",
            json!([
                { "type": "text", "text": "خط اول" },
                { "type": "image", "text": "ignored" },
                { "type": "text", "text": "خط دوم" }
            ])
            .to_string()
        );
        assert_eq!(vault_sync_decode_content(&raw), "خط اول\nخط دوم");
        let bad = "\u{0}json:{not-json";
        assert_eq!(vault_sync_decode_content(bad), "{not-json");
        assert_eq!(vault_sync_decode_content("plain text"), "plain text");
        let decoded = vault_sync_message(
            "assistant",
            Some(&raw),
            None,
            None,
            None,
            false,
        )
        .unwrap();
        assert_eq!(decoded.content, "خط اول\nخط دوم");
    }

    #[test]
    fn vault_sync_project_for_matches_importer() {
        let home_text = home().to_string_lossy().into_owned();
        assert_eq!(vault_sync_project_for(Some(&home_text)), "");
        assert_eq!(vault_sync_project_for(Some("/tmp/x")), "");
        assert_eq!(vault_sync_project_for(Some("/tmp")), "");
        assert_eq!(vault_sync_project_for(Some("/")), "");
        assert_eq!(vault_sync_project_for(None), "");
        assert_eq!(
            vault_sync_project_for(Some("/data/Codes/hermes-lite")),
            "hermes-lite"
        );
        assert_eq!(
            vault_sync_project_for(Some("/data/Codes/performai/foo")),
            "foo"
        );
        assert_eq!(
            vault_sync_project_for(Some("/home/someone/work/MyProject")),
            "MyProject"
        );
    }

    #[test]
    fn vault_sync_due_waits_for_interval() {
        assert_eq!(vault_sync_next_due(0, 30), 0);
        assert!(vault_sync_due(0, 0, 30));
        assert_eq!(vault_sync_next_due(1_000, 30), 1_801_000);
        assert!(!vault_sync_due(1_800_999, 1_000, 30));
        assert!(vault_sync_due(1_801_000, 1_000, 30));
        assert_eq!(vault_sync_interval_minutes(&json!({})), 30);
        assert_eq!(
            vault_sync_interval_minutes(&json!({ "vaultSyncInterval": 60 })),
            60
        );
        assert_eq!(
            vault_sync_interval_minutes(&json!({ "vaultSyncInterval": 7 })),
            30
        );
    }

    #[test]
    fn vault_sync_filters_http_history_and_bookmarks() {
        assert!(vault_sync_http_url("https://example.com/a"));
        assert!(vault_sync_http_url("HTTP://EXAMPLE.COM/b"));
        assert!(!vault_sync_http_url("ftp://example.com/c"));
        assert!(!vault_sync_http_url("javascript:alert(1)"));
        assert!(!vault_sync_http_url("about:blank"));

        let rows = vec![
            VaultHistoryRow {
                url: "HTTPS://Example.com/a".into(),
                title: "A".into(),
                last_visit: 100,
                visit_count: 2,
            },
            VaultHistoryRow {
                url: "http://example.com/b".into(),
                title: "B".into(),
                last_visit: 200,
                visit_count: 1,
            },
            VaultHistoryRow {
                url: "file:///tmp/c".into(),
                title: "C".into(),
                last_visit: 300,
                visit_count: 1,
            },
        ];
        let state = json!({ "history": { "HTTPS://Example.com/a": 100 } });
        let changes = vault_sync_history_changes(&rows, &state);
        assert_eq!(changes.len(), 1);
        assert_eq!(changes[0].url, "http://example.com/b");

        let bookmarks = vec![
            VaultBookmarkRow {
                url: "https://example.com/a".into(),
                title: "A".into(),
                category: "cat".into(),
            },
            VaultBookmarkRow {
                url: "ftp://example.com/b".into(),
                title: "B".into(),
                category: "cat".into(),
            },
        ];
        let (changed, remove) =
            vault_sync_bookmark_changes(&bookmarks, &json!({ "bookmarks": {} }));
        assert_eq!(changed.len(), 1);
        assert_eq!(changed[0].url, "https://example.com/a");
        assert!(remove.is_empty());
    }

    #[test]
    fn vault_sync_bookmark_diff_detects_title_category_and_remove() {
        let state = json!({
            "bookmarks": {
                "https://a.example": "A\u{0}cat",
                "https://b.example": "B\u{0}cat",
                "https://gone.example": "G\u{0}"
            }
        });
        let rows = vec![
            VaultBookmarkRow {
                url: "https://a.example".into(),
                title: "A2".into(),
                category: "cat".into(),
            },
            VaultBookmarkRow {
                url: "https://b.example".into(),
                title: "B".into(),
                category: "cat".into(),
            },
            VaultBookmarkRow {
                url: "https://c.example".into(),
                title: "C".into(),
                category: " new ".into(),
            },
            VaultBookmarkRow {
                url: "mailto:someone@example.com".into(),
                title: "Mail".into(),
                category: "".into(),
            },
        ];
        let (changed, remove) = vault_sync_bookmark_changes(&rows, &state);
        let changed_urls: Vec<&str> = changed.iter().map(|r| r.url.as_str()).collect();
        assert_eq!(changed_urls, vec!["https://a.example", "https://c.example"]);
        assert_eq!(changed[1].category, "new");
        assert_eq!(remove, vec!["https://gone.example".to_string()]);
    }

    #[test]
    fn vault_sync_chat_signature_changes_with_messages_and_thinking() {
        let message = |role: &str, content: &str, ts: u64, thinking: Option<&str>| {
            VaultSyncMessage {
                role: role.into(),
                content: content.into(),
                timestamp_ms: ts,
                thinking: thinking.map(str::to_string),
            }
        };
        let base = VaultChat {
            id: "hermes-s".into(),
            title: "chat".into(),
            chat_time: 1,
            project: String::new(),
            model: String::new(),
            tags: Vec::new(),
            messages: vec![
                message("user", "سلام", 1_000, None),
                message("assistant", "پاسخ", 2_000, None),
            ],
        };
        let base_sig = vault_sync_chat_signature(&base, false);
        assert_eq!(base_sig, vec![2, 2_000, 4, 0]);

        let mut newer = base.clone();
        newer.messages.push(message("user", "جدید", 3_000, None));
        let newer_sig = vault_sync_chat_signature(&newer, false);
        assert_ne!(base_sig, newer_sig);
        let base_json = json!(base_sig);
        assert!(!vault_sync_chat_sig_matches(
            Some(&base_json),
            &newer_sig,
            false
        ));

        let mut with_thinking = base.clone();
        with_thinking.messages[1].thinking = Some("استدلال".into());
        let thinking_sig = vault_sync_chat_signature(&with_thinking, true);
        assert_ne!(base_sig, thinking_sig);
        assert_eq!(vault_sync_chat_signature(&with_thinking, false), base_sig);
        let mut other_thinking = with_thinking.clone();
        other_thinking.messages[1].thinking = Some("استدلال دیگر".into());
        let other_thinking_sig = vault_sync_chat_signature(&other_thinking, true);
        assert_ne!(thinking_sig, other_thinking_sig);

        // Enabling thinking must not re-send old chats whose checkpoint has no thinking yet.
        assert!(vault_sync_chat_sig_matches(
            Some(&base_json),
            &thinking_sig,
            true
        ));
        // Once a chat was synced with thinking, a reasoning-only change is seen.
        let thinking_json = json!(thinking_sig);
        assert!(!vault_sync_chat_sig_matches(
            Some(&thinking_json),
            &other_thinking_sig,
            true
        ));
    }

    #[test]
    fn vault_sync_chunks_respect_history_and_chat_limits() {
        let history: Vec<usize> = (0..1200).collect();
        let chunks = vault_sync_chunks(&history, VAULT_SYNC_HISTORY_CHUNK);
        let sizes: Vec<usize> = chunks.iter().map(|c| c.len()).collect();
        assert_eq!(sizes, vec![500, 500, 200]);
        assert!(sizes.iter().all(|&n| n <= 500));

        let removes: Vec<String> = (0..501).map(|i| format!("https://x/{i}")).collect();
        let remove_sizes: Vec<usize> = vault_sync_chunks(&removes, VAULT_SYNC_REMOVE_CHUNK)
            .iter()
            .map(|c| c.len())
            .collect();
        assert_eq!(remove_sizes, vec![500, 1]);

        let chat_chars = vec![10usize; 45];
        let batches = vault_sync_chat_batches(&chat_chars);
        let batch_sizes: Vec<usize> = batches.iter().map(|b| b.len()).collect();
        assert_eq!(batch_sizes, vec![20, 20, 5]);
        assert!(batch_sizes.iter().all(|&n| n <= 20));

        let big = vec![1_300_000usize, 1_300_000, 10];
        let batches = vault_sync_chat_batches(&big);
        for batch in &batches {
            let total: usize = batch.iter().map(|&i| big[i]).sum();
            assert!(total <= VAULT_SYNC_CHAT_MAX_CHARS);
            assert!(batch.len() <= VAULT_SYNC_CHAT_BATCH);
        }
        assert_eq!(batches, vec![vec![0], vec![1, 2]]);

        // A single chat above the per-request character cap cannot be batched safely.
        assert_eq!(
            vault_sync_chat_batches(&[3_000_000, 5]),
            vec![vec![1]]
        );
        assert!(vault_sync_chat_oversized(&[3_000_000, 5]));
        assert!(!vault_sync_chat_oversized(&[10, 20]));
    }

    #[test]
    fn vault_sync_chat_saved_zero_does_not_count_as_write() {
        let skipped = json!({ "saved": 0, "skipped": 2, "failed": [] });
        let outcome = vault_sync_chat_outcome(&skipped);
        assert!(!outcome.saved_any, "skipped chats are not writes");
        assert!(outcome.failed_ids.is_empty());

        let failed = json!({
            "saved": 0,
            "skipped": 0,
            "failed": [
                { "id": "hermes-s1", "code": "X" },
                { "id": "hermes-s2", "code": "Y" }
            ]
        });
        let outcome = vault_sync_chat_outcome(&failed);
        assert!(!outcome.saved_any, "failed chats are not writes");
        assert!(outcome.failed_ids.contains("hermes-s1"));
        assert!(outcome.failed_ids.contains("hermes-s2"));

        let saved = json!({ "saved": 1, "skipped": 0, "failed": [] });
        assert!(vault_sync_chat_outcome(&saved).saved_any);

        // A zero-write run must leave last_ok_ms / last_sent untouched.
        let mut state = json!({
            "last_attempt_ms": 10,
            "last_ok_ms": 20,
            "last_error": "",
            "last_sent": { "bookmarks": 3, "history": 4, "chats": 5 }
        });
        vault_sync_commit_success(&mut state, 999, false, 0, 0, 0);
        assert_eq!(state["last_ok_ms"], 20);
        assert_eq!(state["last_sent"]["bookmarks"], 3);
        assert_eq!(state["last_sent"]["history"], 4);
        assert_eq!(state["last_sent"]["chats"], 5);
        assert_eq!(state["last_error"], "");

        // A real write updates the timestamp and the summary counters.
        vault_sync_commit_success(&mut state, 999, true, 1, 2, 3);
        assert_eq!(state["last_ok_ms"], 999);
        assert_eq!(
            state["last_sent"],
            json!({ "bookmarks": 2, "history": 1, "chats": 3 })
        );
        assert_eq!(state["last_error"], "");
    }

    #[test]
    fn vault_sync_message_json_omits_thinking_when_disabled() {
        let plain = vault_sync_message(
            "assistant",
            Some("جواب"),
            None,
            Some(1.0),
            Some("محرمانه"),
            false,
        )
        .expect("assistant message");
        let plain_json = vault_sync_message_json(&plain);
        assert!(plain_json.get("thinking").is_none());
        let encoded = serde_json::to_string(&plain_json).unwrap();
        assert!(!encoded.contains("\"thinking\""));
        assert!(!encoded.contains("محرمانه"));
        assert_eq!(plain_json["timestamp"], 1000);

        let with_thinking = vault_sync_message(
            "assistant",
            Some("جواب"),
            None,
            Some(1.0),
            Some("محرمانه"),
            true,
        )
        .expect("assistant message");
        let with_json = vault_sync_message_json(&with_thinking);
        assert_eq!(
            with_json.get("thinking").and_then(|v| v.as_str()),
            Some("محرمانه")
        );

        let chat = VaultChat {
            id: "hermes-s".into(),
            title: "chat".into(),
            chat_time: 1,
            project: String::new(),
            model: String::new(),
            tags: Vec::new(),
            messages: vec![plain],
        };
        let chat_json = vault_sync_chat_json(&chat);
        assert!(chat_json["messages"][0].get("thinking").is_none());
        assert!(!serde_json::to_string(&chat_json).unwrap().contains("thinking"));
    }

    #[test]
    fn vault_sync_bookmark_chunks_respect_500_limit() {
        let rows: Vec<VaultBookmarkRow> = (0..1201)
            .map(|i| VaultBookmarkRow {
                url: format!("https://example.com/{i}"),
                title: format!("T{i}"),
                category: "cat".into(),
            })
            .collect();
        let (changed, remove) = vault_sync_bookmark_changes(&rows, &json!({ "bookmarks": {} }));
        assert_eq!(changed.len(), 1201);
        assert!(remove.is_empty());
        let chunks = vault_sync_chunks(&changed, VAULT_SYNC_BOOKMARK_CHUNK);
        let sizes: Vec<usize> = chunks.iter().map(|c| c.len()).collect();
        assert_eq!(sizes, vec![500, 500, 201]);
        assert!(sizes.iter().all(|&n| n <= 500));
    }

    #[test]
    fn vault_sync_builds_chats_from_state_db() {
        let dir = std::env::temp_dir().join(format!(
            "hl-vault-sync-chatdb-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let db = dir.join("state.db");
        let conn = rusqlite::Connection::open(&db).unwrap();
        conn.execute_batch(
            "CREATE TABLE sessions (id TEXT PRIMARY KEY, source TEXT NOT NULL, title TEXT,
                started_at REAL, model TEXT, cwd TEXT);
             CREATE TABLE messages (id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT,
                role TEXT, content TEXT, display_kind TEXT, timestamp REAL, reasoning TEXT);",
        )
        .unwrap();
        let insert_session = |id: &str, source: &str, title: Option<&str>, started: f64,
                              model: Option<&str>, cwd: Option<&str>| {
            conn.execute(
                "INSERT INTO sessions (id, source, title, started_at, model, cwd)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                rusqlite::params![id, source, title, started, model, cwd],
            )
            .unwrap();
        };
        let insert_message = |sid: &str, role: &str, content: &str,
                              display_kind: Option<&str>, ts: f64, reasoning: Option<&str>| {
            conn.execute(
                "INSERT INTO messages (session_id, role, content, display_kind, timestamp, reasoning)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                rusqlite::params![sid, role, content, display_kind, ts, reasoning],
            )
            .unwrap();
        };
        insert_session(
            "s1",
            "desktop",
            None,
            1000.0,
            Some("model-x"),
            Some("/data/Codes/hermes-lite"),
        );
        insert_message("s1", "user", "سلام", None, 1000.5, None);
        insert_message("s1", "assistant", "پاسخ", None, 1001.0, Some("فکر"));
        insert_message("s1", "user", "hidden", Some("hidden"), 1001.5, None);

        insert_session("s2", "telegram", Some("name"), 2000.0, None, None);
        insert_message("s2", "user", "[System: machine]", None, 2000.5, None);

        insert_session("s3", "acp", None, 3000.0, None, Some("/tmp/x"));
        insert_message(
            "s3",
            "user",
            "[STILL IN PROGRESS — restated]\nکار مهم",
            None,
            3000.5,
            None,
        );

        insert_session("s4", "cron", Some("cron"), 4000.0, None, None);
        insert_message("s4", "user", "should not be read", None, 4000.5, None);
        drop(conn);

        let chats = vault_sync_build_chats_at(&db, true);
        assert_eq!(chats.len(), 2, "only desktop/acp chats with usable messages");
        let s1 = chats.iter().find(|c| c.id == "hermes-s1").unwrap();
        assert_eq!(s1.title, "سلام");
        assert_eq!(s1.chat_time, 1_000_000);
        assert_eq!(s1.project, "hermes-lite");
        assert_eq!(s1.model, "model-x");
        assert_eq!(s1.tags, vec!["دسکتاپ".to_string()]);
        assert_eq!(s1.messages.len(), 2);
        assert_eq!(s1.messages[0].timestamp_ms, 1_000_500);
        assert_eq!(s1.messages[1].thinking.as_deref(), Some("فکر"));
        let s3 = chats.iter().find(|c| c.id == "hermes-s3").unwrap();
        assert_eq!(s3.title, "کار مهم");
        assert_eq!(s3.project, "");
        assert_eq!(s3.tags, vec!["ACP".to_string()]);
        assert_eq!(s3.chat_time, 3_000_000);
        assert!(!chats.iter().any(|c| c.id == "hermes-s2"));
        assert!(!chats.iter().any(|c| c.id == "hermes-s4"));

        let without_thinking = vault_sync_build_chats_at(&db, false);
        assert!(without_thinking
            .iter()
            .all(|c| c.messages.iter().all(|m| m.thinking.is_none())));
        drop(chats);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
