# تسک: همگام‌سازی خودکار هرمس‌لایت با گاوصندوق امن (تاریخچه/بوک‌مارک مرورگر + گفتگوها)

**قبل از هر کاری، `AGENTS.md` ریشه را کامل بخوان — این قاعده برای هر پیام این نشست است، نه فقط پیام اول.** (این ریپو `AGENTS.md` ندارد؛ به جای آن `README.md` ریشه و همین فایل `TASK_SPEC_VAULT_AUTO_SYNC.md` را کامل بخوان و به آن‌ها عمل کن.)

## ممنوعیت‌ها (خط اول)

- **کامیت نکن، تگ نزن، پوش نکن.** نصب/ری‌استارت اپ هم وظیفهٔ من است (کاری با `~/.local/bin/hermes-lite` نداشته باش).
- فقط این فایل‌ها را تغییر بده: `src/main.rs`، `ui/index.html`، `ui/app.js`، `ui/app.css`، و یک فایل تست تازه `tests/vault-sync.js`.
  هیچ فایل دیگری را تغییر نده (نه `qt/*`، نه `tests/check.js`، نه `tests/browser-window.js`، نه `Cargo.toml` — وابستگی جدید اضافه نکن؛ `ureq`، `rusqlite`، `serde_json`، `sha1`/هرچه لازم است را ببین اگر نبود بدون crate تازه حل کن).
- درخت الان تمیز است. کدهای گاوصندوق موجود را نشکن (`vault_script`، pending-login، `tests/vault-integration.js` باید سبز بمانند).
- با `ask_user_question` توقف نکن؛ اگر جایی برخورد دیدی تصمیم معقول بگیر و یک خط در گزارش بنویس.

## پیش‌نیاز پل گاوصندوق (تسک جدا در `/data/Codes/secure-vault`)

پل مرورگر دو مسیر `POST /api/sync/*` تازه می‌گیرد (اسپک آن جداگانه است). این تسک باید با نسخهٔ قدیمی گاوصندوق هم بی‌خطر کار کند:
هر ۴۰۴ روی `/api/sync/` = `VaultErr` با کد `BRIDGE_MISSING` (مثل `/api/autofill/`) و در UI پیام «این نسخهٔ گاوصندوق این قابلیت را ندارد».

قرارداد HTTP (توکن مرورگر در هدر `X-Vault-Token`، مثل بقیهٔ تماس‌های `vault_call`):

- `POST /api/sync/history` بدنه `{"entries":[{"url":str,"title":str,"visited_at":<ms>,"visit_count":int}]}` → `{"ok":true,"result":{"upserted":N}}`
- `POST /api/sync/bookmarks` بدنه `{"bookmarks":[{"url":str,"title":str,"category":str}],"remove":[url,...]}` → `{"ok":true,"result":{"upserted":N,"removed":M}}`
- `POST /api/sync/chats` بدنه `{"chats":[{"id":str,"title":str,"chat_time":<ms>,"source":"hermes","project":str,"model":str,"tags":[str],"messages":[{"role":"user"|"assistant","content":str,"timestamp":<ms>?,"thinking":str?}]}]}` → `{"ok":true,"result":{"saved":N,"skipped":M,"failed":[{"id":str,"code":str}]}}`
- `POST /api/sync/vault-now` بدنه `{}` → `{"ok":true,"result":{"started":bool,"reason":"throttled"|"running"|null}}`

خطاها همان پوشش `{ok:false,error:{code,message,details}}` بقیهٔ پل‌اند. سقف‌های سمت گاوصندوق: هر درخواست تاریخچه ≤ ۵۰۰ ردیف، بوک‌مارک ≤ ۵۰۰ + حذف ≤ ۵۰۰، گفتگو ≤ ۵۰ و ≤ ۴ میلیون کاراکتر محتوا در یک درخواست. `429`/`RATE_LIMITED` یعنی کمی بعد دوباره.

