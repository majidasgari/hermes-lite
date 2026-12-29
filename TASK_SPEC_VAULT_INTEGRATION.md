# تسک: اتصال اختیاری گاوصندوق امن به هرمس‌لایت (مدیر رمز عبور + یادداشت/یادگیری)

**قبل از هر کاری، `AGENTS.md` ریشه را کامل بخوان — این قاعده برای هر پیام این نشست است، نه فقط پیام اول.** (این ریپو `AGENTS.md` ندارد؛ به جای آن `README.md` ریشه و همین فایل `TASK_SPEC_VAULT_INTEGRATION.md` را کامل بخوان و به آن‌ها عمل کن.)

## ممنوعیت‌ها (خط اول)

- **کامیت نکن، تگ نزن، پوش نکن.** نصب/ری‌استارت اپ هم وظیفهٔ من است (کاری با `~/.local/bin/hermes-lite` نداشته باش).
- `README.md` ریشه را کامل بخوان.
- فقط این فایل‌ها را تغییر بده: `src/main.rs`، `ui/index.html`، `ui/app.css`، `ui/app.js`، و یک فایل
  تست جدید `tests/vault-integration.js`. هیچ فایل دیگری را تغییر نده (نه `qt/*`، نه `tests/check.js`،
  نه `tests/browser-window.js`، نه `Cargo.toml` — وابستگی جدید اضافه نکن).
- در `git status --short` تغییرات uncommitted تسک اسکرین‌شیر و تسک کپی صفحه هست: `qt/hermes_qt.cpp/.h`،
  `src/qt_ffi.rs`، `tests/browser-window.js`، `tests/check.js`، `TASK_SPEC_PAGE_COPY.md`،
  `TASK_SPEC_SCREEN_SHARE.md`. دست نزن، برنگردان، `git checkout`/`git reset` نزن. داخل فایل‌هایی که تو هم
  ویرایش می‌کنی این hunkها مال همان تسک‌هاست و باید سالم بمانند: در `src/main.rs` بلوک `h.on_desktop_media`
  (حدود خط ۱۳۲۶۶) و دو خط `std_action(3)`/`std_action(5)` در منوی زمینهٔ صفحه (حدود خط ۱۳۳۸۰)؛ در `ui/app.js`
  کلیدهای `perm_screen` در هر دو دیکشنری `I18N.en`/`I18N.fa`.
- کد را خودسرانه «تمیزکاری» نکن؛ فقط قرارداد زیر را پیاده کن.

## پیش‌نیاز (تسک جدا در مخزن گاوصندوق)

پل مرورگر گاوصندوق باید دو مسیر تازه داشته باشد (تسک `TASK_SPEC_BROWSER_NOTES.md` در
`/data/Codes/secure-vault`): `GET /api/notes/folders` و `POST /api/notes/save`.
اگر این مسیرها 404 دادند، ابزار یادداشت باید با پیام «این نسخهٔ گاوصندوق این قابلیت را ندارد»
خاموش بماند و مدیر رمز عبور سالم کار کند.

منابع مرجع (اگر هارنس بیرون مخزن را می‌خواند؛ وگرنه بگو تا کپی کنم):
- افزونهٔ فایرفاکس (مکانیسم مرجع، همه‌چیز باید مثل آن باشد):
  `/data/Codes/secure-vault-browser/extension/content/content.js` (تشخیص فرم ورود/کارت، استایل
  Shadow DOM، پنل، نوار ذخیره، `TEXT`/`SAVE_TEXT`)، `extension/lib/totp.js` (تولید کد یکبارمصرف)،
  `extension/lib/vault-client.js` (claim/پورت/خطاها).
- سمت گاوصندوق: `/data/Codes/secure-vault/src/vault/api/browser.py` و `web/api.py`.

## نمای کلی (بخش‌های UX تأییدشده — ماکت: `~/.hermes/cache/scratch/vault-mock/template.html`)

دو قابلیت مستقل، هر دو پیش‌فرض **خاموش** و در زبانهٔ تازهٔ «گاوصندوق» تنظیمات مرورگر روشن می‌شوند:

