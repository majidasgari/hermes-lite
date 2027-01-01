// Safe Rust wrappers over the Qt 6 + QtWebEngine (Chromium) C++ shim (qt/hermes_qt.cpp).
#![allow(dead_code)]

use std::cell::Cell;
use std::ffi::{CStr, CString};
use std::os::raw::{c_char, c_double, c_int, c_void};
use std::path::Path;
use std::ptr;
use std::rc::Rc;
use std::time::Duration;

use base64::Engine;

#[repr(C)]
pub struct HqWinRaw { _p: [u8; 0] }
#[repr(C)]
pub struct HqProfileRaw { _p: [u8; 0] }
#[repr(C)]
pub struct HqWebViewRaw { _p: [u8; 0] }
#[repr(C)]
pub struct HqHostRaw { _p: [u8; 0] }
#[repr(C)]
pub struct HqFindBarRaw { _p: [u8; 0] }
#[repr(C)]
pub struct HqStatusPillRaw { _p: [u8; 0] }
#[repr(C)]
pub struct HqSplitFrameRaw { _p: [u8; 0] }
#[repr(C)]
pub struct HqSplitHintRaw { _p: [u8; 0] }
#[repr(C)]
pub struct HqDownloadRaw { _p: [u8; 0] }
#[repr(C)]
pub struct HqPermReqRaw { _p: [u8; 0] }
#[repr(C)]
pub struct HqProtoReqRaw { _p: [u8; 0] }
#[repr(C)]
pub struct HqDeskReqRaw { _p: [u8; 0] }

pub type HqVoidCb = extern "C" fn(*mut c_void);
pub type HqTimerCb = extern "C" fn(*mut c_void) -> c_int;
pub type HqCloseCb = extern "C" fn(*mut c_void) -> c_int;
pub type HqResizeCb = extern "C" fn(c_int, c_int, *mut c_void);
pub type HqStateCb = extern "C" fn(c_int, c_int, *mut c_void);
pub type HqKeyCb = extern "C" fn(u32, u32, u32, *mut c_void) -> c_int;
pub type HqIpcCb = extern "C" fn(*const c_char, *mut c_void);
pub type HqStrCb = extern "C" fn(*const c_char, *mut c_void);
pub type HqBytesCb = extern "C" fn(*const u8, usize, *mut c_void);
pub type HqStrListCb = extern "C" fn(*const *const c_char, usize, *mut c_void);
pub type HqBoolCb = extern "C" fn(c_int, *mut c_void);
pub type HqNotifyCb = extern "C" fn(*const c_char, *const c_char, *const c_char, *const u8, usize, *mut c_void);
pub type HqDownloadCb = extern "C" fn(*mut HqDownloadRaw, *const c_char, *const c_char, *const c_char, i64, *mut c_void);
pub type HqDlProgressCb = extern "C" fn(i64, i64, *mut c_void);
pub type HqDlStateCb = extern "C" fn(c_int, *const c_char, *mut c_void);
pub type HqFindChangedCb = extern "C" fn(*const c_char, *mut c_void);
pub type HqFindStepCb = extern "C" fn(c_int, *mut c_void);

#[repr(C)]
#[derive(Clone, Copy)]
pub struct HqWebCallbacksRaw {
    pub on_load: Option<extern "C" fn(c_int, *const c_char, *mut c_void)>,
    pub on_load_error: Option<extern "C" fn(*const c_char, c_int, c_int, *const c_char, *mut c_void)>,
    pub on_title: Option<extern "C" fn(*const c_char, *mut c_void)>,
    pub on_icon: Option<extern "C" fn(*const u8, usize, *mut c_void)>,
    pub on_hover: Option<extern "C" fn(*const c_char, *mut c_void)>,
    pub on_audio: Option<extern "C" fn(c_int, *mut c_void)>,
    pub on_muted: Option<extern "C" fn(c_int, *mut c_void)>,
    pub on_fullscreen: Option<extern "C" fn(c_int, *mut c_void)>,
    pub on_find_result: Option<extern "C" fn(u32, u32, *mut c_void)>,
    pub on_new_window: Option<extern "C" fn(*const c_char, c_int, *mut c_void)>,
    pub on_create_window: Option<extern "C" fn(c_int, *mut c_void) -> *mut HqWebViewRaw>,
    pub on_window_close_requested: Option<extern "C" fn(*mut c_void)>,
    pub on_nav_request: Option<extern "C" fn(*const c_char, c_int, *mut c_void) -> c_int>,
    pub on_permission: Option<extern "C" fn(*const c_char, *const c_char, *mut HqPermReqRaw, *mut c_void)>,
    pub on_context_menu: Option<extern "C" fn(c_int, c_int, *const c_char, *const c_char, c_int, c_int, c_int, *mut c_void)>,
    pub on_wheel_zoom: Option<extern "C" fn(c_int, *mut c_void)>,
    pub on_destroy: Option<extern "C" fn(*mut c_void)>,
    pub on_pointer_down: Option<extern "C" fn(*mut c_void)>,
    pub on_desktop_media: Option<extern "C" fn(*const c_char, *mut HqDeskReqRaw, *mut c_void)>,
    pub on_cert_error: Option<extern "C" fn(*const c_char, c_int, *const c_char, c_int, c_int, *const c_char, *mut c_void) -> c_int>,
    pub on_protocol_handler: Option<extern "C" fn(*const c_char, *const c_char, *mut HqProtoReqRaw, *mut c_void)>,
}

pub const HQ_MOD_CTRL: u32 = 1 << 0;
pub const HQ_MOD_SHIFT: u32 = 1 << 1;
pub const HQ_MOD_ALT: u32 = 1 << 2;
pub const HQ_MOD_SUPER: u32 = 1 << 3;

pub const HQ_WORLD_MAIN: u32 = 0;
pub const HQ_WORLD_APP: u32 = 1;

