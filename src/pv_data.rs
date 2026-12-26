//! Browser data stores ported from main: downloads list, user scripts/styles, saved
//! credentials, favicon cache, per-host page zoom, saved tab session and closed-tab stack.
//! Everything is JSON on disk under the same paths main uses, so a profile can move between
//! the Linux and Windows builds.

use std::cell::RefCell;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};

use serde_json::{json, Value};

use crate::home;

pub const DOWNLOADS_MAX: usize = 100;
pub const CLOSED_TABS_MAX: usize = 20;

/// Chrome's page zoom ladder (factor 1.0 = 100%).
pub const PAGE_ZOOMS: [f64; 17] = [
    0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1.0, 1.1, 1.25, 1.5, 1.75, 2.0, 2.5, 3.0, 4.0, 5.0,
];

/// Config `savedSession` mirror (runtime flag, persisted in config.json).
pub static SAVE_SESSION_ENABLED: AtomicBool = AtomicBool::new(true);

// ---------- downloads ----------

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

pub fn downloads_load() -> Vec<Value> {
    let entries = std::fs::read_to_string(downloads_path())
        .ok()
        .and_then(|s| serde_json::from_str::<Vec<Value>>(&s).ok())
        .unwrap_or_default();
    downloads_normalize_loaded(entries)
}

pub fn downloads_save(entries: &[Value]) {
    let p = downloads_path();
    if let Some(dir) = p.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    if let Ok(s) = serde_json::to_string(entries) {
        let tmp = p.with_extension("json.tmp");
        if std::fs::write(&tmp, s).is_ok() {
            let _ = std::fs::rename(tmp, p);
        }
    }
}

pub fn downloads_insert(entries: &mut Vec<Value>, entry: Value) {
    entries.insert(0, entry);
    entries.truncate(DOWNLOADS_MAX);
}

pub fn downloads_clear_finished(entries: &mut Vec<Value>) {
    entries.retain(|e| e["state"].as_str() == Some("active"));
}

// ---------- user scripts / styles ----------

fn userscripts_path() -> PathBuf {
    home().join(".config/hermes-lite/userscripts.json")
}

pub fn userscripts_load() -> Vec<Value> {
    std::fs::read_to_string(userscripts_path())
        .ok()
        .and_then(|s| serde_json::from_str::<Vec<Value>>(&s).ok())
        .unwrap_or_default()
}

pub fn userscripts_save(entries: &[Value]) {
    let p = userscripts_path();
    if let Some(dir) = p.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    if let Ok(s) = serde_json::to_string_pretty(entries) {
        let tmp = p.with_extension("json.tmp");
        if std::fs::write(&tmp, s).is_ok() {
            let _ = std::fs::rename(tmp, p);
        }
    }
}

pub fn glob_match(pattern: &str, text: &str) -> bool {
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
    while pi < p.len() && p[pi] == '*' {
        pi += 1;
    }
    pi == p.len()
}

pub fn userscript_matches_url(pattern: &str, url: &str) -> bool {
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
        let host = crate::url_host(&u);
        if pat.contains('*') {
            glob_match(&pat, &host)
        } else {
            host == pat || host.ends_with(&format!(".{pat}"))
        }
    }
}

