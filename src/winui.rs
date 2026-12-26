//! Minimal Win32 shell plumbing for hermes-lite: the frameless main window, the message
//! pump, the system tray icon (with its two-item menu), clipboard access, PNG icon
//! conversion and a screen-region capture used by the preview pane's screenshot tool.

use std::num::NonZeroIsize;
use std::ptr::null_mut;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc;
use std::sync::OnceLock;
use std::time::Duration;

use raw_window_handle::{
    HasWindowHandle, HandleError, RawWindowHandle, Win32WindowHandle, WindowHandle,
};
use windows::core::{w, PCWSTR};
use windows::Win32::Foundation::*;
use windows::Win32::Graphics::Gdi::*;
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::UI::HiDpi::{GetDpiForWindow, SetProcessDpiAwarenessContext, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2};
use windows::Win32::UI::Input::KeyboardAndMouse::ReleaseCapture;
use windows::Win32::UI::Shell::*;
use windows::Win32::UI::WindowsAndMessaging::*;

pub const WM_TRAY_MSG: u32 = WM_APP + 17;
const TRAY_ID: u32 = 1;
const ID_TRAY_SHOW: u32 = 0x1001;
const ID_TRAY_QUIT: u32 = 0x1002;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TrayCmd {
    Toggle,
    Show,
    Quit,
}

static TRAY_TX: OnceLock<mpsc::Sender<TrayCmd>> = OnceLock::new();
static QUIT_FLAG: AtomicBool = AtomicBool::new(false);
static TRAY_ICON: OnceLock<isize> = OnceLock::new();
static WINDOW_ICON: OnceLock<isize> = OnceLock::new();
static MAIN_HWND: std::sync::atomic::AtomicIsize = std::sync::atomic::AtomicIsize::new(0);

/// Show a notification balloon on the main window's tray icon.
pub fn notify_main(title: &str, body: &str) {
    let h = MAIN_HWND.load(Ordering::SeqCst);
    if h != 0 {
        tray_notify(HWND(h as *mut core::ffi::c_void), title, body);
    }
}

/// Per-monitor DPI awareness + COM apartment for the UI thread (WebView2, shell links).
pub fn init_process() {
    unsafe {
        let _ = SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
        let _ = windows::Win32::System::Com::CoInitializeEx(
            None,
            windows::Win32::System::Com::COINIT_APARTMENTTHREADED,
        );
    }
}

#[derive(Clone, Copy)]
pub struct AppWin {
    hwnd: HWND,
}

