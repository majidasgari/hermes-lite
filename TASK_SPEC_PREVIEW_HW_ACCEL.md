# TASK_SPEC_PREVIEW_HW_ACCEL.md — برگرداندن شتاب سخت‌افزاری به تب‌های مرورگر هرمس

> **قبل از هر کاری، `README.md` ریشه را کامل بخوان — این قاعده برای هر پیام این نشست است، نه فقط پیام اول.**
> این ریپو `AGENTS.md` ندارد. ریپو: `/data/Codes/hermes-lite`، شاخهٔ `main`، HEAD = `24222fc`.

## ۰) وضعیت درخت و ممنوعیت‌ها (خط اول قرارداد)

درخت همین حالا تغییرات کامیت‌نشدهٔ تسک‌های قبلی را دارد که باید سر جایشان بمانند:
- `src/main.rs` (کار پنجرهٔ جدای مرورگر هرمس / undock)
- `ui/app.js` (bidi جعبهٔ پیام + کار پنجرهٔ جدا)، `ui/app.css` (bidi و پنجرهٔ جدا)
- untracked: `TASK_SPEC_CARET_RTL.md`، `TASK_SPEC_CARET_RTL_FIX2.md`، `tests/browser-window.js`، `tests/caret_probe/`

ممنوع:
- **کامیت نکن، تگ نزن، پوش نکن.**
- اپ واقعی را kill / نصب / ری‌استارت نکن و `~/.local/bin/hermes-lite` را دست نزن. (`cargo build --release` و `cargo test --release` که فقط `target/` را می‌نویسند اشکال ندارد.)
- `ui/app.css` را تغییر نده (نه CSS تازه لازم است نه اجازه داری). `tests/caret_probe/` و `TASK_SPEC_CARET_*.md` را دست نزن.
- هیچ تغییر کامیت‌نشدهٔ دیگری را «مرتب» یا برگردان نکن.
- با `ask_user_question` توقف نکن؛ تصمیم معقول بگیر و یک خط در گزارش بنویس.

## ۱) مسئله (ریشهٔ دقیق)

در `add_tab_kind_full_opt` (`src/main.rs` حدود خط ۹۰۴۶، از تغییرات کامیت‌نشدهٔ امروز) برای هر WebView صفحهٔ پیش‌نمایش این گذاشته شده:

```rust
webkit2gtk::SettingsExt::set_hardware_acceleration_policy(
    &settings, webkit2gtk::HardwareAccelerationPolicy::Never);
```

طبق سورس WebKitGTK (`webkit_settings_set_hardware_acceleration_policy`) مقدار `Never` هم‌زمان چهار چیز را خاموش می‌کند:
`hardwareAccelerationEnabled(false)`، `acceleratedCompositingEnabled(false)`، `forceCompositingMode(false)` و **`threadedScrollingEnabled(false)`**. یعنی هر صفحهٔ مرورگر هرمس روی CPU و تک‌رشته نقاشی می‌شود و اسکرول هم روی رشتهٔ اصلی است. اندازه‌گیری روی `alborzprize.ir/n/index.html` (اسکرول ۳ ثانیه‌ای، هدلس روی همین ماشین): WebKitGTK ۳۱ تا ۵۶ فریم با ۳۰ فریم بالای ۳۳ms، کروم ۵۹.۹ فریم ثابت با صفر فریم کند.

اما این `Never` بی‌دلیل نبود: در پنجرهٔ جدای مرورگر، نوار chrome یک WebView تمام‌ارتفاع است که HTML پنل‌ها/شیت‌ها را روی صفحهٔ زندهٔ WebView می‌کشد. با شتاب روشن، صفحه در سطح GL جداگانهٔ خودش رندر می‌شود که بالای محتوای نقاشی‌شدهٔ GTK می‌نشیند، پس HTML نوار/پنل‌ها بریده می‌شد. در پنجرهٔ داک‌شده این اتفاق نمی‌افتد چون هنگام باز بودن HTML overlay، JS مقدار `pv_overlay` را می‌فرستد و `set_overlay` → `sync_content` صفحهٔ GTK را پنهان می‌کند. در پنجرهٔ جدا عامدانه `pv_overlay` فرستاده نمی‌شد و در `sync_content` هم شرط `(s.undocked || !s.overlay)` باعث می‌شد صفحه هرگز پنهان نشود.

