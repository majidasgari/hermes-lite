#pragma once

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef struct HqWin HqWin;
typedef struct HqProfile HqProfile;
typedef struct HqWebView HqWebView;
typedef struct HqHost HqHost;
typedef struct HqFindBar HqFindBar;
typedef struct HqStatusPill HqStatusPill;
typedef struct HqSplitFrame HqSplitFrame;
typedef struct HqSplitHint HqSplitHint;
typedef struct HqDownload HqDownload;
typedef struct HqPermReq HqPermReq;
typedef struct HqProtoReq HqProtoReq;
typedef struct HqDeskReq HqDeskReq;

/* ---- Callbacks ---- */
typedef void (*HqVoidCb)(void *ud);
typedef int (*HqTimerCb)(void *ud);
typedef int (*HqCloseCb)(void *ud);
typedef void (*HqResizeCb)(int w, int h, void *ud);
typedef void (*HqStateCb)(int maximized, int fullscreen, void *ud);
typedef int (*HqKeyCb)(uint32_t key, uint32_t scancode, uint32_t mods, void *ud);
typedef void (*HqIpcCb)(const char *body_utf8, void *ud);
typedef void (*HqStrCb)(const char *s, void *ud);
typedef void (*HqBytesCb)(const uint8_t *data, size_t len, void *ud);
typedef void (*HqStrListCb)(const char *const *items, size_t count, void *ud);
typedef void (*HqBoolCb)(int ok, void *ud);
typedef void (*HqNotifyCb)(const char *origin, const char *title, const char *message, const uint8_t *icon_png, size_t icon_len, void *ud);

typedef void (*HqDownloadCb)(HqDownload *dl, const char *url, const char *suggested_name, const char *mime, int64_t total_bytes, void *ud);
typedef void (*HqDlProgressCb)(int64_t received, int64_t total, void *ud);
typedef void (*HqDlStateCb)(int state, const char *error, void *ud); /* 0=active, 1=done, 2=cancelled, 3=failed */

typedef void (*HqFindChangedCb)(const char *text, void *ud);
typedef void (*HqFindStepCb)(int forward, void *ud);

typedef struct HqWebCallbacks {
    void (*on_load)(int phase, const char *url, void *ud); /* 0=started, 1=committed, 2=finished, 3=failed */
    void (*on_load_error)(const char *url, int domain, int code, const char *error_string, void *ud);
    void (*on_title)(const char *title, void *ud);
    void (*on_icon)(const uint8_t *png, size_t len, void *ud);
    void (*on_hover)(const char *url, void *ud);
    void (*on_audio)(int playing, void *ud);
    void (*on_muted)(int muted, void *ud);
    void (*on_fullscreen)(int enter, void *ud);
    void (*on_find_result)(uint32_t active_match, uint32_t total_matches, void *ud);
    void (*on_new_window)(const char *url, int background, void *ud);
    HqWebView *(*on_create_window)(int win_type, void *ud); /* 0=tab, 1=bg_tab, 2=window, 3=dialog */
    void (*on_window_close_requested)(void *ud);
    int (*on_nav_request)(const char *url, int is_main_frame, void *ud); /* return 0 to block */
    void (*on_permission)(const char *host, const char *kind, HqPermReq *req, void *ud);
    void (*on_context_menu)(
        int x, int y,
        const char *link_url,
        const char *media_url,
        int media_type, /* 0=none, 1=image, 2=video, 3=audio */
        int is_editable,
        int has_selection,
        void *ud
    );
    void (*on_wheel_zoom)(int dir, void *ud);
    void (*on_destroy)(void *ud);
    void (*on_pointer_down)(void *ud);
    void (*on_desktop_media)(const char *host, HqDeskReq *req, void *ud);
    int (*on_cert_error)(
        const char *url,
        int err_type,
        const char *description,
        int overridable,
        int is_main_frame,
        const char *chain_json,
        void *ud
    );
    void (*on_protocol_handler)(const char *host, const char *scheme, HqProtoReq *req, void *ud);
} HqWebCallbacks;

/* Key modifier bitmask shared between C++ and Rust */
#define HQ_MOD_CTRL   (1u << 0)
#define HQ_MOD_SHIFT  (1u << 1)
#define HQ_MOD_ALT    (1u << 2)
#define HQ_MOD_SUPER  (1u << 3)