## ۱) کلیدهای config (پیش‌فرض‌ها + مجوزها)

کلیدهای تازه در `config` (همان الگوی `vaultEnabled`/`vaultNotes`):

- `vaultSyncBrowser: false` — تاریخچه و بوک‌مارک‌های هرمس براوزر
- `vaultSyncChats: false` — گفتگوهای هرمس
- `vaultSyncInterval: 30` — دقیقه؛ مقادیر مجاز `[15,30,60,180,360,720,1440]` (هر ۱۵ دقیقه … روزانه)
- `vaultSyncTrigger: true` — بعد از هر ارسال، `POST /api/sync/vault-now` هم صدا زده شود
- `vaultSyncThinking: false` — تیک «ثبت thinking در گفتگوها»؛ **پیش‌فرض خاموش و هیچ thinking نوشته/سینک نشود**

جاهایی که باید کلیدها را اضافه کنی:
- `src/main.rs` `pv_set_config_key`: فهرست `allowed` (~خط ۱۰۹۴۶) و دو فهرست `mirror` (~۱۵۰۶۱ و ~۱۷۱۱۳) — هر ۵ کلید.
- `ui/app.js` پیش‌فرض‌های `__boot` (همان‌جا که `vaultEnabled: false, vaultNotes: false, ...` است).
- `syncBrowserSettingsControls()` در `ui/app.js` (~۱۰۵۶۰) مقادیر ۵ کنترل تازه را از `config` پر کند.

## ۲) کارت تنظیمات (HTML دقیقاً همین — داخل `#pbs-pane-vault` بعد از کارت «یادداشت و یادگیری»)

```html
        <div class="pbs-card">
          <div class="pbs-card-title" data-i18n="vaultSyncTitle">Auto sync</div>
          <label class="pbs-row">
            <span data-i18n="vaultSyncBrowser">Browser history &amp; bookmarks</span>
            <input id="pbs-sync-browser" type="checkbox">
          </label>
          <label class="pbs-row">
            <span data-i18n="vaultSyncChats">Hermes chats</span>
            <input id="pbs-sync-chats" type="checkbox">
          </label>
          <div class="pbs-row">
            <span data-i18n="vaultSyncInterval">Sync interval</span>
            <select id="pbs-sync-interval" class="id-select">
              <option value="15" data-i18n="vaultSyncMin15">Every 15 minutes</option>
              <option value="30" data-i18n="vaultSyncMin30">Every 30 minutes</option>
              <option value="60" data-i18n="vaultSyncHour1">Every hour</option>
              <option value="180" data-i18n="vaultSyncHour3">Every 3 hours</option>
              <option value="360" data-i18n="vaultSyncHour6">Every 6 hours</option>
              <option value="720" data-i18n="vaultSyncHour12">Every 12 hours</option>
              <option value="1440" data-i18n="vaultSyncDaily">Daily</option>
            </select>
          </div>
          <label class="pbs-row">
            <span data-i18n="vaultSyncTrigger">Run the vault's own sync after each send</span>
            <input id="pbs-sync-trigger" type="checkbox" checked>
          </label>
          <div class="pbs-row pbs-note-row">
            <span class="pbs-note" data-i18n="vaultSyncTriggerNote">Off = only write to the vault; it reaches other devices the next time the vault syncs.</span>
          </div>
          <label class="pbs-row">
            <span data-i18n="vaultSyncThinking">Include thinking in chats</span>
            <input id="pbs-sync-thinking" type="checkbox">
          </label>
          <div class="pbs-row pbs-note-row">
            <span class="pbs-note" data-i18n="vaultSyncThinkingNote">Off by default: only your messages and the assistant answers are stored. On = the model's reasoning text is stored and synced too.</span>
          </div>
          <div class="pbs-row">
            <span data-i18n="vaultSyncLast">Last sync</span>
            <span class="muted" id="pbs-sync-last">—</span>
          </div>
          <div class="pbs-row">
            <span data-i18n="vaultSyncNowLabel">Now</span>
            <button class="pb-btn" id="pbs-sync-now" type="button" data-i18n="vaultSyncNow">Sync now</button>
          </div>
        </div>
```

