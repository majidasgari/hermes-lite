# تسک: سرو کردن فایل‌های HTML محلی به‌صورت صفحهٔ زنده در مرورگر هرمس (مثل فایرفاکس)

## ممنوعیت‌ها (خط اول)

- **قبل از هر کاری، `README.md` ریشه را کامل بخوان — این قاعده برای هر پیام این نشست است، نه فقط پیام اول.**
- **کامیت نکن، تگ نزن، پوش/نصب/ری‌استارت نکن. با `ask_user_question` توقف نکن؛ اگر جایی برخورد دیدی تصمیم معقول بگیر و یک خط در گزارش بنویس.**
- **فقط `src/main.rs` را تغییر بده.** هیچ فایل دیگری را دست نزن (نه `ui/*`، نه `qt/*`، نه `scripts/install.sh`، نه `Cargo.toml`/`Cargo.lock`، نه `TASK_SPEC*.md`های دیگر، نه `tests/*`).
- در `git status --short` الان چند تغییر uncommitted از تسک‌های دیگر هست (`ui/app.js`، `ui/app.css`، `ui/index.html`، `qt/*`، `scripts/install.sh`، `TASK_SPEC_ADDR_MENU.md`، `TASK_SPEC_PASTE_GO.md`، `tests/addr-menu.js`، `tests/paste-go.js`) — کار نشست‌های قبلی است؛ دست نزن، برنگردان، `git checkout`/`reset` نزن. تو فقط `src/main.rs` را عوض می‌کنی.
- کد موجود را «تمیزکاری» نکن؛ فقط قرارداد زیر را پیاده کن.
- در پایان بیلد و تست را بگیر: `cargo build --release` و `cargo test --release local_html_sites` و `cargo test --release viewer_assets`.

## مسئله

وقتی کاربر در مرورگر هرمس (پنل پیش‌نمایش) یک فایل محلی مثل
`file:///home/maxv/.gemini/antigravity/scratch/ganjeh-daneshbonyan-1405-10-08/index.html`
را باز می‌کند (از نوار نشانی، از میان‌بر «مرورگر هرمس» در فایل‌منیجر، لینک داخل صفحه، یا `pv_open_file`)، الان
`local_path_from_nav` (حدود خط ۳۹۸۹) آن را به `open_local_path` (حدود خط ۷۹۳۷) می‌فرستد که تبِ `files` را
باز می‌کند و HTML را با `cleanHtml()` در iframe سندباکس‌شده نشان می‌دهد: اسکریپت‌ها و onclick حذف می‌شوند،
پس فقط نمایش است و کلیک‌ها/تعامل کار نمی‌کند و لینک‌های نسبی هم نمی‌توانند صفحهٔ بعدی را زنده باز کنند.

خواسته: هر فایل **صفحهٔ وب محلی** (`.html` / `.htm` / `.xhtml` موجود روی دیسک) مثل فایرفاکس به‌صورت یک
تبِ **وبِ زنده** باز شود، از یک سرور HTTP لوپ‌بک که **همان پوشهٔ فایل** را ریشه بگیرد تا لینک‌ها/`css`/`js`/تصاویر
نسبی و اسکریپت‌ها کار کنند. بقیهٔ فایل‌ها و پوشه‌ها مثل امروز در تب `files` (ویوور) باز بمانند.

سرور لوپ‌بک از قبل هست: `file_server()` (حدود خط ۴۱۵۱) روی `127.0.0.1:<port>` با یک `token`، و
`handle_http` (حدود خط ۴۷۹۴) مسیرهای `/v/…`، `/f?t=…&p=…`، `/s`، `/dashboard…`، `/fonts/…` را سرو می‌کند.
قرارداد زیر یک مسیر تازهٔ `/site/…` به همان سرور اضافه می‌کند و مسیریابیِ ناوبری را عوض می‌کند.

## قرارداد بسته (دقیقاً همین، چیز دیگری نه)

### ۱) توابع کمکی تازه در `src/main.rs` (کنار `local_path_from_nav` / `file_url_for` / `mime_for`)

نام‌ها و امضاها همین‌ها باشند (تست‌ها و بررسی من به همین نام‌ها تکیه می‌کنند):