1. **مدیر رمز عبور** (`vaultEnabled`) — همان مکانیسم افزونه: آیکون سپر ۲۲px کنار فیلدهای ورود/نام کاربری
   دومرحله‌ای/کد یکبارمصرف و روی «شماره کارت»؛ کلیک → پنل لیست ورودی‌های همان دامنه (یا کارت‌ها با
   بانک + ۴ رقم آخر)؛ کلیک روی ورودی → پر کردن نام کاربری، گذرواژه و **کد یکبارمصرف زنده** (۶ رقمی،
   `595 561`؛ یا کد ثابت اگر otp ثابت باشد). صفحهٔ درگاه شتاب (`shaparak.ir` و هر درگاه): شماره کارت
   (۱۶ رقمی یا چهار خانهٔ ۴ رقمی)، تاریخ انقضا (متن یا دو select)، CVV2، **رمز دوم** و صاحب کارت —
   همه با یک کلیک. بعد از ورود موفق: نوار ذخیرهٔ گذرواژه (ذخیره / الان نه / هرگز برای این سایت).
   حالت‌های خطا: قفل، در حال اجرا نیست، نسخهٔ قدیمی، خاموش. «باز کردن گاوصندوق» برنامهٔ گاوصندوق را باز می‌کند.
2. **یادداشت و یادگیری** (`vaultNotes`) — در صفحهٔ وب: انتخاب متن → قرص شناور «ذخیره در گاوصندوق»؛
   در چت: دکمهٔ سپر روی هر جواب + گزینهٔ «ذخیرهٔ چت در گاوصندوق» در منوی راست‌کلیک چت (سایدبار).
   هر سه همان دیالوگ را باز می‌کنند: پیش‌نمایش متن، عنوان قابل ویرایش، چیپ ۵ پوشهٔ اخیر + «پوشهٔ دیگر…»
   (انتخابگر با جست‌وجو)، تیک «افزودن به یادگیری»، ذخیره/انصراف.

## ۱) تنظیمات (کلیدهای config.json + زبانهٔ زبانه تنظیمات مرورگر)

کلیدهای تازه در `config` (ذخیره با `saveConfig()`؛ برای چک‌باکس‌های پنل از همان الگوی
`pv_set_config_key` که `#pbs-adblock` استفاده می‌کند بهره ببر):

- `vaultEnabled: false` — مدیر رمز عبور گاوصندوق
- `vaultNotes: false` — ابزار یادداشت/یادگیری
- `vaultRecentFolders: []` — تا ۵ مسیر مطلق پوشه، تازه‌ترین اول
- `vaultLearnLast: false` — آخرین حالت تیک «افزودن به یادگیری»
- پورت کشف‌شده فقط در حافظه نگه داشته می‌شود (نه در config).

در `ui/index.html`:
- در `#pbs-rail` یک دکمه بعد از «حریم خصوصی و امنیت»: `<button class="ph-nav" data-pbs="vault" data-i18n="bsVault">…`
- پنل `<div class="pbs-pane" id="pbs-pane-vault" hidden>` با دو `.pbs-card` دقیقاً مثل ماکت:
  - کارت «مدیر رمز عبور» (`pbs-card-title`): ردیف چک‌باکس `#pbs-vault-enabled` + ردیف `pbs-note` توضیح؛
    ردیف «وضعیت» `#pbs-vault-status` با نقطهٔ رنگی (`.statdot` سبز/زرد/قرمز)؛ ردیف «پورت» `#pbs-vault-port`
    (`127.0.0.1:8788 (خودکار)` یا «—»)؛ ردیف «برنامهٔ گاوصندوق» + دکمهٔ `#pbs-vault-open` («باز کردن»).
  - کارت «یادداشت و یادگیری»: ردیف چک‌باکس `#pbs-vault-notes` + ردیف توضیح.
- CSS در `ui/app.css`: `#pbs-pane-vault > .pbs-card { flex: 0 0 auto; max-width: 680px; }` (وگرنه
  کارت آخر در ارتفاع کم بریده می‌شود)، `.pbs-card-title`، `.pbs-note-row`، `.statdot`.
- وقتی پنل باز است (`setBrowserSettingsTab('vault')`) و هر ۵ ثانیه تا وقتی همان زبانه فعال است،
  `{cmd:'vault_status'}` بفرست و جواب `window.__vaultStatus` را در `#pbs-vault-status`/`#pbs-vault-port`
  بنشان (نگاشت وضعیت‌ها در بخش ۳). خاموش‌شدن هر دو کلید = یک درخواست هم به گاوصندوق نرود.

