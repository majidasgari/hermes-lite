# TASK_SPEC_IDENTITY_SPOOF.md — هویت جعلی مرورگر: IP دیده‌شده توسط سایت، تایم‌زون/موقعیت، مرورگر/OS، MAC تصادفی

**قبل از هر کاری، `README.md` ریشه را کامل بخوان — این قاعده برای هر پیام این نشست است، نه فقط پیام اول.**

> ریپو: `/data/Codes/hermes-lite`، شاخهٔ `main`، HEAD = `70f1bc0`، درخت تمیز است (فقط همین فایل `TASK_SPEC_IDENTITY_SPOOF.md` untracked است).
> تسک: افزودن قابلیت‌های هویت جعلی و نمایش IP به هرمس براوزر (پنل مرورگر هرمس لایت).
> **کامیت نکن، تگ نزن، پوش نکن.** اپ زندهٔ `hermes-lite` را ری‌استارت نکن، سرویس systemd را دست نزن، و تست شبکه‌ای واقعی (curl بیرونی) در پذیرش لازم نیست؛ فقط دستورهای بخش «پذیرش» را اجرا کن.
> **با `ask_user_question` توقف نکن؛ اگر جایی برخورد دیدی تصمیم معقول بگیر، چیز موجود را نشکن و یک خط در گزارش بنویس.**

## هدف کاربر (یک پاراگراف)

نوار وضعیت هرمس براوزر باید نشان بدهد سایت فعال چه IP‌ای از ما می‌بیند (مستقیم یا از پراکسی). در «تنظیمات مرورگر» یک صفحهٔ جدید «هویت و موقعیت» اضافه شود با کلید اصلی «جعل هویت (Fingerprint)» (پیش‌فرض خاموش)، تیک «فقط برای سایت‌هایی که از پراکسی رد می‌شوند» (پیش‌فرض تیک‌خورده)، انتخاب تایم‌زون، ورود دستی lat/long، انتخاب مرورگر و سیستم‌عامل با پیش‌نمایش User-Agent، و MAC تصادفی ساختگی برای هر سایت (فقط نمایش در پنل؛ سایت‌ها با JS نمی‌توانند MAC را بخوانند). ماکاپ تأییدشدهٔ کاربر در `~/.hermes/cache/scratch/identity-mock/mock.html` است؛ ظاهر، کلاس‌ها، ساختار و متن‌ها را از همان بردار (در این اسپک کامل آمده) و تغییرشان نده.

## تصمیم‌های تأییدشدهٔ کاربر (تغییرش نده)

1. ماکاپ کامل تأیید شد: چیپ IP در نوار وضعیت + صفحهٔ «هویت و موقعیت» در تنظیمات مرورگر؛ کلیک روی چیپ IP همان صفحه را باز می‌کند.
2. MAC: **فقط** یک MAC تصادفی ساختگی و پایدار برای هر سایت که در پنل نمایش داده می‌شود؛ نباید به‌صورت API غیراستاندارد داخل صفحه تزریق شود و MAC واقعی کارت شبکه هم دست نمی‌خورد.
3. `idScope` پیش‌فرض `'proxy'` است (تیک «فقط برای سایت‌هایی که از پراکسی رد می‌شوند» تیک‌خورده)؛ برداشتن تیک = اعمال روی همهٔ سایت‌ها.
4. کلید اصلی `idEnabled` پیش‌فرض `false` (خاموش) است؛ با خاموش بودن آن هیچ جعل هویتی (JS یا HTTP header) اعمال نمی‌شود.
5. مرورگرها: Chrome 134 / Edge 134 / Firefox 133 / Safari 18. سیستم‌عامل‌ها: Windows 11 / Windows 10 / macOS 15 / Linux / Android 14 / iOS 18.

## قرارداد بسته

### ۱) کلیدهای config (در `~/.config/hermes-lite/config.json` از راه `saveConfig()` موجود)

```js
idEnabled: false,        // bool، کلید اصلی
idScope: 'proxy',        // 'proxy' | 'all'
idTz: '',                // نام IANA، مثلا 'America/New_York'؛ خالی = تایم‌زون واقعی سیستم
idLat: '',               // رشته؛ خالی/نامعتبر = موقعیت واقعی
idLon: '',               // رشته؛ خالی/نامعتبر = موقعیت واقعی
idBrowser: 'chrome',     // 'chrome' | 'edge' | 'firefox' | 'safari'
idOs: 'linux',           // 'win11' | 'win10' | 'macos' | 'linux' | 'android' | 'ios'
idMacEnabled: true,      // bool
idMacSeed: '',           // hex 16 کاراکتری (8 بایت)؛ اگر خالی بود JS با crypto.getRandomValues می‌سازد و ذخیره می‌کند
```

- پیش‌فرض‌ها را در `config = Object.assign({ ... }, data.config || {})` در `ui/app.js` (حدود خط 4890) اضافه کن. همهٔ کنترل‌های این صفحه `saveConfig()` را صدا بزنند (نه `pv_set_config_key`) تا از مسیر موجود `"config"` در هندلر IPC اصلی عبور کند.
- lat/lon فقط وقتی اعمال می‌شوند که **هر دو** به f64 معتبر تبدیل شوند و `-90 <= lat <= 90` و `-180 <= lon <= 180`: `lat = parseFloat(idLat)`, `lon = parseFloat(idLon)`، با `isFinite`؛ اگر یکی نامعتبر/خالی بود هیچ‌کدام اعمال نمی‌شود (و خطای فرم لازم نیست).

### ۲) قاعدهٔ «سایت از پراکسی رد می‌شود» (باید در Rust، C++ و JS شیم **یکسان** باشد)

این معیار تصمیم می‌گیرد جعل هویت روی یک هاست اعمال شود یا نه، و چیپ IP کدام IP را نشان دهد:

```
proxyActive = (cfg.proxyOn !== false) && (cfg.proxyUpstream || '').trim() !== ''
host = normalize(hostname): lowercase، بدون پورت، بدون نقطهٔ انتهایی
host_is_direct(cfg, host):
  - host خالی → true
  - host امن/محلی: 'localhost'، '*.localhost'، '127.0.0.1'، '[::1]'، '::1'، هر IPv4 در 127.0.0.0/8،
    هر IPv4 در 10.0.0.0/8 یا 172.16.0.0/12 یا 192.168.0.0/16، یا '*.local' → true
  - هر خط غیرخالی و غیرکامنت cfg.proxyDirect (با trim):
      * شروع با 'domain:' → host == rest یا host.endsWith('.' + rest)
      * شروع با 'full:' → host == rest
      * شروع با 'keyword:' → host.includes(rest)
      * شروع با 'regexp:' یا 'geosite:' یا 'geoip:' → نادیده گرفته می‌شود (قابل ارزیابی محلی نیست؛ محدودیت پذیرفته‌شده)
      * توکن سادهٔ دامنه (بدون '/', ':' و نه فقط رقم و نقطه) → مثل 'domain:'
      * IP/CIDR ساده → فقط IPv4 دقیق (بدون '/') با host مقایسه می‌شود؛ CIDR نادیده
  - اگر cfg.proxyIran !== false (پیش‌فرض true) و host == 'ir' یا host.endsWith('.ir') → true (تقریب `geosite:category-ir`/`regexp:\.ir$`)
  - در غیر این صورت false
site_is_proxied(cfg, host) = proxyActive && !host_is_direct(cfg, host)
identity_applies(cfg, host) = cfg.idEnabled === true && (cfg.idScope === 'all' || site_is_proxied(cfg, host))
```

