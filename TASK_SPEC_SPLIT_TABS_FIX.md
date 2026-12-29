# TASK_SPEC_SPLIT_TABS_FIX.md — رفع یافته‌های ریویو opencode برای تسک نمای تقسیم‌شده (Split view)

**قبل از هر کاری، `README.md` ریشه را کامل بخوان — این قاعده برای هر پیام این نشست است، نه فقط پیام اول.**

> ریپو: `/data/Codes/hermes-lite`. درخت کاری همان پیاده‌سازی `TASK_SPEC_SPLIT_TABS.md` است (+ کار هویت جعلی که دست نزن). **کامیت نکن، تگ نزن، پوش نکن.** اپ زنده را ری‌استارت نکن. **با `ask_user_question` توقف نکن.**
> این یک دور اصلاحی است: فقط همین موارد را درست کن؛ چیزهای سالم را بازنویسی نکن.

## ۱) BLOCKER — بازیابی split با تب‌های lazy ناقص است

`restore_session` هر دو تب را با `add_tab_lazy` می‌سازد (`unloaded=true`) ولی `split_pair(a, b, axis)` فقط `b` را لود می‌کند و `select(active)` فقط تب فعال را. اگر تب فعالِ ذخیره‌شده `b` باشد، `a` unloaded می‌ماند، `split_renderable(a)` false می‌شود و split بعد از بازیابی (یا با کلیک روی نمای راست) اصلاً رندر نمی‌شود.

**قرارداد:**
- یک helper `fn split_ensure_loaded(&self, id: u64)` بساز: اگر تب `id` هست، `kind == "web"`، `unloaded.get()` و URL غیرخالی/غیر `about:blank` است ⇒ `unloaded.set(false)` و `self.load_tab(id, &url)`.
- در `restore_session` بعد از `split_pair(a, b, stacked)` هم `a` و هم `b` را `split_ensure_loaded` کن (بعد از تنظیم `split_ratio`).
- در `select(id)`: اگر تب انتخاب‌شده `split != 0` و شریکش هست، شریک را هم `split_ensure_loaded` کن. (و اگر شریک همان لحظه unloaded بود، بعد از `sync_content` وضعیت `splitWide` دوباره محاسبه می‌شود.)
- `split_pair` فعلی (لود کردن `b`) را می‌توان به همین helper تبدیل کرد.

## ۲) MAJOR — مختصات divider در حالت zoom دو بار تقسیم می‌شود

`#pv-divider` خودش در قاعدهٔ `zoom: var(--pv-inv)` است (مثل `#pv-pip-card`)، پس `left/top/width/height` این ویجت باید **دستگاه‌پیکسل خام** باشند؛ کد فعلی `A.x/z`، `A.w/z` و `gap = 6/z` را می‌نویسد و با `config.zoom != 1` ویجت با ضریب `1/z` کوچک/جابه‌جا می‌شود.

**قرارداد:**
- `positionPvDivider(div, m, ratio)` را با مقادیر دستگاه‌پیکر بنویس: محور `h`: `left = A.x + (A.w - 6) * r`، `top = A.y`، `width = 6`، `height = A.h`؛ محور `v`: `left = A.x`، `top = A.y + (A.h - 6) * r`، `width = A.w`، `height = 6` (همه با `A` خام از `pvState.areaRect`).
- محاسبهٔ نسبت در `pvDividerRatioAt` مثل الان با CSS px بماند (`clientX` نسبت به `A.x/z` و `usable = A.w/z - 6/z`).
- در `tests/split-tabs.js` تست zoom اضافه کن: `config.zoom = 1.5` با `areaRect` معلوم و `splitWide: true`, `splitRatio: 0.5` ⇒ `div.style.left` باید مقدار دستگاه‌پیکری `A.x + (A.w - 6) * 0.5` را داشته باشد (نه تقسیم بر ۱٫۵)، و یک `pointermove` در مختصات CSS همان نسبت clamp‌شده را در `__sent` بفرستد.

## ۳) MAJOR — `areaRect` با تغییر هندسه (بدون عوض شدن flags) کهنه می‌ماند

`apply_geometry` فقط وقتی `flags_changed` باشد `push_state_soon` می‌زند؛ اما resize پنجرهٔ docked/undocked، درگ عرض پنل (`set_width`)، `set_side` (RTL) و toggle زبانه‌های عمودی فقط `apply_geometry` را صدا می‌زنند و `pvState.areaRect` در JS کهنه می‌ماند (divider و ناحیه‌های drop درگ تا push بعدی غلط می‌شوند).

**قرارداد:** در `apply_geometry` اگر split فعال است (`split_active_pair().is_some()`) و رکت `area` (x/y/w/h یا host_rect) با مقدار قبلی ذخیره‌شده در `PvState` فرق کرد ⇒ رکت ذخیره‌شده را به‌روز کن و `push_state_soon()` بزن (حتی اگر `split_wide/split_narrow` عوض نشده‌اند). `push_state_soon` خودش coalescing دارد؛ از حلقهٔ بی‌پایان مطمئن باش.