pub fn persian_web_font_css(font_family: &str) -> String {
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

pub fn force_dark_css() -> String {
    "html {\n\
       filter: invert(0.92) hue-rotate(180deg) !important;\n\
       background: #111 !important;\n\
       color-scheme: dark !important;\n\
     }\n\
     img, video, picture, canvas, iframe, [style*=\"background-image\"] {\n\
       filter: invert(1) hue-rotate(180deg) !important;\n\
     }".into()
}

pub fn new_ctx_nonce(tab_id: u64) -> String {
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

// ---------- saved credentials ----------

fn passwords_path() -> PathBuf {
    home().join(".local/share/hermes-lite/passwords.json")
}

static PASSWORDS_CACHE: OnceLock<Mutex<Option<Vec<Value>>>> = OnceLock::new();

/// Windows port stores saved logins as `passwords.json` (owner-only, plaintext) — the Linux
/// build encrypts them with gpg + keyring, which does not exist here.
pub fn passwords_is_encrypted() -> bool {
    false
}

pub fn passwords_load() -> Vec<Value> {
    let cache = PASSWORDS_CACHE.get_or_init(|| Mutex::new(None));
    if let Some(cached) = cache.lock().unwrap().as_ref() {
        return cached.clone();
    }
    let entries = std::fs::read_to_string(passwords_path())
        .ok()
        .and_then(|s| serde_json::from_str::<Vec<Value>>(&s).ok())
        .unwrap_or_default();
    *cache.lock().unwrap() = Some(entries.clone());
    entries
}

pub fn passwords_save(entries: &[Value]) {
    let cache = PASSWORDS_CACHE.get_or_init(|| Mutex::new(None));
    *cache.lock().unwrap() = Some(entries.to_vec());
    let Ok(s) = serde_json::to_string(entries) else { return };
    let p = passwords_path();
    if let Some(dir) = p.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    let tmp = p.with_extension("json.tmp");
    if std::fs::write(&tmp, s).is_ok() {
        let _ = std::fs::rename(tmp, p);
    }
}

pub fn passwords_match_all(entries: &[Value], host: &str) -> Vec<Value> {
    entries.iter().filter(|e| e["host"].as_str() == Some(host)).cloned().collect()
}

pub fn passwords_upsert(entries: &mut Vec<Value>, host: &str, username: &str, password: &str) {
    entries.retain(|e| !(e["host"].as_str() == Some(host) && e["username"].as_str() == Some(username)));
    let ts = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    entries.insert(0, json!({ "host": host, "username": username, "password": password, "ts": ts }));
}

pub fn passwords_remove(entries: &mut Vec<Value>, host: &str, username: &str) -> bool {
    let before = entries.len();
    entries.retain(|e| !(e["host"].as_str() == Some(host) && e["username"].as_str() == Some(username)));
    entries.len() != before
}

/// Credentials as the chat UI may see them: never the passwords themselves.
pub fn passwords_public(entries: &[Value]) -> Vec<Value> {
    let favs = favicons_load();
    entries
        .iter()
        .map(|e| {
            let host = e["host"].as_str().unwrap_or("");
            json!({
                "host": e["host"], "username": e["username"],
                "favicon": favs.get(host).cloned().unwrap_or_default(),
            })
        })
        .collect()
}

/// Password for an exact host+username pair (only for the reveal/copy commands).
pub fn cred_password(host: &str, username: &str) -> Option<String> {
    passwords_load()
        .into_iter()
        .find(|e| e["host"].as_str() == Some(host) && e["username"].as_str() == Some(username))
        .and_then(|e| e["password"].as_str().map(String::from))
}

// ---------- favicons ----------

fn favicons_path() -> PathBuf {
    home().join(".local/share/hermes-lite/favicons.json")
}

/// Per-host favicon PNG data URLs so the history panel can draw icons for hosts visited in
/// earlier sessions.
pub fn favicons_load() -> HashMap<String, String> {
    std::fs::read_to_string(favicons_path())
        .ok()
        .and_then(|s| serde_json::from_str::<HashMap<String, String>>(&s).ok())
        .unwrap_or_default()
}

pub fn favicons_save(map: &HashMap<String, String>) {
    let p = favicons_path();
    if let Some(dir) = p.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    if let Ok(s) = serde_json::to_string(map) {
        let tmp = p.with_extension("json.tmp");
        if std::fs::write(&tmp, s).is_ok() {
            let _ = std::fs::rename(tmp, p);
        }
    }
}

pub fn favicon_store(url: &str, data: &str) {
    let host = crate::url_host(url);
    if host.is_empty() || data.is_empty() {
        return;
    }
    let mut m = favicons_load();
    if m.get(&host).map(String::as_str) == Some(data) {
        return;
    }
    m.insert(host, data.to_string());
    favicons_save(&m);
}

/// Cached favicon for a URL's host (lowercase, `www.` stripped) from the on-disk map.
pub fn favicon_for(map: &HashMap<String, String>, url: &str) -> String {
    let host = crate::url_host(url);
    if host.is_empty() {
        return String::new();
    }
    map.get(&host).cloned().unwrap_or_default()
}

// ---------- per-host page zoom ----------

fn pagezoom_path() -> PathBuf {
    home().join(".local/share/hermes-lite/pagezoom.json")
}

pub fn pagezoom_load() -> HashMap<String, f64> {
    std::fs::read_to_string(pagezoom_path())
        .ok()
        .and_then(|s| serde_json::from_str::<HashMap<String, f64>>(&s).ok())
        .unwrap_or_default()
}

pub fn pagezoom_save(map: &HashMap<String, f64>) {
    let p = pagezoom_path();
    if let Some(dir) = p.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    if let Ok(s) = serde_json::to_string(map) {
        let tmp = p.with_extension("json.tmp");
        if std::fs::write(&tmp, s).is_ok() {
            let _ = std::fs::rename(tmp, p);
        }
    }
}

pub fn pagezoom_for(map: &HashMap<String, f64>, url: &str) -> f64 {
    let host = crate::url_host(url);
    if host.is_empty() {
        return 1.0;
    }
    map.get(&host).copied().filter(|z| z.is_finite()).unwrap_or(1.0).clamp(0.25, 5.0)
}

pub fn zoom_step(cur: f64, dir: i32) -> f64 {
    let cur = cur.clamp(*PAGE_ZOOMS.first().unwrap(), *PAGE_ZOOMS.last().unwrap());
    if dir > 0 {
        PAGE_ZOOMS.iter().copied().find(|&l| l > cur + 1e-6).unwrap_or(*PAGE_ZOOMS.last().unwrap())
    } else if dir < 0 {
        PAGE_ZOOMS.iter().rev().copied().find(|&l| l < cur - 1e-6).unwrap_or(*PAGE_ZOOMS.first().unwrap())
    } else {
        1.0
    }
}

// ---------- saved tab session / closed tabs / thumbnails ----------

pub fn preview_session_path() -> PathBuf {
    home().join(".local/share/hermes-lite/session.json")
}

pub fn session_load() -> Option<Value> {
    std::fs::read_to_string(preview_session_path())
        .ok()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok())
}

pub fn session_save(v: &Value) {
    let p = preview_session_path();
    if let Some(dir) = p.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    if let Ok(s) = serde_json::to_string(v) {
        let tmp = p.with_extension("json.tmp");
        if std::fs::write(&tmp, s).is_ok() {
            let _ = std::fs::rename(tmp, p);
        }
    }
}

pub fn closed_tabs_push(stack: &mut Vec<(String, String, u64)>, kind: &str, url: &str, container: u64) {
    stack.push((kind.to_string(), url.to_string(), container));
    if stack.len() > CLOSED_TABS_MAX {
        let drop_n = stack.len() - CLOSED_TABS_MAX;
        stack.drain(0..drop_n);
    }
}

pub fn thumb_path(url: &str) -> PathBuf {
    let mut h: u64 = 0xcbf29ce484222325;
    for b in url.bytes() {
        h ^= b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    home().join(format!(".local/share/hermes-lite/thumbs/{:016x}.png", h))
}

/// Small counters shared by the browser state and the timers that drive downloads.
#[derive(Clone)]
pub struct DlCounters {
    pub active: RefCell<std::collections::HashSet<u64>>,
    pub next_id: RefCell<u64>,
}
