//! OS integration for the launcher, global shortcuts, notifications and the system
//! theme on Windows: Start Menu shortcuts (via IShellLinkW), ShellExecute, Shell_NotifyIcon
//! balloons and RegisterHotKey.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use base64::Engine;
use windows::core::{w, Interface, PCWSTR, PWSTR};
use windows::Win32::Foundation::*;
use windows::Win32::Graphics::Gdi::*;
use windows::Win32::Storage::FileSystem::FILE_ATTRIBUTE_NORMAL;
use windows::Win32::System::Com::*;
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::System::Registry::*;
use windows::Win32::UI::Input::KeyboardAndMouse::*;
use windows::Win32::UI::Shell::*;
use windows::Win32::UI::WindowsAndMessaging::*;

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

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

fn from_wide(buf: &[u16]) -> String {
    let end = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
    String::from_utf16_lossy(&buf[..end])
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

// ---------- registry helpers ----------

pub fn reg_string(root: HKEY, subkey: &str, name: &str) -> Option<String> {
    let sk = wide(subkey);
    let nm = wide(name);
    let mut size = 0u32;
    unsafe {
        let rc = RegGetValueW(
            root,
            PCWSTR(sk.as_ptr()),
            PCWSTR(nm.as_ptr()),
            RRF_RT_REG_SZ,
            None,
            None,
            Some(&mut size),
        );
        if rc.0 != 0 || size == 0 {
            return None;
        }
        let mut buf = vec![0u16; (size as usize / 2) + 1];
        let rc = RegGetValueW(
            root,
            PCWSTR(sk.as_ptr()),
            PCWSTR(nm.as_ptr()),
            RRF_RT_REG_SZ,
            None,
            Some(buf.as_mut_ptr() as *mut core::ffi::c_void),
            Some(&mut size),
        );
        if rc.0 != 0 {
            return None;
        }
        Some(from_wide(&buf))
    }
}

pub fn reg_dword(root: HKEY, subkey: &str, name: &str) -> Option<u32> {
    let sk = wide(subkey);
    let nm = wide(name);
    let mut data = 0u32;
    let mut size = std::mem::size_of::<u32>() as u32;
    unsafe {
        let rc = RegGetValueW(
            root,
            PCWSTR(sk.as_ptr()),
            PCWSTR(nm.as_ptr()),
            RRF_RT_REG_DWORD,
            None,
            Some(&mut data as *mut u32 as *mut core::ffi::c_void),
            Some(&mut size),
        );
        if rc.0 == 0 {
            Some(data)
        } else {
            None
        }
    }
}

/// Desktop light/dark preference (Windows "app mode": 0 = dark, 1 = light).
pub fn os_theme() -> &'static str {
    match reg_dword(
        HKEY_CURRENT_USER,
        "Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize",
        "AppsUseLightTheme",
    ) {
        Some(0) => "dark",
        _ => "light",
    }
}

// ---------- fonts ----------

fn font_names_from(root: HKEY) -> Vec<String> {
    let mut out = Vec::new();
    let sub = wide("SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Fonts");
    let mut hkey = HKEY::default();
    unsafe {
        if RegOpenKeyExW(root, PCWSTR(sub.as_ptr()), Some(0), KEY_READ, &mut hkey).0 != 0 {
            return out;
        }
        let mut idx = 0u32;
        loop {
            let mut name = vec![0u16; 512];
            let mut name_len = name.len() as u32;
            let mut data_type = 0u32;
            let rc = RegEnumValueW(
                hkey,
                idx,
                Some(PWSTR(name.as_mut_ptr())),
                &mut name_len,
                None,
                Some(&mut data_type),
                None,
                None,
            );
            if rc.0 != 0 {
                break;
            }
            idx += 1;
            let raw = from_wide(&name[..name_len as usize]);
            // "B Nazanin Bold (TrueType)" -> "B Nazanin Bold"; "Arial & Arial Black (TrueType)" stays one entry.
            let disp = raw
                .split(" (")
                .next()
                .unwrap_or(&raw)
                .split(" & ")
                .next()
                .unwrap_or(&raw)
                .trim()
                .to_string();
            if !disp.is_empty() {
                out.push(disp);
            }
        }
        let _ = RegCloseKey(hkey);
    }
    out
}

pub fn font_families() -> Vec<String> {
    let mut set = std::collections::BTreeSet::new();
    for n in font_names_from(HKEY_LOCAL_MACHINE) {
        set.insert(n);
    }
    for n in font_names_from(HKEY_CURRENT_USER) {
        set.insert(n);
    }
    set.into_iter().collect()
}

