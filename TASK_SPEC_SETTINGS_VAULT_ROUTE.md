# تسک: مسیر (route) زیرتنظیمات «Vault» در تنظیمات مرورگر هرمس‌لایت

این تسک را در همان درخت کاری موجود (uncommitted) اعمال کن. **کامیت/تگ/پوش/نصب/ری‌استارت نکن.** فایل‌های دیگر درخت (تسک اسکرین‌شیر و تسک همگام‌سازی گاوصندوق) uncommitted هستند؛ به آن‌ها دست نزن و چیزی را برنگردان (`git checkout`/`git reset` نزن).

## مشکلی که کاربر گزارش داده
در تنظیمات مرورگر هرمس‌لایت، در بخش «Vault» وقتی هر checkbox (مثلا همگام‌سازی) را می‌زند، صفحه به تب «General» می‌پرد.

## ریشه (تأییدشده)
- در `ui/app.js` سکشن‌های تنظیمات `PV_SETTINGS_SECTIONS` (خط ~۷۱۹۰) شامل `'vault'` هست و `setBrowserSettingsTab('vault')` آدرس `hermes://settings/vault` را با `pv_set_internal_url` به Rust می‌فرستد و `pvInternalUrlSeen` را همان می‌گذارد.
- ولی در `src/main.rs` تابع `parse_internal_page_url` (خط ~۳۹۰۸) برای میزبان `settings` فقط این زیرمسیرها را canonical می‌کند: `appearance|dashboard|reading|privacy|identity|sessions|containers|scripts|shortcuts` — **`vault` در فهرست نیست**، پس `hermes://settings/vault` به `hermes://settings` (General) نرمال می‌شود. هر بار که state دوباره push شود (مثل `pv_set_config_key` بعد از tick)، JS آدرس تب را `hermes://settings` می‌بیند → `setBrowserSettingsTab('general')` و پرش به General.

## قرارداد بسته
1. در `src/main.rs` → `parse_internal_page_url`، `"vault"` را به فهرست زیرمسیرهای مجاز `settings` اضافه کن، طوری که `hermes://settings/vault` و `hermes://settings/vault/` هر دو به `Some(("settings", "hermes://settings/vault".to_string()))` نگاشت شوند. بقیهٔ نگاشت‌ها (از جمله `general` و نامعلوم → `hermes://settings`) دست‌نخورده بمانند.
2. بررسی کن جای دیگری از `src/main.rs` فهرست زیرمسیرهای settings را hardcode نکرده باشد (grep روی `"shortcuts"` / `settings/`) — اگر بود، همان‌جا هم `"vault"` را اضافه کن.
3. سمت JS تغییری لازم نیست مگر باگی ببینی؛ اگر تغییری دادی حداقلی باشد.
4. تست: در همان `mod tests` کنار تست‌های `parse_internal_page_url` (حدود خط ۲۱۶۵۰) این موارد را اضافه کن:
   - `parse_internal_page_url("hermes://settings/vault")` == `Some(("settings", "hermes://settings/vault".to_string()))`
   - `parse_internal_page_url("hermes://settings/vault/")` == همان
   - `parse_internal_page_url("hermes://settings/general")` == `Some(("settings", "hermes://settings".to_string()))` (بدون تغییر)
5. گزارش و تست‌ها:
   - `cargo build --release`
   - `cargo test --release` (خروجی خلاصه: تعداد pass/fail)
   - `node tests/check.js && node tests/vault-integration.js && node tests/vault-sync.js`
   خروجی خام را در گزارش بگذار.