impl AppWin {
    pub fn from_hwnd(hwnd: HWND) -> Self {
        Self { hwnd }
    }
    pub fn hwnd(&self) -> HWND {
        self.hwnd
    }
    pub fn client_size(&self) -> (i32, i32) {
        let mut r = RECT::default();
        unsafe {
            let _ = GetClientRect(self.hwnd, &mut r);
        }
        ((r.right - r.left).max(1), (r.bottom - r.top).max(1))
    }
    pub fn scale(&self) -> f64 {
        let dpi = unsafe { GetDpiForWindow(self.hwnd) };
        if dpi == 0 {
            1.0
        } else {
            dpi as f64 / 96.0
        }
    }
    pub fn is_maximized(&self) -> bool {
        unsafe { IsZoomed(self.hwnd).as_bool() }
    }
    pub fn is_minimized(&self) -> bool {
        unsafe { IsIconic(self.hwnd).as_bool() }
    }
    /// Native drag of the frameless window (custom titlebar).
    pub fn drag(&self) {
        unsafe {
            let _ = ReleaseCapture();
            SendMessageW(
                self.hwnd,
                WM_NCLBUTTONDOWN,
                Some(WPARAM(HTCAPTION as usize)),
                Some(LPARAM(0)),
            );
        }
    }
    /// Native resize from a custom edge handle ("n","s","e","w","ne","nw","se","sw").
    pub fn resize_edge(&self, edge: &str) {
        let ht = match edge {
            "n" => HTTOP,
            "s" => HTBOTTOM,
            "e" => HTRIGHT,
            "w" => HTLEFT,
            "ne" => HTTOPRIGHT,
            "nw" => HTTOPLEFT,
            "se" => HTBOTTOMRIGHT,
            "sw" => HTBOTTOMLEFT,
            _ => return,
        };
        unsafe {
            let _ = ReleaseCapture();
            SendMessageW(
                self.hwnd,
                WM_NCLBUTTONDOWN,
                Some(WPARAM(ht as usize)),
                Some(LPARAM(0)),
            );
        }
    }
    pub fn minimize(&self) {
        unsafe {
            let _ = ShowWindow(self.hwnd, SW_MINIMIZE);
        }
    }
    pub fn toggle_maximize(&self) {
        unsafe {
            if IsZoomed(self.hwnd).as_bool() {
                let _ = ShowWindow(self.hwnd, SW_RESTORE);
            } else {
                let _ = ShowWindow(self.hwnd, SW_MAXIMIZE);
            }
        }
    }
    pub fn hide(&self) {
        unsafe {
            let _ = ShowWindow(self.hwnd, SW_HIDE);
        }
    }
    pub fn show(&self) {
        unsafe {
            if IsIconic(self.hwnd).as_bool() {
                let _ = ShowWindow(self.hwnd, SW_RESTORE);
            } else {
                let _ = ShowWindow(self.hwnd, SW_SHOW);
            }
            let _ = SetForegroundWindow(self.hwnd);
        }
    }
    /// Real quit: marks the quit flag and sends WM_CLOSE so the loop can exit.
    pub fn quit(&self) {
        QUIT_FLAG.store(true, Ordering::SeqCst);
        unsafe {
            let _ = PostMessageW(Some(self.hwnd), WM_CLOSE, WPARAM(0), LPARAM(0));
        }
    }
    pub fn set_title(&self, title: &str) {
        let wide = wide(title);
        unsafe {
            let _ = SetWindowTextW(self.hwnd, PCWSTR(wide.as_ptr()));
        }
    }
    pub fn center(&self) {
        let mut r = RECT::default();
        unsafe {
            let _ = GetWindowRect(self.hwnd, &mut r);
            let w = r.right - r.left;
            let h = r.bottom - r.top;
            let scr = GetSystemMetrics(SM_CXSCREEN);
            let scr_h = GetSystemMetrics(SM_CYSCREEN);
            let x = ((scr - w) / 2).max(0);
            let y = ((scr_h - h) / 2).max(0);
            let _ = SetWindowPos(self.hwnd, None, x, y, 0, 0, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE);
        }
    }
    pub fn move_to(&self, x: i32, y: i32, w: i32, h: i32) {
        unsafe {
            let _ = SetWindowPos(
                self.hwnd,
                None,
                x,
                y,
                w,
                h,
                SWP_NOZORDER | SWP_NOACTIVATE,
            );
        }
    }
}

impl HasWindowHandle for AppWin {
    fn window_handle(&self) -> Result<WindowHandle<'_>, HandleError> {
        let raw = RawWindowHandle::Win32(Win32WindowHandle::new(
            NonZeroIsize::new(self.hwnd.0 as isize).unwrap(),
        ));
        Ok(unsafe { WindowHandle::borrow_raw(raw) })
    }
}

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