CSS تازه لازم نیست (کلاس‌های `pbs-row/pbs-note-row/pbs-card/id-select/pb-btn` هستند). اگر جا افتاد فقط همین اضافه شود:
`#pbs-pane-vault #pbs-sync-last { text-align: end; }` — نه چیز دیگر.

### i18n (هر دو دیکشنری `I18N.fa` و `I18N.en` — دقیقاً این کلیدها)

فارسی (از ماکت تأییدشده):
```
vaultSyncTitle: 'همگام‌سازی خودکار'
vaultSyncBrowser: 'تاریخچه و بوک‌مارک‌های مرورگر'
vaultSyncChats: 'گفتگوهای هرمس'
vaultSyncInterval: 'بازهٔ همگام‌سازی'
vaultSyncMin15: 'هر ۱۵ دقیقه'
vaultSyncMin30: 'هر ۳۰ دقیقه'
vaultSyncHour1: 'هر ساعت'
vaultSyncHour3: 'هر ۳ ساعت'
vaultSyncHour6: 'هر ۶ ساعت'
vaultSyncHour12: 'هر ۱۲ ساعت'
vaultSyncDaily: 'روزانه'
vaultSyncTrigger: 'همگام‌سازی خود گاوصندوق هم بعد از هر ارسال انجام شود'
vaultSyncTriggerNote: 'خاموش = فقط نوشتن در گاوصندوق؛ دفعهٔ بعد که گاوصندوق سینک کرد به دستگاه‌های دیگر می‌رسد.'
vaultSyncThinking: 'ثبت thinking در گفتگوها'
vaultSyncThinkingNote: 'پیش‌فرض خاموش است: فقط پیام‌های تو و جواب‌های دستیار نوشته می‌شود. روشن = متن استدلال مدل هم نوشته و همگام می‌شود.'
vaultSyncLast: 'آخرین همگام‌سازی'
vaultSyncNowLabel: 'همین حالا'
vaultSyncNow: 'اکنون همگام‌سازی کن'
vaultSyncNever: 'هنوز انجام نشده'
vaultSyncRunning: 'در حال همگام‌سازی…'
vaultSyncSummary: '{b} بوک‌مارک، {h} بازدید، {c} گفتگو'
vaultSyncAgoMin: '{n} دقیقه پیش'
vaultSyncAgoHour: '{n} ساعت پیش'
vaultSyncAgoDay: '{n} روز پیش'
vaultSyncDown: 'گاوصندوق در حال اجرا نیست'
vaultSyncLocked: 'گاوصندوق قفل است'
vaultSyncMissing: 'این نسخهٔ گاوصندوق این قابلیت را ندارد'
```
انگلیسی معادل روان آن‌ها (Auto sync / Browser history & bookmarks / Hermes chats / Sync interval / Every 15 minutes … / Last sync / Now / Sync now / Never / Syncing… / {b} bookmarks, {h} visits, {c} chats / {n} min ago / …).

### رفتار JS

