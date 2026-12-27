# TASK_SPEC_BROWSER_ICON.md — آیکون جدا برای پنجرهٔ «مرورگر هرمس» (پنجرهٔ جداشده)

> **قبل از هر کاری، `README.md` ریشه را کامل بخوان — این قاعده برای هر پیام این نشست است، نه فقط پیام اول.**
> این ریپو `AGENTS.md` ندارد. ریپو: `/data/Codes/hermes-lite`، شاخهٔ `main`، HEAD = `24222fc`.

## ۰) وضعیت درخت و ممنوعیت‌ها (خط اول قرارداد)

درخت همین حالا تغییرات کامیت‌نشدهٔ تسک‌های قبلی را دارد که باید سر جایشان بمانند:
- `src/main.rs` (کار پنجرهٔ جدای مرورگر / undock + کار شتاب سخت‌افزاری)
- `ui/app.js`, `ui/app.css`, `ui/index.html` (bidi و پنجرهٔ جدا)
- untracked: `TASK_SPEC_CARET_RTL.md`، `TASK_SPEC_CARET_RTL_FIX2.md`، `TASK_SPEC_PREVIEW_HW_ACCEL.md`، `tests/browser-window.js`، `tests/caret_probe/`

ممنوع:
- **کامیت نکن، تگ نزن، پوش نکن.**
- اپ واقعی را kill / نصب / ری‌استارت نکن و `~/.local/bin/hermes-lite`، `~/.local/share/applications/*` و `~/.local/share/icons/*` را دست نزن. (`cargo build --release` که فقط `target/` را می‌نویسد اشکال ندارد.)
- `ui/app.js`، `ui/app.css`، `ui/index.html`، `tests/` و `TASK_SPEC_*.md`های دیگر را تغییر نده.
- هیچ تغییر کامیت‌نشدهٔ دیگری را «مرتب» یا برگردان نکن.
- با `ask_user_question` توقف نکن؛ تصمیم معقول بگیر و یک خط در گزارش بنویس.
- **فقط همین دو فایل را تغییر بده:** `src/main.rs` و `scripts/install.sh`. فایل `assets/browser-icon.png` از قبل ساخته و گذاشته شده — نساز، عوض نکن.

## ۱) مسئله

پنجرهٔ جداشدهٔ «مرورگر هرمس» (`PreviewCtl::undock()` در `src/main.rs`، حدود خط ۸۲۷۲) همین حالا آیکون پرترهٔ اپ اصلی را می‌گیرد (`icon_path()` → `~/.local/share/hermes-lite/icon.png`) و WM_CLASS آن هم مثل پنجرهٔ چت `hermes-lite` است. کِیدی (KDE Plasma) هم آیکون تسک‌بار/Alt+Tab را از روی WM_CLASS به `.desktop` متناظر نگاشت می‌کند (`StartupWMClass`)؛ پس هر دو پنجره یک آیکون دارند و یک ورودی حساب می‌شوند.

هدف: پنجرهٔ جدای مرورگر آیکون متفاوت خودش را نشان بدهد (پرترهٔ فعلی + نشان تخت کرهٔ زمین، که در `assets/browser-icon.png` آماده است) و در تسک‌بار/Alt+Tab کِیدی مستقل و با آیکون جدید دیده شود. پنجرهٔ اصلی و آیکونش هیچ تغییری نمی‌کند.

## ۲) تغییرات دقیق

### الف) `src/main.rs`

۱. کنار `const ICON` (حدود خط ۲۹) یک ثابت تازه:

```rust
const BROWSER_ICON: &[u8] = include_bytes!("../assets/browser-icon.png");
```

۲. تابع `icon_path()` (حدود خط ۱۴۴۸) را به یک تابع عمومی‌تر بشکن و برچسب آیکون مرورگر را هم بساز:

