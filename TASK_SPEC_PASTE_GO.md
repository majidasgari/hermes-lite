# تسک: دکمهٔ «چسباندن و رفتن» (Paste and go) در نوار نشانی مرورگر هرمس + حذف NoDisplay از میان‌بر مرورگر

## ممنوعیت‌ها (خط اول)

- **کامیت نکن، تگ نزن، پوش نکن.**
- `README.md` ریشه را کامل بخوان.
- فقط این فایل‌ها را تغییر بده: `ui/index.html`، `ui/app.css`، `ui/app.js`، `src/main.rs`،
  `src/qt_ffi.rs`، `qt/hermes_qt.h`، `qt/hermes_qt.cpp`، `scripts/install.sh` و فایل تازهٔ
  `tests/paste-go.js`. هیچ فایل دیگری را تغییر نده (نه `TASK_SPEC*.md`های دیگر، نه `features-log.md`،
  نه `Cargo.toml`/`Cargo.lock`).
- اگر در `git status --short` تغییر uncommitted دیدی که مربوط به این تسک نیست (کار نشست‌های دیگر)،
  دست نزن، برنگردان، `git checkout`/`reset` نزن؛ فقط بالای همین تسک کار کن.
- کد را خودسرانه «تمیزکاری» نکن؛ فقط قرارداد زیر را پیاده کن.
- در پایان بیلد بگیر: `cargo build --release` (باید بدون خطا تمام شود).

## مسئله

کاربر می‌خواهد روی نوار نشانی مرورگر هرمس (پنل پیش‌نمایش) دکمه‌ای باشد که متن کلیپ‌بورد را بردارد
و مثل زدن Enter رفتار کند (نشانی → برو؛ متن غیرنشانی → جست‌وجو با موتور انتخاب‌شده در تنظیمات).
ماکاپ این دکمه تأیید شده و پایین همین سند است؛ **CSS، شکل SVG و رفتار را عوض نکن**.

ضمناً میان‌بر `~/.local/share/applications/ac.najm.hermes-lite-browser.desktop` که
`scripts/install.sh` می‌نویسد `NoDisplay=true` دارد؛ همین باعث می‌شود KDE در دیالوگ «Open With…»
(Other Application…) مرورگر هرمس را نشان ندهد (`kopenwithdialog.cpp` سرویس‌های `noDisplay` را
رد می‌کند). آن خط باید حذف شود تا «مرورگر هرمس» در فهرست Open With سیستم‌عامل دیده شود (در منوی
برنامه‌ها هم به‌عنوان یک میان‌بر جدا ظاهر می‌شود — خواستهٔ کاربر است).

## قرارداد بسته (دقیقاً همین، چیز دیگری نه)

### ۱) `ui/index.html` — دکمه درون کپسول نوار نشانی

داخل `#pv-urlwrap` (بلوک `#pv-urlwrap` در `#pv-chrome`)، **بعد از** `<input id="pv-address" ...>` این
را اضافه کن (همین آیکون و همین id):

```html
      <button id="pv-pastego" title="Paste and go" data-i18n-title="pasteGo">
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"><rect x="3.2" y="2.6" width="9.6" height="11.4" rx="1.6"/><path d="M6 2.6v1.6h4V2.6"/><path d="M5.6 8.2h4.8M5.6 10.7h3.2"/></svg>
      </button>
```

توجه: `#pv-urlwrap` برای تب‌های files/git با `hidden` پنهان می‌شود (خط ~۷۵۵۹ در `ui/app.js`)، پس
دکمه خودبه‌خود فقط در تب‌های وب دیده می‌شود؛ منطق hide/show جداگانه اضافه نکن.

### ۲) `ui/app.css` — استایل مو‌به‌مو مطابق ماکاپ

این بلوک را (با همین اعداد) اضافه کن، نزدیک قواعد `#pv-urlwrap` / `#pv-address` (حدود خط ۲۵۵۰):

