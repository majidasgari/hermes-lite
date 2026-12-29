# TASK_SPEC_SESSIONS_ALL.md — دکمهٔ «همه» در فهرست سشن‌های هدر برای دیدن تب‌های همهٔ سشن‌ها با هم

**قبل از هر کاری، `README.md` ریشه را کامل بخوان — این قاعده برای هر پیام این نشست است، نه فقط پیام اول.**

> ریپو: `/data/Codes/hermes-lite`، HEAD = `06e0ca7`. درخت کاری چند تغییر کامیت‌نشده از تسک قبلی (**انتخابگر زبانهٔ نمای تقسیم‌شده**، `TASK_SPEC_SPLIT_PICKER.md`) دارد: `ui/app.js` و `ui/index.html` و `ui/app.css` را دست نخورده نگه دار — فقط در جاهایی که این اسپک می‌گوید ویرایش کن، و هیچ‌وقت کد split picker (`#pv-split-picker`، `openSplitPicker`، `renderSplitPicker`، `pvSplitPicker*`، کلید `splitPickerSearch`) را بازنویسی یا حذف نکن.
> **کامیت نکن، تگ نزن، پوش نکن. اپ زنده را ری‌استارت نکن. با `ask_user_question` توقف نکن.** اگر جایی برخورد دیدی: تصمیم معقول بگیر، چیز موجود را نشکن و یک خط در گزارش بنویس.

## هدف کاربر (عین جمله)

«در فهرست کشویی سشن‌ها در هدر (popover) ردیف/دکمهٔ «همه» اضافه شود و با انتخابش برگهٔ زبانه‌ها تب‌های همهٔ سشن‌ها را با هم نشان دهد.»

یعنی دو نیمه:
1. در popover سشن‌ها (همان که با دکمهٔ سشن در هدر مرورگر هرمس باز می‌شود، `#pv-sessions-pop`) یک ردیف «همه» بالای ردیف سشن‌ها اضافه شود.
2. کلیک روی «همه» → popover بسته و **برگهٔ زبانه‌ها** (`#pv-tabsheet`) در حالت «همهٔ سشن‌ها» باز می‌شود: کارت تب‌های همهٔ سشن‌ها با هم، گروه‌بندی‌شده زیر یک سرصفحه به‌رنگ هر سشن.

## قرارداد بسته

### الف) i18n (هر دو دیکشنری `I18N.en` و `I18N.fa` در `ui/app.js`)

- کلید جدید `sessionAll`:
  - en (کنار `sessionsTitle: 'Sessions'` حدود خط ۸۵): `sessionAll: 'All',`
  - fa (کنار `sessionsTitle: 'سشن‌ها'` حدود خط ۳۷۶): `sessionAll: 'همه',`
- هیچ کلید دیگری اضافه/حذف نشود.

### ب) ردیف «همه» در popover سشن‌ها (`renderSessionsPopover()`، حدود خط ۵۱۲۳–۵۳۴۰)

- داخل `#pv-sp-list`، **قبل از حلقهٔ ردیف‌های سشن‌ها** (هر بار که `renderSessionsPopover()` اجرا می‌شود، حتی در حالت ویرایش/تأیید حذف یک ردیف) این دو گره ساخته شود:
  ```js
  const allRow = el('div', 'pv-sess-row pv-sess-all');
  allRow.style.setProperty('--rc', 'var(--muted)');
  allRow.appendChild(el('span', 'pv-sess-row-dot'));
  const allMeta = el('div', 'pv-sess-row-meta');
  allMeta.appendChild(el('div', 'pv-sess-row-name', t('sessionAll')));
  allMeta.appendChild(el('div', 'pv-sess-row-sub', t('grpTabsCount').replace('{n}', String(totalTabs))));
  allRow.appendChild(allMeta);
  allRow.onclick = () => { closeSessionsPopover(); openAllTabsSheet(); };
  listBox.appendChild(allRow);
  listBox.appendChild(el('div', 'pv-sp-sep'));
  ```
- `totalTabs` همان متغیری است که بالای همین تابع از `pvSessions()` جمع زده می‌شود.
- `el(...)` همان helper موجود در `ui/app.js` است.
- CSS: `.pv-sp-sep { height: 1px; background: var(--border); margin: 3px 2px; }` (به `ui/app.css` کنار قواعد `.pv-sess-row` حدود خط ۳۴۲۲ اضافه شود؛ بقیهٔ ظاهر ردیف از خود `.pv-sess-row` می‌آید و کلاس `active` نمی‌گیرد).

### ج) حالت «همهٔ سشن‌ها» در برگهٔ زبانه‌ها (`#pv-tabsheet`، `renderTabSheet()` حدود خط ۸۹۷۷، `toggleTabSheet()` حدود خط ۱۲۰۰۹، `closeTabSheet()` حدود خط ۸۸۹۳)