/// Monospace-looking families: Windows does not flag fonts as mono in the registry, so
/// match the well-known mono families and names that say so.
pub fn mono_font_families() -> Vec<String> {
    let all = font_families();
    let mut out: Vec<String> = all
        .iter()
        .filter(|n| {
            let l = n.to_lowercase();
            l.contains("mono")
                || l.contains("consolas")
                || l.contains("courier")
                || l.contains("cascadia")
                || l.contains("lucida console")
                || l.contains("fixed")
                || l.contains("terminal")
                || l.contains("code")
        })
        .cloned()
        .collect();
    if out.is_empty() {
        out = all;
    }
    out
}

// ---------- Start Menu applications ----------

fn start_menu_dirs() -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    if let Ok(appdata) = std::env::var("APPDATA") {
        dirs.push(PathBuf::from(&appdata).join("Microsoft\\Windows\\Start Menu\\Programs"));
    }
    if let Ok(pd) = std::env::var("ProgramData") {
        dirs.push(PathBuf::from(&pd).join("Microsoft\\Windows\\Start Menu\\Programs"));
    }
    dirs
}

fn collect_lnk(dir: &Path, out: &mut Vec<PathBuf>, depth: usize) {
    if depth > 6 {
        return;
    }
    let Ok(rd) = std::fs::read_dir(dir) else { return };
    for ent in rd.flatten() {
        let p = ent.path();
        let Ok(ft) = ent.file_type() else { continue };
        if ft.is_dir() {
            collect_lnk(&p, out, depth + 1);
        } else if let Some(ext) = p.extension().and_then(|e| e.to_str()) {
            if ext.eq_ignore_ascii_case("lnk") {
                out.push(p);
            }
        }
    }
}

struct LnkInfo {
    target: String,
    args: String,
    workdir: String,
    comment: String,
}

unsafe fn resolve_lnk(path: &Path) -> Option<LnkInfo> {
    unsafe {
        let p = wide(&path.to_string_lossy());
        let link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER).ok()?;
        let pf: IPersistFile = link.cast().ok()?;
        pf.Load(PCWSTR(p.as_ptr()), STGM(0)).ok()?;
        let mut target = vec![0u16; 1024];
        let _ = link.GetPath(&mut target, std::ptr::null_mut(), 0);
        let mut args = vec![0u16; 2048];
        let _ = link.GetArguments(&mut args);
        let mut wd = vec![0u16; 1024];
        let _ = link.GetWorkingDirectory(&mut wd);
        let mut desc = vec![0u16; 1024];
        let _ = link.GetDescription(&mut desc);
        Some(LnkInfo {
            target: from_wide(&target),
            args: from_wide(&args),
            workdir: from_wide(&wd),
            comment: from_wide(&desc),
        })
    }
}

pub fn desktop_apps() -> Vec<DesktopApp> {
    unsafe {
        let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
    }
    let mut found: HashMap<String, DesktopApp> = HashMap::new();
    for dir in start_menu_dirs() {
        let mut links = Vec::new();
        collect_lnk(&dir, &mut links, 0);
        for lnk in links {
            let id = lnk.to_string_lossy().into_owned();
            if found.contains_key(&id) {
                continue;
            }
            let Some(name) = lnk.file_stem().map(|s| s.to_string_lossy().into_owned()) else {
                continue;
            };
            // Skip uninstallers / docs clutter like "Documentation", "Uninstall".
            let low = name.to_lowercase();
            if low.starts_with("uninstall") || low.contains("readme") || low.contains("documentation") {
                continue;
            }
            let info = unsafe { resolve_lnk(&lnk) };
            let (target, args, workdir, comment) = match info {
                Some(i) => (i.target, i.args, i.workdir, i.comment),
                None => (String::new(), String::new(), String::new(), String::new()),
            };
            // Skip MSI advertised shortcuts that point at a missing MsiExec target with no args.
            if target.is_empty() && args.is_empty() {
                // Still allow: ShellExecute on the .lnk can launch UWP/packaged apps.
            }
            let exec = if target.is_empty() {
                format!("\"{}\"", lnk.to_string_lossy())
            } else if args.is_empty() {
                format!("\"{}\"", target)
            } else {
                format!("\"{}\" {}", target, args)
            };
            let name_fold = fold_text(&name);
            let generic = String::new();
            let hay = fold_text(&format!("{} {} {}", name, comment, id));
            found.insert(
                id.clone(),
                DesktopApp {
                    id,
                    name,
                    name_fold,
                    generic,
                    comment,
                    icon: lnk.to_string_lossy().into_owned(),
                    exec,
                    workdir,
                    path: lnk.to_string_lossy().into_owned(),
                    terminal: false,
                    hay,
                },
            );
        }
    }
    let mut apps: Vec<DesktopApp> = found.into_values().collect();
    apps.sort_by(|a, b| a.name_fold.cmp(&b.name_fold));
    apps
}