```rust
/// Window icon: the embedded PNG, dropped under ~/.local/share/hermes-lite for GTK.
fn icon_file(data: &[u8], name: &str) -> Option<PathBuf> {
    let dir = home().join(".local/share/hermes-lite");
    let path = dir.join(name);
    if std::fs::metadata(&path).map(|m| m.len()).unwrap_or(0) != data.len() as u64 {
        std::fs::create_dir_all(&dir).ok()?;
        std::fs::write(&path, data).ok()?;
    }
    Some(path)
}

fn icon_path() -> Option<PathBuf> {
    icon_file(ICON, "icon.png")
}

/// Icon of the detached Hermes Browser window: the same portrait plus a flat globe badge,
/// so the taskbar/Alt-Tab entry differs from the chat window. Pairs with WM_CLASS
/// `hermes-lite-browser` → ~/.local/share/applications/ac.najm.hermes-lite-browser.desktop.
fn browser_icon_path() -> Option<PathBuf> {
    icon_file(BROWSER_ICON, "browser-icon.png")
}
```

۳. در `PreviewCtl::undock()` بلافاصله بعد از ساختن `win` (خط `let win = gtk::ApplicationWindow::builder() … .build();`) این را اضافه کن — WM_CLASS باید **قبل از دیده‌شدن پنجره** (قبل از `present()`) ست شود:

```rust
        // Own WM_CLASS so the desktop treats the browser window as its own app: KDE maps it
        // to ac.najm.hermes-lite-browser.desktop (Icon=hermes-lite-browser). Must run before
        // the window is realized/shown.
        win.set_wmclass("hermes-lite-browser", "Hermes-browser");
```

۴. در همان `undock()` فقط همان یک جا که آیکون ست می‌شود:

```rust
        if let Some(icon) = browser_icon_path() {
            let _ = win.set_icon_from_file(icon);
        }
```

(فراخوانی آیکون در ساخت پنجرهٔ اصلی — حدود خط ۱۰۲۰۴ — دست نمی‌خورد؛ همان `icon_path()` بماند.)

### ب) `scripts/install.sh`

۱. یک خط نصب آیکون کنار خط‌های `install -Dm644 assets/icon.*`:

```bash
install -Dm644 assets/browser-icon.png "$HOME/.local/share/icons/hicolor/512x512/apps/hermes-lite-browser.png"
```

۲. در هرد `BROWSER` (فایل `ac.najm.hermes-lite-browser.desktop`) فقط این دو خط عوض می‌شوند:

```
Icon=hermes-lite-browser
StartupWMClass=hermes-lite-browser
```

بقیهٔ فیلدها (Exec، MimeType، NoDisplay=true، Name/Name[fa]) همان بماند. خط هرد فایل `ac.najm.hermes-lite.desktop` و `Icon=hermes-lite` آن دست نمی‌خورد.

## ۳) پذیرش

۱. بیلد با همان env همیشگی (تغییرات قبلی درخت هم باید کامپایل شوند):

```bash
cd /data/Codes/hermes-lite && \
PKG_CONFIG_SYSROOT_DIR=/data/opt/gtk-sysroot \
PKG_CONFIG_PATH=/data/opt/gtk-sysroot/usr/lib/x86_64-linux-gnu/pkgconfig:/data/opt/gtk-sysroot/usr/share/pkgconfig \
LIBRARY_PATH=/data/opt/gtk-sysroot/usr/lib/x86_64-linux-gnu \
cargo build --release 2>&1 | tail -20
```

باید بدون خطا تمام شود. (اگر خطای کامپایلی از کد تسک قبلی دیدی — نه از این تغییر — همان را در گزارش بنویس و دست به کدش نزن، مگر import یک‌خطی واضح که جا افتاده.)

۲. رشتهٔ تازه در باینری: `strings -a target/release/hermes-lite | grep -c 'hermes-lite-browser'` باید ≥ ۱ باشد (و `grep -c 'browser-icon'` هم اگر آمد خوب است).

۳. اسکریپت نصب: `bash -n scripts/install.sh` و `grep -n 'hermes-lite-browser' scripts/install.sh` دو خط درست را نشان بدهد (یک install آیکون + دو خط داخل هرد دسکتاپ‌فایل). اسکریپت را اجرا نکن.

۴. هیچ تغییر دیگری در `git status --short` اضافه نشده باشد به‌جز `src/main.rs` (که از قبل modified بود)، `scripts/install.sh` (تازه modified) و `assets/browser-icon.png` (تازه untracked).

## ۴) گزارش پایانی

کوتاه و فارسی: چه خط‌هایی در `src/main.rs` و `scripts/install.sh` عوض شد، خروجی بیلد و `strings`، و اینکه چیزی نصب/کامیت نشده است.
