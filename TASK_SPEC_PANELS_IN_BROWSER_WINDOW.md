# TASK_SPEC_PANELS_IN_BROWSER_WINDOW.md — پنل‌های «فایل‌ها» و «تغییرات» در پنجره جدا (Hermes Browser)

> **قبل از هر کاری، `AGENTS.md` ریشه را کامل بخوان — این قاعده برای هر پیام این نشست است، نه فقط پیام اول.**
> این ریپو `AGENTS.md` ندارد؛ `README.md` و همین فایل را کامل بخوان.

## ۰) ممنوعیت‌ها و وضعیت درخت

- **کامیت نکن، تگ نزن، پوش نکن.** اپ را نصب یا ری‌استارت نکن (فقط بیلد و تست).
- درخت الان **کار ناتمام یک تسک دیگر (PiP FIX2)** را دارد: `ui/pip.js`، `tests/pip.js`، و بخش‌های PiP در `src/main.rs` و یک خط در `ui/app.js`. آن تغییرها را **برنگردان، پاک نکن، فرمت نکن**؛ فقط تغییرهایی را که این اسپک می‌گوید اضافه کن. `ui/app.css` تمیز است.
- به `ui/pip.js` و `tests/pip.js` دست نزن.
- با `ask_user_question` توقف نکن؛ اگر جایی برخورد دیدی تصمیم معقول بگیر، چیز موجود را نشکن، و یک خط در گزارش بنویس.

## ۱) نشانه و ریشه (تأییدشده با اندازه‌گیری)

کاربر در پنجره جدا‌شده مرورگر (`body[data-window="browser"]`، همان «Hermes Browser») روی دکمه «تغییرات» فوتر کامپوزر زد. تب `kind:"git"` ساخته و فعال شد (عنوان «تغییرات» با آیکون لیست)، ولی بدنه پنجره خالی ماند (فقط صفحه قبلی/پس‌زمینه).

سه علت مستقل و هر سه لازم است:

1. **`ui/app.css` خط 2709**: فیلتر `body[data-window="browser"] > :not(...)` `#pv-files` و `#pv-git` را در لیست `:not` ندارد، پس هر دو پنل `display:none !important` می‌شوند — با اینکه قاعده‌های هندسی همین دو پنل برای همین پنجره در خطوط 2722-2726 نوشته شده‌اند.
2. **`ui/app.js` خط 6291 (`syncDetachedHeight`)**: `const full = wantPvOverlay() || pvNewTabMode;` حالت پنل (`files`/`git`) را در نظر نمی‌گیرد، پس Rust هیچ‌وقت `pv_chrome_h {full:true}` نمی‌گیرد و وب‌ویوی کروم پنجره جدا در ارتفاع ۷۸px می‌ماند (Rust این حالت را پشتیبانی می‌کند).
3. **مسیر داده**: وب‌ویوی پنجره جدا دانش پروژه را ندارد (`window.__boot` در حالت `browserWindow` در خطوط 4595-4603 زودتر return می‌کند؛ `projectsList`، `activeId` و `pendingProject` خالی‌اند ⇒ `currentProjectId()` رشته خالی و `filesRoot()` می‌شود `/`)، و پاسخ‌های `files_list` / `git_changes` / `git_diff` / `read_text` / `file_url` / `file_archive` / `video_prepare` فقط به وب‌ویوی چت فرستاده می‌شوند (پمپ `js_tx` در `src/main.rs` حدود خط 11220 فقط `pump_view` یعنی وب‌ویوی چت را ارزیابی می‌کند) پس درخواست‌های پنجره جدا هرگز جواب نمی‌گیرند.

اندازه‌گیری با هارنس بی‌سر (Chrome headless، همان `ui/index.html` با CSS/JS تزریق‌شده و `data-window="browser"`، بعد از `__previewState` با تب فعال `kind:"git"`):
- `getComputedStyle(#pv-git).display === "none"` در حالی که `#pv-git.hidden === false`
- هیچ پیام `pv_chrome_h` ارسال نشده: `[]`
- همین برای `kind:"files"`.