extern "C" {
    fn hq_app_set_extra_flags(flags_utf8: *const c_char);
    fn hq_app_init(app_id: *const c_char, proxy_url: *const c_char, proxy_bypass: *const c_char, disable_gpu: c_int);
    fn hq_set_proxy(host: *const c_char, port: c_int);
    fn hq_register_ui_html(host: *const c_char, html_utf8: *const c_char, len: usize);
    fn hq_app_run() -> c_int;
    fn hq_app_quit();
    fn hq_set_dark_theme(dark: c_int);
    fn hq_post_idle(cb: HqVoidCb, ud: *mut c_void);
    fn hq_post_timer(ms: u32, repeat: c_int, cb: HqTimerCb, ud: *mut c_void) -> u64;
    fn hq_cancel_timer(id: u64);
    fn hq_get_versions(qt_buf: *mut c_char, qt_cap: usize, chromium_buf: *mut c_char, ch_cap: usize);
    fn hq_get_widevine_path(buf: *mut c_char, cap: usize);
    fn hq_monitor_workarea(x: *mut c_int, y: *mut c_int, w: *mut c_int, h: *mut c_int);

    fn hq_adblock_set_rules(json_utf8: *const c_char, len: usize);
    fn hq_adblock_set_filter_text(text_utf8: *const c_char, len: usize);
    fn hq_adblock_set_allowlist(hosts_newline_utf8: *const c_char, len: usize);
    fn hq_adblock_set_enabled(enabled: c_int);
    fn hq_identity_set_config(json: *const c_char);
    fn hq_adblock_blocked_count() -> u64;
    fn hq_adblock_host_blocked_count(host: *const c_char) -> u64;
    fn hq_adblock_rule_count() -> u64;

    fn hq_profile_create(storage_name: *const c_char, data_dir: *const c_char, cache_dir: *const c_char, ephemeral: c_int) -> *mut HqProfileRaw;
    fn hq_profile_set_download_cb(p: *mut HqProfileRaw, cb: HqDownloadCb, ud: *mut c_void);
    fn hq_profile_clear_data(p: *mut HqProfileRaw, clear_cookies: c_int, clear_cache: c_int);
    fn hq_profile_clear_site_cookies(p: *mut HqProfileRaw, host: *const c_char);
    fn hq_profile_set_permission(p: *mut HqProfileRaw, origin_url: *const c_char, kind: *const c_char, state: c_int);
    fn hq_profile_set_block_3p_cookies(p: *mut HqProfileRaw, block: c_int);
    fn hq_profile_set_notification_cb(p: *mut HqProfileRaw, cb: HqNotifyCb, ud: *mut c_void);
    fn hq_profile_set_spellcheck(p: *mut HqProfileRaw, enabled: c_int, langs_csv: *const c_char);
    fn hq_spellcheck_available_langs(cb: HqStrCb, ud: *mut c_void);
    fn hq_profile_import_netscape_cookies(p: *mut HqProfileRaw, jar_path: *const c_char) -> c_int;

    fn hq_certs_set_custom_cas(pem_bundle_utf8: *const c_char, len: usize);
    fn hq_cert_fetch(host: *const c_char, port: c_int, proxy_host: *const c_char, proxy_port: c_int, cb: HqStrCb, ud: *mut c_void);
    fn hq_cert_system_cas(cb: HqStrCb, ud: *mut c_void);
    fn hq_cert_system_ca_detail(sha256: *const c_char, cb: HqStrCb, ud: *mut c_void);
    fn hq_cert_parse_data(data: *const u8, len: usize, cb: HqStrCb, ud: *mut c_void);

    fn hq_download_accept(dl: *mut HqDownloadRaw, dir: *const c_char, filename: *const c_char);
    fn hq_download_cancel(dl: *mut HqDownloadRaw);
    fn hq_download_pause(dl: *mut HqDownloadRaw);
    fn hq_download_resume(dl: *mut HqDownloadRaw);
    fn hq_download_is_paused(dl: *mut HqDownloadRaw) -> c_int;
    fn hq_download_set_callbacks(dl: *mut HqDownloadRaw, on_prog: HqDlProgressCb, on_state: HqDlStateCb, ud: *mut c_void);
    fn hq_download_free_handle(dl: *mut HqDownloadRaw);

    fn hq_win_create(
        title: *const c_char,
        w: c_int,
        h: c_int,
        frameless: c_int,
        transparent: c_int,
        desktop_id: *const c_char,
        icon_path: *const c_char,
        keep_above: c_int,
    ) -> *mut HqWinRaw;
    fn hq_win_set_close_cb(win: *mut HqWinRaw, cb: HqCloseCb, ud: *mut c_void);
    fn hq_win_set_resize_cb(win: *mut HqWinRaw, cb: HqResizeCb, ud: *mut c_void);
    fn hq_win_set_state_cb(win: *mut HqWinRaw, cb: HqStateCb, ud: *mut c_void);
    fn hq_win_set_key_cb(win: *mut HqWinRaw, cb: HqKeyCb, ud: *mut c_void);
    fn hq_win_show(win: *mut HqWinRaw);
    fn hq_win_hide(win: *mut HqWinRaw);
    fn hq_win_present(win: *mut HqWinRaw);
    fn hq_win_close(win: *mut HqWinRaw);
    fn hq_win_destroy(win: *mut HqWinRaw);
    fn hq_win_maximize(win: *mut HqWinRaw);
    fn hq_win_unmaximize(win: *mut HqWinRaw);
    fn hq_win_minimize(win: *mut HqWinRaw);
    fn hq_win_fullscreen(win: *mut HqWinRaw);
    fn hq_win_unfullscreen(win: *mut HqWinRaw);
    fn hq_win_is_maximized(win: *mut HqWinRaw) -> c_int;
    fn hq_win_is_fullscreen(win: *mut HqWinRaw) -> c_int;
    fn hq_win_is_visible(win: *mut HqWinRaw) -> c_int;
    fn hq_win_size(win: *mut HqWinRaw, w: *mut c_int, h: *mut c_int);
    fn hq_win_resize(win: *mut HqWinRaw, w: c_int, h: c_int);
    fn hq_win_move(win: *mut HqWinRaw, x: c_int, y: c_int);
    fn hq_win_set_title(win: *mut HqWinRaw, title: *const c_char);
    fn hq_win_set_icon_png(win: *mut HqWinRaw, png_bytes: *const u8, len: usize);
    fn hq_win_set_backdrop(win: *mut HqWinRaw, enabled: c_int, r: c_double, g: c_double, b: c_double);
    fn hq_win_start_move(win: *mut HqWinRaw);
    fn hq_win_start_resize(win: *mut HqWinRaw, edge: *const c_char);
    fn hq_win_add_resize_handles(win: *mut HqWinRaw);
    fn hq_win_raise_overlays(win: *mut HqWinRaw);
    fn hq_win_set_base_webview(win: *mut HqWinRaw, wv: *mut HqWebViewRaw);

    fn hq_host_create(parent: *mut HqWinRaw) -> *mut HqHostRaw;
    fn hq_host_reparent(h: *mut HqHostRaw, new_parent: *mut HqWinRaw);
    fn hq_host_set_rect(h: *mut HqHostRaw, x: c_int, y: c_int, w: c_int, ht: c_int);
    fn hq_host_set_visible(h: *mut HqHostRaw, visible: c_int);
    fn hq_host_is_visible(h: *mut HqHostRaw) -> c_int;
    fn hq_host_add_webview(h: *mut HqHostRaw, wv: *mut HqWebViewRaw);
    fn hq_host_remove_webview(h: *mut HqHostRaw, wv: *mut HqWebViewRaw);
    fn hq_host_set_active_webview(h: *mut HqHostRaw, wv: *mut HqWebViewRaw);

    fn hq_wv_reparent_to_win(wv: *mut HqWebViewRaw, win: *mut HqWinRaw);
    fn hq_wv_return_to_host(wv: *mut HqWebViewRaw, h: *mut HqHostRaw);

    fn hq_status_create(parent: *mut HqWinRaw) -> *mut HqStatusPillRaw;
    fn hq_status_reparent(p: *mut HqStatusPillRaw, new_parent: *mut HqWinRaw);
    fn hq_status_update(p: *mut HqStatusPillRaw, text: *const c_char, rtl: c_int, left: c_int, bottom: c_int, visible: c_int, dark: c_int);
    fn hq_status_update_right(p: *mut HqStatusPillRaw, text: *const c_char, rtl: c_int, right_px: c_int, bottom_px: c_int, maxw: c_int, visible: c_int, dark: c_int);
    fn hq_status_set_click_cb(p: *mut HqStatusPillRaw, cb: HqVoidCb, ud: *mut c_void);

    fn hq_split_frame_create(parent: *mut HqWinRaw) -> *mut HqSplitFrameRaw;
    fn hq_split_frame_reparent(f: *mut HqSplitFrameRaw, new_parent: *mut HqWinRaw);
    fn hq_split_frame_set_rect(f: *mut HqSplitFrameRaw, x: c_int, y: c_int, w: c_int, h: c_int);
    fn hq_split_frame_set_color(f: *mut HqSplitFrameRaw, r: c_int, g: c_int, b: c_int);
    fn hq_split_frame_set_visible(f: *mut HqSplitFrameRaw, visible: c_int);

    fn hq_split_hint_create(parent: *mut HqWinRaw) -> *mut HqSplitHintRaw;
    fn hq_split_hint_reparent(h: *mut HqSplitHintRaw, new_parent: *mut HqWinRaw);
    fn hq_split_hint_show(h: *mut HqSplitHintRaw, x: c_int, y: c_int, w: c_int, ht: c_int, label: *const c_char, dark: c_int);
    fn hq_split_hint_hide(h: *mut HqSplitHintRaw);

    fn hq_findbar_create(
        parent: *mut HqWinRaw,
        on_changed: HqFindChangedCb,
        on_step: HqFindStepCb,
        on_close: HqVoidCb,
        ud: *mut c_void,
    ) -> *mut HqFindBarRaw;
    fn hq_findbar_reparent(b: *mut HqFindBarRaw, new_parent: *mut HqWinRaw);
    fn hq_findbar_set_pos(b: *mut HqFindBarRaw, top: c_int, right: c_int);
    fn hq_findbar_show(b: *mut HqFindBarRaw, placeholder: *const c_char);
    fn hq_findbar_hide(b: *mut HqFindBarRaw);
    fn hq_findbar_set_count(b: *mut HqFindBarRaw, text: *const c_char);
    fn hq_findbar_set_dark(b: *mut HqFindBarRaw, dark: c_int);
    fn hq_findbar_text(b: *mut HqFindBarRaw, buf: *mut c_char, cap: usize);
    fn hq_findbar_case_sensitive(b: *mut HqFindBarRaw) -> c_int;

    fn hq_wv_create(profile: *mut HqProfileRaw, transparent: c_int, is_web_tab: c_int, on_ipc: Option<HqIpcCb>, ipc_ud: *mut c_void) -> *mut HqWebViewRaw;
    fn hq_wv_set_callbacks(wv: *mut HqWebViewRaw, cbs: *const HqWebCallbacksRaw, ud: *mut c_void);
    fn hq_wv_destroy(wv: *mut HqWebViewRaw);
    fn hq_wv_load_url(wv: *mut HqWebViewRaw, url: *const c_char);
    fn hq_wv_load_html(wv: *mut HqWebViewRaw, html: *const c_char, base_url: *const c_char);
    fn hq_wv_eval(wv: *mut HqWebViewRaw, js: *const c_char);
    fn hq_wv_eval_cb(wv: *mut HqWebViewRaw, js: *const c_char, cb: HqStrCb, ud: *mut c_void);
    fn hq_wv_eval_world(wv: *mut HqWebViewRaw, js: *const c_char, world_id: u32);
    fn hq_wv_eval_world_cb(wv: *mut HqWebViewRaw, js: *const c_char, world_id: u32, cb: HqStrCb, ud: *mut c_void);
    fn hq_wv_back(wv: *mut HqWebViewRaw);
    fn hq_wv_forward(wv: *mut HqWebViewRaw);
    fn hq_wv_reload(wv: *mut HqWebViewRaw);
    fn hq_wv_reload_hard(wv: *mut HqWebViewRaw);
    fn hq_wv_stop(wv: *mut HqWebViewRaw);
    fn hq_wv_can_back(wv: *mut HqWebViewRaw) -> c_int;
    fn hq_wv_can_forward(wv: *mut HqWebViewRaw) -> c_int;
    fn hq_wv_url(wv: *mut HqWebViewRaw, buf: *mut c_char, cap: usize);
    fn hq_wv_title(wv: *mut HqWebViewRaw, buf: *mut c_char, cap: usize);
    fn hq_wv_zoom(wv: *mut HqWebViewRaw) -> c_double;
    fn hq_wv_set_zoom(wv: *mut HqWebViewRaw, zoom: c_double);
    fn hq_wv_mouse_click(wv: *mut HqWebViewRaw, css_x: c_double, css_y: c_double, kind: c_int) -> c_int;
    fn hq_wv_is_playing_audio(wv: *mut HqWebViewRaw) -> c_int;
    fn hq_wv_is_muted(wv: *mut HqWebViewRaw) -> c_int;
    fn hq_wv_set_muted(wv: *mut HqWebViewRaw, muted: c_int);
    fn hq_wv_set_js_popups(wv: *mut HqWebViewRaw, allow: c_int);
    fn hq_wv_set_autoplay_blocked(wv: *mut HqWebViewRaw, blocked: c_int);
    fn hq_wv_set_webrtc_public_only(wv: *mut HqWebViewRaw, enabled: c_int);
    fn hq_wv_set_lifecycle(wv: *mut HqWebViewRaw, state: c_int);
    fn hq_wv_lifecycle(wv: *mut HqWebViewRaw) -> c_int;
    fn hq_wv_set_bg(wv: *mut HqWebViewRaw, r: c_int, g: c_int, b: c_int, a: c_int);
    fn hq_wv_focus(wv: *mut HqWebViewRaw);
    fn hq_wv_find(wv: *mut HqWebViewRaw, q: *const c_char, forward: c_int);
    fn hq_wv_find_ex(wv: *mut HqWebViewRaw, q: *const c_char, forward: c_int, case_sensitive: c_int);
    fn hq_wv_find_stop(wv: *mut HqWebViewRaw);
    fn hq_wv_replace_misspelled(wv: *mut HqWebViewRaw, word: *const c_char);
    fn hq_wv_last_ctx_spell(wv: *mut HqWebViewRaw, cb: HqStrCb, ud: *mut c_void);
    fn hq_wv_history_items(wv: *mut HqWebViewRaw, forward: c_int, cb: HqStrCb, ud: *mut c_void);
    fn hq_wv_history_go(wv: *mut HqWebViewRaw, offset: c_int);
    fn hq_wv_print(wv: *mut HqWebViewRaw, parent: *mut HqWinRaw);
    fn hq_wv_print_to_pdf(wv: *mut HqWebViewRaw, path: *const c_char, landscape: c_int, cb: HqBoolCb, ud: *mut c_void);
    fn hq_wv_open_devtools(wv: *mut HqWebViewRaw);
    fn hq_wv_snapshot_png(wv: *mut HqWebViewRaw, max_w: c_int, cb: HqBytesCb, ud: *mut c_void);
    fn hq_wv_favicon_png(wv: *mut HqWebViewRaw, cb: HqBytesCb, ud: *mut c_void);
    fn hq_wv_set_user_styles(wv: *mut HqWebViewRaw, css_utf8: *const c_char);
    fn hq_wv_set_pip_script(wv: *mut HqWebViewRaw, pip_js: *const c_char);
    fn hq_wv_set_identity_script(wv: *mut HqWebViewRaw, js: *const c_char);
    fn hq_wv_std_action(wv: *mut HqWebViewRaw, action: c_int);
    fn hq_wv_request_close(wv: *mut HqWebViewRaw);

    fn hq_perm_reply(req: *mut HqPermReqRaw, allow: c_int);
    fn hq_protoreq_reply(req: *mut HqProtoReqRaw, accept: c_int);
    fn hq_deskreq_pick(req: *mut HqDeskReqRaw, title: *const c_char, screens_label: *const c_char, windows_label: *const c_char, share_label: *const c_char, cancel_label: *const c_char, rtl: c_int);
    fn hq_deskreq_cancel(req: *mut HqDeskReqRaw);
    fn hq_wv_screen_share_start(wv: *mut HqWebViewRaw);
    fn hq_wv_screen_share_stop(wv: *mut HqWebViewRaw);

    fn hq_file_dialog(
        parent: *mut HqWinRaw,
        mode: c_int,
        title: *const c_char,
        dir: *const c_char,
        default_name: *const c_char,
        filter: *const c_char,
        cb: HqStrListCb,
        ud: *mut c_void,
    );
    fn hq_confirm_dialog(
        parent: *mut HqWinRaw,
        title: *const c_char,
        message: *const c_char,
        yes_lbl: *const c_char,
        no_lbl: *const c_char,
        cb: HqBoolCb,
        ud: *mut c_void,
    );
    fn hq_popup_menu(
        parent: *mut HqWinRaw,
        items_json: *const c_char,
        x: c_int,
        y: c_int,
        rtl: c_int,
        align_end: c_int,
        cb: HqStrCb,
        ud: *mut c_void,
    );
    fn hq_clipboard_set_text(text: *const c_char);
    fn hq_clipboard_set_image_png(png_bytes: *const u8, len: usize);
    fn hq_clipboard_has_image() -> c_int;
    fn hq_clipboard_read_image_png(cb: HqBytesCb, ud: *mut c_void);
    fn hq_clipboard_read_uris(cb: HqStrListCb, ud: *mut c_void);
    fn hq_clipboard_read_text(cb: HqStrCb, ud: *mut c_void);
    fn hq_icon_theme_png(icon_name: *const c_char, size: c_int, cb: HqBytesCb, ud: *mut c_void);
    fn hq_win_show_toast(
        win: *mut HqWinRaw,
        text: *const c_char,
        action_label: *const c_char,
        rtl: c_int,
        dark: c_int,
        duration_ms: c_int,
        on_action: Option<HqVoidCb>,
        on_drop: Option<HqVoidCb>,
        ud: *mut c_void,
    );
    fn hq_prompt_dialog(
        parent: *mut HqWinRaw,
        title: *const c_char,
        message: *const c_char,
        initial_text: *const c_char,
        ok_lbl: *const c_char,
        cancel_lbl: *const c_char,
        cb: HqStrCb,
        ud: *mut c_void,
    );
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct HqRect {
    x: i32,
    y: i32,
    w: i32,
    h: i32,
}

impl HqRect {
    pub fn new(x: i32, y: i32, w: i32, h: i32) -> Self {
        Self { x, y, w, h }
    }
    pub fn x(&self) -> i32 { self.x }
    pub fn y(&self) -> i32 { self.y }
    pub fn width(&self) -> i32 { self.w }
    pub fn height(&self) -> i32 { self.h }
}

fn cstr(s: &str) -> CString {
    CString::new(s.replace('\0', "")).unwrap_or_else(|_| CString::new("").unwrap())
}

unsafe fn from_cstr(p: *const c_char) -> String {
    if p.is_null() {
        String::new()
    } else {
        CStr::from_ptr(p).to_string_lossy().into_owned()
    }
}

pub fn app_set_extra_flags(flags: &str) {
    let f = cstr(flags);
    unsafe { hq_app_set_extra_flags(f.as_ptr()) };
}

pub fn app_init(app_id: &str, proxy_url: &str, proxy_bypass: &str, disable_gpu: bool) {
    let a = cstr(app_id);
    let p = cstr(proxy_url);
    let b = cstr(proxy_bypass);
    unsafe { hq_app_init(a.as_ptr(), p.as_ptr(), b.as_ptr(), if disable_gpu { 1 } else { 0 }) };
}

pub fn set_proxy(host: &str, port: u16) {
    let h = cstr(host);
    unsafe { hq_set_proxy(h.as_ptr(), port as c_int) };
}

pub fn register_ui_html(host: &str, html: &str) {
    let h = cstr(host);
    unsafe { hq_register_ui_html(h.as_ptr(), html.as_ptr() as *const c_char, html.len()) };
}

pub fn app_run() -> i32 {
    unsafe { hq_app_run() }
}

pub fn app_quit() {
    unsafe { hq_app_quit() };
}

pub fn set_dark_theme(dark: bool) {
    unsafe { hq_set_dark_theme(if dark { 1 } else { 0 }) };
}

pub fn versions() -> (String, String) {
    let mut qt = vec![0u8; 64];
    let mut ch = vec![0u8; 64];
    unsafe {
        hq_get_versions(
            qt.as_mut_ptr() as *mut c_char, qt.len(),
            ch.as_mut_ptr() as *mut c_char, ch.len(),
        );
    }
    let qt_s = unsafe { from_cstr(qt.as_ptr() as *const c_char) };
    let ch_s = unsafe { from_cstr(ch.as_ptr() as *const c_char) };
    (qt_s, ch_s)
}

pub fn widevine_path() -> String {
    let mut buf = vec![0u8; 1024];
    unsafe { hq_get_widevine_path(buf.as_mut_ptr() as *mut c_char, buf.len()) };
    unsafe { from_cstr(buf.as_ptr() as *const c_char) }
}

pub fn monitor_workarea() -> (i32, i32, i32, i32) {
    let (mut x, mut y, mut w, mut h) = (0, 0, 1920, 1080);
    unsafe { hq_monitor_workarea(&mut x, &mut y, &mut w, &mut h) };
    (x, y, w, h)
}

pub fn adblock_set_rules(json: &str) {
    unsafe { hq_adblock_set_rules(json.as_ptr() as *const c_char, json.len()) };
}

pub fn adblock_set_filter_text(text: &str) {
    unsafe { hq_adblock_set_filter_text(text.as_ptr() as *const c_char, text.len()) };
}

pub fn adblock_set_allowlist(hosts: &[String]) {
    let joined = hosts.join("\n");
    unsafe { hq_adblock_set_allowlist(joined.as_ptr() as *const c_char, joined.len()) };
}

pub fn adblock_set_enabled(enabled: bool) {
    unsafe { hq_adblock_set_enabled(if enabled { 1 } else { 0 }) };
}

pub fn identity_set_config(json: &str) {
    let c = cstr(json);
    unsafe { hq_identity_set_config(c.as_ptr()) };
}

pub fn adblock_blocked_count() -> u64 {
    unsafe { hq_adblock_blocked_count() }
}

pub fn adblock_host_blocked_count(host: &str) -> u64 {
    let h = cstr(host);
    unsafe { hq_adblock_host_blocked_count(h.as_ptr()) }
}

pub fn adblock_rule_count() -> u64 {
    unsafe { hq_adblock_rule_count() }
}

pub fn post_idle<F: FnOnce() + 'static>(f: F) {
    extern "C" fn tramp(ud: *mut c_void) {
        let f = unsafe { Box::from_raw(ud as *mut Box<dyn FnOnce()>) };
        f();
    }
    let boxed: Box<Box<dyn FnOnce()>> = Box::new(Box::new(f));
    unsafe { hq_post_idle(tramp, Box::into_raw(boxed) as *mut c_void) };
}

