# TASK_SPEC_IMG_FULLSCREEN.md — نمایش تمام‌صفحهٔ عکس‌های چت با کلیک

> **قبل از هر کاری، `README.md` ریشه را کامل بخوان — این قاعده برای هر پیام این نشست است، نه فقط پیام اول.**
> این ریپو `AGENTS.md` ندارد. ریپو: `/data/Codes/hermes-lite`، شاخهٔ `main`، HEAD = `24222fc`.

## ۰) وضعیت درخت و ممنوعیت‌ها (خط اول قرارداد)

درخت همین حالا تغییرات کامیت‌نشدهٔ تسک‌های قبلی را دارد که باید عیناً سر جایشان بمانند:
- `src/main.rs` و `scripts/install.sh` (کار پنجرهٔ جدای مرورگر / آیکون / شتاب سخت‌افزاری)
- `ui/app.js`, `ui/app.css`, `ui/index.html` (کارهای bidi/caret و پنجرهٔ جدا)
- untracked: `TASK_SPEC_CARET_RTL.md`، `TASK_SPEC_CARET_RTL_FIX2.md`، `TASK_SPEC_PREVIEW_HW_ACCEL.md`، `TASK_SPEC_BROWSER_ICON.md`، `assets/browser-icon.png`، `tests/browser-window.js`، `tests/caret_probe/`

ممنوع:
- **کامیت نکن، تگ نزن، پوش نکن.**
- اپ واقعی را kill / نصب / ری‌استارت نکن و `~/.local/bin/hermes-lite`، `~/.local/share/applications/*` و `~/.local/share/icons/*` را دست نزن. (`cargo build --release` که فقط `target/` را می‌نویسد اشکال ندارد.)
- هیچ تغییر کامیت‌نشدهٔ دیگری را «مرتب» یا برگردان نکن و `src/main.rs`، `scripts/install.sh` و `TASK_SPEC_*.md`های دیگر را دست نزن.
- با `ask_user_question` توقف نکن؛ تصمیم معقول بگیر و یک خط در گزارش بنویس.
- **فقط این فایل‌ها را تغییر بده/بساز:** `ui/index.html`، `ui/app.css`، `ui/app.js`، و تست تازهٔ `tests/img-viewer.js`.

## ۱) مسئله

عکس‌هایی که کاربر به پیام‌هایش پیوست می‌کند در حباب پیام به صورت `.msg-img` داخل `.msg-imgs` رندر می‌شوند (`renderUserBubble` و `loadLocalImage` در `ui/app.js`، حدود خط ۱۰۵۹–۱۱۰۵) و حداکثر ۴۲۰×۳۰۰ پیکسل دیده می‌شوند؛ کلیک روی آن‌ها هیچ کاری نمی‌کند. (عکس‌های مارک‌داون دستیار هم `.md-img` هستند — `ui/markdown.js` خط ۱۴۰–۱۴۱.)

هدف: با کلیک روی هر عکس چت (`.msg-img` یا `.md-img`)، عکس تمام‌صفحهٔ پنجرهٔ اپ دیده شود؛ کلیک دوباره / Esc / دکمهٔ بستن آن را می‌بندد.

## ۲) قرارداد بسته

### الف) `ui/index.html` — یک لایهٔ تازه در انتهای `body`

بلافاصله بعد از بسته شدن `#launcher-backdrop` و **قبل از** `<script>/*__COLOR__*/</script>` این بلوک را اضافه کن (دقیقاً همین شناسه‌ها و ساختار؛ دکمهٔ بستن با همان SVG ضربدر):

```html
  <div id="img-viewer" hidden>
    <button id="img-viewer-close" type="button" title="Close" data-i18n-title="close" aria-label="Close">
      <svg width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M4 4l8 8M12 4l-8 8"/></svg>
    </button>
    <img id="img-viewer-img" alt="" draggable="false">
  </div>
```

### ب) `ui/app.css` — استایل‌ها

بلافاصله بعد از بلوک `/* images in user bubbles and assistant markdown */` (حدود خط ۱۵۶۲) این را اضافه کن:

```css
/* fullscreen image viewer (click an image in chat) */
.msg-img, .md-img { cursor: zoom-in; }
#img-viewer {
  position: fixed; inset: 0; z-index: 140;
  display: flex; align-items: center; justify-content: center;
  background: rgba(0, 0, 0, 0.93);
  padding: 16px; box-sizing: border-box;
}
#img-viewer[hidden] { display: none; }
#img-viewer-img {
  max-width: 100%; max-height: 100%;
  width: auto; height: auto;
  object-fit: contain;
  border-radius: 8px;
  background: #000;
  user-select: none; -webkit-user-drag: none;
  box-shadow: 0 18px 60px rgba(0, 0, 0, 0.55);
}
#img-viewer-close {
  position: absolute; top: 14px; inset-inline-end: 14px;
  width: 36px; height: 36px;
  display: flex; align-items: center; justify-content: center;
  border: 0; border-radius: 50%;
  background: rgba(255, 255, 255, 0.14);
  color: #fff; cursor: pointer;
}
#img-viewer-close:hover { background: rgba(255, 255, 255, 0.26); }
```

`z-index: 140` عمدی است: بالاتر از `.modal-backdrop` (۸۰)، `.ctx-menu` (۹۰)، لایه‌های مرورگر (۱۲۰/۱۲۱) و پایین‌تر از `#launcher-backdrop` (۱۵۰). عدد را عوض نکن.

### ج) `ui/app.js`

۱. **پرچم باز بودن** — کنار `syncOverlay`/`wantPvOverlay` (حدود خط ۶۳۳۵) یک متغیر سطح بالا اضافه کن:

```js
  let imgViewerShown = false;
```

۲. **توابع باز/بسته کردن** — کنار `loadLocalImage`/`hydrateImages` (حدود خط ۱۰۸۵) اضافه کن:

```js
  function openImageViewer(src, title) {
    const box = $('#img-viewer'), im = $('#img-viewer-img');
    if (!box || !im || !src) return;
    im.src = src;
    im.alt = title || '';
    box.hidden = false;
    imgViewerShown = true;
    syncOverlay();
  }

  function closeImageViewer() {
    const box = $('#img-viewer');
    if (!box || box.hidden) return;
    box.hidden = true;
    imgViewerShown = false;
    const im = $('#img-viewer-img');
    if (im) im.removeAttribute('src');
    syncOverlay();
  }
```

`syncOverlay()` در همان اسکوپ تعریف شده (declaration hoisted است)؛ باز و بسته شدن عکس‌گیر باید آن را صدا بزند چون صفحهٔ وب مرورگر یک overlay بومی GTK روی inline-end است و z-indexِ HTML رویش نقاشی نمی‌کند.

۳. **`wantPvOverlay()`** (حدود خط ۶۳۳۵) — پرچم تازه را به فهرست `||` اضافه کن (اول فهرست):

```js
    return imgViewerShown || pvSheetOpen || pvSuggestShown || pvCtxOpen || pvHistOpen || pvCredsOpen || pvDlOpen || pvBsetOpen || pvAboutOpen || pvVtabsOver || pvHibOpen || (!browserWin() && !launcherBackdrop.hidden);
```

۴. **کلیک** — یک listener جدا روی `document` (بیرون از listenerهای موجود؛ کنار listenerهای `click` انتهای فایل یا بعد از توابع بالا) اضافه کن:

```js
  document.addEventListener('click', (e) => {
    const t = e.target;
    if (!t || !t.closest) return;
    if (t.closest('#img-viewer')) { closeImageViewer(); return; }
    const im = t.closest('.msg-img, .md-img');
    if (!im) return;
    const src = im.currentSrc || im.src || '';
    if (!/^(data:image\/|https?:)/i.test(src)) return;
    e.preventDefault();
    openImageViewer(src, im.alt || im.title || '');
  });
```

قاعده‌ها:
- کلیک روی هر جای `#img-viewer` (خود عکس یا دکمهٔ × یا حاشیهٔ سیاه) آن را می‌بندد.
- عکسی که هنوز لود نشده (`src` خالی یا هنوز `.loading` بدون data URI) کاری نمی‌کند.
- `e.preventDefault()` جلوی درگ/انتخاب تصویر را می‌گیرد؛ `stopPropagation` لازم نیست.