```rust
/// فقط پسوندهای صفحهٔ وب محلی (حروف کوچک) که فایلِ موجود روی دیسک باشد.
fn is_webpage_file(path: &Path) -> bool            // ext در {"html","htm","xhtml"} و path.is_file()

/// hex کوچکِ بایت‌های مسیرِ ریشه (UTF-8). مثال: "/tmp/a" -> "2f746d702f61".
fn site_root_hex(dir: &Path) -> String

/// percent-encode برای یک سگمنت مسیر URL (فاصله = %20 نه +، و '/' هم %2F می‌شود).
fn site_pct_encode(s: &str) -> String              // فقط A-Za-z0-9 - _ . ~ دست‌نخورده

/// http://127.0.0.1:{port}/site/{token}/{roothex}/{pct(relpath)}
/// ریشه = parent همان فایل؛ relpath نسبت به ریشه (برای همین فایل کافی است نام فایل).
fn site_url_for_file(path: &Path) -> String        // از file_server() استفاده می‌کند

/// اگر raw یک مسیر محلی یا file:// باشد که به فایلِ صفحهٔ وبِ موجود اشاره کند، URL سرو را برمی‌گرداند؛
/// وگرنه None (پوشه، فایل غیر وب، مسیر ناموجود، http/https، متن معمولی).
fn local_site_url(raw: &str) -> Option<String>     // = local_path_from_nav(raw) + is_webpage_file
```

- `local_path_from_nav` را عوض نکن (تست‌هایش سر جایشان بمانند).
- `launcher::percent_encode` برای URL مسیر مناسب نیست (فاصله را `+` می‌کند و `/` را هم encode می‌کند)؛
  برای سایت از `site_pct_encode` استفاده کن و پیاده‌سازی جدا بنویس.
- `site_url_for_file` مسیر را canonicalize **نکند** (فایل ممکن است از طریق symlink باز شود و hex باید همان
  parent مسیر ورودی باشد که با آن مسیریابی می‌شود) — فقط `path.parent()` را hex کن و نام فایل را
  `site_pct_encode` کن. (در `handle_http` هنگام سرو، containment با canonicalize چک می‌شود.)

### ۲) سرو مسیر `/site/…` در `handle_http`

مسیر درخواست به شکل:
```
GET /site/<token>/<roothex>/<relpath>
```
- قبل از شاخهٔ `if path_part == "/f"` (حدود خط ۴۹۲۱) اضافه شود.
- `<token>` باید دقیقاً برابر `token` باشد وگرنه ۴۰۴ (مثل بقیهٔ مسیرها).
- `<roothex>` = همان `site_root_hex`؛ hex-decode کن (هر جفت hex یک بایت؛ `%` ندارد)، با
  `String::from_utf8_lossy` به رشته و `PathBuf`؛ باید با `/` شروع شود و پوشهٔ موجود باشد وگرنه ۴۰۴.
- `<relpath>` (بقیهٔ مسیر، ممکن است خالی یا تمام‌شده با `/` باشد): روی `/` بشکن و هر سگمنت را با
  `pct_decode` (موجود، خط ۴۱۲۹) دیکود کن. اگر هر سگمنت `..` یا `.` بود یا بایت nul داشت → 404.
  مسیر نهایی = `root.join(...)`.
- اگر هدف **پوشه** است:
  - اگر مسیر درخواست به `/` تمام نشده بود: `301 Moved Permanently` با
    `Location: <path_part>/` و `Content-Length: 0` (لینک‌های نسبی داخل صفحه درست resolve شوند).
  - اگر به `/` تمام شده بود: صفحهٔ **فهرست پوشه** با `Content-Type: text/html; charset=utf-8`،
    `Content-Length`، `Cache-Control: no-store`، `Connection: close`. قالب:
    `<!doctype html><meta charset="utf-8"><title>Index of /<rel></title><h1>Index of /<rel></h1><ul>`
    و یک `<li><a href="<site_pct_encode(name)><dir ? '/' : ''>">name</a></li>` برای هر ورودی،
    پوشه‌ها اول و هر دسته با ترتیب حروف‌کوچک‌شده به `to_lowercase()`؛ نام نمایشی HTML-escape شود
    (`&` `<` `>` `"`)، `.` و `..` خودشان لیست نشوند (بایل‌بوینگ هر چه هست لیست شود).
- اگر هدف **فایل** است: مثل مسیر `/f` سرو شود اما با این تفاوت‌ها: `Content-Type: mime_for(path)`،
  `Cache-Control: no-store`، پشتیبانی از `Range` (۲۰۶ و `Content-Range`) و `Accept-Ranges: bytes`
  و `Access-Control-Allow-Origin: *`. containment: هم هدف و هم ریشه canonicalize شوند و
  `target.starts_with(root)` باید برقرار باشد، وگرنه ۴۰۴ (symlink بیرون‌زده هم رد می‌شود).
