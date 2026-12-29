# TASK_SPEC_SPLIT_TABS.md — نمای تقسیم‌شدهٔ زبانه‌ها (Split view) در هرمس براوزر، با UX کروم

**قبل از هر کاری، `README.md` ریشه را کامل بخوان — این قاعده برای هر پیام این نشست است، نه فقط پیام اول.**

> ریپو: `/data/Codes/hermes-lite`، شاخهٔ `main`، HEAD = `70f1bc0`.
> درخت کاری dirty است: کار تسک‌های «هویت جعلی» (`TASK_SPEC_IDENTITY_SPOOF.md` و `TASK_SPEC_IDENTITY_SPOOF_FIX.md`) در همین فایل‌ها (`src/main.rs`، `src/qt_ffi.rs`، `qt/hermes_qt.cpp`، `qt/hermes_qt.h`، `ui/app.js`، `ui/app.css`، `ui/index.html` + فایل‌های `assets/identity-spoof.js`، `tests/identity*.js`) پیاده شده و هنوز کامیت نشده است. **آن کار مال تو نیست: برنگردان، پاک نکن، خطوط مربوط به `identity_*` و شیم هویت را تغییر نده.** کار این اسپک را روی همین درخت اضافه کن (ویرایش در همان فایل‌ها آزاد است، فقط بخش‌های هویت را دست نزن).
> **کامیت نکن، تگ نزن، پوش نکن.** اپ زندهٔ `hermes-lite` را ری‌استارت نکن، سرویس systemd را دست نزن، و `~/.local/bin/hermes-lite` را جایگزین نکن.
> **با `ask_user_question` توقف نکن؛ اگر جایی برخورد دیدی تصمیم معقول بگیر، چیز موجود را نشکن و یک خط در گزارش بنویس.**

## هدف کاربر (یک پاراگراف)

در هرمس براوزر (پنل پیش‌نمایش درون‌برنامه و پنجرهٔ جدای «مرورگر هرمس») باید بتوان دو زبانهٔ وب را در یک «نمای تقسیم‌شده» (split view) کنار هم (چپ/راست) یا بالا/پایین نشان داد، **دقیقاً با همان تجربهٔ کاربری Chrome 145**:
یکی از دو نما «فعال» است (حاشیهٔ ضخیم‌تر، نوار نشانی/بازگشت/بارگذاری/جستجو فقط روی همان اثر می‌کند)، نمای غیرفعال با حاشیهٔ کم‌رنگ‌تر است و نشانی‌اش در پایین-راست همان نیمه به‌صورت چیپ دیده می‌شود؛ کلیک روی نمای غیرفعال آن را فعال می‌کند (بدون بارگذاری دوباره). ساخت split از منوی راست‌کلیک زبانه («افزودن زبانه به نمای تقسیم‌شدهٔ جدید»، «نمای تقسیم‌شدهٔ جدید با زبانهٔ فعلی»)، از منوی راست‌کلیک پیوند در صفحه («باز کردن پیوند در نمای تقسیم‌شده»)، با کشیدن زبانه به لبهٔ چپ/راست/پایین پنجره («Create split view») و با میان‌بر `Shift+Alt+N`؛ مدیریت split از آیکون split در سمت چپ نوار نشانی و منوی راست‌کلیک زبانه: «جدا کردن»، «بستن نمای دیگر»، «جابه‌جایی جای نماها»، «تغییر به نمای بالا/پایین / کنار هم». جداکنندهٔ بین دو نما با کشیدن قابل تغییر اندازه است (نسبت ۲۵٪ تا ۷۵٪). در دو زبانهٔ تقسیم‌شده در نوار زبانه‌ها کنار هم و با قاب مشترک دیده می‌شوند. ترکیب split در `session.json` ذخیره و در اجرای بعدی بازیابی می‌شود.
**حالت کم‌عرض (موبایل):** وقتی عرض ناحیهٔ صفحه کمتر از ۷۲۰ پیکسل CSS است، دو نما کنار هم له نمی‌شوند؛ یک نما (فعال) تمام‌عرض نشان داده می‌شود و یک نوار جابه‌جایی دو‌بخشی (favicon + عنوان هر دو نما، بخش فعال برجسته) بالای صفحه ظاهر می‌شود؛ در برگهٔ زبانه‌های موبایل، جفت تقسیم‌شده یک کارت با دو ردیف است. جزئیات دقیق در بخش‌های زیر آمده و **قرارداد بسته** است.

## تصمیم‌های تعیین‌شده (تغییرشان نده)

1. فقط دو نما در هر split (مثل کروم)؛ هر زبانه حداکثر با یک زبانهٔ دیگر جفت می‌شود.
2. فقط زبانه‌های واجد شرایط (`splitEligible`) وارد split می‌شوند: `kind === 'web'`، `!private`، `!pinned`، URL غیرخالی و غیر `about:blank`. زبانه‌های داخلی (files/git/settings/downloads/bookmarks/history) و ناشناس و سنجاق‌شده هرگز (منوی split برایشان دیده نمی‌شود).
3. محور split دو حالت دارد: `h` = کنار هم (چپ/راست، پیش‌فرض) و `v` = بالا/پایین. نسبت پیش‌فرض ۰٫۵، مجاز `[0.25, 0.75]`.
4. جهت: زبانهٔ اول جفت (نزدیک‌تر در نوار زبانه‌ها) = نمای چپ/بالا؛ زبانهٔ دوم = راست/پایین. جفت همیشه در آرایهٔ `tabs` کنار هم‌اند (بلافاصله پس از هم).
5. «نمای فعال» همان `s.active` موجود است؛ هیچ حالت جدیدی برای active ساخته نمی‌شود. ابزارها (back/forward/reload/bookmark/zoom/find/آدرس) خودشان الان per-active کار می‌کنند و نباید عوض شوند.
6. آستانهٔ حالت کم‌عرض: عرض ناحیهٔ صفحه بر حسب **پیکسل CSS** کمتر از `720` ⇒ حالت «نوار جابه‌جایی تک‌نما»؛ وگرنه کنار هم/بالا-پایین. در حالت کم‌عرض محور و نسبت ذخیره می‌شوند ولی رندر تک‌نماست.
7. جداکننده (divider) HTML است (`#pv-divider`) و در شکاف ۶ پیکسلی بین دو نما می‌نشیند (چون دو نمای صفحه ویجت‌های بومی‌اند، شکاف بین‌شان بخش HTMLِ زیرین را نشان می‌دهد). حاشیهٔ نمای فعال، چیپ نشانی نمای غیرفعال و هایلایت «Create split view» ویجت بومی Qt هستند (HTML روی نمای بومی رنگ نمی‌شود).
8. کشیدن زبانه به لبه‌ها با کلید config `pvSplitDrag` (پیش‌فرض `true`) کنترل می‌شود — هم‌نام و هم‌معنی گزینهٔ Appearance کروم.

## قرارداد بسته — الف) Rust (`src/main.rs`)

### ۱) دادهٔ زبانه و وضعیت

در `struct PvTab` این سه فیلد را اضافه کن (و در همهٔ جاهایی که `PvTab { ... }` ساخته می‌شود مقدار پیش‌فرض بده):

```rust
/// Split-view partner tab id (0 = not in a split). Both sides carry each other's id.
split: u64,
/// Axis of the split pair: false = side-by-side (left/right), true = stacked (top/bottom).
split_axis: bool,
/// Fraction of the page area given to the first (left/top) view, clamped to 0.25..=0.75.
split_ratio: f64,
```

در `struct PvState` دو فیلد کش اضافه کن تا با تغییر resize/undock فقط در صورت تغییر وضعیت push شود:

```rust
split_narrow: bool,
split_wide: bool,
```

### ۲) ثابت‌ها و توابع خالص (با تست واحد)

نزدیک `PV_STATUSBAR_H`:

```rust
/// Gap between the two split panes (device px); the HTML divider sits in this gap.
const SPLIT_GAP: i32 = 6;
/// Below this page-area width (CSS px) a split renders as one pane + a switcher bar.
const SPLIT_NARROW_W: i32 = 720;
/// Height of the narrow-mode split switcher bar added to the chrome (same unit as --pv-extra).
const SPLIT_BAR_H: i32 = 30;
const SPLIT_MIN_RATIO: f64 = 0.25;
const SPLIT_MAX_RATIO: f64 = 0.75;

fn split_ratio_clamp(r: f64) -> f64 { if !r.is_finite() { 0.5 } else { r.clamp(SPLIT_MIN_RATIO, SPLIT_MAX_RATIO) } }

/// (left/top rect, right/bottom rect) inside `area` for an axis ('h' side-by-side, 'v' stacked).
fn split_pane_rects(area: HqRect, stacked: bool, ratio: f64) -> (HqRect, HqRect) {
    let ratio = split_ratio_clamp(ratio);
    if stacked {
        let usable = (area.height() - SPLIT_GAP).max(2);
        let h1 = ((usable as f64 * ratio).round() as i32).clamp(1, usable - 1);
        (HqRect::new(area.x(), area.y(), area.width(), h1),
         HqRect::new(area.x(), area.y() + h1 + SPLIT_GAP, area.width(), usable - h1))
    } else {
        let usable = (area.width() - SPLIT_GAP).max(2);
        let w1 = ((usable as f64 * ratio).round() as i32).clamp(1, usable - 1);
        (HqRect::new(area.x(), area.y(), w1, area.height()),
         HqRect::new(area.x() + w1 + SPLIT_GAP, area.y(), usable - w1, area.height()))
    }
}

/// Whether a tab may join a split view (kind/private/pinned/url only; error/unloaded checked at render time).
fn split_eligible(kind: &str, private: bool, pinned: bool, url: &str) -> bool {
    kind == "web" && !private && !pinned && !url.is_empty() && url != "about:blank"
        && (url.starts_with("http://") || url.starts_with("https://"))
}
```

تست‌های واحد (در `mod tests` همان فایل) با نام‌های `split_pane_rects_side_by_side_keeps_gap_and_sum`، `split_pane_rects_stacked_keeps_gap_and_sum`، `split_ratio_clamp_limits_and_defaults`، `split_eligible_rules` — مجموع دو رکت + `SPLIT_GAP` باید دقیقاً `area` را پر کند و رکت‌ها همپوشانی نداشته باشند.

### ۳) helperهای متد روی `PreviewCtl`

```rust
fn split_partner(&self, id: u64) -> Option<u64>            // tab with split == id and split != 0 (id != itself)
fn split_clear(&self, id: u64)                              // sets split=0 on the tab and on its partner (if any)
fn split_pair(&self, a: u64, b: u64, stacked: bool) -> bool  // see contract below
fn split_active_pair(&self) -> Option<(u64, u64, bool, f64)> // (left_id, right_id, stacked, ratio) if active tab has a partner
fn split_should_narrow(&self) -> bool                        // see geometry
```

`split_pair(a, b, stacked)` — قرارداد:
- اگر `a == b` یا هرکدام واجد شرایط نباشد یا در یک سشن نباشند ⇒ `false` (بدون تغییر).
- split فعلی هر دو (و شریک‌های قبلی‌شان) با `split_clear` پاک شود.
- `b` در `s.tabs` برداشته و **بلافاصله بعد از `a`** درج شود (ترتیب `a` سپس `b` = چپ/بالا سپس راست/پایین). `a` جایش را حفظ می‌کند. اگر `b` عضو جفت‌بودن قبلی بود شریکش بی‌جفت می‌ماند.
- `b.group = a.group` (شریک، گروه `a` را می‌گیرد؛ اگر `a` در گروه است `b` هم عضو همان گروه شود).
- `split` هر دو به هم اشاره کند؛ `split_axis = stacked`؛ `split_ratio = 0.5`.
- اگر `b.unloaded` بود، مثل مسیر انتخاب/بارگذاری موجود آن را لود کن (`unloaded=false` و `load_tab` با URLش) تا نمای دوم واقعاً رندر شود.
- مقدار برگشتی `true`؛ `select(a)` را خودِ فراخوان انجام می‌دهد (نه داخل `split_pair`).

### ۴) پیام‌های IPC جدید (در `handle_browser_ipc`، تا از هر دو پنجره کار کنند)

همه در همان `match msg["cmd"]` بزرگ که `pv_tab_drop` / `pv_group_new` هست اضافه شوند:

| cmd | payload | کار |
|---|---|---|
| `pv_split_with` | `{left, right, axis}` | `split_pair(left, right, axis == "v")`؛ اگر موفق بود `select(left)` و `show()` و `push_state()`؛ اگر ناموفق بود فقط `push_state()` |
| `pv_split_axis` | `{axis}` | روی جفت تب فعال: `split_axis = (axis == "v")` روی هر دو؛ `apply_geometry`؛ `push_state` |
| `pv_split_reverse` | `{}` | دو زبانهٔ جفت فعال را در `s.tabs` جابه‌جا کن (ضمناً جای `a` و `b` عوض؛ زبانهٔ فعال همان می‌ماند)؛ `apply_geometry`؛ `push_state` |
| `pv_split_separate` | `{tab}` | `split_clear(tab)`؛ `apply_geometry`؛ `push_state` |
| `pv_split_close_other` | `{tab}` | شریک `tab` را با همان `close_tab` موجود ببند |
| `pv_split_ratio` | `{ratio}` | روی جفت تب فعال `split_ratio = split_ratio_clamp(ratio)` روی هر دو؛ `apply_geometry` (بدون push_state — از JS فقط استایل divider محلی به‌روز می‌شود) |
| `pv_split_hint` | `{edge}` | `edge` ∈ `""|"left"|"right"|"bottom"`؛ اگر `!config.pvSplitDrag` یا تب فعال واجد شرایط/رندرپذیر نیست ⇒ فقط hide؛ وگرنه هایلایت را روی نیمهٔ متناظر ناحیهٔ صفحه نشان بده (بند ج) |
| `pv_split_drop` | `{tab, edge}` | `tab` = زبانهٔ کشیده‌شده، `cur` = تب فعال فعلی؛ اگر `!config.pvSplitDrag` یا `tab == cur` یا نامعتبر ⇒ فقط hide هینت. `edge == "left"` ⇒ `split_pair(tab, cur, false)` و `select(tab)`؛ `edge == "right"` ⇒ `split_pair(cur, tab, false)` و `select(tab)`؛ `edge == "bottom"` ⇒ `split_pair(cur, tab, true)` و `select(tab)`؛ سپس hide هینت و `show()`/`push_state()` |

### ۵) عملیاتی که split را می‌شکنند

قاعدهٔ کلی: هر عملیاتی که یک زبانه را از جای کنار جفتش جدا می‌کند یا از دید خارج می‌کند، اول `split_clear(id)` را صدا بزند (هر دو طرف بی‌جفت). حداقل این‌ها را بگیر: `close_tab` (بعد از برداشتن تب، `split_clear` روی شریکِ تبِ بسته‌شده)، `pv_pin_tab` (چه سنجاق چه برداشتن سنجاق)، `pv_tab_drop`، `pv_tab_group`، `pv_group_new` (اگر گروه از زبانه‌های split ساخته می‌شود، اول split بشکند)، `pv_tab_to_session`، `pv_move_tab`، هیبرنه (`pull_tabs_for_hibernate` / `pv_group_hibernate`)، `open_pip`/`pip_release_tab` (هر تب split که به PiP می‌رود بی‌جفت شود) و `hibernate_session` اگر داریم.
- استثنا: `pv_group_collapse` و انتخاب تب (`select`) split را نمی‌شکنند.
- `pv_tab_drop` با target `before`: اگر `before` تبِ دوم یک جفت بود، هدف را به شریک اول همان جفت (که بلافاصله قبل از آن است) عوض کن تا زبانه تازه وسط جفت درج نشود.
- `close_tab`: وقتی تبِ فعالِ یک جفت بسته می‌شود، تب بعدیِ انتخاب‌شده باید **شریک** باشد (شریک فعال می‌شود و تک‌زبانه می‌ماند). منطق موجودِ `next` این را برای جفتِ کنار هم تقریباً می‌دهد؛ صراحتاً اگر `tab.split != 0` و شریک هنوز هست، `next = شریک` را تضمین کن.