**طراحی (تغییرش نده):** شتاب به‌صورت پیش‌فرض برمی‌گردد، و برای اینکه سطح صفحه هیچ‌وقت روی HTML نوار/پنل کشیده نشود، قاعدهٔ «صفحهٔ GTK تا وقتی HTML overlay باز است unmapped» به پنجرهٔ جدا هم تعمیم پیدا می‌کند — همان رفتاری که پنجرهٔ داک‌شده از قبل دارد. هندسهٔ WebView نوار (تمام‌ارتفاع) و `pv_chrome_h` / `apply_detached_chrome_input` دست نمی‌خورند؛ هرچه از تسک قبلی در `detached_chrome_bounds` / `detached_chrome_rect` / `apply_detached_chrome_input` است همان می‌ماند.

## ۲) تغییرات دقیق

### الف) `src/main.rs` — تابع خالص تصمیم + گیت کردن ساخت تب

۱. بلافاصله بعد از `fn detached_chrome_rect(...)` (حدود خط ۲۰۸) این تابع خالص را اضافه کن:

```rust
/// WebKitGTK's accelerated compositing (and threaded scrolling) is on for Hermes Browser
/// pages by default; only an explicit opt-out — Settings → «شتاب سخت‌افزاری صفحه‌ها»
/// (`pvAccel: false`) or HERMES_LITE_PV_NO_ACCEL set in the environment — forces the
/// non-composited Cairo path.
fn preview_no_accel(cfg: &Value, env_flag: bool) -> bool {
    env_flag || cfg["pvAccel"].as_bool() == Some(false)
}
```