- هر چیز دیگر → ۴۰۴ (از همان `http_404`).
- `HEAD` هم مثل بقیهٔ مسیرها به همان شکل جواب داده شود (`head_only`).

### ۳) `mime_for` (خط ~۳۵۶۶): چند نوع وب اضافه شود (برای `/f` هم بی‌ضرر است)

این کلیدها را به `match` اضافه کن (بقیهٔ کلیدها دست‌نخورده):
`"css" => "text/css; charset=utf-8"`, `"js" | "mjs" => "text/javascript; charset=utf-8"`,
`"json" => "application/json"`, `"xml" => "application/xml"`, `"xhtml" => "text/html; charset=utf-8"`,
`"wasm" => "application/wasm"`, `"woff2" => "font/woff2"`, `"woff" => "font/woff"`,
`"ttf" => "font/ttf"`, `"otf" => "font/otf"`.

### ۴) پایداری سرور لوپ‌بک بین ری‌استارت‌ها (مهم)

تب‌ها در `session.json` با URL ذخیره و در `restore_session()` (خط ~۱۱۳۲۷) بازگردانده می‌شوند؛ پس اگر
پورت/توکن هر بار عوض شود تب‌های سایتِ بازیابی‌شده مُرده‌اند. در `file_server()` (خط ~۴۱۵۱):

- فایل `~/.cache/hermes-lite/file-server.json` (از `home()`) با شکل `{"port": 5xxxx, "token": "…"}`.
- هنگام راه‌اندازی اول (`OnceLock`): اگر فایل بود و `port > 0` و `token` غیرخالی بود،
  `TcpListener::bind(("127.0.0.1", port))` را امتحان کن؛ اگر موفق شد همان port و token استفاده شود
  (و فایل را لازم نیست دوباره بنویسی). اگر فایل نبود یا bind شکست خورد، مثل امروز روی
  `("127.0.0.1", 0)` بایند کن و توکن تازه بساز و فایل را بنویس (پوشهٔ والد با `create_dir_all`).
- بقیهٔ مسیرها (`/f`، `/s`، `/site`، `/dashboard`، `/fonts`، `/v`) همان `token` را چک کنند.

### ۵) مسیریابی ناوبری: HTML محلی → تب وبِ زنده

قاعده: هر جا الان `local_path_from_nav(raw)` بعدش `open_local_path` صدا زده می‌شود، **اول**
`local_site_url(raw)` را ببین؛ اگر `Some(site)` بود مثل یک URL وب معمولی همان `site` را باز کن (تب `web`،
با `load_tab`/`open_url` موجود؛ اگر تب فعال `files`/`git` بود که `load_tab` خودش kind را به `web` برمی‌گرداند).
اگر `None` بود، رفتار قبلی مو‌به‌مو دست‌نخورده بماند. نقاط دقیق (شماره‌ها تقریبی‌اند؛ با grep تأیید کن):

1. `load_tab` (حدود خط ۱۳۱۷۶؛ چک local در ۱۳۱۸۱): اگر `local_site_url(url)` بود، `url` را با آن جایگزین کن
   و از همان مسیر عادیِ وب ادامه بده (نه `open_local_path`).
2. `open_url` (حدود خط ۱۳۳۳۰؛ چک local در ۱۳۳۳۴): همان الگو؛ تبِ وب باز/بارگذاری شود.
3. IPC `pv_navigate` (حدود خط ۸۰۵۱): اگر `local_site_url(raw)` بود →
   اگر `msg["new_tab"] == true` → `open_url(&site, true)`؛ وگرنه اگر تب فعال هست → `load_tab(id,&site); show();`
   و اگر نبود → `open_url(&site, true)`؛ بعد return.
4. IPC `pv_open_file` (حدود خط ۸۰۳۹): اگر `local_site_url(raw)` بود مثل بند ۳ آن را به‌صورت وب باز کن و return؛
   وگرنه مسیر فعلی تب files (`open_kind_tab("files")` + `window.__filesOpenPath`).
5. `on_nav_request` داخل `add_tab_kind_full_opt` (حدود خط ۱۲۸۰۴): اگر URI با `file://` آمد و
   `local_site_url(uri)` بود → `let _ = ctl_nav.open_url(&site, false); return false;` (قبل از چک موجود).
