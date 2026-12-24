//! Preview file server and viewer/font/archive helpers, ported from the Linux (GTK) branch.
//!
//! The module is self-contained: it owns the loopback HTTP file server (random port + token)
//! that streams local files, the embedded `vendor/viewer` assets (`/v/<rel>`), the office-viewer
//! font catalog (`/fonts/families`, `/fonts/face`), the markdown save endpoint (`/s`), and the
//! helpers the preview IPC commands need (viewer URLs, `video_prepare`, archive listing).
//!
//! Differences from the Linux original:
//! - the font catalog is built by parsing TTF/OTF/TTC `name`/`OS/2`/`head` tables from the
//!   Windows font folders instead of calling `fc-list` (fontconfig does not exist here);
//! - the WebKitGTK "Google Sans 18pt" Arabic-mark glyph patch is not applied (WebView2 is
//!   Chromium and renders GPOS marks correctly, so `/fonts/face` returns the raw font bytes).
//!
//! The HTTP response contract (status lines, headers, JSON payloads) is identical to the Linux
//! branch because `ui/app.js`, `vendor/viewer/viewer.js` and `scripts/viewer-office/fonts.js`
//! consume it.

use std::collections::{HashMap, HashSet};
use std::hash::{DefaultHasher, Hash, Hasher};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use serde_json::{json, Value};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

/// `CREATE_NO_WINDOW` — this app has no console, so child processes must never allocate one.
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// Spawn helper: every `Command` in this module goes through here so no child process flashes a
/// console window on Windows.
fn command<S: AsRef<std::ffi::OsStr>>(program: S) -> Command {
    let mut c = Command::new(program);
    #[cfg(windows)]
    c.creation_flags(CREATE_NO_WINDOW);
    c
}

/// User home directory (`USERPROFILE`, then `HOME`, then `C:\`), same resolution as `crate::home`.
fn home_dir() -> PathBuf {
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

// ---------- percent encoding / decoding ----------

/// Percent-encode a path or query value (space becomes `+`, like the Linux `launcher::percent_encode`).
pub fn percent_encode(s: &str) -> String {
    let mut out = String::new();
    for b in s.as_bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(*b as char);
        } else if *b == b' ' {
            out.push('+');
        } else {
            out.push_str(&format!("%{:02X}", b));
        }
    }
    out
}

