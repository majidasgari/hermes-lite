# تسک: اشتراک صفحه (getDisplayMedia) در هرمس براوزر

**قبل از هر کاری، `README.md` ریشه را کامل بخوان — این قاعده برای هر پیام این نشست است، نه فقط پیام اول.**
این ریپو `AGENTS.md` ندارد؛ `README.md` و `TASK_SPEC_*.md`های موجود (به‌ویژه `TASK_SPEC_PREVIEW_CONTAINERS.md` برای لحن و شکل قرارداد بسته) مرجع‌اند.

## ممنوعیت‌ها (خط اول)

- **کامیت نکن، تگ نزن، پوش نکن.**
- درخت الان تمیز است (HEAD `47c8f46`). فایل‌های `TASK_SPEC_*.md` موجود کار تسک‌های قبلی‌اند: دست نزن، پاک نکن.
- اپ را اجرا نکن، در `~/.local/bin` نصب نکن، هیچ پردازهٔ در حال اجرایی (hermes-lite، dsh، opencode) را kill نکن.
- هیچ وابستگی جدیدی به `Cargo.toml` اضافه نکن. هیچ `cargo add`.
- با `ask_user_question` توقف نکن؛ اگر جایی برخورد دیدی تصمیم معقول بگیر، چیز موجود را نشکن، و یک خط در گزارش بنویس.

## مسئله (ریشهٔ اثبات‌شده با پروب)

هرمس براوزر روی Qt 6.10.2 + QtWebEngine (Chromium 134) است. الان `navigator.mediaDevices.getDisplayMedia()` در هر تب با `AbortError: Invalid state` رد می‌شود، بی‌آنکه هیچ دیالوگی باز شود. سه علت روی هم:

1. **`QWebEngineSettings::ScreenCaptureEnabled` پیش‌فرض `false` است.** در `qt/hermes_qt.cpp` تابع `hq_wv_create` (حدود خط 2036، بلوک `settings->setAttribute(...)`) این attribute ست نمی‌شود. در `MediaCaptureDevicesDispatcher::processMediaAccessRequest` (سورس Qt) اگر `!screenCaptureEnabled` باشد، *پیش از هر permission request* با `MediaStreamRequestResult::INVALID_STATE` رد می‌کند — این همان `AbortError: Invalid state` است و توضیح می‌دهد چرا `permissionRequested` اصلاً شوت نمی‌شود.
2. **انتخابگر منبع پیاده نشده.** Qt WebEngine خودش دیالوگ انتخاب صفحه/پنجره ندارد. ترتیب واقعی (با پروب روی همین ماشین تایید شده): با `ScreenCaptureEnabled=true`، ابتدا سیگنال `QWebEnginePage::desktopMediaRequested(QWebEngineDesktopMediaRequest)` می‌آید؛ مدل‌های `screensModel()` و `windowsModel()` (`Qt::DisplayRole` = نام منبع؛ مثلاً `Entire screen`) را می‌دهد و اپ **باید** `selectScreen(model->index(row,0))` یا `selectWindow(...)` یا `cancel()` صدا بزند. **بعد از** صدا زدن select، سیگنال `permissionRequested` با نوع `DesktopVideoCapture` (یا `DesktopAudioVideoCapture` اگر audio خواسته باشد) می‌آید؛ با `grant()` استریم ویدیو واقعاً وصل می‌شود (پروب: `1920x1200`, `displaySurface: monitor`, `deviceId: screen:447:0`).
3. **نوع مجوز نگاشت نشده.** در `qt/hermes_qt.cpp:612` تابع `perm_type_key` فقط شش نوع را نگاشت می‌کند و برای `DesktopVideoCapture`/`DesktopAudioVideoCapture` رشتهٔ خالی برمی‌گرداند → همان‌جا `perm.deny()` می‌خورد. `ask_permission` در `src/main.rs:6873` هم برچسبی برایشان ندارد و در `ui/app.js` هم کلید `perm_screen` نیست.

## قرارداد بسته (دقیقاً همین؛ تغییرش نده)

### الف) `qt/hermes_qt.h`

1. کنار `typedef struct HqPermReq HqPermReq;` (خط ~16) اضافه کن:
   ```c
   typedef struct HqDeskReq HqDeskReq;
   ```
2. در `struct HqWebCallbacks` **در انتهای ساختار، دقیقاً بعد از `on_pointer_down`** یک فیلد اضافه کن (ترتیب فیلدها باید عیناً با `HqWebCallbacksRaw` در `src/qt_ffi.rs` یکی باشد):
   ```c
       void (*on_desktop_media)(const char *host, HqDeskReq *req, void *ud);
   ```