pub fn timeout_once<F: FnOnce() + 'static>(dur: Duration, f: F) -> u64 {
    extern "C" fn tramp(ud: *mut c_void) -> c_int {
        let f = unsafe { Box::from_raw(ud as *mut Box<dyn FnOnce()>) };
        f();
        0
    }
    let ms = dur.as_millis().min(u32::MAX as u128) as u32;
    let boxed: Box<Box<dyn FnOnce()>> = Box::new(Box::new(f));
    unsafe { hq_post_timer(ms, 0, tramp, Box::into_raw(boxed) as *mut c_void) }
}

pub fn timeout_repeat<F: FnMut() -> bool + 'static>(dur: Duration, f: F) -> u64 {
    extern "C" fn tramp(ud: *mut c_void) -> c_int {
        let f = unsafe { &mut *(ud as *mut Box<dyn FnMut() -> bool>) };
        let keep = f();
        if !keep {
            let _ = unsafe { Box::from_raw(ud as *mut Box<dyn FnMut() -> bool>) };
            return 0;
        }
        1
    }
    let ms = dur.as_millis().min(u32::MAX as u128) as u32;
    let boxed: Box<Box<dyn FnMut() -> bool>> = Box::new(Box::new(f));
    unsafe { hq_post_timer(ms, 1, tramp, Box::into_raw(boxed) as *mut c_void) }
}

pub fn cancel_timer(id: u64) {
    if id != 0 { unsafe { hq_cancel_timer(id) }; }
}

#[derive(Clone, Copy)]
pub struct HqPermReq(pub *mut HqPermReqRaw);

impl HqPermReq {
    pub fn reply(self, allow: bool) {
        if !self.0.is_null() {
            unsafe { hq_perm_reply(self.0, if allow { 1 } else { 0 }) };
        }
    }
}

#[derive(Clone, Copy)]
pub struct HqProtoReq(pub *mut HqProtoReqRaw);

impl HqProtoReq {
    pub fn reply(self, accept: bool) {
        if !self.0.is_null() {
            unsafe { hq_protoreq_reply(self.0, if accept { 1 } else { 0 }) };
        }
    }
}

#[derive(Clone, Copy)]
pub struct HqDeskReq(pub *mut HqDeskReqRaw);

impl HqDeskReq {
    pub fn pick(self, title: &str, screens: &str, windows: &str, share: &str, cancel: &str, rtl: bool) {
        if self.0.is_null() { return; }
        let (t, s, w, sh, ca) = (cstr(title), cstr(screens), cstr(windows), cstr(share), cstr(cancel));
        unsafe { hq_deskreq_pick(self.0, t.as_ptr(), s.as_ptr(), w.as_ptr(), sh.as_ptr(), ca.as_ptr(), if rtl { 1 } else { 0 }) };
    }
    pub fn cancel(self) {
        if !self.0.is_null() { unsafe { hq_deskreq_cancel(self.0) }; }
    }
}

#[derive(Clone)]
pub struct HqDownload {
    raw: *mut HqDownloadRaw,
}

impl HqDownload {
    pub fn accept(&self, dir: &Path, filename: &str) {
        let d = cstr(&dir.to_string_lossy());
        let f = cstr(filename);
        unsafe { hq_download_accept(self.raw, d.as_ptr(), f.as_ptr()) };
    }
    pub fn cancel(&self) {
        unsafe { hq_download_cancel(self.raw) };
    }
    pub fn pause(&self) {
        unsafe { hq_download_pause(self.raw) };
    }
    pub fn resume(&self) {
        unsafe { hq_download_resume(self.raw) };
    }
    pub fn is_paused(&self) -> bool {
        unsafe { hq_download_is_paused(self.raw) != 0 }
    }
    pub fn set_callbacks<P, S>(&self, on_prog: P, on_state: S)
    where
        P: FnMut(i64, i64) + 'static,
        S: FnMut(i32, &str) + 'static,
    {
        struct State {
            on_prog: Box<dyn FnMut(i64, i64)>,
            on_state: Box<dyn FnMut(i32, &str)>,
        }
        extern "C" fn p_tramp(rec: i64, tot: i64, ud: *mut c_void) {
            let st = unsafe { &mut *(ud as *mut State) };
            (st.on_prog)(rec, tot);
        }
        extern "C" fn s_tramp(code: c_int, err: *const c_char, ud: *mut c_void) {
            let st = unsafe { &mut *(ud as *mut State) };
            let e = unsafe { from_cstr(err) };
            (st.on_state)(code, &e);
        }
        let st = Box::new(State {
            on_prog: Box::new(on_prog),
            on_state: Box::new(on_state),
        });
        unsafe { hq_download_set_callbacks(self.raw, p_tramp, s_tramp, Box::into_raw(st) as *mut c_void) };
    }
    pub fn free_handle(self) {
        unsafe { hq_download_free_handle(self.raw) };
    }
}