unsafe extern "system" fn wnd_proc(hwnd: HWND, msg: u32, wp: WPARAM, lp: LPARAM) -> LRESULT {
    unsafe {
        match msg {
            WM_NCCALCSIZE if wp.0 != 0 => {
                // Keep the WS_THICKFRAME machinery (snap, shadow, resize loop) without
                // drawing any native frame: the whole window is client area.
                LRESULT(0)
            }
            WM_GETMINMAXINFO => {
                let mmi = &mut *(lp.0 as *mut MINMAXINFO);
                let monitor = MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST);
                let mut mi = MONITORINFO {
                    cbSize: std::mem::size_of::<MONITORINFO>() as u32,
                    ..Default::default()
                };
                if GetMonitorInfoW(monitor, &mut mi).as_bool() {
                    let work = mi.rcWork;
                    let mon = mi.rcMonitor;
                    mmi.ptMaxPosition.x = work.left - mon.left;
                    mmi.ptMaxPosition.y = work.top - mon.top;
                    mmi.ptMaxSize.x = work.right - work.left;
                    mmi.ptMaxSize.y = work.bottom - work.top;
                }
                LRESULT(0)
            }
            WM_CLOSE => {
                if QUIT_FLAG.load(Ordering::SeqCst) {
                    let _ = DestroyWindow(hwnd);
                } else {
                    // Closing keeps Hermes alive in the tray; real quit is the tray's «خروج».
                    let _ = ShowWindow(hwnd, SW_HIDE);
                }
                LRESULT(0)
            }
            WM_DESTROY => {
                PostQuitMessage(0);
                LRESULT(0)
            }
            WM_TRAY_MSG => {
                let ev = (lp.0 & 0xffff) as u32;
                match ev {
                    WM_LBUTTONUP | WM_LBUTTONDBLCLK | WM_LBUTTONDOWN => {
                        if let Some(tx) = TRAY_TX.get() {
                            let _ = tx.send(TrayCmd::Toggle);
                        }
                        LRESULT(0)
                    }
                    WM_RBUTTONUP | WM_CONTEXTMENU => {
                        show_tray_menu(hwnd);
                        LRESULT(0)
                    }
                    _ => LRESULT(0),
                }
            }
            _ => DefWindowProcW(hwnd, msg, wp, lp),
        }
    }
}

unsafe fn show_tray_menu(hwnd: HWND) {
    unsafe {
        let Ok(menu) = CreatePopupMenu() else { return };
        let _ = AppendMenuW(menu, MF_STRING, ID_TRAY_SHOW as usize, w!("نمایش"));
        let _ = AppendMenuW(menu, MF_STRING, ID_TRAY_QUIT as usize, w!("خروج"));
        let mut pt = POINT::default();
        let _ = GetCursorPos(&mut pt);
        let _ = SetForegroundWindow(hwnd);
        let cmd = TrackPopupMenuEx(
            menu,
            (TPM_RIGHTBUTTON | TPM_RETURNCMD | TPM_NONOTIFY).0,
            pt.x,
            pt.y,
            hwnd,
            None,
        );
        let _ = PostMessageW(Some(hwnd), WM_NULL, WPARAM(0), LPARAM(0));
        let id = cmd.0 as u32;
        if let Some(tx) = TRAY_TX.get() {
            match id {
                ID_TRAY_SHOW => {
                    let _ = tx.send(TrayCmd::Show);
                }
                ID_TRAY_QUIT => {
                    let _ = tx.send(TrayCmd::Quit);
                }
                _ => {}
            }
        }
        let _ = DestroyMenu(menu);
    }
}

/// Create the frameless main window. `geometry` is a saved (x, y, w, h) when available.
pub fn create_window(title: &str, geometry: Option<(i32, i32, i32, i32)>) -> Option<HWND> {
    let hinstance = unsafe { GetModuleHandleW(None).ok()? };
    let class_name = w!("HermesLiteMain");
    let wc = WNDCLASSEXW {
        cbSize: std::mem::size_of::<WNDCLASSEXW>() as u32,
        style: CS_HREDRAW | CS_VREDRAW | CS_DBLCLKS,
        lpfnWndProc: Some(wnd_proc),
        hInstance: hinstance.into(),
        hCursor: unsafe { LoadCursorW(None, IDC_ARROW).unwrap_or_default() },
        hbrBackground: HBRUSH(std::ptr::null_mut()),
        lpszClassName: class_name,
        hIcon: WINDOW_ICON
            .get()
            .map(|h| HICON(*h as *mut core::ffi::c_void))
            .unwrap_or_default(),
        ..Default::default()
    };
    unsafe {
        if RegisterClassExW(&wc) == 0 {
            // Already registered (should not happen in one process, but harmless).
        }
    }
    let (mut x, mut y, mut w, mut h) = geometry.unwrap_or((0, 0, 1180, 780));
    w = w.clamp(480, 10000);
    h = h.clamp(360, 10000);
    if geometry.is_none() {
        let (sw, sh) = unsafe { (GetSystemMetrics(SM_CXSCREEN), GetSystemMetrics(SM_CYSCREEN)) };
        x = ((sw - w) / 2).max(0);
        y = ((sh - h) / 2).max(0);
    }
    let style = WS_POPUP | WS_THICKFRAME | WS_MINIMIZEBOX | WS_MAXIMIZEBOX | WS_CLIPCHILDREN;
    let wide_title = wide(title);
    let hwnd = unsafe {
        CreateWindowExW(
            WS_EX_APPWINDOW,
            class_name,
            PCWSTR(wide_title.as_ptr()),
            style,
            x,
            y,
            w,
            h,
            None,
            None,
            Some(hinstance.into()),
            None,
        )
    };
    match hwnd {
        Ok(h) => {
            MAIN_HWND.store(h.0 as isize, Ordering::SeqCst);
            // Win11: rounded corners for the frameless window; harmless no-op on older builds.
            let pref: i32 = 2; // DWMWCP_ROUND
            unsafe {
                let _ = windows::Win32::Graphics::Dwm::DwmSetWindowAttribute(
                    h,
                    windows::Win32::Graphics::Dwm::DWMWA_WINDOW_CORNER_PREFERENCE,
                    &pref as *const i32 as *const core::ffi::c_void,
                    std::mem::size_of::<i32>() as u32,
                );
            }
            Some(h)
        }
        Err(e) => {
            eprintln!("CreateWindowExW failed: {e}");
            None
        }
    }
}

