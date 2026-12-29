# TASK_SPEC_SPLIT_PICKER.md — انتخابگر زبانهٔ دوم برای نمای تقسیم‌شده با کارت و تامبنیل (به‌جای منوی بومی)

**قبل از هر کاری، `README.md` ریشه را کامل بخوان — این قاعده برای هر پیام این نشست است، نه فقط پیام اول.**

> ریپو: `/data/Codes/hermes-lite`، HEAD = `06e0ca7` (کار split + identity کامیت و پوش شده). **کامیت نکن، تگ نزن، پوش نکن.** اپ زنده را ری‌استارت نکن. **با `ask_user_question` توقف نکن.** فقط این قابلیت را بساز؛ چیزی از split موجود را نشکن.
> هدف کاربر: «موقع انتخاب تب دوم تامبنیل تب‌ها هم نشون داده بشه». منوی بومی `pv_popup_menu` عکس نشان نمی‌دهد، پس انتخابگر باید یک پاپ‌اور HTML درون صفحه باشد — هم‌زبان با کارت‌های برگهٔ زبانه‌ها (`#pv-tabsheet`).

## ۱) ساختار و جایگزینی

- `openSplitPicker(leftId)` دیگر `openPvNativeMenu(...)` صدا نمی‌زند. یک پاپ‌اور HTML با شناسهٔ `#pv-split-picker` (کلاس پایه `pv-sp`) می‌سازد/نشان می‌دهد که در `ui/index.html` کنار `#pv-ctx` اضافه می‌شود:
  ```html
  <div id="pv-split-picker" hidden>
    <div class="pv-sp-head">
      <span class="pv-sp-title" data-i18n="splitPickerTitle">یک زبانه برای تقسیم انتخاب کنید</span>
      <input id="pv-sp-filter" class="pv-sp-filter" type="search" autocomplete="off" spellcheck="false"
             data-i18n-placeholder="splitPickerSearch" placeholder="جستجوی زبانه‌ها…">
    </div>
    <div id="pv-sp-grid" class="pv-sp-grid" role="listbox"></div>
    <div id="pv-sp-empty" class="pv-sp-empty" hidden data-i18n="splitNoTabs">زبانهٔ دیگری در دسترس نیست</div>
  </div>
  ```
- ورودی‌ها همان‌ها بمانند: آیتم منوی زبانه (`splitAddTab`) → `openSplitPicker(tab.id)`؛ `window.__pvSplitPicker()` → همان مسیر. انتخاب کارت همان پیام `pv_split_with {left, right, axis:'h'}` را می‌فرستد و پنل را می‌بندد.
- `pvSplitPickerAnchor(leftId)` را نگه دار (یا معادل DOM-اش): اگر `#pv-split-btn` دیده می‌شود از رکت آن، وگرنه ردیف زبانهٔ `leftId`، وگرنه وسط صفحه.
- نامزدها مثل الان: `(pvState.tabs||[]).filter(t => t.id !== leftId && splitEligibleLocal(t))` به همان ترتیب نوار تب‌ها.

## ۲) کارت هر زبانه (تامبنیل + آیکون + عنوان)