```css
/* دکمهٔ «چسباندن و رفتن» انتهای کپسول نوار نشانی */
#pv-pastego {
  position: relative; z-index: 2; flex: 0 0 auto; width: 22px; height: 22px; padding: 0;
  margin-left: auto; border: 0; border-radius: 7px; background: transparent; color: var(--muted);
  cursor: pointer; display: inline-flex; align-items: center; justify-content: center;
}
#pv-pastego:hover { background: var(--hover); color: var(--text); }
#pv-pastego[hidden] { display: none; }
#pv-urlwrap:has(#pv-pastego:not([hidden])) #pv-address { padding-right: 36px; }
```

- `#pv-pastego` را به فهرست‌های مشترک دکمه‌های ۲۶×۲۶ (خطوط ~۲۵۷۲ و ~۲۵۷۹ و ~۲۶۰۹) اضافه **نکن**؛
  سایز و رنگ مستقل همین بلوک بالا کافی است (۲۲×۲۲ داخل کپسول ۲۸px).
- `margin-left: auto` حیاتی است: هنگام تایپ `#pv-urlview` پنهان می‌شود و بدون آن دکمه به ابتدای
  کپسول می‌پرد.

### ۳) `ui/app.js` — رفتار

- در `I18N.en` کلید `pasteGo: 'Paste and go'` و در `I18N.fa` کلید `pasteGo: 'چسباندن و رفتن'` را
  اضافه کن (کنار کلیدهای دیگر نوار نشانی؛ `applyLang` از `data-i18n-title` خودش پر می‌کند).
- یک شمارندهٔ تازه در محدودهٔ همان بلوک نوار نشانی (کنار `pvHistSeq`، حدود خط ۷۷۷۷):
  `let pvClipSeq = 0;`
- **گارد mousedown** — هندلر موجود خط ~۱۲۳۹۲:

```js
  $('#pv-urlwrap').addEventListener('mousedown', (e) => {
    if (e.target.closest && e.target.closest('#pv-pastego')) return;
    const addr = $('#pv-address');
    ...
```

  بدون این خط، کلیک روی دکمه `preventDefault` می‌خورد و فوکوس به input می‌رود.
- هندلر کلیک و پاسخ IPC (کنار هندلرهای `#pv-address`، حدود خط ۱۲۴۴۰):

```js
  $('#pv-pastego').addEventListener('click', () => {
    send({ cmd: 'clipboard_text', id: ++pvClipSeq });
  });
  window.__clipboardText = (id, text) => {
    if (id !== pvClipSeq) return;
    const addr = $('#pv-address');
    const raw = String(text || '').trim();
    if (!raw) { addr.focus(); return; }
    addr.value = raw;
    setAddressView(raw);
    if (pvRunSpecial(raw)) return;            // خودش closeSuggest + blur می‌کند
    const url = omniboxUrlLike(raw) ? omniboxNormalizeUrl(raw) : pvSearchUrl(raw);
    send({ cmd: 'pv_navigate', url });
    closeSuggest();
    addr.blur();
  };
```

  این همان مسیر Enter در `keydown` (خط ~۱۲۴۲۱) است: نشانی → `omniboxNormalizeUrl`، متن غیرنشانی →
  `pvSearchUrl` (موتور از `config.searchEngine`)، و `hermes://…` از `pvRunSpecial` می‌رود.

### ۴) Rust — خواندن متن کلیپ‌بورد

- `qt/hermes_qt.h` (کنار `hq_clipboard_read_uris`):

```c
void hq_clipboard_read_text(HqStrCb cb, void *ud);
```

- `qt/hermes_qt.cpp` (زیر `hq_clipboard_read_uris`):

```cpp
void hq_clipboard_read_text(HqStrCb cb, void *ud) {
    if (!cb) return;
    if (!g_app) { cb(nullptr, ud); return; }
    auto *clip = QGuiApplication::clipboard();
    QString t = clip ? clip->text() : QString();
    QByteArray buf = t.toUtf8();
    cb(buf.isEmpty() ? nullptr : buf.constData(), ud);
}
```

- `src/qt_ffi.rs` (کنار `clipboard_read_uris`): اعلان `fn hq_clipboard_read_text(cb: HqStrCb, ud: *mut c_void);`
  در همان `extern "C"` که `hq_clipboard_read_uris` هست، و این تابع عمومی (کپی از الگوی
  `clipboard_read_image_png`):

