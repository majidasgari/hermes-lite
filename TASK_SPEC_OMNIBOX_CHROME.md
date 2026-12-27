# TASK_SPEC_OMNIBOX_CHROME.md — پیشنهادهای نوار نشانی عین کروم (ردیف جستجو + پیشنهاد زندهٔ موتور + ردیف‌های تک‌خطی با فاوآیکون و برجسته‌سازی)

> قبل از هر کاری `README.md` ریشه را کامل بخوان (قاعدهٔ این ریپو).
> ریپو: `/data/Codes/hermes-lite`، شاخهٔ `main`، HEAD = `24222fc`.

## ۰) وضعیت درخت و ممنوعیت‌ها (خط اول قرارداد)

درخت همین حالا تغییرات کامیت‌نشدهٔ تسک‌های قبلی را دارد (پنجرهٔ جدای مرورگر/آیکون، دانلودها، نمایشگر تصویر، نوار مرورگر، شتاب سخت‌افزاری) و `TASK_SPEC_*.md`های دیگر و `tests/*` untracked هستند. همه باید سر جایشان بمانند.

ممنوع:
- **کامیت نکن، تگ نزن، پوش نکن.**
- `scripts/install.sh` را **اجرا نکن**، به `~/.local/bin/hermes-lite`، `~/.local/share/applications/*` و `~/.local/share/icons/*` دست نزن، اپ واقعی را kill / ری‌استارت نکن. (`cargo build --release` که فقط `target/` را می‌نویسد اشکال ندارد؛ `cargo build --offline` هم مجاز است.)
- هیچ فایل دیگری جز فهرست §۵ را تغییر نده؛ `TASK_SPEC_*.md`ها و تغییرات کامیت‌نشدهٔ دیگر را «مرتب» یا برگردان نکن.
- با `ask_user_question` توقف نکن؛ تصمیم معقول را در گزارش یک‌خطی بنویس.

## ۱) هدف

نوار نشانی (omnibox) هرمس بروزر الان فقط تاریخچهٔ محلی را به‌صورت ردیف‌های دوخطی (عنوان بالا، URL پایین) نشان می‌دهد؛ هیچ ردیف جستجو، هیچ پیشنهاد زنده از موتور جستجو، هیچ فاوآیکونی و هیچ برجسته‌سازی واژهٔ تایپ‌شده ندارد. قرارداد جدید = **همان رفتار و ظاهر omnibox کروم** (تصویر مرجع: کروم با تایپ `chat.deep`: ردیف اول «chat.deep - Google Search» با آیکون موتور و انتخاب‌شده، بعد چند پیشنهاد پیشنهادگرِ Google با آیکون ذره‌بین، و آخر یک ردیف سایت با فاوآیکون + عنوان + URL آبی زیرخط‌دار؛ بخش تایپ‌شده در همهٔ ردیف‌ها بولد).

## ۲) قرارداد بسته

### الف) ردیف‌ها و ترتیب (JS)

وقتی ورودی خالی نیست، `#pv-suggest` همیشه دقیقاً این ترتیب را دارد (حداکثر ۱۰ ردیف؛ کل ردیف‌ها در یک DOM واحد `#pv-suggest`):

1. **ردیف کنش (همیشه اول، پیش‌فرض انتخاب‌شده):** `pvSuggestIdx = 0` بعد از هر رندر، و این ردیف `.on` می‌گیرد.
   - اگر متن تایپ‌شده «شبیه URL» باشد (`omniboxUrlLike`، §۲-ب): `data-kind="url"` — آیکون کره (SVG خطی، ۱۶px)، متن = خود متن تایپ‌شده (با برجسته‌سازی کامل چون کل متن با کوئری یکی است)، سپس جداکنندهٔ ` - ` و متن خاکستری `t('openLink')`.
   - وگرنه: `data-kind="search"` — آیکون ذره‌بین (SVG، ۱۶px)، متن = متن تایپ‌شده (بولد)، سپس ` - ` و متن خاکستری `t('searchSuffix').replace('{engine}', نام موتور)`؛ نام موتور از `config.searchEngine` با نگاشت `{ google:'Google', duckduckgo:'DuckDuckGo', bing:'Bing', brave:'Brave', yandex:'Yandex' }` (پیش‌فرض google).
