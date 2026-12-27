# TASK_SPEC_PIP_QT.md — تصویر در تصویر (PiP) در مرورگر هرمس روی Qt WebEngine

**قبل از هر کاری، `README.md` ریشه را کامل بخوان — این قاعده برای هر پیام این نشست است، نه فقط پیام اول.** (این ریپو `AGENTS.md` ندارد؛ `README.md` و همین فایل قرارداد تو هستند.)

> ریپو: `/data/Codes/hermes-lite`، شاخهٔ `main`، HEAD = `2890967` (مهاجرت به Qt 6 + QtWebEngine).
> اندروید/بازار: **Qt 6.10.2 / QtWebEngine (Chromium 134)** — دیگر WebKitGTK نیست.

## ۰) وضعیت درخت و ممنوعیت‌ها (خط اول قرارداد)

درخت الان تغییرات کامیت‌نشدهٔ چند تسک تمام‌شدهٔ قبلی را دارد (`ui/app.js`, `ui/app.css`, `ui/pip.js`, `src/main.rs`, `src/browser_db.rs`, `qt/hermes_qt.cpp`, `qt/hermes_qt.h`, `src/qt_ffi.rs`, `tests/*`, `assets/*`، `vendor/viewer/viewer.js` و untracked `tests/internal-pages.js`). آن‌ها را **برنگردان، پاک نکن، «مرتب» نکن**؛ فقط تغییرهای این تسک را اضافه کن.

ممنوع:
- **کامیت نکن، تگ نزن، پوش نکن.**
- `scripts/install.sh` را اجرا نکن؛ به `~/.local/bin/hermes-lite`، `~/.local/share/applications/*` و `~/.local/share/icons/*` دست نزن؛ اپ در حال اجرای مکس (`~/.local/bin/hermes-lite`، pid حدوداً 2205369) را **kill / ری‌استارت نکن**.
- `cargo build --release` و `cargo test --release` که فقط `target/` را می‌نویسند مجاز است. برای هر smoke گرافیکی خودت زیر `xvfb-run` با `HOME` قلابی و **کپیِ باینری با نامی غیر از `hermes-lite`** اجرا کن (توجه: `kill_older_instances()` هر پردازه‌ای با `comm == "hermes-lite"` را می‌کشد؛ پس نام باینری تست را عوض کن تا به اپ مکس دست نزند).
- `TASK_SPEC_*.md`ها و فایل‌های خارج از §۵ را دست نزن.
- با `ask_user_question` توقف نکن؛ تصمیم معقول بگیر و در گزارش یک خط بنویس.

## ۱) شکایت کاربر (عین جمله)

> «فیچر picture in picture توی هرمس براوزر اصلا خوب کار نمیکنه. صفحه‌ی اصلی سفید میشه و خود تصویر هم اسکرول میخوره.»

یعنی روی یک تب وب (نمونهٔ واقعی: یوتیوب `https://www.youtube.com/watch?v=T8RxBORVFCM` که همین حالا در مرورگر باز است، یا aparat و هر سایت ویدیویی MSE/blob) وقتی دکمهٔ تصویر در تصویر زده می‌شود:
1. **صفحهٔ اصلی سفید می‌شود** (ناحیهٔ محتوای مرورگر یا محتوای پنجرهٔ PiP — ریشه‌اش را خودت با اجرای واقعی پیدا کن)،
2. **خود تصویر اسکرول می‌خورد** (ویدیو جای خودش نمی‌ماند / صفحه اسکرول‌پذیر است و تصویر با اسکرول جابه‌جا می‌شود یا قاب پنجره را پر نمی‌کند).

## ۲) معماری امروز (اینها را بخوان، ولی طراحی را کورکورانه حفظ نکن)

- `open_pip()` در `src/main.rs` حدود خط 9724؛ `pip_close()` ~9842؛ `handle_pip_chrome_ipc()` ~9821.
- مسیر تب وب (`PipSource::Web(id)`, `PipKind::Reparent`): `self.host.remove_webview(&wv)` سپس `hq_wv_reparent_to_win(&wv, &win)` — کل `QWebEngineView` زندهٔ تب به پنجرهٔ شناور frameless منتقل می‌شود تا پخش قطع نشود — و بعد `wv.eval("{PIP_JS}; window.__hlPipPageAttach({labels, src})")`.
  - `qt/hermes_qt.cpp`: `hq_host_remove_webview` ~1403، `hq_wv_reparent_to_win` ~1417، `hq_wv_return_to_host` ~1427، `hq_win_set_base_webview` ~1335.