- محدودیت شناخته‌شده (در گزارش هم بنویس): دامنه‌های ایرانیِ فهرست `geosite:category-ir` که `.ir` نیستند ممکن است در این معیار «پروکسی» شمرده شوند؛ چون xray فقط در زمان اتصال آن‌ها را ارزیابی می‌کند. `proxyDirect` توکن‌های ساده/domain/full/keyword را دقیق پوشش می‌دهد.
- Rust: توابع خالص `identity_host_is_direct(cfg: &Value, host: &str) -> bool`، `identity_site_is_proxied`، `identity_applies` (عمومی/داخل `src/main.rs`).
- C++ (اینترسپتور هدرها) و JS شیم فقط بخش‌های لازم بالای همین قاعده را پیاده می‌کنند (بدون loopback خصوصی کامل در JS لازم است؟ بله همان قاعده را پیاده کن؛ ساده است).

### ۳) Rust — `src/main.rs`

همهٔ این‌ها را در همسایگی بخش routing proxy (بعد از `proxy_sig` حدود خط 1851) یا بخش PreviewCtl اضافه کن:

**الف) سازندهٔ User-Agent (`fn identity_ua(browser: &str, os: &str) -> &'static str` یا String)**

جدول توکن پلتفرم هر OS:

| os | توکن داخل پرانتز UA | `navigator.platform` | `Sec-CH-UA-Platform` | platformVersion | mobile |
|---|---|---|---|---|---|
| win11 | `Windows NT 10.0; Win64; x64` | `Win32` | `"Windows"` | `"15.0.0"` | false |
| win10 | `Windows NT 10.0; Win64; x64` | `Win32` | `"Windows"` | `"10.0.0"` | false |
| macos | `Macintosh; Intel Mac OS X 10_15_7` | `MacIntel` | `"macOS"` | `"15.0.0"` | false |
| linux | `X11; Linux x86_64` | `Linux x86_64` | `"Linux"` | `"6.0.0"` | false |
| android | `Linux; Android 14; Pixel 8` | `Linux armv8l` | `"Android"` | `"14.0.0"` | true |
| ios | `iPhone; CPU iPhone OS 18_0 like Mac OS X` | `iPhone` | `"iOS"` | `"18.0.0"` | true |

فرمول UA (رشته باید مو‌به‌مو یکی از این‌ها باشد):
- `chrome`: دسکتاپ: `Mozilla/5.0 (<token>) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36`
  - android: `Mozilla/5.0 (<token>) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Mobile Safari/537.36`
  - ios: `Mozilla/5.0 (<token>) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/134.0.0.0 Mobile/15E148 Safari/604.1`
- `edge`: رشتهٔ chrome همان OS + پسوند: دسکتاپ ` Edg/134.0.0.0` / android ` EdgA/134.0.0.0` / ios ` EdgiOS/134.0.0.0`
- `firefox`: دسکتاپ: `Mozilla/5.0 (<token>; rv:133.0) Gecko/20100101 Firefox/133.0`
  - android: `Mozilla/5.0 (Android 14; Mobile; rv:133.0) Gecko/133.0 Firefox/133.0`
  - ios: `Mozilla/5.0 (<token>) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/133.0 Mobile/15E148 Safari/605.1.15`
- `safari`: macos: `Mozilla/5.0 (<token>) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15`
  - ios: `Mozilla/5.0 (<token>) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1`
  - win11/win10/linux/android: همان قالب macos با توکن همان OS (عجیب ولی قطعی).

brands مرورگر برای `navigator.userAgentData.brands` و هدر `Sec-CH-UA`:
- chrome: `[["Chromium","134"],["Google Chrome","134"],["Not_A Brand","24"]]`
- edge: `[["Chromium","134"],["Microsoft Edge","134"],["Not_A Brand","24"]]`
- firefox/safari: خانوادهٔ غیرکرومیوم → userAgentData باید `undefined` شود و هدرهای `Sec-CH-UA*` خالی/حذف‌شده (پایین).

**ب) تست‌های واحد Rust (نام‌های دقیق؛ در `mod tests` حدود خط 13765 فقط اضافه کن)**
- `identity_ua_chrome_win11` → `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36`
- `identity_ua_edge_win10` → `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36 Edg/134.0.0.0`
- `identity_ua_firefox_linux` → `Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0`
- `identity_ua_safari_macos` → `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15`
- `identity_ua_chrome_android` → `Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Mobile Safari/537.36`
- `identity_host_is_direct_rules`: با cfg نمونه (`proxyOn:true, proxyUpstream:'socks5://127.0.0.1:10800', proxyIran:true, proxyDirect:"najm.ac\nfull:exact.test\nkeyword:sponsor"`): `localhost`, `127.0.0.1`, `192.168.1.5`, `digikala.ir`, `najm.ac`, `a.najm.ac`, `exact.test`, `sub.exact.test`(? دقت: full فقط تطابق دقیق است → `sub.exact.test` مستقیم **نیست** → false), `my-sponsor-site.com` → true؛ `example.com` → false. با `proxyIran:false`: `digikala.ir` → false. توکن `geosite:category-ir` و `regexp:...` نادیده گرفته می‌شوند.
- `identity_site_is_proxied_requires_upstream`: با `proxyUpstream:''` یا `proxyOn:false` → `identity_site_is_proxied` همیشه false؛ با cfg فعال: `example.com` true و `digikala.ir` false؛ `identity_applies` با `idScope:'all'` برای `digikala.ir` هم true می‌شود و با `idEnabled:false` همیشه false.
- `identity_script_embeds_cfg`: خروجی `identity_spoof_js(&cfg)` با `window.__hlIdentityCfg = ` شروع شود، UA جعلی را داشته باشد و متن `assets/identity-spoof.js` را شامل شود.
- `identity_parse_ip_cases`: `identity_parse_ip(" 20.52.29.153\n")` == `Some("20.52.29.153")`؛ `"37.148.72.91"` قبول؛ `"<html>"`، `""`، `"1.2.3"`، `"300.1.1.1"` رد؛ IPv6 ساده مثل `"2001:db8::1"` قبول. (انتخاب پایهٔ IPv4 ساده کافی است.)

**ج) شیم JS (`assets/identity-spoof.js`) + ساخت JS**

- فایل جدید `assets/identity-spoof.js` (با `include_str!("../assets/identity-spoof.js")` خوانده شود). محتوا: یک IIFE که در هر اجرا فقط از `window.__hlIdentityCfg` می‌خواند و wrapperها را **یک بار** نصب می‌کند؛ اجرای دوباره با cfg جدید فقط همان wrapperهای موجود را به cfg جدید وصل می‌کند (idempotent؛ wrapper روی wrapper سوار نمی‌شود). همه‌جا `try/catch` تا صفحهٔ سایت هرگز نشکند.
- `fn identity_payload(cfg: &Value) -> Value` JSON برای شیم:
  `{ on: bool, scope: "proxy"|"all", proxyActive: bool, proxyIran: bool, proxyDirect: string, tz: string, loc: [lat, lon] | null, ua: string | null, platform: string | null, uaData: null | { platform, mobile, brands: [[brand, version], ...], hi: { architecture, bitness, model, platformVersion, uaFullVersion, fullVersionList } } }`
  همه چیز از `idBrowser`/`idOs` جدول‌های بالا ساخته می‌شود (وقتی `idEnabled` خاموش است `ua:null` لازم نیست؛ ولی payload مستقل از enabled ساخته شود و `on` جدا باشد).
