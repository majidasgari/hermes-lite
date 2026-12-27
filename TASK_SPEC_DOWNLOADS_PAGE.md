# TASK_SPEC_DOWNLOADS_PAGE.md — صفحهٔ دانلود به سبک Chrome Download history

> **قبل از هر کاری، `README.md` ریشه را کامل بخوان — این قاعده برای هر پیام این نشست است، نه فقط پیام اول.**
> این ریپو `AGENTS.md` ندارد. ریپو: `/data/Codes/hermes-lite`، شاخهٔ `main`، HEAD = `24222fc`.

## ۰) وضعیت درخت و ممنوعیت‌ها

درخت تغییرات کامیت‌نشدهٔ تسک‌های قبلی را دارد که باید سر جایشان بمانند (از جمله `.pd-dir` و `dlFolder` قبلی). یک نشست dsh همزمان **فقط** روی `src/main.rs` کار می‌کند — به آن فایل دست نزن و `cargo build` نزن.

ممنوع:
- **کامیت نکن، تگ نزن، پوش نکن، نصب/ری‌استارت نکن، `cargo build` نزن.**
- به `src/main.rs`، `scripts/install.sh`، `README.md`، `tests/*.js`های دیگر (به‌جز `tests/downloads-panel.js`) و دیگر `TASK_SPEC_*.md`ها دست نزن.
- هیچ تغییر کامیت‌نشدهٔ دیگری را مرتب/برنگردان.
- با `ask_user_question` توقف نکن؛ تصمیم معقول بگیر و یک خط در گزارش بنویس.
- **فقط این فایل‌ها را تغییر بده:** `ui/index.html`، `ui/app.css`، `ui/app.js`، `tests/downloads-panel.js`، و همین اسپک را دست نزن.

## ۱) هدف

پنل دانلودها (`#pv-downloads`) باید شبیه صفحهٔ «Download history» کروم شود (اسکرین‌شات مرجع کاربر):
- نوار بالا: عنوان «دانلودها»، کادر جستجوی قرصی با آیکون ذره‌بین («جستجو در تاریخچهٔ دانلود»)، دکمهٔ متنی «پاک کردن همه»، و × بستن.
- لیست گروه‌بندی‌شده بر اساس روز (`۱۴ آذر ۱۴۰۵` برای فارسی، `December 26, 2026` برای انگلیسی).
- هر ردیف یک کارت با: کاشی رنگی نوع فایل (۳۸×۳۸، گوشه‌گرد، متن سفید مثل `PDF`/`ZIP`/`XLS`/`IMG`/`FILE`)، نام فایل (لینک آبیِ زیرخط‌دار برای آیتم‌های `done`؛ کلیک = باز کردن فایل)، خط `meta` (حجم · وضعیت)، خط پوشه `.pd-dir` (از قبل هست)، نوار پیشرفت برای `active`، و سمت انتها سه دکمهٔ آیکونی: زنجیر (کپی پیوند)، پوشه (باز کردن پوشه)، × (لغو برای active / حذف برای بقیه).
- جستجو زنده روی filename + url + folder (بدون حساسیت به حروف بزرگ/کوچک). بی‌نتیجه → پیام «دانلودی با این عبارت پیدا نشد».
- ریل کنار (`#pd-rail`) و شمارندهٔ `#pd-count` حذف می‌شوند؛ ستون محتوای وسط‌چین با عرض حداکثر 760px.

## ۲) قرارداد بسته

### الف) `ui/index.html` — بلوک `#pv-downloads` (حدود خطوط ۲۳۹–۲۵۷)

کل محتوای داخل `<div id="pv-downloads" hidden>` را با این جایگزین کن (idها را حفظ کن؛ `#pd-rail`، `#pd-clear-nav`، `#pd-count` دیگر نباید باشند):