## ۲) کلاینت پل در Rust (`src/main.rs`)

همه‌چیز در `src/main.rs` (بدون crate تازه؛ `ureq = "3"` هست). هیچ‌کدام از این‌ها نباید UI را بلاک کند —
هر تماس HTTP روی thread جدا.

- `vault_probe() -> Option<u16>`: برای پورت‌های `8788..=8798` روی `127.0.0.1`:
  `GET /api/i18n?lang=fa` با timeout ~۸۰۰ms؛ معتبر اگر JSON آرایهٔ `_languages` و رشتهٔ `app.title` داشت
  (همان شرط `probePort` افزونه). اول پورت قبلی حافظه، بعد بقیه.
- `vault_claim(port) -> Result<String, String>`: `POST /api/session/claim` با هدر `X-Vault-Claim: 1`
  و بدنهٔ `{"scope":"browser"}`؛ اگر `scope != "browser"` یا توکن نداشت → خطای `bridge_missing`
  (توکن وب گاوصندوق هرگز ذخیره/استفاده نشود).
- در وضعیت اپ (کنار `pending_cred` در `PvState`/`PreviewCtl` — هرجا که state مشترک است) فقط در حافظه:
  `vault: Option<VaultClient { port: u16, token: Option<String> }>`. **هیچ‌جا روی دیسک/config/لاگ نوشته نشود.**
- `vault_call(method, path, body) -> Result<Value, VaultErr>` با هدر `X-Vault-Token`، timeout ~۵s،
  پشتیبانی JSON؛ روی 401 توکن را دور بریزد، یک بار دوباره claim کند و درخواست را تکرار کند.
  کدهای خطا مثل افزونه: `VAULT_NOT_RUNNING` (اتصال نشد)، `CLAIM_DENIED` (401/403 در claim)،
  `BRIDGE_MISSING` (404 روی `/api/autofill/` یا `/api/notes/` یا scope اشتباه)، `VAULT_LOCKED`
  (از پاسخ گاوصندوق)، `RATE_LIMITED`، `NOTE_UNAVAILABLE` (404 روی `/api/notes/*`).
  نمایش فارسی/انگلیسی پیام‌ها در UI از i18n؛ در رشتهٔ وضعیت/لاگ هیچ رمز یا توکنی ننشیند.
- **TOTP در Rust** (بدون crate جدید): SHA-1 خالص Rust (~۵۰ خط) + HMAC-SHA1 + دیکد Base32 (RFC 4648،
  حروف بزرگ، فاصله‌ها و `=` را بپذیر) + پارس `otpauth://...?secret=...` (پیش‌فرض SHA1/۶ رقم/۳۰ ثانیه)؛
  اگر مقدار otp یک کد عددی ۴ تا ۱۰ رقمی بود (کد پشتیبان/ثابت) همان برگردانده شود. امضای پیشنهادی:
  `totp_now(value: &str, now_secs: u64) -> Option<TotpCode { code: String, display: String, remaining: u32, period: u32 }>`
  نمایش گروهی ۳+۳ برای کد ۶ رقمی؛ `code` بدون فاصله. **فقط پس از `reveal` و فقط در Rust**؛ مقدار خام
  `otp` هرگز به صفحه تزریق نشود — به صفحه فقط `{code, display, remaining}` می‌رسد.
  تست واحد با بردارهای RFC 6238 (حداقل ۶ بردار) و پارس URI و کد ثابت و remaining.
- باز کردن گاوصندوق: اگر `/data/Codes/secure-vault/bin/secure-vault` اجراپذیر بود همان را spawn کن
  (مثل `Command::new(...).spawn()`)، وگرنه `http://127.0.0.1:{port}/` را در تب تازهٔ مرورگر باز کن.

### پروتکل صفحه → میزبان (داخل صفحهٔ وب)

اسکریپت تزریقی فقط از کانال موجود صفحه استفاده می‌کند:
`window.ipc.postMessage(JSON.stringify({cmd:'sv_call', host: location.hostname, id: <n>, method, args}))`.
در `on_ipc` موجود (`src/main.rs`، جایی که `cred_found`/`icon` هندل می‌شوند) **بعد از**
`ipc_host_trusted(&tab_host, claimed)` و بعد از `if private { return; }` شاخهٔ `sv_call` را اضافه کن:
روی thread جدا `vault_call`/اکشن را اجرا کن و جواب را با همان eval روی همان webview بفرست:
`window.__svReply(<id>, <json پاسخ>)`. (تب id را از closure همان `add_tab_kind_full_opt` بگیر؛ مثل
بقیهٔ جاهایی که `wv.eval` می‌شود.)