- `fn identity_spoof_js(cfg: &Value) -> String`: `format!("window.__hlIdentityCfg = {};\n{}", identity_payload(cfg), IDENTITY_SPOOF_JS)`.
- رفتار قابل مشاهدهٔ شیم (وقتی `on` و scope/هاست اجازه بدهد — `active()`):
  - **تایم‌زون** (اگر `cfg.tz` غیرخالی): `Intl.DateTimeFormat().resolvedOptions().timeZone === cfg.tz` (فقط وقتی `options.timeZone` صریح داده نشده باشد؛ اگر صریح داده شده دست نزن)؛ `Date.prototype.getTimezoneOffset()` باید آفست همان تایم‌زون را برای همان تاریخ برگرداند (با احترام به DST؛ مثلا `new Date('2026-01-15T00:00:00Z').getTimezoneOffset()===300` برای America/New_York و `new Date('2026-07-15T00:00:00Z')...===240`، برای Asia/Tokyo همیشه `-540`)؛ `Date.prototype.toLocaleString/toLocaleDateString/toLocaleTimeString` و `Intl.DateTimeFormat.prototype.format`/`formatToParts` پیش‌فرض روی تایم‌زون هدف کار کنند؛ `Date.prototype.toString/toTimeString` هم تایم‌زون جعلی را نشان بدهد (حداقل آفست درست؛ اختصار نام لازم نیست).
  - **موقعیت** (اگر `loc` غیرnull): `navigator.geolocation.getCurrentPosition(ok, err, opts)` و `watchPosition(ok, err, opts)` بدون درخواست اجازه، `ok` را ناهمگام (ایمیدیت/setTimeout 0) با `{ coords: { latitude, longitude, accuracy: 10, altitude: null, altitudeAccuracy: null, heading: null, speed: null }, timestamp: Date.now() }` صدا بزنند؛ `watchPosition` یک عدد صحیح برگرداند و `clearWatch` no-op باشد.
  - **UA/پلتفرم**: `navigator.userAgent === cfg.ua`؛ `navigator.appVersion === cfg.ua.replace(/^Mozilla\//, '')`؛ `navigator.platform === cfg.platform`؛ `navigator.userAgentData`: اگر `cfg.uaData === null` مقدار `undefined` (برای firefox/safari) وگرنه آبجکت با `brands`, `mobile`, `platform` و متد `getHighEntropyValues(hints)` که Promise با `architecture`, `bitness`, `model`, `platformVersion`, `uaFullVersion`, `fullVersionList`, `brands`, `mobile`, `platform` می‌دهد (همه از `cfg.uaData.hi`).
  - **هیچ چیز دیگری**: MAC تزریق نمی‌شود؛ به `navigator.sendBeacon`، canvas، WebGL و ... دست نزن.
  - وقتی `active()` false یا `location.protocol` `http:`/`https:` نباشد یا cfg نباشد: هیچ اثری ندارد؛ اگر قبلاً wrapper نصب شده، wrapperها با دیدن `active()===false` به رفتار اصلی مرورگر برگردند (native). بنابراین خاموش‌کردن `idEnabled` با eval مجدد هم اثر جعل را برمی‌دارد.
  - صفحه‌های `hermes://`/`about:`/`file:` هرگز نباید تغییر کنند.

**د) اعمال در PreviewCtl و چرخهٔ config**

- در `PreviewCtl` (حدود خط 5268 و ساختش حدود 12304):
  - متد `fn apply_identity(&self, cfg: &Value)`: `let http_cfg = identity_http_config(cfg); qt_ffi::identity_set_config(&http_cfg);` سپس `let js = identity_spoof_js(cfg);` و برای هر تب `kind == "web"`: `t.wv.set_identity_script(&js)` و `t.wv.eval(&js)` (eval برای اعمال فوری روی صفحات باز؛ wrapperها idempotent هستند). همچنین کش IP خروجی را باطل کن (بخش هـ).
  - در ساخت `PreviewCtl`، بعد از `pvctl.init_adblock()` و **قبل از** `restore_session`، `pvctl.apply_identity(&init_cfg);` را صدا بزن.
  - در `add_tab_kind_full_opt` بعد از ساختن `wv` (نمونهٔ `HqWebView`) برای تب وب: `wv.set_identity_script(&identity_spoof_js(&load_config()));` تا تب‌های جدید (شامل بازیابی‌شده‌ها) هم اسکریپت داشته باشند.
  - در هندلر `"config"` (حدود خطوط 12505–12560) کنار `proxy_changed`: یک `last_identity` با `identity_sig(cfg)` نگه دار (کلیدهای `idEnabled, idScope, idTz, idLat, idLon, idBrowser, idOs, idMacEnabled, idMacSeed` + `proxyOn, proxyUpstream, proxyIran, proxyDirect` چون روی قاعدهٔ هاست اثر دارند)؛ اگر عوض شد `apply_identity(&cfg)` و اگر `proxy_changed` بود هم `apply_identity` (کش IP تازه شود). `proxy_sig` موجود دست‌نخورده بماند.
  - `identity_sig(&cfg) -> String` خالص و ساده.

**هـ) نمایش IP سایت (چیپ نوار وضعیت)**

- ثابت‌ها و توابع Rust:
  ```rust
  const EGRESS_PROBE_URLS: [&str; 3] = ["https://icanhazip.com", "https://api.ip.sb/ip", "https://checkip.amazonaws.com"];
  fn identity_parse_ip(text: &str) -> Option<String>  // trim، اولین خط غیرخالی/JSON نبود؛ IPv4 معتبر یا IPv6 ساده
  fn identity_fetch_ip(proxy: Option<&str>) -> Result<String, String>
  ```
  - `identity_fetch_ip`: `ureq` با `timeout_global = 4s` و هدر `User-Agent: Mozilla/5.0 (X11; Linux x86_64)`، URLها به ترتیب؛ اولین پاسخ 200 با IP معتبر برگردان، وگرنه آخرین خطا.
  - **تلهٔ مهم:** ureq 3 به‌طور پیش‌فرض `Proxy::try_from_env()` را می‌خواند و روی این ماشین `HTTP_PROXY/HTTPS_PROXY` ست است. برای پروب **مستقیم** حتماً `.proxy(None)` را در `config_builder` صدا بزن (وگرنه «IP مستقیم» در واقع IP پروکسی است). برای پروب **پروکسی** `Proxy::new("http://127.0.0.1:10990")` (پورت `PROXY_PORT`).
  - کش: `Mutex<(std::time::Instant, HashMap<&'static str, Result<String, String>>)>` یا مشابه، TTL ۶۰ ثانیه، کلید `'proxy'`/`'direct'`؛ `apply_identity` کش را پاک کند. فقط `ip` موفق کش شود یا خطا هم با TTL کوتاه‌تر؛ ساده: هر دو با TTL ۶۰ث.