```html
  <div id="pv-downloads" hidden>
    <div id="pd-main">
      <div id="pd-head">
        <span id="pd-heading" data-i18n="downloadsTitle">Downloads</span>
        <div id="pd-search-wrap">
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><circle cx="7" cy="7" r="4.6"/><path d="M10.6 10.6L14 14"/></svg>
          <input id="pd-search" type="text" dir="auto" autocomplete="off" spellcheck="false" data-i18n-ph="dlSearchPh" placeholder="Search download history">
        </div>
        <button id="pd-clear-btn" class="pd-textbtn" data-i18n="dlClearAll">Clear all</button>
        <button id="pd-close" title="Close" data-i18n-title="close">×</button>
      </div>
      <div id="pd-list"></div>
    </div>
  </div>
```

### ب) `ui/app.css`

۱. در دو لیست مشترک دکمه‌های آیکونی (حدود خطوط ۲۰۰۵ و ۲۰۱۴) فقط `#pd-clear-btn` را از هر دو لیست حذف کن (`#pd-close` بماند).

۲. بلوک CSS دانلودها را از `#pv-downloads { flex-direction: row; }` تا `.pd-act:hover { background: var(--hover); }` (حدود خطوط ۲۲۶۴–۲۲۹۶) کامل با این جایگزین کن:

```css
#pv-downloads { flex-direction: row; }
#pd-main { flex: 1; min-width: 0; width: 100%; max-width: 760px; margin-inline: auto; display: flex; flex-direction: column; }
#pd-head { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; padding: 14px 16px 8px; }
#pd-heading { order: 1; font-size: 16px; font-weight: 600; color: var(--text); }
#pd-search-wrap {
  order: 2; flex: 1 1 220px; min-width: 160px; display: flex; align-items: center; gap: 6px;
  height: 32px; padding: 0 10px; border: 1px solid var(--border); border-radius: 999px;
  background: var(--input-bg, var(--btn)); color: var(--muted);
}
#pd-search-wrap:focus-within { border-color: var(--accent, #1a73e8); }
#pd-search { flex: 1; min-width: 0; border: 0; outline: 0; background: transparent; color: var(--text); font: inherit; font-size: 12.5px; }
#pd-search::placeholder { color: var(--muted); opacity: .7; }
#pd-clear-btn.pd-textbtn {
  order: 3; flex: 0 0 auto; border: 0; border-radius: 999px; padding: 5px 12px; font: inherit; font-size: 11.5px;
  background: var(--btn); color: var(--text); cursor: pointer;
}
#pd-clear-btn:hover { background: var(--hover); }
#pd-close { order: 4; }
#pd-list { flex: 1; min-height: 0; overflow-y: auto; padding: 4px 16px 16px; display: flex; flex-direction: column; gap: 8px; }
.pd-date { font-size: 11.5px; font-weight: 600; color: var(--muted); padding: 8px 2px 0; }
.pd-card {
  display: flex; align-items: center; gap: 12px; min-width: 0;
  border: 1px solid var(--border); border-radius: 12px; padding: 10px 12px;
  background: var(--card);
}
.pd-tile {
  width: 38px; height: 38px; border-radius: 8px; flex: 0 0 auto;
  display: flex; align-items: center; justify-content: center;
  color: #fff; font-size: 9.5px; font-weight: 700; letter-spacing: .3px; direction: ltr;
  background: var(--muted);
}
.pd-info { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.pd-name {
  font-size: 12.5px; font-weight: 500; color: var(--text);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis; unicode-bidi: plaintext;
  text-align: start;
}
button.pd-name {
  border: 0; padding: 0; background: none; font: inherit; font-size: 12.5px; font-weight: 500;
  color: var(--accent, #1a73e8); text-decoration: underline; cursor: pointer;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis; unicode-bidi: plaintext;
  text-align: start; max-width: 100%;
}
.pd-meta { font-size: 11px; color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.pd-dir {
  font-size: 11px; color: var(--muted);
  direction: ltr; text-align: left;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.pd-bar { height: 4px; border-radius: 2px; background: var(--hover); overflow: hidden; margin-top: 2px; }
.pd-fill { height: 100%; background: var(--accent, #1a73e8); border-radius: 2px; transition: width .2s ease; }
.pd-acts { display: flex; align-items: center; gap: 2px; flex: 0 0 auto; }
.pd-iconbtn {
  width: 28px; height: 28px; padding: 0; border: 0; border-radius: 8px;
  background: transparent; color: var(--muted); cursor: pointer;
  display: inline-flex; align-items: center; justify-content: center; flex: 0 0 auto;
}
.pd-iconbtn:hover { background: var(--hover); color: var(--text); }
```