#[derive(Clone)]
pub struct HqProfile {
    raw: *mut HqProfileRaw,
}

impl HqProfile {
    pub fn new_persistent(name: &str, data_dir: &Path, cache_dir: &Path) -> Self {
        let n = cstr(name);
        let d = cstr(&data_dir.to_string_lossy());
        let c = cstr(&cache_dir.to_string_lossy());
        Self { raw: unsafe { hq_profile_create(n.as_ptr(), d.as_ptr(), c.as_ptr(), 0) } }
    }
    pub fn new_ephemeral() -> Self {
        let n = cstr("ephemeral");
        Self { raw: unsafe { hq_profile_create(n.as_ptr(), ptr::null(), ptr::null(), 1) } }
    }
    pub fn set_download_cb<F>(&self, f: F)
    where
        F: Fn(HqDownload, &str, &str, &str, i64) + 'static,
    {
        extern "C" fn tramp(
            dl: *mut HqDownloadRaw,
            url: *const c_char,
            name: *const c_char,
            mime: *const c_char,
            total: i64,
            ud: *mut c_void,
        ) {
            let f = unsafe { &*(ud as *const Box<dyn Fn(HqDownload, &str, &str, &str, i64)>) };
            let u = unsafe { from_cstr(url) };
            let n = unsafe { from_cstr(name) };
            let m = unsafe { from_cstr(mime) };
            f(HqDownload { raw: dl }, &u, &n, &m, total);
        }
        let b: Box<Box<dyn Fn(HqDownload, &str, &str, &str, i64)>> = Box::new(Box::new(f));
        unsafe { hq_profile_set_download_cb(self.raw, tramp, Box::into_raw(b) as *mut c_void) };
    }
    pub fn clear_data(&self, cookies: bool, cache: bool) {
        unsafe { hq_profile_clear_data(self.raw, if cookies { 1 } else { 0 }, if cache { 1 } else { 0 }) };
    }
    pub fn clear_site_cookies(&self, host: &str) {
        let h = cstr(host);
        unsafe { hq_profile_clear_site_cookies(self.raw, h.as_ptr()) };
    }
    pub fn set_permission(&self, origin_url: &str, kind: &str, state: i32) {
        let o = cstr(origin_url);
        let k = cstr(kind);
        unsafe { hq_profile_set_permission(self.raw, o.as_ptr(), k.as_ptr(), state) };
    }
    pub fn set_block_3p_cookies(&self, block: bool) {
        unsafe { hq_profile_set_block_3p_cookies(self.raw, if block { 1 } else { 0 }) };
    }
    pub fn set_notification_cb<F>(&self, f: F)
    where
        F: Fn(&str, &str, &str, &[u8]) + 'static,
    {
        extern "C" fn tramp(
            origin: *const c_char,
            title: *const c_char,
            msg: *const c_char,
            icon: *const u8,
            icon_len: usize,
            ud: *mut c_void,
        ) {
            let f = unsafe { &*(ud as *const Box<dyn Fn(&str, &str, &str, &[u8])>) };
            let o = unsafe { from_cstr(origin) };
            let t = unsafe { from_cstr(title) };
            let m = unsafe { from_cstr(msg) };
            let slice = if !icon.is_null() && icon_len > 0 {
                unsafe { std::slice::from_raw_parts(icon, icon_len) }
            } else {
                &[]
            };
            f(&o, &t, &m, slice);
        }
        let b: Box<Box<dyn Fn(&str, &str, &str, &[u8])>> = Box::new(Box::new(f));
        unsafe { hq_profile_set_notification_cb(self.raw, tramp, Box::into_raw(b) as *mut c_void) };
    }
    pub fn set_spellcheck(&self, enabled: bool, langs_csv: &str) {
        let l = cstr(langs_csv);
        unsafe { hq_profile_set_spellcheck(self.raw, if enabled { 1 } else { 0 }, l.as_ptr()) };
    }
    pub fn import_netscape_cookies(&self, jar_path: &Path) -> i32 {
        let p = cstr(&jar_path.to_string_lossy());
        unsafe { hq_profile_import_netscape_cookies(self.raw, p.as_ptr()) }
    }
}

pub fn certs_set_custom_cas(pem_bundle: &str) {
    unsafe { hq_certs_set_custom_cas(pem_bundle.as_ptr() as *const c_char, pem_bundle.len()) };
}

extern "C" fn str_once_tramp(s: *const c_char, ud: *mut c_void) {
    let f = unsafe { Box::from_raw(ud as *mut Box<dyn FnOnce(&str)>) };
    let val = unsafe { from_cstr(s) };
    f(&val);
}

pub fn cert_fetch<F: FnOnce(&str) + 'static>(host: &str, port: u16, proxy: Option<(&str, u16)>, cb: F) {
    let h = cstr(host);
    let (ph_owned, pport) = match proxy {
        Some((ph, pp)) if !ph.is_empty() && pp > 0 => (Some(cstr(ph)), pp as c_int),
        _ => (None, 0),
    };
    let ph_ptr = ph_owned.as_ref().map(|c| c.as_ptr()).unwrap_or(ptr::null());
    let boxed: Box<Box<dyn FnOnce(&str)>> = Box::new(Box::new(cb));
    unsafe { hq_cert_fetch(h.as_ptr(), port as c_int, ph_ptr, pport, str_once_tramp, Box::into_raw(boxed) as *mut c_void) };
}

pub fn cert_system_cas<F: FnOnce(&str) + 'static>(cb: F) {
    let boxed: Box<Box<dyn FnOnce(&str)>> = Box::new(Box::new(cb));
    unsafe { hq_cert_system_cas(str_once_tramp, Box::into_raw(boxed) as *mut c_void) };
}

pub fn cert_system_ca_detail<F: FnOnce(&str) + 'static>(sha256: &str, cb: F) {
    let fp = cstr(sha256);
    let boxed: Box<Box<dyn FnOnce(&str)>> = Box::new(Box::new(cb));
    unsafe { hq_cert_system_ca_detail(fp.as_ptr(), str_once_tramp, Box::into_raw(boxed) as *mut c_void) };
}

pub fn cert_parse_data<F: FnOnce(&str) + 'static>(data: &[u8], cb: F) {
    let boxed: Box<Box<dyn FnOnce(&str)>> = Box::new(Box::new(cb));
    unsafe { hq_cert_parse_data(data.as_ptr(), data.len(), str_once_tramp, Box::into_raw(boxed) as *mut c_void) };
}

#[derive(Clone)]
pub struct HqWin {
    raw: Rc<Cell<*mut HqWinRaw>>,
}