- `ui/pip.js`: `window.__hlPipPageAttach(cfg)` ~خط 315 (انتخاب `<video>`، مخفی‌کردن خواهرها، `data-hl-pip-anc` روی جدها، `position:fixed; inset:0; 100vw/100vh` روی خود ویدیو، نوار ابزار `#hl-pip-ui`)، `window.__hlPipPageDetach()` ~585. `tests/pip.js` قرارداد attach/detach را در **کروم headless** تست می‌کند و الان سبز است (`overlay ok / src-mismatch ok / self-install ok / player ok / page-attach ok / trusted-types ok / pip ok`).
- مسیر تب فایل‌ها (`PipSource::Files`, `PipKind::Player`): بازیکن مستقل `ui/pip-player.html` با `pip_open` از `renderFilesMedia`. این مسیر باید سالم بماند.
- تزریق اسکریپت/هندلر `pip_open` تب وب: `src/main.rs` ~10257 (`pip_open` از خود صفحه) و ~10307 (`set_pip_script`/`__hlPipInstall`) و ~10470 (آیتم منوی راست‌کلیک تصویر).

## ۳) نتیجهٔ پروب‌های من در همین ماشین (دوباره نرو)

با یک پروب کوچک Qt 6.10.2 + QtWebEngine زیر `xvfb-run`:
- `document.pictureInPictureEnabled === false` (ویدیو PiP بومی Chromium در Qt WebEngine کار نمی‌کند)؛
- `typeof HTMLVideoElement.prototype.requestPictureInPicture === "function"` ولی enabled نیست؛
- `documentPictureInPicture` تعریف شده و `requestWindow()` با کلیک کاربر **باز می‌شود ولی پنجره‌اش مرده است**: `innerWidth/innerHeight = 0×0`, `visibilityState = hidden`, `closed = true` بعد از ۱.۲ ثانیه (Qt WebEngine پنجرهٔ واقعی نمی‌سازد). پس Document PiP بومی گزینه نیست.

یعنی PiP باید همان مکانیزم درون‌برنامه‌ای بماند (پنجرهٔ frameless خودمان)، ولی درست روی QtWebEngine.

## ۴) قرارداد بستهٔ رفتاری (اینها باید همه برقرار باشند)

1. **پخش پیوسته:** باز کردن/بستن PiP نباید پلیر را pause/seek/reload کند؛ `currentTime` قبل و بعد یکنواخت جلو برود (نه از صفر، نه جهش)، `loadstart`/`emptied` جدید رخ ندهد، هرگز وب‌ویوی دوم روی همان URL ساخته نشود. پخش ویدیوهای blob/MSE هم باید کار کند.
2. **پنجرهٔ PiP:** یک پنجرهٔ frameless همیشه‌بالا، اندازهٔ اولیه همان `pip_size(vw, vh)` (۴۸۰px حفظ نسبت، clamp ۱۳۵..۴۸۰)، محل مثل قبل. داخلش:
   - تصویر ویدیو کل پنجره را پر می‌کند (`object-fit: contain`، پس‌زمینه مشکی، بدون نوار سفید، بدون حاشیه، بدون بخش‌های اضافهٔ صفحه)؛
   - **هیچ اسکرولی نیست**: نه اسکرول‌بار دیده شود، نه با چرخ ماوس/تاچ‌پد/کلیدهای جهت صفحه یا ویدیو جابه‌جا شود؛ بعد از تلاش برای اسکرول، `getBoundingClientRect()` ویدیو دقیقاً همان (0,0,innerWidth,innerHeight) بماند و `scrollX/scrollY` صفر بماند;
   - تغییر اندازهٔ پنجره (۸ دستگیرهٔ `add_resize_handles` و `pip_resize`) تصویر را همچنان کامل و بدون اسکرول نگه دارد;
   - نوار ابزار `#hl-pip-ui` مثل `ui/pip-player.html`: بالا-راست «بازگشت» و «بستن»، وسط «پخش/توقف»، پایین نوار جابه‌جایی زمان؛ fade پس از ۲ ثانیه بی‌حرکتی؛ درگ با کشیدن روی ویدیو پنجره را جابه‌جا می‌کند (`pip_drag`).