(بقیهٔ ارجاع‌های `#pv-downloads` در لیست‌های مشترک/`data-window`/`pv-fill` را دست نزن. هیچ قاعدهٔ `#pd-rail` یا `.pd-act` یا `.wide` مربوط به دانلودها نباید باقی بماند.)

### ج) `ui/app.js`

۱. i18n — در هر دو دیکشنری `I18N.en` (حدود خط ۶۳) و `I18N.fa` (حدود خط ۲۳۲) این کلیدهای تازه را اضافه کن (کنار بقیهٔ `dl*`):
   - en: `dlSearchPh: 'Search download history'`, `dlClearAll: 'Clear all'`, `dlCopyLink: 'Copy link'`, `dlNoMatch: 'No matching downloads'`
   - fa: `dlSearchPh: 'جستجو در تاریخچهٔ دانلود'`, `dlClearAll: 'پاک کردن همه'`, `dlCopyLink: 'کپی پیوند'`, `dlNoMatch: 'دانلودی با این عبارت پیدا نشد'`
   - `dlShowFolder` همان `'Open folder'` / `'باز کردن پوشه'` فعلی بماند.

۲. در بلوک «Downloads panel (Ctrl+J)» (حدود خط ۷۳۰۷):
   - `let pvDlItems = [];` را نگه دار و `let pvDlQuery = '';` اضافه کن؛ `dlFolder` فعلی را نگه دار.
   - این کمک‌تابع‌ها را اضافه کن (نام‌ها آزاد است، رفتار مهم است):

