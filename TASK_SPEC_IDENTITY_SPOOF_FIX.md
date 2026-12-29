# TASK_SPEC_IDENTITY_SPOOF_FIX.md — رفع یافته‌های ریویو opencode برای تسک هویت جعلی

**قبل از هر کاری، `README.md` ریشه را کامل بخوان — این قاعده برای هر پیام این نشست است، نه فقط پیام اول.**

> ریپو: `/data/Codes/hermes-lite`، HEAD = `70f1bc0`، درخت کاری همان پیاده‌سازی تسک `TASK_SPEC_IDENTITY_SPOOF.md` است (فایل‌های dirty و untracked قبلی مال همین تسک‌اند؛ دست نزن/پاک نکن). اسپک اصلی هم به‌روز شده (MAC بایت‌ها big-endian + بردار مرجع + قاعدهٔ هاست MAC وقتی تب فعال settings است).
> **کامیت نکن، تگ نزن، پوش نکن.** اپ زنده را ری‌استارت نکن. **با `ask_user_question` توقف نکن.**
> این یک دور اصلاحی است: فقط موارد زیر را درست کن و تست‌ها را کامل کن؛ چیزهای سالم را بازنویسی نکن.

## ۱) BLOCKER — MAC در پنل identity همیشه `—` بود

`identityMacDisplay()` هاست را فقط از تب فعال می‌گیرد، ولی پنل `#pbs-pane-identity` فقط وقتی دیده می‌شود که تب فعال `kind === 'settings'` باشد؛ پس `pvActiveWebHost()` همیشه `''` است و MAC هیچ‌وقت نمایش داده نمی‌شود (حتی seed ساخته نمی‌شود).

**قرارداد:**
- در `ui/app.js` متغیر `let idLastWebHost = '';` بساز. هر جا `renderStatusBar()` یا `renderPvChrome()` اجرا می‌شود (و در `renderStatusBar` قبل از returnهایی که برای حالت‌های غیر وب است) اگر تب فعال `web` و URL آن `http(s)` بود، `idLastWebHost = host` را به‌روز کن (از `pvUrlHost` نرمال‌شده).
- `identityMacDisplay()`: هاست = `pvActiveWebHost()`؛ اگر خالی بود `idLastWebHost`؛ اگر خالی بود اولین تب `kind==='web'` با URL `http(s)` در `pvState.tabs` (هاست نرمال‌شده)؛ اگر هیچ‌کدام `'—'`. بقیهٔ منطق (شرط `idEnabled`/`idMacEnabled`، ساخت seed و `saveConfig()`) مثل قبل.
- تست: در `tests/identity.js` سناریوی واقعی را تست کن: ابتدا `__previewState` با تب فعال web (`https://example.com/`) بده تا `idLastWebHost` پر شود، بعد `__previewState` با تب فعال `settings` (`kind:'settings', url:'hermes://settings/identity'`) بده و پنل identity را باز کن؛ در این حالت `#id-mac-val` باید MAC معتبر (نه `—`) نشان دهد. حالت با `idMacEnabled:false` یا بدون هیچ تب وب → `—`.

## ۲) MAJOR — ذخیره/اعمال config از پنجرهٔ undock

`detached_ipc` هیچ شاخهٔ `"config"` ندارد؛ پیام `{cmd:'config'}` پنجرهٔ جدا به `handle_browser_ipc` می‌افتد و دور ریخته می‌شود. پس در پنجرهٔ undock هیچ تنظیم هویتی ذخیره/اعمال نمی‌شود.

**قرارداد:**
- در `PreviewCtl::detached_ipc` (حدود خط 11365) شاخهٔ `"config"` اضافه کن که دست‌کم این‌ها را انجام دهد: `save_config(&msg["config"])`؛ محاسبهٔ `identity_sig`/`proxy_sig` و در صورت تغییر `self.apply_identity(&msg["config"])` (که خودش کش IP را پاک و اسکریپت/هدرها را به‌روز می‌کند)؛ اگر `proxy_changed` بود مثل هندلر اصلی `apply_proxy`/`apply_ssh_proxy` را روی نخ جدا با گزارش `window.__proxyError` اجرا کن؛ و `window.__pvConfigSync` را به webview اصلی چت (`self.chat`) هم بفرست تا کنترل‌ها/`config` پنجرهٔ اصلی همگام بماند (حداقل کلیدهای `id*` و `proxy*` و `theme/accent/lang/font/latinFont/mono/adBlock/showStatusBar/webForceDark/webPersianFont` را که در mirror موجود هست).
- در شاخهٔ `"config"` پنجرهٔ اصلی (حدود خط 13135) لیست کلیدهای mirror به پنجرهٔ undock را کامل کن: کلیدهای `proxyOn`, `proxyUpstream`, `proxyIran`, `proxyDirect` هم اضافه شوند (تا تغییر پروکسی از تنظیمات، کش/پیکربندی پنجرهٔ جدا را هم همگام/باطل کند) — کلیدهای `id*` الان هستند.
- هیچ‌کدام از رفتارهای موجود پنجرهٔ اصلی عوض نشود.