6. حلقهٔ popupها (حدود خط ۱۴۹۶۸): اگر `local_site_url(&u)` بود → `pv_br.open_url(&site, true); continue;`.
7. bridge `open` (حدود خط ۱۴۹۹۴): اگر `local_site_url(&url)` بود → مثل یک URL وب با `params["new_tab"]`
   باز شود و همان پاسخ ok با `url: site` و `tab: id` برگردد؛ رفتار `undock` مثل همان شاخهٔ local موجود.
8. bridge `new_tab` (حدود خط ۱۵۰۹۶): اگر `local_site_url(raw)` بود → `pv_br.open_url(&site, true)` و
   پاسخ ok مثل همان شاخهٔ local.
9. `reopen_closed_tab` (حدود خط ۹۴۶۵): اگر `local_site_url(&url)` بود → `let _ = self.open_url(&site, true); return;`.
10. `select()` وقتی تب `unloaded` است (حدود خط ۱۲۴۶۶): اگر `local_site_url(&url)` بود → تب را حذف نکن،
    فقط `self.load_tab(id, &site);`.
11. IPC `"open_url"` (حدود خط ۱۴۶۳۲، شاخهٔ `local_path_from_nav(url)` → `open_local_path`): اگر
    `local_site_url(url)` بود → `pv_ipc.open_url(&site, true)`؛ وگرنه مثل الان.

چیزهایی که عمداً **عوض نمی‌شوند**:
- کلیک روی ردیف فایل `.html` داخل فهرست تب `files` (`filesPick`/`filesOpenFile` در `ui/app.js`) — همان
  پیش‌نمایش سندباکس‌شدهٔ قبلی می‌ماند (فایل‌های UI را دست نمی‌زنی).
- `open_local_path` برای پوشه‌ها و فایل‌های غیر وب همان رفتار قبلی.
- مسیر `/f`، `/v`، `/s` و رفتارشان.

### ۶) تست‌ها (در `#[cfg(test)] mod tests` همان `src/main.rs`، کنار تست `viewer_assets_and_file_server_serve_ranges` حدود خط ۱۵۹۰۵)

یک تست تازه با همین نام دقیق اضافه کن: `local_html_sites_are_served_over_loopback`.
با `std::env::temp_dir()` و یک پوشهٔ یکتا با `std::process::id()` این‌ها را بساز و تست کن:

1. پوشهٔ `site-<pid>/` با فایل‌های `index.html` (محتوا دقیقاً `<h1 id="x">سلام</h1>`)، `app.js` (محتوا `1;`)،
   `sub/page.html` و فایل `سلام.html`؛ و یک فایل بیرونی `secret-<pid>.txt` در والد همان پوشه.
2. `local_site_url`:
   - روی مسیر مطلق `index.html`: `Some(url)` که با `http://127.0.0.1:{port}/site/{tok}/` شروع شود و
     `site_root_hex` همان پوشه را داشته باشد و با `/index.html` تمام شود.
   - روی `format!("file://{}", index_path)`: دقیقاً همان URL.
   - روی مسیر پوشهٔ `site-<pid>` → `None`.
   - روی مسیر `secret-<pid>.txt` → `None`.
   - روی `sub/page.html` → ریشه‌اش hex همان پوشهٔ `sub` است (با `site_root_hex(sub_dir)` مقایسه کن).
   - روی `سلام.html` → URL شامل percent-encoded نام (`%D8%B3...`).
3. درخواست‌های HTTP خام (مثل الگوی تست موجود با `TcpStream`):
   - GET مسیر `index.html` → `HTTP/1.1 200`، هدر `Content-Type: text/html; charset=utf-8`، بدنه برابر محتوای فایل.
   - GET `app.js` → ۲۰۰ با `text/javascript`.
   - GET `sub/` → ۲۰۰ و بدنه شامل `page.html` باشد.
   - GET `sub` (بدون اسلش) → `HTTP/1.1 301` و هدر `Location:` با انتهای `sub/`.
   - GET با توکن اشتباه → ۴۰۴.
   - GET مسیر `../secret-<pid>.txt` (سگمنت `%2e%2e`) → ۴۰۴ و محتوای فایل بیرونی نشت نکند.
4. `file_server()` فایل `~/.cache/hermes-lite/file-server.json` را با همان port و token دارد (اگر فایل از
   قبل هست، فقط چک کن port/token داخلش با `file_server()` یکی است).