/* ---- App & Event Loop ---- */
void hq_app_set_extra_flags(const char *flags_utf8);
void hq_app_init(const char *app_id, const char *proxy_url, const char *proxy_bypass, int disable_gpu);
void hq_set_proxy(const char *host, int port);
void hq_register_ui_html(const char *host, const char *html_utf8, size_t len);
int hq_app_run(void);
void hq_app_quit(void);
void hq_set_dark_theme(int dark);
void hq_post_idle(HqVoidCb cb, void *ud);
uint64_t hq_post_timer(uint32_t ms, int repeat, HqTimerCb cb, void *ud);
void hq_cancel_timer(uint64_t id);
void hq_get_versions(char *qt_buf, size_t qt_cap, char *chromium_buf, size_t ch_cap);
void hq_get_widevine_path(char *buf, size_t cap);
void hq_monitor_workarea(int *x, int *y, int *w, int *h);

/* ---- Adblock ---- */
void hq_adblock_set_rules(const char *json_utf8, size_t len);
void hq_adblock_set_filter_text(const char *text_utf8, size_t len);
void hq_adblock_set_allowlist(const char *hosts_newline_utf8, size_t len);
void hq_adblock_set_enabled(int enabled);
uint64_t hq_adblock_blocked_count(void);
uint64_t hq_adblock_host_blocked_count(const char *host);
uint64_t hq_adblock_rule_count(void);
int hq_adblock_would_block(const char *req_host, const char *first_party_host);

/* ---- Profiles & Downloads ---- */
HqProfile *hq_profile_create(const char *storage_name, const char *data_dir, const char *cache_dir, int ephemeral);
void hq_profile_set_download_cb(HqProfile *p, HqDownloadCb cb, void *ud);
void hq_profile_clear_data(HqProfile *p, int clear_cookies, int clear_cache);
void hq_profile_clear_site_cookies(HqProfile *p, const char *host);
void hq_profile_set_permission(HqProfile *p, const char *origin_url, const char *kind, int state); /* 1=grant, 0=deny, -1=reset */
void hq_profile_set_block_3p_cookies(HqProfile *p, int block);
void hq_profile_set_notification_cb(HqProfile *p, HqNotifyCb cb, void *ud);
void hq_profile_set_spellcheck(HqProfile *p, int enabled, const char *langs_csv);
void hq_spellcheck_available_langs(HqStrCb cb, void *ud);
int hq_profile_import_netscape_cookies(HqProfile *p, const char *jar_path);

/* ---- Certificates ---- */
void hq_certs_set_custom_cas(const char *pem_bundle_utf8, size_t len);
void hq_cert_fetch(const char *host, int port, const char *proxy_host, int proxy_port, HqStrCb cb, void *ud);
void hq_cert_system_cas(HqStrCb cb, void *ud);
void hq_cert_system_ca_detail(const char *sha256, HqStrCb cb, void *ud);
void hq_cert_parse_data(const uint8_t *data, size_t len, HqStrCb cb, void *ud);

void hq_download_accept(HqDownload *dl, const char *dir, const char *filename);
void hq_download_cancel(HqDownload *dl);
void hq_download_pause(HqDownload *dl);
void hq_download_resume(HqDownload *dl);
int hq_download_is_paused(HqDownload *dl);
void hq_download_set_callbacks(HqDownload *dl, HqDlProgressCb on_prog, HqDlStateCb on_state, void *ud);
void hq_download_free_handle(HqDownload *dl);

/* ---- Windows ---- */
HqWin *hq_win_create(
    const char *title,
    int w,
    int h,
    int frameless,
    int transparent,
    const char *desktop_id,
    const char *icon_path,
    int keep_above
);
void hq_win_set_close_cb(HqWin *win, HqCloseCb cb, void *ud);
void hq_win_set_resize_cb(HqWin *win, HqResizeCb cb, void *ud);
void hq_win_set_state_cb(HqWin *win, HqStateCb cb, void *ud);
void hq_win_set_key_cb(HqWin *win, HqKeyCb cb, void *ud);
void hq_win_show(HqWin *win);
void hq_win_hide(HqWin *win);
void hq_win_present(HqWin *win);
void hq_win_close(HqWin *win);
void hq_win_destroy(HqWin *win);
void hq_win_maximize(HqWin *win);
void hq_win_unmaximize(HqWin *win);
void hq_win_minimize(HqWin *win);
void hq_win_fullscreen(HqWin *win);
void hq_win_unfullscreen(HqWin *win);
int hq_win_is_maximized(HqWin *win);
int hq_win_is_fullscreen(HqWin *win);
int hq_win_is_visible(HqWin *win);
void hq_win_size(HqWin *win, int *w, int *h);
void hq_win_resize(HqWin *win, int w, int h);
void hq_win_move(HqWin *win, int x, int y);
void hq_win_set_title(HqWin *win, const char *title);
void hq_win_set_icon_png(HqWin *win, const uint8_t *png_bytes, size_t len);
void hq_win_set_backdrop(HqWin *win, int enabled, double r, double g, double b);
void hq_win_start_move(HqWin *win);
void hq_win_start_resize(HqWin *win, const char *edge);
void hq_win_add_resize_handles(HqWin *win);
void hq_win_raise_overlays(HqWin *win);
void hq_win_set_base_webview(HqWin *win, HqWebView *wv);

