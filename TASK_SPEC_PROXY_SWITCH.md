# تسک: سوییچ روشن/خاموش برای پروکسی مسیریابی (تنظیمات → پروکسی)

## ممنوعیت‌ها (خط اول)

- **کامیت نکن، تگ نزن، پوش نکن.**
- تغییرات uncommitted موجود در `src/main.rs` کارِ نشست‌های قبلی است: `tail_rows_at` / `tail_rows`،
  تست `tail_rows_returns_full_content_and_tool_calls`، توابع `proxy_bypass_hosts` و
  `apply_proxy_with_bypass` و فراخوانی‌شان در `add_tab_kind_full_opt`، و تست
  `proxy_bypass_covers_loopback_hosts`. **دست نزن، برنگردان، بازنویسی نکن** (`git checkout` / `reset` نزن).
- فایل `TASK_SPEC_PREVIEW_LOOPBACK_PROXY.md` را دست نزن.
- فقط این فایل‌ها را تغییر بده: `src/main.rs`، `ui/index.html`، `ui/app.js`، `ui/app.css` (و اگر لازم نشد
  `ui/app.css` را اصلا دست نزن — استایل سوییچ از قبل هست). هیچ فایل دیگری را تغییر نده.
- هیچ متن راهنما/README را بازنویسی نکن.

## مسئله

امروز خاموش/روشن بودن پروکسی غیرمستقیم است: `proxyUpstream` خالی یعنی «همه مستقیم» و برای خاموش کردن
باید متن آپ‌استریم پاک شود (و با خاموش کردن، آدرس از دست می‌رود). کاربر یک سوییچ روشن/خاموش واقعی
در تب تنظیمات → پروکسی می‌خواهد که آپ‌استریم ذخیره‌شده دست‌نخورده بماند.

## قرارداد بسته (دقیقاً همین، چیز دیگری نه)

### ۱) کلید کانفیگ

کلید جدید `proxyOn` (boolean)؛ **نبودنِ کلید = `true`** (سازگاری با کانفیگ‌های موجود).

### ۲) `src/main.rs`

- در `build_proxy_config(cfg)` (حدود خط ۱۵۳۰) خط اولِ تابع را این‌طور کن:

```rust
    let upstream = if cfg["proxyOn"].as_bool().unwrap_or(true) {
        cfg["proxyUpstream"].as_str().unwrap_or("")
    } else {
        ""
    };
```

بقیهٔ تابع دست‌نخورده بماند (`upstream_outbound("")` = `None` → فقط outbound `direct` و بدون قاعدهٔ
`10.10.34.0/24`، پس ترافیک یکسره مستقیم می‌شود و آپ‌استریم ذخیره‌شده در کانفیگ می‌ماند).

- در `proxy_sig(cfg)` (حدود خط ۱۶۳۴) کلید تازه را اضافه کن تا عوض شدن سوییچ باعث تولید دوبارهٔ
  `proxy.json` و ری‌استارت `hermes-proxy` شود:

```rust
fn proxy_sig(cfg: &Value) -> String {
    json!([cfg["proxyUpstream"], cfg["proxyIran"], cfg["proxyDirect"], cfg["proxyOn"]]).to_string()
}
```

- در `mod tests` انتهای همان فایل، کنار تست‌های موجود، این تست را اضافه کن (نام‌ها را عوض نکن):

```rust
    #[test]
    fn proxy_switch_disables_upstream() {
        let on = build_proxy_config(&json!({
            "proxyUpstream": "socks5://127.0.0.1:10808", "proxyOn": true
        }));
        let obs = on["outbounds"].as_array().unwrap();
        assert_eq!(obs.len(), 2);
        assert_eq!(obs[0]["tag"], json!("vpn"));

        // کلید غایب = روشن
        let absent = build_proxy_config(&json!({ "proxyUpstream": "socks5://127.0.0.1:10808" }));
        assert_eq!(absent["outbounds"].as_array().unwrap().len(), 2);

        // خاموش = فقط direct، بدون آپ‌استریم
        let off = build_proxy_config(&json!({
            "proxyUpstream": "socks5://127.0.0.1:10808", "proxyOn": false
        }));
        let obs = off["outbounds"].as_array().unwrap();
        assert_eq!(obs.len(), 1);
        assert_eq!(obs[0]["tag"], json!("direct"));
        assert!(off["routing"]["rules"].as_array().unwrap().iter()
            .all(|r| r["outboundTag"] != json!("vpn")));
    }
```