۵. **Esc** — در همان handler سراسری `keydown` (حدود خط 8338، شاخهٔ `if (e.key === 'Escape') { … }`) در ابتدای شاخه این خط را بگذار:

```js
      if (imgViewerShown) { closeImageViewer(); }
```

بقیهٔ خط‌های همان شاخه دست نمی‌خورند (اگر عکس‌گیر باز نبوده همه مثل قبل اجرا می‌شوند؛ اگر بوده بعد از بسته شدن، بقیه هم بی‌ضرر اجرا می‌شوند).

مهم: هیچ تغییر دیگری در `app.js` نده؛ به `renderUserBubble`، `extractUserImages`، `loadLocalImage`، `historyEl` و ذخیره/بازیابی عکس‌ها دست نزن.

### د) `tests/img-viewer.js` — تست تازه (سبک `tests/panels.js`)

یک اسکریپت node با همان الگوی `tests/panels.js` (خواندن `ui/index.html`، درون‌ریزی `/*__CSS__*/` … `/*__APP__*/`، استاب `window.ipc.postMessage` به `window.__sent`، اجرا با `/usr/bin/google-chrome-stable --headless=new --no-sandbox --disable-gpu --virtual-time-budget=4000 --dump-dom` و خواندن `<pre id="test-result">`). تست باید این‌ها را assert کند:
1. `window.__boot({config:{lang:'fa'}, osTheme:'light'})` بدون خطا.
2. یک `<img class="msg-img" src="data:image/png;base64,iVBORw0KGgo=">` به `document.body` اضافه و با `MouseEvent('click', {bubbles:true})` کلیک شود → `#img-viewer.hidden === false` و `#img-viewer-img.src` برابر همان data URI باشد و `window.__sent` حداقل یک `{cmd:'pv_overlay', over:true}` داشته باشد.
3. با `document.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape'}))` → `#img-viewer.hidden === true` و `#img-viewer-img.getAttribute('src') === null`.
4. یک `<img class="md-img" src="https://example.com/a.png">` کلیک شود → دوباره باز شود، سپس کلیک روی `#img-viewer` (خودِ عکس یا backdrop) آن را ببندد.
5. یک `img.msg-img` بدون `src` کلیک شود → `#img-viewer.hidden` همان `true` بماند.
در پایان با `console.log('img viewer ok')` و `process.exit(0)`؛ در `finally` پوشهٔ موقت خودش را با `fs.rmSync(tmp, {recursive:true, force:true})` پاک کند.

## ۳) پذیرش

۱. بیلد با همان env همیشگی (تغییرات قبلی درخت هم باید کامپایل شوند):

```bash
cd /data/Codes/hermes-lite && \
PKG_CONFIG_SYSROOT_DIR=/data/opt/gtk-sysroot \
PKG_CONFIG_PATH=/data/opt/gtk-sysroot/usr/lib/x86_64-linux-gnu/pkgconfig:/data/opt/gtk-sysroot/usr/share/pkgconfig \
LIBRARY_PATH=/data/opt/gtk-sysroot/usr/lib/x86_64-linux-gnu \
cargo build --release 2>&1 | tail -20
```

باید بدون خطا تمام شود. (اگر خطای کامپایلی از کد تسک قبلی دیدی — نه از این تغییر — همان را در گزارش بنویس و دست به کدش نزن، مگر import یک‌خطی واضح که جا افتاده.)

۲. `node tests/img-viewer.js` باید سبز شود و `node tests/check.js` هم نباید رگرسیون بدهد.

۳. `strings -a target/release/hermes-lite | grep -c 'img-viewer'` باید ≥ ۱ باشد.

۴. `git status --short` فقط فایل‌های زیر را نسبت به قبل اضافه‌تر نشان بدهد: `ui/index.html`، `ui/app.css`، `ui/app.js` (هر سه از قبل modified بودند)، `tests/img-viewer.js` و `TASK_SPEC_IMG_FULLSCREEN.md` (untracked).

## ۴) گزارش پایانی

کوتاه و فارسی: چه خط‌هایی عوض شد، خروجی بیلد و دو تست و `strings`، و اینکه چیزی نصب/کامیت نشده است.
