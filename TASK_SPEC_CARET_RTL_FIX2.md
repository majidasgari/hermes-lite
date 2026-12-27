# TASK_SPEC_CARET_RTL_FIX2.md — اصلاح یافته‌های ریویو روی گیت bidi جعبهٔ پیام

> **قبل از هر کاری، `README.md` ریشه را کامل بخوان — این قاعده برای هر پیام این نشست است، نه فقط پیام اول.**
> این ریپو `AGENTS.md` ندارد. کار ادامهٔ `TASK_SPEC_CARET_RTL.md` است که پیاده شده و درخت همین حالا تغییراتش را دارد (`git status`: ` M ui/app.js`, ` M ui/app.css`).

## ۰) ممنوعیت‌ها (خط اول قرارداد)

- **کامیت نکن، تگ نزن، پوش نکن.** اپ واقعی را kill/نصب/ری‌استارت نکن و `cargo build` نزن.
- `src/main.rs` (تغییر کامیت‌نشدهٔ تسک قبلی) و `tests/browser-window.js` را دست نزن.
- تغییرات `ui/app.js` و `ui/app.css` از تسک قبلی را نگه دار؛ فقط چیزهایی که این اسپک می‌گوید را عوض کن.
- با `ask_user_question` توقف نکن؛ تصمیم معقول بگیر و در گزارش یک خط بنویس.

## ۱) اصلاحات `ui/app.js`

### الف) کلمهٔ RTL باید «حرفِ RTL» داشته باشد، نه فقط اسکریپت عربی (ارقام فارسی/عربی کلمهٔ RTL نیستند)

`\p{Script=Arabic}` ارقام فارسی/عربی (`۲`، `۱۲۳`، `٠`) و علامت‌ها را هم می‌گیرد؛ الان `RTL_LETTER.test("۲-")` درست است در حالی که آن کلمه هیچ حرفی ندارد. یک هلپر کنار `dirOf` اضافه کن و هم در `dirOf` و هم در گیت `updateComposer` از آن استفاده کن:

```js
  // A word counts as RTL only when it carries an actual RTL *letter*: Persian/Arabic digits
  // and punctuation are Script=Arabic too, but «۱۲۳» / «۲-» are not RTL words.
  const hasRtlLetter = (w) => {
    for (const ch of w) if (ANY_LETTER.test(ch) && RTL_LETTER.test(ch)) return true;
    return false;
  };
```

در `dirOf` (خط ۱۶–۲۳) شرط `if (RTL_LETTER.test(w)) rtl++;` را به `if (hasRtlLetter(w)) rtl++;` عوض کن (بقیهٔ `dirOf` همان). این تنها تغییر `dirOf`/رفتار مشترک است و باید با قاعدهٔ «کلمات دارای حرف فارسی/عربی» بخواند.

### ب) گیت `updateComposer()` (خط ۳۶۰۴–۳۶۲۹ فعلی) — جایگزین کامل بلوک بند ۲-بِ تسک قبلی

```js
    // WebKitGTK draws the caret of an RTL textarea at the line's left edge when the offset is
    // right before a hard newline (end of a paragraph); unicode-bidi: plaintext avoids that.
    // plaintext takes each paragraph's direction from its first strong char, so only use it
    // when every paragraph's first strong char agrees with its own word-majority direction.
    // Otherwise (or with no letters at all) keep isolate + the dir attribute above, unchanged.
    let plain = true, allRtl = true, anyPara = false;
    for (const p of input.value ? input.value.split('\n') : []) {
      let r = 0, l = 0;
      for (const w of p.split(/\s+/)) {
        if (!w) continue;
        if (hasRtlLetter(w)) r++;
        else if (ANY_LETTER.test(w)) l++;
      }
      if (r === 0 && l === 0) {
        if (p.trim()) plain = false; // digits/punctuation-only paragraph resolves LTR under plaintext
        continue;
      }
      const maj = r > l ? 'rtl' : 'ltr';
      const m = p.match(ANY_LETTER);
      const first = RTL_LETTER.test(m[0]) ? 'rtl' : 'ltr';
      if (maj !== first) plain = false;
      if (maj !== 'rtl') allRtl = false;
      anyPara = true;
    }
    if (!anyPara) { plain = false; allRtl = false; } // letterless value: keep today's isolate/UI-dir
    input.classList.toggle('bidi-plain', plain);
    input.classList.toggle('bidi-right', plain && allRtl);
```

نکته‌های ثابت این تغییر: مقدار خالی، فقط فاصله، فقط `\n`، فقط رقم/علامت (`"123"`، `"..."`، `"۲-"` تنها) → `bidi-plain` و `bidi-right` هر دو خاموش؛ متن ترکیبی که یک پاراگراف غیرخالیِ بی‌حرف دارد → fallback به isolate.

### ج) پاک‌شدن composer پس از ارسال و ترتیب `autosize`/`updateComposer`

