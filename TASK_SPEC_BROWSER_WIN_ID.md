# TASK_SPEC_BROWSER_WIN_ID.md — هویت مستقل پنجرهٔ «مرورگر هرمس» در KDE (آیکون جدا + ادغام پین)

> این ریپو `AGENTS.md` ندارد. ریپو: `/data/Codes/hermes-lite`، شاخه `main`، HEAD = `24222fc`.

## ۰) وضعیت درخت و ممنوعیت‌ها (خط اول قرارداد)

درخت همین حالا تغییرات کامیت‌نشدهٔ تسک‌های دیگر را دارد (کار پنجرهٔ جدای مرورگر، دانلودها/دیالوگ ذخیره، نمایشگر تصویر، چیدمان نوار مرورگر، شتاب سخت‌افزاری) و `TASK_SPEC_*.md`های دیگر و `tests/*` untracked هستند. هیچ‌کدام مال تو نیستند و باید سر جایشان بمانند.

ممنوع:
- **کامیت نکن، تگ نزن، پوش نکن.**
- `scripts/install.sh` را **اجرا نکن**، به `~/.local/bin/hermes-lite`، `~/.local/share/applications/*` و `~/.local/share/icons/*` دست نزن، اپ واقعی را kill / ری‌استارت نکن. (`cargo build --release` که فقط `target/` را می‌نویسد اشکال ندارد.)
- `ui/*` و `tests/*` و `README.md` و بقیهٔ `TASK_SPEC_*.md`ها را تغییر نده.
- هیچ تغییر کامیت‌نشدهٔ دیگری را «مرتب» یا برگردان نکن.
- با `ask_user_question` توقف نکن؛ تصمیم معقول را در گزارش یک‌خطی بنویس.
- **فقط همین دو فایل را تغییر بده:** `src/main.rs` و `scripts/install.sh`.

## ۱) عیب و ریشهٔ دقیق (با شاهد)

پنجرهٔ جدای «مرورگر هرمس» (`PreviewCtl::undock()` در `src/main.rs`، حدود خط ۸۲۶۹) با `gtk::ApplicationWindow::builder().application(&app)` ساخته می‌شود؛ یعنی هر دو پنجره (پنجرهٔ چت و پنجرهٔ مرورگر) عضوِ همان `GtkApplication` با `application_id("ac.najm.hermes-lite")` (خط ~۱۰۲۴۹) هستند. GTK3 روی هر پنجرهٔ `GtkApplicationWindow` خصوصیت X11ِ `_GTK_APPLICATION_ID = "ac.najm.hermes-lite"` را می‌گذارد (روی پنجرهٔ زندهٔ هر دو پنجره با `xprop` تأیید شد: هم «Hermes» و هم «مرورگر هرمس»).

KDE Plasma 6.6 (`libtaskmanager`، `XWindowTasksModel::windowUrl()`) DesktopEntry هر پنجره را به این ترتیب پیدا می‌کند:
1. `_KDE_NET_WM_DESKTOP_FILE`
2. **`_GTK_APPLICATION_ID`** ← هر دو پنجره همین را دارند
3. اگر هیچ‌کدام نبود: `windowUrlFromMetadata()` با WM_CLASS (مقایسهٔ `StartupWMClass` با instance و class)

و `KService::serviceByStorageId("ac.najm.hermes-lite")` هم به `ac.najm.hermes-lite.desktop` می‌رسد (روی همین سیستم با یک پروب KF6 که همین مسیر را بازسازی می‌کند تأیید شد: نتیجه برای هر دو پنجره `ac.najm.hermes-lite.desktop` و `Icon=hermes-lite` بود).

نتیجه: هر دو پنجره به `ac.najm.hermes-lite.desktop` (آیکون سادهٔ پرتره) نگاشت می‌شوند؛ پس پنجرهٔ «مرورگر هرمس» با وجود `WM_CLASS=hermes-lite-browser` و آیکون `hermes-lite-browser` (پرتره + نشان کرهٔ زمین) همان آیکون هرمس لایت را در تسک‌بار KDE می‌گیرد و با آن در یک گروه ادغام می‌شود.