### ۶) ذخیره/بازیابی (`save_session` / `restore_session`)

- `save_session`: هر entry علاوه بر کلیدهای فعلی: `"split": <ایندکس entry شریک در همان آرایهٔ tabs ذخیره‌شده، یا -1>`، `"splitAxis": "h"|"v"`، `"splitRatio": f64`. (ایندکس، نه id؛ چون idها در بازیابی عوض می‌شوند.) فقط وقتی partner هم در همان آرایه ذخیره شده باشد مقدار معتبر دارد.
- `restore_session`: برای هر entry ایندکس اصلی‌اش را نگه دار (نگاشت `saved_index -> new_tab_id`). بعد از ساخته‌شدن همهٔ تب‌ها و گروه‌ها و انتساب سشن‌ها، برای هر entry با `split >= 0`: اگر هر دو تب ساخته شده‌اند و هر دو واجد شرایط‌اند `split_pair(a, b, axis)` را صدا بزن و `split_ratio` هر دو را از فایل بگذار. زبانه‌های private هرگز ذخیره/بازیابی نمی‌شوند (موجود)، پس جفت private هرگز نمی‌آید.

### ۷) `push_state` (JSON به UI)

- هر تب در آرایهٔ `tabs`: `"split": t.split`، `"splitAxis": t.split_axis ? "v" : "h"`، `"splitRatio": t.split_ratio`.
- سطح بالا:
  - `"splitNarrow": bool` — تب فعال جفت دارد و `split_should_narrow()` (بند ج) و پنل باز است و `!html_fullscreen`.
  - `"splitWide": bool` — تب فعال جفت دارد و `!splitNarrow` و هر دو زبانه رندرپذیرند (بند ج) و پنل باز است و `!overlay` و `!html_fullscreen`.
  - `"areaRect": {x, y, w, h}` — مستطیل کامل ناحیهٔ صفحه (device px، همان مستطیلی که پیش از تقسیم به host داده می‌شد).
  - `"chromeExtra"` باید `SPLIT_BAR_H` را وقتی `splitNarrow` است اضافه کند: `chromeExtra = (show_bmbar ? 26 : 0) + (pending_cred ? 30 : 0) + (splitNarrow ? SPLIT_BAR_H : 0)`. (توجه: `chrome_extra_h()` هم باید همین را برگرداند تا geometry و HTML هم‌گام بمانند؛ `split_should_narrow` نباید به `chrome_extra_h()` وابسته باشد — بند ج.)
  - `hostRect` مانند الان بماند: در `splitWide` مستطیل نمای **فعال**؛ در بقیه حالت‌ها مستطیل ناحیهٔ صفحه (رفتار امروز).

### ۸) هندسه (`apply_geometry`، `sync_content`، `split_should_narrow`)

- `split_should_narrow()`: عرض ناحیهٔ صفحه بر حسب پیکسل CSS کمتر از `SPLIT_NARROW_W`. برای همین مثل `apply_geometry` عرض موجود را حساب کن: پنجرهٔ مقصد (`undock.win.size()` اگر undocked، وگرنه `self.window.size()`)، منهای `strip` (`current_vtab_strip()`) و در حالت docked غیر fill منهای ۱۴. سپس `width_device / zoom < SPLIT_NARROW_W` که `zoom = if undocked || fill { 1.0 } else { load_config()["zoom"] as f64 ... unwrap_or(1.0) }`. این تابع فقط به اندازهٔ پنجره/چیدمان نگاه کند، نه به `chrome_extra_h`.
- `chrome_extra_h()`: `+ if split_bar_shown { SPLIT_BAR_H } else { 0 }` که `split_bar_shown = split_active_pair().is_some() && split_should_narrow() && !html_fullscreen`.
- `apply_geometry()`: مستطیل ناحیهٔ صفحه `area` را **دقیقاً مثل امروز** حساب کن (با `extra = chrome_extra_h()` که حالا نوار را دارد). اگر `splitWide` (تب فعال جفت دارد و `!split_should_narrow()` و `!html_fullscreen` و `!s.overlay` و هر دو زبانه رندرپذیر): با `split_pane_rects(area, stacked, ratio)` دو رکت `r1 (چپ/بالا)` و `r2 (راست/پایین)` بگیر. اگر در `s.tabs` تب فعال قبل از شریکش است ⇒ `host_rect = r1`, `split_rect = r2`؛ وگرنه برعکس. `self.host.set_rect(host_rect)`، `self.split_host.set_rect(split_rect)`، `set_host_rect(host_rect)` برای آینه‌کردن به JS (که `window.__previewHostRect` را صدا می‌زند) — و در state `areaRect = area`. اگر `splitWide` نیست: `set_host_rect(area)` مثل امروز و `split_host` مخفی.
  - `renderable(tab)` = `tab.kind == "web"` && URL غیرخالی/غیر `about:blank` && `tab.error.borrow().is_none()` && تب در سشن فعال است && در PiP نیست && `!tab.unloaded`. (در `splitWide` هر دو باید رندرپذیر باشند؛ وگرنه تک‌نمای معمولی/پنل HTML مثل امروز.)
- `apply_geometry` در پایان: اگر `split_narrow`/`split_wide` محاسبه‌شده با مقدار کش‌شده در `PvState` فرق داشت، مقدارها را به‌روز کن و `push_state_soon()` بزن (تا resize/undock از مرز ۷۲۰ که رد می‌شود UI خبردار شود). این مقادیر در `push_state_now` هم از همان کش یا بازمحاسبه استفاده شوند.
- `sync_content()`:
  - حالت `splitWide`: هم `host` (تب فعال) و هم `split_host` (شریک) نمایش داده و visible شوند: `self.host.set_active_webview(&active.wv)` و `self.split_host.set_active_webview(&partner.wv)`؛ `host.set_visible(true)`، `split_host.set_visible(true)`؛ سپس `self.sync_split_overlays(...)` (بند ج).
  - حالت `splitNarrow`: فقط `host` با تب فعال، مستطیل کامل ناحیه (apply_geometry همین را داده)، `split_host` مخفی، اورلی‌های split مخفی.
  - بقیهٔ حالت‌ها (overlay، html_fullscreen، تب غیر وب، خطا، تک‌زبانه): رفتار امروز **دقیقاً** حفظ شود؛ `split_host` و اورلی‌های split مخفی (`sync_split_overlays` را در هر مسیر صدا بزن یا hide کن).
  - `host_on` موجود (که `host.set_visible` را کنترل می‌کند) برای حالت splitWide هم باید true باشد (تب فعال رندرپذیر است). دقت: `web` موجود برای تب فعال حالا باید در splitWide true باشد (رندرپذیر بودن هر دو).
- `sync_split_overlays(...)`: یک متد که وضعیت ویجت‌های بومی را تنظیم می‌کند:
  - frame: در `splitWide` روی رکت نمای فعال با رنگ accent نمایش؛ وگرنه مخفی.
  - chip: در `splitWide` روی گوشهٔ پایین-راست نمای **غیرفعال** (شریک) با متن URL شریک؛ وگرنه مخفی.
  - hint: فقط با `pv_split_hint` نمایش داده می‌شود و در همهٔ حالت‌های غیر splitWide (یا hide) مخفی.
  - ترتیب مهم: اول host/split_host visible شوند، بعد این متد صدازده شود (چون setters خودشان raise می‌کنند).