- چک‌باکس‌ها و سلکت: در `onchange` مقدار را در `config.*` بنشان و `send({cmd:'pv_set_config_key', key, value})` بکن (عدد بازه با `Number(...)`). `vaultSyncTrigger`/`vaultSyncThinking` بولین.
- دکمهٔ `#pbs-sync-now`: `send({cmd:'vault_sync_now'})`.
- پولینگ: در `refreshVaultStatusNow()` (فقط وقتی زبانهٔ vault باز است) علاوه بر `vault_status` اگر `config.vaultSyncBrowser || config.vaultSyncChats` باشد `{cmd:'vault_sync_status'}` هم بفرست. اگر هر دو خاموش‌اند نه `vault_status` نه `vault_sync_status` به گاوصندوق نرود؛ در همان حالت `#pbs-sync-last` = «—».
- `window.__vaultSyncStatus(st)`: `st = {state:"off"|"ok"|"locked"|"down"|"bridge_missing", running:bool, last:ms, sent:{bookmarks,history,chats}, error:str}`. رندر `#pbs-sync-last`:
  - `state==="off"` → «—»
  - `running` → `t('vaultSyncRunning')`
  - `state==="locked"` → `t('vaultSyncLocked')`؛ `down` → `t('vaultSyncDown')`؛ `bridge_missing` → `t('vaultSyncMissing')`
  - وگرنه اگر `last>0`: `t('vaultSyncAgoMin'|'AgoHour'|'AgoDay')` + « · » + `t('vaultSyncSummary', {b: sent.bookmarks, h: sent.history, c: sent.chats})`؛ اگر `last===0` → `t('vaultSyncNever')`.

## ۳) موتور همگام‌سازی در `src/main.rs`

### وضعیت و فایل state

- یک thread پس‌زمینهٔ دائمی `vault_sync_loop` در راه‌اندازی اپ (کنار بقیهٔ threadهای startup) که هر ۲۰ ثانیه بیدار می‌شود (`sleep(20s)`) و `vault_sync_tick(&shared, force=false)` را صدا می‌زند. هیچ کار سنگینی روی thread UI نیست.
- state در `~/.local/share/hermes-lite/vault-sync.json` (نوشتن اتمیک tmp+rename؛ فقط worker می‌نویسد) با شکل:
  `{"last_attempt_ms":0,"last_ok_ms":0,"last_error":"","last_sent":{"bookmarks":0,"history":0,"chats":0},"history":{"<url>":<last_visit_secs>},"bookmarks":{"<url>":"<title>\u0000<category>"},"chats":{"hermes-<sid>":[<count>,<last_ts>,<last_len>]}}`
  مسیرش `home()` نزدیک بقیهٔ مسیرهای اپ.
- `running` در حافظه (`AtomicBool`) است؛ `vault_sync_tick` اگر قبلاً در حال اجراست برمی‌گردد. `vault_sync_now` (IPC) `force` را ست می‌کند و worker همان لحظه (یا در بیداری بعدی ≤ ۲۰ ثانیه) اجرا کند؛ برای حس «فوری»، `vault_sync_now` می‌تواند مستقیماً یک thread جدا بسازد که `vault_sync_tick(force=true)` را صدا بزند — فقط نباید با worker هم‌زمان شود (همان `AtomicBool`).
- `last_attempt_ms` هر بار در شروع تلاش به‌روز شود (چه موفق چه خطا) تا وقتی گاوصندوق خاموش است هر ۲۰ ثانیه تبانی نکند؛ اجرای بعدی وقتی `now - last_attempt_ms >= interval*60_000` (یا force).

### خواندن منابع

1. **تاریخچه و بوک‌مارک مرورگر** از `~/.local/share/hermes-lite/browser.db` (فقط‌خواندنی، `rusqlite::Connection::open_with_flags(..., SQLITE_OPEN_READ_ONLY)`؛ اگر جدول/فایل نبود خالی):
   - تاریخچه: `SELECT url, title, last_visit, visit_count FROM history` — فقط URLهایی که با `http://` یا `https://` شروع می‌شوند (حرف‌بزرگ/کوچک مهم نیست). `visited_at = last_visit * 1000` (ثانیه به میلی‌ثانیه).
   - بوک‌مارک: `SELECT url, title, folder FROM bookmarks` — فقط http/https؛ `category = folder.trim()` (خالی مجاز = بدون دسته).
   - تغییرها: تاریخچه فقط ردیف‌هایی که `state.history[url] != last_visit` (یا نبودش)؛ بوک‌مارک فقط‌هایی که رشتهٔ `title\u0000category` با state یکی نیست؛ `remove` = urlهایی که در state.bookmarks بودند و الان در دیتابیس نیستند.
   - ارسال: تاریخچه تکه‌تکه ≤ ۵۰۰ ردیف → `POST /api/sync/history`؛ سپس بوک‌مارک‌ها (حداکثر ۵۰۰ + remove) → `POST /api/sync/bookmarks`. فقط بعد از موفقیت هر درخواست state مربوط به همان تکه به‌روز شود (تا خطای وسط راه باعث دوباره‌فرستی全集 نشود).
   - ردیف‌های `visit_count` و `title` را همان‌طور که در دیتابیس‌اند بفرست؛ برش HTML لازم نیست.