## ۲) قرارداد بسته

### ۲.۱ `ui/app.css` — فقط یک خط (خط 2709)
به لیست `:not(...)` همان قاعده `#pv-files` و `#pv-git` را اضافه کن:

```css
body[data-window="browser"] > :not(#pv-chrome):not(#pv-suggest):not(#pv-ctx):not(#pv-hib):not(#pv-tabsheet):not(#pv-bookmarks):not(#pv-files):not(#pv-git):not(#pv-history):not(#pv-creds):not(#pv-downloads):not(#pv-bsettings):not(#pv-about):not(#pv-credsave) { display: none !important; }
```
بقیه اعداد این بلوک (2722-2726) دست نخورند.

### ۲.۲ `ui/app.js` — ارتفاع کامل کروم در حالت پنل
- خط 4801: `let pvNewTabMode = false, pvDetachedFull = false;` را به
  `let pvNewTabMode = false, pvDetachedFull = false, pvPanelMode = false;` تغییر بده.
- در `renderPvChrome()` کنار خط 5816 (`pvNewTabMode = newTabMode;`) اضافه کن:
  `pvPanelMode = filesMode || gitMode;`
- خط 6291 (`syncDetachedHeight`): `const full = wantPvOverlay() || pvNewTabMode || pvPanelMode;`

هیچ تغییر دیگری در `syncDetachedHeight` / `syncOverlay` لازم نیست.

### ۲.۳ `ui/app.js` — دانش پروژه در پنجره جدا
- `currentProjectId()` (خط 3673) اول این را داشته باشد:
  ```js
  if (browserWin()) return (pvState && pvState.panelProject) || '';
  ```
- `filesRoot()` (خط 4885) اول این را داشته باشد:
  ```js
  if (browserWin() && pvState && pvState.panelRoot) return pvState.panelRoot;
  ```
- فرستادن این دو مقدار از پنجره چت به Rust: کنار خط 3667-3668 (در `updateComposer()` بعد از `filesFollowRoot();`) `syncPanelCtx();` صدا زده شود، و این تابع نزدیک `currentProjectId()` تعریف شود:
  ```js
  let panelCtxSent = '';
  function syncPanelCtx() {
    if (browserWin()) return;
    const project = currentProjectId();
    const root = filesRoot();
    const key = project + '\u0000' + root;
    if (key === panelCtxSent) return;
    panelCtxSent = key;
    send({ cmd: 'pv_panel_ctx', project, root });
  }
  ```
  (فراخوانی از `updateComposer` روی هر کلید اجرا می‌شود؛ گارد `panelCtxSent` از ارسال تکراری جلوگیری می‌کند.)

### ۲.۴ `src/main.rs` — نگه‌داشتن panel ctx و فرستادن آن در push_state
- در `struct PvState` (حدود خط 4093) دو فیلد اضافه کن:
  ```rust
      /// Active project id + files root of the chat, mirrored for panels drawn in the
      /// detached browser window (its own webview has no session/project state).
      panel_project: String,
      panel_root: String,
  ```
  و هر جا `PvState` ساخته می‌شود (جست‌وجوی `PvState {`) این دو را با `String::new()` پر کن.
- متد تازه در `impl PreviewCtl` (کنار `fn push_state`):
  ```rust
      fn set_panel_ctx(&self, project: &str, root: &str) {
          let changed = {
              let mut s = self.st.borrow_mut();
              if s.panel_project == project && s.panel_root == root { false }
              else { s.panel_project = project.to_string(); s.panel_root = root.to_string(); true }
          };
          if changed { self.push_state(); }
      }
  ```
