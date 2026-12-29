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

## افزودهٔ ۲ — اصلاح باگ: در نمای عریض (غیر narrow) کلیک «همه» هیچ کاری نمی‌کند

**قبل از هر کاری، `README.md` ریشه را کامل بخوان — این قاعده برای هر پیام این نشست است، نه فقط پیام اول.**
**کامیت نکن، تگ نزن، پوش/نصب/ری‌استارت نکن. با `ask_user_question` توقف نکن.**

### ریشهٔ باگ (تشخیص داده شده با شاهد)

در چیدمان عریض (پنل با عرض عادی مثل docked horizontal/vertical، fill، یا پنجرهٔ جدای مرورگر) `applyPvWidth()` خط ~۵۸۵۳ در `ui/app.js` این است:

```js
if (!narrow || !pvState.open) closeTabSheet();
```

یعنی برگهٔ زبانه‌ها (`#pv-tabsheet`) فقط در حالت `narrow` («موبایلی» — `shouldUseMobileTabs`، یا پنل باریک‌تر از ۴۲۰px) اجازهٔ باز ماندن دارد. وقتی کاربر از popover روی «همه» کلیک می‌کند:
`openAllTabsSheet()` برگه را باز می‌کند → `syncOverlay()` IPC `pv_overlay:true` می‌فرستد → Rust state جدید push می‌کند → `__previewState` → `renderPvChrome` → `applyPvWidth()` → چون `narrow` برابر `false` است `closeTabSheet()` صدا زده می‌شود و برگه فوراً بسته می‌شود. نتیجه: «هیچ اتفاقی نمی‌افتد». (با تست headless هم تأیید شد: بعد از کلیک، برگه باز است و با یک `__previewState` بعدی دوباره `hidden:true` می‌شود.)
راستی‌آزمایی: `node ~/.hermes/cache/scratch/confirm-all-sheet.js` روی کد فعلی `{"narrowBefore":false,"hiddenRightAfterClick":false,"hiddenAfterStatePush":true,...}` می‌دهد.

### قرارداد اصلاح

1. در `applyPvWidth()` (`ui/app.js` ~۵۸۵۳) شرط بسته‌شدن خودکار به این تغییر کند:
   ```js
   if (!pvState.open || (!narrow && !pvSheetAll)) closeTabSheet();
   ```
   یعنی در چیدمان عریض/عمودی برگه فقط وقتی باز می‌ماند که در نمای «همه» باشد. بسته‌شدن با `pvState.open === false` مثل قبل. در `narrow` رفتار دقیقاً مثل قبل (هیچ تغییری در مسیر موبایلی).
2. `onclick` چیپ‌های سشن در `renderTabSheet()` (~۹۰۲۱): خروج از نمای «همه» در چیدمان عریض باید برگه را ببندد (در آن چیدمان‌ها برگهٔ عادی سشن معنا ندارد):
   ```js
   chip.onclick = () => {
     pvSheetAll = false;
     if (!s.active) send({ cmd: 'pv_session_switch', session: s.id });
     const narrow = !!($('#pv-chrome') && $('#pv-chrome').classList.contains('narrow'));
     if (!narrow) closeTabSheet();
     else if (s.active) renderTabSheet();
   };
   ```
   (`closeTabSheet()` خودش `pvSheetAll=false` می‌کند؛ اگر `!s.active` است `pv_session_switch` هم فرستاده می‌شود و بعد برگه بسته می‌شود.)
3. چیپ «همه» (`pvSheetAll = true; renderTabSheet();`) و `openAllTabsSheet()` بدون تغییر؛ باید در همهٔ چیدمان‌ها (docked افقی عریض، vertical، fill، پنجرهٔ جدای مرورگر) باز بماند و کارت‌ها را نشان بدهد. هندسهٔ `#pv-tabsheet` در `ui/app.css` از قبل برای همهٔ این چیدمان‌ها override دارد — CSS جدید اضافه نکن مگر تست نشان بدهد جایی جا می‌ماند.
4. در حالت عریض که برگه روی نمای «همه» باز است: کلیک روی کارت تب (همان `pvSheetCard`) مثل قبل `closeTabSheet()` + `pv_select_tab` می‌فرستد — دست نخورد. دکمهٔ × سرصفحه (`#pv-sheet-close-btn`) هم مثل قبل می‌بندد.
5. رفتار در `narrow` عوض نشود: کلیک چیپ سشن فعال → `renderTabSheet()` (نمای عادی همان سشن در برگه)، چیپ سشن دیگر → `pv_session_switch` و برگه باز می‌ماند.

### تست (رگرسیون این باگ در `tests/sessions.js`)