```js
  function dlTile(name) {
    const low = String(name || '').toLowerCase();
    const dot = low.lastIndexOf('.');
    const ext = dot > 0 ? low.slice(dot + 1) : '';
    const map = {
      pdf: ['PDF', '#d93025'],
      zip: ['ZIP', '#f9ab00'], rar: ['RAR', '#f9ab00'], '7z': ['7Z', '#f9ab00'], tar: ['TAR', '#f9ab00'], gz: ['GZ', '#f9ab00'], tgz: ['TGZ', '#f9ab00'], bz2: ['BZ2', '#f9ab00'],
      xls: ['XLS', '#188038'], xlsx: ['XLS', '#188038'], csv: ['CSV', '#188038'],
      doc: ['DOC', '#1a73e8'], docx: ['DOC', '#1a73e8'], rtf: ['DOC', '#1a73e8'],
      ppt: ['PPT', '#e37400'], pptx: ['PPT', '#e37400'],
      png: ['IMG', '#9334e6'], jpg: ['IMG', '#9334e6'], jpeg: ['IMG', '#9334e6'], gif: ['IMG', '#9334e6'], webp: ['IMG', '#9334e6'], svg: ['IMG', '#9334e6'],
      mp3: ['AUD', '#12b5cb'], wav: ['AUD', '#12b5cb'], flac: ['AUD', '#12b5cb'], ogg: ['AUD', '#12b5cb'],
      mp4: ['VID', '#a142f4'], mkv: ['VID', '#a142f4'], webm: ['VID', '#a142f4'], mov: ['VID', '#a142f4'],
      txt: ['TXT', '#5f6368'], md: ['MD', '#5f6368'], json: ['JSON', '#5f6368'],
    };
    return map[ext] || ['FILE', 'var(--muted)'];
  }
  function dlDayKey(ts) {
    const dt = new Date((Number(ts) || 0) * 1000);
    return dt.getFullYear() + '-' + (dt.getMonth() + 1) + '-' + dt.getDate();
  }
  function dlDayLabel(ts) {
    const dt = new Date((Number(ts) || 0) * 1000);
    const loc = lang === 'fa' ? 'fa-IR-u-ca-persian' : 'en-US';
    try {
      return new Intl.DateTimeFormat(loc, { day: 'numeric', month: 'long', year: 'numeric' }).format(dt);
    } catch (e) {
      return dt.toLocaleDateString();
    }
  }
  function dlIconBtn(act, title, svg) {
    const b = el('button', 'pd-iconbtn');
    b.dataset.act = act;
    b.title = title;
    b.setAttribute('aria-label', title);
    b.innerHTML = svg;
    return b;
  }
```

   - `renderDownloadsPanel()` را کامل بازنویسی کن:
     - `$('#pd-count').textContent = ...` را حذف کن (دیگر وجود ندارد).
     - فیلتر با `pvDlQuery` روی `[d.filename, d.url, dlFolder(d.path)].join('\n').toLowerCase()`.
     - اگر `pvDlItems` خالی بود → `.pb-empty` با `t('downloadsEmpty')`؛ اگر فیلتر خالی شد → `.pb-empty` با `t('dlNoMatch')`.
     - گروه‌بندی: روی آیتم‌های فیلترشده به ترتیب (همان ترتیب آرایه، جدیدترین اول)، وقتی `dlDayKey(d.ts)` عوض شد یک `<div class="pd-date">` با `dlDayLabel(d.ts)` قبل از کارت‌ها اضافه کن.
     - کارت: `<div class="pd-card">` با سه فرزند به ترتیب `tile` (`.pd-tile` متن+رنگ از `dlTile(d.filename || d.url || '')`، رنگ با `tile.style.background = color`) + `.pd-info` + `.pd-acts`.
     - داخل `.pd-info`:
       - نام: اگر `st === 'done' && d.path` → `<button class="pd-name">` با متن `d.filename || d.url || 'download'` و `onclick = () => send({ cmd: 'pv_download_open', path: d.path })`؛ وگرنه `<div class="pd-name">`. روی هر دو `nm.dir = 'auto'`.
       - `.pd-meta` با همان منطق قبلی:
         `active`: `d.total > 0 ? fmtBytes(d.received) + ' / ' + fmtBytes(d.total) : fmtBytes(d.received) + ' · ' + t('dlActive')`؛
         `done`: `(d.total > 0 ? fmtBytes(d.total) + ' · ' : '') + t('dlDone')`؛
         `cancelled`: `t('dlCancelled')`؛
         بقیه: `t('dlFailed') + (d.error ? ': ' + d.error : '')`.
       - اگر `folder = dlFolder(d.path)` ناتهی: `<div class="pd-dir">` با `dir = 'ltr'` و `title = folder` (مثل قبل).
       - اگر `st === 'active'`: `.pd-bar` با `.pd-fill` و عرض `Math.max(4, Math.min(100, Math.round((Number(d.progress) || 0) * 100))) + '%'` — **داخل `.pd-info`** آخرین فرزند.
     - `.pd-acts` با سه دکمهٔ آیکونی (`dlIconBtn`) به این ترتیب:
       1. اگر `d.url` بود: `link` با عنوان `t('dlCopyLink')`، آیکون زنجیر (SVG ۱۵×۱۵: دو حلقهٔ زنجیر ساده با `stroke="currentColor" fill="none"`)، `onclick = () => send({ cmd: 'copy', text: d.url })`.
       2. اگر `folder` بود: `folder` با عنوان `t('dlShowFolder')`، آیکون پوشه (SVG ۱۶×۱۶ مثل آیکون پوشهٔ پروژه‌ها)، `onclick = () => send({ cmd: 'pv_download_folder', path: d.path })`.
       3. همیشه: اگر `st === 'active'` → `cancel` با عنوان `t('dlCancel')` و `onclick = () => send({ cmd: 'pv_download_cancel', id: d.id })`؛ وگرنه `remove` با عنوان `t('dlRemove')` و `onclick = () => send({ cmd: 'pv_download_remove', id: d.id })`. آیکون هر دو × (SVG سادهٔ ضربدر با `stroke="currentColor"`).
     - ترتیب `card.append(tile, info, acts)`.
   - `openDownloadsPanel()`/`closeDownloadsPanel()`/`__pvDownloads` مثل قبل بمانند (فقط `renderDownloadsPanel` باید `pvDlQuery` را نگه دارد؛ وقتی پنل باز است و دادهٔ تازه می‌رسد، جستجو حفظ شود).
   - اتصال‌ها را عوض کن: `$('#pd-clear-nav')` را حذف کن؛ به‌جایش:
     ```js
     const dlSearch = $('#pd-search');
     if (dlSearch) dlSearch.addEventListener('input', () => { pvDlQuery = dlSearch.value; renderDownloadsPanel(); });
     $('#pd-clear-btn').onclick = () => send({ cmd: 'pv_download_clear' });
     ```
     و بلوک `ResizeObserver` مربوط به `#pv-downloads` (کلاس `wide`) را کامل حذف کن.

