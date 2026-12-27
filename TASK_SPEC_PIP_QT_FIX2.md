# TASK_SPEC_PIP_QT_FIX2.md — رفع یافته‌های ریویو PiP (Qt WebEngine)

**قبل از هر کاری، `README.md` ریشه را کامل بخوان — این قاعده برای هر پیام این نشست است، نه فقط پیام اول.** `TASK_SPEC_PIP_QT.md` قرارداد نهایی تسک قبلی است؛ آن را هم بخوان.

> ریپو: `/data/Codes/hermes-lite`، شاخهٔ `main`، HEAD = `d0e42f9`.
> تغییرات کامیت‌نشدهٔ درخت (`ui/pip.js`, `ui/app.js`, `ui/app.css`, `src/main.rs`, `src/qt_ffi.rs`, `qt/hermes_qt.cpp`, `qt/hermes_qt.h`, `README.md`, `tests/pip.js` و فایل جدید `tests/pip-qt-probe.cpp`) کار همین تسک PiP است؛ **برنگردان و پاک نکن**، فقط موارد زیر را روی همان اعمال کن. `tests/pip-qt.js` و `TASK_SPEC_PIP_QT.md` قبلاً در `d0e42f9` کامیت شده‌اند.

ممنوع: کامیت/تگ/پوش/نصب؛ `scripts/install.sh`؛ کشتن یا ری‌استارت اپ در حال اجرای مکس (`~/.local/bin/hermes-lite`)؛ دست‌زدن به `~/.local/bin` و `.desktop`. بیلد/تست `cargo build --release` و `cargo test --release` و node tests مجاز است. smoke گرافیکی فقط زیر `xvfb-run` با `HOME` قلابی و نام باینری غیر از `hermes-lite`. با `ask_user_question` توقف نکن.

## فهرست اصلاح‌ها (از ریویو opencode؛ هر کدام باید رفع و تست شود)

### ۱) MAJOR — ناوبری/ری‌لود زبانهٔ داخل PiP، attach را از دست می‌دهد
- شاهد: `open_pip` (`src/main.rs` ~9813) فقط یک‌بار `{PIP_JS}; window.__hlPipPageAttach(cfg)` را eval می‌کند. `load_tab` (~10647) و `nav_tab` (~10671) هیچ‌کدام PiP را در نظر نمی‌گیرند و `set_pip_script` (~10339) فقط `__hlPipInstall` را تزریق می‌کند نه attach. پس اگر زبانهٔ میزبان PiP با omnibox (`pv_load`/`load_tab`)، `nav_tab` (reload/back/forward) یا کلیک لینک ناوبری شود، سند تازه بدون attach بالا می‌آید: پنجرهٔ شناور صفحهٔ خام اسکرول‌پذیر بی‌نوار ابزار می‌شود و کارت پنجرهٔ اصلی همچنان «Playing in picture in picture» می‌ماند.
- اصلاح (یکی از دو مسیر، ساده‌تر را انتخاب کن و در گزارش بنویس):
  - **الف) ساده‌تر و ترجیحی:** پیش از هر ناوبری روی تب میزبان PiP (`load_tab` و `nav_tab`) اول `pip_close`/`pip_release_tab(id, ...)` (بازگشت تب به میزبان، بدون reload اضافه) و بعد ناوبری انجام شود؛ در نتیجه بعد از ناوبری زبانه عادی در مرورگر است. (همین رفتار برای reload/back/forward هم قابل قبول است.)
  - **ب)** یا cfg را در `PipWin` نگه دار و در handler بارگذاری موفق (`on_load` فاز finished) اگر همان id میزبان PiP است، attach را دوباره اجرا کن.
- تست: در `tests/pip-qt.js`/`pip-qt-probe.cpp` یا `tests/pip.js` یک assertion که این سناریو را قفل کند (مثلاً بعد از reload/load دوباره، یا PiP بسته شده و تب در میزبان است، یا attach فعال و نوار ابزار `#hl-pip-ui` موجود است — بسته به مسیری که انتخاب کردی).

### ۲) MINOR — `NEUTRAL_PROPS` ناقص
- `ui/pip.js` ~259-274: `backdrop-filter`, `-webkit-backdrop-filter`, `content-visibility` هم می‌توانند containing block برای `position:fixed` بسازند/به ارث بروند. به `NEUTRAL_PROPS` (با مقدار مناسب: `none`, `none`, `visible`) اضافه کن.

### ۳) MINOR — بازیابی اسکرول بعد از detach به resize میزبان وابسته است
- `ui/pip.js` ~787-797: `pip_close` اول `__hlPipPageDetach()` را eval می‌کند و بعد `return_to_host` (وب‌ویو هنوز اندازهٔ کوچک PiP دارد). بازیابی اسکرول فقط با rAF و `setTimeout(...,120)` انجام می‌شود و اگر resize میزبان دیرتر برسد، اسکرول clamp می‌شود.
- اصلاح: علاوه بر rAF/تایمر، یک listener موقت `resize` روی `window` بگذار که اولین resize بعدی (یا تا ۱ ثانیه) اسکرول ذخیره‌شده را دوباره اعمال کند و خودش را remove کند (و در attach بعدی/بستن پاک شود). در `src/main.rs` هم می‌توانی ترتیب را درست کنی: اگر ممکن است `return_to_host` را قبل از eval کردن detach انجام بده (بررسی کن که به وب‌ویو دست نمی‌برد) — یا هر دو.

### ۴) MINOR (تست) — تست‌های detach سست‌اند
- `tests/pip.js` ~477-486 و پروب Qt: بعد از detach assert کن که `data-hl-pip-anc` و `data-hl-pip-active` دیگر روی هیچ عنصری نیستند، `#hl-pip-ui`/`#hl-pip-style` حذف شده‌اند، و listenerهای اسکرول هم برداشته شده‌اند (مثلاً `window.dispatchEvent(new WheelEvent('wheel', {deltaY: 120}))` دیگر preventDefault نشود — یا با اندازه‌گیری `event.defaultPrevented === false` — و در پروب Qt بعد از detach با `scrollTo` دوباره صفحه اسکرول‌پذیر باشد). تست‌ها باید قبل از اصلاح مربوطه قرمز باشند/می‌بودند (منطقی assert کن، نه تشریفاتی).

### ۵) NIT (نیازی به کد نیست)
- `QWidget::move` روی Wayland ممکن است توسط compositor نادیده گرفته شود؛ همان رفتار قبلی است و پذیرفته شده. فقط یک خط در گزارش بنویس.

## پذیرش (همه را واقعاً اجرا کن و خروجی بده)

1. `node tests/pip.js` → سبز (با assertionهای جدید).
2. `node tests/pip-qt.js` → سبز (`xvfb-run` داخلش هست).
3. `node tests/browser-window.js && node tests/panels.js && node tests/vertical-tabs.js` → سبز.
4. `cargo build --release && cargo test --release` → سبز.
5. `git status --short` و `git diff --stat` را بده (کامیت نکن).

## گزارش پایانی (کوتاه، فارسی)
برای هر یک از ۱–۴: چه تغییر کرد (file:line) + خروجی واقعی دستورش؛ مسیر الف/ب در مورد ۱ و دلیل انتخاب؛ انحراف‌ها.