/* ---- Host (QStackedWidget), Status Pill, Find Bar ---- */
HqHost *hq_host_create(HqWin *parent);
void hq_host_reparent(HqHost *h, HqWin *new_parent);
void hq_host_set_rect(HqHost *h, int x, int y, int w, int ht);
void hq_host_set_visible(HqHost *h, int visible);
int hq_host_is_visible(HqHost *h);
void hq_host_add_webview(HqHost *h, HqWebView *wv);
void hq_host_remove_webview(HqHost *h, HqWebView *wv);
void hq_host_set_active_webview(HqHost *h, HqWebView *wv);

void hq_wv_reparent_to_win(HqWebView *wv, HqWin *win);
void hq_wv_return_to_host(HqWebView *wv, HqHost *h);

HqStatusPill *hq_status_create(HqWin *parent);
void hq_status_reparent(HqStatusPill *p, HqWin *new_parent);
void hq_status_update(HqStatusPill *p, const char *text, int rtl, int left, int bottom, int visible, int dark);
void hq_status_update_right(HqStatusPill *p, const char *text, int rtl, int right_px, int bottom_px, int maxw, int visible, int dark);
void hq_status_set_click_cb(HqStatusPill *p, HqVoidCb cb, void *ud);

HqSplitFrame *hq_split_frame_create(HqWin *parent);
void hq_split_frame_reparent(HqSplitFrame *f, HqWin *new_parent);
void hq_split_frame_set_rect(HqSplitFrame *f, int x, int y, int w, int h);
void hq_split_frame_set_color(HqSplitFrame *f, int r, int g, int b);
void hq_split_frame_set_visible(HqSplitFrame *f, int visible);

HqSplitHint *hq_split_hint_create(HqWin *parent);
void hq_split_hint_reparent(HqSplitHint *h, HqWin *new_parent);
void hq_split_hint_show(HqSplitHint *h, int x, int y, int w, int ht, const char *label, int dark);
void hq_split_hint_hide(HqSplitHint *h);

HqFindBar *hq_findbar_create(
    HqWin *parent,
    HqFindChangedCb on_changed,
    HqFindStepCb on_step,
    HqVoidCb on_close,
    void *ud
);
void hq_findbar_reparent(HqFindBar *b, HqWin *new_parent);
void hq_findbar_set_pos(HqFindBar *b, int top, int right);
void hq_findbar_show(HqFindBar *b, const char *placeholder);
void hq_findbar_hide(HqFindBar *b);
void hq_findbar_set_count(HqFindBar *b, const char *text);
void hq_findbar_set_dark(HqFindBar *b, int dark);
void hq_findbar_text(HqFindBar *b, char *buf, size_t cap);
int hq_findbar_case_sensitive(HqFindBar *b);