- در `submit()` (حدود خط ۳۴۳۲–۳۴۳۴) بلافاصله بعد از `input.value = '';` و `autosize();`، یک `updateComposer();` اضافه کن تا مسیر `dsq` (خط ۳۴۶۵–۳۴۶۸) و هر return زودهنگام دیگر کلاس‌های کهنه نداشته باشند.
- هر جا `autosize(); updateComposer();` پشت‌سرهم آمده، اول `updateComposer()` بعد `autosize()` (کلاس‌ها روی بیمه‌شدن/شکست خط اثر دارند): listener `input` (حدود ۸۶۵۴–۸۶۵۹)، undo (`applyComposerUndo`)، paste، `addAttachment`، `restoreDraftFor` (۲۹۳۶–۲۹۳۸). `submit()` بند بالا هم به همین ترتیب: `updateComposer(); autosize();`.

## ۲) هارنس `tests/caret_probe/verify_caret.py` (این بار ویرایشش لازم است)

1. `__expectedX`: جهت پاراگراف را درست مدل کن: اگر `cs.unicodeBidi === 'plaintext'` باشد جهت پاراگراف از اولین حرف قوی می‌آید (مثل الان)؛ وگرنه (isolate) جهت پایهٔ همهٔ پاراگراف‌ها `cs.direction` است.
2. تست‌های تازه اضافه کن (با `window.__boot({config:{lang:'en'}})` هم یک بلوک اجرا کن — UI انگلیسی `html dir=ltr`):
   - با UI انگلیسی و مقدارهای `"   "`، `"123"`، `"\n"`، `"۲-"`، `"(DNA"` → کلاس‌های `bidi-right`/`bidi-plain` نباید `text-align: right` بدهند (assert `align !== 'right'` و `!classList.contains('bidi-right')`).
   - در UI انگلیسی متن انگلیسی `hello world\nsecond line`: هندسی سنجیده شود که خط اول **چپ‌چین** است (لبهٔ چپ اولین گلیف نزدیک لبهٔ چپ محتوا = `rect.left + paddingLeft`، لبهٔ راستش خیلی کمتر از لبهٔ راست محتوا)، نه فقط `textAlign !== 'right'`.
   - در UI فارسی متن `۲- به فاکتورها...` (مثل متن اسکرین‌شات) هنوز `bidi-plain bidi-right` و راست‌چین باشد (رگرسیون هلپر بند ۱-الف).
   - حالت‌های لبهٔ گیت با assert روی `classList`: `""` (خالی، بعد از صدا زدن `__setText('')`)، `"   "`، `"123"`، `"۲-"` تنها، `"۲-\nسلام"` (پاراگراف بی‌حرف + فارسی → isolate)، کلمهٔ فارسی با ZWNJ (`می‌شود`)، کلمهٔ شروع‌شده با علامت (`(DNA` تنها → ltr/isolate).
   - یک تست پیکسلی برای «ارسال و پاک شدن»: بعد از `__setText(...)`، مقدار را خالی کن و رویداد `input` بفرست، سپس `updateComposer()` را صدا بزن (مثل مسیر submit اصلاح‌شده) و assert کن هر دو کلاس برداشته شده‌اند.
3. تلورانس `caret_matches` را از 14 به 8 کم کن اگر همهٔ کیس‌ها پاس می‌شوند؛ اگر گلیفی به‌خاطر عرض گلیف واقعاً بیشتر لازم دارد، در گزارش با عدد بنویس و 10 بگذار.
4. `build_page()` صفحهٔ اینلاین را در یک دایرکتوری موقت (`tempfile.mkdtemp`) بنویس نه کنار فایل‌ها؛ فایل `tests/caret_probe/app_inlined.html` و `__pycache__` و دو فایل بی‌استفاده `caret_wm_probe.py` و `bare_textarea.html` را از `tests/caret_probe/` حذف کن (مسیرهای مطلق scratch داخلشان بود). `inline_page.py` بماند.
5. کشتن پروسه‌ها در پایان را به همان سه نام `WebKitWebDriver|MiniBrowser|xfwm4` محدود نگه دار ولی فقط پروسه‌هایی که خودت/اجرای قبلی همین تست ساخته؛ ساده‌ترین راه: قبل از شروع، اگر پورتی که استفاده می‌کنی آزاد نیست، خطا بده و هرگز همهٔ پروسه‌های سیستم را نکش (روی این ماشین کسی جز تست از آن‌ها استفاده نمی‌کند، اما kill سراسری نگذار بماند).

## ۳) پذیرش

```bash
cd /data/Codes/hermes-lite && /usr/bin/python3 tests/caret_probe/verify_caret.py
```

باید همهٔ assertionها (شامل تست‌های تازه) PASS و exit code صفر باشد. خروجی کامل را در گزارش بگذار. اگر assertionی طبق انتظار خودت شکل دیگری دارد، در گزارش با عدد توضیح بده؛ انتظار غلط را در هارنس دست‌کاری نکن.

## ۴) گزارش پایانی

فارسی و کوتاه: فایل‌های تغییر‌یافته، خروجی کامل دستور بند ۳، و هر انحراف از این اسپک با دلیل. کامیت/تگ/بیلد نکن.