- متغیر ماژول‌سطح `let pvSheetAll = false;` کنار `pvSheetOpen` (حدود خط ۸۳۶۴).
- `openAllTabsSheet()` (تابع جدید، کنار `toggleTabSheet`):
  ```js
  function openAllTabsSheet() {
    closeSplitPicker();
    pvSheetAll = true;
    pvSheetOpen = true;
    $('#pv-tabsheet').hidden = false;
    $('#pv-tabcount').classList.add('on');
    const pa = $('#pv-tab-active'); if (pa) pa.classList.add('on');
    renderTabSheet();
    syncOverlay();
  }
  ```
- `toggleTabSheet()` هنگام باز کردن: `pvSheetAll = false;` (تصمیم پیش‌فرض: حالت همه چسبنده نیست و با بستن برگه از بین می‌رود).
- `closeTabSheet()`: `pvSheetAll = false;`.
- در `renderTabSheet()`:
  - **نوار چیپ سشن‌ها (`#pv-sheet-sessions`)**: وقتی `allSessions.length > 1` است (امروز)، علاوه بر چیپ‌های سشن‌ها یک چیپ اول اضافه شود:
    ```js
    const allChip = el('button', 'pv-sheet-schip pv-sheet-schip-all' + (pvSheetAll ? ' active' : ''));
    allChip.type = 'button';
    allChip.append(el('span', '', t('sessionAll')),
      el('span', 'pv-sheet-scount', String(totalAllTabs)));
    allChip.onclick = () => {
      pvSheetAll = true;
      renderTabSheet();
    };
    sessBar.appendChild(allChip);
    ```
    `totalAllTabs` = جمع `Number(s.tabCount) || 0` روی `allSessions`. چیپ «همه» نقطهٔ رنگی `<i>` ندارد.
    چیپ‌های سشن‌ها مثل امروز ساخته شوند، با یک تفاوت: وقتی `s.active` است و `pvSheetAll` روشن است، کلاس `active` **نگیرد** (چون نمای فعلی «همه» است). `onclick` چیپ سشن: `pvSheetAll = false; if (!s.active) send({ cmd: 'pv_session_switch', session: s.id }); else renderTabSheet();`.
    پس در حالت «همه»، هیچ چیپ سشنی `.active` نیست و خود چیپ «همه» `.active` دارد.
  - **نمای شبکه (`#pv-sheet-list`)**:
    - اگر `pvSheetAll` **روشن** است:
      - `#pv-sheet-count` = `totalAllTabs` (متن).
      - منبع تب‌ها: `const allTabs = Array.isArray(pvState.allTabs) ? pvState.allTabs : null;`
        اگر `allTabs` نبود (Rust قدیمی/تست بدون `allTabs`)، به نمای عادی برگرد (فقط `pvState.tabs` سشن فعال) — یعنی `pvSheetAll` رفتار نرم داشته باشد، خطا ندهد.
      - برای هر سشن `s` از `pvSessions()` به همان ترتیب: تب‌هایش = `allTabs.filter(t => t.session === s.id)`. اگر خالی بود، رد شو. وگرنه یک سرصفحه:
        ```js
        const head = el('div', 'pv-sheet-grp pv-sheet-sess-sec');
        head.style.setProperty('--grp', pvSessionHex(s));
        head.appendChild(el('i'));
        head.appendChild(el('span', 'n', pvSessionLabel(s)));
        head.appendChild(el('span', 'c', t('grpTabsCount').replace('{n}', String(list.length))));
        list.appendChild(head);
        ```
        و بعد برای هر تب در همان ترتیب، `list.appendChild(pvSheetCard(tab));` (بدون `pvGroupRuns`/`pvPairItems`/`pvSplitRuns` و بدون سرصفحهٔ گروه‌ها؛ کارت‌های ساده).
      - تب‌هایی که `session` آن‌ها با هیچ سشنی در `pvSessions()` تطابق ندارد نادیده گرفته شوند.
      - بخش «گروه‌های خوابیده» (hibernated) در نمای «همه» رندر نشود.
      - فوتر (`#pv-sheet-foot`) دست‌نخورده.
    - اگر `pvSheetAll` **خاموش** است: دقیقاً رفتار امروز (group runs، split pair، hibernated، شمارش `pvState.tabs.length`).
  - کلیک روی کارت تب (در نمای همه هم): همان `pvSheetCard` فعلی → `closeTabSheet(); send({ cmd: 'pv_select_tab', tab: tab.id });`. Rust در `select()` (حدود خط ۱۲۳۹۴) خودش `active_session` را به سشن آن تب عوض می‌کند؛ پس نیازی به فرستادن `pv_session_switch` نیست — این را دوباره پیاده نکن.
  - کلیدها/ظاهر: چیپ «همه» از همان کلاس‌های `.pv-sheet-schip` استفاده می‌کند (`.pv-sheet-schip.active` موجود است)؛ فقط اگر لازم شد CSS اضافه نکن مگر برای `.pv-sheet-schip-all` (نباید لازمی باشد).