impl HqWin {
    fn ptr(&self) -> *mut HqWinRaw {
        self.raw.get()
    }
    pub fn new(
        title: &str,
        w: i32,
        h: i32,
        frameless: bool,
        transparent: bool,
        desktop_id: &str,
        icon_path: Option<&Path>,
        keep_above: bool,
    ) -> Self {
        let t = cstr(title);
        let d = cstr(desktop_id);
        let ic = icon_path.map(|p| cstr(&p.to_string_lossy()));
        let ic_ptr = ic.as_ref().map(|c| c.as_ptr()).unwrap_or(ptr::null());
        Self {
            raw: Rc::new(Cell::new(unsafe {
                hq_win_create(
                    t.as_ptr(), w, h,
                    if frameless { 1 } else { 0 },
                    if transparent { 1 } else { 0 },
                    d.as_ptr(), ic_ptr,
                    if keep_above { 1 } else { 0 },
                )
            })),
        }
    }
    pub fn set_close_cb<F: Fn() -> bool + 'static>(&self, f: F) {
        let p = self.ptr();
        if p.is_null() { return; }
        extern "C" fn tramp(ud: *mut c_void) -> c_int {
            let f = unsafe { &*(ud as *const Box<dyn Fn() -> bool>) };
            if f() { 1 } else { 0 }
        }
        let b: Box<Box<dyn Fn() -> bool>> = Box::new(Box::new(f));
        unsafe { hq_win_set_close_cb(p, tramp, Box::into_raw(b) as *mut c_void) };
    }
    pub fn set_resize_cb<F: Fn(i32, i32) + 'static>(&self, f: F) {
        let p = self.ptr();
        if p.is_null() { return; }
        extern "C" fn tramp(w: c_int, h: c_int, ud: *mut c_void) {
            let f = unsafe { &*(ud as *const Box<dyn Fn(i32, i32)>) };
            f(w, h);
        }
        let b: Box<Box<dyn Fn(i32, i32)>> = Box::new(Box::new(f));
        unsafe { hq_win_set_resize_cb(p, tramp, Box::into_raw(b) as *mut c_void) };
    }
    pub fn set_state_cb<F: Fn(bool, bool) + 'static>(&self, f: F) {
        let p = self.ptr();
        if p.is_null() { return; }
        extern "C" fn tramp(mx: c_int, fs: c_int, ud: *mut c_void) {
            let f = unsafe { &*(ud as *const Box<dyn Fn(bool, bool)>) };
            f(mx != 0, fs != 0);
        }
        let b: Box<Box<dyn Fn(bool, bool)>> = Box::new(Box::new(f));
        unsafe { hq_win_set_state_cb(p, tramp, Box::into_raw(b) as *mut c_void) };
    }
    pub fn set_key_cb<F: Fn(u32, u32, u32) -> bool + 'static>(&self, f: F) {
        let p = self.ptr();
        if p.is_null() { return; }
        extern "C" fn tramp(key: u32, sc: u32, mods: u32, ud: *mut c_void) -> c_int {
            let f = unsafe { &*(ud as *const Box<dyn Fn(u32, u32, u32) -> bool>) };
            if f(key, sc, mods) { 1 } else { 0 }
        }
        let b: Box<Box<dyn Fn(u32, u32, u32) -> bool>> = Box::new(Box::new(f));
        unsafe { hq_win_set_key_cb(p, tramp, Box::into_raw(b) as *mut c_void) };
    }
    pub fn show(&self) { let p = self.ptr(); if !p.is_null() { unsafe { hq_win_show(p) }; } }
    pub fn hide(&self) { let p = self.ptr(); if !p.is_null() { unsafe { hq_win_hide(p) }; } }
    pub fn present(&self) { let p = self.ptr(); if !p.is_null() { unsafe { hq_win_present(p) }; } }
    pub fn close(&self) { let p = self.ptr(); if !p.is_null() { unsafe { hq_win_close(p) }; } }
    pub fn destroy(&self) {
        let p = self.raw.replace(ptr::null_mut());
        if !p.is_null() {
            unsafe { hq_win_destroy(p) };
        }
    }
    pub fn maximize(&self) { let p = self.ptr(); if !p.is_null() { unsafe { hq_win_maximize(p) }; } }
    pub fn unmaximize(&self) { let p = self.ptr(); if !p.is_null() { unsafe { hq_win_unmaximize(p) }; } }
    pub fn minimize(&self) { let p = self.ptr(); if !p.is_null() { unsafe { hq_win_minimize(p) }; } }
    pub fn fullscreen(&self) { let p = self.ptr(); if !p.is_null() { unsafe { hq_win_fullscreen(p) }; } }
    pub fn unfullscreen(&self) { let p = self.ptr(); if !p.is_null() { unsafe { hq_win_unfullscreen(p) }; } }
    pub fn is_maximized(&self) -> bool { let p = self.ptr(); !p.is_null() && unsafe { hq_win_is_maximized(p) != 0 } }
    pub fn is_fullscreen(&self) -> bool { let p = self.ptr(); !p.is_null() && unsafe { hq_win_is_fullscreen(p) != 0 } }
    pub fn is_visible(&self) -> bool { let p = self.ptr(); !p.is_null() && unsafe { hq_win_is_visible(p) != 0 } }
    pub fn size(&self) -> (i32, i32) {
        let p = self.ptr();
        if p.is_null() { return (0, 0); }
        let (mut w, mut h) = (0, 0);
        unsafe { hq_win_size(p, &mut w, &mut h) };
        (w, h)
    }
    pub fn resize(&self, w: i32, h: i32) { let p = self.ptr(); if !p.is_null() { unsafe { hq_win_resize(p, w, h) }; } }
    pub fn move_to(&self, x: i32, y: i32) { let p = self.ptr(); if !p.is_null() { unsafe { hq_win_move(p, x, y) }; } }
    pub fn set_title(&self, title: &str) {
        let p = self.ptr();
        if p.is_null() { return; }
        let t = cstr(title);
        unsafe { hq_win_set_title(p, t.as_ptr()) };
    }
    pub fn set_icon_png(&self, png: &[u8]) {
        let p = self.ptr();
        if p.is_null() || png.is_empty() { return; }
        unsafe { hq_win_set_icon_png(p, png.as_ptr(), png.len()) };
    }
    pub fn set_backdrop(&self, enabled: bool, r: f64, g: f64, b: f64) {
        let p = self.ptr();
        if !p.is_null() {
            unsafe { hq_win_set_backdrop(p, if enabled { 1 } else { 0 }, r, g, b) };
        }
    }
    pub fn start_move(&self) { let p = self.ptr(); if !p.is_null() { unsafe { hq_win_start_move(p) }; } }
    pub fn start_resize(&self, edge: &str) {
        let p = self.ptr();
        if p.is_null() { return; }
        let e = cstr(edge);
        unsafe { hq_win_start_resize(p, e.as_ptr()) };
    }
    pub fn add_resize_handles(&self) { let p = self.ptr(); if !p.is_null() { unsafe { hq_win_add_resize_handles(p) }; } }
    pub fn raise_overlays(&self) { let p = self.ptr(); if !p.is_null() { unsafe { hq_win_raise_overlays(p) }; } }
    pub fn set_base_webview(&self, wv: &HqWebView) {
        let p = self.ptr();
        let wp = wv.ptr();
        if !p.is_null() && !wp.is_null() {
            unsafe { hq_win_set_base_webview(p, wp) };
        }
    }
    pub fn show_toast(
        &self,
        text: &str,
        action_label: Option<&str>,
        rtl: bool,
        dark: bool,
        duration_ms: i32,
        on_action: Option<Box<dyn FnMut()>>,
    ) {
        let p = self.ptr();
        if p.is_null() || text.is_empty() {
            return;
        }
        struct ToastCtx {
            on_action: Option<Box<dyn FnMut()>>,
        }
        extern "C" fn act_tramp(ud: *mut c_void) {
            if ud.is_null() { return; }
            let ctx = unsafe { &mut *(ud as *mut ToastCtx) };
            if let Some(f) = ctx.on_action.as_mut() {
                f();
            }
        }
        extern "C" fn drop_tramp(ud: *mut c_void) {
            if ud.is_null() { return; }
            unsafe { drop(Box::from_raw(ud as *mut ToastCtx)); }
        }
        let t = cstr(text);
        let a = action_label.filter(|s| !s.is_empty()).map(cstr);
        let a_ptr = a.as_ref().map(|c| c.as_ptr()).unwrap_or(std::ptr::null());
        let ctx = Box::into_raw(Box::new(ToastCtx { on_action })) as *mut c_void;
        unsafe {
            hq_win_show_toast(
                p,
                t.as_ptr(),
                a_ptr,
                if rtl { 1 } else { 0 },
                if dark { 1 } else { 0 },
                duration_ms,
                Some(act_tramp),
                Some(drop_tramp),
                ctx,
            );
        }
    }
    pub fn raw(&self) -> *mut HqWinRaw { self.ptr() }
}

#[derive(Clone)]
pub struct HqHost {
    raw: *mut HqHostRaw,
}

impl HqHost {
    pub fn new(parent: &HqWin) -> Self {
        Self { raw: unsafe { hq_host_create(parent.ptr()) } }
    }
    pub fn reparent(&self, new_parent: &HqWin) {
        let p = new_parent.ptr();
        if !p.is_null() {
            unsafe { hq_host_reparent(self.raw, p) };
        }
    }
    pub fn set_rect(&self, r: HqRect) {
        unsafe { hq_host_set_rect(self.raw, r.x(), r.y(), r.width(), r.height()) };
    }
    pub fn set_visible(&self, vis: bool) {
        unsafe { hq_host_set_visible(self.raw, if vis { 1 } else { 0 }) };
    }
    pub fn is_visible(&self) -> bool {
        unsafe { hq_host_is_visible(self.raw) != 0 }
    }
    pub fn add_webview(&self, wv: &HqWebView) {
        let wp = wv.ptr();
        if !wp.is_null() {
            unsafe { hq_host_add_webview(self.raw, wp) };
        }
    }
    pub fn remove_webview(&self, wv: &HqWebView) {
        let wp = wv.ptr();
        if !wp.is_null() {
            unsafe { hq_host_remove_webview(self.raw, wp) };
        }
    }
    pub fn set_active_webview(&self, wv: &HqWebView) {
        let wp = wv.ptr();
        if !wp.is_null() {
            unsafe { hq_host_set_active_webview(self.raw, wp) };
        }
    }
}

#[derive(Clone)]
pub struct HqStatusPill {
    raw: *mut HqStatusPillRaw,
}

impl HqStatusPill {
    pub fn new(parent: &HqWin) -> Self {
        Self { raw: unsafe { hq_status_create(parent.ptr()) } }
    }
    pub fn reparent(&self, new_parent: &HqWin) {
        let p = new_parent.ptr();
        if !p.is_null() {
            unsafe { hq_status_reparent(self.raw, p) };
        }
    }
    pub fn update(&self, text: &str, rtl: bool, left: i32, bottom: i32, visible: bool, dark: bool) {
        let t = cstr(text);
        unsafe {
            hq_status_update(
                self.raw, t.as_ptr(),
                if rtl { 1 } else { 0 },
                left, bottom,
                if visible { 1 } else { 0 },
                if dark { 1 } else { 0 },
            );
        }
    }
    pub fn update_right(&self, text: &str, rtl: bool, right_px: i32, bottom_px: i32, maxw: i32, visible: bool, dark: bool) {
        let t = cstr(text);
        unsafe {
            hq_status_update_right(
                self.raw, t.as_ptr(),
                if rtl { 1 } else { 0 },
                right_px, bottom_px, maxw,
                if visible { 1 } else { 0 },
                if dark { 1 } else { 0 },
            );
        }
    }
    pub fn set_click_cb<F: Fn() + 'static>(&self, f: F) {
        extern "C" fn tramp(ud: *mut c_void) {
            let f = unsafe { &*(ud as *const Box<dyn Fn()>) };
            f();
        }
        let b: Box<Box<dyn Fn()>> = Box::new(Box::new(f));
        unsafe { hq_status_set_click_cb(self.raw, tramp, Box::into_raw(b) as *mut c_void) };
    }
}

#[derive(Clone)]
pub struct HqSplitFrame {
    raw: *mut HqSplitFrameRaw,
}

impl HqSplitFrame {
    pub fn new(parent: &HqWin) -> Self {
        Self { raw: unsafe { hq_split_frame_create(parent.ptr()) } }
    }
    pub fn reparent(&self, new_parent: &HqWin) {
        let p = new_parent.ptr();
        if !p.is_null() {
            unsafe { hq_split_frame_reparent(self.raw, p) };
        }
    }
    pub fn set_rect(&self, r: HqRect) {
        unsafe { hq_split_frame_set_rect(self.raw, r.x(), r.y(), r.width(), r.height()) };
    }
    pub fn set_color(&self, r: i32, g: i32, b: i32) {
        unsafe { hq_split_frame_set_color(self.raw, r, g, b) };
    }
    pub fn set_visible(&self, visible: bool) {
        unsafe { hq_split_frame_set_visible(self.raw, if visible { 1 } else { 0 }) };
    }
}

#[derive(Clone)]
pub struct HqSplitHint {
    raw: *mut HqSplitHintRaw,
}

impl HqSplitHint {
    pub fn new(parent: &HqWin) -> Self {
        Self { raw: unsafe { hq_split_hint_create(parent.ptr()) } }
    }
    pub fn reparent(&self, new_parent: &HqWin) {
        let p = new_parent.ptr();
        if !p.is_null() {
            unsafe { hq_split_hint_reparent(self.raw, p) };
        }
    }
    pub fn show(&self, x: i32, y: i32, w: i32, h: i32, label: &str, dark: bool) {
        let l = cstr(label);
        unsafe {
            hq_split_hint_show(
                self.raw, x, y, w, h, l.as_ptr(), if dark { 1 } else { 0 },
            );
        }
    }
    pub fn hide(&self) {
        unsafe { hq_split_hint_hide(self.raw) };
    }
}

#[derive(Clone)]
pub struct HqFindBar {
    raw: *mut HqFindBarRaw,
}