هر کارت یک `<button type="button" class="pv-sp-card pv-thumb-card" role="option" data-tab-id="…" data-bm-url="URL">` است با همان اجزای `pvSheetCard` تا مکانیزم تامبنیل موجود بی‌دستکاری کار کند:
```html
<div class="pv-bm-thumb"><div class="pv-sc-fallback">M</div></div>
<div class="pv-sp-meta">
  <span class="pv-sp-fav"><!-- pvTabIcon(tab) --></span>
  <span class="pv-sp-name" dir="auto">عنوان زبانه</span>
  <span class="pv-sp-ctx"></span>
</div>
```
- تامبنیل: اگر `pvThumbs[url]` هست `thumb.style.backgroundImage = url("…")` + کلاس `has-img`؛ وگرنه `send({ cmd: 'pv_thumb', url })`. حرف فالبک مثل `pvSheetCard`: اولین حرف هاست بدون `www.`، بزرگ.
- چون کارت `pv-thumb-card` و `dataset.bmUrl` دارد، `window.__pvThumb` موجود (خط ~7883) باید بعد از رسیدن عکس آن را روی کارت‌های پنل هم بگذارد؛ اگر سلکتور `document.querySelectorAll('.pv-thumb-card')` کافی است تأییدش کن، وگرنه پنل را هم پوشش بده.
- نشان کانتینر: اگر `tab.container > 0` و کانتینر پیدا شد، `card.classList.add('has-ctx'); card.style.setProperty('--ctx-color', pvCtxColor(tc))` و نام کانتینر در `title` یا کنار نام؛ مثل کارت برگه.
- عنوان از `pvTabLabel(tab)`؛ زیرعنوان اختیاری (هاست URL) در صورت نبود فضا حذف. `card.title = url`.

## ۳) چیدمان و ظاهر (flat و مینیمال، هم‌تم با تم‌ها)

- `#pv-split-picker`: `position: fixed; z-index` بالاتر از `#pv-ctx`/`#pv-tabsheet` (هم‌ردهٔ پاپ‌اورها)، سطرف `var(--card)` با حاشیهٔ `var(--border)`، گوشهٔ ۱۲px، سایهٔ ملو مثل `#pv-ctx`؛ `zoom: var(--pv-inv)` با اضافه‌کردن شناسه به فهرست خط ۴۲۳۳ و به allowlist خط ۴۲۶۸ (`body[data-window="browser"] > :not(...)`).
- عرض `min(560px, calc(100vw - 16px))`؛ `max-height: min(70vh, 560px)`؛ سرصفحه ثابت، `#pv-sp-grid` اسکرول‌پذیر با `display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; padding: 10px` (اگر عرض پنل < ۳۴۰px تک‌ستونی). جهت از سند ارث می‌برد (RTL درست کار کند).
- هر کارت: گوشهٔ ۱۰px، حاشیهٔ ۱.۵px، `background: var(--card)`، هاور با رنگ لهجه مثل `.pv-sheet-tab:hover`، `:focus-visible`/`.sel` با رینگ لهجه. تامبنیل نسبت ۱۶:۱۰ (`aspect-ratio: 16 / 10`), پس‌زمینه `color-mix(in srgb, var(--text) 6%, transparent)`، `background-size: cover; background-position: top center`، `.pv-sc-fallback` وسط‌چین با فونت درشت ملایم. نوار متا: آیکون ۱۴px + نام تک‌خطی با `text-overflow: ellipsis` + نقطهٔ کانتینر.
- فیلد جستجو: کوچک و بی‌قاب اضافی (زیرخط یا پس‌زمینهٔ ملایم)، `flex: 1`، در RTL راست‌چین طبیعی.
- `#pv-sp-empty`: متن ملایم وسط‌چین با padding.
- پنل با `[hidden] { display: none; }` (اگر قاعدهٔ سراسری نیست صریح بنویس).

## ۴) رفتار

