# تسک: وسط‌چین شدن دیالوگ‌ها روی ستون چت وقتی مرورگر هرمس باز است

## ممنوعیت‌ها (خط اول)

- **کامیت نکن، تگ نزن، پوش نکن.**
- تغییرات uncommitted موجود در `src/main.rs`، `ui/app.js` و `ui/index.html` (سوییچ `proxyOn` و موارد
  قبلی `apply_proxy_with_bypass` / `tail_rows`) کارِ تسک‌های دیگر است. **دست نزن، برنگردان، بازنویسی نکن**
  (`git checkout` / `reset` نزن).
- فایل‌های `TASK_SPEC_PROXY_SWITCH.md` و `TASK_SPEC_PREVIEW_LOOPBACK_PROXY.md` را دست نزن.
- فقط و فقط `ui/app.css` را تغییر بده. هیچ فایل دیگری (JS، Rust، HTML، README) را تغییر نده.
- `#launcher-backdrop` و `#search-modal` را عوض نکن (آن‌ها عمداً تمام‌پنجره‌اند و با `pv_overlay` صفحهٔ
  بومی مرورگر را مخفی می‌کنند). `.modal` و `.proj-modal` و اندازه‌هایشان را هم عوض نکن.

## مسئله

همهٔ دیالوگ‌های مودال (کارت clarify/sudo در `onElicit`، تأیید حذف سشن، و انتخابگر پروژه `#proj-picker`)
داخل `.modal-backdrop` هستند و این کلاس در `ui/app.css` (حدود خط ۱۴۶۱) چنین است:

```css
.modal-backdrop {
  position: fixed;
  inset: 0;
  z-index: 80;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.22);
}
```

چون `inset: 0` کل پنجره/ویوپورت را می‌گیرد، کارت `.modal` وسط کل پنجره می‌افتد (چت + مرورگر + سایدبار).
وقتی پنل مرورگر هرمس باز است (سایدبار RTL سمت راست، پنل مرورگر سمت چپ، ستون چت بین آن‌ها)، دیالوگ
مثلاً انتخابگر پروژه نصفه زیر صفحهٔ بومی مرورگر پنهان می‌شود و وسط چت نیست.

وضعیت لازم:

- `body.pv-open` وقتی پنل مرورگر باز است روی `body` هست (در `applyPvWidth()` در `ui/app.js`).
- عرض پنل مرورگر در `--pv-w` (پیکسل دستگاه) و ضریب وارونهٔ زوم در `--pv-inv` (`1/zoom`) روی
  `document.documentElement` ست می‌شود؛ پس عرض پنل به CSS px = `calc(var(--pv-w) * var(--pv-inv))`.
- سایدبار عرضش `var(--sidebar-w, 272px)` است و کنارش `#side-resizer` ۶px با margin منفی ۲px
  (یعنی ۲px اضافه)؛ پس لبهٔ ستون چت از سمت inline-start = `var(--sidebar-w) + 2px`.
- اگر سایدبار جمع‌شده باشد (`body.sidebar-collapsed`) یا شناور باشد (`body.sidebar-floating`، ریل
  overlay است و جایی رزرو نمی‌کند) این آفست باید صفر شود.
- وقتی پنل در حالت پرکردن کامل است (`body.pv-fill`) چت دیده نمی‌شود و آفست سمت inline-end باید صفر باشد.
- پنل روی لبهٔ inline-end است (RTL: چپ، LTR: راست) طبق قاعدهٔ خود پروژه. پس از خواص منطقی
  (`padding-inline-start` / `padding-inline-end`) استفاده کن، نه left/right.

## قرارداد بسته (دقیقاً همین)

در `ui/app.css` بلافاصله بعد از قاعدهٔ `.modal-backdrop` (خط ~۱۴۶۹) این سه قاعده را اضافه کن:

```css
/* With the preview pane open, centre dialogs over the chat column only (not chat + browser). */
body.pv-open .modal-backdrop {
  padding-inline-start: calc(var(--sidebar-w, 272px) + 2px);
  padding-inline-end: calc(var(--pv-w, 0px) * var(--pv-inv, 1));
}
body.pv-open.pv-fill .modal-backdrop { padding-inline-end: 0; }
body.pv-open.sidebar-collapsed .modal-backdrop,
body.pv-open.sidebar-floating .modal-backdrop { padding-inline-start: 0; }
```

توضیح چرا کار می‌کند: `box-sizing: border-box` سراسری است و backdrop یک flex container با
`justify-content: center` است؛ با padding، جعبهٔ محتوای آن دقیقاً ستون چت می‌شود و کارت `.modal`
وسط همان ستون می‌افتد. `width: min(460px, calc(100% - 40px))` کارت هم نسبت به همین جعبهٔ محتوا
محاسبه می‌شود و در پنجره‌های باریک سرریز نمی‌کند. وقتی مرورگر باز نیست (`body.pv-open` نیست) هیچ
قاعدهٔ جدیدی اعمال نمی‌شود و رفتار قبلی دست‌نخورده می‌ماند.

هیچ چیز دیگری عوض نمی‌شود: `inset: 0`، پس‌زمینهٔ تیره، z-index، انیمیشن/فرم کارت‌ها، و
`document.body.appendChild(overlay)` در JS.

## پذیرش

1. `git diff --stat` فقط `ui/app.css` را نشان دهد (به‌اضافهٔ تغییرات uncommitted قبلی که دست نزدی)، و
   `git diff ui/app.css` فقط همان سه قاعده را.
2. با `grep -n "body.pv-open .modal-backdrop" ui/app.css` هر سه قاعده در جای درست (بعد از
   `.modal-backdrop`) باشند.
3. بیلد لازم نیست (Hermes خودش بیلد و نصب می‌کند)؛ فقط ساختار CSS را بازبینی کن که آکولادها
   بسته‌اند و پرانتز `calc(...)` درست است.
4. در گزارش پایانی: دیف کامل `ui/app.css` و تأیید اینکه هیچ فایل دیگری عوض نشده است.