3. دو تابع صادرشده در بخش WebView (کنار `hq_perm_reply`):
   ```c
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
   ```

### ب) `qt/hermes_qt.cpp`

1. **`hq_wv_create`** (~خط 2036): در بلوک `settings->setAttribute(...)` این خط را اضافه کن (بعد از `PlaybackRequiresUserGesture`):
   ```cpp
   settings->setAttribute(QWebEngineSettings::ScreenCaptureEnabled, true);
   ```
2. **`perm_type_key`** (~خط 612): دو case اضافه کن (هر دو به یک کلید مشترک `screen`):
   ```cpp
   case QWebEnginePermission::PermissionType::DesktopVideoCapture: return QStringLiteral("screen");
   case QWebEnginePermission::PermissionType::DesktopAudioVideoCapture: return QStringLiteral("screen");
   ```
3. **`struct HqDeskReq`** (کنار `struct HqPermReq`، ~خط 535):
   ```cpp
   struct HqDeskReq {
       QWebEngineDesktopMediaRequest request;  // قابل کپی (QSharedDataPointer)
       QPointer<QWidget> parent;
       bool done = false;
   };
   ```
   (شامل‌کردن `QWebEngineDesktopMediaRequest`، `QDialog`، `QVBoxLayout`، `QListWidget`، `QPushButton`، `QDialogButtonBox` لازم است. `QPointer` قبلاً استفاده شده.)
4. **در `hq_wv_set_callbacks`** کنار بلوک `if (cbs->on_permission)` (~خط 2208) اضافه کن:
   ```cpp
   if (cbs->on_desktop_media) {
       QObject::connect(page, &QWebEnginePage::desktopMediaRequested, view, [impl, view](const QWebEngineDesktopMediaRequest &req) {
           if (!impl->cbs.on_desktop_media) { return; }
           auto *d = new HqDeskReq();
           d->request = req;
           d->parent = view->window();   // QWebEnginePage::view() وجود ندارد؛ از view همون لامبدا استفاده کن
           QByteArray host = view->page()->url().host().toLower().toUtf8();
           impl->cbs.on_desktop_media(host.constData(), d, impl->cb_ud);
       });
   }
   ```
5. **`hq_deskreq_pick`**: دیالوگ بومی Qt (والد `req->parent`) با یک `QListWidget` و دو دکمه. جزئیات ثابت:
   - `QDialog` با `Qt::WA_DeleteOnClose`؛ `setWindowTitle(title)`؛ `setLayoutDirection(rtl ? Qt::RightToLeft : Qt::LeftToRight)`؛ `resize(420, 360)`.
   - لیست: ابتدا اگر `screensModel()->rowCount() > 0`: یک آیتم سرگروه (`Qt::NoItemFlags`، فونت بولد، متن `screens_label`) و بعد برای هر ردیف `i`: آیتمی با متن `screensModel()->data(index(i,0), Qt::DisplayRole).toString()` که در `Qt::UserRole` مقدار `1` (صفحه) و در `Qt::UserRole + 1` مقدار `i` (شمارهٔ ردیف) ذخیره می‌شود. بعد اگر `windowsModel()->rowCount() > 0`: یک سرگروه با `windows_label` و بعد آیتم‌های پنجره با `Qt::UserRole = 0` و `Qt::UserRole + 1 = i`. اگر هر دو خالی‌اند یک آیتم غیرقابل‌انتخاب `—` بگذار.
   - ردیف سرگروه قابل انتخاب نیست و دکمهٔ تایید با آن فعال نشود.
   - `QDialogButtonBox` با دو دکمهٔ سفارشی: `addButton(share_label, QDialogButtonBox::AcceptRole)` و `addButton(cancel_label, QDialogButtonBox::RejectRole)`؛ دکمهٔ accept تا وقتی ردیف منبعی انتخاب نشده `setEnabled(false)` است؛ با `currentRowChanged` (یا `itemSelectionChanged`) به‌روزش کن.
   - دابل‌کلیک روی آیتم منبع = accept.
   - **`dlg->open()`** (غیرمسدودکننده؛ `exec()` نه — مثل `hq_confirm_dialog`).
   - در پایان (accepted/rejected/finished — مطمئن شو فقط **یک بار** اجرا می‌شود؛ `req->done` را در همان ابتدای `hq_deskreq_pick` روی `true` بگذار و در `hq_deskreq_cancel` هم اگر `!done` بود cancel و بعد همیشه `delete req`):
     - اگر پذیرفته شد و آیتم انتخاب‌شده منبع معتبر داشت (`row < model->rowCount()`): `req->request.selectScreen(sm->index(row,0))` یا `selectWindow(wm->index(row,0))`.
     - در غیر این صورت: `req->request.cancel()`.
     - بعد `delete req;` (امن است، چون `didSelectOrCancel` در Qt ست شده و destructor دوباره select نمی‌کند).
   - `hq_deskreq_pick` مالکیت `req` را می‌گیرد (Rust بعد از صدازدنش دیگر به آن دست نمی‌زند).