تست جدید یا افزوده به `sheetAllSessionsTest` (با هر دو زبان fa/en مثل بقیه):
- state ای با `open:true, undocked:true, width:1400` و `tabs` کم (۲.۵ تب) که در آن `#pv-chrome` کلاس `narrow` **ندارد** (assert کن `narrowBefore === false`).
- کلیک `.pv-sess-all` → برگه باز است (`hidden === false`).
- **حالا دوباره همان `window.__previewState(state)` را صدا بزن** (شبیه‌سازی همان round-trip بعد از `pv_overlay`) → assert کن `#pv-tabsheet.hidden === false`، چیپ `.pv-sheet-schip-all` فعال است، `#pv-sheet-list .pv-sheet-tab` تعداد کل تب‌های همهٔ سشن‌ها را دارد و `.pv-sheet-sess-sec`ها سر جایشان هستند.
- سپس کلیک روی چیپ سشن فعال در نوار برگه (در همین چیدمان عریض) → assert کن برگه بسته شد (`hidden === true`) و `pv_session_switch` فرستاده نشد.
- مسیر narrow موجود (تست فعلی) دست‌نخورده و سبز بماند.

### پذیرش
- `node tests/sessions.js` → `sessions ok`
- `node tests/mobile-tabs.js` → `ok`
- `node tests/split-tabs.js` → `ok`
- `cargo build --release` لازم نیست (فقط JS/تست عوض می‌شود) مگر اینکه Rust را هم دست زدی.
- در گزارش: خروجی خام دستورها + تأیید اینکه `narrow` دست‌نخورده است.
## افزودهٔ ۳ — نمای تختِ «همه» (شبه‌سشن بدون مفهوم سشن) از popover + دکمهٔ هدر برای نمای کارتی گروه‌بندی‌شده

**قبل از هر کاری، `README.md` ریشه را کامل بخوان — این قاعده برای هر پیام این نشست است، نه فقط پیام اول.**
**کامیت نکن، تگ نزن، پوش/نصب/ری‌استارت نکن. با `ask_user_question` توقف نکن.**

جمع‌بندی خواستهٔ نهایی کاربر (دو پیام + دو پاسخ او):
1. نمای کارتیِ گروه‌بندی‌شدهٔ فعلی (برگهٔ زبانه‌ها با همهٔ تب‌های همهٔ سشن‌ها زیر سرصفحهٔ هر سشن، همان‌که در افزوده‌های ۱ و ۲ ساخته شد و الان کار می‌کند) **بماند** و یک **دکمهٔ آیکونی در هدر** کنار دکمه‌های ورتیکال و فیل/آن‌داک بگیرد که همین نما را باز/بسته کند.
2. ردیف «همه» در **popover سشن‌ها** دیگر برگهٔ کارتی را باز نکند؛ به‌جایش **نمای تختِ «انگار سشن وجود ندارد»** را فعال کند: همهٔ تب‌های همهٔ سشن‌ها مثل یک مرورگر عادی در یک سشن واحد — در نوار تب افقی (`#pv-tabs`)، زبانه‌های عمودی (`#pv-vtabs-list`) و برگهٔ زبانه‌ها در narrow (`#pv-tabsheet`) — به‌صورت یک لیست تخت بدون سرصفحه/رنگ/گروه‌بندی سشن.

پس **هیچ‌چیز از پیاده‌سازی فعلی حذف نشود**؛ `pvSheetAll`، `openAllTabsSheet()`، چیپ «همه» در `#pv-sheet-sessions`، رندر `.pv-sheet-sess-sec` از `pvState.allTabs`، فیلد `allTabs` در payload، و اصلاح `applyPvWidth` (`!pvState.open || (!narrow && !pvSheetAll)`) و `onclick` چیپ سشن‌ها همه سر جایشان می‌مانند.

### الف) Rust (`src/main.rs`)

1. `PvState` (حدود خط 5360): فیلد `all_view: bool` (پیش‌فرض `false` در سازنده ~خط 13943). در `session.json` ذخیره/بازیابی نمی‌شود.
2. IPC جدید کنار `pv_session_*` (~خط 8680): `{ "cmd": "pv_all_view", "on": true|false }` → اگر `all_view` عوض شد set کن و `push_state()`.
3. پاک‌کردن `all_view` در سوئیچ سشن: `session_switch()` (~خط 9848) `all_view = false`؛ `session_create` با `switch:true` از همان `session_switch` رد می‌شود؛ در `session_delete` وقتی سشن فعال حذف و `active_session = next_sid` می‌شود (~خط 10003) هم `all_view = false`. **در `select()` (~خط 12394) `all_view` را دست نزن**: در نمای تخت، کلیک روی تب هر سشنی `active_session` را (مثل امروز) به سشن آن تب می‌برد ولی نما تخت می‌ماند.
4. `push_state` (~خط 10239–10320):
   - `let in_all = s.all_view;`
   - `tabs`: اگر `in_all` → کل `all_tabs` (همهٔ تب‌ها به ترتیب `s.tabs`)، وگرنه فیلتر سشن فعال مثل امروز. (کلید `"session"` روی هر تب می‌ماند.)
   - `groups` (~خط 10204): اگر `in_all` → همهٔ گروه‌های همهٔ سشن‌ها، وگرنه فیلتر سشن فعال مثل امروز.
   - `sessions` آرایه: `"active": !in_all && sess.id == s.active_session`.
   - payload: `"allTabs": all_tabs` **بماند** (نمای کارتیِ گروه‌بندی‌شده از آن می‌خورد) و کنارش `"allView": in_all` اضافه شود.