- **جای‌گذاری:** زیر لنگر، هم‌تراز با لبهٔ آغازین لنگر (در RTL آینه)، با حاشیهٔ ۸px از لبه‌های ویوپورت؛ اگر جا نبود بالای لنگر. `position: fixed` با مختصات ویوپورت.
- **باز شدن:** پنل‌های دیگر بسته شوند (`closePvCtx()`, `closeTabSheet()`، پیشنهادها/منوهای باز)؛ متن فیلتر خالی؛ تامبنیل‌های نامزدها درخواست شوند؛ فوکوس روی `#pv-sp-filter`. `pvSplitPickerOpen = true` و `syncOverlay()`.
- **بسته شدن:** `Escape`، کلیک/لمس بیرون پنل (با `pointerdown` در فاز capture؛ مراقب کلیک همان بازکردن از منوی بومی باش — لیسنر را با `setTimeout(0)` یا بررسی هدف وصل کن)، انتخاب کارت، باز شدن هر اورلی دیگر، `pvState.open === false`، حذف/نامعتبر شدن تب `leftId` در push_state، `resize` پنجره، و از دست دادن فوکوس پنجره (`window` blur).
- **فیلتر:** تایپ در `#pv-sp-filter` نامزدها را بر اساس عنوان و URL (بی‌توجه به حروف بزرگ/کوچک) فیلتر می‌کند؛ اگر نتیجه صفر شد `#pv-sp-empty` نشان داده شود (`hidden=false`) و گرید خالی.
- **کیبورد:** `ArrowDown`/`ArrowUp` بین کارت‌های قابل‌مشاهده حرکت (کلاس `sel` + `aria-selected`)، `ArrowLeft/Right` در گرید (در RTL آینه)، `Enter` در فیلتر اولین کارت فیلترشده را انتخاب کند و روی کارت انتخاب‌شده `pv_split_with` بفرستد؛ هنگام حرکت با کیبورد کارت داخل دید اسکرول شود (`scrollIntoView({block:'nearest'})`).
- **با تغییر state (renderSplitPicker):** اگر پنل باز است در `__previewState` دوباره رندر شود: کارت‌ها با نامزدهای تازه به‌روز شوند، مقدار فیلتر حفظ شود، کارت‌های تکراری/حذف‌شده درست شوند، و اگر `leftId` دیگر معتبر نیست یا لیست خالی شد طبق بالا بسته/خالی شود. از بازسازی بی‌مورد DOM (و پرش اسکرول) وقتی لیست عوض نشده پرهیز کن.
- `pvSplitPickerOpen` به `wantPvOverlay()` (خط ~8596) اضافه شود و در باز/بسته شدن `syncOverlay()` صدا زده شود.
- در `ui/app.js` دیکشنری‌های fa و en: کلید تازهٔ `splitPickerSearch` («جستجوی زبانه‌ها…» / «Search tabs…»). `splitPickerTitle` و `splitNoTabs` موجودند.

## ۵) تست‌ها (`tests/split-tabs.js`)

- بخش‌هایی که پنل انتخابگر را از `pv_popup_menu`/`__pvPopupPick` می‌سنجند بازنویسی شوند: بعد از کلیک روی آیتم «افزودن زبانه به نمای تقسیم‌شدهٔ جدید» در منوی زبانه، `#pv-split-picker` باید دیده شود، به‌ازای هر نامزد یک `.pv-sp-card` با `.pv-bm-thumb` و `data-bm-url` و برچسب عنوان باشد؛ کلیک روی کارت `pv_split_with {left, right, axis:'h'}` بفرستد؛ کلیک بیرون و `Escape` ببندد؛ فیلتر (تایپ در `#pv-sp-filter`) لیست را کم کند و حالت صفر `#pv-sp-empty` را نشان دهد؛ `window.__pvThumb(url, 'data:image/png;base64,AA==')` پس‌زمینهٔ `.pv-bm-thumb` کارت همان URL را به‌روز کند؛ و دیگر برای انتخابگر `pv_popup_menu` فرستاده نشود. تست‌های دیگر split دست‌نخورده پاس بمانند.
- نامزدها بدون کارت private/pinned/about:blank باشند (همان `splitEligibleLocal`).

## پذیرش (اجرا کن و خروجی خام را بگذار)

1. `cd /data/Codes/hermes-lite && cargo build --release`
2. `cd /data/Codes/hermes-lite && cargo test --release split` (همه پاس)
3. `node tests/split-tabs.js` (با تست‌های تازهٔ پنل پاس شود)
4. `git status --short`

## گزارش پایانی (کوتاه، فارسی)

فایل‌های تغییرکرده + یک خط از هر تصمیم/انحراف + خروجی خام سه دستور. کامیت/تگ/پوش نکن.