- IPC جدید در `handle_browser_ipc` (حدود خط 6977): `"pv_egress_ip"` با `host` (رشته). در نخ جدا (`let tx = self.js_tx.clone(); std::thread::spawn`):
  - `cfg = load_config()`؛ `route = if host خالی { "none" } else if identity_site_is_proxied(&cfg, host) { "proxy" } else { "direct" }`؛
  - اگر `route != "none"` از کش یا `identity_fetch_ip(Some("http://127.0.0.1:10990"))` برای proxy و `identity_fetch_ip(None)` برای direct؛
  - `tx.send(format!("window.__egressIp && window.__egressIp({})", json!({"host": host, "route": route, "ip": ip_opt, "error": err_opt})))`.
  - در `PANEL_CB` (حدود خط 13610) `"window.__egressIp"` اضافه شود و طول آرایه `11` شود تا پنجرهٔ جداگانه (undock) هم جواب بگیرد.
  - کلیک/تغییر تب نباید UI را بلاک کند.

### ۴) Qt / C++ — `qt/hermes_qt.cpp`، `qt/hermes_qt.h`، `src/qt_ffi.rs`

- در `src/qt_ffi.rs` (بخش extern حدود خطوط 169–205 و wrapperها حدود 940–1020):
  - `fn hq_identity_set_config(json: *const c_char);` + `pub fn identity_set_config(json: &str)`;
  - `fn hq_wv_set_identity_script(wv: *mut HqWebViewRaw, js: *const c_char);` + متد `HqWebView::set_identity_script(&self, js: &str)`.
- در `qt/hermes_qt.h` همین دو اعلان را کنار `hq_wv_set_user_styles`/`hq_wv_set_pip_script` (حدود خطوط 201–202) اضافه کن.
- در `qt/hermes_qt.cpp`:
  - `static std::shared_mutex g_identity_mutex; static QJsonObject g_identity_cfg;` کنار globals ادمبلاک (حدود خط 97).
  - `void hq_identity_set_config(const char *json)`: JSON را parse کن و زیر قفل replace کن (رشتهٔ خالی/نامعتبر = `{}`).
  - در `HqAdblockInterceptor::interceptRequest` (حدود خط 186): ابتدا (قبل از return مربوط به `g_adblock_enabled` و قبل از بررسی third-party) برای `http`/`https` تابع `identity_rewrite_headers(info)` را صدا بزن؛ منطق ادمبلاک بعد از آن عیناً مثل قبل بماند.
  - `identity_rewrite_headers(QWebEngineUrlRequestInfo &info)`:
    - cfg را زیر قفل کپی کن؛ اگر `on` نیست برگرد.
    - `host`: `info.firstPartyUrl().host()` اگر خالی بود `info.requestUrl().host()`؛ lowercase → با پیاده‌سازی همان قاعدهٔ بخش ۲ (`scope == "all"` یا `proxyActive && !direct(host)`) تصمیم بگیر.
    - اگر اعمال می‌شود: `info.setHttpHeader("User-Agent", ua.toUtf8())`؛ اگر خانواده کرومیوم (`uaData` غیر null): هدرهای `Sec-CH-UA`, `Sec-CH-UA-Mobile` ("?0"/"?1"), `Sec-CH-UA-Platform` (`"Windows"` با کوتیشن), `Sec-CH-UA-Platform-Version`, `Sec-CH-UA-Full-Version-List`, `Sec-CH-UA-Arch`, `Sec-CH-UA-Bitness`, `Sec-CH-UA-Model` را از cfg بگذار؛ اگر غیرکرومیوم: `Sec-CH-UA*` را با مقدار خالی (`QByteArray()`) ست کن (API کیوت امکان حذف هدر ندارد؛ این محدودیت را در گزارش یک خط بنویس). نام هدرها را با کیس استاندارد بده.
    - فقط اگر اعمال می‌شود دست بزن؛ صفحه‌های `hermes://` و loopback (که direct هستند) دست‌نخورده می‌مانند.
  - `hq_wv_set_identity_script(HqWebView *wv, const char *js)`: دقیقاً الگوی `hq_wv_set_user_styles`/`hq_wv_set_pip_script` (حدود خطوط 1995–2030): از `page->scripts()` اسکریپت‌های با نام `"hl-identity"` را حذف کن؛ اگر `js` غیرخالی است `QWebEngineScript` با نام `hl-identity`، `DocumentCreation`، `MainWorld`، `runsOnSubFrames(true)` اضافه کن.
  - `hq_wv_create`: تغییری لازم نیست (Rust بلافاصله بعد از ساخت `set_identity_script` را صدا می‌زند).

### ۵) HTML — `ui/index.html`

- **نوار وضعیت** (حدود خط 151، داخل `<footer id="pv-statusbar">`): `#pvs-ip` را به‌عنوان **اولین فرزند** `.pvs-end` (قبل از `#pvs-tabs`) اضافه کن؛ دقیقاً این ساختار (کلاس `pvs-btn pvs-ip` نه `on` ثابت؛ JS کلاس `proxy`/`direct` را می‌گذارد):

```html
<button id="pvs-ip" class="pvs-btn pvs-ip" type="button" hidden>
  <span class="pvs-ip-dot" aria-hidden="true"></span>
  <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"><circle cx="8" cy="8" r="5.3"/><path d="M2.8 8h10.4M8 2.7c1.6 1.5 2.4 3.2 2.4 5.3S9.6 11.8 8 13.3C6.4 11.8 5.6 10.1 5.6 8S6.4 4.2 8 2.7z"/></svg>
  <span id="pvs-ip-lbl" class="pvs-ip-lbl"></span>
</button>
```

- **تنظیمات مرورگر** (حدود خط 488، `#pbs-rail`): بعد از دکمهٔ `privacy` این دکمه اضافه شود:
  ```html
  <button class="ph-nav" data-pbs="identity" data-i18n="bsIdentity">Identity &amp; Location</button>
  ```
- **پنل جدید** `#pbs-pane-identity` (hidden) را در `#pbs-main` بین `#pbs-pane-privacy` و `#pbs-pane-sessions` (حدود خط 600) با دقیقاً این ساختار و شناسه‌ها اضافه کن (متن‌ها از `data-i18n`؛ رشته‌های پیش‌فرض انگلیسی مثل ماکاپ):