```rust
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
```

- `src/main.rs` در همان `match` پیام‌های IPC (کنار `"copy"`، حدود خط ۹۰۳۲):

```rust
            "clipboard_text" => {
                let id = msg["id"].as_u64().unwrap_or(0);
                let text = qt_ffi::clipboard_read_text().unwrap_or_default();
                let js = format!(
                    "window.__clipboardText && window.__clipboardText({}, {})",
                    id,
                    serde_json::to_string(&text).unwrap()
                );
                eval(&js);
            }
```

  (همان `eval` که بلوک پاسخ‌ها استفاده می‌کند تا روی webview رابط اصلی اجرا شود؛ اگر در آن نقطه
  نام متغیر فرق دارد، همان الگوی `pv_history` را بگیر.)

### ۵) `scripts/install.sh` — حذف NoDisplay

در بلوک `BROWSER="..."` (حدود خط ۵۰–۶۴) خط `NoDisplay=true` را حذف کن. هیچ خط دیگری از آن فایل
عوض نشود. (میان‌بر نصب‌شدهٔ فعلی کاربر را خود عامل به‌روز می‌کند؛ تو فایل روبه‌روی `~/.local` را
دست نزن.)

### ۶) `tests/paste-go.js` — تست بدون گرافیک

همان شکل `tests/omnibox.js` (خواندن `ui/index.html`+`ui/app.css`+`ui/app.js` و inline کردن، stub
`window.ipc.postMessage` در `window.__sent`، اجرا با `/usr/bin/google-chrome-stable --headless=new
--dump-dom --virtual-time-budget=4000`, خواندن JSON از `<pre id="test-result">`). این ادعاها را
داشته باش:

1. `#pv-pastego` وجود دارد، داخل `#pv-urlwrap` و بعد از `#pv-address` است، و `title` آن پس از
   `__boot({config:{lang:'fa'}})` برابر «چسباندن و رفتن» و در `lang:'en'` برابر «Paste and go» است.
2. با `__previewState({open:true, width:672, active:0, tabs:[{id:1, kind:'web', url:'https://example.com', title:'ex', active:true}]})`
   و `getComputedStyle(#pv-pastego)`: `width`=۲۲px، `height`=۲۲px، `display`=flex؛ و
   `getComputedStyle(#pv-address).paddingRight`=۳۶px.
3. کلیک روی `#pv-pastego` (`.click()`) یک پیام `{cmd:'clipboard_text', id}` در `window.__sent`
   می‌گذارد؛ `id` را از پیام بردار و `window.__clipboardText(id, 'https://example.org/x')`
   را صدا بزن → پیام `pv_navigate` با `url` برابر خروجی `omniboxNormalizeUrl('https://example.org/x')`
   (و `#pv-address.value` هم همان متن چسبانده‌شده باشد).
4. `window.__clipboardText(id2, 'قیمت دلار')` → `pv_navigate` با `url`ی که با پایهٔ موتور جست‌وجوی
   `config.searchEngine` شروع می‌شود و شامل `%D9%82%DB%8C%D9%85%D8%AA` است.
5. `window.__clipboardText(id3, '   ')` → هیچ `pv_navigate` تازه‌ای اضافه نمی‌شود.
6. `window.__clipboardText(id4, 'hermes://settings')` → `pv_settings_tab` فرستاده می‌شود و
   `pv_navigate` نمی‌آید.
7. پاسخ با `id` کهنه (مثلاً `id1`) بعد از یک کلیک تازه، `pv_navigate` نمی‌سازد.

## پذیرش

```bash
cd /data/Codes/hermes-lite
cargo build --release
node tests/paste-go.js
node tests/omnibox.js
node tests/panels.js
```

هر چهار دستور باید سبز باشند (خروجی ۰ و `all checks passed` در تست‌های node). تست‌های node
`omnibox.js` و `panels.js` نباید رگرس کنند.

## گزارش پایانی

- فایل‌های تغییرکرده با `git diff --stat`.
- خروجی خط آخر هر چهار دستور پذیرش.
- اگر جایی مجبور شدی از این قرارداد انحراف داشته باشی، دقیق بنویس کجا و چرا.