- `html_fullscreen`: مستطیل تمام‌پنجره برای host تب فعال مثل امروز؛ splitWide/شرکا/اورلی‌ها مخفی.
- `undock()`/`close_undock()`/`dock()`: `split_host` و ویجت‌های اورلی split را هم مثل `host`/`status_pill`/`find_bar` به پنجرهٔ جدید reparent/برگردان (بند ج: `split_frame.reparent(&win)`، `split_hint.reparent(&win)`، `split_chip.reparent(&win)`).

### ۹) میان‌بر صفحه‌کلید و پیوند

- در `enum PvShortcut` مقدار `SplitView` اضافه کن. در `pv_key_shortcut`: `shift && alt && !ctrl && (sc == 57 || key == 0x4e || key == 0x6e)` ⇒ `Some(PvShortcut::SplitView)` (چون `alt && !ctrl && !shift` قبلی نیست، این شرط را در جای مناسب بین بلاک‌های موجود بگذار؛ مراقب نبود تداخل با Alt+Left/Right).
- در `handle_shortcut(shortcut)`: برای `SplitView`: اگر `split_active_pair()` هست ⇒ `split_clear(active)` + `apply_geometry` + `push_state`؛ وگرنه اگر تب فعال واجد شرایط و رندرپذیر است ⇒ `self.eval_chrome("window.__pvSplitPicker && window.__pvSplitPicker()")` (منوی انتخاب زبانه در JS باز می‌شود؛ JS با `pv_split_with` برمی‌گردد).
- منوی راست‌کلیک پیوند (سه محل موجود: `undock()`، `add_tab_kind_full_opt`، و `main()` برای webview اصلی — هر سه جایی که `"open_priv"` ساخته می‌شود): آیتم `"open_split"` با برچسب `فارسی: «باز کردن پیوند در نمای تقسیم‌شده» / انگلیسی: "Open link in split view"` اضافه کن (بعد از `open_priv` یا قبل از `copy_link`). هندلر: اگر تب فعال واجد شرایط و رندرپذیر است، تب جدید را با همان روش `open_new` همان محل بساز (`add_tab_in(&link, container)` یا `add_tab_kind_full_opt` — مطابق همان بلاک)، سپس `split_pair(active_before, new_tab, false)`، سپس `select(new_tab)`، `show()` (و در پنجرهٔ جدای undocked مطمئن شو `push_state` می‌شود). اگر تب فعال واجد شرایط نبود ⇒ دقیقاً رفتار `open_new` (تب جدید ساده).
  - دقت: تب جدید بیدرنگ با `select` فعال می‌شود؛ ترتیب جفت `active_before` (چپ) + `new_tab` (راست) است و چون `select(new_tab)` بعدش، نمای فعال = راست — مطابق کروم («with the new page active»).

### ۱۰) config

- در هر مسیر config (پیش‌فرض‌ها در JS بند ب) کلید `pvSplitDrag` بولین، پیش‌فرض `true`.
- در `pv_set_config_key` در لیست `allowed` مقدار `"pvSplitDrag"` را اضافه کن (تا جعبه‌تطبیق تنظیمات مرورگر کار کند).
- هر لیست mirror کلیدهای config به پنجرهٔ دیگر (`__pvConfigSync`؛ هم در شاخهٔ `config` پنجرهٔ اصلی و هم `detached_ipc` که تسک هویت اضافه می‌کند) باید `pvSplitDrag` را هم شامل شود تا با تغییر در یک پنجره، پنجرهٔ دیگر هم‌گام شود.

## قرارداد بسته — ب) UI (`ui/app.js`، `ui/app.css`، `ui/index.html`)

### ۱۱) کلیدهای i18n و رشته‌های دقیق

به `I18N.en` و `I18N.fa` اضافه کن (متن‌ها **عیناً** همین‌ها):

| key | en | fa |
|---|---|---|
| `splitViewTitle` | `Split view` | `نمای تقسیم‌شده` |
| `splitSeparate` | `Separate split view` | `جدا کردن نمای تقسیم‌شده` |
| `splitCloseOther` | `Close other view` | `بستن نمای دیگر` |
| `splitReverse` | `Reverse position` | `جابه‌جایی جای نماها` |
| `splitStacked` | `Change to stacked view` | `تغییر به نمای بالا و پایین` |
| `splitSideBySide` | `Change to side-by-side view` | `تغییر به نمای کنار هم` |
| `splitAddTab` | `Add tab to new split view` | `افزودن زبانه به نمای تقسیم‌شدهٔ جدید` |
| `splitNewWithCurrent` | `New split view with current tab` | `نمای تقسیم‌شدهٔ جدید با زبانهٔ فعلی` |
| `splitNoTabs` | `No other tab available` | `زبانهٔ دیگری در دسترس نیست` |
| `splitPickerTitle` | `Choose a tab to split with` | `یک زبانه برای تقسیم انتخاب کنید` |
| `splitDragSetting` | `Allow split view drag-and-drop on left, right, or bottom edge of window` | `اجازهٔ کشیدن زبانه به لبه‌های چپ، راست یا پایین پنجره برای نمای تقسیم‌شده` |

رشته‌های Rust (منوی بومی، الگوی `if fa { ... } else { ... }` موجود): `open_split` = «باز کردن پیوند در نمای تقسیم‌شده» / "Open link in split view"؛ برچسب هینت کشیدن = «ایجاد نمای تقسیم‌شده» / "Create split view".

### ۱۲) تابع کمکی eligibility در JS

```js
function splitEligibleLocal(tab) {
  return !!tab && tab.kind === 'web' && !tab.private && !tab.pinned
    && typeof tab.url === 'string' && /^https?:\/\//.test(tab.url);
}
function splitPartnerOf(tab) { return tab && tab.split ? (pvState.tabs || []).find((t) => t.id === tab.split) || null : null; }
```
(هم‌ارز `split_eligible` در Rust.)

### ۱۳) نوار زبانه‌ها: جفت کنار هم

- در `renderPvChrome` (و `renderPvVertical`) وقتی ترتیب نمایشی زبانه‌ها را می‌سازی، جفت split را در یک قاب مشترک بکش:
  - HTML افقی (`#pv-tabs`): `<div class="pv-split">` شامل `pvTabItem(left)` و `pvTabItem(right)` (هر دو `.pv-tab` با کلاس اضافهٔ `in-split`؛ تب فعال همان `.active` موجود). ترتیب DOM همان ترتیب `tabs` (اول = چپ). جفت داخل گروه/`pvGroupRuns` هم باید درست جا بگیرد: اگر جفت در گروه است هر دو در همان گروه‌اند (چون `split_pair` گروه را یکی کرد); پیاده‌سازی ساده: در مسیر رندر، زبانه‌ای که `split` دارد و `split` شریکش بلافاصله بعدش در همان ران است را با هم داخل `.pv-split` بگذار و از تکرار دوباره‌اش صرف‌نظر کن.
  - HTML عمودی (`#pv-vtabs-list`): `<div class="pv-vsplit">` شامل دو `pvVtabItem` (کلاس `in-split`)، چیدمان ستونی، با همان قاب مشترک.
  - CSS (از توکن‌های موجود استفاده کن، قاب مشترک کم‌رنگ):
    ```css
    .pv-split { display: inline-flex; align-items: center; gap: 2px; padding: 1px; height: 30px; box-sizing: border-box;
                border-radius: 11px; box-shadow: inset 0 0 0 1px var(--border); flex: 0 1 auto; min-width: 0; }
    .pv-split > .pv-tab { min-width: 0; }
    .pv-vsplit { display: flex; flex-direction: column; gap: 2px; padding: 1px; border-radius: 11px;
                 box-shadow: inset 0 0 0 1px var(--border); min-width: 0; }
    .pv-vsplit > .pv-vtab { min-width: 0; }
    ```
    ارتفاع/گردی را با ارتفاع واقعی `.pv-tab` موجود هم‌تراز کن (اگر `.pv-tab` ۲۸px است، ۳۰px بالا = ۲۸ + ۲×۱ درست است؛ اگر فرق داشت همان قاعدهٔ ۱px پدینگ + سایهٔ inset را حفظ کن).
  - زبانه‌های split باید با کلیک عادی `pv_select_tab` بفرستند (موجود)، راست‌کلیک `pvTabMenu` (بند ۱۵)، درگ مرتب‌سازی موجود (Rust split را می‌شکند).