5. در پایان پوشهٔ موقت را حذف کن.

## پذیرش

```bash
cd /data/Codes/hermes-lite
cargo build --release
cargo test --release local_html_sites
cargo test --release viewer_assets
```

هر سه باید سبز باشند و تست جدید باید خط `N passed` را نشان دهد (نه 0 test run).

## گزارش پایانی

- `git diff --stat -- src/main.rs`
- خروجی خام سه دستور پذیرش (خط آخر هر کدام).
- اگر جایی ناچار شدی از این قرارداد انحراف داشته باشی، دقیق بنویس کجا و چرا (یک خط هر مورد).

## افزودهٔ ۲ — اصلاحات پس از بازبینی opencode (این بخش بر بخش‌های قبلی مقدم است)

قبل از هر کاری همین بخش را کامل بخوان. همان ممنوعیت‌های بالای سند برقرار است: **فقط `src/main.rs`**، کامیت/تگ/نصب/ری‌استارت نکن. برای هر بند، تست مربوطش را هم بنویس/به‌روز کن.

### ۲-۱ (بلاکر) سرور باید قبل از بازیابی نشست بالا آمده باشد

`restore_session()` (فراخوانی‌اش در `main` حدود خط ۱۴۴۱۲) تب‌های ذخیره‌شده را با URL
`http://127.0.0.1:{port}/site/...` بارگذاری می‌کند، ولی `file_server()` فقط `OnceLock` تنبل است و
هیچ‌جا قبل از آن صدا زده نمی‌شود (اولین مصرف واقعی: IPC `pv_dash_status` یا scheduler با ۳ ثانیه تأخیر).
پس اولین درخواست وب‌ویو تب بازیابی‌شده ممکن است `connection refused` بگیرد.
**اصلاح:** در `main` درست قبل از `let restored_dock = pvctl.restore_session();` این خط را بگذار:

```rust
        let _ = file_server();
```

### ۲-۲ (MAJOR امنیتی) توکن سایت فقط باید ریشهٔ خودش را باز کند

الان URL سایت هم توکن سراسری `token` را دارد هم `roothex` را از درخواست می‌پذیرد؛ یعنی هر اسکریپت
داخل یک HTML محلی می‌تواند توکن را از `location.pathname` بخواند و با عوض کردن `roothex` (مثلاً
`hex("/")`) یا با صدا زدن `/f?t=<token>&p=/هر/مسیر` فایل‌های دلخواه دیسک را بخواند. این را ببند:

- شکل URL سایت از این پس: `http://127.0.0.1:{port}/site/{root-token}/{pct(filename)}`
  — **`roothex` از URL حذف می‌شود و توکن سراسری `token` در هیچ URLی که به صفحهٔ سرو‌شده داده می‌شود
  ظاهر نمی‌شود.**
- `root-token` = رشتهٔ تصادفی ۱۶ رقم hex کوچک (`[0-9a-f]`). برای هر ریشهٔ مطلق (canonical/parent همان
  فایل) یک توکن ثابت: تابع `fn site_root_token(dir: &Path) -> String` که اگر در نگاشت برای آن مسیر
  توکنی بود همان را برگرداند، وگرنه توکن تازه می‌سازد و ثبت می‌کند.
- نگاشت `root-token -> مسیر مطلق ریشه` در `~/.cache/hermes-lite/site-roots.json` با شکل
  `{"<token>":"/abs/dir", ...}`، نوشتن **اتمیک** (فایل موقت در همان پوشه + `rename`) و با
  `create_dir_all` والد. یک کپی در حافظه (static `Mutex<HashMap<..>>` یا `OnceLock`) نگه دار تا هر
  درخواست فایل را نخواند.
- در `handle_http` شاخهٔ `/site/<root-token>/<relpath>`: ریشه از همین نگاشت خوانده می‌شود؛ اگر توکن در
  نگاشت نبود → ۴۰۴. بقیهٔ منطق (رد `.`/`..`، containment با canonicalize، ۳۰۱، فهرست پوشه، Range/HEAD)
  مثل قبل روی همان ریشه.
- `site_root_hex` را می‌توانی حذف کنی یا نگه داری، ولی در URL استفاده نشود. تست‌ها و
  `site_url_for_file`/`local_site_url` با شکل تازه هم‌خوان شوند.
- `token` سراسری فقط برای `/f`، `/s`، `/dashboard`، `/fonts` می‌ماند.

### ۲-۳ (MINOR) سگمنت با اسلشِ دیکودشده