2. **پیشنهادهای زندهٔ موتور جستجو** (اگر آمدند): هر کدام `data-kind="suggest"`، آیکون ذره‌بین، متن = پیشنهاد با برجسته‌سازی بخش منطبق با کوئری.
3. **ردیف‌های محلی** (`omnibox_suggest` فعلی: تب باز / نشانک / تاریخچه): `data-kind="tab" | "bookmark" | "history"`، آیکون = فاوآیکون سایت (`img.pv-sg-favicon` 16×16، از فیلد `favicon` آیتم؛ اگر نبود آیکون کره)، متن تک‌خطی:
   - عنوان (با برجسته‌سازی بخش منطبق)،
   - برای tab: ` - ` + متن خاکستری `t('switchToTab')` (به‌جای برچسب `.pv-sg-badge` قبلی)؛
   - برای bookmark/history: ` - ` + URL بدون `https?://` و بدون اسلش انتهایی، در `span.pv-sg-url` با `color: var(--accent, #1a73e8); text-decoration: underline` و `dir="ltr"` (مثل کروم که خود لینک آبی زیرخط‌دار است).
   ردیف محلیِ تکراری با URL یکسان که در مرحلهٔ بالاتر آمده حذف شود نیست (کار Rust همان `seen_urls` را دارد؛ JS کاری اضافه نکند). اگر مجموع ردیف‌ها از ۱۰ گذشت، آخرها بریده شوند.

### ب) `omniboxUrlLike(v)` در JS — باید آینهٔ `normalize_url` در `src/main.rs` باشد

`v = v.trim()`؛ true اگر:
- با `http://`، `https://`، `file://`، `about:`، `hermes://` شروع شود (case-insensitive)، یا
- با `/` یا `~/` شروع شود، یا
- با `localhost`، `127.0.0.1`، `0.0.0.0` شروع شود، یا
- `.` داشته باشد، هیچ فاصله‌ای نداشته باشد، **و TLD آخرش در فهرست TLDهای شناخته‌شده باشد** (مثل کروم؛ `.deep` TLD نیست پس «chat.deep» شبیه URL نیست و ردیف اولش search است — «chat.deep - Google Search»، دقیقاً مثل تصویر مرجع).
وگرنه false. (پس «chat.deep» → search، «chat.deepseek.com» → url، «chat.deepseek.com api» → search، «hello world» → search.)

**نکتهٔ اجرا (بعد از دیف):** ردیف‌های `search`/`suggest` آدرس کامل جستجوی موتور را در JS با `encodeURIComponent` می‌سازند (`PV_SEARCH_BASES`) چون `normalize_url` در Rust متن نقطه‌دار بی‌فاصله را URL می‌گرفت؛ مسیر Enter خام هم برای ورودی غیر-URLمانند همان URL جستجو را می‌فرستد و `hermes://settings`/`hermes://about` در `pvRunSpecial` مشترک بین هر دو مسیر است.

### ج) برجسته‌سازی (JS)

تابع کمکی `pvHighlight(container, text, query)`: متن را با `document.createTextNode` و تکه‌های `<b class="pv-sg-hit">` می‌سازد — همهٔ رخدادهای `query.trim()` (بدون حساسیت به بزرگی/کوچکی حروف، عبارت کامل با فاصله‌ها) بولد می‌شوند؛ هیچ `innerHTML` با متن کاربر. `query` خالی → بدون بولد.

### د) آیکون‌ها (SVG درون‌خطی، `currentColor`، ۱۶×۱۶، `aria-hidden`)