/// Make the client area of the frameless window transparent so the HTML shell's rounded
/// corners let the desktop show through (paired with a transparent WebView2 background).
pub fn make_client_transparent(hwnd: HWND) {
    use windows::Win32::Graphics::Dwm::{DwmEnableBlurBehindWindow, DWM_BLURBEHIND, DWM_BB_ENABLE, DWM_BB_BLURREGION};
    unsafe {
        let rgn = CreateRectRgn(0, 0, -1, -1);
        let bb = DWM_BLURBEHIND {
            dwFlags: DWM_BB_ENABLE | DWM_BB_BLURREGION,
            fEnable: true.into(),
            hRgnBlur: rgn,
            fTransitionOnMaximized: false.into(),
        };
        let _ = DwmEnableBlurBehindWindow(hwnd, &bb);
        if !rgn.is_invalid() {
            let _ = DeleteObject(rgn.into());
        }
    }
}

/// True while the window is shown (not hidden to the tray).
pub fn is_visible(hwnd: HWND) -> bool {
    unsafe { IsWindowVisible(hwnd).as_bool() }
}

pub fn set_window_icon(hwnd: HWND, icon: HICON) {
    unsafe {
        let _ = SendMessageW(
            hwnd,
            WM_SETICON,
            Some(WPARAM(ICON_BIG as usize)),
            Some(LPARAM(icon.0 as isize)),
        );
        let _ = SendMessageW(
            hwnd,
            WM_SETICON,
            Some(WPARAM(ICON_SMALL as usize)),
            Some(LPARAM(icon.0 as isize)),
        );
    }
}

/// Add the tray icon (icon + tooltip + click/context-menu callback to `hwnd`).
pub fn tray_add(hwnd: HWND, icon: HICON, tooltip: &str, tx: mpsc::Sender<TrayCmd>) -> bool {
    let _ = TRAY_TX.set(tx);
    let _ = TRAY_ICON.set(icon.0 as isize);
    let mut nid = nid(hwnd);
    nid.uFlags = NIF_ICON | NIF_MESSAGE | NIF_TIP;
    nid.uCallbackMessage = WM_TRAY_MSG;
    nid.hIcon = icon;
    let tip: Vec<u16> = tooltip.encode_utf16().take(127).collect();
    nid.szTip[..tip.len()].copy_from_slice(&tip);
    unsafe { Shell_NotifyIconW(NIM_ADD, &nid).as_bool() }
}

fn nid(hwnd: HWND) -> NOTIFYICONDATAW {
    let mut nid = NOTIFYICONDATAW {
        cbSize: std::mem::size_of::<NOTIFYICONDATAW>() as u32,
        hWnd: hwnd,
        uID: TRAY_ID,
        ..Default::default()
    };
    nid
}