- در `push_state()` در همان `json!({ ... })` (حدود خط 7118، کنار `"open"`/`"undocked"`) اضافه کن:
  ```rust
                  "panelProject": s.panel_project,
                  "panelRoot": s.panel_root,
  ```
- در هندلر IPC وب‌ویوی چت، کنار `"pv_git_tab"` (خط 10213) این بازو را اضافه کن:
  ```rust
                      "pv_panel_ctx" => {
                          pv_ipc.set_panel_ctx(
                              msg["project"].as_str().unwrap_or(""),
                              msg["root"].as_str().unwrap_or(""),
                          );
                      }
  ```

### ۲.۵ `src/main.rs` — جواب پنل‌ها به وب‌ویوی درخواست‌کننده هم برسد
- یک متد کمکی کنار `eval_chrome` (خط 5696):
  ```rust
      /// Evaluate JS only in the detached browser window's chrome webview (when open).
      fn eval_detached(&self, js: &str) {
          if let Some(u) = &*self.undock.borrow() { let _ = u.chrome.evaluate_script(js); }
      }
  ```
- پمپ `js_tx` (حدود خط 11220): یک کلون از `pvctl` پیش از انتقال به کلوژر IPC بگیر (کنار `let pv_ipc = pvctl.clone();` خط 10182: `let pv_pump = pvctl.clone();`). در همان بسته‌بندی دسته‌ای، خطوطی را که با یکی از این پیشوندها شروع می‌شوند در یک رشته دوم (`det`) جمع کن و بعد از ارزیابی `batch` روی وب‌ویوی چت، `pump_pv.eval_detached(&det)` را صدا بزن:
  ```rust
  const PANEL_CB: [&str; 7] = [
      "window.__filesList", "window.__gitChanges", "window.__gitDiff",
      "window.__readText", "window.__fileUrl", "window.__fileArchive",
      "window.__videoPrepare",
  ];
  ```
  (پیشوندها را با `js.starts_with(p)` بسنج. `batch` مثل قبل فقط به وب‌ویوی چت می‌رود.)
- در `handle_browser_ipc` (خط 5876) این سه بازو را اضافه کن و بازوهای هم‌نام را از هندلر IPC وب‌ویوی چت (خطوط 10201 `"pv_files_tab"`، 10213 `"pv_git_tab"`، و `"pv_open_file"` بلافاصله بعد از `pv_files_tab`) حذف کن تا دو جا تکرار نشوند:
  ```rust
              "pv_files_tab" => self.open_kind_tab("files"),
              "pv_git_tab" => self.open_kind_tab("git"),
              "pv_open_file" => {
                  let path = msg["path"].as_str().unwrap_or("").to_string();
                  if !path.is_empty() {
                      self.open_kind_tab("files");
                      eval(&format!(
                          "window.__filesOpenPath && window.__filesOpenPath({})",
                          serde_json::to_string(&path).unwrap_or_else(|_| "\"\"".into())
                      ));
                  }
              }
  ```
  (هندلر چت هم مثل قبل از همین `handle_browser_ipc` رد می‌شود: بازوهای `cmd if cmd.starts_with("pv_")` و `_ =>` آن جا به `handle_browser_ipc` می‌رسند؛ اگر مسیر جدا دارد، فقط بازوهای قدیمی را حذف کن و مطمئن شو مسیر چت هنوز به `handle_browser_ipc` می‌رسد.)

## ۳) تست الزامی: `tests/panels.js`

همان شکل `tests/pip.js` (node + `/usr/bin/google-chrome-stable --headless=new --no-sandbox --disable-gpu --virtual-time-budget=4000 --dump-dom`, خواندن `<pre id="test-result">`). صفحه را از **فایل‌های واقعی** بساز: `ui/index.html` را بخوان و جای‌گذارهای `/*__CSS__*/` (با `app.css`)، `/*__COLOR__*/`، `/*__MD__*/`، `/*__PURE__*/`، `/*__APP__*/` را با محتوای واقعی پر کن؛ در تگ بدنه `data-window="browser"` بگذار و بلافاصله بعد از آن اسکریپت استاب `window.ipc = { postMessage(m){ (window.__sent = window.__sent || []).push(m); } }` را تزریق کن. (CSS را inline بگذار؛ `<link>` به `file://` در همین حالت بی‌رنگ می‌ماند.)