## ۳) MAJOR — toggle پروکسی و `pv_set_config_key` مسیر `proxyOn` هویت را دوباره اعمال نمی‌کنند

`toggle_proxy` (حدود خط 7451) و شاخهٔ `"proxyOn"` در `pv_set_config_key` (حدود خط 7929) فقط `apply_proxy`/`__pvConfigSync` را صدا می‌زنند، نه `apply_identity`؛ در نتیجه `proxyActive` در `g_identity_cfg` (هدرها) و `window.__hlIdentityCfg` (شیم صفحه‌های باز) و کش Rust قدیمی می‌ماند.

**قرارداد:**
- در `toggle_proxy` بعد از `save_config(&cfg)` و در شاخهٔ `"proxyOn"` بعد از ذخیره/اعمال پروکسی، `self.apply_identity(&cfg)` را هم صدا بزن (و کش IP پاک می‌شود).
- در `toggle_proxy` هم مثل الآن `window.__pvConfigSync({proxyOn: next})` به پنجره‌ها برود (موجود است؛ فقط مطمئن شو به undock هم می‌رسد طبق بند ۲).

## ۴) MINOR — نرمال‌سازی هاست IPv6 literal در چیپ IP

`new URL('http://[::1]/').hostname` مقدار `[::1]` می‌دهد؛ `pvUrlHost` کروشه را حذف نمی‌کند ولی Rust (`identity_norm_host`) پاسخ را با `host:"::1"` می‌دهد؛ در نتیجه pending/cache/DOM به‌هم می‌ریزد و چیپ روی `…` می‌ماند.

**قرارداد:**
- `pvUrlHost(url)` در JS: بعد از گرفتن `hostname`، trim/lowercase، حذف کروشه‌های `[` `]` از دو طرف (اگر بود)، و حذف نقطه‌های انتهایی — دقیقاً مثل `identity_norm_host` Rust. همهٔ کلیدهای `pvEgressCache`، `pvEgressPending` و مقایسه‌ها با همین تابع/نرمال‌سازی باشند. (پاسخ Rust هم با همان host نرمال‌شده می‌آید.)

## ۵) MINOR — باطل‌کردن کش JS خروجی و پاسخ‌های کهنه

- در `saveConfig()` در JS یک snapshot از `['proxyOn','proxyUpstream','proxyIran','proxyDirect']` نگه دار؛ اگر یکی از این کلیدها بین دو ارسال عوض شد: `pvEgressCache = {}; pvEgressPending = {};` و `renderStatusBar()` را صدا بزن تا درخواست تازه برود.
- در `window.__pvConfigSync` اگر هر یک از همین چهار کلید (یا `id*`) در `patch` بود، همین باطل‌سازی (کش + pending) را انجام بده و اگر `pvState.open` است `renderStatusBar()` را صدا بزن.
- **جلوگیری از پاسخ کهنه:** در هر درخواست `{cmd:'pv_egress_ip', host}` یک `seq` عددی (شمارندهٔ صعودی جاری JS، مثلاً `pvEgressSeq++`) بفرست و در `pvEgressSeqByHost[host]` ذخیره کن؛ Rust در `pv_egress_ip` فیلد `seq` را بخواند و در پاسخ `window.__egressIp({host, route, ip, error, seq})` همان را echo کند؛ در `__egressIp` اگر `res.seq !== pvEgressSeqByHost[host]` بود پاسخ را نادیده بگیر (نه کش نه DOM). (Rust: `seq` اختیاری است و در نبودش null/omitted — تست‌های موجود نباید بشکنند.)

## ۶) MINOR — ترتیب بایت MAC