### ۱۴) منوی راست‌کلیک زبانه (`pvTabMenu`)

قبل از آیتم سنجاق (ابتدای منو) این بلوک را اضافه کن (با جداکنندهٔ `{ sep: true }` بعدش):
- اگر زبانه **در split است** (`tab.split`):
  - `t('splitSeparate')` ⇒ `send({cmd:'pv_split_separate', tab: tab.id})`
  - `t('splitCloseOther')` ⇒ `send({cmd:'pv_split_close_other', tab: tab.id})`
  - `t('splitReverse')` ⇒ `send({cmd:'pv_split_reverse'})`
  - `t(tab.splitAxis === 'v' ? 'splitSideBySide' : 'splitStacked')` ⇒ `send({cmd:'pv_split_axis', axis: tab.splitAxis === 'v' ? 'h' : 'v'})`
  - سپس `{ sep: true }`
- وگرنه اگر `splitEligibleLocal(tab)` و `tab.id === active.id`:
  - `t('splitAddTab')` ⇒ `openSplitPicker(tab.id)`
  - سپس `{ sep: true }`
- وگرنه اگر `splitEligibleLocal(tab)` و تب فعال هم `splitEligibleLocal(active)` است و `tab.id !== active.id`:
  - `t('splitNewWithCurrent')` ⇒ `send({cmd:'pv_split_with', left: active.id, right: tab.id, axis: 'h'})`
  - سپس `{ sep: true }`

`openSplitPicker(leftId)` (تابعی که هر سه جا صدایش می‌زنند): منوی بومی با `openPvNativeMenu` که یک آیتم `{ header: true, label: t('splitPickerTitle') }` و سپس همهٔ زبانه‌های `splitEligibleLocal` غیر از `leftId` را با `label: pvTabLabel(tab)` لیست کند (و اگر `tab.container > 0` نقطهٔ رنگ کانتینر مثل منوهای موجود `dot`); کلیک ⇒ `send({cmd:'pv_split_with', left: leftId, right: tab.id, axis: 'h'})`. اگر کاندیدی نبود یک آیتم `{ label: t('splitNoTabs'), disabled: true }`. آنکر منو: رکت دکمهٔ split (`#pv-split-btn`) یا رکت زبانه؛ کافی است `{ left: innerWidth/2 - 1, top: 90, width: 1, height: 1 }` یا رکت زبانه کلیک‌شده.
`window.__pvSplitPicker = () => { const a = (pvState.tabs||[]).find(t => t.active); if (a && splitEligibleLocal(a) && !a.split) openSplitPicker(a.id); };`

### ۱۵) دکمهٔ split در نوار نشانی + منوی آن

- در `ui/index.html` داخل `#pv-urlwrap` به‌عنوان **اولین فرزند** (قبل از `#pv-ctx-chip`):
  `<button id="pv-split-btn" hidden title="Split view" data-i18n-title="splitViewTitle">` با آیکون SVG دو نیمهٔ کنار هم (دو مستطیل با یک خط عمودی وسط؛ ۱۴px). چون `#pv-urlwrap` خودش `dir="ltr"` است، «چپ نوار نشانی» همان‌جا درست می‌نشیند.
- استایل دکمه مثل دکمه‌های آیکونی chrome (`#pv-split-btn` را به قواعد استایل دکمه‌های نوار نشانی اضافه کن؛ `#pv-split-btn[hidden] { display: none; }`).
- در `renderPvChrome`: `$('#pv-split-btn').hidden = !(active && active.split);` و `on` بودن/تیتر را اگر لازم بود به‌روز کن.
- `onclick`: منوی بومی `openPvNativeMenu` با همان چهار آیتم مدیریتی بند ۱۵ روی تب فعال (Separate / Close other / Reverse / تغییر محور) با آنکر رکت دکمه.
- در RTL هم چیدمان `#pv-urlwrap` دست‌نخورده بماند؛ دکمه اولین فرزند است و ظاهرش با `dir="ltr"` والد خودش LTR است.

### ۱۶) نوار جابه‌جایی حالت کم‌عرض (`#pv-split-bar`)

- در `ui/index.html` داخل `#pv-chrome` به‌عنوان آخرین فرزند (بعد از `#pv-credsave`):
  `<div id="pv-split-bar" hidden dir="ltr"></div>`
- CSS:
  ```css
  #pv-split-bar { order: 9; flex: 0 0 100%; display: flex; align-items: center; gap: 2px; height: 30px; width: 100%;
                  border-top: 1px solid var(--border); padding: 2px 0 0; box-sizing: border-box; }
  #pv-split-bar[hidden] { display: none; }
  .pv-split-seg { flex: 1 1 0; min-width: 0; display: flex; align-items: center; gap: 6px; height: 24px; padding: 0 6px;
                  border: 0; border-radius: 7px; background: transparent; color: var(--muted); font: inherit;
                  font-size: 12.5px; cursor: pointer; text-align: start; }
  .pv-split-seg.on { background: var(--hover, var(--btn)); color: var(--text); }
  .pv-split-seg .pv-tab-fav { flex: 0 0 auto; }
  .pv-split-seg .pv-split-seg-label { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .pv-split-seg .pv-split-seg-close { flex: 0 0 auto; border: 0; background: transparent; color: inherit; padding: 2px; cursor: pointer;
                  border-radius: 5px; display: inline-flex; align-items: center; justify-content: center; }
  .pv-split-seg .pv-split-seg-close:hover { background: var(--btn); }
  ```
  (اگر توکن `--hover` در این تم‌ها نیست از توکن hover موجود دکمه‌های chrome استفاده کن؛ رنگ متن فعال `var(--text)` و غیرفعال `var(--muted)` الزامی است.)
- در `renderPvChrome` تابع `renderPvSplitBar(tabs)` را صدا بزن:
  - `const on = !!pvState.open && !!pvState.splitNarrow;` ⇒ `bar.hidden = !on;` (و در حالت بسته/غیر split خالی بگذار).
  - وقتی on: دو `.pv-split-seg` به ترتیب `tabs` (زبانهٔ اول جفت = سمت چپ/راست‌چین طبق جهت نوار؛ `dir="ltr"` نوار را نگه دار تا ترتیب چپ=اول درست بماند): هر کدام `[favicon (همان منطق pvTabIcon)] + <span class="pv-split-seg-label">pvTabLabel(tab)</span> + <button class="pv-split-seg-close">×</button>`؛ کلاس `on` روی تب فعال؛ کلیک روی seg ⇒ `send({cmd:'pv_select_tab', tab: tab.id})`؛ کلیک روی × ⇒ `closePvTab(tab)` (stopPropagation). `closePvTab` موجود.
  - `body.classList.toggle('pv-split-narrow', on)` (برای CSS اضافی لازم؛ ارتفاع chrome از `--pv-extra` می‌آید که Rust ۳۰ اضافه‌اش کرده).
- `#pv-split-bar` از allowlistهای `body[data-window="browser"] > :not(...)` مصون است چون داخل `#pv-chrome` است؛ فقط در `#pv-files`/پنل‌های دیگر: در حالت پنل/صفحهٔ داخلی splitWide/splitNarrow نیستند (چون تب فعال غیر وب است) پس نوار خودش hidden می‌شود.

### ۱۷) جداکنندهٔ کشیدنی (`#pv-divider`)

- در `ui/index.html` یک فرزند مستقیم `body` (خارج از `#pv-chrome`، مثلاً بعد از `#pv-chrome`):
  `<div id="pv-divider" hidden></div>`
