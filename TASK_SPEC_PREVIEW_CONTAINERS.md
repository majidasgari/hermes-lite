# تسک: کانتینرها در هرمس براوزر — جداسازی کامل کوکی/ورود به ازای هر حساب (مثل Firefox Containers)

## ممنوعیت‌ها (خط اول)

- **کامیت نکن، تگ نزن، پوش نکن.**
- تغییرات uncommitted موجود در `src/main.rs`، `ui/app.js`، `ui/app.css`، `ui/index.html` (و پنج فایل `TASK_SPEC_*.md` موجود در ریشه) کارِ تسک‌های قبلی است: **دست نزن، برنگردان، بازنویسی نکن** (هیچ `git checkout` / `reset` / `stash` نزن). روی همین درخت بساز.
- اپ را اجرا نکن، در آن نصب نکن (`~/.local/bin` دست نزن)، هیچ پردازه‌ای را kill نکن.
- بیلد و تست فقط با env سیستم‌روت (پایین آمده). `cargo build` بدون آن شکست می‌خورد.
- هیچ وابستگی جدیدی به `Cargo.toml` اضافه نکن. هیچ `cargo add`ی نه.
- یو‌ای‌اکس این اسپک **با ماکت تصویب شدهٔ کاربر** تطبیق داده شده؛ طرح و متن‌ها را عوض نکن (رنگ‌ها، جای چیپ، منوها، متن‌های i18n عیناً همین‌ها).

## وضعیت پایه (anchors)

ریپو: `/data/Codes/hermes-lite`، شاخه `main`، HEAD `91b59a3`. فایل اصلی: `src/main.rs` (~10400 خط؛ یک فایل غول، همهٔ کد پنل پیش‌نمایش در آن است) + `ui/index.html`، `ui/app.css`، `ui/app.js` + `scripts/preview_mcp.py` (با `include_str!` در `src/main.rs:39` داخل باینری امبد می‌شود).

لنگرهای امروز (شمارهٔ خط‌ها بعد از ویرایش‌های این تسک جابه‌جا می‌شوند؛ با نام نماد grep کن):
- `struct PvTab` ~4045 (فیلدها: id, kind, private, view, wv, wrap, url, title, status, pinned, favicon, hover_url, find_total, find_idx, unloaded)
- `struct PvState` ~4071 (tabs, active, next_id, width, open, undocked, fill, overlay, rtl, vertical, pending_cred, closed_tabs, adblock, show_bmbar, web_persian_font, web_force_dark, find_open, find_query, html_fullscreen, was_win_fullscreen)
- `struct PreviewCtl` ~4334 — فیلدهای مهم: `popups: mpsc::Sender<(String, bool)>` (4341)، `ctx: Rc<RefCell<wry::WebContext>>` (4343، **متن یکتا برای همهٔ تب‌های عادی**)، `undock`، `pending_pdf_tabs`…
- `fn closed_tabs_push(stack: &mut Vec<(String, String)>, kind, url)` ~154؛ فیلد `closed_tabs: Vec<(String, String)>` ~4091؛ push در `close_tab` ~7784؛ `reopen_closed_tab` ~6156.
- `fn cookie_runtime_dir` 4552، `cookie_jar_file` 4557، `cookie_enc_file` 4558، `cookie_legacy_file` 4559، `cookie_key` 4568، `gpg_cookie` ~4586، `snapshot_cookie_jar` 4607، `prepare_cookie_jar` 4626، `cookie_storage_once(ctx: &webkit2gtk::WebContext)` 4648 (مجموعهٔ دیده‌شدهٔ استاتیک بر اساس اشاره‌گر خام ctx).
- `main()`: `prepare_cookie_jar()` ~8140؛ تایمر ۵ ثانیه‌ای snapshot ~9562–9577 (Rc<Cell<(len,mtime)>>)؛ `snapshot_cookie_jar()` پایانی ~9595.
- `PreviewCtl` init: 8381–8404 — `ctx: Rc<RefCell<wry::WebContext>>` با `wry::WebContext::new(Some(home/.local/share/hermes-lite/webdata))`؛ کانال popup: `let (popup_tx, popup_rx) = mpsc::channel::<(String, bool)>();` 8352؛ `restore_session()` 8455.
- `fn add_tab_kind_full_opt(&self, url: &str, kind: &'static str, private: bool, lazy: bool) -> u64` 7248 — می‌سازد:
  ```rust
  let mut ctx = self.ctx.borrow_mut();
  let builder = WebViewBuilder::new_with_web_context(&mut ctx)
      .with_incognito(private)
      .with_proxy_config(...).with_visible(true).with_devtools(true)
      .with_ipc_handler(...)                       // cred_found / icon
      .with_new_window_req_handler(move |u, _| { let _ = popups.send((u, private)); wry::NewWindowResponse::Deny })
      .with_on_page_load_handler(...);
  let pv = builder.build_gtk(&wrap).expect(...);
  let wv = pv.webview();
  apply_proxy_with_bypass(&wv);
  if let Some(wctx) = wv.context() { self.attach_downloads_once(&wctx); }
  ... adblock / user content / context menu (~7376) ...
  if !private { if let Some(ctx) = wv.context() { cookie_storage_once(&ctx); } }   // ~7596-7601
  ```
  منوی راست‌کلیک لینک همان‌جاست (~7384–7414): آیتم‌های `hl_open_bg` → `add_tab_background(&u1, private)` و `hl_open_priv` → `add_private_tab(&u2)`.