/// Tray balloon notification (shown by Windows when the app is unfocused).
pub fn tray_notify(hwnd: HWND, title: &str, body: &str) {
    let mut nid = nid(hwnd);
    nid.uFlags = NIF_INFO;
    nid.dwInfoFlags = NIIF_INFO;
    let ti: Vec<u16> = title.encode_utf16().take(63).collect();
    let bi: Vec<u16> = body.encode_utf16().take(255).collect();
    nid.szInfoTitle[..ti.len()].copy_from_slice(&ti);
    nid.szInfo[..bi.len()].copy_from_slice(&bi);
    unsafe {
        if !Shell_NotifyIconW(NIM_MODIFY, &nid).as_bool() {
            let mut add = self::nid(hwnd);
            add.uFlags = NIF_INFO;
            add.dwInfoFlags = NIIF_INFO;
            add.szInfoTitle = nid.szInfoTitle;
            add.szInfo = nid.szInfo;
            let _ = Shell_NotifyIconW(NIM_ADD, &add);
            let _ = Shell_NotifyIconW(NIM_MODIFY, &nid);
        }
    }
}

/// Classic message loop: drain the queue, run `tick`, then wait ~10 ms for the next message.
pub fn run_loop(mut tick: impl FnMut()) {
    let mut msg = MSG::default();
    loop {
        unsafe {
            while PeekMessageW(&mut msg, None, 0, 0, PM_REMOVE).as_bool() {
                if msg.message == WM_QUIT {
                    return;
                }
                let _ = TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
        }
        tick();
        unsafe {
            MsgWaitForMultipleObjectsEx(None, 10, QS_ALLINPUT, MSG_WAIT_FOR_MULTIPLE_OBJECTS_EX_FLAGS(0));
        }
    }
}

// ---------- icons / images ----------

/// HICON from embedded PNG bytes at the given square size (area-average downscale).
pub fn icon_from_png(bytes: &[u8], size: u32) -> Option<HICON> {
    let rgba = decode_png_rgba(bytes)?;
    let (w, h, px) = rgba;
    let scaled = downscale_square(&px, w as u32, h as u32, size);
    make_icon(&scaled, size as usize, size as usize)
}

/// Decoded PNG -> (width, height, RGBA8 pixels, row-major, top-down).
pub fn decode_png_rgba(bytes: &[u8]) -> Option<(usize, usize, Vec<u8>)> {
    let mut decoder = png::Decoder::new(std::io::Cursor::new(bytes));
    decoder.set_transformations(png::Transformations::EXPAND | png::Transformations::STRIP_16);
    let mut reader = decoder.read_info().ok()?;
    let mut buf = vec![0u8; reader.output_buffer_size()?];
    let info = reader.next_frame(&mut buf).ok()?;
    let data = &buf[..info.buffer_size()];
    let (w, h) = (info.width as usize, info.height as usize);
    let rgba = match info.color_type {
        png::ColorType::Rgba => data.to_vec(),
        png::ColorType::Rgb => data
            .chunks_exact(3)
            .flat_map(|c| [c[0], c[1], c[2], 255])
            .collect(),
        png::ColorType::GrayscaleAlpha => data
            .chunks_exact(2)
            .flat_map(|c| [c[0], c[0], c[0], c[1]])
            .collect(),
        png::ColorType::Grayscale => data.iter().flat_map(|&g| [g, g, g, 255]).collect(),
        _ => return None,
    };
    if rgba.len() != w * h * 4 {
        return None;
    }
    Some((w, h, rgba))
}

fn downscale_square(px: &[u8], w: u32, h: u32, size: u32) -> Vec<u8> {
    let mut out = vec![0u8; (size * size * 4) as usize];
    if w == 0 || h == 0 {
        return out;
    }
    for y in 0..size {
        let y0 = (y as f64 * h as f64 / size as f64).floor() as u32;
        let y1 = (((y + 1) as f64 * h as f64 / size as f64).ceil() as u32).min(h).max(y0 + 1);
        for x in 0..size {
            let x0 = (x as f64 * w as f64 / size as f64).floor() as u32;
            let x1 = (((x + 1) as f64 * w as f64 / size as f64).ceil() as u32).min(w).max(x0 + 1);
            let (mut r, mut g, mut b, mut a, mut n) = (0u64, 0u64, 0u64, 0u64, 0u64);
            for sy in y0..y1 {
                for sx in x0..x1 {
                    let i = ((sy * w + sx) * 4) as usize;
                    r += px[i] as u64;
                    g += px[i + 1] as u64;
                    b += px[i + 2] as u64;
                    a += px[i + 3] as u64;
                    n += 1;
                }
            }
            let n = n.max(1);
            let o = ((y * size + x) * 4) as usize;
            out[o] = (r / n) as u8;
            out[o + 1] = (g / n) as u8;
            out[o + 2] = (b / n) as u8;
            out[o + 3] = (a / n) as u8;
        }
    }
    out
}

/// HICON from RGBA8 pixels (premultiplied colour bitmap + empty mask).
pub fn make_icon(rgba: &[u8], w: usize, h: usize) -> Option<HICON> {
    unsafe {
        let hdc = GetDC(None);
        let bmi = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: w as i32,
                biHeight: -(h as i32),
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };
        let mut bits: *mut core::ffi::c_void = null_mut();
        let bmp = CreateDIBSection(Some(hdc), &bmi, DIB_RGB_COLORS, &mut bits, None, 0).ok()?;
        if bits.is_null() {
            let _ = ReleaseDC(None, hdc);
            return None;
        }
        let dst = std::slice::from_raw_parts_mut(bits as *mut u8, w * h * 4);
        for i in 0..w * h {
            let a = rgba[i * 4 + 3] as u32;
            dst[i * 4] = ((rgba[i * 4 + 2] as u32 * a) / 255) as u8; // B
            dst[i * 4 + 1] = ((rgba[i * 4 + 1] as u32 * a) / 255) as u8; // G
            dst[i * 4 + 2] = ((rgba[i * 4] as u32 * a) / 255) as u8; // R
            dst[i * 4 + 3] = rgba[i * 4 + 3];
        }
        let stride = ((w + 31) / 32) * 4;
        let mask_bits = vec![0u8; stride * h];
        let mask = CreateBitmap(
            w as i32,
            h as i32,
            1,
            1,
            Some(mask_bits.as_ptr() as *const core::ffi::c_void),
        );
        let ii = ICONINFO {
            fIcon: true.into(),
            xHotspot: 0,
            yHotspot: 0,
            hbmMask: mask,
            hbmColor: bmp,
        };
        let icon = CreateIconIndirect(&ii).ok();
        let _ = DeleteObject(bmp.into());
        let _ = DeleteObject(mask.into());
        let _ = ReleaseDC(None, hdc);
        icon
    }
}