2. **گفتگوهای هرمس** از `~/.hermes/state.db` (فقط‌خواندنی) — **دقیقاً همان نگاشت ایمپورتر گاوصندوق** (`scripts/import_hermes_chats.py`):
   - نشست‌ها: `SELECT id, source, title, started_at, model, cwd FROM sessions WHERE source IN ('desktop','local','telegram','cli','acp') ORDER BY started_at ASC`.
   - پیام‌ها: `SELECT role, content, display_kind, timestamp, reasoning FROM messages WHERE session_id=? AND role IN ('user','assistant') ORDER BY id ASC`.
   - فیلترها (عیناً):
     - `display_kind` غیر NULL یا `content` خالی → رد.
     - `content` که با `"\x00json:"` شروع می‌شود (`\x00` = کاراکتر NUL): JSON بعدش را پارس کن و متن `type=="text"`ها را با `\n` به هم بچسبان (اگر نامعتبر بود همان بعد از `\x00json:`).
     - کاربر: اگر با یکی از این‌ها شروع شد رد کن: `[IMPORTANT:`، `[System:`، `[System note:`، `[CONTEXT COMPACTION`، `[Background process proc_`، `[Cron delivery:`، `[The user attempted`، `[The user sent a document`، `[The user sent a voice message`.
       - `[STILL IN PROGRESS…]` → متن بعد از اولین `]` (strip) یا رد.
       - `[OUT-OF-BAND USER MESSAGE …` → بعد از اولین خط جدید، حذف `[/OUT-OF-BAND USER MESSAGE]` انتهایی.
       - `[The user attached an image` / `[The user sent an image:` / `[The user sent an image but` → متن بعد از اولین `]` یا «📷 تصویر».
       - `[The user sent an image~ Here's what I can see:` → بعد از آن تا خط `[If you need a closer look`، با پیشوند «📷 ».
     - دستیار: شروع با `[PRIOR CONTEXT — for reference only` یا `[CONTEXT COMPACTION` → رد.
     - متن هر پیام `.trim()`؛ خالی → رد.
     - پیام خروجی: `{"role":..., "content":...}` + اگر `timestamp` میلی‌ثانیه‌ای مثبت بود `"timestamp"`.
     - **thinking**: فقط اگر `vaultSyncThinking` روشن باشد و نقش assistant باشد و `reasoning` غیرخالی: فیلد `"thinking"` با متن `reasoning` اضافه شود. خاموش = هیچ کلید thinking در هیچ پیامی.
   - عنوان: `title` نشست (trim)؛ اگر خالی بود اولین پیام user (یا اولین پیام) با `split_whitespace().join(" ")` و برش ۸۰ نویسه؛ باز هم خالی → «چت هرمس».
   - `chat_time`: `started_at` به ms (ثانیه‌های کوچک × ۱۰۰۰؛ مثل ایمپورتر) و اگر نبود ساعت اولین پیام؛ وگرنه now.
   - `source: "hermes"`، `project`: تابع `project_for(cwd)` عیناً مثل ایمپورتر (خانه/‌tmp/‌/ → خالی؛ اگر `Codes/code/Projects/projects` در مسیر بود: اگر بخش بعدی `performai`/`max` بود بخش دوم، وگرنه بخش اول؛ در غیر این صورت نام آخر)؛ `model`: ستون model؛ `tags`: `desktop/local→«دسکتاپ»`، `telegram→«تلگرام»`، `acp→«ACP»`، `cli→«CLI»`.
   - شناسهٔ ثابت: `id = format!("hermes-{sid}")` — **هرگز از تعداد پیام/زمان ساخته نشود** (گفتگوی تکراری = باگ).
   - امضای تغییر در state: `[count, last_timestamp_ms, last_content_len, thinking_total_len(وقتی تیک روشن است وگرنه 0)]`. فقط گفتگوهایی که امضا عوض کرده‌اند (یا در state نیستند) فرستاده شوند. **تیک thinking فقط روی ارسال‌های بعدی اثر دارد** (روشن‌شدنش گفتگوهای قدیمی را دوباره نمی‌فرستد؛ در گزارش این را بنویس).
   - ارسال: هر درخواست ≤ ۲۰ گفتگو و مجموع کاراکتر محتوای پیام‌ها ≤ ۲٬۵۰۰٬۰۰۰ → `POST /api/sync/chats`. بعد از پاسخ موفق، امضای همان گفتگوها (چه saved چه skipped) در state بنشیند؛ درخواست ناموفق تکرار می‌شود (تا سقف ۲ تلاش در همان دور، بعد ولش کن برای دور بعد).
   - اولین اجرا همهٔ ~۱۰۰۰ گفتگو را می‌فرستد؛ این کار باید در پس‌زمینه باشد (UI قفل نشود) و در طول کار `running:true` وضعیت نشان دهد. timeout هر درخواست گفتگو/تاریخچه ۱۲۰ ثانیه (نه ۵ ثانیهٔ پیش‌فرض): یک تابع `vault_request_timeout(port, method, path, token, body, secs)` کنار `vault_request` (پارامتر timeout) بساز یا `vault_request` را timeout-دار کن و پیش‌فرض‌ها را حفظ کن.