- `add_tab` 7223 (→ kind web, private=false)، `add_tab_lazy(url, title, favicon)` 7227، `add_private_tab` 7242، `add_tab_kind` 7245، `new_tab()` 6550، `new_private_tab()` 6557، `focus_address` 6568، `toggle` ~6836، `undock` 6915 (کروم پنجرهٔ جدا با `WebViewBuilder::new()` ساخته می‌شود ولی صفحه‌ها/کانتکست‌ها دست نمی‌خورند)، `select` 7188، `open_kind_tab` 7217، `load_tab` 7727، `close_tab` 7774، `open_url` 7800، `tabs_json` 7813، `with_tab` 7826.
- `push_state` 6358: آرایهٔ `tabs` در 6372–6415 ساخته و در 6418–6439 payload می‌شود (`__previewState` به چت‌ویو **و** کروم پنجرهٔ جدا). `save_session` 6698، `restore_session` 6724 (`session_load/save` 4888/4893 → `~/.local/share/hermes-lite/session.json`).
- `handle_browser_ipc(&self, msg: &Value, eval: &dyn Fn(&str)) -> bool` 5279: `pv_new_tab` 5309 → `self.new_tab()`، `pv_new_private_tab` 5310، `pv_select_tab` 5311، `pv_close_tab` 5463 …؛ `detached_ipc` 7105 در انتها به همین `handle_browser_ipc` می‌رسد، پس **هر دستور جدید را فقط در `handle_browser_ipc` اضافه کن؛ پنجرهٔ جدا خودش پوشش داده می‌شود.**
- `clear_browsing_data` 5187 و `clear_site_data` 5233 هر دو فقط **یک** کانتکست را می‌گیرند (`s.tabs.iter().find(...).and_then(|t| t.wv.context())`).
- حلقهٔ پل agent (glib timer) ~9298: popupها (`for (u, private) in popup_urls` → `add_private_tab`/`add_tab`) و متدهای `open` (~9315)، `new_tab` (~9335)، `select_tab`، `close_tab`، `tabs` (9369 → `tabs_json`)، `close`، `read`، `act`، `screenshot`.
- تست‌های واحد: `#[cfg(test)] mod tests` 9602؛ `closed_tabs_stack_pushes_caps_and_pops_lifo` 10300 (باید با تاپل ۳تایی به‌روز شود).
- UI: `ui/index.html` — `#pv-chrome` 10–105 (`#pv-head-row` 11–63، `#pv-tabs-row` 64–93، `#pv-urlwrap` 94–97 شامل `#pv-urlview` و `#pv-address`)، `#pv-tabsheet` 143–149، `#pv-bsettings` 252–378 (ریل 253–260: `button.ph-nav[data-pbs]`؛ پنل‌ها `.pbs-pane#pbs-pane-<name>`)، `#pv-ctx` 400.
- `ui/app.js` — `I18N` از 42 (en) و ~196 (fa)؛ `pvTabIcon` 5265، `pvTabLabel` 5291، `pvTabMenu` 5308، `renderPvVertical` 5355، `renderPvChrome` 5382 (لوپ تب‌ها 5446–5466؛ چیپ/آدرس در 5477–5487؛ `setAddressView`)، `renderTabSheet` 5848، `pvMenuAdd` 5923، `openPvMainMenu` 5932، `pvCtxCommon` 5970، `PBS_TITLES` 6434، `setBrowserSettingsTab` 6449، `openBrowserSettings` 6464، `window.__previewState` 6716، `$('#pv-newtab').onclick` 6742.
- `ui/app.css` — `#pv-urlwrap` 1937–1964 (flex، `viewing`، `.private`)، `.pv-tab` 2025–2084، `#pv-bsettings`/`#pbs-rail` 2120–2170 (ریل فقط با `.wide`)، `#pv-tabsheet`/`.pv-sheet-*` 2389–2445، `#pv-ctx`/`.pv-ctx-item`/`.pv-ctx-sep` 2549–2560، `.pb-btn` 2592.

## هدف (تصویب‌شده توسط کاربر — عوض نشود)

کانتینر = یک نام + رنگ + **WebContext جدا** (جار کوکی، localStorage، IndexedDB، کشِ جدا). «بدون کانتینر» (id = 0) همان رفتار امروز است و هیچ ورودی‌ای را پاک نمی‌کند.

جریان‌های کاربر:
1. **خط رنگی روی زبانه‌ها**: زبانهٔ هر کانتینر یک خط ۳px به رنگ کانتینر بالای pill دارد (در نوار عمودی: نوار ۳px در لبهٔ جلویی `.pv-vtab`). tooltip زبانه = «نام کانتینر — برچسب».
2. **چیپ در نوار نشانی**: در تب فعالِ کانتینردار، یک چیپ رنگی (نقطه + نام) اول `#pv-urlwrap` ظاهر می‌شود؛ `#pv-urlwrap` کلاس `has-ctx` می‌گیرد (حاشیه هم‌رنگ + پس‌زمینهٔ ۱۲٪ همان رنگ)؛ کلیک روی چیپ = منوی کانتینر.
3. **+ / Ctrl+T**: تب جدید در **کانتینر تب فعال** باز می‌شود (اگر تب فعال private یا files/git/بدون کانتینر بود → بدون کانتینر). راست‌کلیک روی `#pv-newtab` = لیست کانتینرها (+ «بدون کانتینر») برای باز کردن تب جدید در آن‌ها (دستور `pv_new_tab_in`).
4. **راست‌کلیک روی زبانه** (منوی فعلی `pvTabMenu`): بخش «انتقال به کانتینر» با یک آیتم رنگی برای هر کانتینر دیگر (+ «بدون کانتینر» اگر تب در کانتینر است). اجرا: تب در همان جایگاه (index) در کانتینر مقصد از نو باز می‌شود و تب قبلی بسته می‌شود (بدون رفتن به استک reopen).
5. **راست‌کلیک روی لینک داخل صفحه** (منوی GTK در `connect_context_menu`): «باز کردن پیوند در تب پس‌زمینه» در همان کانتینر تبِ جاری باز شود؛ «… در تب ناشناس» مثل امروز؛ و بعد از آن برای هر کانتینر: «باز کردن پیوند در کانتینر «<نام>»» (فریموارد-فریموارد via `add_tab_in` + `select`).
6. **شیت زبانه‌ها** (`renderTabSheet`، حالت باریک/موبایل): کارت هر تب کانتینردار خط رنگی ۳px بالا + نام کانتینر رنگی کنار دامنه (`کار · discord.com`)؛ اگر کانتینری هست، یک ردیف چیپ `.pv-sheet-ctxrow` (اول «بدون کانتینر» با نقطهٔ خط‌چین، بعد هر کانتینر با نقطهٔ رنگی) که کلیک‌شان `pv_new_tab_in` می‌فرستد. دو دکمهٔ «تب جدید»/«ناشناس» پایین دست‌نخورده بمانند.
7. **تنظیمات مرورگر ← تب تازهٔ «کانتینرها»**: ریل `data-pbs="containers"` بین «حریم خصوصی و امنیت» و «اسکریپت‌ها و استایل‌ها»؛ پنل: یک `pbs-note` توضیحی، `pbs-card` لیست کانتینرها (نقطهٔ رنگی + نام + «N زبانهٔ باز» اگر >0 + دکمه‌های «تغییر نام» و «حذف»)، حذف **درجا** با تأیید دو مرحله‌ای (متن هشدار + «حذف»/«انصراف» — از `window.confirm` استفاده نکن)، دکمهٔ «+ کانتینر جدید» که فرم درجا را باز می‌کند: input نام (maxlength 40) + ۸ دایرهٔ رنگ (`.pbc-sw`) + ذخیره/انصراف؛ خطای اعتبارسنجی زیر فرم (`#pbc-f-err`).
8. **بریج agent**: `desktop_preview` پارامتر `container` (نام یا id) روی `open`/`new_tab` و اکشن جدید `containers`؛ `tabs` هر تب `container` و `container_name` داشته باشد.
9. **پایداری**: `session.json` کانتینرِ هر تب را نگه می‌دارد؛ تب private هرگز کانتینر نمی‌گیرد و در `session.json` نمی‌آید؛ popup/`window.open` از یک تب کانتینردار در همان کانتینر باز می‌شود.
10. پاک‌کردن داده‌ها (`clear_site_data` برای یک هاست و پاک‌کردن کوکی/کش کلی) باید **همهٔ** کانتکست‌ها و همهٔ جارهای کانتینرها را پوشش دهد.