### د) `tests/downloads-panel.js`

تست را با DOM تازه همخوان و کامل‌تر کن (همان هارنس Chrome headless):
- آیتم‌ها: (۱) `{id:1, filename:'archive.pdf', url:'https://example.com/archive.pdf', path:'/home/maxv/Takeout/archive.pdf', total:10, received:10, progress:1, state:'done', ts:1798312437}`، (۲) `{id:2, filename:'big.bin', url:'https://example.com/big.bin', path:'', total:0, received:0, progress:0, state:'active', ts:1798312437}`، (۳) `{id:3, filename:'data.xlsx', url:'https://example.com/data.xlsx', path:'', total:5, received:5, progress:1, state:'done', ts:1798226037}` (روز قبل).
- assertها:
  - `#pd-list .pd-card` = ۳؛ `.pd-date` = ۲ (گروه‌بندی روز)؛ متن هر دو ناتهی.
  - `.pd-tile` کارت اول `PDF`، کارت سوم `XLS`.
  - کارت اول: `button.pd-name` وجود دارد و کلیکش `pv_download_open` با `path` می‌فرستد؛ `.pd-dir` متن `/home/maxv/Takeout` و `dir === 'ltr'`؛ دکمهٔ `[data-act="folder"]` → `pv_download_folder` با همان `path`؛ دکمهٔ `[data-act="link"]` → `copy` با `text` = url؛ دکمهٔ `[data-act="remove"]` → `pv_download_remove` با `id:1`.
  - کارت دوم (active): `[data-act="cancel"]` → `pv_download_cancel` با `id:2`؛ `[data-act="remove"]` ندارد؛ `.pd-dir` ندارد.
  - جستجو: `#pd-search.value = 'archive'` + `dispatchEvent(new Event('input', {bubbles:true}))` → ۱ کارت؛ مقدار `'zzz'` → `.pb-empty` با متن no-match و ۰ کارت؛ مقدار `''` → دوباره ۳ کارت.
  - `#pd-clear-btn` کلیک → `pv_download_clear`.
  - `#pd-rail` و `#pd-count` و `#pd-clear-nav` در DOM نیستند.
- `node tests/downloads-panel.js` باید `downloads panel ok` بدهد و با کد ۰ تمام شود. `node tests/panels.js` هم باید سبز بماند.

## ۳) پذیرش

۱. `node tests/downloads-panel.js` → کد ۰.
۲. `node tests/panels.js` → کد ۰.
۳. `cargo build --release` را اجرا نکن (نشست dsh روی `src/main.rs` کار می‌کند؛ تست‌های UI با node کافی است).
۴. `git diff --stat`: فقط `ui/index.html`، `ui/app.css`، `ui/app.js` (و `tests/downloads-panel.js`) نسبت به قبل عوض شده باشند.

## ۴) گزارش پایانی

کوتاه فارسی: چه چیزی در هر فایل عوض شد، خروجی `node`ها، و اینکه چیزی کامیت/نصب/ری‌استارت/بیلد نشده است.