متدها (`method` مجاز؛ بقیه رد):

| method | پل | پاسخ به صفحه |
|---|---|---|
| `match` `{host}` | `POST /api/autofill/match` | `{ok, host, candidates:[{path,title,site,url,username,has_password,has_otp,score}]}` |
| `reveal` `{path, host}` | `POST /api/autofill/reveal` | `{ok, fields:{username,password}, totp:{code,display,remaining}|null}` — `otp` از fields حذف و در Rust به totp تبدیل می‌شود |
| `cards` | `GET /api/autofill/cards` | `{ok, cards:[{path,title,bank,last4,holder,has_cvv2}]}` |
| `reveal_card` `{path}` | `POST /api/autofill/reveal-card` | `{ok, fields:{number,expiry,cvv2,pin2,holder}}` |
| `save_check` `{host, username, password, url, title}` | `POST /api/autofill/save-check` | `{ok, state, path}` |
| `save` `{host, username, password, url, title}` | `POST /api/autofill/save` | `{ok, state, saved}` |
| `open_vault` | spawn برنامهٔ گاوصندوق | `{ok}` |
| `save_ignore` `{host}` | حافظهٔ نشست (HashSet در Rust) | `{ok}` |
| `save_allowed` `{host}` | آیا در ignore هست؟ | `{ok, ignored}` |
| `note_folders` | `GET /api/notes/folders` | `{ok, folders:[{path,name}]}` |
| `note_open` `{text, title, url}` | فوروارد به UI: `window.__vaultNoteOpen({kind:'page', text, sourceTitle:title, url})` | `{ok}` |
| `note_status` | آیا ابزار یادداشت روی گاوصندوق فعلی هست؟ | `{ok, available}` |

خطاها همیشه `{ok:false, error:{code, text}}` با `text` فارسی از i18n سمت Rust (یا از پاسخ گاوصندوق)
تا صفحه پیام درست نشان دهد.

### دستورات UI چت → Rust (IPC معمول `ui/app.js` مثل `pv_*`)

- `{cmd:'vault_status'}` → `window.__vaultStatus({state, port, notesAvailable})`؛ `state` یکی از
  `ok` (پل هست و قفل باز)، `locked`، `down`، `bridge_missing`.
- `{cmd:'vault_folders'}` → `window.__vaultFolders({ok, folders, error})`
- `{cmd:'vault_note_save', folder, title, content, learning}` → `window.__vaultNoteSaved({ok, path, learning, error})`
- `{cmd:'session_chat_rows', sid}` → `window.__chatRows(sid, [{role:'user'|'assistant', content}])` —
  از `state.db` **همهٔ** سطرهای آن نشست: `role IN ('user','assistant')`، `content` غیرخالی،
  `display_kind IS NULL`، بدون thinking؛ سطرهای ماشینی با همان فیلتر ایمیپورتر گاوصندوق رد شوند
  (شروع با `[IMPORTANT:`، `[System:`، `[CONTEXT COMPACTION`، `[PRIOR CONTEXT`، `[Cron delivery:`،
  `[The user attempted`)؛ ترتیب `ORDER BY id`. یک تابع خالص `chat_rows_filter(content: &str) -> bool`
  با تست واحد.
- هر دو دستور `session_*`/`vault_*` در هر دو handler اصلی و پنجرهٔ جدا (اگر جدا هست) ثبت شوند.

## ۳) اسکریپت داخل صفحه (`vault_script()` در `src/main.rs`)

در همان نقطۀ تزریقِ `cred_script` (پس از `load finished`، بلوک `if phase == 2`/همان‌جا که
`wv_l.eval(&cred_script(&creds))` صدا زده می‌شود) اضافه کن:

- شرط تزریق: `kind == "web"` و `!private` و `!url.starts_with("http://127.0.0.1:")` و
  (`cfg.vaultEnabled || cfg.vaultNotes`). اگر `config.vaultEnabled` **نیست**، بخش رمز اصلاً تزریق/فعال نشود؛
  اگر `vaultNotes` نیست، بخش انتخاب متن نباشد. اسکریپت باید idempotent باشد (`window.__svInit`).
