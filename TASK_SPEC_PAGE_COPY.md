# تسک: اصلاح «کپی» و «چسباندن» منوی راست‌کلیک صفحه در مرورگر هرمس

## ممنوعیت‌ها (خط اول)

- **کامیت نکن، تگ نزن، پوش نکن.**
- `README.md` ریشه را کامل بخوان.
- فقط این فایل‌ها را تغییر بده: `src/main.rs` و `tests/browser-window.js`. هیچ فایل دیگری را
  تغییر نده (نه `qt/hermes_qt.cpp`، نه `ui/*`، نه `features-log.md`، نه `Cargo.toml`، نه
  `TASK_SPEC*.md`های دیگر).
- در `git status --short` کار uncommitted تسک اسکرین‌شیر (`TASK_SPEC_SCREEN_SHARE.md`،
  `tests/screen-share-qt*`) و تغییرات دیگر نشست‌های همزمان هست: دست نزن، برنگردان،
  `git checkout`/`git reset` نزن؛ فقط بالای همین تسک کار کن.
- کد را خودسرانه «تمیزکاری» نکن؛ فقط قرارداد زیر را پیاده کن.
- در پایان بیلد بگیر: `cargo build --release` (باید بدون خطا تمام شود).

## مسئله

در «هرمس براوزر» (پنل پیش‌نمایش و پنجرهٔ جدا) وقتی متنی در صفحه انتخاب شده و کاربر از منوی
راست‌کلیک «کپی» را می‌زند، چیزی کپی نمی‌شود؛ و در فیلدهای ویرایش‌پذیر «چسباندن» صفحه را
Reload می‌کند.

ریشه در یک عدم‌تطابق شمارهٔ اکشن بین Rust و Qt است:

- `qt/hermes_qt.cpp`، تابع `hq_wv_std_action` (حدود خط 2527) قرارداد شماره‌ها را این‌طور پیاده کرده
  (و کامنت `qt/hermes_qt.h` خط 223 همان است):
  `0=back, 1=fwd, 2=reload, 3=copy, 4=cut, 5=paste, 6=select_all, 7=save_page, 8=inspect`.
- اما در `src/main.rs`، داخل callback منوی زمینهٔ تب وب در `add_tab_kind_full_opt`
  (`h.on_context_menu`، حدود خط 13380–13381) نوشته شده:
  ```rust
  "copy" => wv_a.std_action(1),
  "paste" => wv_a.std_action(2),
  ```
  یعنی «کپی» عملاً `Forward` و «چسباندن» عملاً `Reload` را صدا می‌زند.

این callback هم برای پنل پیش‌نمایش چسبیده و هم برای پنجرهٔ جدا (undock) مشترک است، پس یک اصلاح
هر دو جا را درست می‌کند. `std_action` در کل `src/main.rs` فقط همین دو جا صدا زده می‌شود
(با `grep -n "std_action(" src/main.rs` تأیید کن).

## قرارداد بسته (دقیقاً همین، چیز دیگری نه)

1. `src/main.rs` — همان دو خط (حدود خط 13380–13381) را به این تغییر بده:
   ```rust
   "copy" => wv_a.std_action(3),
   "paste" => wv_a.std_action(5),
   ```
   هیچ خط دیگری از آن callback یا `handle_browser_ipc`/`detached_ipc` را دست نزن. کامنت یا
   ثابت تازه اضافه نکن؛ شماره‌ها را عوض نکن و `qt/hermes_qt.cpp`/`qt/hermes_qt.h` را
   ویرایش نکن (قرارداد Qt درست است).
2. `tests/browser-window.js` — در بخش «Static checks on the Qt6/QtWebEngine contract» (کنار
   assertهای بالای فایل، قبل از بخش CSS) این گاردها را اضافه کن تا این اشتباه دوباره برنگردد
   (همان شکل تست‌های موجود، با `assert`):
   ```js
   // Right-click Copy/Paste on a page must map to the Qt std-action table in qt/hermes_qt.cpp.
   assert(mainRs.includes('"copy" => wv_a.std_action(3),'), 'page context Copy maps to std_action(3)');
   assert(mainRs.includes('"paste" => wv_a.std_action(5),'), 'page context Paste maps to std_action(5)');
   assert(!/std_action\(1\)|std_action\(2\)/.test(mainRs), 'no page action uses Forward/Reload indexes for Copy/Paste');
   assert(qtCpp.includes('case 3: wv->impl.page->triggerAction(QWebEnginePage::Copy);'), 'Qt std_action 3 is Copy');
   assert(qtCpp.includes('case 5: wv->impl.page->triggerAction(QWebEnginePage::Paste);'), 'Qt std_action 5 is Paste');
   ```
   (`mainRs` و `qtCpp` در همان فایل از قبل خوانده شده‌اند؛ متغیر تازه نساز.)

## پذیرش

1. `cargo build --release` بدون خطا تمام شود.
2. `node tests/browser-window.js` تمام شود و assertهای تازه پاس شوند (اگر بخش‌های دیگر فایل
   به یک مرورگر headless نیاز دارند و در این محیط خطا دادند، خروجی خطا را عیناً گزارش کن؛ فقط
   assertهای تازه نباید fail شوند — با `node -e` جداگانه هم می‌توانی همان regexها را روی
   فایل‌ها چک کنی).
3. `node tests/check.js` باید `ok` بدهد.
4. `grep -n "std_action" src/main.rs` فقط دو خط با ۳ و ۵ نشان دهد.

## گزارش پایانی

کوتاه: فایل‌های تغییرکرده، خروجی `cargo build --release`، نتیجهٔ تست‌ها. کامیت/نصب/ری‌استارت
نکن.