6. **`hq_deskreq_cancel`**: اگر `req` صفر بود برگرد؛ اگر `!req->done` بود `req->done = true` و `req->request.cancel()`؛ بعد `delete req`. (این مسیر وقتی Rust از روی `browser.db` می‌داند سایت قبلاً رد شده است — دیالوگ نباید باز شود.)

### ج) `src/qt_ffi.rs`

1. `pub struct HqDeskReqRaw { _p: [u8; 0] }` کنار `HqPermReqRaw` (خط ~33).
2. در `HqWebCallbacksRaw` در **انتهای** ساختار، بعد از `on_pointer_down`، همان فیلد C را اضافه کن:
   ```rust
   pub on_desktop_media: Option<extern "C" fn(*const c_char, *mut HqDeskReqRaw, *mut c_void)>,
   ```
3. در بلوک `extern "C"` کنار `hq_perm_reply`:
   ```rust
   fn hq_deskreq_pick(req: *mut HqDeskReqRaw, title: *const c_char, screens_label: *const c_char, windows_label: *const c_char, share_label: *const c_char, cancel_label: *const c_char, rtl: c_int);
   fn hq_deskreq_cancel(req: *mut HqDeskReqRaw);
   ```
4. کنار `impl HqPermReq` (خط ~392) کپی‌وار:
   ```rust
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
   ```
   (`cstr` همان کمکی موجود فایل است.)
5. در `pub struct HqCallbacks` (خط ~849) کنار `on_permission`:
   ```rust
   pub on_desktop_media: Option<Box<dyn Fn(&str, HqDeskReq)>>,
   ```
   و در همان تابعی که ترامپولین‌ها ساخته می‌شوند (کنار ترامپولین `on_permission`، ~خط 940)، عین همان الگو:
   ```rust
   if let Some(f) = &h.on_desktop_media {
       extern "C" fn dm_t(host: *const c_char, req: *mut HqDeskReqRaw, ud: *mut c_void) {
           let h = unsafe { &*(ud as *const HqCallbacks) };
           if let Some(f) = &h.on_desktop_media { f(unsafe { &from_cstr(host) }, HqDeskReq(req)); }
       }
       raw.on_desktop_media = Some(dm_t);
   }
   ```
   (نام متغیرها و نحو را از ترامپولین `on_permission` همان فایل کپی کن؛ آنجا الگوی دقیق `ud` و `from_cstr` هست.)

### د) `src/main.rs`

1. در همان بلوکی که `h.on_permission = Some(...)` را می‌سازد (~خط 13258، داخل `add_tab_kind_full_opt`) بلافاصله بعدش:
   ```rust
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
   ```
   (همین رشته‌های دقیق. `load_config()` و `browser_db::perm_get` همان‌هایی هستند که `on_context_menu` / `ask_permission` استفاده می‌کنند.)
2. در `fn ask_permission` (~خط 6873) در `match kind_key` این بازو را اضافه کن:
   ```rust
   "screen" => "اشتراک صفحه",
   ```

### هـ) `ui/app.js` (هر دو دیکشنری I18N)

- در `I18N.en` کنار `perm_camera: 'Camera',` (~خط 149): `perm_screen: 'Screen sharing',`
- در `I18N.fa` کنار `perm_camera: 'دوربین',` (~خط 441): `perm_screen: 'اشتراک صفحه',`
(صفحهٔ مجوزهای سایت از `t('perm_' + p.kind)` استفاده می‌کند؛ کلید `screen` از همین رو لازم است. جایی دیگر لازم نیست.)

## تست پذیرش (باید واقعاً نوشته و اجرا شود)