```html
<div class="pbs-pane" id="pbs-pane-identity" hidden>
  <p class="id-lead" data-i18n="idLead">Change the timezone, location, browser and OS that websites see. When the switch below is off, everything stays real.</p>
  <div class="pbs-card">
    <label class="pbs-row">
      <div>
        <div data-i18n="idEnable">Spoof identity (fingerprint)</div>
        <div class="pbs-note" data-i18n="idEnableNote">Timezone, location, browser/OS and random MAC</div>
      </div>
      <input id="id-enabled" type="checkbox">
    </label>
    <label class="pbs-row">
      <div>
        <div data-i18n="idScopeOnly">Only sites that go through the proxy</div>
        <div class="pbs-note" data-i18n="idScopeNote">Unchecked applies to all sites</div>
      </div>
      <input id="id-scope-only" type="checkbox">
    </label>
  </div>
  <div class="pbs-card">
    <div class="pbs-app-head" style="padding:12px 14px 0" data-i18n="idTimeSection">Time &amp; location</div>
    <div class="id-grid">
      <div class="id-field" style="grid-column:1/-1">
        <label for="id-tz" data-i18n="idTz">Timezone</label>
        <select id="id-tz" class="id-select"></select>
      </div>
      <div class="id-field">
        <label for="id-lat" data-i18n="idLat">Latitude (lat)</label>
        <input id="id-lat" class="id-input dir-ltr" type="text" inputmode="decimal" autocomplete="off" spellcheck="false" placeholder="35.6892">
      </div>
      <div class="id-field">
        <label for="id-lon" data-i18n="idLon">Longitude (long)</label>
        <input id="id-lon" class="id-input dir-ltr" type="text" inputmode="decimal" autocomplete="off" spellcheck="false" placeholder="51.3890">
      </div>
    </div>
    <p class="pbs-note" style="padding:0 14px 12px;margin:0" data-i18n="idLocNote">Location that sites read from navigator.geolocation; enter lat and long manually.</p>
  </div>
  <div class="pbs-card">
    <div class="pbs-app-head" style="padding:12px 14px 0" data-i18n="idBrowserSection">Browser &amp; OS</div>
    <div class="id-grid">
      <div class="id-field">
        <label for="id-browser" data-i18n="idBrowser">Browser</label>
        <select id="id-browser" class="id-select">
          <option value="chrome">Chrome 134</option>
          <option value="edge">Edge 134</option>
          <option value="firefox">Firefox 133</option>
          <option value="safari">Safari 18</option>
        </select>
      </div>
      <div class="id-field">
        <label for="id-os" data-i18n="idOs">Operating system</label>
        <select id="id-os" class="id-select">
          <option value="win11">Windows 11</option>
          <option value="win10">Windows 10</option>
          <option value="macos">macOS 15</option>
          <option value="linux">Linux</option>
          <option value="android">Android 14</option>
          <option value="ios">iOS 18</option>
        </select>
      </div>
    </div>
    <div id="id-ua-preview" class="id-ua-preview" dir="ltr"></div>
  </div>
  <div class="pbs-card">
    <div class="pbs-app-head" style="padding:12px 14px 0" data-i18n="idNetSection">Network address</div>
    <div class="id-mac-row">
      <div style="flex:1;min-width:0">
        <div data-i18n="idMac">Random MAC per site</div>
        <div class="pbs-note" data-i18n="idMacNote">Websites cannot read the real MAC via JavaScript; this is a fake random MAC shown in this panel.</div>
      </div>
      <input id="id-mac-enabled" type="checkbox">
    </div>
    <div class="id-grid" style="padding-top:10px">
      <div class="id-field" style="grid-column:1/-1">
        <label data-i18n="idMacVal">MAC for this site (fake)</label>
        <span id="id-mac-val" class="id-mac-val">—</span>
      </div>
    </div>
  </div>
</div>
```

### ۶) CSS — `ui/app.css`

بلوک زیر را اضافه کن (همان CSS ماکاپ تأییدشده؛ بعد از بلوک `.ssh-status` حدود خط 2220):

```css
/* Identity & Location pane + status-bar IP chip */
#pvs-ip[hidden] { display: none; }
#pbs-pane-identity > .pbs-card { flex: 0 0 auto; max-width: 680px; }
#pvs-ip .pvs-ip-lbl { font-family: var(--mono, ui-monospace, monospace); font-size: 10px; direction: ltr; unicode-bidi: embed; }
#pvs-ip .pvs-ip-dot { width: 6px; height: 6px; border-radius: 50%; background: #16a34a; flex: 0 0 auto; }
#pvs-ip.direct .pvs-ip-dot { background: #d97706; }
body[data-theme="dark"] #pvs-ip.direct .pvs-ip-dot { background: #fbbf24; }
body[data-theme="dark"] #pvs-ip .pvs-ip-dot { background: #4ade80; }
#pv-statusbar.narrow #pvs-ip { display: none; }
.id-lead { font-size: 12px; color: var(--muted); line-height: 1.7; margin: 0 2px; }
.id-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px 14px; padding: 12px 14px; }
.id-field { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.id-field label { font-size: 11.5px; color: var(--muted); }
.id-input, .id-select {
  border: 1px solid var(--border); border-radius: 7px; padding: 5px 9px;
  background: var(--input-bg); color: var(--text); font: inherit; font-size: 12.5px; outline: none;
  min-width: 0; width: 100%; box-sizing: border-box;
}
.id-input.dir-ltr { direction: ltr; font-family: var(--mono, ui-monospace, monospace); font-size: 11.5px; }
.id-ua-preview {
  margin: 0 14px 12px; padding: 8px 10px; border: 1px solid var(--border2); border-radius: 8px;
  background: var(--input-bg); color: var(--muted); font-family: var(--mono, ui-monospace, monospace);
  font-size: 10.5px; direction: ltr; text-align: left; word-break: break-all; line-height: 1.55;
}
.id-mac-row { display: flex; align-items: center; gap: 10px; padding: 11px 14px; border-bottom: 1px solid var(--border); }
.id-mac-val { font-family: var(--mono, ui-monospace, monospace); font-size: 11.5px; direction: ltr; color: var(--text); letter-spacing: .03em; }
#pbs-pane-identity .pbs-row input[type="checkbox"],
.id-mac-row input[type="checkbox"] {
  -webkit-appearance: none; appearance: none; position: relative; flex: 0 0 auto;
  width: 36px; height: 20px; margin: 0; border: 1px solid var(--border); border-radius: 999px;
  background: color-mix(in srgb, var(--text) 14%, transparent); cursor: pointer;
  transition: background 0.16s ease, border-color 0.16s ease;
}
#pbs-pane-identity .pbs-row input[type="checkbox"]::after,
.id-mac-row input[type="checkbox"]::after {
  content: ''; position: absolute; top: 2px; inset-inline-start: 2px; width: 14px; height: 14px;
  border-radius: 50%; background: #fff; box-shadow: 0 1px 2px rgba(0, 0, 0, 0.25); transition: transform 0.16s ease;
}
#pbs-pane-identity .pbs-row input[type="checkbox"]:checked,
.id-mac-row input[type="checkbox"]:checked { border-color: var(--accent); background: var(--accent); }
#pbs-pane-identity .pbs-row input[type="checkbox"]:checked::after,
.id-mac-row input[type="checkbox"]:checked::after { transform: translateX(16px); }
html[dir="rtl"] #pbs-pane-identity .pbs-row input[type="checkbox"]:checked::after,
html[dir="rtl"] .id-mac-row input[type="checkbox"]:checked::after { transform: translateX(-16px); }
body[data-theme="dark"] #pbs-pane-identity .pbs-row input[type="checkbox"]:checked::after,
body[data-theme="dark"] .id-mac-row input[type="checkbox"]:checked::after { background: #181818; }
```

نکته: `.pvs-ip-lbl` در حالت فشرده (`compact`) مخفی نمی‌شود (کلاسش `pvs-lbl` نیست) و در حالت `narrow` کل چیپ مخفی می‌شود — مطابق ماکاپ.

### ۷) JS — `ui/app.js`

- **i18n** هر دو دیکشنری (`I18N.en` حدود خط 120 و `I18N.fa` حدود خط 393) — دقیقاً این کلیدها/متن‌ها:

| key | en | fa |
|---|---|---|
| bsIdentity | Identity & Location | هویت و موقعیت |
| idLead | Change the timezone, location, browser and OS that websites see. When the switch below is off, everything stays real. | موقعیت، تایم‌زون، مرورگر و سیستم‌عاملی که سایت‌ها می‌بینند را تغییر بده. با خاموش بودن کلید زیر، همه چیز واقعی می‌ماند. |
| idEnable | Spoof identity (fingerprint) | جعل هویت (Fingerprint) |
| idEnableNote | Timezone, location, browser/OS and random MAC | تایم‌زون، موقعیت، مرورگر/سیستم‌عامل و MAC تصادفی |
| idScopeOnly | Only sites that go through the proxy | فقط برای سایت‌هایی که از پراکسی رد می‌شوند |
| idScopeNote | Unchecked applies to all sites | اگر تیک برداشته شود، روی همهٔ سایت‌ها اعمال می‌شود |
| idTimeSection | Time & location | زمان و موقعیت |
| idTz | Timezone | تایم‌زون |
| idTzReal | Real system timezone | زمان واقعی سیستم |
| idLat | Latitude (lat) | عرض جغرافیایی (lat) |
| idLon | Longitude (long) | طول جغرافیایی (long) |
| idLocNote | Location that sites read from navigator.geolocation; enter lat and long manually. | موقعیت مکانی که سایت از navigator.geolocation می‌بیند؛ دستی lat و long را وارد کن. |
| idBrowserSection | Browser & OS | مرورگر و سیستم‌عامل |
| idBrowser | Browser | مرورگر |
| idOs | Operating system | سیستم‌عامل |
| idNetSection | Network address | آدرس شبکه |
| idMac | Random MAC per site | MAC تصادفی برای هر سایت |
| idMacNote | Websites cannot read the real MAC via JavaScript; this is a fake random MAC shown in this panel. | سایت‌ها با جاوااسکریپت MAC واقعی را نمی‌بینند؛ این یک MAC تصادفی ساختگی است که در همین پنل نشان داده می‌شود. |
| idMacVal | MAC for this site (fake) | MAC این سایت (ساختگی) |
| sbIpProxy | IP the site sees (via proxy) | IP دیده‌شده توسط سایت (از پراکسی) |
| sbIpDirect | IP the site sees (direct) | IP دیده‌شده توسط سایت (مستقیم) |
| sbIpNone | IP the site sees | IP دیده‌شده توسط سایت |

- **بخش‌های قابل‌شناسایی**: `PV_SETTINGS_SECTIONS` (حدود خط 6519) `'identity'` را شامل شود؛ `PBS_TITLES` (حدود خط 9183) `identity: 'bsIdentity'`؛ در Rust `parse_internal_page_url` (حدود خط 3275) `"identity"` را در الگوهای مجاز `hermes://settings/<sub>` اضافه کن.
- **ساخت گزینه‌های تایم‌زون**: یک بار در `renderIdentityControls()`/`syncBrowserSettingsControls()`: اگر `#id-tz` هنوز پر نشده: اولین `<option value="">` با متن `t('idTzReal')`؛ سپس همهٔ `Intl.supportedValuesOf('timeZone')` (اگر موجود نبود آرایهٔ کوچک fallback: `UTC`, `Asia/Tehran`, `America/New_York`, `Europe/London`, `Asia/Tokyo`, `Asia/Dubai`)، مرتب‌شده با `localeCompare`؛ هر option value=text=zone id. مقدار انتخابی `config.idTz || ''` (اگر `idTz` مقداری خارج از فهرست باشد یک option اضافه برایش بساز). پس از تغییر زبان متن `idTzReal` را به‌روز کن.
- **همگام‌سازی کنترل‌ها** (`syncBrowserSettingsControls`, حدود خط 9184):
  `#id-enabled.checked = !!config.idEnabled`؛ `#id-scope-only.checked = config.idScope !== 'all'`؛ `#id-tz.value = config.idTz || ''`؛ `#id-lat.value = config.idLat || ''`؛ `#id-lon.value = config.idLon || ''`؛ `#id-browser.value = config.idBrowser || 'chrome'`؛ `#id-os.value = config.idOs || 'linux'`؛ `#id-mac-enabled.checked = config.idMacEnabled !== false`؛ `#id-ua-preview.textContent = identityUaFor(config.idBrowser, config.idOs)`؛ `#id-mac-val.textContent = identityMacDisplay()`.
- **هندلرها**: `#id-enabled`, `#id-scope-only`, `#id-browser`, `#id-os`, `#id-mac-enabled` روی `change`؛ `#id-tz` روی `change`؛ `#id-lat`/`#id-lon` روی `change` (و `input` فقط برای ذخیرهٔ تکمیلی لازم نیست): مقدار را در `config` بنویس، `syncBrowserSettingsControls()` را صدا بزن (پیش‌نمایش/MAC تازه شود) و `saveConfig()`. در آفلاین/بستن صفحه، مقادیر نامعتبر lat/lon هم ذخیره می‌شوند و Rust/شیم اعمال نمی‌کنند (قاعدهٔ بخش ۱).
- **UA پیش‌نمایش در JS**: تابع `identityUaFor(browser, os)` باید **دقیقاً** همان رشته‌های جدول بخش ۳‑الف را برگرداند (برای هر ۲۴ ترکیب). جدول‌ها را در JS هم داشته باش و با تست node تأیید کن: chrome/win11، edge/win10، firefox/linux، safari/macos، chrome/android.
- **MAC** (`identityMacFor(seed, host)`): الگوریتم قطعی:
  - `seed` رشتهٔ ۱۶ hex کاراکتری؛ `host` lowercase.
  - دو هش FNV-1a 32 بیتی روی رشته‌های `seed + ':' + host` و `seed + ':2:' + host`؛ بایت‌ها: `b[0..4]` از هش اول به ترتیب big-endian (`(h1>>>24)&255`، `(h1>>>16)&255`، `(h1>>>8)&255`، `h1&255`) و `b[4] = (h2>>>8)&255`، `b[5] = h2&255`. بایت ۰: `b[0] = (b[0] & 0xFC) | 0x02` (locally administered unicast). بردار مرجع: `seed='0123456789abcdef'`, `host='example.com'` → `E6:CC:E0:E6:4B:4E`.
  - خروجی: شش بایت با دو رقم هگز بزرگ‌جدا شده با `:` مثل `02:9A:4C:1F:7B:3E`.
  - `identityMacDisplay()`: اگر `!config.idEnabled || config.idMacEnabled === false` → `'—'`؛ هاست را این‌طور بگیر: هاست تب فعال اگر web و http(s) بود؛ وگرنه آخرین هاست وبِ فعال (متغیر `idLastWebHost` که هر بار تب فعال web با http(s) است در `renderStatusBar`/`renderPvChrome` به‌روز می‌شود — چون پنل identity فقط وقتی دیده می‌شود که تب فعال `settings` است)؛ وگرنه اولین تب web با http(s) در `pvState.tabs`؛ اگر هیچ‌کدام `'—'`؛ اگر `config.idMacSeed` خالی بود یک seed ۱۶ hex با `crypto.getRandomValues(new Uint8Array(8))` بساز، در `config.idMacSeed` بگذار و `saveConfig()` کن (یک بار)؛ سپس MAC را برگردان.
  - `renderStatusBar()` هم هنگام تغییر تب/هاست، مقدار MAC پنل را اگر باز است به‌روز کند (اگر `#id-mac-val` در DOM هست).