/// Encode RGBA8 pixels to PNG bytes.
pub fn encode_png_rgba(rgba: &[u8], w: u32, h: u32) -> Option<Vec<u8>> {
    let mut out = Vec::new();
    {
        let mut enc = png::Encoder::new(&mut out, w, h);
        enc.set_color(png::ColorType::Rgba);
        enc.set_depth(png::BitDepth::Eight);
        let mut writer = enc.write_header().ok()?;
        writer.write_image_data(rgba).ok()?;
    }
    Some(out)
}

/// Capture a rectangle of the screen (physical pixels) as PNG bytes: (png, width, height).
pub fn capture_rect(x: i32, y: i32, w: i32, h: i32) -> Option<(Vec<u8>, u32, u32)> {
    if w <= 0 || h <= 0 {
        return None;
    }
    unsafe {
        let screen = GetDC(None);
        let mem = CreateCompatibleDC(Some(screen));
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
        let mut bits: *mut core::ffi::c_void = null_mut();
        let bmp = CreateDIBSection(Some(mem), &bmi, DIB_RGB_COLORS, &mut bits, None, 0).ok()?;
        let old = SelectObject(mem, bmp.into());
        let ok = BitBlt(mem, 0, 0, w, h, Some(screen), x, y, SRCCOPY | CAPTUREBLT).is_ok();
        let mut out = None;
        if ok && !bits.is_null() {
            let src = std::slice::from_raw_parts(bits as *const u8, (w * h * 4) as usize);
            let mut rgba = vec![0u8; (w * h * 4) as usize];
            for i in 0..(w * h) as usize {
                rgba[i * 4] = src[i * 4 + 2];
                rgba[i * 4 + 1] = src[i * 4 + 1];
                rgba[i * 4 + 2] = src[i * 4];
                rgba[i * 4 + 3] = 255;
            }
            if let Some(png) = encode_png_rgba(&rgba, w as u32, h as u32) {
                out = Some((png, w as u32, h as u32));
            }
        }
        let _ = SelectObject(mem, old);
        let _ = DeleteObject(bmp.into());
        let _ = DeleteDC(mem);
        let _ = ReleaseDC(None, screen);
        out
    }
}

