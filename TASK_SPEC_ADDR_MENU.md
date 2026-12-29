# تسک: منوی راست‌کلیک نوار نشانی مرورگر هرمس، کروم‌مانند

## ممنوعیت‌ها (خط اول)

- **کامیت نکن، تگ نزن، پوش نکن.**
- `README.md` ریشه را کامل بخوان.
- کار تسک قبلی در همین درخت uncommitted است: تغییرات `ui/index.html`، `ui/app.css`، `ui/app.js` (دکمهٔ
  `#pv-pastego`، `pvClipSeq`، `window.__clipboardText`، کلید i18n `pasteGo`)، `src/main.rs`
  (`clipboard_text`)، `src/qt_ffi.rs`، `qt/hermes_qt.*`، `scripts/install.sh`، و فایل‌های untracked
  `TASK_SPEC_PASTE_GO.md` و `tests/paste-go.js`. **دست نزن، برنگردان، `git checkout`/`reset` نزن**؛
  بالای همان کار ادامه بده (این تسک به `clipboard_text` و `window.__clipboardText` تکیه دارد).
- فقط این فایل‌ها را تغییر بده: `ui/app.js` و فایل تازهٔ `tests/addr-menu.js`. هیچ CSS/HTML/Rust لازم
  نیست؛ اگر جایی لازم شد، اول گزارش بده نه اینکه خلاف قرارداد بروی.
- در پایان تست‌های پذیرش را اجرا کن.

## مسئله

راست‌کلیک روی نوار نشانی مرورگر هرمس، منوی پیش‌فرض Qt/Chromium را نشان می‌دهد
(Undo, Redo, Cut, Copy, Paste, **Paste and match style**, Delete, Select all) که هم آیتم اضافه دارد و
هم پوستهٔ خود اپ را ندارد. کاربر همان منو را به سبک کروم می‌خواهد، فقط با آیتم‌هایی که واقعاً داریم:

```
Undo            Ctrl+Z
Redo            Ctrl+Shift+Z
─────────────
Cut             Ctrl+X     (بدون انتخاب: غیرفعال)
Copy            Ctrl+C     (بدون انتخاب: غیرفعال)
Paste           Ctrl+V
Paste and go               (بدون کلید میانبر)
Delete                     (بدون انتخاب: غیرفعال)
─────────────
Select all      Ctrl+A     (نوار خالی: غیرفعال)
```

بدون «Paste and match style»، بدون آیتم‌های مخصوص کروم (Manage search engines، AI Mode، Always show
full URLs و …).

## راه‌حل: منوی بومی موجود، نه پاپ‌اور HTML

اپ همین حالا منوی راست‌کلیک بومی خودش را دارد: `openPvNativeMenu(rect, items, opts)` در
`ui/app.js` (حدود خط ۹۱۱۹) که `{cmd:'pv_popup_menu'}` می‌فرستد و آیتم‌ها را با `label`، `kbd`،
`disabled`، `sep` می‌پذیرد و انتخاب کاربر با `window.__pvPopupPick(seq, itemId)` برمی‌گردد. منوی
راست‌کلیک صفحهٔ وب هم در Rust همین `qt_ffi::popup_menu` را صدا می‌زند. **همین مسیر را استفاده کن**؛
هیچ element/HTML جدیدی نساز و `#pv-ctx` را دست نزن.

## قرارداد بسته (دقیقاً همین)

### ۱) سرکوب منوی پیش‌فرض و ساختن منو — `ui/app.js`

شنونده روی `#pv-urlwrap` (نه فقط `#pv-address`، چون در حالت `.viewing` ورودی `pointer-events:none`
است و رویداد روی `#pv-urlview` می‌نشیند):

```js
  $('#pv-urlwrap').addEventListener('contextmenu', (e) => {
    e.preventDefault();
    openAddrCtxMenu(e);
  });
```

`openAddrCtxMenu(ev)` نزدیک همان بلوک نوار نشانی (کنار هندلرهای `#pv-address`، حدود خط ۱۲۴۵۰):

