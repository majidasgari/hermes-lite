//! OS integration for the launcher and global shortcuts.
//! Linux uses XDG .desktop entries, the GTK icon theme and KDE's KGlobalAccel
//! over D-Bus (through gdbus, like the rest of the app's helpers).
//! Windows/macOS hooks belong behind `#[cfg(target_os = ...)]` next to these.

use std::collections::HashMap;
use std::io::{BufRead, BufReader};
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::Duration;

use base64::Engine;
use gtk::prelude::*;

#[derive(Clone, Debug)]
pub struct DesktopApp {
    pub id: String,
    pub name: String,
    pub name_fold: String,
    pub generic: String,
    pub comment: String,
    pub icon: String,
    pub exec: String,
    pub workdir: String,
    pub path: String,
    pub terminal: bool,
    pub hay: String,
}

fn home() -> PathBuf {
    PathBuf::from(std::env::var("HOME").unwrap_or_else(|_| "/".into()))
}

/// Lower-case + fold the Persian/Arabic letters that look identical and turn
/// zero-width marks into spaces, so search matches what the user can type.
pub fn fold_text(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for ch in text.chars() {
        let c = match ch {
            'ي' | 'ى' => 'ی',
            'ك' => 'ک',
            'ۀ' => 'ه',
            '\u{0623}' | '\u{0625}' => 'ا',
            '\u{200c}' | '\u{200e}' | '\u{200f}' => ' ',
            _ => ch,
        };
        for lc in c.to_lowercase() {
            out.push(lc);
        }
    }
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn locale_langs() -> Vec<String> {
    let raw = std::env::var("LC_ALL")
        .or_else(|_| std::env::var("LC_MESSAGES"))
        .or_else(|_| std::env::var("LANG"))
        .unwrap_or_default();
    let base = raw.split('.').next().unwrap_or("").split('@').next().unwrap_or("").trim();
    let mut langs = Vec::new();
    if !base.is_empty() {
        langs.push(base.to_string());
        if let Some(lang) = base.split('_').next() {
            if lang != base {
                langs.push(lang.to_string());
            }
        }
    }
    langs
}

fn localized(kv: &HashMap<String, String>, base: &str, langs: &[String]) -> String {
    for lang in langs {
        if let Some(v) = kv.get(&format!("{base}[{lang}]")) {
            if !v.trim().is_empty() {
                return v.trim().to_string();
            }
        }
    }
    kv.get(base).map(|s| s.trim().to_string()).unwrap_or_default()
}

fn command_exists(name: &str) -> bool {
    if name.is_empty() {
        return false;
    }
    if name.contains('/') {
        return Path::new(name).metadata().map(|m| m.is_file()).unwrap_or(false);
    }
    let path = std::env::var("PATH").unwrap_or_default();
    path.split(':').any(|dir| {
        let p = Path::new(dir).join(name);
        p.metadata()
            .map(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
            .unwrap_or(false)
    })
}

/// Split a desktop `Exec=` line into argv and expand its field codes.
/// `%f %F %u %U ...` collapse to nothing (no files are passed), `%c`/`%k`/
/// `%i` expand, `%%` is a literal percent.
pub fn exec_argv(exec: &str, name: &str, icon: &str, desktop_path: &str) -> Vec<String> {
    let mut args: Vec<String> = Vec::new();
    let mut cur = String::new();
    let mut has = false;
    let mut quote: Option<char> = None;
    let mut chars = exec.chars().peekable();
    while let Some(c) = chars.next() {
        match quote {
            Some(q) => {
                if c == '\\' && q == '"' {
                    if let Some(&next) = chars.peek() {
                        if matches!(next, '"' | '\\' | '$' | '`') {
                            cur.push(chars.next().unwrap());
                            continue;
                        }
                    }
                    cur.push(c);
                } else if c == q {
                    quote = None;
                } else {
                    cur.push(c);
                }
            }
            None => {
                if c == '"' || c == '\'' {
                    quote = Some(c);
                    has = true;
                } else if c.is_whitespace() {
                    if has {
                        args.push(std::mem::take(&mut cur));
                        has = false;
                    }
                } else {
                    cur.push(c);
                    has = true;
                }
            }
        }
    }
    if has {
        args.push(cur);
    }

    let mut out = Vec::new();
    for arg in args {
        if arg == "%i" {
            if !icon.is_empty() {
                out.push("--icon".into());
                out.push(icon.to_string());
            }
            continue;
        }
        let mut s = String::new();
        let mut it = arg.chars().peekable();
        while let Some(c) = it.next() {
            if c == '%' {
                match it.next() {
                    Some('%') => s.push('%'),
                    Some('c') => s.push_str(name),
                    Some('k') => s.push_str(desktop_path),
                    Some('i') => {}
                    Some('f' | 'F' | 'u' | 'U' | 'd' | 'D' | 'n' | 'N' | 'v' | 'm') => {}
                    Some(other) => {
                        s.push('%');
                        s.push(other);
                    }
                    None => s.push('%'),
                }
            } else {
                s.push(c);
            }
        }
        if !s.is_empty() {
            out.push(s);
        }
    }
    out
}

pub fn parse_desktop(
    content: &str,
    desktop_path: &str,
    id: &str,
    langs: &[String],
) -> Option<DesktopApp> {
    let mut kv: HashMap<String, String> = HashMap::new();
    let mut section = "";
    for line in content.lines() {
        let line = line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        if line.starts_with('[') && line.ends_with(']') {
            section = &line[1..line.len() - 1];
            continue;
        }
        if section != "Desktop Entry" {
            continue;
        }
        if let Some((k, v)) = line.split_once('=') {
            kv.insert(k.trim().to_string(), v.trim().to_string());
        }
    }
    let flag = |key: &str| kv.get(key).map(|v| v.eq_ignore_ascii_case("true")).unwrap_or(false);
    if flag("NoDisplay") || flag("Hidden") {
        return None;
    }
    if let Some(t) = kv.get("Type") {
        if t != "Application" {
            return None;
        }
    }
    if let Some(te) = kv.get("TryExec") {
        if !command_exists(te.trim()) {
            return None;
        }
    }
    let exec = kv.get("Exec").cloned().unwrap_or_default();
    if exec.trim().is_empty() {
        return None;
    }
    let mut name = localized(&kv, "Name", langs);
    if name.is_empty() {
        name = exec
            .split_whitespace()
            .next()
            .map(|p| Path::new(p).file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| p.to_string()))
            .unwrap_or_default();
    }
    let generic = localized(&kv, "GenericName", langs);
    let comment = localized(&kv, "Comment", langs);
    let keywords = localized(&kv, "Keywords", langs).replace(';', " ");
    let icon = kv.get("Icon").cloned().unwrap_or_default();
    let workdir = kv.get("Path").cloned().unwrap_or_default();
    let terminal = flag("Terminal");
    let name_fold = fold_text(&name);
    let hay = fold_text(&format!("{} {} {} {} {}", name, generic, comment, keywords, id));
    Some(DesktopApp {
        id: id.to_string(),
        name,
        name_fold,
        generic,
        comment,
        icon,
        exec,
        workdir,
        path: desktop_path.to_string(),
        terminal,
        hay,
    })
}

fn desktop_dirs() -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    let data_home = std::env::var("XDG_DATA_HOME")
        .ok()
        .filter(|s| !s.is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| home().join(".local/share"));
    dirs.push(data_home.join("applications"));
    let data_dirs = std::env::var("XDG_DATA_DIRS").unwrap_or_else(|_| "/usr/local/share:/usr/share".into());
    for d in data_dirs.split(':').filter(|s| !s.trim().is_empty()) {
        dirs.push(Path::new(d).join("applications"));
    }
    dirs.push(home().join(".local/share/flatpak/exports/share/applications"));
    dirs.push(PathBuf::from("/var/lib/flatpak/exports/share/applications"));
    dirs.push(home().join(".local/share/snap/desktop/applications"));
    dirs.push(PathBuf::from("/var/lib/snapd/desktop/applications"));
    let mut seen = std::collections::HashSet::new();
    dirs.retain(|d| seen.insert(d.clone()));
    dirs
}