- محتوای بخش رمز = پورت مستقیم از افزونه (`content.js`): `isVisible`، `passwordFields`،
  `usernameFieldFor`، `otpFieldFor`، `usernameOnlyFields`، `otpOnlyFields`، تشخیص کارت
  (`fieldHint`، `looksLikeCardNumber`، `splitCardBoxes`، `findCardForms`، `companionsFor`،
  `fillCardFields`، `setSelect`) و `findLoginForms` با فیلتر «صفحهٔ کارت، صفحهٔ ورود نیست».
  استایل‌ها (`STYLE`)، آیکون سپر ۲۲px، پنل ۲۴۰–۳۴۰px، نوار ذخیره، `TEXT`/`SAVE_TEXT` **عیناً**
  از افزونه (همان اعداد و رنگ‌ها: `#0f172a`/`#111827`/`#334155` …). ریشه در **Shadow DOM بسته**.
  هیچ پر کردن خودکار؛ فقط با کلیک. `lastFill` و `looksSignedIn` و `FAILURE_TEXT` و
  `OUTCOME_DELAY_MS=1500` و dedupe پنج‌ثانیه‌ای مثل افزونه؛ نوار ذخیره فقط بعد از ورود موفق و
  نه برای ورودی‌ای که خود گاوصندوق پر کرده؛ «هرگز» → `save_ignore`، دفعهٔ بعد `save_allowed` می‌پرسد.
- بخش یادداشت: شنوندهٔ `mouseup` (و `selectionchange` با debounce) — اگر `selection.toString().trim()`
  حداقل ۲ نویسه بود و در input/textarea نبود: قرص `.sv-pill` (استایل ماکت: `#111827`، گرد 999px،
  سپر ۱۴px + متن «ذخیره در گاوصندوق») بالای محدودهٔ انتخاب (rect) در همان Shadow DOM، داخل viewport clamp.
  کلیک → `sv_call note_open`. با اسکرول/کلیک بیرون/Escape محو شود. (اگر `note_folders` جواب
  `NOTE_UNAVAILABLE` داد، پیام «این نسخهٔ گاوصندوق این قابلیت را ندارد.» نشان بده.)
- الگوی تماس با میزبان: برای هر درخواست یک id صعودی، `pending` Map، جواب‌ها از `window.__svReply`
  که خود اسکریپت روی `window` می‌گذارد؛ timeout ۱۰s → پیام offline.
- در UI چت (همین‌جا در `app.js`): تعریف `window.__vaultNoteOpen` که دیالوگ یادداشت را باز کند.

## ۴) مدیر رمز داخلی وقتی گاوصندوق روشن است

قرارداد تأییدشده: وقتی `config.vaultEnabled === true`:
- `cred_script` تزریق **نشود** و `cred_found` نادیده گرفته شود (نوار `#pv-credsave` هیچ‌وقت باز نشود)؛
- پنل «رمزهای ذخیره‌شده» (`#pv-creds`) همچنان باز/ویرایش‌پذیر بماند ولی در بالای آن یک سطر راهنما
  (`vaultManagerActiveHint`) نشان داده شود.
وقتی `false` است: رفتار فعلی مو‌به‌مو دست‌نخورده، و هیچ بخش رمزِ `vault_script` تزریق نشود.

## ۵) UI یادداشت در چت (`ui/app.js` + `ui/app.css`)

### دکمهٔ روی جواب
- دکمهٔ `.msg-vault` (آیکون سپر ۱۴px، `title` از `t('vaultSaveMsg')`) روی هر `.msg.assistant`، در هر
  مسیر ساخت جواب (`appendAssistant`، `historyEl`، و هر جای دیگر که `.msg assistant` می‌سازد — با
  `grep -n "msg assistant" ui/app.js` همه را پیدا کن؛ دکمهٔ کپی/انشعاب الان در `copyBtn`/`branchBtn`
  هر سه جا کار می‌کند، همان الگو).
- CSS (قرارداد ماکت): `.msg-vault` کپی `.msg-branch` با همان ۲۴×۲۴ و `opacity:0`؛
  در RTL: کنار دکمهٔ کپی در `left:28px` (`html[dir="rtl"] .msg.assistant .msg-vault { right:auto; left:28px }`
  و **بدون** پوشاندن متن: `.msg.assistant { padding-inline-end: 54px; }`). در LTR آینه (`right:28px`).
  `body.read-aloud .msg.assistant.final`: دکمهٔ خواندن صدای بلند در `left:28px` است؛ آن را به `left:54px`
  ببر تا با دکمهٔ جدید قاطی نشود (فقط در RTL).