در حلقهٔ سگمنت‌های `/site`: بعد از `pct_decode`، اگر سگمنت دیکودشده `"."` یا `".."` بود **یا شامل
`/` یا `\` بود** → ۴۰۴. (الان `sub%2F..%2Findex.html` دیکود می‌شود به یک سگمنت با اسلش و فقط به لطف
containment رد می‌شود نه با ۴۰۴ صریح.)

### ۲-۴ (MINOR) بازیابی تب‌های قدیمی با URL `file://…html`

در `restore_session` شاخهٔ `_ =>` (حدود خط ۱۱۷۸۵) قبل از `local_path_from_nav(url)`:
اگر `local_site_url(url)` بود، مثل یک تب وب (همان الگوی `add_tab_lazy(&site, title, fv, cid)` شاخهٔ
بعدی) بازیابی شود، نه تب `files`. مسیر پوشه‌ها و فایل‌های غیر وب دست‌نخورده.

### ۲-۵ (MINOR) فایل پیکربندی سرور: اتمیک و بی‌آزار برای پردازهٔ دیگر

- نوشتن `file-server.json` اتمیک (tmp + rename).
- اگر فایل از قبل معتبر بود ولی `bind` روی همان پورت شکست خورد (یعنی پردازهٔ دیگری — مثلاً اجرای
  `cargo test` وقتی برنامه باز است — آن پورت را گرفته)، فایل را **بازنویسی نکن**؛ فقط در حافظه پورت
  موقت + توکن تازه بگیر. فایل را فقط وقتی بنویس که فایل نبود یا نامعتبر بود.
- اعتبار توکن ذخیره‌شده: غیرخالی و همهٔ کاراکترها `[0-9a-f]` (حروف بزرگ هم نه)؛ وگرنه نامعتبر.
  توکنی هم که خودت می‌سازی همین شکل باشد.
- یک تابع خالص `fn parse_file_server_cfg(raw: &str) -> Option<(u16, String)>` بساز و همان را در
  `file_server()` مصرف کن.

### ۲-۶ (MINOR) نوع فایل‌های متنیِ لینک‌شده

به `mime_for` اضافه کن:
`"md" | "markdown" | "csv" | "log" | "ini" | "yaml" | "yml" | "toml" => "text/plain; charset=utf-8"`
(لینک `.md` داخل صفحهٔ سرو‌شده باید نمایش داده شود، نه دانلود شود).

### ۲-۷ (MINOR) تست‌ها قوی‌تر شوند

در `local_html_sites_are_served_over_loopback` (یا تست دوم با نام `local_html_site_security_edges`)
این‌ها را اضافه کن:

- symlink داخل ریشه که به فایلی بیرون ریشه اشاره می‌کند → ۴۰۴.
- درخواست `sub%2F..%2Findex.html` → ۴۰۴.
- `HEAD` روی `index.html` → ۲۰۰، هدرها درست، بدنهٔ خالی.
- `Range: bytes=1-3` روی `index.html` → `206`، `Content-Range: bytes 1-3/<size>` و سه بایت درست.
- URL برگشتی `local_site_url` **نباید** توکن سراسری (`file_server().1`) را داشته باشد
  (`assert!(!url.contains(&tok))`) و root-token آن باید ۱۶ کاراکتر hex کوچک باشد.
- بعد از `local_site_url` روی یک ریشه، `~/.cache/hermes-lite/site-roots.json` وجود دارد و آن توکن را
  به مسیر مطلق آن ریشه نگاشت می‌کند.
- تست واحد برای `parse_file_server_cfg`: JSON معتبر، JSON خراب، پورت ۰، پورت بزرگ‌تر از ۶۵۵۳۵، توکن
  خالی، توکن با `/` یا `?` یا حرف بزرگ، فیلد گم‌شده.

تست‌ها نباید فایل‌های واقعی بیرون از پوشهٔ موقت خودشان را حذف کنند (نگاشت `site-roots.json` فقط رشد
می‌کند؛ چیزی از آن پاک نکن).

## پذیرش (به‌روز)

```bash
cd /data/Codes/hermes-lite
cargo build --release
cargo test --release local_html_site
cargo test --release parse_file_server_cfg
cargo test --release viewer_assets
```

هر چهار دستور باید سبز باشند؛ `cargo test` یک فیلتر می‌گیرد (فیلتر `local_html_site` هر تستی با این
پیشوند را اجرا می‌کند).