1. **`tests/screen-share-qt-probe.cpp` و `tests/screen-share-qt.js`** — به سبک `tests/pip-qt.js` / `tests/pip-qt-probe.cpp`:
   - `tests/screen-share-qt.js` آخرین `target/release/build/hermes-lite-*/out/qt-build/libhermes_qt.a` را پیدا می‌کند (اگر نبود با پیام واضح می‌گوید اول `cargo build --release`). پروب را با `g++ -std=c++20 -fPIC -O1 -I../qt probe.cpp <lib> $(pkg-config --cflags --libs Qt6WebEngineWidgets Qt6WebEngineCore Qt6WebChannel Qt6PrintSupport Qt6Widgets Qt6Gui Qt6WaylandClient Qt6Network Qt6Core Qt6Test) -lpthread -ldl` می‌سازد. یک سرور HTTP کوچک node روی `127.0.0.1` با پورت تصادفی صفحهٔ تست را می‌دهد (context امن لازم است؛ `file://` نه) و پروب را زیر `xvfb-run` با `HOME` ایزوله و `QT_QPA_PLATFORM=xcb` و `QTWEBENGINE_CHROMIUM_FLAGS="--disable-gpu --no-sandbox"` اجرا می‌کند.
   - صفحهٔ تست: یک دکمه `#b` که `navigator.mediaDevices.getDisplayMedia({video:true})` می‌زند و نتیجه را در `#out` می‌نویسد (`OK ...` یا `ERR <name>: <msg>`) و `document.title`.
   - پروب واقعاً از API برنامه استفاده می‌کند: `hq_app_init("ac.najm.screensharetest", nullptr, nullptr, 1)` → `hq_profile_create(..., ephemeral=1)` → `hq_wv_create(prof, 0, 1, nullptr, nullptr)` → `hq_wv_set_callbacks` با:
     - `on_permission`: `kind` را ثبت کن و `hq_perm_reply(req, 1)` بزن؛
     - `on_desktop_media`: `host` را ثبت کن و با رشته‌های ثابت `hq_deskreq_pick(req, "Share screen", "Screens", "Windows", "Share", "Cancel", 0)` را صدا بزن. سناریو با آرگومان خط فرمان انتخاب می‌شود:
       - `accept`: با `QTimer::singleShot(150, ...)` بین `QApplication::topLevelWidgets()` دنبال `QDialog` بگرد، اولین آیتم منبع‌دار (`Qt::UserRole` صفر نباشد) را انتخاب کن و دکمهٔ `AcceptRole` را `click()` کن؛
       - `reject`: همان دیالوگ را با دکمهٔ `RejectRole` ببند؛
       - `deny`: اصلاً `hq_deskreq_pick` نزن و مستقیم `hq_deskreq_cancel(req)` بزن (مسیر رد قبلی از browser.db).
     - `hq_win_create` + `hq_host_create` + `hq_host_add_webview` + `hq_host_set_rect` + `hq_host_set_visible(1)` + `hq_win_show`، سپس `hq_wv_load_url`؛
     - بعد از لود، مرکز `#b` را با `hq_wv_eval_cb` بگیر و **کلیک واقعی کاربر** با `QTest::mouseClick(view->focusProxy(), Qt::LeftButton, Qt::NoModifier, QPoint(x,y))` بزن — `QWebEngineView` را از `w->findChild<QWebEngineView*>()` روی همان پنجره بگیر (`QWebEnginePage::view()` وجود ندارد). این روش روی همین ماشین جواب می‌دهد (تجربه‌شده: بدون این کلیک getDisplayMedia اصلاً اجرا نمی‌شود).
     - در پایان یک خط `SCREEN_SHARE_RESULT {json}` با `{attr, host, kind, dialog_seen, out}` چاپ کن که `attr` = `settings()->testAttribute(QWebEngineSettings::ScreenCaptureEnabled)` روی همان view ساخته‌شده با `hq_wv_create`.
   - `tests/screen-share-qt.js` سه بار پروب را اجرا کند و assert کند:
     - `accept`: `attr === true`، `dialog_seen === true`، `host` با هاست سرور یکی باشد، `kind === 'screen'`، `out` با `OK ` شروع شود؛
     - `reject`: `dialog_seen === true`، `out` با `ERR ` شروع شود؛
     - `deny`: `dialog_seen === false`، `out` با `ERR ` شروع شود.
   - `node tests/screen-share-qt.js` باید در انتها `all passed` چاپ کند و exit 0.
2. **بیلد و تست‌های موجود:**
   - `cargo build --release` سبز.
   - `cargo test --release` (تست‌های خالص Rust موجود) سبز.
   - `node tests/check.js` سبز.
3. در گزارش، خروجی خام هر سه اجرای `node tests/screen-share-qt.js` (خط `SCREEN_SHARE_RESULT` هر سناریو) و `cargo build --release` را بگذار.

## گزارش پایانی

فارسی کوتاه: فایل‌های تغییرکرده، خروجی دستورات بالا، هر انحراف از این اسپک و چرا، و اگر به برخوردی خوردی تصمیمت.