- کلیک → دیالوگ با متن `rawText.get(wrap)`؛ عنوان پیش‌فرض = اولین خط غیرخالی (بدون `#`/`>`/`*`
  ابتدایی، حداکثر ۶۰ نویسه)؛ متن یادداشت:
  `<answer>\n\n---\nمنبع: چت «<chatTitle>» — هرمس`.

### کل چت
- در `openSessionMenu` (راست‌کلیک روی ردیف چت در سایدبار) یک گزینه بعد از «انتقال به پروژه» و قبل از
  «حذف چت»: `mk(t('vaultSaveChat'), '', () => saveWholeChat(s))`.
- `saveWholeChat(s)`: `send({cmd:'session_chat_rows', session: s.id})`؛ در `window.__chatRows(sid, rows)`
  اگر `sid` هنوز نشست فعال/انتخاب‌شده است دیالوگ را باز کن با:
  عنوان = `s.title`؛ متن = 
  ```
  # <title>

  **کاربر:**
  <content>

  **دستیار:**
  <content>
  ...
  ---
  منبع: چت هرمس — <title> · <YYYY-MM-DD>
  ```
  (فقط نقش‌های برگشتی؛ بین پیام‌ها یک خط خالی.)

### دیالوگ یادداشت + انتخابگر پوشه (ساختار دقیقاً مثل ماکت)

- دیالوگ: `.modal-backdrop > .modal.vm-modal` با کلاس‌های واقعی `modal-title`/`modal-hint`/`modal-body`/
  `modal-input`/`modal-actions` (منوی بستن: کلیک روی backdrop یا Escape = انصراف).
  - عنوان: `t('vaultNoteTitle')`؛ hint: `t('vaultNoteHint')`.
  - برچسب «متن یادداشت» + `.vm-quote` (پیش‌نمایش ۷۶px با محوشدگی پایین).
  - برچسب «عنوان» + `input.modal-input` (قابل ویرایش، مقدار پیش‌فرض).
  - برچسب «پوشه» + `.vm-chips`: برای هر مسیر در `config.vaultRecentFolders` یک `button.vm-chip`
    (آخرین جزء مسیر به عنوان متن، مسیر کامل در `title`) که اولی `.on` است + `button.vm-chip.more`
    `＋ پوشهٔ دیگر…`؛ اگر فهرست خالی بود فقط دکمهٔ «پوشهٔ دیگر…» با متن `t('vaultNoteFolderLabel')`.
  - چک‌باکس `.vm-check`: «افزودن به یادگیری» + `.vm-hint`؛ حالت اولیه = `config.vaultLearnLast`.
  - دکمه‌ها: «ذخیره» (`primary`) / «انصراف».
  - «ذخیره»: `send({cmd:'vault_note_save', folder, title, content, learning})`؛ در جواب
    `window.__vaultNoteSaved`:
    - موفق: دیالوگ بسته، پوشه به اول `config.vaultRecentFolders` (یکتا، سقف ۵)، `config.vaultLearnLast`
      به‌روز، `saveConfig()`، و ردیف توست `.vm-toast` (سبز + «در گاوصندوق ذخیره شد: <path>»
      + اگر learning بود « · در چرخهٔ یادگیری ثبت شد» + لینک «باز کردن» که `{cmd:'vault_open_path', path}`
      می‌فرستد و Rust آن را با `open_path` در گاوصندوق باز می‌کند — یا ساده‌تر: لینک «باز کردن» =
      باز کردن برنامهٔ گاوصندوق (`vault_open_app`)، اگر مسیر مستقیم به SPA گاوصندوق ممکن نبود).
      توست ۶ ثانیه بعد محو شود.
    - ناموفق: همان دیالوگ باز بماند و خطا زیر دکمه‌ها با `t('vaultNoteFailed')` + متن خطا.