pub fn launch_desktop_app(app: &DesktopApp) {
    let lnk = &app.path;
    let target = app
        .exec
        .strip_prefix('"')
        .and_then(|s| s.split('"').next())
        .unwrap_or("")
        .to_string();
    let target_is_lnk = target.eq_ignore_ascii_case(lnk);
    if target.is_empty() || target_is_lnk {
        shell_open(lnk, None, None);
        return;
    }
    // Arguments after the closing quote of the target path.
    let rest = app
        .exec
        .strip_prefix('"')
        .and_then(|s| s.split_once('"'))
        .map(|(_, r)| r.trim().to_string())
        .unwrap_or_default();
    let mut cmd = Command::new(&target);
    if !rest.is_empty() {
        use std::os::windows::process::CommandExt;
        cmd.raw_arg(rest);
    }
    if !app.workdir.is_empty() && Path::new(&app.workdir).is_dir() {
        cmd.current_dir(&app.workdir);
    }
    if cmd
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .is_err()
    {
        shell_open(lnk, None, None);
    }
}

fn shell_open(file: &str, verb: Option<&str>, params: Option<&str>) -> bool {
    let f = wide(file);
    let v = verb.map(wide);
    let p = params.map(wide);
    unsafe {
        let r = ShellExecuteW(
            None,
            v.as_ref().map(|x| PCWSTR(x.as_ptr())).unwrap_or(PCWSTR::null()),
            PCWSTR(f.as_ptr()),
            p.as_ref().map(|x| PCWSTR(x.as_ptr())).unwrap_or(PCWSTR::null()),
            PCWSTR::null(),
            SW_SHOWNORMAL,
        );
        r.0 as isize > 32
    }
}

fn browser_exe(kind: &str) -> Option<String> {
    let exe = if kind == "firefox" { "firefox.exe" } else { "chrome.exe" };
    let sub = format!("SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\{exe}");
    for root in [HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE] {
        if let Some(p) = reg_string(root, &sub, "") {
            let p = p.trim_matches('"').to_string();
            if Path::new(&p).is_file() {
                return Some(p);
            }
        }
    }
    None
}

pub fn file_url(path: &str) -> String {
    let mut out = String::from("file:///");
    let p = path.replace('\\', "/");
    let p = p.trim_start_matches('/');
    for b in p.as_bytes() {
        let safe = b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~' | b'/' | b':');
        if safe {
            out.push(*b as char);
        } else {
            out.push_str(&format!("%{:02X}", b));
        }
    }
    out
}

/// Open a launcher file hit: `default`, `firefox`, `chrome` or `folder`.
pub fn open_path(path: &str, action: &str) {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    match action {
        "firefox" | "chrome" => {
            if let Some(bin) = browser_exe(action) {
                let _ = Command::new(bin)
                    .arg(file_url(path))
                    .creation_flags(CREATE_NO_WINDOW)
                    .stdin(Stdio::null())
                    .stdout(Stdio::null())
                    .stderr(Stdio::null())
                    .spawn();
            } else {
                shell_open(path, None, None);
            }
        }
        "folder" => {
            let dir = Path::new(path)
                .parent()
                .map(|p| p.to_path_buf())
                .unwrap_or_else(|| PathBuf::from(path));
            let _ = Command::new("explorer.exe")
                .arg(&dir)
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn();
        }
        _ => {
            shell_open(path, None, None);
        }
    }
}

/// Run a shell command from the launcher's `> cmd` row (detached, no output).
pub fn run_shell(cmd: &str) {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let _ = Command::new("cmd")
        .args(["/C", cmd])
        .creation_flags(CREATE_NO_WINDOW)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn();
}

/// KRunner-style power action; returns false for an unknown action.
pub fn power_action(action: &str) -> bool {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let args: Vec<&str> = match action {
        "lock" => vec!["rundll32.exe", "user32.dll,LockWorkStation"],
        "suspend" => vec!["rundll32.exe", "powrprof.dll,SetSuspendState", "0,1,0"],
        "logout" => vec!["shutdown", "/l"],
        "reboot" => vec!["shutdown", "/r", "/t", "0"],
        "shutdown" => vec!["shutdown", "/s", "/t", "0"],
        _ => return false,
    };
    Command::new(args[0])
        .args(&args[1..])
        .creation_flags(CREATE_NO_WINDOW)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .is_ok()
}