- **چیپ IP**:
  - در `renderStatusBar()` (حدود خط 7888): از تب فعال (همان `active`)، `isWeb = kind === 'web' && /^https?:/i.test(url)`؛ اگر `!isWeb` → `#pvs-ip.hidden = true` و `delete pvEgressCache[host]` لازم نیست؛ برگرد. وگرنه `#pvs-ip.hidden = false`، هاست را compute کن، اگر برای همان هاست جواب تازه (<60s) داریم اعمال کن، وگرنه متن `…` و `send({ cmd: 'pv_egress_ip', host })` (اگر برای همان هاست درخواست در جریان است تکرار نکن).
  - `window.__egressIp = (res) => { ... }`: `res = {host, route, ip, error}`؛ در کش `pvEgressCache[host] = {route, ip, error, at: Date.now()}`؛ اگر تب فعال فعلی همین هاست است DOM را به‌روز کن: `#pvs-ip-lbl.textContent = ip || '—'`؛ `#pvs-ip.classList.toggle('direct', route === 'direct'); #pvs-ip.classList.toggle('proxy', route === 'proxy');`؛ `title = t('sbIpNone')` که اگر route === 'proxy' → `t('sbIpProxy')`، direct → `t('sbIpDirect')` و در صورت خطا/ip خالی `title` همان هست (اختیاری: ` — ` + error). اگر `!ip` و `!error` → `…`.
  - هر ۶۰ ثانیه اگر `pvState.open && pvState.showStatusBar && !document.hidden` تب فعال web است، دوباره درخواست بفرست (یا در `__pvConfigSync` وقتی `proxyOn` عوض شد). ارسال دوباره برای همان هاست در جریان/تازه نباشد.
  - کلیک: `$('#pvs-ip').onclick = () => openBrowserSettings('identity');` (در بلوک هندلرهای نوار وضعیت حدود خط 9911 کنار `pvsPx`).
  - در `applyLang()` بعد از `renderPvChrome()`، `renderStatusBar()` را هم صدا بزن تا `title` چیپ به زبان جدید باشد اگر لازم بود (بررسی کن کدام تابع رندر نوار وضعیت را از `renderPvChrome` صدا می‌زند؛ همان مسیر کافی است به شرطی که `title` چیپ هم داخل `renderStatusBar` ست شود).
- **`window.__pvConfigSync`** (حدود خط 9980): کلیدهای `idEnabled`, `idScope`, `idTz`, `idLat`, `idLon`, `idBrowser`, `idOs`, `idMacEnabled`, `idMacSeed` را اگر در `patch` بودند در `config` اعمال کن و اگر صفحهٔ تنظیمات باز است `syncBrowserSettingsControls()` را صدا بزن (بدون ارسال config دوباره). کلید `proxyOn` موجود هم دست‌نخورده بماند.

### ۸) تست‌ها

**الف) `tests/identity.js`** (الگوی `tests/ssh-proxy.js` با Chrome headless و `<pre id="test-result">`؛ با `node tests/identity.js` اجرا می‌شود و در پایان `identity checks passed` چاپ کند). موارد اجباری:
1. `window.__boot({ config: { lang: 'fa' }, sessions: [], fonts: [] })`؛ باز کردن تنظیمات مرورگر و تب identity (`openBrowserSettings('identity')` یا کلیک `#pvs-ip` بعد از `__previewState`)؛ بررسی `#pbs-pane-identity` دیده و nav `identity` فعال است.
2. بعد از `syncBrowserSettingsControls`: `#id-enabled.checked === false`؛ `#id-scope-only.checked === true` (چون پیش‌فرض scope=proxy)؛ `#id-browser.value === 'chrome'`؛ `#id-os.value === 'linux'`؛ `#id-tz` حداقل دو `<option>` دارد و اولین option متن `t('idTzReal')` است؛ `#id-ua-preview` برابر UA کروم/لینوکس است.
3. تیک زدن `#id-enabled` → آخرین `{cmd:'config'}` در `__sent` دارای `config.idEnabled === true`؛ برداشتن `#id-scope-only` → `idScope === 'all'`؛ انتخاب `#id-browser=firefox`, `#id-os=linux` → پیش‌نمایش UA دقیق `Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0` و آخرین config این مقادیر را دارد؛ پر کردن `#id-lat='35.6892'`, `#id-lon='51.389'` + dispatch `change` → در config به‌صورت رشته ذخیره شده؛ انتخاب یک تایم‌زون (مثلا `Asia/Tokyo`) → `config.idTz === 'Asia/Tokyo'`.
4. MAC: با `idEnabled:true`، `idMacSeed:'0123456789abcdef'` و هاست فعال `example.com` در `pvState`، `#id-mac-val` یک MAC با الگوی `^([0-9A-F]{2}:){5}[0-9A-F]{2}$` است، بایت اول `(b & 0x02)` دارد و `b & 0x01 === 0` (unicast محلی)، و برای `digikala.com` مقدار متفاوت است؛ با `idMacEnabled:false` مقدار `'—'` است. (می‌توان MAC را از تابع درون تست یا خروجی DOM خواند.)
5. چیپ IP: `window.__previewState({ open:true, showStatusBar:true, tabs:[{id:1, active:true, kind:'web', url:'https://example.com/'}], active:1 })` → `#pvs-ip.hidden === false` و آخرین پیام `{cmd:'pv_egress_ip'}` با `host:'example.com'` ارسال شده؛ سپس `window.__egressIp({host:'example.com', route:'proxy', ip:'20.52.29.153', error:null})` → `#pvs-ip-lbl.textContent === '20.52.29.153'` و `#pvs-ip.classList.contains('proxy')`؛ برای تب غیر وب (`kind:'settings'`) چیپ hidden شود؛ کلیک `#pvs-ip` پیام `{cmd:'pv_settings_tab', section:'identity'}` بفرستد.
6. `applyLang` یا سوییچ زبان: title چیپ به رشتهٔ فارسی/انگلیسی عوض شود (حداقل بررسی وجود متن‌ها در `I18N`).

**ب) `tests/identity-spoof.js`** (`node tests/identity-spoof.js`؛ خروجی `identity-spoof checks passed`): شیم `assets/identity-spoof.js` را در یک صفحهٔ واقعی Chrome headless (با سرور HTTP موقت node و `--host-resolver-rules=MAP example.test 127.0.0.1` و `--no-proxy-server`؛ در تست spawn غیرهمگام تا سرور بلاک نشود — پروب‌شده کار می‌کند) اجرا کن و با `window.__hlIdentityCfg = ...` + eval متن شیم قبل از اسکریپت تست، موارد را assert کن:
1. `scope:'proxy'` روی هاست `example.test` (پروکسی، `proxyActive:true`): `navigator.userAgent === cfg.ua`؛ `navigator.platform`؛ `Intl.DateTimeFormat().resolvedOptions().timeZone === 'America/New_York'`؛ `new Date('2026-01-15T00:00:00Z').getTimezoneOffset() === 300` و `new Date('2026-07-15T00:00:00Z').getTimezoneOffset() === 240`؛ با تایم‌زون `Asia/Tokyo` آفست `-540`؛ `new Intl.DateTimeFormat('en-US', { timeZone: 'UTC' }).resolvedOptions().timeZone === 'UTC'` (صریح دست‌نخورده).
2. `navigator.geolocation.getCurrentPosition(ok)` با `{latitude:40.7128, longitude:-74.006}` و `watchPosition` مقدار عددی برمی‌گرداند و `clearWatch` خطا نمی‌دهد.
3. `navigator.userAgentData.platform === 'Windows'`, `mobile === false`, `brands` شامل `Google Chrome`، و `getHighEntropyValues(['platformVersion','uaFullVersion']).then(...)` مقادیر promise را می‌دهد (صفحه با await در async تست).
4. روی هاست مستقیم (`foo.ir` یا `direct.test` که در `proxyDirect` هست، همان سرور با host-resolver): شیم اعمال **نمی‌شود** (`navigator.userAgent !== cfg.ua` که مقدار واقعی headless است و `Intl.DateTimeFormat().resolvedOptions().timeZone` تایم‌زون واقعی سیستم است نه جعلی).
5. `scope:'all'` → روی همان هاست مستقیم اعمال می‌شود.
6. `on:false` → هیچ اعمالی نشود.
7. اجرای دوبارهٔ شیم با cfg جدید (`ua` عوض‌شده) → `navigator.userAgent` مقدار تازه را بدهد و `Intl.DateTimeFormat().resolvedOptions().timeZone` همچنان درست کار کند (wrapper روی wrapper نشود).
8. صفحهٔ `file://` یا `about:blank` هیچ تغییری نگیرد (`navigator.userAgent` همان واقعی بماند).
9. `uaData:null` (firefox/safari) → `navigator.userAgentData === undefined`.