impl HqFindBar {
    pub fn new<C, S, X>(parent: &HqWin, on_changed: C, on_step: S, on_close: X) -> Self
    where
        C: Fn(&str) + 'static,
        S: Fn(bool) + 'static,
        X: Fn() + 'static,
    {
        struct State {
            on_changed: Box<dyn Fn(&str)>,
            on_step: Box<dyn Fn(bool)>,
            on_close: Box<dyn Fn()>,
        }
        extern "C" fn c_tramp(s: *const c_char, ud: *mut c_void) {
            let st = unsafe { &*(ud as *const State) };
            let txt = unsafe { from_cstr(s) };
            (st.on_changed)(&txt);
        }
        extern "C" fn s_tramp(fwd: c_int, ud: *mut c_void) {
            let st = unsafe { &*(ud as *const State) };
            (st.on_step)(fwd != 0);
        }
        extern "C" fn x_tramp(ud: *mut c_void) {
            let st = unsafe { &*(ud as *const State) };
            (st.on_close)();
        }
        let st = Box::new(State {
            on_changed: Box::new(on_changed),
            on_step: Box::new(on_step),
            on_close: Box::new(on_close),
        });
        Self { raw: unsafe { hq_findbar_create(parent.ptr(), c_tramp, s_tramp, x_tramp, Box::into_raw(st) as *mut c_void) } }
    }
    pub fn reparent(&self, new_parent: &HqWin) {
        let p = new_parent.ptr();
        if !p.is_null() {
            unsafe { hq_findbar_reparent(self.raw, p) };
        }
    }
    pub fn set_pos(&self, top: i32, right: i32) { unsafe { hq_findbar_set_pos(self.raw, top, right) }; }
    pub fn show(&self, placeholder: &str) {
        let p = cstr(placeholder);
        unsafe { hq_findbar_show(self.raw, p.as_ptr()) };
    }
    pub fn hide(&self) { unsafe { hq_findbar_hide(self.raw) }; }
    pub fn set_count(&self, text: &str) {
        let t = cstr(text);
        unsafe { hq_findbar_set_count(self.raw, t.as_ptr()) };
    }
    pub fn set_dark(&self, dark: bool) { unsafe { hq_findbar_set_dark(self.raw, if dark { 1 } else { 0 }) }; }
    pub fn text(&self) -> String {
        let mut buf = vec![0u8; 512];
        unsafe { hq_findbar_text(self.raw, buf.as_mut_ptr() as *mut c_char, buf.len()) };
        unsafe { from_cstr(buf.as_ptr() as *const c_char) }
    }
    pub fn case_sensitive(&self) -> bool {
        unsafe { hq_findbar_case_sensitive(self.raw) != 0 }
    }
}

#[derive(Default)]
pub struct HqWebHandlers {
    pub on_load: Option<Box<dyn Fn(i32, &str)>>,
    pub on_load_error: Option<Box<dyn Fn(&str, i32, i32, &str)>>,
    pub on_title: Option<Box<dyn Fn(&str)>>,
    pub on_icon: Option<Box<dyn Fn(&[u8])>>,
    pub on_hover: Option<Box<dyn Fn(&str)>>,
    pub on_audio: Option<Box<dyn Fn(bool)>>,
    pub on_muted: Option<Box<dyn Fn(bool)>>,
    pub on_fullscreen: Option<Box<dyn Fn(bool)>>,
    pub on_find_result: Option<Box<dyn Fn(u32, u32)>>,
    pub on_new_window: Option<Box<dyn Fn(&str, bool)>>,
    pub on_create_window: Option<Box<dyn Fn(i32) -> Option<HqWebView>>>,
    pub on_window_close_requested: Option<Box<dyn Fn()>>,
    pub on_nav_request: Option<Box<dyn Fn(&str, bool) -> bool>>,
    pub on_permission: Option<Box<dyn Fn(&str, &str, HqPermReq)>>,
    pub on_protocol_handler: Option<Box<dyn Fn(&str, &str, HqProtoReq)>>,
    pub on_desktop_media: Option<Box<dyn Fn(&str, HqDeskReq)>>,
    pub on_context_menu: Option<Box<dyn Fn(i32, i32, &str, &str, i32, bool, bool)>>,
    pub on_wheel_zoom: Option<Box<dyn Fn(i32)>>,
    pub on_pointer_down: Option<Box<dyn Fn()>>,
    pub on_cert_error: Option<Box<dyn Fn(&str, i32, &str, bool, bool, &str) -> bool>>,
}

#[derive(Clone)]
pub struct HqWebView {
    raw: Rc<Cell<*mut HqWebViewRaw>>,
}