fn collect_desktop_files(dir: &Path, base: &Path, out: &mut Vec<(String, PathBuf)>, depth: usize) {
    if depth > 4 {
        return;
    }
    let Ok(rd) = std::fs::read_dir(dir) else { return };
    for ent in rd.flatten() {
        let name = ent.file_name();
        let name = name.to_string_lossy();
        if name.starts_with('.') {
            continue;
        }
        let Ok(ft) = ent.file_type() else { continue };
        if ft.is_dir() {
            collect_desktop_files(&ent.path(), base, out, depth + 1);
        } else if name.ends_with(".desktop") {
            let rel = ent.path().strip_prefix(base).ok().map(|p| p.to_path_buf());
            if let Some(rel) = rel {
                let id = rel
                    .to_string_lossy()
                    .trim_end_matches(".desktop")
                    .replace('/', "-");
                out.push((id, ent.path()));
            }
        }
    }
}

pub fn desktop_apps() -> Vec<DesktopApp> {
    let langs = locale_langs();
    let mut found: HashMap<String, DesktopApp> = HashMap::new();
    for dir in desktop_dirs() {
        let mut files = Vec::new();
        collect_desktop_files(&dir, &dir, &mut files, 0);
        for (id, path) in files {
            if found.contains_key(&id) {
                continue;
            }
            let Ok(content) = std::fs::read_to_string(&path) else { continue };
            if let Some(app) = parse_desktop(&content, &path.to_string_lossy(), &id, &langs) {
                found.insert(id, app);
            }
        }
    }
    let mut apps: Vec<DesktopApp> = found.into_values().collect();
    apps.sort_by(|a, b| a.name_fold.cmp(&b.name_fold));
    apps
}