5. میانبرهای تب (~خطوط 9586–9620: `NextTab`/`PrevTab`، `TabIndex`، `TabLast`): وقتی `s.all_view` از `tab_display_order(&s.tabs)` استفاده کنند وگرنه مثل امروز `tab_display_order_for_session(&s.tabs, s.active_session)`. `NextSession`/`PrevSession` مثل امروز `session_switch` (که از نمای تخت خارج می‌کند).
6. بقیهٔ Rust دست نخورد: `add_tab` تب جدید را به `active_session` می‌دهد؛ `close_tab`، پین، جابه‌جایی تب، گروه‌ها، `tabs_json_filtered` و `sessions_json` (bridge) بدون تغییر.

### ب) JS / HTML / CSS

7. **دکمهٔ هدر `#pv-all-btn`** (نمای کارتی گروه‌بندی‌شده):
   - در `ui/index.html` داخل `#pv-tabs-row` بلافاصله بعد از `#pv-vertical-btn` و قبل از `#pv-fill` اضافه شود:
     ```html
     <button id="pv-all-btn" title="All sessions" data-i18n-title="allSessionsBtn">
       <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"><rect x="2" y="4.2" width="9.2" height="9" rx="2"/><path d="M4.9 4.2V3.3A1.2 1.2 0 0 1 6.1 2.1h6.3A1.4 1.4 0 0 1 13.8 3.5v6.3a1.2 1.2 0 0 1-1.2 1.2h-1.4"/></svg>
     </button>
     ```
     (آیکون شبیه «چند لایه/چند زبانه»؛ اگر آیکون بهتری با همان سبک stroke ۱.۳px و ۱۳px داری می‌توانی عوضش کنی.) کلید i18n جدید در هر دو دیکشنری کنار `sessionAll`: `allSessionsBtn`: en `'All sessions'`، fa `'همهٔ سشن‌ها'`.
   - در `ui/app.css`: `#pv-all-btn` را به دو فهرست سلکتور مشترک دکمه‌های آیکون اضافه کن — خط ~۲۵۷۲ (اندازه/شکل پایه) و خط ~۲۵۸۰ (هاور + `.on`) مثل `#pv-hib-btn`/`#pv-hib-btn.on`.
   - در `ui/app.js`:
     - `PV_VERT_BTNS` (خط ~۷۳۲۲) را به `['pv-session-btn', 'pv-vertical-btn', 'pv-all-btn', 'pv-fill', 'pv-undock', 'pv-hib-btn', 'pv-winctl']` تغییر بده تا در حالت vertical هم دکمه با بقیه به `#pv-head-row` منتقل شود.
     - `onclick`: `if (pvSheetAll && pvSheetOpen) closeTabSheet(); else openAllTabsSheet();` (openAllTabsSheet همان تابع فعلی؛ در همهٔ چیدمان‌ها به لطف اصلاح عریض باز می‌ماند).
     - وضعیت `.on`: کلاس `on` روی `#pv-all-btn` وقتی `pvSheetAll && pvSheetOpen` (در `openAllTabsSheet`/`closeTabSheet` یا هر دو جا که `.on` دکمه‌های دیگر عوض می‌شود به‌روز شود). دکمه همیشه دیده شود (حتی با یک سشن).
8. **ردیف «همه» در popover (`renderSessionsPopover`)**:
   - `allRow` مثل امروز اولین فرزند `#pv-sp-list` + `.pv-sp-sep`.
   - `allRow.classList.toggle('active', !!pvState.allView)` و اگر `pvState.allView` بود `✓` (`el('span','pv-sess-check','✓')`) — نشان می‌دهد نمای تخت فعال است (نه `pvSheetAll`).
   - `allRow.onclick = () => { if (!pvState.allView) send({ cmd: 'pv_all_view', on: true }); closeSessionsPopover(); };` (برگهٔ کارتی باز نشود).
   - ردیف‌های سشن مثل امروز `pv_session_switch`.