/// Extract the icon of an .lnk/.exe file and return it as a PNG data URL for launcher rows.
pub fn icon_data_url(icon: &str) -> Option<String> {
    let icon = icon.trim();
    if icon.is_empty() {
        return None;
    }
    if icon.starts_with("data:") {
        return Some(icon.to_string());
    }
    let wide_path = wide(icon);
    unsafe {
        let mut shfi = SHFILEINFOW::default();
        let flags = SHGFI_ICON | SHGFI_LARGEICON;
        let r = SHGetFileInfoW(
            PCWSTR(wide_path.as_ptr()),
            FILE_ATTRIBUTE_NORMAL,
            Some(&mut shfi),
            std::mem::size_of::<SHFILEINFOW>() as u32,
            flags,
        );
        if r == 0 || shfi.hIcon.is_invalid() {
            return None;
        }
        let hicon = shfi.hIcon;
        let png = icon_to_png(hicon);
        let _ = DestroyIcon(hicon);
        let png = png?;
        Some(format!(
            "data:image/png;base64,{}",
            base64::engine::general_purpose::STANDARD.encode(png)
        ))
    }
}

unsafe fn icon_to_png(hicon: HICON) -> Option<Vec<u8>> {
    unsafe {
        let mut ii = ICONINFO::default();
        GetIconInfo(hicon, &mut ii).ok()?;
        let hbm = ii.hbmColor;
        if hbm.is_invalid() {
            if !ii.hbmMask.is_invalid() {
                let _ = DeleteObject(ii.hbmMask.into());
            }
            return None;
        }
        let mut bmp = BITMAP::default();
        if GetObjectW(
            hbm.into(),
            std::mem::size_of::<BITMAP>() as i32,
            Some(&mut bmp as *mut BITMAP as *mut core::ffi::c_void),
        ) == 0
        {
            return None;
        }
        let (w, h) = (bmp.bmWidth.max(1), bmp.bmHeight.max(0));
        let hdc = GetDC(None);
        let bmi = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: w,
                biHeight: -h,
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };
        let mut bits: *mut core::ffi::c_void = std::ptr::null_mut();
        let mut px = vec![0u8; (w * h * 4) as usize];
        let lines = GetDIBits(
            hdc,
            hbm,
            0,
            h as u32,
            Some(px.as_mut_ptr() as *mut core::ffi::c_void),
            &bmi as *const BITMAPINFO as *mut BITMAPINFO,
            DIB_RGB_COLORS,
        );
        let _ = ReleaseDC(None, hdc);
        let _ = DeleteObject(hbm.into());
        if !ii.hbmMask.is_invalid() {
            let _ = DeleteObject(ii.hbmMask.into());
        }
        let _ = bits;
        if lines == 0 {
            return None;
        }
        // BGRA (premultiplied) -> RGBA
        let mut rgba = vec![0u8; px.len()];
        let mut any_alpha = false;
        for i in 0..(w * h) as usize {
            let b = px[i * 4];
            let g = px[i * 4 + 1];
            let r = px[i * 4 + 2];
            let a = px[i * 4 + 3];
            if a != 0 {
                any_alpha = true;
            }
            // Icons from GetIconInfo are premultiplied; un-premultiply for PNG.
            let (rr, gg, bb) = if a > 0 && a < 255 {
                (
                    (r as u32 * 255 / a as u32).min(255) as u8,
                    (g as u32 * 255 / a as u32).min(255) as u8,
                    (b as u32 * 255 / a as u32).min(255) as u8,
                )
            } else {
                (r, g, b)
            };
            rgba[i * 4] = rr;
            rgba[i * 4 + 1] = gg;
            rgba[i * 4 + 2] = bb;
            rgba[i * 4 + 3] = if any_alpha { a } else { 255 };
        }
        if !any_alpha {
            for i in 0..(w * h) as usize {
                rgba[i * 4 + 3] = 255;
            }
        }
        crate::winui::encode_png_rgba(&rgba, w as u32, h as u32)
    }
}

// ---------- global shortcuts ----------