fn terminal_bin() -> Option<String> {
    if let Ok(t) = std::env::var("TERMINAL") {
        if !t.trim().is_empty() && command_exists(t.trim()) {
            return Some(t.trim().to_string());
        }
    }
    ["x-terminal-emulator", "konsole", "gnome-terminal", "kitty", "alacritty", "xterm"]
        .into_iter()
        .find(|b| command_exists(b))
        .map(|s| s.to_string())
}

pub fn launch_desktop_app(app: &DesktopApp) {
    let argv = exec_argv(&app.exec, &app.name, &app.icon, &app.path);
    let Some(prog) = argv.first() else { return };
    let mut cmd = if app.terminal {
        let Some(term) = terminal_bin() else { return };
        let mut c = Command::new(term);
        c.arg("-e").args(&argv);
        c
    } else {
        let mut c = Command::new(prog);
        c.args(&argv[1..]);
        c
    };
    if !app.workdir.is_empty() && Path::new(&app.workdir).is_dir() {
        cmd.current_dir(&app.workdir);
    }
    let _ = cmd
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn();
}

fn file_url(path: &str) -> String {
    let mut out = String::from("file://");
    for b in path.as_bytes() {
        let safe = b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~' | b'/');
        if safe {
            out.push(*b as char);
        } else {
            out.push_str(&format!("%{:02X}", b));
        }
    }
    out
}

fn browser_bin(kind: &str) -> Option<String> {
    let candidates: &[&str] = match kind {
        "firefox" => &["firefox", "firefox-esr", "librewolf"],
        _ => &["google-chrome-stable", "google-chrome", "chromium", "chromium-browser"],
    };
    candidates
        .iter()
        .find(|b| command_exists(b))
        .map(|s| s.to_string())
}

/// Open a launcher file hit: `default` (xdg-open), `firefox`, `chrome` or `folder`.
pub fn open_path(path: &str, action: &str) {
    let spawn = |cmd: &mut Command| {
        let _ = cmd
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn();
    };
    match action {
        "firefox" | "chrome" => {
            let Some(bin) = browser_bin(action) else { return };
            let mut c = Command::new(bin);
            c.arg(file_url(path));
            spawn(&mut c);
        }
        "folder" => {
            let dir = Path::new(path).parent().map(|p| p.to_path_buf()).unwrap_or_else(|| PathBuf::from(path));
            let mut c = Command::new("xdg-open");
            c.arg(dir);
            spawn(&mut c);
        }
        _ => {
            let mut c = Command::new("xdg-open");
            c.arg(path);
            spawn(&mut c);
        }
    }
}

/// Run a shell command from the launcher's `> cmd` row (detached, no output).
pub fn run_shell(cmd: &str) {
    let _ = Command::new("sh")
        .arg("-c")
        .arg(cmd)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn();
}

/// KRunner-style power action; returns false for an unknown action.
pub fn power_action(action: &str) -> bool {
    let argv: Vec<&str> = match action {
        "lock" if command_exists("loginctl") => vec!["loginctl", "lock-session"],
        "lock" => vec!["qdbus6", "org.kde.screensaver", "/ScreenSaver", "Lock"],
        "suspend" => vec!["systemctl", "suspend"],
        "logout" => vec!["qdbus6", "org.kde.ksmserver", "/KSMServer", "logout", "0", "0", "0"],
        "reboot" => vec!["systemctl", "reboot"],
        "shutdown" => vec!["systemctl", "poweroff"],
        _ => return false,
    };
    Command::new(argv[0])
        .args(&argv[1..])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .is_ok()
}