impl HqWebView {
    fn ptr(&self) -> *mut HqWebViewRaw {
        self.raw.get()
    }
    pub fn new(profile: &HqProfile, transparent: bool, is_web_tab: bool, on_ipc: Option<Rc<dyn Fn(&str)>>) -> Self {
        extern "C" fn ipc_tramp(body: *const c_char, ud: *mut c_void) {
            let f = unsafe { &*(ud as *const Rc<dyn Fn(&str)>) };
            let s = unsafe { from_cstr(body) };
            f(&s);
        }
        let (cb, ud) = match on_ipc {
            Some(f) => (Some(ipc_tramp as HqIpcCb), Box::into_raw(Box::new(f)) as *mut c_void),
            None => (None, ptr::null_mut()),
        };
        Self {
            raw: Rc::new(Cell::new(unsafe {
                hq_wv_create(
                    profile.raw,
                    if transparent { 1 } else { 0 },
                    if is_web_tab { 1 } else { 0 },
                    cb,
                    ud,
                )
            })),
        }
    }
    pub fn set_handlers(&self, h: HqWebHandlers) {
        let p = self.ptr();
        if p.is_null() { return; }
        extern "C" fn load_t(p: c_int, u: *const c_char, ud: *mut c_void) {
            let h = unsafe { &*(ud as *const HqWebHandlers) };
            if let Some(f) = &h.on_load { f(p, unsafe { &from_cstr(u) }); }
        }
        extern "C" fn load_err_t(u: *const c_char, domain: c_int, code: c_int, err: *const c_char, ud: *mut c_void) {
            let h = unsafe { &*(ud as *const HqWebHandlers) };
            if let Some(f) = &h.on_load_error {
                f(unsafe { &from_cstr(u) }, domain, code, unsafe { &from_cstr(err) });
            }
        }
        extern "C" fn title_t(t: *const c_char, ud: *mut c_void) {
            let h = unsafe { &*(ud as *const HqWebHandlers) };
            if let Some(f) = &h.on_title { f(unsafe { &from_cstr(t) }); }
        }
        extern "C" fn icon_t(ptr: *const u8, len: usize, ud: *mut c_void) {
            let h = unsafe { &*(ud as *const HqWebHandlers) };
            if let Some(f) = &h.on_icon {
                if !ptr.is_null() && len > 0 {
                    f(unsafe { std::slice::from_raw_parts(ptr, len) });
                }
            }
        }
        extern "C" fn hover_t(u: *const c_char, ud: *mut c_void) {
            let h = unsafe { &*(ud as *const HqWebHandlers) };
            if let Some(f) = &h.on_hover { f(unsafe { &from_cstr(u) }); }
        }
        extern "C" fn audio_t(p: c_int, ud: *mut c_void) {
            let h = unsafe { &*(ud as *const HqWebHandlers) };
            if let Some(f) = &h.on_audio { f(p != 0); }
        }
        extern "C" fn muted_t(m: c_int, ud: *mut c_void) {
            let h = unsafe { &*(ud as *const HqWebHandlers) };
            if let Some(f) = &h.on_muted { f(m != 0); }
        }
        extern "C" fn fs_t(e: c_int, ud: *mut c_void) {
            let h = unsafe { &*(ud as *const HqWebHandlers) };
            if let Some(f) = &h.on_fullscreen { f(e != 0); }
        }
        extern "C" fn find_t(a: u32, t: u32, ud: *mut c_void) {
            let h = unsafe { &*(ud as *const HqWebHandlers) };
            if let Some(f) = &h.on_find_result { f(a, t); }
        }
        extern "C" fn nw_t(u: *const c_char, bg: c_int, ud: *mut c_void) {
            let h = unsafe { &*(ud as *const HqWebHandlers) };
            if let Some(f) = &h.on_new_window { f(unsafe { &from_cstr(u) }, bg != 0); }
        }
        extern "C" fn cw_t(win_type: c_int, ud: *mut c_void) -> *mut HqWebViewRaw {
            let h = unsafe { &*(ud as *const HqWebHandlers) };
            match &h.on_create_window {
                Some(f) => f(win_type).map(|wv| wv.ptr()).unwrap_or(ptr::null_mut()),
                None => ptr::null_mut(),
            }
        }
        extern "C" fn wclose_t(ud: *mut c_void) {
            let h = unsafe { &*(ud as *const HqWebHandlers) };
            if let Some(f) = &h.on_window_close_requested { f(); }
        }
        extern "C" fn nav_t(u: *const c_char, main: c_int, ud: *mut c_void) -> c_int {
            let h = unsafe { &*(ud as *const HqWebHandlers) };
            match &h.on_nav_request {
                Some(f) => if f(unsafe { &from_cstr(u) }, main != 0) { 1 } else { 0 },
                None => 1,
            }
        }
        extern "C" fn perm_t(host: *const c_char, kind: *const c_char, req: *mut HqPermReqRaw, ud: *mut c_void) {
            let h = unsafe { &*(ud as *const HqWebHandlers) };
            if let Some(f) = &h.on_permission {
                f(unsafe { &from_cstr(host) }, unsafe { &from_cstr(kind) }, HqPermReq(req));
            } else {
                HqPermReq(req).reply(false);
            }
        }
        extern "C" fn proto_t(host: *const c_char, scheme: *const c_char, req: *mut HqProtoReqRaw, ud: *mut c_void) {
            let h = unsafe { &*(ud as *const HqWebHandlers) };
            if let Some(f) = &h.on_protocol_handler {
                f(unsafe { &from_cstr(host) }, unsafe { &from_cstr(scheme) }, HqProtoReq(req));
            } else {
                HqProtoReq(req).reply(false);
            }
        }
        extern "C" fn dm_t(host: *const c_char, req: *mut HqDeskReqRaw, ud: *mut c_void) {
            let h = unsafe { &*(ud as *const HqWebHandlers) };
            if let Some(f) = &h.on_desktop_media {
                f(unsafe { &from_cstr(host) }, HqDeskReq(req));
            }
        }
        extern "C" fn ctx_t(x: c_int, y: c_int, link: *const c_char, media: *const c_char, mt: c_int, ed: c_int, sel: c_int, ud: *mut c_void) {
            let h = unsafe { &*(ud as *const HqWebHandlers) };
            if let Some(f) = &h.on_context_menu {
                f(x, y, unsafe { &from_cstr(link) }, unsafe { &from_cstr(media) }, mt, ed != 0, sel != 0);
            }
        }
        extern "C" fn wheel_t(d: c_int, ud: *mut c_void) {
            let h = unsafe { &*(ud as *const HqWebHandlers) };
            if let Some(f) = &h.on_wheel_zoom { f(d); }
        }
        extern "C" fn destroy_t(ud: *mut c_void) {
            let _ = unsafe { Box::from_raw(ud as *mut HqWebHandlers) };
        }
        extern "C" fn pointer_down_t(ud: *mut c_void) {
            let h = unsafe { &*(ud as *const HqWebHandlers) };
            if let Some(f) = &h.on_pointer_down {
                f();
            }
        }
        extern "C" fn cert_err_t(
            url: *const c_char,
            err_type: c_int,
            desc: *const c_char,
            overridable: c_int,
            is_main_frame: c_int,
            chain_json: *const c_char,
            ud: *mut c_void,
        ) -> c_int {
            let h = unsafe { &*(ud as *const HqWebHandlers) };
            match &h.on_cert_error {
                Some(f) => {
                    let ok = f(
                        unsafe { &from_cstr(url) },
                        err_type,
                        unsafe { &from_cstr(desc) },
                        overridable != 0,
                        is_main_frame != 0,
                        unsafe { &from_cstr(chain_json) },
                    );
                    if ok { 1 } else { 0 }
                }
                None => 0,
            }
        }
        let raw_cbs = HqWebCallbacksRaw {
            on_load: h.on_load.as_ref().map(|_| load_t as _),
            on_load_error: h.on_load_error.as_ref().map(|_| load_err_t as _),
            on_title: h.on_title.as_ref().map(|_| title_t as _),
            on_icon: h.on_icon.as_ref().map(|_| icon_t as _),
            on_hover: h.on_hover.as_ref().map(|_| hover_t as _),
            on_audio: h.on_audio.as_ref().map(|_| audio_t as _),
            on_muted: h.on_muted.as_ref().map(|_| muted_t as _),
            on_fullscreen: h.on_fullscreen.as_ref().map(|_| fs_t as _),
            on_find_result: h.on_find_result.as_ref().map(|_| find_t as _),
            on_new_window: h.on_new_window.as_ref().map(|_| nw_t as _),
            on_create_window: h.on_create_window.as_ref().map(|_| cw_t as _),
            on_window_close_requested: h.on_window_close_requested.as_ref().map(|_| wclose_t as _),
            on_nav_request: h.on_nav_request.as_ref().map(|_| nav_t as _),
            on_permission: h.on_permission.as_ref().map(|_| perm_t as _),
            on_desktop_media: h.on_desktop_media.as_ref().map(|_| dm_t as _),
            on_context_menu: h.on_context_menu.as_ref().map(|_| ctx_t as _),
            on_wheel_zoom: h.on_wheel_zoom.as_ref().map(|_| wheel_t as _),
            on_destroy: Some(destroy_t),
            on_pointer_down: h.on_pointer_down.as_ref().map(|_| pointer_down_t as _),
            on_cert_error: h.on_cert_error.as_ref().map(|_| cert_err_t as _),
            on_protocol_handler: h.on_protocol_handler.as_ref().map(|_| proto_t as _),
        };
        let ud = Box::into_raw(Box::new(h)) as *mut c_void;
        unsafe { hq_wv_set_callbacks(p, &raw_cbs, ud) };
    }
    pub fn destroy(&self) {
        let p = self.raw.replace(ptr::null_mut());
        if !p.is_null() {
            unsafe { hq_wv_destroy(p) };
        }
    }
    pub fn reparent_to_win(&self, win: &HqWin) {
        let p = self.ptr();
        let wp = win.ptr();
        if !p.is_null() && !wp.is_null() {
            unsafe { hq_wv_reparent_to_win(p, wp) };
        }
    }
    pub fn return_to_host(&self, host: &HqHost) {
        let p = self.ptr();
        if !p.is_null() {
            unsafe { hq_wv_return_to_host(p, host.raw) };
        }
    }
    pub fn load_url(&self, url: &str) {
        let p = self.ptr();
        if p.is_null() { return; }
        let u = cstr(url);
        unsafe { hq_wv_load_url(p, u.as_ptr()) };
    }
    pub fn load_html(&self, html: &str, base_url: &str) {
        let p = self.ptr();
        if p.is_null() { return; }
        let h = cstr(html);
        let b = cstr(base_url);
        unsafe { hq_wv_load_html(p, h.as_ptr(), b.as_ptr()) };
    }
    pub fn eval(&self, js: &str) {
        let p = self.ptr();
        if p.is_null() { return; }
        let j = cstr(js);
        unsafe { hq_wv_eval(p, j.as_ptr()) };
    }
    pub fn eval_app(&self, js: &str) {
        self.eval_world(js, HQ_WORLD_APP);
    }
    pub fn eval_world(&self, js: &str, world_id: u32) {
        let p = self.ptr();
        if p.is_null() { return; }
        let j = cstr(js);
        unsafe { hq_wv_eval_world(p, j.as_ptr(), world_id) };
    }
    pub fn eval_world_cb<F: FnOnce(&str) + 'static>(&self, js: &str, world_id: u32, f: F) {
        let p = self.ptr();
        if p.is_null() { return; }
        extern "C" fn tramp(s: *const c_char, ud: *mut c_void) {
            let f = unsafe { Box::from_raw(ud as *mut Box<dyn FnOnce(&str)>) };
            let txt = unsafe { from_cstr(s) };
            f(&txt);
        }
        let j = cstr(js);
        let b: Box<Box<dyn FnOnce(&str)>> = Box::new(Box::new(f));
        unsafe { hq_wv_eval_world_cb(p, j.as_ptr(), world_id, tramp, Box::into_raw(b) as *mut c_void) };
    }
    pub fn eval_cb<F: FnOnce(&str) + 'static>(&self, js: &str, f: F) {
        let p = self.ptr();
        if p.is_null() { return; }
        extern "C" fn tramp(s: *const c_char, ud: *mut c_void) {
            let f = unsafe { Box::from_raw(ud as *mut Box<dyn FnOnce(&str)>) };
            let txt = unsafe { from_cstr(s) };
            f(&txt);
        }
        let j = cstr(js);
        let b: Box<Box<dyn FnOnce(&str)>> = Box::new(Box::new(f));
        unsafe { hq_wv_eval_cb(p, j.as_ptr(), tramp, Box::into_raw(b) as *mut c_void) };
    }
    pub fn back(&self) { let p = self.ptr(); if !p.is_null() { unsafe { hq_wv_back(p) }; } }
    pub fn forward(&self) { let p = self.ptr(); if !p.is_null() { unsafe { hq_wv_forward(p) }; } }
    pub fn reload(&self) { let p = self.ptr(); if !p.is_null() { unsafe { hq_wv_reload(p) }; } }
    pub fn reload_hard(&self) { let p = self.ptr(); if !p.is_null() { unsafe { hq_wv_reload_hard(p) }; } }
    pub fn stop(&self) { let p = self.ptr(); if !p.is_null() { unsafe { hq_wv_stop(p) }; } }
    pub fn can_back(&self) -> bool { let p = self.ptr(); !p.is_null() && unsafe { hq_wv_can_back(p) != 0 } }
    pub fn can_forward(&self) -> bool { let p = self.ptr(); !p.is_null() && unsafe { hq_wv_can_forward(p) != 0 } }
    pub fn url(&self) -> String {
        let p = self.ptr();
        if p.is_null() { return String::new(); }
        let mut buf = vec![0u8; 4096];
        unsafe { hq_wv_url(p, buf.as_mut_ptr() as *mut c_char, buf.len()) };
        unsafe { from_cstr(buf.as_ptr() as *const c_char) }
    }
    pub fn title(&self) -> String {
        let p = self.ptr();
        if p.is_null() { return String::new(); }
        let mut buf = vec![0u8; 1024];
        unsafe { hq_wv_title(p, buf.as_mut_ptr() as *mut c_char, buf.len()) };
        unsafe { from_cstr(buf.as_ptr() as *const c_char) }
    }
    pub fn zoom(&self) -> f64 { let p = self.ptr(); if p.is_null() { 1.0 } else { unsafe { hq_wv_zoom(p) } } }
    pub fn set_zoom(&self, z: f64) { let p = self.ptr(); if !p.is_null() { unsafe { hq_wv_set_zoom(p, z) }; } }
    pub fn mouse_click(&self, x: f64, y: f64, kind: i32) -> bool {
        let p = self.ptr();
        !p.is_null() && unsafe { hq_wv_mouse_click(p, x, y, kind) != 0 }
    }
    pub fn is_playing_audio(&self) -> bool { let p = self.ptr(); !p.is_null() && unsafe { hq_wv_is_playing_audio(p) != 0 } }
    pub fn is_muted(&self) -> bool { let p = self.ptr(); !p.is_null() && unsafe { hq_wv_is_muted(p) != 0 } }
    pub fn set_muted(&self, m: bool) { let p = self.ptr(); if !p.is_null() { unsafe { hq_wv_set_muted(p, if m { 1 } else { 0 }) }; } }
    pub fn set_js_popups(&self, allow: bool) { let p = self.ptr(); if !p.is_null() { unsafe { hq_wv_set_js_popups(p, if allow { 1 } else { 0 }) }; } }
    pub fn set_autoplay_blocked(&self, blocked: bool) { let p = self.ptr(); if !p.is_null() { unsafe { hq_wv_set_autoplay_blocked(p, if blocked { 1 } else { 0 }) }; } }
    pub fn set_webrtc_public_only(&self, enabled: bool) { let p = self.ptr(); if !p.is_null() { unsafe { hq_wv_set_webrtc_public_only(p, if enabled { 1 } else { 0 }) }; } }
    pub fn set_lifecycle(&self, state: i32) { let p = self.ptr(); if !p.is_null() { unsafe { hq_wv_set_lifecycle(p, state) }; } }
    pub fn lifecycle(&self) -> i32 { let p = self.ptr(); if p.is_null() { 0 } else { unsafe { hq_wv_lifecycle(p) } } }
    pub fn set_bg(&self, r: u8, g: u8, b: u8, a: u8) {
        let p = self.ptr();
        if !p.is_null() {
            unsafe { hq_wv_set_bg(p, r as c_int, g as c_int, b as c_int, a as c_int) };
        }
    }
    pub fn focus(&self) { let p = self.ptr(); if !p.is_null() { unsafe { hq_wv_focus(p) }; } }
    pub fn find(&self, q: &str, forward: bool) {
        self.find_ex(q, forward, false);
    }
    pub fn find_ex(&self, q: &str, forward: bool, case_sensitive: bool) {
        let p = self.ptr();
        if p.is_null() { return; }
        let qs = cstr(q);
        unsafe { hq_wv_find_ex(p, qs.as_ptr(), if forward { 1 } else { 0 }, if case_sensitive { 1 } else { 0 }) };
    }
    pub fn find_stop(&self) { let p = self.ptr(); if !p.is_null() { unsafe { hq_wv_find_stop(p) }; } }
    pub fn replace_misspelled(&self, word: &str) {
        let p = self.ptr();
        if p.is_null() { return; }
        let w = cstr(word);
        unsafe { hq_wv_replace_misspelled(p, w.as_ptr()) };
    }
    pub fn last_ctx_spell(&self) -> String {
        let p = self.ptr();
        if p.is_null() { return "{}".into(); }
        let mut out = String::new();
        extern "C" fn tramp(s: *const c_char, ud: *mut c_void) {
            let slot = unsafe { &mut *(ud as *mut String) };
            *slot = unsafe { from_cstr(s) };
        }
        unsafe { hq_wv_last_ctx_spell(p, tramp, &mut out as *mut _ as *mut c_void) };
        out
    }
    pub fn history_items(&self, forward: bool) -> String {
        let p = self.ptr();
        if p.is_null() { return "[]".into(); }
        let mut out = String::new();
        extern "C" fn tramp(s: *const c_char, ud: *mut c_void) {
            let slot = unsafe { &mut *(ud as *mut String) };
            *slot = unsafe { from_cstr(s) };
        }
        unsafe { hq_wv_history_items(p, if forward { 1 } else { 0 }, tramp, &mut out as *mut _ as *mut c_void) };
        out
    }
    pub fn history_go(&self, offset: i32) {
        let p = self.ptr();
        if !p.is_null() {
            unsafe { hq_wv_history_go(p, offset) };
        }
    }
    pub fn print(&self, parent: &HqWin) {
        let p = self.ptr();
        let wp = parent.ptr();
        if !p.is_null() && !wp.is_null() {
            unsafe { hq_wv_print(p, wp) };
        }
    }
    pub fn print_to_pdf<F: FnOnce(bool) + 'static>(&self, path: &Path, landscape: bool, f: F) {
        let p = self.ptr();
        if p.is_null() {
            f(false);
            return;
        }
        extern "C" fn tramp(ok: c_int, ud: *mut c_void) {
            let f = unsafe { Box::from_raw(ud as *mut Box<dyn FnOnce(bool)>) };
            f(ok != 0);
        }
        let ps = cstr(&path.to_string_lossy());
        let b: Box<Box<dyn FnOnce(bool)>> = Box::new(Box::new(f));
        unsafe { hq_wv_print_to_pdf(p, ps.as_ptr(), if landscape { 1 } else { 0 }, tramp, Box::into_raw(b) as *mut c_void) };
    }
    pub fn open_devtools(&self) { let p = self.ptr(); if !p.is_null() { unsafe { hq_wv_open_devtools(p) }; } }
    pub fn screen_share_start(&self) { let p = self.ptr(); if !p.is_null() { unsafe { hq_wv_screen_share_start(p) }; } }
    pub fn screen_share_stop(&self) { let p = self.ptr(); if !p.is_null() { unsafe { hq_wv_screen_share_stop(p) }; } }
    pub fn snapshot_png(&self, max_w: i32) -> Option<Vec<u8>> {
        let p = self.ptr();
        if p.is_null() { return None; }
        let mut out: Option<Vec<u8>> = None;
        extern "C" fn tramp(ptr: *const u8, len: usize, ud: *mut c_void) {
            if !ptr.is_null() && len > 0 {
                let slot = unsafe { &mut *(ud as *mut Option<Vec<u8>>) };
                *slot = Some(unsafe { std::slice::from_raw_parts(ptr, len) }.to_vec());
            }
        }
        unsafe { hq_wv_snapshot_png(p, max_w, tramp, &mut out as *mut _ as *mut c_void) };
        out
    }
    pub fn favicon_png(&self) -> Option<Vec<u8>> {
        let p = self.ptr();
        if p.is_null() { return None; }
        let mut out: Option<Vec<u8>> = None;
        extern "C" fn tramp(ptr: *const u8, len: usize, ud: *mut c_void) {
            if !ptr.is_null() && len > 0 {
                let slot = unsafe { &mut *(ud as *mut Option<Vec<u8>>) };
                *slot = Some(unsafe { std::slice::from_raw_parts(ptr, len) }.to_vec());
            }
        }
        unsafe { hq_wv_favicon_png(p, tramp, &mut out as *mut _ as *mut c_void) };
        out
    }
    pub fn set_user_styles(&self, css: &str) {
        let p = self.ptr();
        if p.is_null() { return; }
        let c = cstr(css);
        unsafe { hq_wv_set_user_styles(p, c.as_ptr()) };
    }
    pub fn set_pip_script(&self, pip_js: &str) {
        let p = self.ptr();
        if p.is_null() { return; }
        let s = cstr(pip_js);
        unsafe { hq_wv_set_pip_script(p, s.as_ptr()) };
    }
    pub fn set_identity_script(&self, js: &str) {
        let p = self.ptr();
        if p.is_null() { return; }
        let s = cstr(js);
        unsafe { hq_wv_set_identity_script(p, s.as_ptr()) };
    }
    pub fn std_action(&self, action: i32) {
        let p = self.ptr();
        if !p.is_null() {
            unsafe { hq_wv_std_action(p, action) };
        }
    }
    pub fn request_close(&self) {
        let p = self.ptr();
        if !p.is_null() {
            unsafe { hq_wv_request_close(p) };
        }
    }
}