- **باید** به allowlist قانون `body[data-window="browser"] > :not(#pv-chrome):not(#pv-vtabs):...` اضافه شود (`:not(#pv-divider)`) و در `#pv-files, #pv-git, ...` لیست zoom (خط `zoom: var(--pv-inv, 1)`) هم `#pv-divider` بیاید تا با zoom هم‌مقیاس شود.
- CSS پایه:
  ```css
  #pv-divider { position: fixed; z-index: 60; touch-action: none; background: transparent; }
  #pv-divider[hidden] { display: none; }
  #pv-divider::after { content: ''; position: absolute; background: var(--border); border-radius: 1px; }
  #pv-divider.h::after { left: 50%; top: 0; bottom: 0; width: 1px; transform: translateX(-50%); }
  #pv-divider.v::after { top: 50%; left: 0; right: 0; height: 1px; transform: translateY(-50%); }
  #pv-divider.h { cursor: col-resize; }
  #pv-divider.v { cursor: row-resize; }
  #pv-divider:hover::after, #pv-divider.dragging::after { background: var(--accent, var(--dot-busy)); }
  #pv-divider.h:hover::after, #pv-divider.h.dragging::after { width: 3px; }
  #pv-divider.v:hover::after, #pv-divider.v.dragging::after { height: 3px; }
  ```
- `renderPvDivider()` از `renderPvChrome` (و `applyPvWidth`/resize چون `--pv-inv`/zoom عوض می‌شود): اگر `pvState.splitWide` و `pvState.areaRect` معتبر بود:
  - `const z = browserWin() ? 1 : (Number(config.zoom) || 1);`
  - `A = areaRect` بر حسب device px؛ CSS px = `A.x / z` و... (مثل تبدیل‌های موجود در app.js برای `--pv-w`). چون `#pv-divider` zoom ندارد (`zoom: var(--pv-inv)` رویش هست ⇒ مختصاتش در CSS pxِ zoom‌خورده است): دقیقاً مثل `#pv-chrome` (که `left/right/top` آن با var کار می‌کند) محاسبه کن: `left = A.x / z`، `top = A.y / z`، `width = A.w / z`، `height = A.h / z`؛ محور از تب فعال/شریک: اگر `active.splitAxis === 'v'` کلاس `v` وگرنه `h`؛ نسبت `r = clamp(active.splitRatio ?? 0.5, .25, .75)`؛ `gap = 6 / z`:
    - `h`: `div.style.left = (A.x/z + (A.w/z - gap) * r) + 'px'`؛ `top = A.y/z`؛ `width = gap + 'px'`؛ `height = A.h/z + 'px'`.
    - `v`: `top = (A.y/z + (A.h/z - gap) * r) + 'px'`؛ `left = A.x/z`؛ `height = gap + 'px'`؛ `width = A.w/z + 'px'`.
  - نمایش بده؛ وگرنه `hidden = true`.
- کشیدن: روی `#pv-divider` `pointerdown` ⇒ `setPointerCapture`، کلاس `dragging`؛ `pointermove` ⇒ موقعیت اشاره‌گر نسبت به ناحیه (`clientX` یا `clientY` نسبت به `A.x/z`.. و usabe = `A.w/z - gap`) ⇒ `r = clamp(r, .25, .75)`، استایل divider را همان‌جا به‌روز کن (بازخورد فوری) و حداکثر هر ۴۰ms `send({cmd:'pv_split_ratio', ratio: r})`؛ `pointerup`/`pointercancel` ⇒ ارسال آخری + حذف کلاس.
- در overlayها (`wantPvOverlay()`/`pv_overlay`) لازم نیست دست بزنی: Rust در آن حالت `splitWide=false` می‌دهد و divider مخفی می‌شود.

### ۱۸) کشیدن زبانه به لبه‌ها (drag-to-split)

- config پیش‌فرض: در `config = Object.assign({ ... }, data.config || {})` (همان خط بلند حدود ۴۹۱۶) `pvSplitDrag: true` اضافه شود.
- در `pointermove` مربوط به `pvTabDrag` (بخش «tab strip drag & drop») شاخه‌ای که الان وقتی اشاره‌گر از باکس نوار زبانه بیرون می‌رود `return` می‌کند را عوض کن: وقتی `d.active` و اشاره‌گر بیرون باکس است:
  - اگر `config.pvSplitDrag === false` ⇒ مثل قبل (بدون هینت/بدون drop).
  - تب فعال (`pvState.tabs.find(t=>t.active)`) باید `splitEligibleLocal` و `pvState.areaRect` معتبر باشد و `pvState.splitWide` نباشد؟ نه — لبه‌ها وقتی ناحیهٔ صفحه هست کار می‌کنند حتی اگر فعال split نباشد؛ در حالت `splitWide` هم اگر تب فعال split دارد drop با شریک جدید جایگزین می‌شود (Rust `split_pair` اول split قبلی را پاک می‌کند). فقط وقتی ناحیهٔ صفحه واقعاً صفحهٔ وب نشان می‌دهد (تب فعال وب/رندرپذیر؛ به‌سادگی: `pvState.hostRect && pvState.hostRect.w > 0 && active && active.kind === 'web'`).
  - `z = browserWin() ? 1 : (Number(config.zoom) || 1)`؛ `A = pvState.areaRect`؛ `x = e.clientX * z`؟ نه — `clientX` در CSS pxِ همین webview است و `areaRect` device px است؛ مقایسهٔ درست: `A` را با `z` تقسیم کن و در CSS px مقایسه کن (`ax = A.x/z`, `aw = A.w/z`, ...).
  - ناحیه‌های drop: `left` اگر `e.clientX < ax + 0.18*aw`؛ `right` اگر `e.clientX > ax + 0.82*aw`؛ `bottom` اگر `e.clientY > ay + 0.88*ah` و `e.clientX` بین `ax+0.18*aw` و `ax+0.82*aw`؛ وگرنه `''`. شرط لازم `e.clientY >= ay` برای left/right (داخل ناحیهٔ عمودی).
  - `d.splitEdge` را نگه دار؛ هر بار عوض شد `send({cmd:'pv_split_hint', edge})` (و برای `''` هم بفرست تا هینت مخفی شود). در عین حال حالت درج/join نوار را مثل قبل null کن (چون بیرون باکسیم).
  - در ادامهٔ همان `pointermove` (درون باکس) اگر `d.splitEdge` قبلاً ست بود، `d.splitEdge=''` و `send({cmd:'pv_split_hint', edge:''})`.
  - `pointerup`: اگر `d.splitEdge` غیرخالی بود ⇒ `send({cmd:'pv_split_drop', tab: dragTab.id, edge: d.splitEdge})`، `pvDragSuppressClick()`، و `pvDragClear()`؛ در `pvDragClear` اگر `d.splitEdge` بود `send({cmd:'pv_split_hint', edge:''})`.
  - `Escape` حین درگ ⇒ `pvDragCancel()` (یک listener کیبورد اضافه کن).
  - نکته: `pvState.areaRect` در state بیاید (بند ۷ Rust). در پنجرهٔ چتِ docked کم‌عرض (`splitNarrow`) ناحیهٔ صفحه هنوز `areaRect` دارد و کشیدن به لبه‌ها کار می‌کند (drop فوری split می‌سازد و UI به حالت تک‌نما + نوار جابه‌جایی می‌رود) — همان رفتار مورد نظر برای عرض کم.

### ۱۹) برگهٔ زبانه‌های موبایل (`renderTabSheet`/`pvSheetCard`)