سقف: `CONTAINER_MAX = 24` کانتینر، `CONTAINER_NAME_MAX = 40` نویسه. رنگ‌ها (نام ذخیره‌شده در JSON → hex در CSS/JS): `blue #3b82f6`, `purple #8b5cf6`, `pink #ec4899`, `red #ef4444`, `orange #f97316`, `yellow #eab308`, `green #22c55e`, `teal #14b8a6`. رنگ نامعتبر → `blue`.

خارج از دامنه (در این تسک نه): قواعد «این سایت همیشه در این کانتینر باز شود»، کانتینر برای تب‌های private، همگام‌سازی کانتینرها/بوکمارک‌ها بین کانتینرها، مجوزهای سایت به‌ازای کانتینر (مجوزها مثل امروز سراسری‌اند)، تاریخچه/بوکمارک/فاویکون سراسری می‌مانند.

## قرارداد بسته — Rust

### ۱) ذخیره‌گاه کانتینر (فایل `containers.json`)

کنار هلپرهای session/favicon در `src/main.rs`:

```rust
const CONTAINER_COLORS: [&str; 8] = ["blue", "purple", "pink", "red", "orange", "yellow", "green", "teal"];
const CONTAINER_NAME_MAX: usize = 40;
const CONTAINER_MAX: usize = 24;

#[derive(Clone, Debug, PartialEq)]
struct PvContainer { id: u64, name: String, color: String }

fn containers_path() -> PathBuf { home().join(".local/share/hermes-lite/containers.json") }

/// (next_id, containers). فایل غایب/خراب = خالی (next_id = 1).
fn containers_load() -> (u64, Vec<PvContainer>)

/// نوشتن اتمیک (tmp + rename) — مثل session_save.
fn containers_save(next_id: u64, list: &[PvContainer])

/// اعتبارسنجی نام/رنگ. `editing_id` کانتینری است که تغییر نام می‌دهد (0 = جدید).
/// خطاها: "empty" | "too_long" | "duplicate" | "too_many". خالص → تست واحد.
fn container_validate(name: &str, color: &str, editing_id: u64, list: &[PvContainer]) -> Result<(String, String), &'static str>

/// درج/به‌روزرسانی در لیست؛ id برگشتی. خطا مثل بالا. خالص → تست واحد.
fn container_upsert(next_id: &mut u64, list: &mut Vec<PvContainer>, id: u64, name: &str, color: &str) -> Result<u64, &'static str>

/// «کار» / «4» / "default" / "0" → id؛ "default"/""/«none» → Some(0)؛ ناشناس → None. خالص.
fn resolve_container_ref(raw: &str, list: &[PvContainer]) -> Option<u64>
```

- JSON: `{"next_id": 2, "containers": [{"id": 1, "name": "کار", "color": "blue"}]}`.
- قواعد `container_validate`: `name.trim()`؛ خالی → `empty`؛ `chars().count() > 40` → `too_long`؛ تکراری (case-insensitive بین کانتینرهای دیگر، `to_lowercase`) → `duplicate`؛ `color` خارج از `CONTAINER_COLORS` → `"blue"`. در `container_upsert`: id==0 یعنی جدید و اگر `list.len() >= CONTAINER_MAX` → `too_many`؛ id موجود یعنی ویرایش (id پیدا نشد → مثل جدید نه؛ `Err("empty")` برنگردان — `Err("missing")` کافی است ولی UI فقط همین چهار کد را ترجمه می‌کند؛ برای سادگی id ناموجود = بی‌اثر با `Err("duplicate")` نه — **مشخص شد: برای id ناموجود `Ok(id)` بدون تغییر برنگردان؛ `Err("empty")` هم نه؛ تصمیم: `Result<u64, &'static str>` با کد پنجم `"missing"` و JS فقط برای چهار کد اول متن دارد و بقیه را «خطا» نشان می‌دهد**).
- در `PvState` دو فیلد اضافه کن: `containers: Vec<PvContainer>` و `container_next: u64` (در init سازنده: `let (container_next, containers) = containers_load();` قبل از `PvState { ... }`). هر تغییر → `containers_save(s.container_next, &s.containers)`. `push_state` از همین لیست JSON می‌سازد (خواندن فایل در push_state لازم نیست).

### ۲) کانتکست و جار کوکی هر کانتینر

- در `PreviewCtl`:
  ```rust
  /// کانتکست‌های اضافه، یکی برای هر کانتینر (lazy): جار کوکی، استوریج و کش مستقل.
  container_ctxs: Rc<RefCell<HashMap<u64, ContainerCtx>>>,
  ```
  و `struct ContainerCtx { ctx: wry::WebContext, wired: bool }` (کنار PvTab). در init: `container_ctxs: Rc::new(RefCell::new(HashMap::new()))`.
- مسیرها (توابع قدیمی را به `_for(cid)` تبدیل کن و نسخهٔ بدون‌آرگومان را به‌عنوان wrapper `_for(0)` نگه دار تا بقیهٔ کدها/تست‌ها بی‌تغییر بمانند):
  ```rust
  fn container_data_dir(cid: u64) -> PathBuf { home().join(format!(".local/share/hermes-lite/webdata-c/{cid}")) }
  fn cookie_jar_file_for(cid: u64) -> PathBuf   // 0: cookies.txt   | cid: cookie_runtime_dir()/cookies-c{cid}.txt
  fn cookie_enc_file_for(cid: u64) -> PathBuf   // 0: webdata/cookies.enc | cid: container_data_dir(cid)/cookies.enc
  fn cookie_legacy_file_for(cid: u64) -> PathBuf // 0: webdata/cookies | cid: container_data_dir(cid)/cookies
  fn snapshot_cookie_jar_for(cid: u64)
  fn prepare_cookie_jar_for(cid: u64)
  fn point_cookie_storage(ctx: &webkit2gtk::WebContext, jar: &Path)  // بدنهٔ فعلی set_persistent_storage
  ```
  `cookie_storage_once(ctx)` فعلی = guardِ دیده‌شده‌ها (همان static SEEN بر اساس اشاره‌گر) + `point_cookie_storage(ctx, &cookie_jar_file_for(0))`.
- در `main()`: بعد از `prepare_cookie_jar()` فعلی، برای هر کانتینر در `containers_load().1` هم `prepare_cookie_jar_for(c.id)` صدا بزن (قبل از ساخت اولین webview).
- تایمر ۵ ثانیه‌ای snapshot و snapshot پایانی `main()`: برای `[0] ∪ همهٔ idهای containers_load().1` (به‌ازای هر cid جدا `(len, mtime)` را نگه دار؛ `Rc<RefCell<HashMap<u64,(u64,u64)>>>`). در پایان `snapshot_cookie_jar_for(cid)` برای همه.
- اتصال جار در `add_tab_kind_full_opt` (جای بلوک 7596–7601 فعلی):
  - `container == 0` (یا private که کلاً رد می‌شود): مثل امروز `cookie_storage_once(&wctx)`.
  - `container > 0`: `container_ctxs.borrow_mut().get_mut(&container)`: اگر `!wired` → `point_cookie_storage(&wctx, &cookie_jar_file_for(container))` و `wired = true`. (این پرچم به‌جای مجموعهٔ اشاره‌گر خام است، چون کانتکست حذف‌شده ممکن است آدرسش دوباره استفاده شود؛ هرگز نباید کانتکستِ کانتینرِ تازه از اتصال به جار خودش جا بماند.)
  - **private هرگز**: نباید به جار هیچ کانتینری وصل شود.