**پ) تست‌های موجود**: `tests/status-bar.js` و `tests/panels.js` و `tests/internal-pages.js` باید همچنان پاس شوند (دست‌نخورده بمانند؛ اگر لازم شد فقط چیزی که شکست را درست کن و در گزارش بنویس).


## افزودهٔ کاربر (تایم‌زون → lat/long خودکار) — الزامی

وقتی کاربر در `#id-tz` تایم‌زون را عوض می‌کند، `idLat` و `idLon` هم **خودکار** به یک مختصات ثابتِ همان کشور/شهر (نمایندهٔ آن تایم‌زون) تغییر کنند و در ورودی‌های `#id-lat`/`#id-lon` و config ذخیره شوند. ورود دستی lat/lon بعد از آن آزاد است و فقط تغییر دوبارهٔ تایم‌زون آن را بازنویسی می‌کند.

- **Rust**: `fn identity_tz_coords() -> Value`: خواندن `/usr/share/zoneinfo/zone.tab` و سپس `/usr/share/zoneinfo/zone1970.tab`؛ هر خط غیرکامنت با tab جدا می‌شود: ستون ۱ کد کشور، ستون ۲ مختصات ISO 6709 (مثل `+3541+05122` یا `+353916+1394441` یا با منفی مثل `-3352+15113`)، ستون ۳ نام IANA تایم‌زون. نمایش به صورت آبجکت `{"Asia/Tehran": [35.683333, 51.366667], ...}` (درجه اعشاری با دقت ۶ رقم؛ اولی برنده، تکراری‌ها رد). `UTC` و `Etc/UTC` → `[0, 0]` اگر در فایل نبودند. نام فایل نبود → آبجکت خالی.
  - تابع خالص `fn parse_iso6709(s: &str) -> Option<(f64, f64)>` با تست واحد `identity_parse_iso6709_cases` (نمونه‌ها: `+3541+05122` → (35.683333, 51.366667)؛ `+353916+1394441` → (35.654444, 139.744722)؛ `-3352+15113` → (-33.866667, 151.216667)؛ شکل نامعتبر → None؛ تلورانس 1e-4).
  - در هر دو boot payload (`"boot"` حدود خط 12875 و boot پنجرهٔ براوزر حدود خط 10699) فیلد `"tzCoords": identity_tz_coords()` اضافه شود.
- **JS**: در `__boot`، `tzCoords` را در متغیر/`config`-جدا نگه دار (`window.__tzCoords` یا متغیر ماژول؛ در `data.tzCoords`). در هندلر `change` مربوط به `#id-tz`:
  ```js
  config.idTz = sel.value;
  const co = sel.value && tzCoords && tzCoords[sel.value];
  if (co) {
    config.idLat = String(Math.round(co[0] * 10000) / 10000);
    config.idLon = String(Math.round(co[1] * 10000) / 10000);
    $('#id-lat').value = config.idLat;
    $('#id-lon').value = config.idLon;
  }
  syncBrowserSettingsControls(); saveConfig();
  ```
  (اگر تایم‌زون خالی «زمان واقعی سیستم» انتخاب شد یا مختصات نبود، lat/lon دست‌نخورده بماند.)
  - در boot/تست وقتی `tzCoords` نیست آبجکت خالی در نظر گرفته شود.
- **تست (`tests/identity.js`)**: به `window.__boot(...)` فیلد `tzCoords: { 'Asia/Tokyo': [35.6544, 139.7448], 'America/New_York': [40.7127, -74.0059] }` بده؛ پس از انتخاب `#id-tz = 'Asia/Tokyo'` و dispatch `change`: `#id-lat.value === '35.6544'`، `#id-lon.value === '139.7448'`، و آخرین پیام `{cmd:'config'}` دارای `idLat === '35.6544'`, `idLon === '139.7448'`, `idTz === 'Asia/Tokyo'`؛ سپس ورود دستی lat/lon و `change` (بدون تغییر تایم‌زون) مقدار دستی را ذخیره کند؛ سپس تغییر تایم‌زون به `America/New_York` مقادیر را به `40.7127`/`-74.0059` بازنویسی کند.

## دست نزن

- کد و تست‌های موجود مرتبط با ادمبلاک/پروکسی/تب‌ها (به جز افزودن‌های مشخص‌شده در این اسپک: منطق `build_proxy_config`, `apply_proxy`, `apply_ssh_proxy`, `proxy_sig`, `hq_wv_set_user_styles`, `hq_wv_set_pip_script`, `adblock` دست‌نخورده بمانند).
- `ui/preview.js`، `ui/markdown.js`، `ui/pure-icons.js`، `ui/session-color.js`، `ui/pip.js`، `scripts/`، `README.md`، `TASK_SPEC_*.md` قبلی، `tests/*.js` موجود (فقط تست‌های جدید اضافه شوند).
- صفحات/پنل‌های موجود تنظیمات مرورگر و نوار وضعیت (به جز چیپ IP و آیتم nav جدید) — رشته‌ها و ظاهرشان عوض نشود.
- فایل `~/.config/hermes-lite/config.json` روی ماشین را دست نزن؛ تست‌ها فقط config ماک را در JS می‌سازند.

## پذیرش (این دستورها را اجرا کن و خروجی‌شان را در گزارش بگذار)

```bash
cd /data/Codes/hermes-lite
cargo build --release
cargo test --release identity_ 2>&1 | tail -40
node tests/identity.js
node tests/identity-spoof.js
node tests/status-bar.js
```

## گزارش پایانی

گزارش کوتاه فارسی: فهرست فایل‌های تغییرکرده + هر فایل جدید، خروجی هر دستور پذیرش (خلاصهٔ خطوط آخر)، هر انحراف از اسپک با دلیل (از جمله محدودیت حذف هدر `Sec-CH-UA*` در Qt و اینکه توکن‌های `geosite:/geoip:/regexp:` در `proxyDirect` قابل ارزیابی محلی نیستند)، و هر تصمیمی که خودت گرفتی.