// (action, friendly name, modifiers, virtual key); MOD_ALT=1, MOD_CONTROL=2, MOD_SHIFT=4, MOD_WIN=8
pub const SHORTCUTS: &[(&str, &str, u32, u32)] = &[
    ("show", "Show Hermes", 8, 0x48),          // Meta+H
    ("launcher", "Open launcher", 3, 0x20),    // Ctrl+Alt+Space
    ("voice", "Ask Hermes by voice", 12, 0x48), // Meta+Shift+H
];

struct HotKeyCtx {
    tx: std::sync::mpsc::Sender<String>,
    map: HashMap<i32, &'static str>,
}

static HOTKEY_CTX: std::sync::OnceLock<usize> = std::sync::OnceLock::new();

unsafe extern "system" fn hotkey_proc(hwnd: HWND, msg: u32, wp: WPARAM, lp: LPARAM) -> LRESULT {
    unsafe {
        if msg == WM_HOTKEY {
            let id = wp.0 as i32;
            if let Some(ptr) = HOTKEY_CTX.get() {
                let ctx = &*(*ptr as *const HotKeyCtx);
                if let Some(action) = ctx.map.get(&id) {
                    let js = format!(
                        "window.__shortcut && window.__shortcut({})",
                        serde_json::to_string(action).unwrap_or_else(|_| "\"\"".into())
                    );
                    let _ = ctx.tx.send(js);
                }
            }
            return LRESULT(0);
        }
        DefWindowProcW(hwnd, msg, wp, lp)
    }
}

/// Register the three global shortcuts (RegisterHotKey) and send
/// `window.__shortcut('show'|'launcher'|'voice')` into the web UI on activation.
pub fn register_global_shortcuts(js_tx: std::sync::mpsc::Sender<String>) {
    std::thread::spawn(move || unsafe {
        let mut map = HashMap::new();
        for (i, (action, _, _, _)) in SHORTCUTS.iter().enumerate() {
            map.insert(400 + i as i32, *action);
        }
        let ctx = Box::new(HotKeyCtx { tx: js_tx, map });
        let _ = HOTKEY_CTX.set(Box::into_raw(ctx) as usize);
        let hinstance = GetModuleHandleW(None).unwrap_or_default();
        let class_name = w!("HermesLiteHotkeys");
        let wc = WNDCLASSEXW {
            cbSize: std::mem::size_of::<WNDCLASSEXW>() as u32,
            lpfnWndProc: Some(hotkey_proc),
            hInstance: hinstance.into(),
            lpszClassName: class_name,
            ..Default::default()
        };
        let _ = RegisterClassExW(&wc);
        let Ok(hwnd) = CreateWindowExW(
            WINDOW_EX_STYLE(0),
            class_name,
            PCWSTR::null(),
            WINDOW_STYLE(0),
            0,
            0,
            0,
            0,
            Some(HWND_MESSAGE),
            None,
            Some(hinstance.into()),
            None,
        ) else {
            return;
        };
        for (i, (_, _, mods, vk)) in SHORTCUTS.iter().enumerate() {
            let ok = RegisterHotKey(Some(hwnd), 400 + i as i32, HOT_KEY_MODIFIERS(*mods | 0x4000), *vk);
            if ok.is_err() {
                // Windows 11 reserves Win+H (voice typing); fall back to Ctrl+Alt+H.
                let alt = if *mods == 8 && *vk == 0x48 {
                    RegisterHotKey(Some(hwnd), 400 + i as i32, HOT_KEY_MODIFIERS(3 | 0x4000), *vk)
                } else {
                    Ok(())
                };
                if alt.is_err() {
                    eprintln!("hotkey {i} could not be registered (already in use?)");
                } else {
                    eprintln!("hotkey {i}: Win+H is taken by Windows; using Ctrl+Alt+H");
                }
            }
        }
        let mut msg = MSG::default();
        while GetMessageW(&mut msg, Some(hwnd), 0, 0).as_bool() {
            let _ = TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
    });
}

/// Tray balloon notification through the main window's tray icon.
pub fn notify(title: &str, body: &str) {
    crate::winui::notify_main(title, body);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fold_text_folds_persian_and_case() {
        assert_eq!(fold_text("كتاب  من\u{200c}باشد"), "کتاب من باشد");
        assert_eq!(fold_text("My  File.TXT"), "my file.txt");
    }

    #[test]
    fn file_url_escapes_spaces() {
        let u = file_url("C:\\Users\\me\\a b#c.html");
        assert!(u.starts_with("file:///C:/Users/me/"), "{u}");
        assert!(u.contains("a%20b%23c.html"), "{u}");
    }
}