3. **پنجرهٔ اصلی مرورگر هرگز سفید/خالی نماند:** وقتی PiP فعال است ناحیهٔ محتوای مرورگر در پنجرهٔ اصلی نباید یک مستطیل سفیدِ لخت باشد. اگر طراحی «جابه‌جایی وب‌ویوی زنده» را نگه می‌داری، آن ناحیه باید یک کارت هم‌تم با یک خط متن («این زبانه در پنجرهٔ تصویر در تصویر پخش می‌شود» / `Playing in picture in picture`) و یک دکمهٔ «بازگشت به زبانه» (همان رفتار `pip_back`) نشان دهد؛ رنگ‌ها از همان توکن‌های تم (`--card`, `--border`, `--text`, `--muted`) باشند و در تم روشن و تیره درست دیده شوند. اگر به طراحی بهتری رسیدی که تب اصلی هم عادی رندر می‌شود، آن هم مجاز است به شرط برقراری همهٔ بندهای دیگر.
   - و مطمئن شو ریشهٔ «سفید شدن» را واقعاً رفع کرده‌ای؛ اگر QtWebEngine بعد از `reparent` صفحه را سفید رندر می‌کند مشکل Qt-side هم باید حل شود (نه فقط گذاشتن placeholder).
4. **بازگشت تمیز:** بستن PiP از هر راه (دکمهٔ بستن نوار ابزار، دکمهٔ بستن پنجره، `pip_back`، انتخاب همان تب در نوار تب‌ها، بستن آن تب، گروه/هایبرنیت، یا باز کردن PiP برای تب دیگر) باید تب را سالم و بدون reload به مرورگر برگرداند؛ صفحه دقیقاً مثل قبل از ورود به PiP دیده شود (استایل‌های دست‌کاری‌شدهٔ `ui/pip.js` کامل برگردند، اسکرول صفحه جابه‌جا نشده باشد).
5. **تب فایل‌ها:** مسیر `pip-player.html` بدون رگرسیون کار کند (باز/بستن/زمان/پخش).
6. **یک PiP در هر لحظه** (مثل حالا) و بدون وابستگی جدید (Cargo/cmake اضافه نکن). هیچ فایل جدیدی برای build لازم نباشد جز تست.

## ۵) فایل‌های مجاز

`src/main.rs`، `src/qt_ffi.rs`، `qt/hermes_qt.cpp`، `qt/hermes_qt.h`، `ui/pip.js`، `ui/pip-player.html`، `ui/app.js`، `ui/app.css`، `tests/pip.js`، فایل‌های تست جدید زیر `tests/`، `README.md` (فقط پاراگراف مربوط به PiP/مرورگر). اگر جایی مجبور شدی فایل دیگری را دست بزنی، در گزارش صریح بنویس چرا.

## ۶) پذیرش (همه را واقعاً اجرا کن و خروجی بده)

1. **ریشه‌یابی با شاهد:** با یک صفحهٔ آزمون محلی (ویدیوی `ffmpeg -f lavfi -i testsrc=duration=60:size=640x360 -f mp4 ...` سروشده روی `http://127.0.0.1` و یک صفحهٔ HTML ساده با `<video autoplay loop>`؛ و اگر شد یک بار روی همان یوتیوب/سایت واقعی) اپ یا یک هارنس Qt هم‌ارز را زیر `xvfb-run` اجرا کن و نشان بده قبل از اصلاح چه چیزی سفید می‌شود و چرا اسکرول می‌خورد. در گزارش علت ریشه‌ای را با file:line بنویس (نه حدس).
2. **تست موتور واقعی:** چون `tests/pip.js` فقط کروم headless را می‌بیند و همین باگ از تفاوت موتور آمده، یک آزمون قابل‌اجرا برای **QtWebEngine** اضافه کن (مثلاً یک پروب کوچک Qt/C++ یا اسکریپتی که page-attach را در QWebEngineView واقعی اجرا می‌کند) که این‌ها را بررسی کند: ویدیو کل ویوپورت را پر می‌کند، تلاش برای اسکرول (wheel/scrollTo) هیچ جابه‌جایی در rect ویدیو و scrollY ایجاد نمی‌کند، و detach استایل‌ها را کامل برمی‌گرداند. مسیر اجرا و خروجی واقعی‌اش را در گزارش بده.
3. `node tests/pip.js` → سبز (و اگر رفتاری اضافه شد، assertionهای جدید هم در همین فایل یا فایل تست کنارش).
4. سایر تست‌های نود که به مرورگر مربوط‌اند: `node tests/browser-window.js`، `node tests/panels.js`، `node tests/vertical-tabs.js` → سبز بمانند.
5. بیلد و یونیت‌تست Rust:
```bash
cd /data/Codes/hermes-lite && cargo build --release && cargo test --release
```
6. `git status --short` و `git diff --stat` آخر کار را بده.

## ۷) گزارش پایانی (کوتاه، فارسی)

- علت ریشه‌ای «سفید شدن» و «اسکرول خوردن» با file:line،
- چه چیزی عوض شد (فایل‌ها + خلاصهٔ هر تغییر)،
- خروجی واقعی بندهای ۲ تا ۶ (§۶)،
- هر انحراف از این اسپک و دلیلش.