/// Decode `%XX` escapes in a query value (invalid escapes are kept verbatim).
pub fn pct_decode(s: &str) -> String {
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
        if b[i] == b'+' {
            out.push(b' ');
            i += 1;
            continue;
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

// ---------- embedded viewer assets (vendor/viewer packed into viewer.tar by build.rs) ----------

/// The raw tar archive of `vendor/viewer/`, embedded at compile time.
pub const VIEWER_TAR: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/viewer.tar"));

/// Embedded viewer tar: relative path -> (offset, length) inside [`VIEWER_TAR`].
pub fn viewer_assets() -> &'static HashMap<String, (usize, usize)> {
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

/// Content-Type for an embedded viewer asset path.
pub fn viewer_mime(name: &str) -> &'static str {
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

// ---------- MIME table for local files ----------

/// Content-Type for a local file path (used by `/f`, `read_image` and the media element).
pub fn mime_for(path: &str) -> &'static str {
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
        "txt" => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

// ---------- loopback HTTP file server ----------

static FILE_SRV: OnceLock<(u16, String)> = OnceLock::new();

/// Loopback HTTP server (random port + token) that serves local files (with byte ranges) and
/// the embedded viewer assets. Started on first use, lives for the process lifetime.
/// Returns `(port, token)`; the base URL is `http://127.0.0.1:{port}`.
pub fn file_server() -> &'static (u16, String) {
    FILE_SRV.get_or_init(|| {
        let listener = std::net::TcpListener::bind(("127.0.0.1", 0)).expect("bind preview file server");
        let port = listener.local_addr().map(|a| a.port()).unwrap_or(0);
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let token = format!(
            "{:x}{:x}",
            (nanos as u64) ^ (std::process::id() as u64).wrapping_mul(0x9e3779b97f4a7c15),
            (nanos >> 64) as u64
        );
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

/// Tokenized URL for a local file on the preview file server (`/f?t=TOKEN&p=PATH`).
pub fn file_url_for(path: &str) -> String {
    let (port, tok) = file_server();
    format!("http://127.0.0.1:{port}/f?t={tok}&p={}", percent_encode(path))
}

/// Payload for the `file_url` IPC command: `{ "url": <tokenized file url>, "base": <server base> }`.
pub fn file_url_payload(path: &str) -> Value {
    let (port, _) = file_server();
    json!({
        "url": file_url_for(path),
        "base": format!("http://127.0.0.1:{port}")
    })
}

/// Write a 404 with an empty body.
fn http_404(stream: &mut std::net::TcpStream) {
    let _ = stream.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
}

/// Handle one HTTP/1.1 request on a loopback connection:
/// `GET|HEAD /v/<rel>` (viewer assets), `GET|HEAD /f?t=&p=` (local file with Range),
/// `POST /s?t=&p=` (atomic save), `GET|HEAD /fonts/families|/fonts/face?t=`.
fn handle_http(mut stream: std::net::TcpStream, token: &str) {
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
    if path_part == "/fonts/families" || path_part == "/fonts/face" {
        if q.get("t").copied().unwrap_or("") != token {
            return http_404(&mut stream);
        }
        return http_fonts(&mut stream, path_part, &q, head_only);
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

/// Atomic write for the markdown editor: temp file next to the target, keep permissions, then
/// rename over the original (the live file is never truncated on failure).
pub fn save_file(path: &str, text: &[u8]) -> Result<(), String> {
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

// ---------- system font catalog for the office viewers ----------
// Linux uses fontconfig (`fc-list`). On Windows there is no fontconfig, so the same catalog is
// built by parsing the `name`, `OS/2` and `head` tables of every TTF/OTF/TTC file in the system
// font folders. Faces are only probed with targeted seeks (table directory + 3 tables), so the
// scan stays fast even with 1000+ installed font files.

/// One installed font face: file on disk, family aliases, CSS weight (100..900) and slant.
#[derive(Clone)]
struct FcFace {
    file: String,
    families: Vec<String>,
    weight: u32,
    italic: bool,
}

fn be16(b: &[u8]) -> u16 {
    u16::from_be_bytes([b[0], b[1]])
}

fn be32(b: &[u8]) -> u32 {
    u32::from_be_bytes([b[0], b[1], b[2], b[3]])
}

fn read_at(f: &mut std::fs::File, off: u64, len: usize) -> Option<Vec<u8>> {
    if len == 0 || len > 8 * 1024 * 1024 {
        return None;
    }
    f.seek(SeekFrom::Start(off)).ok()?;
    let mut b = vec![0u8; len];
    f.read_exact(&mut b).ok()?;
    Some(b)
}

fn decode_name_bytes(platform: u16, enc: u16, data: &[u8]) -> Option<String> {
    if platform == 3 || platform == 0 {
        if data.len() < 2 {
            return None;
        }
        let units: Vec<u16> = data
            .chunks_exact(2)
            .map(|c| u16::from_be_bytes([c[0], c[1]]))
            .collect();
        Some(String::from_utf16_lossy(&units))
    } else if platform == 1 && enc == 0 {
        // Mac Roman: approximate as Latin-1 (family names are ASCII in practice).
        Some(data.iter().map(|&b| b as char).collect())
    } else {
        None
    }
}

/// Family names from an sfnt `name` table: typographic family (nameID 16) first, then the legacy
/// family (nameID 1); English (US) records are preferred, other languages are a fallback.
fn names_from_table(buf: &[u8]) -> Vec<String> {
    if buf.len() < 6 {
        return Vec::new();
    }
    let count = be16(&buf[2..4]) as usize;
    let str_off = be16(&buf[4..6]) as usize;
    let mut found: Vec<(u8, String)> = Vec::new();
    for i in 0..count {
        let r = 6 + i * 12;
        if r + 12 > buf.len() {
            break;
        }
        let platform = be16(&buf[r..r + 2]);
        let enc = be16(&buf[r + 2..r + 4]);
        let lang = be16(&buf[r + 4..r + 6]);
        let name_id = be16(&buf[r + 6..r + 8]);
        let len = be16(&buf[r + 8..r + 10]) as usize;
        let off = be16(&buf[r + 10..r + 12]) as usize;
        if name_id != 1 && name_id != 16 {
            continue;
        }
        let start = str_off + off;
        let Some(data) = buf.get(start..start + len) else {
            continue;
        };
        let Some(s) = decode_name_bytes(platform, enc, data) else {
            continue;
        };
        let s = s.trim().trim_matches('\0').trim().to_string();
        if s.is_empty() {
            continue;
        }
        let prio = match (platform, lang, name_id) {
            (3, 0x0409, 16) => 0,
            (3, 0x0409, 1) => 1,
            (1, 0, 16) => 2,
            (1, 0, 1) => 3,
            (3, _, 16) => 4,
            (3, _, 1) => 5,
            (_, _, 16) => 6,
            _ => 7,
        };
        found.push((prio, s));
    }
    found.sort_by_key(|(p, _)| *p);
    let mut out: Vec<String> = Vec::new();
    let mut seen = HashSet::new();
    for (_, s) in found {
        if seen.insert(s.to_lowercase()) {
            out.push(s);
        }
        if out.len() >= 3 {
            break;
        }
    }
    out
}

/// Parse one sfnt font at `base` inside `f` (for TTC members, the subfont offset).
fn sfnt_face_at(f: &mut std::fs::File, base: u64, file: &str) -> Option<FcFace> {
    let hdr = read_at(f, base, 12)?;
    let num_tables = be16(&hdr[4..6]) as usize;
    if num_tables == 0 || num_tables > 1024 {
        return None;
    }
    let dir = read_at(f, base + 12, num_tables * 16)?;
    let mut name_t: Option<(u64, usize)> = None;
    let mut os2_t: Option<(u64, usize)> = None;
    let mut head_t: Option<(u64, usize)> = None;
    for i in 0..num_tables {
        let e = &dir[i * 16..i * 16 + 16];
        let off = be32(&e[8..12]) as u64;
        let len = be32(&e[12..16]) as usize;
        match &e[0..4] {
            b"name" => name_t = Some((off, len)),
            b"OS/2" => os2_t = Some((off, len)),
            b"head" => head_t = Some((off, len)),
            _ => {}
        }
    }
    let (noff, nlen) = name_t?;
    if nlen < 6 || nlen > 4 * 1024 * 1024 {
        return None;
    }
    let name = read_at(f, noff, nlen)?;
    let families = names_from_table(&name);
    if families.is_empty() {
        return None;
    }
    let mut weight = 400u32;
    let mut italic = false;
    if let Some((o, l)) = os2_t {
        let want = l.min(78);
        if want >= 64 {
            if let Some(t) = read_at(f, o, want) {
                let w = be16(&t[4..6]) as u32;
                if (1..=1000).contains(&w) {
                    weight = w;
                }
                if be16(&t[62..64]) & 0x0001 != 0 {
                    italic = true;
                }
            }
        }
    }
    if let Some((o, l)) = head_t {
        if l >= 46 {
            if let Some(t) = read_at(f, o, 46) {
                if be16(&t[44..46]) & 0x0002 != 0 {
                    italic = true;
                }
            }
        }
    }
    Some(FcFace {
        file: file.to_string(),
        families,
        weight,
        italic,
    })
}

/// All faces in one font file (TTC collections yield one face per subfont).
fn faces_from_file(file: &str) -> Vec<FcFace> {
    let Ok(mut f) = std::fs::File::open(file) else {
        return Vec::new();
    };
    let Some(tag) = read_at(&mut f, 0, 4) else {
        return Vec::new();
    };
    if tag == b"ttcf" {
        let Some(hdr) = read_at(&mut f, 0, 12) else {
            return Vec::new();
        };
        let n = be32(&hdr[8..12]) as usize;
        if n == 0 || n > 512 {
            return Vec::new();
        }
        let Some(offs) = read_at(&mut f, 12, n * 4) else {
            return Vec::new();
        };
        let mut out = Vec::new();
        for i in 0..n {
            let off = be32(&offs[i * 4..i * 4 + 4]) as u64;
            if let Some(face) = sfnt_face_at(&mut f, off, file) {
                out.push(face);
            }
        }
        out
    } else if tag == [0, 1, 0, 0] || tag == *b"OTTO" || tag == *b"true" || tag == *b"typ1" {
        sfnt_face_at(&mut f, 0, file).into_iter().collect()
    } else {
        Vec::new()
    }
}

/// System font folders: `%WINDIR%/Fonts` plus the per-user `%LOCALAPPDATA%/Microsoft/Windows/Fonts`.
fn font_dirs() -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    let windir = std::env::var("WINDIR")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| "C:\\Windows".into());
    dirs.push(PathBuf::from(windir).join("Fonts"));
    if let Ok(l) = std::env::var("LOCALAPPDATA") {
        if !l.trim().is_empty() {
            dirs.push(PathBuf::from(l).join("Microsoft").join("Windows").join("Fonts"));
        }
    }
    dirs
}

/// Scan the system font folders into a face catalog (same content `fc-list` gives on Linux).
fn scan_system_fonts() -> Vec<FcFace> {
    let mut faces: Vec<FcFace> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();
    for dir in font_dirs() {
        let Ok(rd) = std::fs::read_dir(&dir) else {
            continue;
        };
        let mut paths: Vec<PathBuf> = rd.flatten().map(|e| e.path()).collect();
        paths.sort();
        for p in paths {
            let lower = p.to_string_lossy().to_lowercase();
            if !(lower.ends_with(".ttf") || lower.ends_with(".otf") || lower.ends_with(".ttc")) {
                continue;
            }
            let file = p.to_string_lossy().into_owned();
            for face in faces_from_file(&file) {
                let first = face.families.first().cloned().unwrap_or_default().to_lowercase();
                let key = format!("{}|{}|{}|{}", face.file.to_lowercase(), face.weight, face.italic, first);
                if seen.insert(key) {
                    faces.push(face);
                }
            }
        }
    }
    faces
}

/// Cached system font catalog (re-scanned at most every 30 s, mirroring the Linux cache).
fn font_catalog() -> Vec<FcFace> {
    static CACHE: OnceLock<Mutex<(Instant, Vec<FcFace>)>> = OnceLock::new();
    let m = CACHE.get_or_init(|| Mutex::new((Instant::now(), Vec::new())));
    let mut g = m.lock().unwrap();
    if !g.1.is_empty() && g.0.elapsed() < Duration::from_secs(30) {
        return g.1.clone();
    }
    let out = scan_system_fonts();
    *g = (Instant::now(), out.clone());
    out
}

/// Sorted, case-insensitively deduplicated family names for the `/fonts/families` endpoint.
fn font_family_list(faces: &[FcFace]) -> Vec<String> {
    let mut names: Vec<String> = Vec::new();
    let mut seen = HashSet::new();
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

/// Family names installed on this machine (what `/fonts/families` returns, sorted).
pub fn viewer_font_families() -> Vec<String> {
    font_family_list(&font_catalog())
}

/// Best matching face for a family/weight/italic request: returns `(content_type, raw_bytes)`.
/// This is what `/fonts/face` serves to the office viewers.
pub fn viewer_font_face(family: &str, weight: u32, italic: bool) -> Option<(String, Vec<u8>)> {
    let faces = font_catalog();
    let face = pick_fc_face(&faces, family, weight, italic)?;
    let bytes = std::fs::read(&face.file).ok()?;
    Some((font_content_type(&face.file).to_string(), bytes))
}

/// `/fonts/families` (JSON array of family names) and `/fonts/face` (raw font bytes), both
/// token-checked by the caller.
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
    let Ok(bytes) = std::fs::read(&face.file) else {
        return http_404(stream);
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

// ---------- video_prepare: remux/transcode video the WebView cannot demux ----------

/// Prepare a video the WebView cannot demux/decode: remux the streams into MP4 (fast, lossless)
/// or transcode to H.264/AAC when copying fails. Cached per path+size+mtime.
/// Returns `{ "ok": true, "url": <file server url> }` or `{ "ok": false, "error": "ffmpeg failed" }`.
pub fn video_prepare(path: &str) -> Value {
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
    let dir = home_dir().join(".cache/hermes-lite/video-cache");
    let _ = std::fs::create_dir_all(&dir);
    let out = dir.join(format!("{key}.mp4"));
    if !out.exists() {
        let tmp = dir.join(format!("{key}.part.mp4"));
        let _ = std::fs::remove_file(&tmp);
        let run = |args: &[&str]| {
            command("ffmpeg")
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

// ---------- archive listing (7z -slt) ----------

const ARCHIVE_PREVIEW_MAX: usize = 500;

/// Parse `7z l -slt` output into the archive preview payload used by the `file_archive` IPC
/// command: `{ ok, format, entries: [{name,size,dir}], count, capped, error }`.
fn parse_archive_listing(text: &str, path: &str, ok: bool) -> Value {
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
    let base = path.rsplit(['/', '\\']).next().unwrap_or("");
    entries.retain(|(name, _, _)| name != base && name != path);
    let count = entries.len();
    let capped = count > ARCHIVE_PREVIEW_MAX;
    let list: Vec<Value> = entries
        .into_iter()
        .take(ARCHIVE_PREVIEW_MAX)
        .map(|(name, size, dir)| json!({ "name": name, "size": size, "dir": dir }))
        .collect();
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

/// Archive preview: list the members with the system `7z` (or `7za`), capped like the preview
/// panel. Blocking: callers run it on a worker thread.
pub fn list_archive(path: &str) -> Value {
    let out = command("7z")
        .args(["l", "-slt", "-p-", "--", path])
        .output()
        .or_else(|_| command("7za").args(["l", "-slt", "-p-", "--", path]).output());
    let out = match out {
        Ok(o) => o,
        Err(_) => return json!({ "ok": false, "error": "7z is not installed" }),
    };
    let text = String::from_utf8_lossy(&out.stdout);
    parse_archive_listing(&text, path, out.status.success())
}

// ---------- PDF / viewer URL helpers ----------

/// True for PDF MIME types (parameters such as `; charset=binary` are ignored).
pub fn is_pdf_mime(mime: &str) -> bool {
    let m = mime.split(';').next().unwrap_or("").trim().to_ascii_lowercase();
    matches!(m.as_str(), "application/pdf" | "application/x-pdf" | "application/acrobat")
}

/// Cache path for a web PDF downloaded into the local PDF viewer (one file per URL+timestamp).
pub fn web_pdf_cache_path(url: &str) -> PathBuf {
    let dir = home_dir().join(".cache/hermes-lite/web-pdfs");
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

/// Display title for a web PDF: last URL path segment, percent-decoded.
pub fn pdf_title_from_url(url: &str) -> String {
    let no_q = url.split('?').next().unwrap_or(url).split('#').next().unwrap_or(url);
    let last = no_q.rsplit('/').next().unwrap_or("document.pdf");
    let dec = pct_decode(last);
    if dec.trim().is_empty() {
        "document.pdf".into()
    } else {
        dec
    }
}

/// Viewer kind for a path, mirroring `ui/app.js` (`FILE_*_RE`): `"pdf"`, `"epub"`, `"md"`,
/// `"docx"`, `"pptx"` or `"xlsx"` for the kinds that open in `/v/viewer.html`; `None` otherwise
/// (images, media and archives are handled directly by the UI via `file_url_for`/`list_archive`).
pub fn viewer_kind_for_path(path: &str) -> Option<&'static str> {
    let lower = path.to_ascii_lowercase();
    let ext = lower.rsplit('.').next().unwrap_or("");
    match ext {
        "pdf" => Some("pdf"),
        "epub" => Some("epub"),
        "md" | "markdown" | "mdx" => Some("md"),
        "docx" => Some("docx"),
        "pptx" => Some("pptx"),
        "xlsx" => Some("xlsx"),
        _ => None,
    }
}

fn zoom_str(zoom: f64) -> String {
    if !zoom.is_finite() || zoom <= 0.0 {
        "1".to_string()
    } else if zoom.fract() == 0.0 {
        format!("{}", zoom as i64)
    } else {
        format!("{zoom}")
    }
}

/// Build the `/v/viewer.html` URL for any viewer kind (pdf/epub/md/docx/pptx/xlsx), with the same
/// query contract the UI uses: `?k=KIND&u=FILE_URL&theme=dark|light&lang=fa|en&z=ZOOM`.
pub fn build_viewer_url(kind: &str, file_url: &str, dark: bool, lang: &str, zoom: f64) -> String {
    let (port, _) = file_server();
    let theme = if dark { "dark" } else { "light" };
    let l = if lang == "fa" { "fa" } else { "en" };
    format!(
        "http://127.0.0.1:{port}/v/viewer.html?k={}&u={}&theme={theme}&lang={l}&z={}",
        percent_encode(kind),
        percent_encode(file_url),
        zoom_str(zoom)
    )
}

/// Build the full viewer URL for a local file from its path (`None` when no viewer handles it).
pub fn viewer_url_for_path(path: &str, dark: bool, lang: &str, zoom: f64) -> Option<String> {
    let kind = viewer_kind_for_path(path)?;
    Some(build_viewer_url(kind, &file_url_for(path), dark, lang, zoom))
}

/// Same as the Linux branch's `build_pdf_viewer_url`: PDF viewer URL for a cached local PDF
/// (`k=pdf` with `z=1`).
pub fn build_pdf_viewer_url(local_pdf_path: &Path, dark: bool, lang: &str) -> String {
    build_viewer_url("pdf", &file_url_for(&local_pdf_path.to_string_lossy()), dark, lang, 1.0)
}

// ---------- tests ----------

#[cfg(test)]
mod tests {
    use super::*;

    /// Temp dir for tests: `%LOCALAPPDATA%/Temp` on Windows (MSYS `$TEMP` may be `/tmp`, which the
    /// native process cannot resolve), falling back to `std::env::temp_dir()`.
    fn test_tmp_dir() -> PathBuf {
        if let Ok(l) = std::env::var("LOCALAPPDATA") {
            if !l.trim().is_empty() {
                let d = PathBuf::from(l).join("Temp");
                if std::fs::create_dir_all(&d).is_ok() {
                    return d;
                }
            }
        }
        let d = std::env::temp_dir();
        let _ = std::fs::create_dir_all(&d);
        d
    }

    #[test]
    fn pct_decode_expands_escapes() {
        assert_eq!(pct_decode("a%20b%2Fc"), "a b/c");
        assert_eq!(pct_decode("plain"), "plain");
        assert_eq!(pct_decode("a+b"), "a b");
        assert_eq!(pct_decode("%ZZ"), "%ZZ");
        assert_eq!(
            pct_decode(&percent_encode(r"C:\Users\x y\file name.md")),
            r"C:\Users\x y\file name.md"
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
        let (port, tok) = file_server();
        let path = test_tmp_dir().join(format!("hl-viewer-test-{}.txt", std::process::id()));
        std::fs::write(&path, b"0123456789").unwrap();
        let url = file_url_for(&path.to_string_lossy());
        assert!(url.contains(&format!("127.0.0.1:{port}/f?t={tok}&")), "{url}");
        let mut s = std::net::TcpStream::connect(("127.0.0.1", *port)).unwrap();
        let req = format!(
            "GET /f?t={tok}&p={} HTTP/1.1\r\nHost: x\r\nRange: bytes=2-4\r\n\r\n",
            percent_encode(&path.to_string_lossy())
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
        s3.write_all(
            format!(
                "GET /f?t=nope&p={} HTTP/1.1\r\nHost: x\r\n\r\n",
                percent_encode(&path.to_string_lossy())
            )
            .as_bytes(),
        )
        .unwrap();
        let mut denied = String::new();
        s3.read_to_string(&mut denied).unwrap();
        assert!(denied.starts_with("HTTP/1.1 404"), "{denied}");
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn file_server_save_posts_markdown_atomically() {
        let (port, tok) = file_server();
        let path = test_tmp_dir().join(format!("hl-save-test-{}.md", std::process::id()));
        std::fs::write(&path, b"old").unwrap();
        let body = "# سلام\nedited";
        let mut s = std::net::TcpStream::connect(("127.0.0.1", *port)).unwrap();
        let req = format!(
            "POST /s?t={tok}&p={} HTTP/1.1\r\nHost: x\r\nContent-Length: {}\r\n\r\n{}",
            percent_encode(&path.to_string_lossy()),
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
            percent_encode(&path.to_string_lossy())
        );
        s2.write_all(req2.as_bytes()).unwrap();
        let mut denied = String::new();
        s2.read_to_string(&mut denied).unwrap();
        assert!(denied.starts_with("HTTP/1.1 404"), "{denied}");
        assert_eq!(std::fs::read_to_string(&path).unwrap(), body);
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn archive_listing_parses_7z_slt_output() {
        let sample = "7-Zip [64] 16.02 : Copyright (c) 1999-2016 Igor Pavlov : 2016-05-21\n\n\
Listing archive: C:\\tmp\\box.zip\n\n--\nPath = C:\\tmp\\box.zip\nType = zip\nPhysical Size = 123\n\n----------\nPath = a.txt\nSize = 5\n\nPath = sub\nFolder = +\nSize = 0\n\nPath = sub/b.txt\nSize = 7\n";
        let v = parse_archive_listing(sample, "C:\\tmp\\box.zip", true);
        assert_eq!(v["ok"], json!(true), "{v}");
        assert_eq!(v["format"], json!("zip"));
        let entries = v["entries"].as_array().unwrap();
        let names: Vec<&str> = entries.iter().map(|e| e["name"].as_str().unwrap()).collect();
        assert_eq!(names, vec!["a.txt", "sub", "sub/b.txt"], "{names:?}");
        assert_eq!(entries[0]["size"], json!(5));
        assert_eq!(entries[0]["dir"], json!(false));
        assert_eq!(entries[1]["dir"], json!(true));
        assert_eq!(entries[2]["size"], json!(7));
        assert_eq!(v["count"], json!(3));
        assert_eq!(v["capped"], json!(false));
        assert_eq!(v["error"], json!(""));
        let bad = parse_archive_listing("Type = 7z\nPath = x.7z\n\nERROR: Data Error\n", "x.7z", false);
        assert_eq!(bad["ok"], json!(false));
        assert_eq!(bad["error"], json!("ERROR: Data Error"));
    }

    #[test]
    fn archive_listing_reads_zip_members() {
        if command("7z").arg("-h").output().is_err() && command("7za").arg("-h").output().is_err() {
            return;
        }
        let dir = test_tmp_dir().join(format!("hl-arch-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("sub")).unwrap();
        std::fs::write(dir.join("a.txt"), b"hello").unwrap();
        std::fs::write(dir.join("sub/b.txt"), b"world!!").unwrap();
        let zip = dir.join("box.zip");
        let st = command("7z")
            .args(["a", "-tzip", "-bsp0"])
            .arg(&zip)
            .arg("a.txt")
            .arg("sub")
            .current_dir(&dir)
            .status()
            .unwrap();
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
    fn font_table_parser_reads_bundled_carlito() {
        let base = Path::new(env!("CARGO_MANIFEST_DIR")).join("vendor/viewer/office/assets");
        let reg = faces_from_file(&base.join("Carlito-Regular.ttf").to_string_lossy());
        assert_eq!(reg.len(), 1);
        assert_eq!(reg[0].families[0], "Carlito");
        assert_eq!(reg[0].weight, 400);
        assert!(!reg[0].italic);
        let bold = faces_from_file(&base.join("Carlito-Bold.ttf").to_string_lossy());
        assert_eq!(bold.len(), 1);
        assert_eq!(bold[0].weight, 700);
        assert!(!bold[0].italic);
        let it = faces_from_file(&base.join("Carlito-Italic.ttf").to_string_lossy());
        assert_eq!(it.len(), 1);
        assert_eq!(it[0].weight, 400);
        assert!(it[0].italic);
        assert_eq!(font_content_type("x.ttf"), "font/ttf");
        assert_eq!(font_content_type("x.otf"), "font/otf");
        assert_eq!(font_content_type("x.ttc"), "font/collection");
    }

    #[test]
    fn font_catalog_filters_and_picks_by_weight_and_slant() {
        let faces = vec![
            FcFace { file: "a.ttf".into(), families: vec!["Alpha".into(), "Alpha Alt".into()], weight: 400, italic: false },
            FcFace { file: "b.ttf".into(), families: vec!["Alpha".into()], weight: 700, italic: false },
            FcFace { file: "c.ttf".into(), families: vec!["Alpha".into()], weight: 400, italic: true },
            FcFace { file: "d.ttf".into(), families: vec!["Beta".into()], weight: 400, italic: false },
        ];
        assert_eq!(font_family_list(&faces), vec!["Alpha", "Beta"]);
        assert_eq!(pick_fc_face(&faces, "alpha", 700, false).unwrap().file, "b.ttf");
        assert_eq!(pick_fc_face(&faces, "ALPHA", 400, true).unwrap().file, "c.ttf");
        assert_eq!(pick_fc_face(&faces, "alpha alt", 500, false).unwrap().file, "a.ttf");
        assert!(pick_fc_face(&faces, "missing", 400, false).is_none());
        assert!(pick_fc_face(&faces, "  ", 400, false).is_none());
    }

    #[test]
    fn font_endpoints_serve_catalog_and_face_bytes() {
        let families = viewer_font_families();
        if families.is_empty() {
            return; // no mounted font dirs on this machine
        }
        assert!(families.iter().any(|f| !f.is_empty()));
        // sorted case-insensitively, unique
        let lower: Vec<String> = families.iter().map(|f| f.to_lowercase()).collect();
        let mut sorted = lower.clone();
        sorted.sort();
        sorted.dedup();
        assert_eq!(lower, sorted);
        let (face_ct, bytes) = viewer_font_face(&families[0], 400, false).expect("face for first family");
        assert!(face_ct.starts_with("font/"));
        assert!(bytes.len() > 1000);
        let (port, tok) = file_server();
        let mut s = std::net::TcpStream::connect(("127.0.0.1", *port)).unwrap();
        s.write_all(format!("GET /fonts/families?t={tok} HTTP/1.1\r\nHost: x\r\n\r\n").as_bytes()).unwrap();
        let mut reply = String::new();
        s.read_to_string(&mut reply).unwrap();
        assert!(reply.starts_with("HTTP/1.1 200"), "{}", &reply[..reply.len().min(200)]);
        let body = reply.split("\r\n\r\n").nth(1).unwrap_or("");
        let list: Vec<String> = serde_json::from_str(body).expect("families JSON array");
        assert_eq!(list, families);
        let mut s2 = std::net::TcpStream::connect(("127.0.0.1", *port)).unwrap();
        s2.write_all(
            format!(
                "GET /fonts/face?t={tok}&family={}&weight=400&style=normal HTTP/1.1\r\nHost: x\r\n\r\n",
                percent_encode(&families[0])
            )
            .as_bytes(),
        )
        .unwrap();
        let mut hdr = [0u8; 256];
        let n = s2.read(&mut hdr).unwrap();
        let hs = String::from_utf8_lossy(&hdr[..n]);
        assert!(hs.starts_with("HTTP/1.1 200"), "{hs}");
        assert!(hs.contains("Content-Type: font/"), "{hs}");
        // token is enforced on both font routes
        let mut s3 = std::net::TcpStream::connect(("127.0.0.1", *port)).unwrap();
        s3.write_all(b"GET /fonts/families?t=bad HTTP/1.1\r\nHost: x\r\n\r\n").unwrap();
        let mut denied = String::new();
        s3.read_to_string(&mut denied).unwrap();
        assert!(denied.starts_with("HTTP/1.1 404"), "{denied}");
    }

    #[test]
    fn video_prepare_makes_a_playable_mp4() {
        if command("ffmpeg").arg("-version").output().map(|o| !o.status.success()).unwrap_or(true) {
            return;
        }
        let dir = test_tmp_dir().join(format!("hl-video-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let src = dir.join("in.mkv");
        let made = command("ffmpeg")
            .args(["-y", "-v", "error", "-f", "lavfi", "-i", "testsrc=size=160x120:rate=10", "-t", "0.4"])
            .args(["-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p"])
            .arg(&src)
            .status()
            .map(|s| s.success())
            .unwrap_or(false);
        if !made {
            return; // ffmpeg without libx264 on this machine
        }
        let v = video_prepare(&src.to_string_lossy());
        assert_eq!(v["ok"], json!(true), "{v}");
        let url = v["url"].as_str().unwrap();
        let (port, tok) = file_server();
        assert!(url.starts_with(&format!("http://127.0.0.1:{port}/f?t={tok}&")), "{url}");
        // second call reuses the cache entry
        let again = video_prepare(&src.to_string_lossy());
        assert_eq!(again["url"], v["url"]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn pdf_and_viewer_url_helpers() {
        assert!(is_pdf_mime("application/pdf"));
        assert!(is_pdf_mime("Application/PDF; charset=binary"));
        assert!(is_pdf_mime("application/x-pdf"));
        assert!(is_pdf_mime("application/acrobat"));
        assert!(!is_pdf_mime("text/html"));
        assert!(!is_pdf_mime(""));
        assert_eq!(pdf_title_from_url("https://x.test/a/My%20Doc.pdf?x=1#p"), "My Doc.pdf");
        assert_eq!(pdf_title_from_url("https://x.test/"), "document.pdf");
        let cache = web_pdf_cache_path("https://x.test/a.pdf");
        assert!(cache.extension().map(|e| e == "pdf").unwrap_or(false), "{}", cache.display());
        assert!(cache.to_string_lossy().replace('\\', "/").contains(".cache/hermes-lite/web-pdfs/"));
        assert_eq!(viewer_kind_for_path("a/b/Report.PDF"), Some("pdf"));
        assert_eq!(viewer_kind_for_path("book.epub"), Some("epub"));
        assert_eq!(viewer_kind_for_path("notes.markdown"), Some("md"));
        assert_eq!(viewer_kind_for_path("slides.pptx"), Some("pptx"));
        assert_eq!(viewer_kind_for_path("sheet.xlsx"), Some("xlsx"));
        assert_eq!(viewer_kind_for_path("doc.docx"), Some("docx"));
        assert_eq!(viewer_kind_for_path("movie.mkv"), None);
        assert_eq!(viewer_kind_for_path("box.zip"), None);
        let (port, tok) = file_server();
        let pdf = test_tmp_dir().join(format!("hl-url-test-{}.pdf", std::process::id()));
        let url = build_pdf_viewer_url(&pdf, true, "fa");
        assert!(url.starts_with(&format!("http://127.0.0.1:{port}/v/viewer.html?k=pdf&u=")), "{url}");
        let encoded = format!("u=http%3A%2F%2F127.0.0.1%3A{port}%2Ff%3Ft%3D{tok}%26p%3D");
        assert!(url.contains(&encoded), "{url}"); // file url is encoded inside u=
        assert!(url.ends_with("&theme=dark&lang=fa&z=1"), "{url}");
        let u = viewer_url_for_path("C:/tmp/book.epub", false, "en", 1.25).unwrap();
        assert!(u.contains("k=epub"), "{u}");
        assert!(u.ends_with("&theme=light&lang=en&z=1.25"), "{u}");
        let payload = file_url_payload("C:/tmp/x.txt");
        assert_eq!(payload["base"], json!(format!("http://127.0.0.1:{port}")));
        assert!(payload["url"].as_str().unwrap().contains(&format!("t={tok}&p=")));
    }
}