### ۳) PvTab / ساخت تب

- `PvTab` فیلد `container: u64` (0 = بدون کانتینر؛ برای private و kind غیر web همیشه 0).
- امضا: `fn add_tab_kind_full_opt(&self, url: &str, kind: &'static str, private: bool, lazy: bool, container: u64) -> u64`.
  - ابتدای تابع: `let container = if private || kind != "web" { 0 } else { container };` و اگر `container != 0` در `self.st.borrow().containers` نبود → `0`.
  - انتخاب کانتکست برای builder — الگو (Closure `build` که زنجیرهٔ فعلی builder را نگه دارد و فقط کانتکست را از بیرون بگیرد):
    ```rust
    // خصوصی: wry با with_incognito(true) کانتکست مشترک را نادیده می‌گیرد (مثل امروز).
    // عادی: منبع مشترک self.ctx.
    // کانتینر: کانتکست مستقل خودش از container_ctxs (lazy ساخته می‌شود).
    let pv = if private || container == 0 {
        let mut ctx = self.ctx.borrow_mut();
        build(&mut ctx)
    } else {
        let mut map = self.container_ctxs.borrow_mut();
        let e = map.entry(container).or_insert_with(|| ContainerCtx {
            ctx: wry::WebContext::new(Some(container_data_dir(container))), wired: false,
        });
        build(&mut e.ctx)
    };
    ```
    توجه: `WebViewBuilder::new_with_web_context(&'a mut wry::WebContext)` کانتکست را تا `build_gtk` قرض می‌گیرد؛ `ctx`/`map` را تا بعد از `build_gtk` زنده نگه دار و **بعد از** ساخت وب‌ویو دوباره `container_ctxs` را borrow کن (برای پرچم `wired`). `wry::WebContext` نه Clone است نه Deref؛ وب‌ویو را از `build_gtk` بگیر و `wv.context()` بدهد. `container_data_dir(container)` را قبل از `WebContext::new` بساز (`create_dir_all`؛ umask 0077 سراسری است).
  - `with_proxy_config(...)` و `apply_proxy_with_bypass(&wv)` و `attach_downloads_once` و adblock/usercontent مثل امروز (همه روی کانتکست همان wv کار می‌کنند).
  - popup: کانال را به `(String, bool, u64)` تغییر بده: `mpsc::Sender<(String, bool, u64)>` در `PreviewCtl` و `mpsc::channel::<(String, bool, u64)>()` در init؛ در `with_new_window_req_handler`: `popups.send((u, private, if private { 0 } else { container }))`؛ در حلقهٔ گیرنده (~9300): private → `add_private_tab`؛ وگرنه `add_tab_in(&u, container)` (اگر کانتینر نبود تابع خودش به 0 برمی‌گردد).
  - منوی راست‌کلیک لینک: `hl_open_bg` → `c1.add_tab_background(&u1, private, container)` (امضای `add_tab_background(&self, url, private, container: u64)`؛ private → `add_private_tab`، وگرنه `add_tab_in(url, container)`). بعد از `hl_open_priv`، برای هر `c` در `ctl_cm.st.borrow().containers.clone()` یک آیتم:
    ```rust
    let label = if fa { format!("باز کردن پیوند در کانتینر «{}»", c.name) }
                else { format!("Open link in container “{}”", c.name) };
    // name یکتا: format!("hl_open_ctx{}", c.id) ؛ onClick: let tid = c2.add_tab_in(&u2, c.id); c2.select(tid);
    ```
    ترتیب منو: bg، private، آیتم‌های کانتینری (به ترتیب لیست)، copy link، جداکننده، آیتم‌های AI. اگر `containers` خالی بود هیچ آیتم اضافه‌ای نه.
- تابع‌های کمکی تازه:
  ```rust
  fn add_tab_in(&self, url: &str, container: u64) -> u64
  fn add_tab_lazy(&self, url: &str, title: &str, favicon: &str, container: u64) -> u64
  /// کانتینر تب فعال برای تب جدید: اگر تب فعال web و غیر private و کانتینرش موجود بود → همان، وگرنه 0.
  fn new_tab_container(&self) -> u64
  fn new_tab_in(&self, container: u64)   // add_tab_in("about:blank", c); select; focus_address
  ```
  `add_tab(url)` = `add_tab_in(url, 0)`؛ `add_tab_kind` = کانتینر 0؛ `add_tab_lazy` امضایش container می‌گیرد.
  `new_tab()` (6550): `let c = self.new_tab_container(); let id = self.add_tab_in("about:blank", c); self.select(id); self.focus_address();`
  `focus_address` اگر تبی نبود: تب خالی کانتینر 0 (مثل امروز). `toggle`/`open_url`/`ask_deepseek`/`focus_address`: دست‌نخورده (پیش‌فرض 0).
- `move_tab_to_container(&self, id: u64, cid: u64)`:
  - تب باید web، غیر private، و `t.container != cid` باشد؛ `cid == 0` یا در لیست کانتینرها. وگرنه بی‌اثر.
  - ایندکس فعلی، url، pinned را بردار؛ `let nid = self.add_tab_kind_full_opt(url_or_blank, "web", false, false, cid);` سپس در `s.tabs` تب جدید را از انتها بردار و در همان ایندکس قبلی درج کن؛ `pinned` را کپی کن؛ تب قدیم را **بی‌افزودن به `closed_tabs`** حذف کن (هلپر `remove_tab_quiet(id)` = حذف از `s.tabs` + `self.stack.remove(&tab.wrap)` + drop — بدون تغییر active و بدون push، push توسط `select` یا فراخوان). اگر تب قدیم active بود → `self.select(nid)`؛ وگرنه `self.push_state()`.