9. **`renderPvSessionUI()`** (~خط ۵۴۰۳): وقتی `pvState.allView` است `lbl = t('sessionAll')` و `hex = '#8b8f96'` به‌جای `pvSessionLabel(cur)`/`pvSessionHex(cur)` (برای chrome/vtabs `--sess-color`، `#pv-session-name`، `#pv-vtabs-title`، `title` دکمه‌ها، `#pv-vtabs-sess-letter`). در غیر این صورت دقیقاً رفتار امروز.
10. **نوار سشن‌های برگهٔ زبانه‌ها (`#pv-sheet-sessions` در `renderTabSheet`)**: چیپ `.pv-sheet-schip-all` وقتی `pvSheetAll || pvState.allView` کلاس `active` بگیرد؛ `onclick` آن مثل امروز `pvSheetAll = true; renderTabSheet();` (می‌رود به نمای کارتی گروه‌بندی‌شده). چیپ‌های سشن مثل امروز (`s.active && !pvSheetAll`؛ در allView هم Rust `active:false` می‌دهد). `onclick` چیپ سشن مثل امروز + شرط narrow اصلاح عریض.
11. **نمای تخت**: نوار تب افقی (`#pv-tabs`) و زبانه‌های عمودی (`#pv-vtabs-list`) از `pvState.tabs`/`pvState.groups` می‌خوانند و با payload تازه خودکار همهٔ تب‌ها را تخت نشان می‌دهند؛ اگر جایی رندر بر اساس `pvState.sessions` یا `s.active` مانع بود بررسی/اصلاح کن. در نمای تخت هیچ برچسب/سرصفحهٔ سشنی به تب‌ها اضافه نکن. برگهٔ زبانه‌ها در narrow در این نما `pvState.tabs` را عادی (تخت) رندر می‌کند چون `pvSheetAll` خاموش است — همان کد فعلی `else` درست است.

### ج) تست (`tests/sessions.js`)

12. تست‌های موجود را با مدل تازه هم‌خوان کن (هم برای `fa` و `en`):
    - در `sheetAllSessionsTest` (نمای کارتی): باز کردن نما را از کلیک `.pv-sess-all` به کلیک **`#pv-all-btn`** تغییر بده؛ assert کن دکمه در `#pv-tabs-row` است، بعد از کلیک `pv-tabsheet` باز است و `#pv-all-btn.on` دارد، و کلیک دوباره ببندد. بقیهٔ assertها (کارت‌ها/سرصفحه‌ها/چیپ‌ها/بازگشت با چیپ سشن/کلیک کارت/ریست/چیدمان عریض) سر جایشان و سبز.
    - تست تازهٔ نمای تخت: state با `allView: true`، `tabs` = همهٔ ۴ تب سه سشن (همان payload واقعی Rust)، `allTabs` همان‌ها، `sessions` هر سه `active: false`، `groups: []`؛ چیدمان عریض (`width: 1400`):
      - `#pv-session-name` متن `t('sessionAll')`؛ `#pv-tabs .pv-tab` دقیقاً ۴ پیل تخت؛ کلیک پیل تبی از سشن دیگر `{ cmd: 'pv_select_tab', tab: <id> }` می‌فرستد؛
      - popover: `.pv-sess-all` کلاس `active` و `✓` دارد؛ ردیف‌های سشن هیچ‌کدام `active` نیستند؛
      - حالت narrow (`width: 400`) با `allView:true` و باز کردن برگه: `#pv-sheet-list .pv-sheet-tab` = ۴ کارت تخت و هیچ `.pv-sheet-sess-sec` نیست؛ `.pv-sheet-schip-all` `active`؛ کلیک چیپ سشن `pv_session_switch` می‌فرستد.
    - تست popover در حالت عادی (`allView:false`): `.pv-sess-all` نه `active` نه `✓`؛ کلیک روی آن `{ cmd: 'pv_all_view', on: true }` می‌فرستد و popover بسته می‌شود (دیگر برگه باز نمی‌شود).
    - تست‌های موجود دیگر (horizontal/vertical/settings) دست‌نخورده سبز بمانند.
13. اگر تست Rust فیلد payload را assert می‌کند به‌روز شود (`allTabs` می‌ماند، `allView` اضافه می‌شود).

### پذیرش
- `node tests/sessions.js` → `sessions ok`
- `node tests/mobile-tabs.js`، `node tests/vertical-tabs.js`، `node tests/split-tabs.js` → `ok`
- `cargo build --release` → موفق (Rust عوض شده).
- گزارش: فایل‌ها، خروجی خام دستورها، و اینکه دکمهٔ هدر در vertical هم به head-row منتقل می‌شود و نمای تخت در نوار تب/vtabs/برگه تخت است.