/// Resolve a desktop `Icon=` value (theme name or absolute path) to a PNG/SVG
/// data URL for the launcher rows. Uses the live GTK icon theme (breeze on
/// KDE, Adwaita on GNOME) so KDE and GNOME icon names both work.
pub fn icon_data_url(icon: &str) -> Option<String> {
    let icon = icon.trim();
    if icon.is_empty() {
        return None;
    }
    let mime = |path: &Path| -> &'static str {
        match path.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase().as_str() {
            "svg" => "image/svg+xml",
            "jpg" | "jpeg" => "image/jpeg",
            _ => "image/png",
        }
    };
    if Path::new(icon).is_absolute() {
        let p = Path::new(icon);
        let bytes = std::fs::read(p).ok()?;
        return Some(format!(
            "data:{};base64,{}",
            mime(p),
            base64::engine::general_purpose::STANDARD.encode(bytes)
        ));
    }
    // Absolute paths embedded in .desktop files sometimes have no extension.
    let theme = gtk::IconTheme::default()?;
    if let Ok(Some(pix)) = theme.load_icon(icon, 48, gtk::IconLookupFlags::empty()) {
        if let Ok(png) = pix.save_to_bufferv("png", &[]) {
            return Some(format!(
                "data:image/png;base64,{}",
                base64::engine::general_purpose::STANDARD.encode(png)
            ));
        }
    }
    None
}

// ---------- global shortcuts (KDE KGlobalAccel) ----------

// (action, friendly name, default keystroke, Qt6 QKeySequence combined int)
pub const SHORTCUTS: &[(&str, &str, &str, i32)] = &[
    ("show", "Show Hermes", "Meta+H", 0x1000_0048),
    ("launcher", "Open launcher", "Ctrl+Alt+Space", 0x0c00_0020),
    ("voice", "Ask Hermes by voice", "Meta+Shift+H", 0x1200_0048),
];

fn gdbus(args: &[&str]) -> Option<String> {
    let out = Command::new("gdbus").args(args).output().ok()?;
    if out.status.success() {
        Some(String::from_utf8_lossy(&out.stdout).into_owned())
    } else {
        None
    }
}

fn action_id(action: &str, friendly: &str) -> String {
    format!("['hermes-lite', '{action}', 'Hermes Lite', '{friendly}']")
}

fn first_int_list(s: &str) -> Vec<i32> {
    let Some(start) = s.find('[') else { return Vec::new() };
    let rest = &s[start + 1..];
    let Some(end) = rest.find(']') else { return Vec::new() };
    rest[..end]
        .split(',')
        .filter_map(|n| n.trim().parse::<i32>().ok())
        .collect()
}

fn component_path() -> String {
    if let Some(out) = gdbus(&[
        "call", "--session", "--dest", "org.kde.kglobalaccel", "--object-path", "/kglobalaccel",
        "--method", "org.kde.KGlobalAccel.getComponent", "hermes-lite",
    ]) {
        if let Some(start) = out.find("'/") {
            let rest = &out[start + 1..];
            if let Some(end) = rest.find('\'') {
                return rest[..end].to_string();
            }
        }
    }
    "/component/hermes_lite".into()
}

fn register_all() -> bool {
    for &(action, friendly, _key, code) in SHORTCUTS {
        let id = action_id(action, friendly);
        if gdbus(&[
            "call", "--session", "--dest", "org.kde.kglobalaccel", "--object-path", "/kglobalaccel",
            "--method", "org.kde.KGlobalAccel.doRegister", &id,
        ])
        .is_none()
        {
            return false;
        }
        let current = gdbus(&[
            "call", "--session", "--dest", "org.kde.kglobalaccel", "--object-path", "/kglobalaccel",
            "--method", "org.kde.KGlobalAccel.shortcut", &id,
        ])
        .unwrap_or_default();
        // Always re-assert the shortcut with SetPresent (2): passing 0 stored the
        // keys in kglobalshortcutsrc but left Component.isActive=false, so real key
        // presses never reached the app. Keep a user-changed key as-is.
        let existing: Vec<i32> = first_int_list(&current).into_iter().filter(|&k| k != 0).collect();
        let chosen = if existing.is_empty() { vec![code] } else { existing };
        let keys: String = format!(
            "[{}]",
            chosen.iter().map(|k| k.to_string()).collect::<Vec<_>>().join(",")
        );
        // Only the deprecated setShortcut is used: setShortcutKeys with the
        // IsDefault flag crashed kwin_wayland (Plasma 6.6.7) in testing.
        let _ = gdbus(&[
            "call", "--session", "--dest", "org.kde.kglobalaccel", "--object-path", "/kglobalaccel",
            "--method", "org.kde.KGlobalAccel.setShortcut", &id, &keys, "2",
        ]);
    }
    true
}