هدف: پنجرهٔ جدای مرورگر دیگر `_GTK_APPLICATION_ID` نداشته باشد تا KDE از مسیر WM_CLASS به `ac.najm.hermes-lite-browser.desktop` (Icon=hermes-lite-browser، StartupWMClass=hermes-lite-browser) برسد: ورودی مستقل در تسک‌بار با آیکون گلوب‌دار. پنجرهٔ چت و آیکون/پین آن دست نمی‌خورد (آن `_GTK_APPLICATION_ID` را دارد → `ac.najm.hermes-lite.desktop` → با لانچر پین‌شده ادغام می‌شود).

## ۲) تغییرات دقیق

### الف) `src/main.rs`

۱. `struct UndockWin` (حدود خط ۴۲۹۱):
```rust
struct UndockWin {
    win: gtk::Window,          // قبلاً: gtk::ApplicationWindow
    ...
}
```

۲. در `PreviewCtl::undock()` (حدود خط ۸۲۶۹):
- خط `let Some(app) = self.window.application() else { return };` را **حذف کن**.
- ساخت پنجره را به `gtk::Window` بدون application عوض کن:
```rust
        let title = if load_config()["lang"].as_str() == Some("fa") { "مرورگر هرمس" } else { "Hermes Browser" };
        // A plain GtkWindow, NOT a GtkApplicationWindow: GTK sets _GTK_APPLICATION_ID
        // (ac.najm.hermes-lite) on every window of the GtkApplication, and KDE's task manager
        // resolves that property first (XWindowTasksModel::windowUrl) -> both windows map to
        // ac.najm.hermes-lite.desktop and get Icon=hermes-lite. Without the app-id KDE falls
        // back to WM_CLASS and matches StartupWMClass=hermes-lite-browser
        // (ac.najm.hermes-lite-browser.desktop, Icon=hermes-lite-browser).
        let win = gtk::Window::builder()
            .title(title).default_width(1100).default_height(780).build();
```
بقیهٔ `undock()` **بدون تغییر**: بلوک `gtk_window_set_wmclass` با ffi (دست نزن)، `restore_geometry_from`، `set_decorated(false)`، `set_app_paintable(true)`، `set_visual`، `browser_icon_path()` + `win.set_icon_from_file(icon)`، overlay، هندل‌ها، سیگنال‌ها و `win.show_all()`.

۳. امضای توابع کمکی که `&gtk::ApplicationWindow` می‌گیرند را به `&gtk::Window` باز کن تا هر دو پنجره قبول شوند (بدنِ توابع دست نمی‌خورد):
- `fn save_geometry_to(w: &gtk::ApplicationWindow, path: &Path)` (~۲۳۷۷) → `w: &gtk::Window`
- `fn restore_geometry_from(w: &gtk::ApplicationWindow, path: &Path) -> bool` (~۲۴۰۱) → `w: &gtk::Window`
- `fn save_geometry(w: &gtk::ApplicationWindow)` (~۲۴۱۶) → `w: &gtk::Window`
- `fn is_fullscreen(w: &gtk::ApplicationWindow) -> bool` (~۴۲۸۵) → `w: &gtk::Window`
- `fn apply_browser_shape(w: &gtk::ApplicationWindow)` (~۴۳۳۳) → `w: &gtk::Window`

(فراخوانی‌هایشان با پنجرهٔ اصلی که `ApplicationWindow` است خودکار deref می‌شود؛ چیزی عوض نکن مگر کامپایلر لازم بداند.)

۴. `PreviewCtl::active_parent_window` (~۵۹۴۲):
```rust
    fn active_parent_window(&self) -> gtk::Window {
        if let Some(u) = &*self.undock.borrow() {
            u.win.clone()
        } else {
            self.window.clone().upcast::<gtk::Window>()
        }
    }
```
(اگر `use gtk::prelude::*` از قبل هست `upcast` در دسترس است؛ اگر خطای trait دیدی فقط همان `use` را در همان نقطه اضافه کن.)