/// Screen coordinates of the client area's top-left corner.
pub fn client_origin(hwnd: HWND) -> (i32, i32) {
    let mut pt = POINT { x: 0, y: 0 };
    unsafe {
        let _ = ClientToScreen(hwnd, &mut pt);
    }
    (pt.x, pt.y)
}

// ---------- clipboard ----------

pub fn clipboard_set_text(text: &str) -> bool {
    arboard::Clipboard::new()
        .and_then(|mut c| c.set_text(text.to_string()))
        .is_ok()
}

/// PNG bytes of the clipboard image, if any.
pub fn clipboard_image_png() -> Option<Vec<u8>> {
    let mut cb = arboard::Clipboard::new().ok()?;
    let img = cb.get_image().ok()?;
    let (w, h) = (img.width as u32, img.height as u32);
    let rgba: Vec<u8> = img.bytes.into_owned();
    // arboard returns RGBA8; PNG wants RGBA
    let _ = Duration::from_millis(0);
    encode_png_rgba(&rgba, w, h)
}

// ---------- video picture-in-picture top-level window ----------

unsafe extern "system" fn pip_wnd_proc(hwnd: HWND, msg: u32, wp: WPARAM, lp: LPARAM) -> LRESULT {
    unsafe {
        match msg {
            WM_NCCALCSIZE if wp.0 != 0 => LRESULT(0),
            WM_CLOSE => {
                // The shell notifies the controller through the webview IPC (pip_close); a
                // native close (Alt+F4) just destroys the window.
                let _ = DestroyWindow(hwnd);
                LRESULT(0)
            }
            _ => DefWindowProcW(hwnd, msg, wp, lp),
        }
    }
}

/// Primary monitor size in physical pixels (for placing the PiP window bottom-right).
pub fn screen_w() -> i32 {
    unsafe { GetSystemMetrics(SM_CXSCREEN) }
}
pub fn screen_h() -> i32 {
    unsafe { GetSystemMetrics(SM_CYSCREEN) }
}

/// Frameless, topmost, skip-taskbar floating window for the video PiP.
pub fn create_pip_window(title: &str, x: i32, y: i32, w: i32, h: i32) -> Option<HWND> {
    let hinstance = unsafe { GetModuleHandleW(None).ok()? };
    let class_name = w!("HermesLitePip");
    let wc = WNDCLASSEXW {
        cbSize: std::mem::size_of::<WNDCLASSEXW>() as u32,
        style: CS_HREDRAW | CS_VREDRAW,
        lpfnWndProc: Some(pip_wnd_proc),
        hInstance: hinstance.into(),
        hCursor: unsafe { LoadCursorW(None, IDC_ARROW).unwrap_or_default() },
        hbrBackground: HBRUSH(std::ptr::null_mut()),
        lpszClassName: class_name,
        ..Default::default()
    };
    unsafe {
        let _ = RegisterClassExW(&wc);
    }
    let wide_title = wide(title);
    let style = WS_POPUP | WS_THICKFRAME | WS_CLIPCHILDREN;
    let ex = WS_EX_TOPMOST | WS_EX_TOOLWINDOW;
    let hwnd = unsafe {
        CreateWindowExW(
            ex,
            class_name,
            PCWSTR(wide_title.as_ptr()),
            style,
            x,
            y,
            w.max(135),
            h.max(135),
            None,
            None,
            Some(hinstance.into()),
            None,
        )
    };
    match hwnd {
        Ok(win) => {
            unsafe {
                let _ = ShowWindow(win, SW_SHOWNOACTIVATE);
                let _ = SetWindowPos(win, None, x, y, w, h, SWP_NOACTIVATE);
            }
            Some(win)
        }
        Err(e) => {
            eprintln!("CreateWindowExW (pip) failed: {e}");
            None
        }
    }
}