- ذره‌بین: `<svg viewBox="0 0 16 16" width="16" height="16"><circle cx="7" cy="7" r="4.2" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M10.2 10.2 14 14" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>`
- کره: `<svg viewBox="0 0 16 16" width="16" height="16"><circle cx="8" cy="8" r="5.6" fill="none" stroke="currentColor" stroke-width="1.2"/><path d="M2.6 8h10.8M8 2.4c3.4 3.2 3.4 8 0 11.2M8 2.4c-3.4 3.2-3.4 8 0 11.2" fill="none" stroke="currentColor" stroke-width="1.1"/></svg>`
- ردیف tab/bookmark/history اگر `s.favicon` داشت: `<img class="pv-sg-favicon" src=... alt="">`؛ وگرنه کره.

### هـ) رفتار کیبورد و ماوس (JS — حداقل تغییر نسبت به امروز)

- `focus` روی `#pv-address`: مثل الان `select()` + `closeSuggest()` + `setAddressView` (روی خالی چیزی نشان نده).
- `input`: اگر خالی → `closeSuggest()`؛ وگرنه همان لحظه `pvSuggestQuery = q`، `pvSuggestLocal = []`، `pvSuggestRemote = []`، `renderSuggest()` (پس ردیف کنش بی‌درنگ می‌آید) و بعد `requestSuggestions(q)`.
- `requestSuggestions(q)`: دیبانس ۱۱۰ms مثل الان، ولی داخل تایمر **دو** IPC بفرست با همان `id`:
  `send({cmd:'pv_history', id, query:q, limit:8})` و `send({cmd:'pv_suggest', id, query:q, engine: config.searchEngine || 'google', hl: config.lang === 'fa' ? 'fa' : 'en'})`.