۲. در `add_tab_kind_full_opt` بلوک فعلی (کامنت «Keep page tabs on WebKitGTK's non-composited (Cairo) path…» + `if let Some(settings) … Never`) را با این عوض کن:

```rust
        let wv = pv.webview();
        // Page tabs keep WebKitGTK's accelerated compositing + threaded scrolling by default;
        // only the explicit opt-out (preview_no_accel) forces the non-composited path.
        if preview_no_accel(&load_config(), std::env::var_os("HERMES_LITE_PV_NO_ACCEL").is_some()) {
            if let Some(settings) = webkit2gtk::WebViewExt::settings(&wv) {
                webkit2gtk::SettingsExt::set_hardware_acceleration_policy(
                    &settings,
                    webkit2gtk::HardwareAccelerationPolicy::Never,
                );
            }
        }
        apply_proxy_with_bypass(&wv);
```

(خط `apply_proxy_with_bypass(&wv);` بعدی همان است؛ دست نزن.)

### ب) `src/main.rs` — پنهان کردن صفحهٔ GTK هنگام باز بودن HTML overlay در پنجرهٔ جدا

در `fn sync_content(&self)` (حدود خط ۸۱۱۹) این خط:

```rust
                t.kind == "web" && !u.is_empty() && u.as_str() != "about:blank" && (s.undocked || !s.overlay)
```

را عوض کن به:

```rust
                // An HTML overlay/panel is drawn in the chrome (or chat) webview above the page.
                // An accelerated page webview renders into its own native GL surface, which sits
                // above GTK-painted content, so the page must be unmapped while any overlay is
                // open — in the detached browser window too. (`s.undocked ||` used to bypass this,
                // which let accelerated pages paint over the detached window's chrome panels.)
                t.kind == "web" && !u.is_empty() && u.as_str() != "about:blank" && !s.overlay
```

هیچ چیز دیگری در `sync_content` یا `set_overlay` را عوض نکن.

### ج) `ui/app.js` — `syncOverlay()` باید از پنجرهٔ جدا هم `pv_overlay` بفرستد

این تابع (حدود خط ۶۳۴۴):

```js
  function syncOverlay() {
    const want = wantPvOverlay();
    if (!browserWin() && want !== pvOverlaySent) {
      pvOverlaySent = want;
      send({ cmd: 'pv_overlay', over: want });
    }
    syncDetachedHeight();
  }
```

را عوض کن به:

```js
  function syncOverlay() {
    const want = wantPvOverlay();
    // Both windows: Rust unmaps the page host while an HTML overlay/panel is open, so an
    // accelerated page surface never paints over the chrome webview's HTML.
    if (want !== pvOverlaySent) {
      pvOverlaySent = want;
      send({ cmd: 'pv_overlay', over: want });
    }
    syncDetachedHeight();
  }
```

### د) تنظیم کاربر: یک ردیف در Settings

`ui/index.html` — داخل `<div class="set-pane" id="set-pane-chats" hidden>` بعد از آخرین `</section>` (گروه «Startup &amp; session»، بلافاصله قبل از `</div>` پایانی `set-pane-chats`) این گروه را اضافه کن (بدون هیچ CSS تازه؛ همان کلاس‌های موجود):

```html
                <section class="set-group">
                  <h3 class="set-group-title" data-i18n="grpHermesBrowser">Hermes Browser</h3>
                  <div class="set-card">
                    <label class="set-row">
                      <span data-i18n="pvAccelSetting">Hardware acceleration for pages</span>
                      <input id="set-pv-accel" type="checkbox">
                    </label>
                  </div>
                </section>
```

`ui/app.js`:
1. در `config = Object.assign({ … default: … }, data.config || {})` (حدود خط ۴۶۳۹) پیش‌فرض تازه را اضافه کن: بعد از `showBookmarksBar: false` مقدار `pvAccel: true` (یعنی `… showBookmarksBar: false, pvAccel: true }`).
2. در `applyConfig` (حدود خط ۴۱۱۴)، بعد از `$('#set-saved-tabs').checked = config.savedSession !== false;` این خط را اضافه کن:
   ```js
       $('#set-pv-accel').checked = config.pvAccel !== false;
   ```
3. بعد از بلاک `$('#set-saved-tabs').onchange = (e) => { … };` (حدود خط ۸۴۴۴):
   ```js
     $('#set-pv-accel').onchange = (e) => {
       config.pvAccel = e.target.checked;
       saveConfig();
     };
   ```
4. دو کلید تازه را به هر دو دیکشنری `I18N.en` و `I18N.fa` اضافه کن (کنار خط `proxyHint:` هر کدام، حدود خط ۱۷۱ انگلیسی و ۳۳۹ فارسی):
   - انگلیسی: `grpHermesBrowser: 'Hermes Browser', pvAccelSetting: 'Hardware acceleration for pages',`
   - فارسی: `grpHermesBrowser: 'مرورگر هرمس', pvAccelSetting: 'شتاب سخت‌افزاری صفحه‌ها',`

نکتهٔ رفتاری (طبیعی است، باگ نیست): مقدار این تنظیم موقع ساخت WebView خوانده می‌شود، پس روی تب‌هایی که **بعد از** ذخیرهٔ تنظیم باز می‌شوند اثر می‌گذارد؛ نه لازم است و نه باید تب‌های موجود را بازسازی کنی.

### ه) `tests/browser-window.js` — قرارداد تازه

این فایل از تسک قبلی است ولی همین قرارداد را عوض می‌کنیم، پس باید به‌روزش کنی. بلوک زیر (کامنت `// Page WebViews must stay off the accelerated-compositing path…` تا آخرین `assert(pageWvBlock.includes('HardwareAccelerationPolicy::Never'), …)`) را حذف و جایش این را بگذار (و `appJs`/`indexHtml` را همان‌جا از `ui/app.js` و `ui/index.html` بخوان):

```js
// Page WebViews keep WebKitGTK's accelerated-compositing default; only the explicit opt-out
// (config.pvAccel === false, or HERMES_LITE_PV_NO_ACCEL) forces the non-composited path.
const addIdx = mainRs.indexOf('fn add_tab_kind_full_opt(');
assert(addIdx >= 0, 'add_tab_kind_full_opt exists');
const pageWvIdx = mainRs.indexOf('let wv = pv.webview();', addIdx);
assert(pageWvIdx >= 0, 'page webview creation exists');
const pageWvBlock = mainRs.slice(pageWvIdx, pageWvIdx + 1400);
assert(pageWvBlock.includes('preview_no_accel('), 'Never policy is gated by preview_no_accel');
assert(/if\s+preview_no_accel\(/.test(pageWvBlock), 'acceleration is the default; Never only under opt-out');
assert(mainRs.includes('"pvAccel"'), 'preview_no_accel reads config pvAccel');
assert(mainRs.includes('HERMES_LITE_PV_NO_ACCEL'), 'env opt-out exists');

// The page host must be unmapped while an HTML overlay/panel is open — in the detached
// window too — so an accelerated page surface never paints over the chrome's HTML.
const syncIdx = mainRs.indexOf('fn sync_content(');
assert(syncIdx >= 0, 'sync_content exists');
const syncBody = mainRs.slice(syncIdx, mainRs.indexOf('\n    fn set_overlay(', syncIdx));
assert(!syncBody.includes('s.undocked || !s.overlay'), 'no undocked bypass in the overlay predicate');
assert(/&& !s\.overlay\b/.test(syncBody), 'page host hidden while an overlay is open');

const appJs = fs.readFileSync(path.join(root, 'ui', 'app.js'), 'utf8');
const indexHtml = fs.readFileSync(path.join(root, 'ui', 'index.html'), 'utf8');
const socIdx = appJs.indexOf('function syncOverlay(');
assert(socIdx >= 0, 'syncOverlay exists');
const socBody = appJs.slice(socIdx, socIdx + 420);
assert(!socBody.includes('!browserWin()'), 'pv_overlay is sent from the detached window too');
assert(socBody.includes("send({ cmd: 'pv_overlay', over: want })"), 'pv_overlay still sent');
assert(indexHtml.includes('id="set-pv-accel"'), 'settings row for page acceleration exists');
assert(indexHtml.includes('data-i18n="pvAccelSetting"'), 'settings row label is translated');
assert(appJs.includes("$('#set-pv-accel').checked = config.pvAccel !== false;"), 'applyConfig fills the setting');
assert(/pvAccel:\s*true/.test(appJs), 'default is accelerated');
```

بقیهٔ همین فایل (assertions هندسهٔ نوار/پنل و بخش CSS) دست نمی‌خورد.

### و) تست واحد Rust

در `mod tests` (انتها، حدود خط ۱۱۶۱۰) تست تازه اضافه کن:

```rust
    #[test]
    fn preview_no_accel_defaults_to_accelerated() {
        assert!(!preview_no_accel(&json!({}), false));
        assert!(!preview_no_accel(&json!({"pvAccel": true}), false));
        assert!(preview_no_accel(&json!({"pvAccel": false}), false));
        assert!(preview_no_accel(&json!({"pvAccel": true}), true));
        assert!(preview_no_accel(&json!({}), true));
    }
```

## ۳) پذیرش (خروجی خام را در گزارش بیاور)

۱. `node tests/browser-window.js` → آخرین خط باید `browser-window ok` باشد.
۲. بیلد و تست‌های Rust با همان env همیشگی سالور:

```bash
cd /data/Codes/hermes-lite && \
PKG_CONFIG_SYSROOT_DIR=/data/opt/gtk-sysroot \
PKG_CONFIG_PATH=/data/opt/gtk-sysroot/usr/lib/x86_64-linux-gnu/pkgconfig:/data/opt/gtk-sysroot/usr/share/pkgconfig \
LIBRARY_PATH=/data/opt/gtk-sysroot/usr/lib/x86_64-linux-gnu \
cargo test --release 2>&1 | tail -25
```

باید `preview_no_accel_defaults_to_accelerated ... ok` و در پایان `test result: ok` بیاید، و `cargo build --release` با همان env سبز باشد. **نصب نکن** (`~/.local/bin/hermes-lite` دست نمی‌خورد).
۳. `node tests/panels.js`، `node tests/pip.js`، `node tests/color.js` هم باید مثل قبل ok بمانند.
   `node tests/check.js` **از قبل از این تغییر** قرمز است (assertion مارک‌داون) — رفعش خارج از دامنه است، دنبالش نگرد.
۴. `git status --short` را نشان بده: فقط همان فایل‌ها (`src/main.rs`، `ui/app.js`، `ui/index.html`، `tests/browser-window.js`) باید نسبت به قبل عوض شده باشند.

## ۴) گزارش پایانی

کوتاه، فارسی: فایل‌های تغییرکرده با شماره‌خط، خروجی خام `node tests/browser-window.js`، خط `test result:` و نام تست تازه، و هر تصمیمی که خودت گرفتی (یک خط).
