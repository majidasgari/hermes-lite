# تسک: معاف کردن هاست‌های لوپ‌بک از پروکسی در وب‌ویوهای پنل پیش‌نمایش

## ممنوعیت‌ها (خط اول)

- **کامیت نکن، تگ نزن، پوش نکن.**
- فقط همین یک تغییر را بده. تغییرات uncommitted موجود در `src/main.rs` (تابع `tail_rows_at` و تست `tail_rows_returns_full_content_and_tool_calls`) کارِ یک نشست دیگر است: **دست نزن، برنگردان، بازنویسی نکن** (git checkout / reset نزن).
- هیچ فایلی جز `src/main.rs` را تغییر نده. `cargo build` را فقط با env سیستم‌روت زیر بزن (بدون آن شکست می‌خورد).

## ریشهٔ باگ (درست تشخیص داده شده؛ طرح را عوض نکن)

در `src/main.rs`، هر تب پنل پیش‌نمایش در `PreviewCtl::add_tab_kind_full_opt` (حدود خط 7249) با این خط ساخته می‌شود:

```rust
.with_proxy_config(wry::ProxyConfig::Http(wry::ProxyEndpoint {
    host: "127.0.0.1".into(),
    port: PROXY_PORT.to_string(),
}))
```

`wry 0.58.2` این را (در `src/webkitgtk/mod.rs` خط ~284) این‌طور اعمال می‌کند:

```rust
let mut settings = NetworkProxySettings::new(Some(proxy_uri.as_str()), &[]);
website_data_manager.set_network_proxy_settings(NetworkProxyMode::Custom, Some(&mut settings));
```

یعنی فهرست `ignore_hosts` **خالی** است؛ پس WebKitGTK حتی `ws://127.0.0.1:3080/...` را هم از پروکسی HTTP محلی xray (127.0.0.1:10990) می‌فرستد. xray روی درخواست WebSocket که از مسیر پروکسی HTTP ساده می‌آید (absolute-form + `Upgrade: websocket`) جواب **404** می‌دهد (اندازه‌گیری‌شده: مستقیم `GET /api/remote.mux` با هدرهای Upgrade → `101 Switching Protocols`، از طریق 127.0.0.1:10990 → `404 Not Found`). نتیجه: رابط وب dsh (DeepSeek Harness) در تب پنل پیش‌نمایش همیشه «Reconnecting...» می‌ماند و `No sessions yet` نشان می‌دهد، هرچند `dsh web` سالم روی 127.0.0.1:3080 گوش می‌دهد. همین مشکل روی هر سرور توسعهٔ لوکال دارای WebSocket (مثل ng serve نجم‌پورتال روی 127.0.0.1:4200) هم هست.

## قرارداد بسته (دقیقاً همین، چیز دیگری نه)

1. یک تابع کمکی در `src/main.rs` اضافه کن، کنار بقیهٔ کد پروکسی (نزدیک `build_proxy_config` / `apply_proxy`، حدود خط 1530–1610):

```rust
/// Hosts the preview WebViews reach WITHOUT the routing proxy: a WebSocket upgrade sent
/// through an HTTP proxy (xray's inbound) is answered 404, so loopback pages (dsh web on
/// 127.0.0.1:3080, a dev server on localhost) only work when WebKit dials them directly.
/// Mirrors the gateway drop-in's NO_PROXY (localhost,127.0.0.1,::1).
fn proxy_bypass_hosts() -> &'static [&'static str] {
    &["localhost", "127.0.0.1", "::1", "[::1]"]
}

/// Re-apply the routing proxy on the WebView's own context with the loopback hosts in the
/// ignore list. wry's `with_proxy_config` sets an empty ignore list, so a WebSocket to a
/// local server goes through xray and dies with 404.
fn apply_proxy_with_bypass(wv: &webkit2gtk::WebView) {
    use webkit2gtk::{NetworkProxyMode, NetworkProxySettings, WebContextExt, WebsiteDataManagerExt, WebViewExt};
    let ctx = wv.context();
    let Some(wdm) = ctx.website_data_manager() else { return };
    let uri = format!("http://127.0.0.1:{}", PROXY_PORT);
    let mut settings = NetworkProxySettings::new(Some(uri.as_str()), proxy_bypass_hosts());
    wdm.set_network_proxy_settings(NetworkProxyMode::Custom, Some(&mut settings));
}
```