pub fn file_dialog(
    parent: &HqWin,
    mode: i32,
    title: &str,
    dir: &str,
    default_name: &str,
    filter: &str,
) -> Vec<String> {
    let t = cstr(title);
    let d = cstr(dir);
    let n = cstr(default_name);
    let f = cstr(filter);
    let mut out = Vec::<String>::new();
    extern "C" fn tramp(items: *const *const c_char, count: usize, ud: *mut c_void) {
        if items.is_null() || count == 0 { return; }
        let out = unsafe { &mut *(ud as *mut Vec<String>) };
        let slice = unsafe { std::slice::from_raw_parts(items, count) };
        for &p in slice {
            out.push(unsafe { from_cstr(p) });
        }
    }
    unsafe {
        hq_file_dialog(
            parent.ptr(), mode, t.as_ptr(), d.as_ptr(), n.as_ptr(), f.as_ptr(),
            tramp, &mut out as *mut _ as *mut c_void,
        );
    }
    out
}

pub fn confirm_dialog<F: FnOnce(bool) + 'static>(
    parent: &HqWin,
    title: &str,
    message: &str,
    yes_lbl: &str,
    no_lbl: &str,
    f: F,
) {
    extern "C" fn tramp(ok: c_int, ud: *mut c_void) {
        let f = unsafe { Box::from_raw(ud as *mut Box<dyn FnOnce(bool)>) };
        f(ok != 0);
    }
    let t = cstr(title);
    let m = cstr(message);
    let y = cstr(yes_lbl);
    let n = cstr(no_lbl);
    let b: Box<Box<dyn FnOnce(bool)>> = Box::new(Box::new(f));
    unsafe { hq_confirm_dialog(parent.ptr(), t.as_ptr(), m.as_ptr(), y.as_ptr(), n.as_ptr(), tramp, Box::into_raw(b) as *mut c_void) };
}

pub fn popup_menu<F: FnOnce(&str) + 'static>(
    parent: &HqWin,
    items_json: &str,
    x: i32,
    y: i32,
    rtl: bool,
    align_end: bool,
    f: F,
) {
    extern "C" fn tramp(id: *const c_char, ud: *mut c_void) {
        let f = unsafe { Box::from_raw(ud as *mut Box<dyn FnOnce(&str)>) };
        let s = unsafe { from_cstr(id) };
        f(&s);
    }
    let ij = cstr(items_json);
    let b: Box<Box<dyn FnOnce(&str)>> = Box::new(Box::new(f));
    unsafe {
        hq_popup_menu(
            parent.ptr(), ij.as_ptr(), x, y,
            if rtl { 1 } else { 0 },
            if align_end { 1 } else { 0 },
            tramp, Box::into_raw(b) as *mut c_void,
        );
    }
}

pub fn prompt_dialog<F: FnOnce(Option<String>) + 'static>(
    parent: &HqWin,
    title: &str,
    message: &str,
    initial_text: &str,
    ok_lbl: &str,
    cancel_lbl: &str,
    f: F,
) {
    extern "C" fn tramp(val: *const c_char, ud: *mut c_void) {
        let f = unsafe { Box::from_raw(ud as *mut Box<dyn FnOnce(Option<String>)>) };
        let res = if val.is_null() {
            None
        } else {
            Some(unsafe { from_cstr(val) })
        };
        f(res);
    }
    let t = cstr(title);
    let m = cstr(message);
    let init = cstr(initial_text);
    let ok = cstr(ok_lbl);
    let cancel = cstr(cancel_lbl);
    let b: Box<Box<dyn FnOnce(Option<String>)>> = Box::new(Box::new(f));
    unsafe {
        hq_prompt_dialog(
            parent.ptr(),
            t.as_ptr(),
            m.as_ptr(),
            init.as_ptr(),
            ok.as_ptr(),
            cancel.as_ptr(),
            tramp,
            Box::into_raw(b) as *mut c_void,
        );
    }
}

pub fn clipboard_set_text(text: &str) {
    let t = cstr(text);
    unsafe { hq_clipboard_set_text(t.as_ptr()) };
}

pub fn clipboard_set_image_png(png: &[u8]) {
    if png.is_empty() { return; }
    unsafe { hq_clipboard_set_image_png(png.as_ptr(), png.len()) };
}

pub fn clipboard_has_image() -> bool {
    unsafe { hq_clipboard_has_image() != 0 }
}

pub fn clipboard_read_image_png() -> Option<Vec<u8>> {
    let mut out: Option<Vec<u8>> = None;
    extern "C" fn tramp(ptr: *const u8, len: usize, ud: *mut c_void) {
        if !ptr.is_null() && len > 0 {
            let slot = unsafe { &mut *(ud as *mut Option<Vec<u8>>) };
            *slot = Some(unsafe { std::slice::from_raw_parts(ptr, len) }.to_vec());
        }
    }
    unsafe { hq_clipboard_read_image_png(tramp, &mut out as *mut _ as *mut c_void) };
    out
}

pub fn clipboard_read_uris() -> Vec<String> {
    let mut out = Vec::<String>::new();
    extern "C" fn tramp(items: *const *const c_char, count: usize, ud: *mut c_void) {
        if items.is_null() || count == 0 { return; }
        let out = unsafe { &mut *(ud as *mut Vec<String>) };
        let slice = unsafe { std::slice::from_raw_parts(items, count) };
        for &p in slice {
            out.push(unsafe { from_cstr(p) });
        }
    }
    unsafe { hq_clipboard_read_uris(tramp, &mut out as *mut _ as *mut c_void) };
    out
}

pub fn clipboard_read_text() -> Option<String> {
    let mut out: Option<String> = None;
    extern "C" fn tramp(s: *const c_char, ud: *mut c_void) {
        if !s.is_null() {
            let slot = unsafe { &mut *(ud as *mut Option<String>) };
            *slot = Some(unsafe { from_cstr(s) });
        }
    }
    unsafe { hq_clipboard_read_text(tramp, &mut out as *mut _ as *mut c_void) };
    out
}

pub fn icon_data_url(icon_name: &str) -> Option<String> {
    let mut out: Option<Vec<u8>> = None;
    extern "C" fn tramp(ptr: *const u8, len: usize, ud: *mut c_void) {
        if !ptr.is_null() && len > 0 {
            let slot = unsafe { &mut *(ud as *mut Option<Vec<u8>>) };
            *slot = Some(unsafe { std::slice::from_raw_parts(ptr, len) }.to_vec());
        }
    }
    let n = cstr(icon_name);
    unsafe { hq_icon_theme_png(n.as_ptr(), 48, tramp, &mut out as *mut _ as *mut c_void) };
    let png = out?;
    Some(format!(
        "data:image/png;base64,{}",
        base64::engine::general_purpose::STANDARD.encode(&png)
    ))
}

#[cfg(test)]
impl HqWin {
    /// A handle with no native window, for logic-only tests that never call into Qt.
    pub fn null_for_test() -> Self {
        Self { raw: Rc::new(Cell::new(ptr::null_mut())) }
    }
}

#[cfg(test)]
impl HqWebView {
    /// A handle with no native webview, for logic-only tests that never call into Qt.
    pub fn null_for_test() -> Self {
        Self { raw: Rc::new(Cell::new(ptr::null_mut())) }
    }
}