در صفحه: `window.__boot({config:{lang:'fa'}, browserWindow:true, osTheme:'light'});` بعد `window.__sent = [];` بعد
`window.__previewState({open:true, undocked:true, width:600, tabs:[{id:1,kind:'web',url:'https://example.com',title:'ex',active:false},{id:2,kind:'git',url:'',title:'',active:true}]})`.

شرط‌ها (هر کدام را به `test-result` بریز و با `assert` بسنج):
1. در همین حالت `getComputedStyle(document.querySelector('#pv-git')).display` برابر `'none'` **نباشد** و `getBoundingClientRect()` آن `height > 100` و `top >= 70` بدهد.
2. آخرین پیام `pv_chrome_h` در `window.__sent` `full === true` داشته باشد.
3. با تب `kind:'files'` فعال: `#pv-files` هم `display !== 'none'` و همان `full === true`.
4. با برگشت به تب `kind:'web'` (همان `active`ها را عوض کن): آخرین `pv_chrome_h` `full === false` باشد.
5. `window.__previewState({... panelProject:'p1', panelRoot:'/tmp/x' ...})` بعد در همان صفحه `filesRoot() === '/tmp/x'` (از راه `typeof filesRoot` ممکن نیست چون داخل کلوژر است؛ به جای فراخوانی مستقیم، `#pv-path` یا پیام IPC ارسالی `files_list` با `path:'/tmp/x'` را بسنج) و پیام `git_changes` با `id:'p1'` در `window.__sent` دیده شود.
6. صفحه غیرجدا (بدنه بدون `data-window`) با تب git فعال: هیچ پیام `pv_chrome_h` ارسال نشود و `#pv-git` دیده شود.

در پایان تست چاپ کند: `panels ok`.

## ۴) پذیرش (دستورها را اجرا کن و خروجی را در گزارش بگذار)

```bash
cd /data/Codes/hermes-lite
node tests/panels.js        # panels ok
node tests/check.js         # ok
node tests/pip.js           # باید سبز بماند (تست تسک دیگر است؛ دست نزن)
PKG_CONFIG_SYSROOT_DIR=/data/opt/gtk-sysroot \
PKG_CONFIG_PATH=/data/opt/gtk-sysroot/usr/lib/x86_64-linux-gnu/pkgconfig:/data/opt/gtk-sysroot/usr/share/pkgconfig \
LIBRARY_PATH=/data/opt/gtk-sysroot/usr/lib/x86_64-linux-gnu \
cargo build --release 2>&1 | tail -5
PKG_CONFIG_SYSROOT_DIR=/data/opt/gtk-sysroot \
PKG_CONFIG_PATH=/data/opt/gtk-sysroot/usr/lib/x86_64-linux-gnu/pkgconfig:/data/opt/gtk-sysroot/usr/share/pkgconfig \
LIBRARY_PATH=/data/opt/gtk-sysroot/usr/lib/x86_64-linux-gnu \
cargo test --release 2>&1 | tail -15
```

`tests/pip.js` اگر قرمز شد (بخاطر کار ناتمام تسک دیگر)، فقط گزارش بده و دست نزن.

## ۵) گزارش پایانی
کوتاه، فارسی، شامل: فایل‌های تغییر‌کرده با شماره خط تقریبی هر تغییر، خروجی چهار دستور بالا، هر انحراف از این اسپک و دلیلش، و تأیید اینکه به `ui/pip.js` و `tests/pip.js` دست نزدی و کامیت/نصب نکردی.