- اگر زبانه جفت دارد (`tab.split`): یک کارت با کلاس `pv-sheet-card pv-sheet-split` بساز (نه دو کارت جدا): داخلش دو `<button class="pv-sheet-split-row">` به ترتیب آرایه برای هر یک از دو زبانه: `[favicon][label][×]`؛ ردیف تب فعال کلاس `on` بگیرد. کلیک ردیف ⇒ `send({cmd:'pv_select_tab', tab: t.id})` + `closeTabSheet()`؛ کلیک × ⇒ `closePvTab(t)` (stopPropagation)؛ راست‌کلیک ⇒ `pvTabMenu(e, t)`.
- CSS:
  ```css
  .pv-sheet-split-row { display: flex; align-items: center; gap: 8px; width: 100%; padding: 8px 10px; border: 0; background: transparent;
                        color: inherit; font: inherit; text-align: start; cursor: pointer; }
  .pv-sheet-split-row + .pv-sheet-split-row { border-top: 1px solid var(--border); }
  .pv-sheet-split-row.on { background: var(--hover, var(--btn)); color: var(--text); }
  .pv-sheet-split-row .pv-tab-label { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  ```
- یک آیکون/نشانهٔ کوچک split گوشهٔ کارت (اختیاری ولی ظاهر کارت را از کارت تک‌زبانه متمایز می‌کند): `<span class="pv-sheet-split-mark">` با همان SVG دکمهٔ split، ۱۲px، رنگ `var(--muted)`.
- در حلقهٔ رندر برگه، زبانه‌ای که `split` دارد و شریکش در همان ران است را یک‌بار با کارت مشترک بکش و از تکرار شریک صرف‌نظر کن (همان منطق بند ۱۳).

### ۲۰) تنظیمات مرورگر

- در `ui/index.html` در `#pbs-pane-general` (بعد از ردیف `pbs-statusbar`) ردیف:
  ```html
  <label class="pbs-row">
    <span data-i18n="splitDragSetting">Allow split view drag-and-drop on left, right, or bottom edge of window</span>
    <input id="pbs-splitdrag" type="checkbox">
  </label>
  ```
- در `showBrowserSettings` (جایی که `pbs-statusbar` مقدار می‌گیرد): `$('#pbs-splitdrag').checked = config.pvSplitDrag !== false;`
- `onchange`: `send({cmd:'pv_set_config_key', key:'pvSplitDrag', value: e.target.checked})` (کنار `pbs-statusbar`).
- در `__pvConfigSync` هندلر patch (همان بلوک `pbsSbSet`): اگر `'pvSplitDrag' in patch` ⇒ `pbsSplitSet.checked = patch.pvSplitDrag !== false;` و `config.pvSplitDrag = patch.pvSplitDrag !== false;`.

### ۲۱) همگام‌سازی با پنجرهٔ other / رندر پیش‌نیازها

- `renderPvChrome` باید `renderPvSplitBar(tabs)` و `renderPvDivider()` را هم صدا بزند (و `applyPvWidth` هم `renderPvDivider()` را بعد از ست‌کردن `--pv-inv` صدا بزند، چون zoom/مقیاس عوض می‌شود).
- `window.__previewState` بدون تغییر امضا؛ فقط فیلدهای جدید state (بند ۷) را می‌خواند.

## قرارداد بسته — ج) Qt/C++ و FFI (`qt/hermes_qt.h`، `qt/hermes_qt.cpp`، `src/qt_ffi.rs`)

### ۲۲) host دوم

`HqHost` موجود (`hq_host_create` و ...) همان‌طور کار می‌کند؛ Rust یک `HqHost` دوم می‌سازد (`split_host: HqHost`) و مثل `host` در `undock()`/`close_undock()` با `reparent` جابه‌جا می‌کند. `hq_host_set_visible(true)` که `wrap->raise()` می‌کند نباید روی اورلی‌های split بیفتد؛ ترتیب raise با فراخوانی setters اورلی‌ها بعد از آن (بند ۸ Rust) تضمین می‌شود. در `hq_win_raise_overlays` اگر لازم شد اورلی‌های split را هم بالا بیاور (بند ۲۳/۲۴).
توجه: `QStackedWidget` فقط یک ویجت را نشان می‌دهد؛ هر host در وضعیت خودش یک ویجت فعال دارد و `set_active_webview` ویجت را از stack دیگر reparent می‌کند — این طبیعی است و باید در sync_content درست صدا زده شود (بند ۸). ویجت‌های وب‌ویوِ split نباید همزمان در دو stack باشند.

### ۲۳) ویجت‌های اورلی بومی جدید (C API + Rust wrapper)

الگوی کد را از `HqStatusPill`/`HqResizeHandle` بگیر (QWidget فرزند `HqWin->w`، reparent، hide/show، raise). همه باید `Qt::WA_TransparentForMouseEvents` باشند (جز divider که HTML است).

1. **قاب نمای فعال** `HqSplitFrame`:
   ```c
   HqSplitFrame *hq_split_frame_create(HqWin *parent);
   void hq_split_frame_reparent(HqSplitFrame *f, HqWin *new_parent);
   void hq_split_frame_set_rect(HqSplitFrame *f, int x, int y, int w, int h);
   void hq_split_frame_set_color(HqSplitFrame *f, int r, int g, int b);
   void hq_split_frame_set_visible(HqSplitFrame *f, int visible);
   ```
   paintEvent: قاب ۲px داخل مستطیل ویجت با رنگ داده‌شده (بدون پرکردن داخل). `set_visible(true)` ⇒ `show(); raise();`.
   Rust: `split_frame: HqSplitFrame` در `PreviewCtl`؛ رنگ از `config["pvAccent"]` اگر رشتهٔ `#rrggbb` معتبر بود، وگرنه `#3b82f6`؛ در `sync_split_overlays` در `splitWide` روی رکت نمای فعال نشان، وگرنه مخفی.

