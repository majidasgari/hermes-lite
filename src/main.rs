// hermes-lite: a tiny Antigravity-style shell around `hermes acp`.
// Rust only does the plumbing: spawn ACP, pipe JSON-RPC lines to/from the web UI,
// serve config, fonts, images, file snapshots and the sidebar's session list.

use std::cell::RefCell;
use std::collections::BTreeSet;
use std::io::{BufRead, BufReader, Write};
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::rc::Rc;
use std::sync::{mpsc, Arc, Mutex};

use base64::Engine;
use gtk::gdk;
use gtk::prelude::*;
use serde_json::{json, Value};
use wry::{WebViewBuilder, WebViewBuilderExtUnix};

const ICON: &[u8] = include_bytes!("../assets/icon.png");
const HTML: &str = include_str!("../ui/index.html");
const CSS: &str = include_str!("../ui/app.css");
const APP_JS: &str = include_str!("../ui/app.js");
const MD_JS: &str = include_str!("../ui/markdown.js");

const MAX_TEXT_READ: u64 = 2 * 1024 * 1024;
const MAX_IMAGE_READ: u64 = 20 * 1024 * 1024;

fn home() -> PathBuf {
    PathBuf::from(std::env::var("HOME").unwrap_or_else(|_| "/".into()))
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

fn models_cache_path() -> PathBuf {
    home().join(".cache/hermes-lite/models.json")
}

const PRIME_PY: &str = include_str!("../scripts/prime_models.py");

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

fn save_config(cfg: &Value) {
    let path = config_path();
    if let Some(dir) = path.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    if let Ok(text) = serde_json::to_string_pretty(cfg) {
        let _ = std::fs::write(path, text);
    }
}

fn font_families() -> Vec<String> {
    fc_families(&[":", "family"])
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

/// Sessions currently running a turn, as tracked by `hermes gateway`.
fn busy_sessions() -> BTreeSet<String> {
    let mut out = BTreeSet::new();
    let path = home().join(".hermes/runtime/active_sessions.json");
    if let Ok(text) = std::fs::read_to_string(path) {
        if let Ok(v) = serde_json::from_str::<Value>(&text) {
            for e in v["entries"].as_array().into_iter().flatten() {
                for key in ["session_id", "sessionId", "id"] {
                    if let Some(s) = e[key].as_str() {
                        out.insert(s.to_string());
                    }
                }
            }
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
                CAST(COALESCE(last_activity_at, started_at) AS INTEGER), COALESCE(archived, 0)
         FROM sessions
         WHERE message_count > 0 AND hidden = 0 AND source NOT LIKE 'cron%'
         ORDER BY COALESCE(archived, 0) ASC, COALESCE(last_activity_at, started_at) DESC LIMIT 300",
    ) {
        Ok(s) => s,
        Err(_) => return json!([]),
    };
    let busy = busy_sessions();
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

fn main() {
    // GTK3's Wayland backend has no xdg-decoration, so KWin always draws its own
    // titlebar; under XWayland set_decorated(false) is honoured and ARGB visuals work.
    std::env::set_var("GDK_BACKEND", "x11");
    // WebKitGTK's DMA-BUF path renders blank on several Wayland/NVIDIA stacks.
    if std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_none() {
        std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1");
    }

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
        .replace("/*__MD__*/", MD_JS)
        .replace("/*__APP__*/", APP_JS);

    let js_tx_ui = js_tx.clone();
    let app = gtk::Application::builder().application_id("ac.najm.hermes-lite").build();
    app.connect_activate(move |app| {
        let window = gtk::ApplicationWindow::builder()
            .application(app)
            .title("Hermes")
            .default_width(1180)
            .default_height(780)
            .build();
        window.set_decorated(false);
        // Transparent ARGB surface so the HTML shell can draw its own rounded corners.
        window.set_app_paintable(true);
        if let Some(visual) = WidgetExt::screen(&window).and_then(|s| s.rgba_visual()) {
            window.set_visual(Some(&visual));
        }
        if let Some(icon) = icon_path() {
            let _ = window.set_icon_from_file(icon);
        }

        let webview: Rc<RefCell<Option<wry::WebView>>> = Rc::new(RefCell::new(None));
        let ipc_view = webview.clone();
        let child_in = child_in.clone();
        let boot_error = boot_error.clone();
        let win = window.clone();
        let js_tx_ui = js_tx_ui.clone();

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
                    "acp" => {
                        if let Some(child_in) = &child_in {
                            let line = msg["line"].as_str().unwrap_or("");
                            let mut stdin = child_in.lock().unwrap();
                            let _ = writeln!(stdin, "{}", line);
                            let _ = stdin.flush();
                        }
                    }
                    "config" => save_config(&msg["config"]),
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
                    "copy" => {
                        let text = msg["text"].as_str().unwrap_or("");
                        gtk::Clipboard::get(&gdk::SELECTION_CLIPBOARD).set_text(text);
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
                            "fonts": font_families(),
                            "monofonts": mono_font_families(),
                            "models": load_models_cache(),
                            "drafts": load_drafts(),
                            "sessions": sessions(),
                            "home": home(),
                            "error": boot_error.clone(),
                        });
                        eval(&format!("window.__boot && window.__boot({})", data));
                        start_model_primer(js_tx_ui.clone());
                    }
                    "win" => match msg["action"].as_str().unwrap_or("") {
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
                    _ => {}
                }
            })
            .build_gtk(&window)
            .expect("failed to create webview");
        *webview.borrow_mut() = Some(view);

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

        window.show_all();
        window.present();
    });

    let _ = app.run();
    if let Some(c) = child.as_mut() {
        let _ = c.kill();
    }
}