## ۴) MAJOR — `push_state_now` payload را با رکت‌های قدیمی می‌سازد

`push_state_now` ابتدا payload را از `s.area_rect`/`s.host_rect` می‌سازد و بعد `sync_host_top()` را صدا می‌زند که `apply_geometry` را اجرا می‌کند. مثال واقعی: نشان‌دادن نوار ذخیرهٔ رمز (`pending_cred`) `chromeExtra` را ۳۰ می‌کند ولی `areaRect` payload هنوز ۳۰px بالاتر است.

**قرارداد:** در ابتدای `push_state_now` (قبل از خواندن `area_rect`/`host_rect`/`chromeExtra`) `self.sync_host_top()` را صدا بزن (یا `apply_geometry()` را)؛ مطمئن شو ترتیب با `push_state_soon`/`pending` recursion ایجاد نمی‌کند.

## ۵) MAJOR — خروج از split به PiP `host_rect` را روی نیمهٔ فعال جا می‌گذارد

`open_pip` اول `split_clear(id)` و `remove_webview_all` و `sync_content()` را انجام می‌دهد؛ در `sync_content` چون تب فعال در PiP است `host_on=false` می‌شود و مسیر `else` فقط hostها/اورلی‌ها را مخفی می‌کند و `apply_geometry` را صدا نمی‌زند. در نتیجه `st.host_rect` همان مستطیل نیمهٔ split می‌ماند و کارت placeholder در `renderPipCard` روی نیمه کشیده می‌شود.

**قرارداد:** در `open_pip` (بعد از `split_clear`) یا در `sync_content` وقتی از حالت `split_wide` به حالت غیر-host می‌رویم، `apply_geometry()` را صدا بزن تا `host_rect` به مستطیل کامل `area` برگردد (و `push_state` همان را بفرستد).

## ۶) MINOR — هینت درخواست تقسیم با resize مخفی نمی‌شود

در `apply_geometry` (ابتدای تابع) `self.split_hint.hide()` اضافه کن تا هینتِ باز با resize/undock/تغییر چیدمان نمانَد.

## ۷) MINOR — گروه خالی بعد از `split_pair` pruned نمی‌شود

در `split_pair` بعد از اینکه `tab.group = a.group` شد، اگر گروه قبلی `b` خالی شد باید حذف شود: بعد از borrow/جابه‌جایی، `prune_groups_in(&mut s)` را صدا بزن (همان الگوی `close_tab`).

## ۸) MINOR — `chrome_extra_h` شرط `open` را ندارد

`chrome_extra_h` برای افزودن `SPLIT_BAR_H` فقط `split_active_pair().is_some() && !html_fs && split_should_narrow()` را چک می‌کند ولی `split_flags` (`split_narrow` در payload) `s.open` را هم می‌خواهد. در حالت بسته (پنل مخفی) ۳۰px به top/areaRect اضافه می‌شود بی‌آنکه payload نوار را نشان دهد.

**قرارداد:** شرط `split_bar` در `chrome_extra_h` دقیقاً همان `split_flags` باشد: `pair.is_some() && s.open && !html_fs && split_should_narrow()`.

## ۹) MINOR — clamp افقی در `hq_status_update_right`

در `qt/hermes_qt.cpp` مقدار `x` را به بازهٔ `[0, qMax(0, pw - bw)]` clamp کن و `right_px` منفی را مثل ۰ بگیر (`const int rp = qMax(0, right_px);`).

## ۱۰) MINOR — zoom در `split_should_narrow` برای حالت docked fill

طبق JS `browserZoom()` (`browserWin() ? 1 : config.zoom`)، فقط حالت **undocked** پنجرهٔ جدا zoom=1 است؛ در `fill` داخل پنجرهٔ چت وب‌ویو zoom دارد. `split_should_narrow` الان `if undocked || fill { 1.0 }` می‌گذارد.

**قرارداد:** `let zoom = if undocked { 1.0 } else { /* config zoom */ };`

## پذیرش (اجرا کن و خروجی خام را بگذار)

1. `cd /data/Codes/hermes-lite && cargo build --release`
2. `cd /data/Codes/hermes-lite && cargo test --release split` (همه پاس)
3. `node tests/split-tabs.js` (با تست تازهٔ zoom پاس شود)
4. `git status --short` — فایل جدیدی جز انتظار نباشد؛ فایل‌های هویت دست‌نخورده.

## گزارش پایانی (کوتاه، فارسی)

فهرست تغییرهای هر بند (یک خط)، خروجی خام سه دستور، هر انحراف و دلیلش. کامیت/تگ/پوش نکن.