pub fn destroy_pip_window(hwnd: HWND) {
    unsafe {
        if !hwnd.0.is_null() {
            let _ = DestroyWindow(hwnd);
        }
    }
}

// ---------- detached browser window ----------

unsafe extern "system" fn browser_wnd_proc(hwnd: HWND, msg: u32, wp: WPARAM, lp: LPARAM) -> LRESULT {
    unsafe {
        match msg {
            WM_NCCALCSIZE if wp.0 != 0 => LRESULT(0),
            WM_GETMINMAXINFO => {
                let mmi = &mut *(lp.0 as *mut MINMAXINFO);
                let monitor = MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST);
                let mut mi = MONITORINFO { cbSize: std::mem::size_of::<MONITORINFO>() as u32, ..Default::default() };
                if GetMonitorInfoW(monitor, &mut mi).as_bool() {
                    let work = mi.rcWork;
                    let mon = mi.rcMonitor;
                    mmi.ptMaxPosition.x = work.left - mon.left;
                    mmi.ptMaxPosition.y = work.top - mon.top;
                    mmi.ptMaxSize.x = work.right - work.left;
                    mmi.ptMaxSize.y = work.bottom - work.top;
                }
                LRESULT(0)
            }
            WM_CLOSE => {
                let _ = DestroyWindow(hwnd);
                LRESULT(0)
            }
            _ => DefWindowProcW(hwnd, msg, wp, lp),
        }
    }
}

/// Frameless top-level window for the undocked browser (its own chrome webview + page webviews).
pub fn create_browser_window(title: &str, x: i32, y: i32, w: i32, h: i32) -> Option<HWND> {
    let hinstance = unsafe { GetModuleHandleW(None).ok()? };
    let class_name = w!("HermesLiteBrowser");
    let wc = WNDCLASSEXW {
        cbSize: std::mem::size_of::<WNDCLASSEXW>() as u32,
        style: CS_HREDRAW | CS_VREDRAW | CS_DBLCLKS,
        lpfnWndProc: Some(browser_wnd_proc),
        hInstance: hinstance.into(),
        hCursor: unsafe { LoadCursorW(None, IDC_ARROW).unwrap_or_default() },
        hbrBackground: HBRUSH(std::ptr::null_mut()),
        lpszClassName: class_name,
        hIcon: WINDOW_ICON.get().map(|h| HICON(*h as *mut core::ffi::c_void)).unwrap_or_default(),
        ..Default::default()
    };
    unsafe {
        let _ = RegisterClassExW(&wc);
    }
    let wide_title = wide(title);
    let style = WS_POPUP | WS_THICKFRAME | WS_MINIMIZEBOX | WS_MAXIMIZEBOX | WS_CLIPCHILDREN;
    let hwnd = unsafe {
        CreateWindowExW(
            WS_EX_APPWINDOW,
            class_name,
            PCWSTR(wide_title.as_ptr()),
            style,
            x,
            y,
            w.max(480),
            h.max(360),
            None,
            None,
            Some(hinstance.into()),
            None,
        )
    };
    match hwnd {
        Ok(win) => {
            unsafe {
                let _ = ShowWindow(win, SW_SHOW);
                let _ = SetForegroundWindow(win);
            }
            Some(win)
        }
        Err(e) => {
            eprintln!("CreateWindowExW (browser) failed: {e}");
            None
        }
    }
}

pub fn destroy_window(hwnd: HWND) {
    unsafe {
        if !hwnd.0.is_null() {
            let _ = DestroyWindow(hwnd);
        }
    }
}

pub fn is_window(hwnd: isize) -> bool {
    unsafe {
        if hwnd == 0 {
            return false;
        }
        IsWindow(Some(HWND(hwnd as *mut core::ffi::c_void))).as_bool()
    }
}