/// Register the three global shortcuts and listen for activations. Sends
/// `window.__shortcut('show'|'launcher'|'voice')` into the web UI.
pub fn register_global_shortcuts(js_tx: std::sync::mpsc::Sender<String>) {
    #[cfg(not(target_os = "linux"))]
    {
        let _ = js_tx;
        return;
    }
    #[cfg(target_os = "linux")]
    {
        // shortcut: Linux global shortcuts go through KDE's KGlobalAccel only;
        // add the xdg-desktop-portal GlobalShortcuts path for GNOME and X11 grabs.
        if !command_exists("gdbus") {
            return;
        }
        let probe = gdbus(&[
            "call", "--session", "--dest", "org.kde.kglobalaccel", "--object-path", "/kglobalaccel",
            "--method", "org.kde.KGlobalAccel.allComponents",
        ]);
        if probe.is_none() {
            return;
        }
        std::thread::spawn(move || loop {
            if !register_all() {
                return;
            }
            let path = component_path();
            use std::os::unix::process::CommandExt;
            extern "C" {
                fn prctl(option: i32, arg2: u64, arg3: u64, arg4: u64, arg5: u64) -> i32;
            }
            let mut cmd = Command::new("gdbus");
            cmd.args(["monitor", "--session", "--dest", "org.kde.kglobalaccel", "--object-path", &path])
                .stdout(Stdio::piped())
                .stderr(Stdio::null())
                .stdin(Stdio::null());
            unsafe {
                cmd.pre_exec(|| {
                    // Kill the monitor with us so restarts do not leave orphan watchers.
                    prctl(1, 15, 0, 0, 0);
                    Ok(())
                });
            }
            let Ok(mut child) = cmd.spawn()
            else {
                return;
            };
            let Some(stdout) = child.stdout.take() else { return };
            for line in BufReader::new(stdout).lines() {
                let Ok(line) = line else { break };
                if !line.contains(".globalShortcutPressed") {
                    continue;
                }
                for &(action, _, _, _) in SHORTCUTS {
                    if line.contains(&format!("'{action}'")) {
                        let js = format!(
                            "window.__shortcut && window.__shortcut({})",
                            serde_json::to_string(action).unwrap_or_else(|_| "\"\"".into())
                        );
                        if js_tx.send(js).is_err() {
                            return;
                        }
                        break;
                    }
                }
            }
            // KWin/kglobalaccel restarted: give it a moment and register again.
            let _ = child.wait();
            std::thread::sleep(Duration::from_secs(2));
            let probe = gdbus(&[
                "call", "--session", "--dest", "org.kde.kglobalaccel", "--object-path", "/kglobalaccel",
                "--method", "org.kde.KGlobalAccel.allComponents",
            ]);
            if probe.is_none() {
                return;
            }
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_desktop_skips_hidden_and_reads_locale() {
        let langs = vec!["fa".to_string()];
        let src = "[Desktop Entry]\nType=Application\nName=Firefox\nName[fa]=فایرفاکس\nComment=Web browser\nExec=firefox %u\nIcon=firefox\nNoDisplay=false\n[Desktop Action x]\nName=Nope\n";
        let app = parse_desktop(src, "/usr/share/applications/firefox.desktop", "firefox", &langs).unwrap();
        assert_eq!(app.name, "فایرفاکس");
        assert_eq!(app.icon, "firefox");
        assert!(!app.terminal);
        assert!(app.hay.contains("فایرفاکس"));
        let hidden = "[Desktop Entry]\nType=Application\nName=Hidden\nExec=x\nNoDisplay=true\n";
        assert!(parse_desktop(hidden, "/x.desktop", "x", &langs).is_none());
        let link = "[Desktop Entry]\nType=Link\nName=Link\nExec=x\n";
        assert!(parse_desktop(link, "/x.desktop", "x", &langs).is_none());
    }

    #[test]
    fn exec_argv_splits_quotes_and_expands_field_codes() {
        let argv = exec_argv("env FOO=1 \"/opt/My App/app\" --title=%c %U %i", "App Name", "app-icon", "/x.desktop");
        assert_eq!(argv, vec!["env", "FOO=1", "/opt/My App/app", "--title=App Name", "--icon", "app-icon"]);
        let q = exec_argv("app \"100%% done\"", "N", "", "");
        assert_eq!(q, vec!["app", "100% done"]);
    }

    #[test]
    fn fold_text_folds_persian_and_case() {
        assert_eq!(fold_text("كتاب  من\u{200c}باشد"), "کتاب من باشد");
        assert_eq!(fold_text("My  File.TXT"), "my file.txt");
    }

    #[test]
    fn file_url_escapes_spaces() {
        assert_eq!(file_url("/tmp/a b#c.html"), "file:///tmp/a%20b%23c.html");
    }
}
