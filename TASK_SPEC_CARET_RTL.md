# TASK_SPEC_CARET_RTL.md — کرسرِ جعبهٔ پیام در انتهای پاراگراف‌های راست‌به‌چپ (WebKitGTK)

> **قبل از هر کاری، `README.md` ریشه را کامل بخوان — این قاعده برای هر پیام این نشست است، نه فقط پیام اول.**
> این ریپو `AGENTS.md` ندارد؛ `README.md` را بخوان.
> این فایل در `/home/maxv/.hermes/cache/scratch/TASK_SPEC_CARET_RTL.md` هم هست.

## ۰) ممنوعیت‌ها (خط اول قرارداد)

- **کامیت نکن، تگ نزن، پوش نکن.**
- **اپ واقعی مکس (`~/.local/bin/hermes-lite`) را kill/ری‌استارت/نصب نکن و `cargo build` نزن.** کاربر همین حالا با آن اپ در حال چت است؛ بیلد و نصب و ری‌استارت کار Hermes است.
- `src/main.rs` تغییرِ کامیت‌نشدهٔ تسک قبلی را دارد (`git status` → ` M src/main.rs`) و `tests/browser-window.js` فایل untracked دیگری است: **به این دو دست نزن.**
- فایل‌های `tests/caret_probe/verify_caret.py` و `tests/caret_probe/inline_page.py` هارنس پذیرش Hermes هستند: **ویرایششان نکن** (فقط اجرا کن). می‌توانی فایل تست جدید خودت را زیر `tests/caret_probe/` اضافه کنی.
- فایل‌های i18n، README، TASK_SPECهای دیگر و هر چیز دیگری بیرون از بند ۳ را دست نزن.
- با `ask_user_question` توقف نکن؛ اگر جایی برخورد دیدی تصمیم معقول بگیر، چیز موجود را نشکن و یک خط در گزارش بنویس.

## ۱) صورت مسئله (اندازه‌گیری‌شده — تکرار تحقیق لازم نیست)

مکس گزارش داده: «جای کرسر توی هرمس لایت بعضی وقت‌ها توی بعضی متن‌ها مشکل پیدا می‌کنه و می‌ره در انتها. کلا کرسر خنگ می‌شه در این حالت» + اسکرین‌شات جعبهٔ پیام که کرسر در لبهٔ چپ خطِ کوتاهِ آخرِ یک پاراگراف ایستاده، نه بعد از آخرین حرف.

ریشه (در WebKitGTK 2.52.6 اندازه‌گیری شد، با WebKitWebDriver + MiniBrowser + xfwm4):

- `<textarea>` با `dir="rtl"` و `unicode-bidi` محاسبه‌شدهٔ `isolate` (وضع فعلی `#input` در `ui/app.css`): هرگاه آفست کرسر **بلافاصله قبل از `\n`** باشد — یعنی انتهای یک پاراگراف که خط آخرش کوتاه است — WebKitGTK کرسر را در **لبهٔ چپِ محتوای خط** می‌کشد (`x≈166` در پنجرهٔ ۱۲۵۰px) نه بعد از آخرین حرف (`x≈386`). همهٔ آفست‌های دیگر (میان خط، اول پاراگراف بعد از `\n`، آخر متن بدون `\n`) درست‌اند.
- نتیجه: وقتی کاربر در انتهای یک پاراگرافِ غیرآخر تایپ می‌کند، آفست همیشه قبل از `\n` می‌ماند و کرسر تمام مدت در لبهٔ چپ خط کشیده می‌شود در حالی که متن سمت راست رشد می‌کند.
- در میان گزینه‌های CSS فقط **`unicode-bidi: plaintext`** این رسم را درست می‌کند؛ همهٔ مقادیر دیگر `unicode-bidi` و `text-align`، `text-align-last`، `word-break`، `overflow-wrap`، `hyphens`، `white-space`، `letter-spacing`، `text-rendering`، `font-kerning` بی‌اثر بودند (تست شده — دنبالشان نگرد).
- `plaintext` دو عارضه دارد که باید کنترل شود:
  1. جهت هر پاراگراف را از **اولین حرف قوی** می‌گیرد نه اکثریت کلمات؛ پاراگرافی که با توکن لاتین شروع می‌شود ولی بیشترش فارسی است LTR و چپ‌چین می‌شود (خلاف قاعدهٔ مکس).
  2. پاراگراف خالی/بی‌حرف (خط تازه پس از Shift+Enter یا خطی فقط شامل رقم) در `plaintext` جهت LTR می‌گیرد و کرسرش سمت چپ می‌افتد؛ با `text-align: right` کرسرِ پاراگراف خالی به لبهٔ راست برمی‌گردد (تست شده).
- `contenteditable` این باگ را ندارد ولی بازنویسی composer خارج از دامنه است.

## ۲) قرارداد بستهٔ اصلاح (تغییرش نده)

### الف) `ui/app.css`

درست بعد از قاعدهٔ `#input { ... }` (حدود خط ۸۵۱) و قبل از `#input::placeholder` این دو قاعده را اضافه کن:

```css
/* WebKitGTK paints an RTL textarea's caret at the line's left edge when the offset sits right
   before a hard newline; `unicode-bidi: plaintext` avoids that layout quirk. `bidi-right`
   keeps the caret of an empty new paragraph on the right edge. */
#input.bidi-plain { unicode-bidi: plaintext; text-align: start; }
#input.bidi-plain.bidi-right { text-align: right; }
```

### ب) `ui/app.js` — داخل `updateComposer()` (حدود خط ۳۵۹۱)

بلوک فعلی:

```js
    const dir = input.value ? dirOf(input.value) : (document.documentElement.dir === 'rtl' ? 'rtl' : 'ltr');
    if (input.dir !== dir) {
      const focused = document.activeElement === input;
      const s = input.selectionStart;
      const e = input.selectionEnd;
      input.dir = dir;
      if (focused && s != null) input.setSelectionRange(s, e);
    }
```

را به این تغییر بده (بقیهٔ `updateComposer` دست نخورد):

```js
    const dir = input.value ? dirOf(input.value) : (document.documentElement.dir === 'rtl' ? 'rtl' : 'ltr');
    if (input.dir !== dir) {
      const focused = document.activeElement === input;
      const s = input.selectionStart;
      const e = input.selectionEnd;
      input.dir = dir;
      if (focused && s != null) input.setSelectionRange(s, e);
    }
    // WebKitGTK draws the caret of an RTL textarea at the line's left edge when the offset is
    // right before a hard newline (end of a paragraph); unicode-bidi: plaintext avoids that.
    // plaintext takes each paragraph's direction from its first strong char, so only use it
    // when every paragraph's first strong char agrees with its own word-majority direction;
    // otherwise keep isolate + the dir attribute above (rendering unchanged from today).
    let plain = input.value.length > 0, allRtl = true, anyPara = false;
    if (plain) {
      for (const p of input.value.split('\n')) {
        let r = 0, l = 0;
        for (const w of p.split(/\s+/)) {
          if (!w) continue;
          if (RTL_LETTER.test(w)) r++;
          else if (ANY_LETTER.test(w)) l++;
        }
        if (r === 0 && l === 0) continue; // empty or digit/punctuation-only paragraph
        const maj = r > l ? 'rtl' : 'ltr';
        const m = p.match(ANY_LETTER);
        const first = m ? (RTL_LETTER.test(m[0]) ? 'rtl' : 'ltr') : maj;
        if (maj !== first) plain = false;
        if (maj !== 'rtl') allRtl = false;
        anyPara = true;
      }
    }
    if (!anyPara) allRtl = true;
    input.classList.toggle('bidi-plain', plain);
    input.classList.toggle('bidi-right', plain && allRtl);
```

(`RTL_LETTER` و `ANY_LETTER` همان‌های بالای فایل‌اند، خط ۱۴–۱۵.)

## ۳) فایل‌های هدف

- `ui/app.css` (فقط دو قاعدهٔ بند ۲-الف)
- `ui/app.js` (فقط بلوک بند ۲-ب و کامنت‌هایش)
- `tests/caret_probe/` — فقط اگر خواستی فایل تست اضافه کنی.
- هیچ فایل دیگری، نه Rust، نه i18n، نه README.

## ۴) پذیرش (اجرا کن و خروجی عیناً در گزارش بگذار)

```bash
cd /data/Codes/hermes-lite && /usr/bin/python3 tests/caret_probe/verify_caret.py
```

- هارنس صفحهٔ واقعی UI را (index.html + app.css + app.js اینلاین‌شده، مثل خود باینری) در WebKitGTK با `xvfb-run` + `xfwm4` + `WebKitWebDriver` اجرا می‌کند، `#input` را با متن‌های نمونه پر می‌کند و **محل پیکسلیِ چشمک‌زدن کرسر** را با محل حرف اندازه‌گیری‌شده مقایسه می‌کند.
- خروجی قبل از اصلاح (خط پایه، همین حالا اجرا شد): `7/14 passed` با این شکست‌ها:
  `screenshot text uses plaintext bidi`, `screenshot text right-aligned`, `caret at end of paragraph before newline (caret_x=166 expected~386)`, `empty-last-paragraph text is plaintext`, `pure English text is plaintext, not right-aligned`, `mixed Persian/English paragraphs use plaintext + start alignment`, `caret at end of Persian paragraph in mixed text (caret_x=166 expected~609)`.
- **بعد از اصلاح باید `14/14 passed` و exit code صفر باشد.** اگر تستی شکست، کد را بر اساس اندازه‌گیری درست کن نه با تغییر هارنس (ویرایش هارنس ممنوع است)؛ اگر فکر می‌کنی انتظارِ هارنس غلط است، در گزارش با عدد توضیح بده و کد را طبق قرارداد بند ۲ نگه دار.
- اجرای دوبارهٔ هارنس مطمئن است به فایل‌های `~/.config/hermes-lite/` و اپ زندهٔ مکس دست نمی‌زند (صفحهٔ اینلاین در `tests/caret_probe/app_inlined.html` است).

## ۵) گزارش پایانی

فارسی و کوتاه: فایل‌های تغییر‌یافته، خروجی کامل دستور بند ۴، و هر انحراف از این اسپک با دلیل. کامیت/تگ/بیلد نکن.