2. **هینت کشیدن** `HqSplitHint`:
   ```c
   HqSplitHint *hq_split_hint_create(HqWin *parent);
   void hq_split_hint_reparent(HqSplitHint *h, HqWin *new_parent);
   void hq_split_hint_show(HqSplitHint *h, int x, int y, int w, int ht, const char *label, int dark);
   void hq_split_hint_hide(HqSplitHint *h);
   ```
   روی مستطیل داده‌شده (نیمهٔ مقصد ناحیهٔ صفحه) با `WA_TransparentForMouseEvents`: پرکردن نیمه‌شفاف (dark: rgba(0,0,0,90)، light: rgba(0,0,0,40))، قاب خط‌چین ۲px با رنگ accent، و یک قرص (pill) وسط با متن `label` و علامت «+» (فونت ~13px؛ dark: پس‌زمینهٔ #242428 متن #e8e8ec، light: پس‌زمینهٔ #ffffff متن #1f2328 — مثل `hq_status_update`). در `show` حتماً `show(); raise();`.
   Rust: `split_hint: HqSplitHint`؛ در `pv_split_hint {edge}`: hide قبلی؛ اگر `config.pvSplitDrag != false` و `splitEligible` تب فعال و ناحیهٔ صفحه رندرپذیر است: رکت نیمهٔ مقصد را از `areaRect` حساب کن (`left`: x..x+w/2، `right`: x+w/2..x+w، `bottom`: y+h/2..y+h) و `hq_split_hint_show(rect, label, dark)` (label = «ایجاد نمای تقسیم‌شده»/«Create split view»، dark = `resolved_browser_theme(&cfg) == "dark"`). `pv_split_drop` و هر hide/close/overlay/resize ⇒ `hq_split_hint_hide`. در `sync_content` وقتی splitWide نیست هم hide.

3. **چیپ نشانی نمای غیرفعال** — روی `HqStatusPill` موجود دو تابع اضافه کن:
   ```c
   void hq_status_update_right(HqStatusPill *p, const char *text, int rtl, int right_px, int bottom_px, int maxw, int visible, int dark);
   void hq_status_set_click_cb(HqStatusPill *p, HqVoidCb cb, void *ud);
   ```
   `hq_status_update_right`: مثل `hq_status_update` ولی `x = pw - right_px - bw` (لبهٔ راست متن ۱۰px داخل از `right_px`؛ `bw` با `adjustSize` و سقف `maxw`). `hq_status_set_click_cb`: نصب eventFilter یا subclass برای MouseButtonPress ⇒ صدا زدن `cb(ud)` و cursor `PointingHandCursor` (روی box). (پیل موجود `status_pill` دست‌نخورده بماند.)
   Rust: `split_chip: HqStatusPill` در `PreviewCtl` (ساخت در سازنده مثل `status_pill`، reparent در undock/dock). در `sync_split_overlays`: در `splitWide` متن = URL تب شریک (اگر خالی، `tab_caption`/host)، `right_px = (win_w - (inactive.x + inactive.w)) + 10`، `bottom_px = (win_h - (inactive.y + inactive.h)) + 10`، `maxw = inactive.w - 20`، visible=true؛ وگرنه visible=false. `set_click_cb` ⇒ `select(partner_id)` (با `show()`/`push_state`).
   **دقت:** چیپ نباید با `status_pill` موجود تداخل کند؛ در حالت splitWide پیل وضعیت/هاور موجود را می‌توان مثل قبل سمت چپ-پایین نگه داشت.

4. **فعال‌شدن با کلیک روی نمای غیرفعال**: در `HqWebCallbacks` (C) فیلد `void (*on_pointer_down)(void *ud);` در انتهای ساختار (و در `HqWebCallbacksRaw`/`HqWebHandlers` Rust همین فیلد با `Option<Box<dyn Fn()>>`). پیاده‌سازی C++: در `hq_wv_create` (یا `set_callbacks`) روی `wv->impl.view` یک eventFilter نصب کن که روی `QEvent::MouseButtonPress` (دکمهٔ چپ یا هر دکمه) `on_pointer_down(ud)` را صدا بزند و **رویداد را مصرف نکند** (`return false`) تا کلیک به صفحه برسد. در `HqWebView::set_handlers` Rust callback را وصل کن. در `add_tab_kind_full_opt` (جایی که `HqWebHandlers` پر می‌شود) برای هر تب وب: `on_pointer_down = Some(Box::new(move || { ... }))` که در زمان کلیک: اگر این تب `split != 0` است و `s.active != id` و شریکش `s.active` است ⇒ `self.select(id)` (فقط وقتی هر دو در splitWide هستند بهتر است؛ شرط ساده: `self.st.borrow().split_wide && tab.split != 0 && tab.id != active && partner == active`). صدازدن `select` نباید کلیک را قطع کند (خودش که کلیک را مصرف نکرده).

5. **`hq_win_raise_overlays`**: اگر ویجت‌های بالا با `show(); raise();` در setters خودشان بالا می‌آیند، کافی است در `hq_host_set_visible(true)` بعد از `wrap->raise()` چیزی خراب نشود؛ اما چون `host`/`split_host` روی اورلی‌ها raise می‌شوند، بعد از هر `set_visible(true)` روی hostها در Rust باید setters اورلی‌ها (frame/chip/hint) صدا زده شوند تا دوباره raise شوند (بند ۸: `sync_split_overlays` آخرین کار در `sync_content`). همچنین در `undock()` بعد از `raise_overlays`، اورلی‌ها reparent و دوباره اعمال شوند.

### ۲۴) `src/qt_ffi.rs`

wrapperهای امن به سبک موجود: `HqSplitFrame`, `HqSplitHint` (create/new(parent), reparent, set_rect, set_color, set_visible / show, hide) و روی `HqStatusPill`: `update_right(...)`, `set_click_cb<F: Fn() + 'static>(f)` (الگوی callback stubهای موجود مثل `HqWin::set_close_cb`). `HqWebHandlers` فیلد `on_pointer_down`.

## پذیرش (این‌ها را اجرا کن و خروجی خام را در گزارش بگذار)

1. بیلد Rust+Qt: `cd /data/Codes/hermes-lite && cargo build --release` — باید بدون خطا تمام شود.
2. تست‌های واحد Rust برای توابع خالص جدید: `cd /data/Codes/hermes-lite && cargo test --release split` — خروجی شامل `test result: ok` و حداقل ۴ تست `split_*` پاس.
3. تست UI با کروم هدلس (فایل جدید `tests/split-tabs.js` با همان الگوی `tests/mobile-tabs.js`: index.html با CSS/JS درون‌ریزی‌شده، `window.__sent` و stub `window.ipc`، `--headless=new --dump-dom`، نتیجه در `<pre id="test-result">`):
   `node tests/split-tabs.js` — باید پاس شود و این موارد را واقعاً assert کند (همه با `__previewState` و DOM واقعی، نه توابع تقلبی):
   - جفت split در نوار زبانه‌ها: یک `.pv-split` با دو `.pv-tab`، تب فعال `.active`، کلیک روی دومی `pv_select_tab` می‌فرستد.
   - `pvTabMenu` روی زبانهٔ split (dispatch رویداد contextmenu یا فراخوانی مستقیم تابع): `pv_popup_menu` ارسال می‌شود و آیتم‌ها شامل «Separate split view»، «Close other view»، «Reverse position» و «Change to stacked view» هستند؛ `window.__pvPopupPick(seq, 'i0')` باعث ارسال `pv_split_separate` می‌شود.
   - زبانهٔ تکِ فعال با تب دیگر واجد شرایط: آیتم «Add tab to new split view» ⇒ منوی دوم شامل آن تب ⇒ انتخابش `pv_split_with` با `{left: activeId, right: otherId, axis:'h'}` می‌فرستد. زبانهٔ غیرفعال ⇒ آیتم «New split view with current tab» ⇒ مستقیم `pv_split_with`.
   - دکمهٔ `#pv-split-btn` وقتی تب فعال split دارد دیده می‌شود و منوی چهارگانه را می‌سازد؛ وقتی ندارد `hidden`.
   - حالت کم‌عرض: `__previewState` با `splitNarrow: true` ⇒ `#pv-split-bar` دیده می‌شود، دو `.pv-split-seg`، seg فعال `.on`، کلیک seg دیگر `pv_select_tab` می‌فرستد، کلیک × `pv_close_tab` با id همان تب را می‌فرستد.
   - برگهٔ زبانه‌ها: `pvSheetOpen` با کارت split ⇒ `.pv-sheet-split` با دو `.pv-sheet-split-row` (نه دو کارت جدا)؛ کلیک ردیف `pv_select_tab` + بسته‌شدن برگه.
   - جداکننده: `splitWide: true` با `areaRect` و `splitAxis:'h'`, `splitRatio: 0.5` ⇒ `#pv-divider` دیده می‌شود، `left/width` مطابق فرمول؛ pointerdown+pointermove روی آن ⇒ پیام `pv_split_ratio` با مقدار clamp‌شده (۰٫۲۵ تا ۰٫۷۵) در `__sent`.
   - درگ زبانه به لبه: شروع pointerdown روی `.pv-tab`، pointermove به لبهٔ چپ ناحیه در `__sent` ⇒ `pv_split_hint {edge:'left'}`؛ pointerup ⇒ `pv_split_drop {tab, edge:'left'}`. با `config.pvSplitDrag: false` هیچ‌کدام ارسال نشود.
   - تنظیمات: `#pbs-splitdrag` در پنل تنظیمات مرورگر وجود دارد و کلیکش `pv_set_config_key` با `key:'pvSplitDrag'` می‌فرستد.
4. تمیزکاری: `git status --short` — فایل‌های جدید فقط `tests/split-tabs.js` (+ اگر لازم بود چیزی جز این)؛ فایل‌های هویت دست‌نخورده (diff آن‌ها را با قبل مقایسه نکن مگر خطوط خودت).

## گزارش پایانی (کوتاه، فارسی)

فهرست فایل‌های تغییرکرده، خروجی خام سه دستور پذیرش (خط `test result` و خط `split-tabs.js`)، هر انحراف از اسپک و دلیلش، و هر تصمیمی که خودت در جای ابهام گرفتی (یک خط برای هرکدام). کامیت/تگ/پوش نکن.