```js
  let addrCtxSel = { s: 0, e: 0 }, pvClipMode = 'go';
  function addrCtxRange() {
    const a = $('#pv-address');
    return { s: a.selectionStart || 0, e: a.selectionEnd || 0 };
  }
  // فوکوس روی ورودی، بدون قربانی‌کردن بازهٔ انتخاب: هندلر focus موجود کل متن را select می‌کند.
  function addrCtxFocus() {
    const a = $('#pv-address');
    if (document.activeElement !== a) a.focus();
    a.setSelectionRange(addrCtxSel.s, addrCtxSel.e);
    return a;
  }
  function addrCtxSync() {
    $('#pv-address').dispatchEvent(new Event('input', { bubbles: true }));
  }
  function openAddrCtxMenu(ev) {
    const a = $('#pv-address');
    addrCtxSel = addrCtxRange();
    const hasSel = addrCtxSel.s !== addrCtxSel.e;
    const items = [
      { label: t('ctxUndo'), kbd: 'Ctrl+Z', onClick: () => { addrCtxFocus(); document.execCommand('undo'); addrCtxSync(); } },
      { label: t('ctxRedo'), kbd: 'Ctrl+Shift+Z', onClick: () => { addrCtxFocus(); document.execCommand('redo'); addrCtxSync(); } },
      { sep: true },
      { label: t('ctxCut'), kbd: 'Ctrl+X', disabled: !hasSel, onClick: () => {
          const s = a.value.slice(addrCtxSel.s, addrCtxSel.e);
          if (!s) return;
          send({ cmd: 'copy', text: s });
          addrCtxFocus(); document.execCommand('delete'); addrCtxSync();
        } },
      { label: t('ctxCopy'), kbd: 'Ctrl+C', disabled: !hasSel, onClick: () => {
          const s = a.value.slice(addrCtxSel.s, addrCtxSel.e);
          if (s) send({ cmd: 'copy', text: s });
        } },
      { label: t('ctxPaste'), kbd: 'Ctrl+V', onClick: () => { pvClipMode = 'insert'; addrCtxFocus(); send({ cmd: 'clipboard_text', id: ++pvClipSeq }); } },
      { label: t('pasteGo'), onClick: () => { pvClipMode = 'go'; addrCtxFocus(); send({ cmd: 'clipboard_text', id: ++pvClipSeq }); } },
      { label: t('ctxDelete'), disabled: !hasSel, onClick: () => { addrCtxFocus(); document.execCommand('delete'); addrCtxSync(); } },
      { sep: true },
      { label: t('ctxSelectAll'), kbd: 'Ctrl+A', disabled: !a.value, onClick: () => { const x = addrCtxFocus(); x.setSelectionRange(0, x.value.length); } },
    ];
    openPvNativeMenu({ left: ev.clientX, top: ev.clientY, width: 1, height: 1 }, items, { ev });
  }
```

نکات مهم که نباید عوض شوند:

- `document.execCommand('undo' | 'redo' | 'delete' | 'insertText')` روی این ورودی در Chromium/QtWebEngine
  کار می‌کند (با تست headless همین ریپو تأیید شده) و روی پشتهٔ undo بومی می‌نشیند. برای Copy/Cut/Paste
  از `execCommand('copy'|'cut'|'paste')` استفاده **نکن** (در وب‌ویو بدون ژست DOM مسدود است)؛ از IPC
  `{cmd:'copy', text}` و `{cmd:'clipboard_text'}` استفاده کن.
- `addrCtxFocus` باید بازهٔ ذخیره‌شده را بعد از `focus()` برگرداند؛ وگرنه هندلر `focus` موجود کل متن را
  انتخاب می‌کند و Paste/Delete/Cut همهٔ نشانی را عوض می‌کند.
- `addrCtxSync()` (پخش `input`) لازم است تا دراپ‌داون پیشنهادها/`setAddressView` مثل تایپ معمولی
  به‌روز شوند.
- برای Paste، حالت `insert` را در همان `window.__clipboardText` فعلی اضافه کن (بدون callback جدید):

```js
  window.__clipboardText = (id, text) => {
    if (id !== pvClipSeq) return;
    const addr = $('#pv-address');
    if (pvClipMode === 'insert') {
      pvClipMode = 'go';
      const raw = String(text || '');
      if (!raw) return;
      addrCtxFocus();
      document.execCommand('insertText', false, raw);
      addrCtxSync();
      return;
    }
    /* مسیر فعلی «چسباندن و رفتن» دست‌نخورده بماند */
    ...
  };
```

- `pvClipMode` را بعد از هر دو مسیر به `'go'` برگردان تا کلیک بعدی روی دکمهٔ `#pv-pastego` رفتار قبلی
  داشته باشد.