/* ---- WebView ---- */
HqWebView *hq_wv_create(HqProfile *profile, int transparent, int is_web_tab, HqIpcCb on_ipc, void *ipc_ud);
void hq_wv_set_callbacks(HqWebView *wv, const HqWebCallbacks *cbs, void *ud);
void hq_wv_destroy(HqWebView *wv);
void hq_wv_load_url(HqWebView *wv, const char *url);
void hq_wv_load_html(HqWebView *wv, const char *html, const char *base_url);
void hq_wv_eval(HqWebView *wv, const char *js);
void hq_wv_eval_cb(HqWebView *wv, const char *js, HqStrCb cb, void *ud);
void hq_wv_eval_world(HqWebView *wv, const char *js, uint32_t world_id);
void hq_wv_eval_world_cb(HqWebView *wv, const char *js, uint32_t world_id, HqStrCb cb, void *ud);
void hq_wv_back(HqWebView *wv);
void hq_wv_forward(HqWebView *wv);
void hq_wv_reload(HqWebView *wv);
void hq_wv_reload_hard(HqWebView *wv);
void hq_wv_stop(HqWebView *wv);
int hq_wv_can_back(HqWebView *wv);
int hq_wv_can_forward(HqWebView *wv);
void hq_wv_url(HqWebView *wv, char *buf, size_t cap);
void hq_wv_title(HqWebView *wv, char *buf, size_t cap);
double hq_wv_zoom(HqWebView *wv);
void hq_wv_set_zoom(HqWebView *wv, double zoom);
// Dispatch a trusted mouse click at CSS-pixel coordinates of the page viewport.
// kind: 0 = left, 1 = right, 2 = middle. Returns 1 when dispatched, 0 when the
// view is hidden or coordinates are invalid.
int hq_wv_mouse_click(HqWebView *wv, double css_x, double css_y, int kind);
int hq_wv_is_playing_audio(HqWebView *wv);
int hq_wv_is_muted(HqWebView *wv);
void hq_wv_set_muted(HqWebView *wv, int muted);
void hq_wv_set_js_popups(HqWebView *wv, int allow);
void hq_wv_set_autoplay_blocked(HqWebView *wv, int blocked);
void hq_wv_set_webrtc_public_only(HqWebView *wv, int enabled);
void hq_wv_set_lifecycle(HqWebView *wv, int state); /* 0=Active, 1=Frozen, 2=Discarded */
int hq_wv_lifecycle(HqWebView *wv);
void hq_wv_set_bg(HqWebView *wv, int r, int g, int b, int a);
void hq_wv_focus(HqWebView *wv);
void hq_wv_find(HqWebView *wv, const char *q, int forward);
void hq_wv_find_ex(HqWebView *wv, const char *q, int forward, int case_sensitive);
void hq_wv_find_stop(HqWebView *wv);
void hq_wv_replace_misspelled(HqWebView *wv, const char *word);
void hq_wv_last_ctx_spell(HqWebView *wv, HqStrCb cb, void *ud);
void hq_wv_history_items(HqWebView *wv, int forward, HqStrCb cb, void *ud);
void hq_wv_history_go(HqWebView *wv, int offset);
void hq_wv_print(HqWebView *wv, HqWin *parent);
void hq_wv_print_to_pdf(HqWebView *wv, const char *path, int landscape, HqBoolCb cb, void *ud);
void hq_wv_open_devtools(HqWebView *wv);
void hq_wv_snapshot_png(HqWebView *wv, int max_w, HqBytesCb cb, void *ud);
void hq_wv_favicon_png(HqWebView *wv, HqBytesCb cb, void *ud);
void hq_wv_set_user_styles(HqWebView *wv, const char *css_utf8);
void hq_wv_set_pip_script(HqWebView *wv, const char *pip_js);
void hq_identity_set_config(const char *json_utf8);
void hq_wv_set_identity_script(HqWebView *wv, const char *js);
void hq_wv_std_action(HqWebView *wv, int action); /* 0=back,1=fwd,2=reload,3=copy,4=cut,5=paste,6=select_all,7=save_page,8=inspect,9=undo,10=redo,11=paste_plain,12=save_link,13=copy_image,14=save_image,15=view_source */
void hq_wv_request_close(HqWebView *wv);

void hq_perm_reply(HqPermReq *req, int allow);
void hq_protoreq_reply(HqProtoReq *req, int accept);
void hq_deskreq_pick(
    HqDeskReq *req,
    const char *title,
    const char *screens_label,
    const char *windows_label,
    const char *share_label,
    const char *cancel_label,
    int rtl
);
void hq_deskreq_cancel(HqDeskReq *req);
void hq_wv_screen_share_start(HqWebView *wv);
void hq_wv_screen_share_stop(HqWebView *wv);

/* ---- Native Dialogs, Popup Menus, Clipboard, Icons ---- */
void hq_file_dialog(
    HqWin *parent,
    int mode, /* 0=open1, 1=openN, 2=save, 3=dir1, 4=dirN */
    const char *title,
    const char *dir,
    const char *default_name,
    const char *filter,
    HqStrListCb cb,
    void *ud
);
void hq_confirm_dialog(
    HqWin *parent,
    const char *title,
    const char *message,
    const char *yes_lbl,
    const char *no_lbl,
    HqBoolCb cb,
    void *ud
);
void hq_popup_menu(
    HqWin *parent,
    const char *items_json,
    int x,
    int y,
    int rtl,
    int align_end,
    HqStrCb cb,
    void *ud
);
void hq_clipboard_set_text(const char *text);
void hq_clipboard_set_image_png(const uint8_t *png_bytes, size_t len);
int hq_clipboard_has_image(void);
void hq_clipboard_read_image_png(HqBytesCb cb, void *ud);
void hq_clipboard_read_uris(HqStrListCb cb, void *ud);
void hq_clipboard_read_text(HqStrCb cb, void *ud);
void hq_icon_theme_png(const char *icon_name, int size, HqBytesCb cb, void *ud);
void hq_win_show_toast(
    HqWin *win,
    const char *text,
    const char *action_label,
    int rtl,
    int dark,
    int duration_ms,
    HqVoidCb on_action,
    HqVoidCb on_drop,
    void *ud
);
void hq_prompt_dialog(
    HqWin *parent,
    const char *title,
    const char *message,
    const char *initial_text,
    const char *ok_lbl,
    const char *cancel_lbl,
    HqStrCb cb,
    void *ud
);

#ifdef __cplusplus
}
#endif