- `closed_tabs`: `Vec<(String, String, u64)>`؛ `closed_tabs_push(stack, kind, url, container)`؛ در `close_tab` مقدار `tab.container` را بده؛ در `reopen_closed_tab`: اگر کانتینر در لیست نبود یا 0 بود → 0؛ `self.add_tab_in(&url, cid)` (kind files/git مثل امروز `open_kind_tab`) بعد `select` و (مثل رفتار فعلیِ `open_url(&url, true)`) `show()`. تست `closed_tabs_stack_pushes_caps_and_pops_lifo` را با تاپل ۳تایی به‌روز کن.
- `save_session`: به هر entry `"container": t.container` اضافه کن (فقط web؛ برای files/git هم 0). `restore_session`: `let cid = t["container"].as_u64().unwrap_or(0);` اگر در کانتینرهای بارگذاری‌شده نبود → 0؛ `self.add_tab_lazy(url, title, fv, cid)`. توجه: `restore_session` بعد از بار شدن `PvState` با `containers` صدا می‌شود (ترتیب init را فحس کن؛ `restore_session` در 8455 صدا زده می‌شود).
- `push_state`: در آرایهٔ `tabs` فیلد `"container": t.container` (برای همهٔ تب‌ها، private هم 0)؛ در payload سطح بالا `"containers": [{ "id","name","color" }]` (از `s.containers`).
- `tabs_json`: `"container": t.container` و `"container_name": String` (برای 0: `"default"`؛ وگرنه نام کانتینر؛ اگر نام پیدا نشد `""`). و متد `containers_json(&self) -> Value`: `{ "containers": [{ "id","name","color","open_tabs": <تعداد تب‌های web غیرprivate باز در آن کانتینر> }] }`.
- `clear_site_data(host)` و `clear_browsing_data(...)`: به‌جای «اولین تب web غیرprivate»، **همهٔ کانتکست‌های غیرتکراری** تب‌های web غیرprivate را بگیر (دِدوپلیکیت بر اساس اشاره‌گر خام `gtk::glib::translate::ToGlibPtr`)، روی هرکدام همون کار قبلی را انجام بده. در `clear_browsing_data` پاک‌کردن فایل‌های جار (`clear_cookies && range_secs == 0`) باید برای `0` و همهٔ idهای کانتینرها (جار RAM و enc هر دو) انجام شود.
- `delete_container(&self, cid: u64)`:
  1) همهٔ تب‌های `container == cid` را با `remove_tab_quiet` بردار.
  2) `self.container_ctxs.borrow_mut().remove(&cid);` (کاهش WebContext).
  3) `let _ = std::fs::remove_file(cookie_jar_file_for(cid));` و `let _ = std::fs::remove_dir_all(container_data_dir(cid));` (بهترین تلاش).
  4) از `s.containers` حذف و `containers_save`.
  5) اگر تب فعال حذف شده بود: مثل `close_tab` یکی از همسایه‌ها را `select` کن یا اگر تب‌ای نماند `hide()`. در هر حال `push_state`.
  - بعد از حذف، id هرگز دوباره استفاده نمی‌شود (`container_next` فقط بالا می‌رود).

### ۴) دستورهای IPC جدید (فقط داخل `handle_browser_ipc`)

| cmd | ورودی | کار |
|---|---|---|
| `pv_new_tab_in` | `{container: u64}` | `self.new_tab_in(cid)` (validate: موجود یا 0) |
| `pv_move_tab` | `{tab: u64, container: u64}` | `self.move_tab_to_container(id, cid)` |
| `pv_container_save` | `{id: u64, name: String, color: String}` | `container_save(id, name, color)` → همیشه `eval("window.__pvContainerSaved && window.__pvContainerSaved({...})")` با `{ok:true,id}` یا `{ok:false,error:"empty|too_long|duplicate|too_many|missing"}`؛ موفق → `push_state` |
| `pv_container_delete` | `{id: u64}` | `self.delete_container(id)` |

`container_save(&self, id, name, color)`: روی `st` borrow، `container_upsert(&mut s.container_next, &mut s.containers, id, &name, &color)` (برای id==0 `container_upsert` ممکن است next_id را عوض کند — ترتیب borrow مراقب باش)، `containers_save`، `Ok(id2)` → `push_state`.

### ۵) پل agent (Rust + `scripts/preview_mcp.py`)

در بلوک `match method` حلقهٔ پل (~9314):
- `"open"`: پارامتر اختیاری `container` (رشته). اگر آمد:
  ```rust
  let cid = match params["container"].as_str().map(str::trim) {
      Some(s) if !s.is_empty() => match resolve_container_ref(s, &pv_br.st.borrow().containers) {
          Some(id) => id, None => { let _ = reply.send(err(&format!("no container named {s}"))); continue; }
      }, _ => 0,
  };
  ```
  اگر `container` در پارامترها بود (کلید موجود) → همیشه تب جدید در آن کانتینر: `let id = pv_br.add_tab_in(&url, cid); pv_br.select(id); pv_br.show();` (private غلبه دارد فقط اگر `private==true` — آن مثل امروز). اگر `container` نبود → رفتار امروز عیناً (private/ new_tab/ open_url).
- `"new_tab"`: اگر `container` آمد → `add_tab_in(&u, cid)` (resolve یا خطا مثل بالا)؛ وگرنه امروز (`container=0`).
- متد جدید `"containers"` → `ok(pv_br.containers_json())`.
- `"tabs"` → `tabs_json()` که الان container دارد.
- `open_url` را دست نزن؛ `add_tab_in` کافی است.

`scripts/preview_mcp.py`:
- `PREVIEW_TOOL["inputSchema"]["properties"]` → `"container": {"type":"string","description":"open/new_tab: container name or id (see action='containers'); with open, a container opens the url in a new tab inside it. Omitted = no container."}`؛ `action` enum → اضافه شود `"containers"`.
- توضیح tool: یک جمله دربارهٔ کانتینرها («containers keep separate cookies/logins; use action='containers' to list them، tabs report their container»).
- `call_tool`: `containers` → `r = bridge("containers", {})`؛ در `open` و `new_tab` اگر `args.get("container")` بود در params بفرست (`"container": str(args["container"])`). بقیهٔ مسیرها بی‌تغییر. یادت باشد این فایل با `include_str!` امبد می‌شود؛ فقط ویرایش کافی است، بیلد دوباره امبد می‌کند.

## قرارداد بسته — رابط کاربری

### CSS (همین قواعد، تصویب‌شده؛ در `ui/app.css` بعد از قواعد `.pv-tab` / `#pv-urlwrap` / `.pv-sheet-*` و بخش تنظیمات اضافه شود)