### ۲) رشته‌ها — `I18N.en` و `I18N.fa` در `ui/app.js`

کلیدهای تازه (کنار `pasteGo` که از تسک قبل هست):

| کلید | en | fa |
|---|---|---|
| `ctxUndo` | `Undo` | `واگرد` |
| `ctxRedo` | `Redo` | `از نو` |
| `ctxCut` | `Cut` | `برش` |
| `ctxCopy` | `Copy` | `کپی` |
| `ctxPaste` | `Paste` | `چسباندن` |
| `ctxDelete` | `Delete` | `حذف` |
| `ctxSelectAll` | `Select all` | `انتخاب همه` |

«Paste and go» همان کلید `pasteGo` را استفاده می‌کند (`Paste and go` / «چسباندن و رفتن»).

### ۳) تست `tests/addr-menu.js`

همان الگوی `tests/paste-go.js` (inline کردن ui، stub `window.ipc.postMessage` → `window.__sent`،
`/usr/bin/google-chrome-stable --headless=new --dump-dom`، خواندن JSON از `<pre id="test-result">`).
`window.__boot({config:{lang:'fa'}})`، سپس
`__previewState({open:true, width:672, active:0, tabs:[{id:1, kind:'web', url:'https://example.com', title:'ex', active:true}]})`.
ادعاها:

1. `contextmenu` روی `#pv-address` (با `new MouseEvent('contextmenu', {bubbles:true, cancelable:true, clientX:200, clientY:80, button:2})`)
   رویداد را `defaultPrevented` می‌کند و یک پیام `pv_popup_menu` می‌فرستد.
2. آیتم‌های همان پیام، به همین ترتیب و با همین `label`/`kbd`/`disabled`:
   `واگرد`/`Ctrl+Z`، `از نو`/`Ctrl+Shift+Z`، `sep`، `برش`/`Ctrl+X`، `کپی`/`Ctrl+C`، `چسباندن`/`Ctrl+V`،
   `چسباندن و رفتن` (بی‌کلید)، `حذف`، `sep`، `انتخاب همه`/`Ctrl+A` — و **هیچ** آیتمی به اسم
   `Paste and match style` یا `واگرد` تکراری نیست.
3. با `lang:'en'` همین برچسب‌ها انگلیسی‌اند (`Undo` … `Select all`, `Paste and go`).
4. حالت غیرفعال: روی ورودی خالی → `انتخاب همه` غیرفعال و Cut/Copy/Delete غیرفعال؛ با
   `addr.setSelectionRange(0, 4)` → Cut/Copy/Delete فعال و `انتخاب همه` فعال.
5. Copy با انتخاب `https://example.com` (بازهٔ ۰..۶ مثلاً) → `{cmd:'copy', text:'https...'}`.
6. Cut → همان `copy` و سپس متن انتخاب‌شده از `#pv-address.value` حذف شده باشد.
7. Delete → متن انتخاب‌شده حذف شود و `copy` فرستاده نشود.
8. Select all → `selectionStart===0 && selectionEnd===addr.value.length`.
9. Paste: با `addr.value='https://ex.com/'` و مکان‌نمای انتهای متن (`setSelectionRange(len,len)`) قبل از
   بازکردن منو، انتخاب آیتم `چسباندن` یک `clipboard_text` می‌فرستد؛ بعد
   `window.__clipboardText(id, 'foo')` مقدار را `https://ex.com/foo` می‌کند و `pv_navigate` نمی‌فرستد.
10. Paste and go: انتخاب همان آیتم + `window.__clipboardText(id, 'https://example.org/x')` →
    `pv_navigate` با `https://example.org/x` (رفتار تسک قبل رگرس نشده).
11. Undo: `document.execCommand('insertText', false, 'zz')` روی ورودی (بعد از focus) و بعد انتخاب
    آیتم «واگرد» → `value` به مقدار قبل برگردد (اثبات اینکه Undo روی همان ورودی کار می‌کند).

`tests/paste-go.js` و `tests/omnibox.js` هم باید سبز بمانند.

## پذیرش

```bash
cd /data/Codes/hermes-lite
cargo build --release
node tests/addr-menu.js
node tests/paste-go.js
node tests/omnibox.js
node tests/panels.js
```

## گزارش پایانی

- `git diff --stat` و خلاصهٔ تغییر هر فایل.
- خط آخر خروجی هر پنج دستور پذیرش.
- هر انحرافی از این سند، دقیق و با دلیل.