- انتخابگر پوشه («پوشهٔ دیگر…»): `send({cmd:'vault_folders'})`؛ در `window.__vaultFolders` یک دیالوگ
  `.modal.vm-modal` دوم روی همان backdrop: عنوان «انتخاب پوشه»، `input.modal-input` جست‌وجو
  (فیلتر کلاینتی روی `path`، حروف کوچک)، `.vm-flist` از `.vm-frow` (آیکون پوشه + نام + `.path` مسیر
  کامل)، کلیک = انتخاب (`.on`)، دکمه‌ها «انتخاب»/«انصراف». با «انتخاب» به دیالوگ اول برگرد و
  همان مسیر را چیپ `.on` کن (و بعد از ذخیرهٔ موفق وارد `vaultRecentFolders` می‌شود).
  اگر `folders` خالی/خطا بود پیام خطا در همان دیالوگ.
- پیاده‌سازی هر دو دیالوگ باید هم در تم روشن و هم تیره با توکن‌های `--*` تمیز باشد (CSS ماکت).

### CSS تازه (قرارداد بسته — عین این‌ها را به `ui/app.css` اضافه کن)

```css
.msg-vault { position: absolute; top: 2px; display: flex; align-items: center; justify-content: center;
  width: 24px; height: 24px; border: 0; border-radius: 7px; background: transparent; color: var(--muted); cursor: pointer; opacity: 0; }
.msg.assistant { padding-inline-end: 54px; }
.msg.assistant .msg-vault { right: 28px; }
html[dir="rtl"] .msg.assistant .msg-vault { right: auto; left: 28px; }
.msg:hover .msg-vault { opacity: .8; }
.msg-vault:hover { background: var(--btn); color: var(--text); opacity: 1; }
html[dir="rtl"] body.read-aloud .msg.assistant.final .msg-speak { left: 54px; }
.vm-modal { position: static; width: 470px; max-width: 100%; box-shadow: none; }
.vm-label { font-size: 12px; color: var(--muted); margin: 10px 0 4px; }
.vm-quote { border: 1px solid var(--border); background: var(--input-bg); border-radius: 10px; padding: 8px 11px;
  font-size: 13px; line-height: 1.85; color: var(--text); max-height: 76px; overflow: hidden; position: relative; }
.vm-quote::after { content: ""; position: absolute; inset-inline: 0; bottom: 0; height: 22px;
  background: linear-gradient(transparent, var(--input-bg)); }
.vm-chips { display: flex; flex-wrap: wrap; gap: 6px; }
.vm-chip { border: 1px solid var(--border); background: var(--card); color: var(--text); border-radius: 999px;
  padding: 4px 11px; font-size: 12px; cursor: pointer; display: inline-flex; gap: 6px; align-items: center; font-family: inherit; }
.vm-chip svg { width: 13px; height: 13px; opacity: .7; }
.vm-chip.on { border-color: var(--send); background: var(--btn); font-weight: 600; }
.vm-chip.more { border-style: dashed; color: var(--muted); }
.vm-check { display: flex; align-items: center; gap: 8px; font-size: 12.5px; margin-top: 12px; }
.vm-check input { width: 15px; height: 15px; margin: 0; }
.vm-hint { color: var(--muted); font-size: 11.5px; }
.vm-flist { border: 1px solid var(--border); border-radius: 10px; overflow: hidden; margin-top: 10px; max-height: 210px; overflow-y: auto; }
.vm-frow { display: flex; align-items: center; gap: 8px; padding: 8px 11px; font-size: 12.5px; border-bottom: 1px solid var(--border); cursor: pointer; }
.vm-frow:last-child { border-bottom: 0; }
.vm-frow.on { background: var(--btn); font-weight: 600; }
.vm-frow .path { color: var(--muted); font-size: 11px; margin-inline-start: auto; }
.vm-toast { display: flex; align-items: center; gap: 8px; font-size: 12.5px; }
.pbs-card-title { font-weight: 600; font-size: 13px; padding: 11px 14px; border-bottom: 1px solid var(--border); }
.pbs-note-row { display: block; padding-top: 4px; }
.pbs-note-row .pbs-note { display: block; }
.statdot { display: inline-block; width: 8px; height: 8px; border-radius: 50%; background: var(--dot-on); margin-inline-end: 6px; }
#pbs-pane-vault > .pbs-card { flex: 0 0 auto; max-width: 680px; }
```

### i18n (هر دو دیکشنری `I18N.fa` و `I18N.en` — هر دو زبان با هم اضافه شوند)