```css
/* خط رنگی کانتینر روی زبانه‌ها */
.pv-tab.has-ctx { position: relative; }
.pv-tab.has-ctx::before { content: ''; position: absolute; top: 0; left: 7px; right: 7px; height: 3px;
  border-radius: 0 0 3px 3px; background: var(--ctx-color); }
.pv-tab.has-ctx.pinned::before { left: 4px; right: 4px; }

/* نوار نشانی کانتینردار + چیپ */
#pv-urlwrap.has-ctx { border-color: var(--ctx-color); background: var(--ctx-bg); }
#pv-urlwrap.has-ctx #pv-address { padding-left: calc(12px + var(--ctx-chip-w, 0px)); }
.pv-ctx-chip { flex: 0 0 auto; display: inline-flex; align-items: center; gap: 5px; height: 20px;
  padding: 0 8px 0 6px; border: 0; border-radius: 10px; background: var(--ctx-bg); margin-inline-end: 2px;
  color: var(--text); font: inherit; font-size: 10.5px; font-weight: 600; cursor: pointer;
  max-width: 92px; direction: rtl; }
.pv-ctx-chip[hidden] { display: none; }
.pv-ctx-chip i { width: 7px; height: 7px; border-radius: 50%; background: var(--ctx-color); flex: 0 0 auto; }
.pv-ctx-chip span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pv-ctx-chip:hover { filter: brightness(.96); }

/* ردیف‌های منو */
.pv-ctx-label { font-size: 10px; color: var(--muted); padding: 4px 10px 2px; }
.pv-ctx-dot { display: inline-block; width: 8px; height: 8px; border-radius: 50%; margin-inline-end: 7px; vertical-align: -1px; }
.pv-ctx-dot.none { border: 1.5px dashed var(--muted); background: transparent; box-sizing: border-box; }
.pv-ctx-item .dotlbl { display: inline-flex; align-items: center; }

/* نوار عمودی: نوار رنگی لبه */
.pv-vtab.has-ctx { position: relative; }
.pv-vtab.has-ctx::before { content: ''; position: absolute; top: 5px; bottom: 5px; inset-inline-start: 0; width: 3px;
  border-radius: 2px; background: var(--ctx-color); }

/* شیت زبانه‌ها */
.pv-sheet-tab.has-ctx::before { content: ''; position: absolute; top: 0; left: 0; right: 0; height: 3px; background: var(--ctx-color); }
.pv-sheet-ctxrow { grid-column: 1 / -1; display: flex; flex-wrap: wrap; gap: 6px; padding: 2px 0; }
.pv-sheet-chip { display: inline-flex; align-items: center; gap: 5px; height: 26px; padding: 0 10px 0 8px;
  border: 1px solid var(--border); border-radius: 13px; background: var(--input-bg); color: var(--text);
  font: inherit; font-size: 11px; cursor: pointer; }
.pv-sheet-chip i { width: 7px; height: 7px; border-radius: 50%; background: var(--ctx-color); }
.pv-sheet-chip.none { color: var(--muted); }
.pv-sheet-chip.none i { background: transparent; border: 1.5px dashed var(--muted); box-sizing: border-box; }
.pv-sheet-ctxname { color: var(--ctx-color); font-weight: 600; }

/* تنظیمات → کانتینرها */
.pbc-row { display: flex; align-items: center; gap: 10px; padding: 11px 14px; border-bottom: 1px solid var(--border); font-size: 13px; color: var(--text); }
.pbc-row:last-child { border-bottom: 0; }
.pbc-dot { width: 14px; height: 14px; border-radius: 50%; flex: 0 0 auto; }
.pbc-meta { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.pbc-name { font-weight: 600; }
.pbc-sub { font-size: 11px; color: var(--muted); }
.pbc-row .pb-btn { flex: 0 0 auto; }
.pbc-del { color: #c0392b; border-color: #e3b5ae; }
.pbc-confirm { flex: 1; font-size: 12px; line-height: 1.6; }
.pbc-form { max-width: 680px; padding: 12px; border: 1px solid var(--border); border-radius: 11px;
  background: var(--input-bg); display: flex; flex-direction: column; gap: 10px; }
.pbc-form[hidden] { display: none; }
.pbc-form input[type="text"] { border: 1px solid var(--border); border-radius: 7px; background: var(--card);
  color: var(--text); font: inherit; font-size: 12.5px; padding: 6px 10px; outline: none; }
.pbc-swatches { display: flex; gap: 8px; align-items: center; }
.pbc-sw { width: 20px; height: 20px; padding: 0; border-radius: 50%; border: 2px solid transparent;
  background: var(--sw); cursor: pointer; box-sizing: border-box; }
.pbc-sw.on { box-shadow: 0 0 0 2px var(--card), 0 0 0 4px var(--sw); }
.pbc-lbl { font-size: 11.5px; color: var(--muted); }
.pbc-err { font-size: 11.5px; color: #c0392b; }
.pbc-err[hidden] { display: none; }
```
(نکته: در ماکت `.pv-ctx-chip` با `<i>` و `<span>` ساخته شده و `#pv-urlwrap` در حالت `viewing` هم چیپ را نشان می‌دهد؛ `--ctx-chip-w` را جاوااسکریپت بعد از ست‌کردن متن چیپ از `chip.offsetWidth` می‌گذارد تا متن ورودی آدرس زیر چیپ نرود — همین رفتار لازم است.)

### `ui/index.html`

1. داخل `#pv-urlwrap` (خط 94) **قبل از** `#pv-urlview`:
   ```html
   <button id="pv-ctx-chip" class="pv-ctx-chip" hidden title=""><i></i><span id="pv-ctx-chip-name"></span></button>
   ```
2. در ریل `#pv-bsettings` بعد از دکمهٔ `data-pbs="privacy"`:
   ```html
   <button class="ph-nav" data-pbs="containers" data-i18n="containers">Containers</button>
   ```
3. پنل جدید بعد از `#pbs-pane-privacy`:
   ```html
   <div class="pbs-pane" id="pbs-pane-containers" hidden>
     <div class="pbs-note" data-i18n="containerNote">…</div>
     <div class="pbs-card" id="pbc-list"></div>
     <div><button class="pb-btn" id="pbc-new" data-i18n="containerAdd">+ New container</button></div>
     <div class="pbc-form" id="pbc-form" hidden>
       <div class="pbc-lbl" id="pbc-form-title" data-i18n="containerNew">New container</div>
       <input id="pbc-f-name" type="text" maxlength="40" autocomplete="off" placeholder="Container name" data-i18n-ph="containerNamePh">
       <div class="pbc-swatches"><span class="pbc-lbl" style="margin-inline-end:4px" data-i18n="containerColor">Color</span><span id="pbc-f-colors" style="display:contents"></span></div>
       <div class="pbc-err" id="pbc-f-err" hidden></div>
       <div class="pb-form-btns"><button id="pbc-f-save" data-i18n="save">Save</button><button id="pbc-f-cancel" data-i18n="cancel">Cancel</button></div>
     </div>
   </div>
   ```

### `ui/app.js`

- `PV_CONTAINER_COLORS = { blue:'#3b82f6', purple:'#8b5cf6', pink:'#ec4899', red:'#ef4444', orange:'#f97316', yellow:'#eab308', green:'#22c55e', teal:'#14b8a6' }` (کنار I18N).
- هلپرها: `pvContainers()` → `pvState.containers || []`؛ `pvContainer(id)` → پیدا کردن یا null؛ `pvCtxColor(c)` → `PV_CONTAINER_COLORS[c.color] || PV_CONTAINER_COLORS.blue`؛ `pvCtxBg(hex)` → `hex + '1f'` (۸رقمی).
- **`PBS_TITLES`** (6434): `containers: 'containers'` اضافه شود. `setBrowserSettingsTab` بقیه را خودکار هندل می‌کند (پنل با id `pbs-pane-containers`).
- **`renderPvChrome`**:
  - در حلقهٔ تب‌ها (5446): `const tc = !tab.private && tab.container > 0 ? pvContainer(tab.container) : null;` اگر بود: `item.classList.add('has-ctx'); item.style.setProperty('--ctx-color', pvCtxColor(tc)); item.title = tc.name + ' — ' + pvTabLabel(tab);` (tooltip فعلی `item.title = pvTabLabel(tab)` را جایگزین نکن، همان را شرطی کن).
  - بعد از حلقه و قبل از `setAddressView` (بخش 5477–5487):
    ```js
    const ac = active && !active.private && active.kind === 'web' && active.container > 0 ? pvContainer(active.container) : null;
    const chip = $('#pv-ctx-chip'), wrap = $('#pv-urlwrap');
    if (ac) { const hex = pvCtxColor(ac); $('#pv-ctx-chip-name').textContent = ac.name;
      chip.style.setProperty('--ctx-color', hex); chip.style.setProperty('--ctx-bg', pvCtxBg(hex)); chip.hidden = false;
      chip.title = t('containerManage'); wrap.classList.add('has-ctx');
      wrap.style.setProperty('--ctx-color', hex); wrap.style.setProperty('--ctx-bg', pvCtxBg(hex));
      wrap.style.setProperty('--ctx-chip-w', (chip.offsetWidth || 0) + 'px');
    } else { chip.hidden = true; wrap.classList.remove('has-ctx');
      wrap.style.removeProperty('--ctx-color'); wrap.style.removeProperty('--ctx-bg'); wrap.style.removeProperty('--ctx-chip-w'); }
    ```
    (چون `#pv-urlwrap` مخفی هم می‌شود، این بلوک بی‌خطر است؛ در حالت private `ac` null است.)
  - `renderContainersPane()` را هم اگر پنل باز است (یا همیشه — سبک است) در پایان صدا بزن.