طبق اسپک اصلی (که به‌روز شد): `b[4] = (h2>>>8)&255`, `b[5] = h2&255` (big-endian 16 بیت کم‌ارزش هش دوم). کد فعلی برعکس است. اصلاح کن و در `tests/identity.js` بردار دقیق را assert کن:
- `identityMacFor('0123456789abcdef', 'example.com') === 'E6:CC:E0:E6:4B:4E'` (و روی DOM با seed و host ثابت همین مقدار دیده شود). هر تست موجودی که مقدار MAC را چک می‌کند با این هم‌راستا کن.

## ۷) MINOR — به‌روزرسانی iframeهای باز هنگام تغییر cfg

`apply_identity` با `wv.eval` فقط فریم اصلی را eval می‌کند؛ iframeهایی که شیم دارند `state.cfg` قدیمی را نگه می‌دارند.

**قرارداد در `assets/identity-spoof.js`:**
- یک handler پیام روی `window` نصب کن (فقط یک بار، با نگه‌داشتن flag در `state`): اگر `event.data && event.data.__hlIdentityCfg && typeof event.data.__hlIdentityCfg === 'object'` بود، `state.cfg = event.data.__hlIdentityCfg` و سپس cfg را به فرزندان خودش (اگر `window.frames.length > 0`) با `frame.postMessage({ __hlIdentityCfg: state.cfg }, '*')` broadcast کن.
- تابع `broadcastCfg()` بساز که همین postMessage به `window.frames` را انجام می‌دهد (بدون خطا اگر frameها cross-origin باشند؛ postMessage با `'*'` امن است و خطا نمی‌دهد).
- در شیم: بعد از تنظیم `state.cfg = window.__hlIdentityCfg` در ابتدای اجرا: اگر `state.installed` بود، `broadcastCfg()` را صدا بزن و return کن؛ در اجرای اول (نصب wrapperها) هم در انتهای کار `broadcastCfg()` را صدا بزن. (کودک‌ها در DocumentCreation خودشان cfg را دارند؛ broadcast تضمین می‌کند اجرای مجدد شیم در فریم اصلی، همهٔ زیرفریم‌های باز را تازه کند و تغییرها به نوه‌ها هم برسد.)
- تست در `tests/identity-spoof.js`: یک صفحهٔ همان‌مبدأ با `<iframe>` که خودش شیم را اجرا می‌کند (سرور تست همان شیم را در iframe هم serve کند)؛ شیم را در اصلی با cfg اول eval کن، سپس با cfg دوم (`ua` متفاوت) دوباره eval کن؛ بعد از یک tick مطمئن شو `iframe.contentWindow.navigator.userAgent` مقدار جدید را دارد. (برای اطمینان از نصب شیم در iframe، همان `<script>` شیم را در HTML iframe هم بگذار.)

## ۸) NIT — تست‌های توخالی/ناکافی

- بررسی `userAgentData === undefined` در pages بدون secure context توخالی است. یک تست روی `http://localhost:PORT` (secure context در Chrome؛ host resolver لازم نیست) اضافه کن که در آن `navigator.userAgentData` native موجود است: با cfg `uaData:null` و active → `navigator.userAgentData === undefined`؛ با `on:false` → `navigator.userAgentData` شیء native برگردد (مثلاً `.platform` تعریف‌شده باشد).
- `out.localeDate` که در تست ثبت می‌شود را assert کن (یا حذفش کن) — assert معنادار: خروجی `toLocaleDateString`/`toLocaleString` روی یک تاریخ ثابت با تایم‌زون جعلی شامل سال/روز درست باشد.
- تست MAC در `tests/identity.js` را با تب فعال `settings` و `idLastWebHost` بنویس (بند ۱)، نه با تب جعلی web.
- تست `__pvConfigSync({proxyOn:...})`: pending پاک شود و درخواست `pv_egress_ip` تازه با `seq` جدید ارسال شود؛ پاسخ با `seq` قدیمی نادیده گرفته شود.
- تست پنجرهٔ undock: اگر تست خودکار Rust/JS برای IPC پنجرهٔ جدا سخت است، حداقل در گزارش بنویس کدام مسیر کد بررسی شد؛ `tests/browser-window.js` موجود باید پاس بماند.

## پذیرش

```bash
cd /data/Codes/hermes-lite
cargo build --release
cargo test --release identity_ 2>&1 | tail -30
node tests/identity.js
node tests/identity-spoof.js
node tests/status-bar.js
node tests/browser-window.js
```

## گزارش پایانی

کوتاه و فارسی: هر بند را با «انجام شد / انجام نشد + دلیل» و خروجی دستورهای پذیرش. کامیت/تگ/پوش نکن.