- `window.__pvHistory(id, items)`: اگر `id !== pvHistSeq` برگرد؛ `pvSuggestLocal = items || []`؛ `renderSuggest()`.
- `window.__pvSuggest(id, list)`: اگر `id !== pvHistSeq` برگرد؛ `pvSuggestRemote = list || []`؛ `renderSuggest()`.
- `renderSuggest()` همهٔ ردیف‌ها را از صفر می‌سازد (`box.textContent = ''`)، `pvSuggestIdx = 0`، `box.hidden = false`، `pvSuggestShown = true`، `syncOverlay()`؛ اگر ردیفی نبود یا `$('#pv-urlwrap').hidden` بود → مخفی و `pvSuggestShown = false`.
- `ArrowDown/ArrowUp`: مثل الان `pvSuggestIdx` را در بازهٔ `-1..len-1` جابه‌جا و `highlightSuggest()`.
- `Enter`: اگر `!ctrl && pvSuggestIdx >= 0 && pvSuggests[pvSuggestIdx]` → `chooseSuggest(pvSuggestIdx)`؛ وگرنه مسیر امروز (hermes://settings، hermes://about، Ctrl+Enter → `.com`، `pv_navigate` مقدار خام). یعنی Enter بدون جهت‌دهی = ردیف اول = کنش.
- `Escape` → `closeSuggest()`؛ `blur` (با تأخیر ۱۵۰ms امروز) → `closeSuggest()` + `setAddressView`.
- `chooseSuggest(i)`:
  - `kind === 'search' | 'suggest'` → `$('#pv-address').value = s.text`، `closeSuggest()`، `send({cmd:'pv_navigate', url: s.text})`، blur؛
  - `kind === 'url'` → `pv_navigate` با همان متن خام؛
  - `kind === 'tab'` → `pv_select_tab`؛ `bookmark`/`history` → `pv_navigate` با `s.url`.
  `onmousedown` ردیف‌ها با `e.preventDefault()` و `chooseSuggest(i)` مثل امروز.
- `pvSuggests` = آرایهٔ نهایی ردیف‌های رندرشده (همان شیءهای `{kind,...}`) تا `highlightSuggest`/شمارش Enter با آن یکی باشد.

### و) Rust — پیشنهاد زندهٔ موتور (`src/browser_db.rs`)

1. `Cargo.toml`: افزودن `ureq = "3"` به `[dependencies]` و به‌روزرسانی `Cargo.lock` (با `cargo build --release`؛ crateها از قبل در کش محلی `~/.cargo/registry` هستند؛ اگر شبکه نبود `--offline`). API نسخهٔ ۳ است نه ۲: `ureq::Agent::config_builder().timeout_global(Some(Duration::from_secs(3)))`، `.proxy(Some(ureq::Proxy::new(...)?))`، `.build().new_agent()`، `agent.get(url).header("User-Agent","Mozilla/5.0 (X11; Linux x86_64)").call()` → `resp.body_mut().read_to_string()`.
2. در `browser_db.rs` سه تابع عمومی و تست‌پذیر:
```rust
/// URL پیشنهادگرِ موتور جستجو؛ برای موتورهای بدون نقطهٔ پایانی پایدار → None.
pub fn suggest_url(engine: &str, query: &str, hl: &str) -> Option<String>
```
   - google: `https://suggestqueries.google.com/complete/search?client=firefox&hl={hl}&q={enc}`
   - duckduckgo: `https://duckduckgo.com/ac/?type=list&q={enc}`
   - brave: `https://search.brave.com/api/suggest?source=web&q={enc}`
   - bing / yandex / ناشناخته → `None` (تست شد: bing پاسخ خالی/تایم‌اوت می‌دهد، yandex برای کوئری‌های معمول آرایهٔ خالی).
   `{enc}` = `crate::launcher::percent_encode(query.trim())`، `{hl}` = همان رشته (فقط a-z، بدون encode لازم).
```rust
/// بدنهٔ JSON پیشنهادگر (شکل `[query, ["a","b",...], ...]`) → رشته‌های پیشنهاد.
pub fn parse_suggestions(body: &str) -> Vec<String>
```
   - فقط آرایهٔ JSON را با `serde_json::from_str::<Value>` بخوان؛ عنصر دوم اگر آرایهٔ رشته‌ها بود؛ trim و حذف خالی‌ها؛ حذف تکراری‌ها (case-insensitive، اولی می‌ماند)؛ حداکثر ۱۰؛ بدنهٔ نامعتبر/شکل دیگر → `vec![]`.
```rust
/// واکشی زنده با ureq؛ هر خطایی (شبکه/تایم‌اوت/پارس) → vec![]؛ هرگز panic نمی‌کند و بیش از ~۳ ثانیه معطل نمی‌ماند.
pub fn remote_suggest(engine: &str, query: &str, hl: &str, proxy: Option<&str>) -> Vec<String>
```
   - `query.trim().is_empty()` یا `suggest_url == None` → `vec![]`.
   - `proxy = Some(p)` → `Proxy::new(p)` و `timeout_global 3s`؛ `None` → بدون پروکسی.
   - `parse_suggestions(&body)`.
3. تست واحد در ماژول `#[cfg(test)]` همان فایل:
   - `suggest_url` برای google/ddg/brave (شامل encode کوئری فارسی) و `None` برای bing/yandex/ناشناخته؛
   - `parse_suggestions` با سه بدنهٔ واقعی (google با عنصر سوم آرایه‌ای، ddg `["chat.deep",["..."]]`، brave)، بدنهٔ آشغال → خالی، حذف تکراری، سقف ۱۰.
   - تست‌های فعلی `omnibox_suggest_in` و بقیهٔ ماژول دست‌نخورده بمانند.

### ز) Rust — هندلرها (`src/main.rs`)

1. شاخهٔ `"pv_history"` (حدود خط ۶۴۲۸): بعد از `browser_db::omnibox_suggest(...)`، به هر آیتم فیلد `favicon` را اضافه کن (همان کاری که `history_page_js` با `favicons_load()` و `url_host(url)` می‌کند: `it["favicon"] = json!(favs.get(&url_host(u)).cloned().unwrap_or_default())`). شکل آرایه/آیتم‌ها عوض نشود، فقط فیلد افزودنی.
2. شاخهٔ جدید `"pv_suggest"` در همان حلقهٔ پیام‌های `PreviewCtl` (کنار `"pv_history"`):
```rust
"pv_suggest" => {
    let id = msg["id"].as_u64().unwrap_or(0);
    let query = msg["query"].as_str().unwrap_or("").to_string();
    let engine = msg["engine"].as_str().unwrap_or("google").to_string();
    let hl = msg["hl"].as_str().unwrap_or("en").to_string();
    let proxy = if load_config()["proxyOn"].as_bool().unwrap_or(true) {
        Some(format!("http://127.0.0.1:{}", PROXY_PORT))
    } else { None };
    let tx = self.js_tx.clone();
    std::thread::spawn(move || {
        let list = browser_db::remote_suggest(&engine, &query, &hl, proxy.as_deref());
        let _ = tx.send(format!(
            "window.__pvSuggest && window.__pvSuggest({id}, {})",
            serde_json::to_string(&list).unwrap_or_else(|_| "[]".into())
        ));
    });
}
```
   (الگو = `"files_list"`/`"git_changes"` در همان فایل؛ `self.js_tx` در `PreviewCtl`. اگر `self.js_tx` نوعش ارسال رشته به WebView است.)

### ح) استایل (`ui/app.css` — بلوک `#pv-suggest` حدود خطوط ۲۶۲۰–۲۶۶۵)

- `#pv-suggest`: همان جایگاه/عرض/`position: fixed` امروز؛ `padding: 6px 0; gap: 0; border-radius: 10px; max-height: 330px; overflow-y: auto;` (سایه و border امروز بمانند).
- `#pv-suggest[hidden] { display: none; }` بماند.
- `.pv-sg`: **یک‌خطی، افقی** — `display: flex; flex-direction: row; align-items: center; gap: 10px; min-height: 32px; padding: 0 12px; border-radius: 0; cursor: pointer; min-width: 0;`.
- `.pv-sg:hover, .pv-sg.on { background: var(--hover); }` (ردیف اول به‌خاطر `.on` از لحظهٔ باز شدن هایلایت است).
- `.pv-sg-ico { width: 16px; height: 16px; flex: none; display: inline-flex; align-items: center; justify-content: center; color: var(--muted); }`
- `.pv-sg-favicon { width: 16px; height: 16px; border-radius: 3px; object-fit: contain; }`
- `.pv-sg-text { font-size: 13px; color: var(--text); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }`
- `.pv-sg-hit { font-weight: 700; }`
- `.pv-sg-dim { color: var(--muted); }`
- `.pv-sg-url { color: var(--accent, #1a73e8); text-decoration: underline; }`
- قواعد قدیمی `.pv-sg-title`، `.pv-sg-url` (نسخهٔ قبلی دوخطی — جایگزینش با قاعدهٔ جدید بالا عوض می‌شود)، `.pv-sg-badge` حذف شوند (`.pv-sg-badge` دیگر هیچ‌جا ساخته نمی‌شود).

### ط) i18n (`I18N.en` و `I18N.fa` در `ui/app.js`)

- `openLink`: en `Open link` / fa `باز کردن نشانی`
- `searchSuffix`: en `{engine} Search` / fa `جستجو با {engine}`
- `switchToTab` موجود (`Switch to tab` / `رفتن به زبانه`) بماند.

### ی) README.md

فقط پاراگراف خطوط ۹۳–۹۵ («The address bar suggests **browsing history** … one entry per URL).») به توصیف رفتار جدید عوض شود، هم‌سبک و انگلیسی: پیشنهادهای نوار نشانی مثل کروم — ردیف اول جستجو/باز کردن، پیشنهاد زندهٔ موتور جستجوی پیش‌فرض، و ردیف‌های یک‌خطی تاریخچه/نشانک/تب باز با فاوآیکون و برجسته‌سازی بخش تایپ‌شده. بقیهٔ README دست نخورد.