- **`renderPvVertical`**: همان شرط `has-ctx` + `--ctx-color` روی هر `item` (`.pv-vtab`).
- **چیپ: کلیک** → `openPvContainerMenu(anchor = chip, ac)`.
- **`openPvContainerMenu(anchor, c)`** (جدید، با همان `#pv-ctx` و `pvMenuAdd`/`pvMenuSep` و `pvCtxOpen`):
  - ردیف ثابت `div.pv-ctx-label` = «کانتینر فعال»؛ ردیف ثابت `div.pv-ctx-item` (cursor:default) با `span.dotlbl` شامل `<span class="pv-ctx-dot" style="background:<hex>">` + نام.
  - `pvMenuAdd(m, t('containerNewTabIn').replace('{name}', c.name), 'Ctrl+T', () => send({cmd:'pv_new_tab_in', container: c.id}))`
  - sep؛ `div.pv-ctx-label` = `t('containerMoveLbl')`؛ برای هر کانتینر `o` در `pvContainers()` که `o.id !== c.id`: آیتم دستی (`button.pv-ctx-item`) با دات رنگی + نام → `send({cmd:'pv_move_tab', tab: active.id, container: o.id})`؛ و آخری: «بدون کانتینر» با `<span class="pv-ctx-dot none">` → `container: 0`.
  - sep؛ `pvMenuAdd(m, t('containerManage'), '', () => openBrowserSettings('containers'))`.
  - جای منو مثل بقیه: `m.hidden = false; pvCtxOpen = true;` + مختصات نسبت به anchor + `syncOverlay()`.
- **`pvTabMenu(e, tab)`**: اگر `tab.kind === 'web' && !tab.private` و `pvContainers().length`:
  - بعد از آیتم mute (اگر بود) و قبل از «بستن زبانه»: `div.pv-ctx-label` = `t('containerMoveTo')`؛ برای هر کانتینر `o` با `o.id !== (tab.container||0)`: `button.pv-ctx-item` با دات + `t('containerMove').replace('{name}', o.name)` → `send({cmd:'pv_move_tab', tab: tab.id, container: o.id})`؛ اگر `tab.container > 0`: آیتم «بدون کانتینر» (دات none) → `container: 0`.
- **راست‌کلیک روی `#pv-newtab`**: `$('#pv-newtab').oncontextmenu = (e) => { e.preventDefault(); e.stopPropagation(); /* منوی کوچک با همان pv-ctx */ }`: «بدون کانتینر» (دات none) + هر کانتینر (دات رنگی + نام) → `send({cmd:'pv_new_tab_in', container: id})`. اگر `containers` خالی بود، منو را باز نکن (بگذار رفتار پیش‌فرض).
- **`openPvMainMenu`**: یک آیتم `pvMenuAdd(m, t('containers'), '', () => openBrowserSettings('containers'))` قبل از `browserSettings` اضافه کن.
- **`renderTabSheet`** (5848):
  - برای هر کارت: `const tc = !tab.private && tab.kind === 'web' && tab.container > 0 ? pvContainer(tab.container) : null;` اگر بود: `card.classList.add('has-ctx'); card.style.setProperty('--ctx-color', pvCtxColor(tc));` و در `sub`: به‌جای متن ساده، `span.pv-sheet-ctxname` (رنگ کانتینر + نام) + `' · ' + host` با `sub.dir = 'auto'`/همان ساختار فعلی (نقطه/جهت را در WebKit چشمی با ماکت بسنج: `sub.textContent` فعلی؛ با `append` بساز: `sub.append(nameSpan, document.createTextNode(' · ' + host))`).
  - بعد از حلقهٔ کارت‌ها و **قبل از** حلقهٔ دکمه‌های newTab/newPrivateTab: اگر `pvContainers().length`: `const row = el('div','pv-sheet-ctxrow')`؛ چیپ «بدون کانتینر» (`button.pv-sheet-chip.none`، `<i>` + متن) → `pv_new_tab_in {container:0}`؛ و برای هر کانتینر چیپ با `<i style="background:hex">` + نام → `{container: c.id}`. کلیک چیپ: `closeTabSheet(); send(...); setTimeout(() => $('#pv-address').focus(), 60);` مثل بقیه.
- **`renderContainersPane()`** (جدید؛ از `renderPvChrome` صدا زده شود):
  - `#pbc-list`: خالی کن؛ اگر `pvContainers().length === 0` → `div.pb-empty` با `t('containerEmpty')`؛ وگرنه برای هر کانتینر `c` یک `div.pbc-row`: دات (`.pbc-dot` با `background:hex`)، `.pbc-meta` (`.pbc-name` = `c.name`، `.pbc-sub` = اگر تعداد تب‌های باز `n>0` بود `t('containerTabsCount').replace('{n}', n)`)، دکمهٔ `pb-btn` «تغییر نام» → باز کردن فرم با `pbcEditId = c.id`، دکمهٔ `pb-btn.pbc-del` «حذف» → `pbcConfirmId = c.id; renderContainersPane()`.
  - اگر برای ردیفی `pbcConfirmId === c.id`: به‌جای دکمه‌ها یک `.pbc-confirm` با `t('containerDeleteConfirm').replace('{name}', c.name)` + دکمهٔ `pb-btn.pbc-del` «حذف» → `send({cmd:'pv_container_delete', id:c.id}); pbcConfirmId = 0;` + دکمهٔ `pb-btn` «انصراف» → `pbcConfirmId = 0; renderContainersPane()`.
  - فرم (`#pbc-form`): `#pbc-new` → `pbcEditId = 0; pbcColor = 'blue'; name input.value=''; form.hidden = false; focus()`. دکمهٔ تغییر نام: `pbcEditId = c.id; pbcColor = c.color; input.value = c.name; form.hidden = false`. سواچ‌ها یک‌بار در `#pbc-f-colors` ساخته شوند (`span.pbc-sw` با `style.setProperty('--sw', hex)` و `dataset.color`؛ کلیک → `pbcColor = color`، کلاس `on` روی انتخاب‌شده). ذخیره → `send({cmd:'pv_container_save', id: pbcEditId, name: input.value, color: pbcColor})`. انصراف → `form.hidden = true; pbc-f-err.hidden = true`.
  - `window.__pvContainerSaved = (res) => { if (res.ok) { form.hidden = true; err.hidden = true; } else { err.textContent = t('containerErr_' + res.error) || t('containerErr_default'); err.hidden = false; } }` — کدهای ترجمه‌شده: `containerErr_empty`, `containerErr_duplicate`, `containerErr_too_long`, `containerErr_too_many`; برای بقیه (`missing`) → `containerErr_default`.
  - وضعیت‌ها (`pbcEditId`, `pbcConfirmId`, `pbcColor`) را کنار بقیهٔ `let`های پنل نگه دار (نه داخل تابع).
