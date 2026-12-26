# TASK_SPEC_CRED_BAR_RELAYOUT

قواعد سرسختانه: کامیت نکن، تگ نزن، پوش نکن. فایل‌های `ui/*`، `features-log.md` و بقیهٔ تغییرات بازِ همین درخت کاری (proxy switch، dialog center، tail_rows، i18n و هر چیز دیگری که از قبل در `git status` هست) را دست نزن. فقط همین یک تغییر کوچک Rust زیر را انجام بده.

## مشکل

در پنجرهٔ جداگانهٔ مرورگر هرمس (undocked، `data-window="browser"`):

1. کاربر روی فرم ورود پسورد را ثبت می‌کند → نوار «ذخیرهٔ رمز؟» داخل chrome HTML ظاهر می‌شود. Rust با `chrome_extra_h()` (‏`pending_cred.is_some()` → ‎+30px) هم ارتفاع chrome webview را ۳۰px زیاد می‌کند هم `self.host.set_margin_top(PV_WIDE_TOP + extra)` را.
2. کاربر «ذخیره» یا «نه» را می‌زند → `cred_save()`/`cred_dismiss()` → `push_state()` → `sync_host_top()` → `host.set_margin_top(PV_WIDE_TOP)` (‏extra = 0) و `u.chrome.webview().set_size_request(-1, PV_WIDE_TOP)` و `u.overlay.queue_resize()`.
3. ولی درخت GTK دوباره layout نمی‌شود: نوار غیب می‌شود اما `host` همان بالا‌تر (‎+30px) می‌ماند و یک باند ۳۰ پیکسلی شفاف (پنجره RGBA است) بین chrome و صفحهٔ WebKit می‌ماند که پنجرهٔ زیری از آن دیده می‌شود.
4. عوض کردن تب مشکل را حل می‌کند، چون `select()` → `sync_content()` صریحاً `u.win.queue_resize()` را صدا می‌زند (همان درسی که در کامنت `sync_content` آمده: بعد از اینکه `host` از overlay پنجرهٔ اصلی به پنجرهٔ جدا منتقل شد، درخواست‌های `queue_resize` روی خودِ `host`/`overlay` تا toplevel بالا نمی‌روند).

## تغییر خواسته‌شده (فقط `src/main.rs`، تابع `PreviewCtl::sync_host_top`)

در `sync_host_top()` هر جا `set_margin_top` صدا زده می‌شود، بعدش صریحاً toplevel مربوطه را هم queue_resize کن:

- شاخهٔ `undocked`: بعد از `self.host.set_margin_top(PV_WIDE_TOP + extra);`
  ```rust
  if let Some(u) = &*self.undock.borrow() { u.win.queue_resize(); }
  ```
- شاخهٔ docked (آخر تابع): بعد از `self.host.set_margin_top(base + extra);`
  ```rust
  self.window.queue_resize();
  ```
- شاخهٔ `html_fs` را هم لازم نیست دست بزنی (همان `set_margin_top(0); return;` بماند).

در `push_state()` بلوک `if let Some(u) = &*self.undock.borrow()` فعلاً `u.overlay.queue_resize()` دارد؛ به‌جای حذف آن، `u.win.queue_resize()` را هم بعدش اضافه کن (تکرار بی‌ضرر است ولی تضمین می‌کند تغییر `set_size_request` chrome webview هم layout بگیرد):

```rust
u.chrome.webview().set_size_request(-1, PV_WIDE_TOP + extra);
u.overlay.queue_resize();
u.win.queue_resize();
```

هیچ چیز دیگری عوض نشود: نه CSS، نه `pv_top`، نه `chrome_extra_h`، نه `detached_chrome_rect`، نه JS. هیچ رفتار جدید یا کلید جدیدی اضافه نکن.

## پذیرش

1. بیلد با همان env همیشگی ریپو (sysroot):
   ```bash
   cd /data/Codes/hermes-lite && \
   PKG_CONFIG_SYSROOT_DIR=/data/opt/gtk-sysroot \
   PKG_CONFIG_PATH=/data/opt/gtk-sysroot/usr/lib/x86_64-linux-gnu/pkgconfig:/data/opt/gtk-sysroot/usr/share/pkgconfig \
   LIBRARY_PATH=/data/opt/gtk-sysroot/usr/lib/x86_64-linux-gnu \
   cargo build --release
   ```
   باید بدون خطا تمام شود.
2. `cargo test --release` با همان env باید سبز باشد.
3. `git diff src/main.rs` باید فقط همین چند خط بالا را نسبت به وضعیت فعلی درخت نشان دهد (diff را کامل بخوان؛ مطمئن شو چیزی از تغییرات دیگر درخت را جابه‌جا یا حذف نکرده‌ای).
4. در گزارش پایانی دقیقاً بنویس چه خطوطی به `sync_host_top` و `push_state` اضافه شد و خروجی سبز بیلد/تست.