### ۳) `ui/index.html`

در `#set-pane-proxy` (حدود خط ۹۷۰)، **قبل از** ردیف `#set-proxy-upstream`، این ردیف را اضافه کن:

```html
                    <label class="set-row">
                      <span data-i18n="proxyOn">Proxy on</span>
                      <input id="set-proxy-on" type="checkbox">
                    </label>
```

استایل سوییچ از قبل برای `.set-row input[type="checkbox"]` در `ui/app.css` هست (قرص ۳۶×۲۰ با
دکمهٔ گرد و حالت `:checked`)؛ **CSS جدیدی اضافه نکن**.

### ۴) `ui/app.js`

- در `I18N.en` کنار `proxyUpstream` (حدود خط ۱۵۰): `proxyOn: 'Proxy on',`
- در `I18N.fa` کنار `proxyUpstream` (حدود خط ۲۹۶): `proxyOn: 'پروکسی روشن',`
  (متن `proxyHint` را عوض نکن.)
- در دیفالت‌های `Object.assign` داخل `window.__boot` (حدود خط ۴۵۰۸) کنار `proxyUpstream: ''`:
  `proxyOn: true,`
- در `showSettings()` (حدود خط ۴۰۰۹) کنار خط `#set-proxy-upstream` / `#set-proxy-iran`:
  `$('#set-proxy-on').checked = config.proxyOn !== false;`
- کنار هندلرهای `#set-proxy-upstream` / `#set-proxy-iran` / `#set-proxy-direct` (حدود خط ۷۷۰۹):

```js
  $('#set-proxy-on').onchange = (e) => {
    config.proxyOn = e.target.checked;
    saveConfig();
  };
```

### ۵) بدون تغییر

- معنای `proxyIran` / `proxyDirect`، متن‌ها و چیدمان بقیهٔ تب‌های تنظیمات، `apply_proxy`، و هر رفتار
  دیگری دست‌نخورده بماند. فیلدهای آپ‌استریم/مستقیم را disabled یا پنهان نکن.

## بیلد و پذیرش (باید واقعاً اجرا کنی و خروجی را در گزارش بیاوری)

```bash
cd /data/Codes/hermes-lite && \
PKG_CONFIG_SYSROOT_DIR=/data/opt/gtk-sysroot \
PKG_CONFIG_PATH=/data/opt/gtk-sysroot/usr/lib/x86_64-linux-gnu/pkgconfig:/data/opt/gtk-sysroot/usr/share/pkgconfig \
LIBRARY_PATH=/data/opt/gtk-sysroot/usr/lib/x86_64-linux-gnu \
cargo build --release
```

سپس تست‌های واحد:

```bash
cd /data/Codes/hermes-lite && \
PKG_CONFIG_SYSROOT_DIR=/data/opt/gtk-sysroot \
PKG_CONFIG_PATH=/data/opt/gtk-sysroot/usr/lib/x86_64-linux-gnu/pkgconfig:/data/opt/gtk-sysroot/usr/share/pkgconfig \
LIBRARY_PATH=/data/opt/gtk-sysroot/usr/lib/x86_64-linux-gnu \
cargo test --release proxy_
```

- **نصب نکن، اپ را ری‌استارت نکن** (نصب و ری‌استارت کار من است).
- اگر بیلد روی خطی شکست خورد که تو دست نزده‌ای، کد آن نشست دیگر را دست نزن؛ فقط خطا را گزارش کن.

## گزارش پایانی (فارسی، کوتاه)

- فایل‌های تغییرکرده + دیف کامل همین تغییر.
- خروجی خط آخر `cargo build --release` و خروجی `cargo test --release proxy_`.
- هر انحراف از این اسپک با دلیلش.
- اگر جایی برخورد دیدی: تصمیم معقول بگیر، کار موجود را نشکن، و یک خط در گزارش بنویس. با
  `ask_user_question` توقف نکن.