- **`window.__previewState`**: تغییری لازم نیست — `pvState` همان شیء کامل را می‌گیرد؛ همه‌جا از `pvState.containers || []` استفاده کن تا قبل از اولین state هم کرش نکند.

### کلیدهای i18n (عیناً — هم در `I18N.en` هم در `I18N.fa`)

| کلید | en | fa |
|---|---|---|
| containers | Containers | کانتینرها |
| containerNew | New container | کانتینر جدید |
| containerAdd | + New container | + کانتینر جدید |
| containerNamePh | Container name | نام کانتینر |
| containerColor | Color | رنگ |
| containerNote | Each container keeps its own cookies, logins and site storage — handy for staying signed in to several accounts of one site at once. | هر کانتینر کوکی‌ها، ورودها و حافظهٔ سایت‌های خودش را جدا نگه می‌دارد؛ برای چند حساب هم‌زمان در یک سایت. |
| containerEdit | Rename | تغییر نام |
| containerDelete | Delete | حذف |
| containerDeleteConfirm | Delete container “{name}”? Its cookies, logins and storage are removed and its open tabs close. | کانتینر «{name}» حذف شود؟ کوکی‌ها، ورودها و داده‌هایش پاک می‌شوند و زبانه‌های بازش بسته می‌شوند. |
| containerNone | No container | بدون کانتینر |
| containerEmpty | No containers yet. | هنوز کانتینری نساخته‌اید. |
| containerNewTabIn | New tab in “{name}” | زبانهٔ جدید در «{name}» |
| containerMoveTo | Move to container | انتقال به کانتینر |
| containerMove | Move to “{name}” | انتقال به «{name}» |
| containerManage | Manage containers… | مدیریت کانتینرها… |
| containerActiveLbl | Active container | کانتینر فعال |
| containerMoveLbl | Move this tab to | انتقال این زبانه به |
| containerTabsCount | {n} open tabs | {n} زبانهٔ باز |
| containerErr_empty | Enter a container name. | نام کانتینر را بنویسید. |
| containerErr_duplicate | That name is already used. | این نام قبلاً استفاده شده. |
| containerErr_too_long | Name is too long (max 40 characters). | نام کوتاه‌تر بنویس (حداکثر ۴۰ نویسه). |
| containerErr_too_many | Too many containers. | تعداد کانتینرها به سقف رسیده. |
| containerErr_default | Could not save the container. | ذخیره نشد. |

برای دکمه‌های «ذخیره/انصراف» فرم از کلیدهای موجود `save` و `cancel` استفاده کن. متن منوی GTK لینک (Rust) عیناً: `باز کردن پیوند در کانتینر «{name}»` / `Open link in container “{name}”`.

## تست‌های واحد (در `mod tests` انتهای `src/main.rs`)

- `closed_tabs_stack_pushes_caps_and_pops_lifo` را برای `closed_tabs_push(&mut stack, "web", url, 0)` و تاپل ۳تایی به‌روز کن.
- تست‌های تازه (خالص، بدون GTK):
  - `containers_upsert_validates_names_and_colors` — ساخت/نام تکراری/نام خالی/نام بلند/رنگ نامعتبر→blue/ویرایش نام با همان id/سقف ۲۴.
  - `container_ref_resolves_name_id_and_default` — «کار» (case-insensitive)، «1»، «default»، «0»، «» → Some(0)، ناشناس → None.
  - `container_cookie_paths_are_per_container` — `cookie_jar_file_for(1) != cookie_jar_file_for(0)`، `cookie_enc_file_for(1)` زیر `webdata-c/1`، و `container_data_dir(2)` با id فرق کند.
  - `deleted_container_id_is_never_reused` (اگر منطقش را در تابع خالص `container_upsert` داری همین‌جا: بعد از حذف، ساخت بعدی id بالاتر می‌گیرد).

## پذیرش (این دستورها را اجرا کن و خروجی‌شان را در گزارش بده)

```bash
cd /data/Codes/hermes-lite && \
PKG_CONFIG_SYSROOT_DIR=/data/opt/gtk-sysroot \
PKG_CONFIG_PATH=/data/opt/gtk-sysroot/usr/lib/x86_64-linux-gnu/pkgconfig:/data/opt/gtk-sysroot/usr/share/pkgconfig \
LIBRARY_PATH=/data/opt/gtk-sysroot/usr/lib/x86_64-linux-gnu \
cargo build --release
```
سپس با همان env: `cargo test --release` (گزارش تعداد تست‌های پاس‌شده و نام تست‌های تازه)، و `python3 -m py_compile scripts/preview_mcp.py`.

چک‌های متنی (باید ۰ خروجی بدهد):
```bash
grep -n "fn containers_load\|fn container_upsert\|fn container_validate\|fn resolve_container_ref\|fn delete_container\|fn move_tab_to_container\|fn container_save\|fn add_tab_in\|fn new_tab_in\|fn containers_json\|struct ContainerCtx" src/main.rs
grep -n "pv_new_tab_in\|pv_move_tab\|pv_container_save\|pv_container_delete" src/main.rs ui/app.js
grep -c "containerErr_" ui/app.js
```

سناریوهای دستی (برای بازبینی بعد از نصب؛ تو اجرا نمی‌کنی): ساخت کانتینر «کار» → تب در آن، ورود به یک سایت → کانتینر دوم «خرید» همان سایت، ورود دیگر (نباید همدیگر را ببینند) → تب بدون کانتینر همان سایت (همان ورودهای قبلی، دست‌نخورده) → تب خصوصی هیچ‌کدام را نمی‌بیند → چیپ/رنگ‌ها/منوها/شیت/تنظیمات → انتقال تب بین کانتینرها در همان جایگاه → لینک راست‌کلیک در کانتینر دیگر → ری‌استارت: تب‌ها با همان کانتینر برمی‌گردند → حذف کانتینر: تب‌هایش بسته و داده‌اش پاک می‌شود ولی ورودهای کانتینر دیگر و پیش‌فرض سالم می‌مانند.

## گزارش پایانی

کوتاه و فارسی: فایل‌های تغییریافته، خروجی واقعی `cargo build --release` و `cargo test --release` و py_compile، لیست هر انحرافی از این اسپک با دلیل، و هر تصمیمی که خودت گرفتی (یک خط). اگر جایی برخورد دیدی: تصمیم معقول بگیر، چیز موجود را نشکن، در گزارش بنویس. با `ask_user_question` توقف نکن.