2. در `add_tab_kind_full_opt` بلافاصله **بعد** از خط ساخت وب‌ویو:

```rust
let pv = builder.build_gtk(&wrap).expect("failed to create preview webview");
apply_proxy_with_bypass(&pv);
```

(خط `.with_proxy_config(...)` را همان‌طور که هست نگه دار — حذف نشود.)

3. اگر نام یکی از متدهای جعبهٔ `webkit2gtk` نسخهٔ ۳.۱ متفاوت بود (مثلا `WebContextExt::website_data_manager` خروجی `Option` ندهد یا `context()` نیاز به trait دیگری داشته باشد)، معادل درستش را از خود کریت بگذار؛ **منطق یکی است: روی WebsiteDataManager همان کانتکست وب‌ویو، NetworkProxySettings با ignore hosts لوپ‌بک ست شود.** این نکته مهم است: تب‌های private/incognito کانتکست ephemeral جدا دارند، پس باید از خود وب‌ویو کانتکست را گرفتی (`wv.context()`)، نه از `self.ctx`.

4. یک یونیت‌تست ساده در `mod tests` انتهای همان فایل (کنار تست‌های موجود) اضافه کن که فقط تابع خالص را قفل کند:

```rust
#[test]
fn proxy_bypass_covers_loopback_hosts() {
    let h = proxy_bypass_hosts();
    assert!(h.contains(&"localhost"));
    assert!(h.contains(&"127.0.0.1"));
    assert!(h.contains(&"::1"));
}
```

5. هیچ تغییر دیگری در رفتار پروکسی، `proxyDirect`، `build_proxy_config`، یا UI نده. سند/README/کامنت‌های دیگر را دست نزن.

## بیلد و پذیرش (باید واقعاً اجرا کنی و خروجی را در گزارش بیاوری)

```bash
cd /data/Codes/hermes-lite && \
PKG_CONFIG_SYSROOT_DIR=/data/opt/gtk-sysroot \
PKG_CONFIG_PATH=/data/opt/gtk-sysroot/usr/lib/x86_64-linux-gnu/pkgconfig:/data/opt/gtk-sysroot/usr/share/pkgconfig \
LIBRARY_PATH=/data/opt/gtk-sysroot/usr/lib/x86_64-linux-gnu \
cargo build --release
```

سپس تست واحد:

```bash
cd /data/Codes/hermes-lite && \
PKG_CONFIG_SYSROOT_DIR=/data/opt/gtk-sysroot \
PKG_CONFIG_PATH=/data/opt/gtk-sysroot/usr/lib/x86_64-linux-gnu/pkgconfig:/data/opt/gtk-sysroot/usr/share/pkgconfig \
LIBRARY_PATH=/data/opt/gtk-sysroot/usr/lib/x86_64-linux-gnu \
cargo test --release proxy_bypass
```

- **نصب نکن، اپ را ری‌استارت نکن** (نصب و ری‌استارت کار من است).
- اگر بیلد روی خطی شکست خورد که تو دست نزده‌ای، دست به کد آن نشست دیگر نزن؛ فقط خطا را گزارش کن.

## گزارش پایانی (فارسی، کوتاه)

- فایل‌های تغییرکرده + دیف کامل همین تغییر.
- خروجی خط آخر `cargo build --release` و خروجی `cargo test --release proxy_bypass`.
- هر انحراف از این اسپک با دلیلش.
- اگر جایی برخورد دیدی: تصمیم معقول بگیر، کار موجود را نشکن، و یک خط در گزارش بنویس. با `ask_user_question` توقف نکن.