`bsVault`، `vaultManagerTitle`، `vaultEnabledSetting`، `vaultEnabledNote`، `vaultNotesSetting`،
`vaultNotesNote`، `vaultStatusLabel`، `vaultStatusOk`، `vaultStatusLocked`، `vaultStatusDown`،
`vaultStatusMissing`، `vaultStatusOff`، `vaultPortLabel`، `vaultPortAuto`، `vaultOpenApp`،
`vaultNoteTitle`، `vaultNoteHint`، `vaultNoteBodyLabel`، `vaultNoteTitleLabel`، `vaultNoteFolderLabel`،
`vaultNoteOtherFolder`، `vaultNoteLearning`، `vaultNoteLearningHint`، `vaultNoteSave`، `vaultNoteCancel`،
`vaultFolderPickTitle`، `vaultFolderSearchPh`، `vaultFolderPickBtn`، `vaultNoteSaved`،
`vaultNoteSavedLearning`، `vaultNoteFailed`، `vaultErrDown`، `vaultErrLocked`، `vaultErrMissing`،
`vaultSaveChat`، `vaultSaveMsg`، `vaultManagerActiveHint`.
متن‌های فارسی از ماکت برداشته می‌شوند (مثل «ذخیره در گاوصندوق»، «افزودن به یادگیری»،
«چرخهٔ مرور فاصله‌دار: ۱، ۲، ۴، ۸، ۱۶ و ۳۲ روز»، «ذخیرهٔ چت در گاوصندوق»، …).

## ۶) امنیت و کارایی (نقض هر بند = رد کار)

- توکن مرورگر فقط در حافظه؛ روی دیسک، `config.json`، محتوای پیام، لاگ یا `title` هیچ‌جا نوشته نشود.
- رمز عبور/کارت/کد فقط در حافظه و مستقیم در input؛ هیچ attribute، `data-*`، `console.log`،
  `storage` یا `sessionStorage`. مقدار خام `otp` هرگز وارد صفحه نمی‌شود (فقط کد تولیدشده).
- هیچ درخواستی به گاوصندوق بدون کنش کاربر (کلیک آیکون/ورودی/قرص/ذخیره) و هیچ درخواستی وقتی
  هر دو سوییچ خاموش‌اند. یک درخواست `vault_status` فقط وقتی زبانهٔ تنظیمات گاوصندوق باز است.
- تمام HTTP روی thread جدا؛ timeout پروب ۸۰۰ms، بقیه ۵s؛ خطای شبکه = پیام، نه panic/بلاک UI.
- عدم استفاده از مسیر `/api/autofill/*` وقتی `vaultEnabled=false`؛ و نه `/api/notes/*` وقتی `vaultNotes=false`.
- اسکریپت تزریقی در private tab و `http://127.0.0.1:` تزریق نشود؛ `sv_call` فقط بعد از
  `ipc_host_trusted` و هرگز متد ناشناس.

## ۷) تست و پایان کار

- بیلد: `cargo build --release` بدون خطا.
- تست واحد Rust (`cargo test --release`): TOTP (بردارهای RFC 6238، URI، کد ثابت، فلش‌های نمایش/remaining)،
  `chat_rows_filter`، اعتبارسنجی پاسخ claim (`scope=="browser"`)، پارس پاسخ `/api/notes/folders`.
- `tests/vault-integration.js` (فایل تازه؛ از هارنس موجود `tests/check.js` برای inline کردن
  `index.html`+CSS+JS و `window.ipc` استاب و `__boot` استفاده کن): باز شدن دیالوگ از
  `__vaultNoteOpen`، پنج چیپ اخیر + «پوشهٔ دیگر…»، چک‌باکس از `vaultLearnLast`، ارسال
  `vault_note_save` و به‌روزرسانی `vaultRecentFolders`، فیلتر انتخابگر پوشه، وجود دکمهٔ `.msg-vault`
  روی جواب، وجود گزینهٔ «ذخیرهٔ چت در گاوصندوق» در منوی راست‌کلیک، قالب متن کل چت، و تیک‌های پنل
  تنظیمات. اجرا: `node tests/vault-integration.js` باید با کد ۰ تمام شود.
- اگر خروجی هارنس به فایل بیرون مخزن (مثل مسیر افزونه) دسترسی نداشت، همان را در گزارش بگو.
- در پایان: `git diff --stat` و خلاصهٔ تست‌های سبز. نصب/ری‌استارت/کامیت با من.