### گام پایانی و خطا

- بعد از اینکه دست‌کم یک درخواست نوشتن موفق شد و `vaultSyncTrigger` روشن است: یک بار `POST /api/sync/vault-now` (خطایش مهم نیست؛ `started=false` هم موفق است).
- گاوصندوق خاموش/قفل/قدیمی: `last_error` کد (`VAULT_NOT_RUNNING`/`VAULT_LOCKED`/`BRIDGE_MISSING`)، هیچ checkpointی خراب نشود، هیچ دیالوگ یا نوتیفیکیشنی؛ فقط وضعیت تنظیمات.
- خطای شَبکه‌ای وسط ارسال: state همان تکه‌های موفق را نگه دارد؛ دور بعد ادامه دهد.
- هیچ URL/عنوان/متن پیام/گذرواژه‌ای در لاگ‌ها (`eprintln`/`LOG`) نوشته نشود.
- کل این ماژول به `config.vaultEnabled`/`vaultNotes` وابسته نیست؛ فقط به دو کلید `vaultSync*` (هر دو خاموش = هیچ تماس شبکه‌ای نه در worker نه در status).

### IPC تازه (در هر دو مسیر هندل IPC — اصلی و پنجرهٔ جدا، مثل `vault_status`)

- `"vault_sync_status"` → payload:
  `{state, running, last, sent:{bookmarks,history,chats}, error}`:
  `state` اگر هر دو کلید خاموش = `"off"` (بدون تماس شبکه)؛ وگرنه با همان منطق `vault_status_payload` (`ok`/`locked`/`down`/`bridge_missing`) ولی فقط با probe/claim سبک (نه `/api/autofill/status` — چون مدیر رمز ممکن است خاموش باشد؛ از `ensure_client` + `/api/notes/folders` یا خود `vaultStatus` نباید وابسته به روشن بودن `vaultEnabled` باشد. ساده‌ترین: `ensure_client` و اگر `unlocked == Some(false)` → "locked"؛ خطاها مثل `vault_state_for_error`).
  `last = last_ok_ms` (اگر موفق بوده) و `sent = last_sent`. `error = last_error` (اختیاری).