۵. اگر جای دیگری `u.win` را به چیزی داد که دقیقاً `ApplicationWindow` می‌خواهد (نه `&gtk::Window`)، فقط همان نقطه را با `upcast_ref::<gtk::Window>()`/تغییر امضا به `&gtk::Window` درست کن؛ رفتار را عوض نکن. `op.run_dialog(Some(&u.win))` و دیالوگ‌های `FileChooserDialog` با `&gtk::Window` کار می‌کنند.

مهم: پنجرهٔ مرورگر نباید به `app` اضافه شود (`app.add_window` یا `.application(&app)` نه) و نباید `GtkApplicationWindow` باشد؛ چون فقط همین باعث نبودن `_GTK_APPLICATION_ID` است. حلقهٔ `app.run()` بدون پنجرهٔ ثبت‌شده در اپ هم زنده می‌ماند (پنجرهٔ اصلی مخفی/در tray است).

### ب) `scripts/install.sh`

فقط در هرد `DESKTOP` (`ac.najm.hermes-lite.desktop`) — نه هرد `BROWSER` — این یک خط عوض شود:

```
StartupWMClass=hermes-lite
```
(قبلاً `StartupWMClass=ac.najm.hermes-lite` بود.)

دلیل: `WM_CLASS` پنجرهٔ چت `("hermes-lite", "Hermes-lite")` است؛ این مقدار با instance و class مقایسهٔ case-insensitive KDE می‌خواند، پس حتی اگر یک دسکتاپ از مسیر WM_CLASS (نه `_GTK_APPLICATION_ID`) تصمیم بگیرد، پنجرهٔ چت با لانچر پین‌شدهٔ هرمس لایت ادغام می‌شود. فایل `BROWSER` (`Icon=hermes-lite-browser`، `StartupWMClass=hermes-lite-browser`، `NoDisplay=true`، `Name/Name[fa]`) و بقیهٔ هرد `DESKTOP` دست نمی‌خورند.

## ۳) پذیرش

۱. بیلد با همان env همیشگی:
```bash
cd /data/Codes/hermes-lite && \
PKG_CONFIG_SYSROOT_DIR=/data/opt/gtk-sysroot \
PKG_CONFIG_PATH=/data/opt/gtk-sysroot/usr/lib/x86_64-linux-gnu/pkgconfig:/data/opt/gtk-sysroot/usr/share/pkgconfig \
LIBRARY_PATH=/data/opt/gtk-sysroot/usr/lib/x86_64-linux-gnu \
cargo build --release 2>&1 | tail -20
```
باید بدون خطا تمام شود. اگر خطای کامپایلی از کد تسک‌های قبلی (نه از این تغییر) دیدی، همان را در گزارش بنویس و دست به کدش نزن مگر import یک‌خطی واضحی که جا افتاده.

۲. تست‌های واحد Rust با همان env: `cargo test --release` (باید بگذرد).

۳. شاهد ساختاری در سورس:
```bash
grep -n "ApplicationWindow" src/main.rs
```
باید فقط برای پنجرهٔ اصلی/فیلد `self.window`/`main_win` و `active_parent_window` (در `upcast`) باشد؛ **هیچ** `ApplicationWindow` در `struct UndockWin` و در `undock()` نمانده باشد. و:
```bash
grep -n "gtk::Window::builder" src/main.rs
```
ساخت پنجرهٔ مرورگر را با `gtk::Window::builder` نشان بدهد.

۴. اسکریپت نصب: `bash -n scripts/install.sh` و `grep -n 'StartupWMClass' scripts/install.sh` باید دو خط نشان بدهد: `StartupWMClass=hermes-lite` (فایل لایت) و `StartupWMClass=hermes-lite-browser` (فایل مرورگر). اسکریپت را اجرا نکن.

۵. `git status --short` نباید فایل جدیدی از تو داشته باشد جز همین spec. `git diff --stat src/main.rs scripts/install.sh` را بیاور.

## ۴) گزارش پایانی

کوتاه و فارسی: چه خط‌هایی در `src/main.rs` (فیلد، builder، امضاهای عوض‌شده) و `scripts/install.sh` عوض شد؛ خروجی بیلد، `cargo test`، `grep`ها و `git diff --stat`؛ و اینکه چیزی نصب/کامیت/ری‌استارت نشده است.