## ۳) فایل‌های مجاز

`Cargo.toml`، `Cargo.lock`، `src/browser_db.rs`، `src/main.rs`، `ui/app.js`، `ui/app.css`، `tests/omnibox.js` (جدید)، `README.md`.

`ui/index.html` را تغییر نده (بلوک `#pv-suggest` از قبل هست) مگر لازم شد — اگر شد در گزارش بگو.

## ۴) پذیرش (همه را واقعاً اجرا کن و خروجی بده)

1. بیلد (همان env sysroot، وگرنه GTK پیدا نمی‌شود):
```bash
cd /data/Codes/hermes-lite && \
PKG_CONFIG_SYSROOT_DIR=/data/opt/gtk-sysroot \
PKG_CONFIG_PATH=/data/opt/gtk-sysroot/usr/lib/x86_64-linux-gnu/pkgconfig:/data/opt/gtk-sysroot/usr/share/pkgconfig \
LIBRARY_PATH=/data/opt/gtk-sysroot/usr/lib/x86_64-linux-gnu \
cargo build --release
```
(اگر رجیستری را نتوانست بگیرد `cargo build --release --offline`.)
2. `cargo test --release` با همان env → همه پاس (شامل تست‌های جدید `browser_db`).
3. `node tests/omnibox.js` — تست جدید با همان الگوی `tests/panels.js`/`tests/downloads-panel.js` (صفحهٔ درون‌خط‌شدهٔ index.html + CSS/JS واقعی، `--headless=new --dump-dom`، `<pre id="test-result">` + `JSON.parse` در انتهای فایل، چاپ نهایی مثل بقیهٔ تست‌ها). سناریوها:
   - `window.__boot({config:{lang:'en'}, osTheme:'light'})`؛ `window.__previewState({open:true, width:360, active:0, tabs:[{id:1,kind:'web',url:'https://example.com',title:'ex',active:true}]})`؛
   - مقدار `#pv-address` را بگذار `chat.deep` و رویداد `input` را dispatch کن؛ ردیف اول باید `data-kind="search"` و `.on` باشد، متنش `chat.deep - Google Search` (با `config.searchEngine='google'`)، و داخلش `<b class="pv-sg-hit">chat.deep</b>`؛
   - `window.__sent` را بخوان: `pv_history` و `pv_suggest` با `id` یکسان فرستاده شده‌اند (`engine:'google'`, `hl:'en'`)؛
   - `window.__pvSuggest(id, ['chat.deepseek','chat.deepseek.com api'])` → ردیف‌های ۲ و ۳ `data-kind="suggest"` و آیکونشان `<svg>` (ذره‌بین) و متن `<b>chat.deep</b>seek` است؛
   - `window.__pvHistory(id, [{kind:'history', url:'https://chat.deepseek.com', title:'DeepSeek - Into the Unknown', favicon:'data:image/png;base64,AA=='}])` → ردیف ۴ (`data-kind="history"`) دارای `img.pv-sg-favicon`، برچسب `.pv-sg-url` با متن `chat.deepseek.com` با `dir="ltr"`، و بولد روی `DeepSeek`؛
   - `ArrowDown` یک‌بار → `.on` روی ردیف ۲؛ `Enter` → آخرین `pv_navigate` در `__sent` با `url === 'chat.deepseek'`؛
   - `Escape` → `#pv-suggest.hidden === true`;
   - تایپ `chat.deepseek.com` → ردیف اول `data-kind="url"` با متن حاوی `chat.deepseek.com` و `t('openLink')` (`Open link`);
   - تایپ `hello world` → ردیف اول `data-kind="search"`؛
   - متن خالی → `#pv-suggest.hidden === true`.
4. `node tests/panels.js`، `node tests/downloads-panel.js`، `node tests/browser-window.js` → مثل قبل سبز.
5. گزارش: فایل‌های تغییرکرده، خروجی خط آخر هر تست، و هر انحراف از این اسپک.

## ۵) گزارش پایانی (کوتاه، فارسی)

- بیلد و تست‌ها با خروجی واقعی؛
- اگر رفتار موتور جستجو/پیشنهاد زنده را نتوانستی روی شبکهٔ واقعی امتحان کنی، همان تست‌های واحد + یک `remote_suggest` سنجیده‌شده بگو چه برگرداند؛
- اگر جایی مجبور شدی از این اسپک فاصله بگیری، صریح بنویس.