### د) Rust: رساندن تب‌های همهٔ سشن‌ها به UI (`src/main.rs`، `push_state` حدود خط ۱۰۲۳۹–۱۰۳۲۰)

- الان `let tabs: Vec<Value> = s.tabs.iter().filter(|t| t.session == s.active_session).map(...).collect();` است.
- نقشهٔ تب→JSON را به یک closure/تابع کمکی تبدیل کن که برای **هر** تب صدا زده می‌شود و یک فیلد اضافه هم دارد: `"session": t.session,`.
- سپس:
  - `let all_tabs: Vec<Value> = s.tabs.iter().map(&tab_json).collect();`
  - `let tabs: Vec<Value> = all_tabs.iter().filter(|v| v["session"] == json!(s.active_session)).cloned().collect();`
  (یا معادل تمیزتر؛ مهم: آرایهٔ `tabs` امروز فقط تب‌های سشن فعال است و اکنون یک فیلد `session` اضافه دارد؛ `all_tabs` همهٔ تب‌ها با همان شکل.)
- در آبجکت `json!({...})` payload بالای خط ۱۰۳۱۴ در کنار `"tabs": tabs,` اضافه شود: `"allTabs": all_tabs,`.
- هیچ مصرف‌کنندهٔ دیگری از `tabs` تغییر نکند. `tabs_json_filtered` (bridge) دست‌نخورده.
- نکته: `push_state` همچنین `payload` را به chat می‌فرستد؛ فیلد اضافه مشکلی ندارد.

### هـ) تست (`tests/sessions.js`، اجرا با `node tests/sessions.js`)

یک تست جدید در همان قالب موجود (headless Chrome + `runDom` + `buildPage`) برای هر دو زبان `fa` و `en` اضافه کن (مثلاً `sheetAllSessionsTest(lang)` و فراخوانی `runDom(buildPage(sheetAllSessionsTest, false), 'sheet-all-' + lang)` در انتهای فایل، با `assert(sr.ok, ...)`). وضعیت ورودی `__previewState` با ۳ سشن (مثل تست‌های موجود: ۱ پیش‌فرض با ۱ تب، ۲ سشن فعال با ۲ تب، ۳ سشن دیگر با ۱ تب) و `allTabs` شامل همهٔ ۴ تب با فیلد `session` (به‌ترتیب سشن‌ها) و `tabs` فقط تب‌های سشن فعال. در تست assert کن:

1. با کلیک `#pv-session-btn` (باز شدن popover) اولین فرزند `#pv-sp-list` یک `.pv-sess-row.pv-sess-all` است با نام برابر `t('sessionAll')` («همه» در fa / «All» در en) و متن شمارش برابر ۴ تب؛ و ردیف‌های سشن‌ها بعد از آن و بعد از `.pv-sp-sep` می‌آیند.
2. کلیک روی `.pv-sess-all`: `#pv-sessions-pop` پنهان (`hidden === true`)، `#pv-tabsheet` دیده می‌شود (`hidden === false` و `getComputedStyle(...).display !== 'none'`)، `#pv-sheet-count` برابر `4`، در `#pv-sheet-sessions` چیپ `.pv-sheet-schip-all` با کلاس `active` هست و هیچ `.pv-sheet-schip` دیگری `active` نیست.
3. در `#pv-sheet-list` دقیقاً ۳ سرصفحهٔ `.pv-sheet-sess-sec` به ترتیب `pvSessions()` هست با نام‌های درست، و تعداد کل کارت‌های `.pv-sheet-tab` ۴ است و تب‌ها زیر سرصفحهٔ سشن خودشان‌اند.
4. کلیک روی چیپ سشن فعال (در `#pv-sheet-sessions`): نمای عادی برمی‌گردد؛ آن چیپ `active` است، `.pv-sheet-sess-sec` وجود ندارد، تعداد کارت‌ها برابر تب‌های آن سشن (۲) است و پیامی `pv_session_switch` فرستاده نشده.
5. دوباره از popover روی `.pv-sess-all` کلیک کن، سپس روی کارت تبی که مال سشن دیگری است (مثلاً تب سشن ۱): پیام `{ cmd: 'pv_select_tab', tab: <id> }` فرستاده شود و برگه بسته شود؛ هیچ `pv_session_switch` فرستاده نشود.
6. تست‌های موجود همین فایل دست‌نخورده سبز بمانند.

## پذیرش (خروجی خام را در گزارش بگذار)

1. `node tests/sessions.js` → باید `sessions ok` چاپ کند.
2. `node tests/mobile-tabs.js` و `node tests/browser-window.js` → هر دو سبز (رگرسیون برگهٔ زبانه‌ها/پنجرهٔ مرورگر).
3. `cargo build --release` → موفق، بدون خطای جدید.
4. `git status --short` و خلاصهٔ diff فایل‌های تغییرکرده.

## گزارش پایانی

کوتاه و فارسی: فایل‌های تغییرکرده، خروجی خام سه دستور بالا، و هر انحراف/تصمیمی که خودت گرفتی.