- `"vault_sync_now"` → `force` را اجرا کن؛ جواب `window.__vaultSyncStatus` لازم نیست (پولینگ می‌آورد)، فقط اگر کلیدها خاموش‌اند کاری نکن.
- `window.__vaultSyncStatus` را در همان لیست `existing window.__…` تست‌ها/allowlist که `window.__vaultStatus` هست اضافه کن (~خط ۱۸۳۵۱).

## ۴) تست‌ها و پذیرش

- `cargo build --release` بدون خطا.
- `cargo test --release`: تست‌های واحد تازه در `mod tests` همان `src/main.rs`:
  1. فیلتر/بازکردن پیام‌های کاربر و دستیار (حداقل یکی برای هر الگو: DROP، STILL IN PROGRESS، OUT-OF-BAND، تصویر، PRIOR CONTEXT)
  2. دیکد `\x00json:[…]`
  3. `project_for(cwd)` (خانه→خالی، `/data/Codes/hermes-lite`→hermes-lite، `/tmp/x`→خالی)
  4. محاسبهٔ due (`next_due`) و اینکه بیدلیل قبل از بازه تلاش نمی‌شود
  5. فیلتر http/https تاریخچه و بوک‌مارک
  6. diff بوک‌مارک: تغییر عنوان/دسته و remove
  7. امضای گفتگو: تغییر با پیام تازه / با thinking وقتی تیک روشن است
  8. سقف‌بندی تکه‌ها (≤۵۰۰ تاریخچه، ≤۲۰ گفتگو)
  همه باید سبز شوند (تست‌های قبلی هم — قبلاً ۱۵۶ تا).
- `node tests/check.js` → `ok`; `node tests/vault-integration.js` → `vault integration ok`.
- `node tests/vault-sync.js` (فایل تازه؛ از هارنس `tests/vault-integration.js` برای inline کردن `index.html`+CSS+JS و استاب `window.ipc` و `__boot` استفاده کن) باید با کد ۰ تمام شود و این‌ها را assert کند:
  - کارت «همگام‌سازی خودکار» و هر ۸ کنترل (`#pbs-sync-browser`، `#pbs-sync-chats`، `#pbs-sync-interval`، `#pbs-sync-trigger`، `#pbs-sync-thinking`، `#pbs-sync-last`، `#pbs-sync-now`) در دسترس‌اند؛ پیش‌فرض thinking خاموش و trigger روشن است.
  - تغییر چک‌باکس‌ها `pv_set_config_key` با کلید/مقدار درست می‌فرستد؛ تغییر بازه مقدار عددی می‌فرستد.
  - دکمهٔ «اکنون همگام‌سازی کن» `vault_sync_now` می‌فرستد.
  - `__vaultSyncStatus({state:'ok',running:false,last:0,...})` → متن `#pbs-sync-last` برابر «هنوز انجام نشده»؛ با `last` و `sent` خلاصه/آگهی زمان درست؛ با `running:true` «در حال همگام‌سازی…»؛ با `state:'down'/'locked'/'bridge_missing'` پیام مربوط.
  - وقتی هر دو سوئیچ خاموش‌اند و زبانهٔ vault باز می‌شود، هیچ `vault_sync_status`ی در `__sent` نیست؛ با روشن بودن یکی، هست.
- در گزارش: خروجی `git diff --stat`، نتیجهٔ تست‌ها، هر انحراف از اسپک و چرا.

## گزارش پایانی

فارسی کوتاه: فایل‌های تغییرکرده، خروجی خام ۴ دستور تست/بیلد، تصمیم‌هایی که خودت گرفتی و انحراف‌ها. کامیت/نصب/ری‌استارت نکن.
