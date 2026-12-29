# TASK_SPEC_SPLIT_TABS_FIX2.md — رفع کوچک: هینت کشیدن زبانه در push_state مخفی می‌شود

**قبل از هر کاری، `README.md` ریشه را کامل بخوان — این قاعده برای هر پیام این نشست است، نه فقط پیام اول.**

> ریپو: `/data/Codes/hermes-lite`. درخت کاری همان پیاده‌سازی `TASK_SPEC_SPLIT_TABS.md` + `TASK_SPEC_SPLIT_TABS_FIX.md` است. **کامیت نکن، تگ نزن، پوش نکن.** اپ زنده را ری‌استارت نکن. **با `ask_user_question` توقف نکن.** فقط همین یک بند را درست کن.

## مسئله

بعد از دور اصلاحی، `apply_geometry` در خط اول `self.split_hint.hide()` را صدا می‌زند و `push_state_now` هم قبل از payload `sync_host_top()` → `apply_geometry()` را اجرا می‌کند. همچنین در `sync_content` هر بار که `split_wide` نیست `sync_split_overlays(false, 0, 0)` صدا زده می‌شود و آن هم در شاخهٔ `!wide` هینت را `hide()` می‌کند. نتیجه: وقتی کاربر یک زبانه را تا لبهٔ ناحیهٔ صفحه می‌کشد و هینت «ایجاد نمای تقسیم‌شده» دیده می‌شود، هر push_state/به‌روزرسانی (عنوان صفحه، پایان بارگذاری، دانلود و…) وسط درگ هینت را غیب می‌کند؛ JS فقط وقتی `edge` عوض شود `pv_split_hint` می‌فرستد، پس هینت تا وقتی اشاره‌گر از ناحیه بیرون/داخل نشود برنمی‌گردد.

## قرارداد

یک state برای هینت در `PreviewCtl`/`PvState` نگه دار، مثلاً `split_hint_edge: Cell<String>` (یا `Rc<Cell<...>>` مطابق سبک موجود): `pv_split_hint` که هینت را نشان می‌دهد edge را ذخیره کند و hide آن را خالی کند.

قاعدهٔ کلی: **push_state یا `sync_content`/`sync_split_overlays` با هندسهٔ بدون تغییر نباید هینت درگ را مخفی کند.** هینت فقط در این جاها hide شود:
- `pv_split_hint` با `edge` خالی/نامعتبر (همان الان)
- `pv_split_drop` (همان الان)
- بسته‌شدن پنل (`hide()`)، `html_fullscreen`، و `overlay` باز شدن (`set_overlay(true)`)
- تغییر واقعی هندسه در `apply_geometry` (یعنی `s.area_rect != prev_area_rect || s.host_rect != prev_host_rect` بعد از محاسبه — یا `flags_changed`)
- undock/dock (reparent)

پیاده‌سازی پیشنهادی:
- `apply_geometry`: `self.split_hint.hide()` اول تابع را بردار و در پایان (بعد از محاسبهٔ `rect_changed`/`flags_changed`) اگر `rect_changed || flags_changed || fullscreen_early` بود hide کن.
- `sync_split_overlays(...)`: در شاخهٔ `!wide` و حالت `!wide` داخل تابع، `self.split_hint.hide()` را بردار (hint مستقل از wide است؛ در حالت تک‌زبانه هم باید بماند).
- در `set_overlay(overlay)`: اگر `overlay` true است hint را hide کن. در `hide()` هم hint را hide کن.
- اگر جای دیگری `sync_split_overlays(false, …)` به‌خاطر overlay/close صدا زده می‌شود، hint را آن‌جا دستی hide نکن مگر در موارد بالا.

## پذیرش

1. `cd /data/Codes/hermes-lite && cargo build --release`
2. `cd /data/Codes/hermes-lite && cargo test --release split` (همه پاس)
3. `node tests/split-tabs.js` (پاس)
4. در گزارش: کد کوتاه هر تغییر (یک خط).

## گزارش پایانی (کوتاه، فارسی)

خروجی خام سه دستور + یک خط از هر تغییر. کامیت/تگ/پوش نکن.
