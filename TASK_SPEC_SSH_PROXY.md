# TASK_SPEC_SSH_PROXY.md — پروکسی از طریق سرور SSH (تونل SOCKS خودکار)

**قبل از هر کاری، `README.md` ریشه را کامل بخوان — این قاعده برای هر پیام این نشست است، نه فقط پیام اول.**

> ریپو: `/data/Codes/hermes-lite`، شاخهٔ `main`، HEAD = `0309d0f`، درخت تمیز است.
> تسک: افزودن قابلیت «پروکسی از طریق سرور SSH» به هرمس لایت و هرمس براوزر.
> **کامیت نکن، تگ نزن، پوش نکن.** تست‌های زنده (`ssh` واقعی یا `systemctl`) را در این تسک اجرا نکن؛ فقط چیزهای مشخص‌شده در بخش «پذیرش» را اجرا کن و خروجی‌شان را گزارش بده.

## هدف کاربر (یک پاراگراف)

در تنظیمات → پروکسی، یک لیست ساده از سرورهایی که در `~/.ssh/config` داریم نشان داده شود (نام + `user@host:port`، با ردیف اول «بدون سرور (مستقیم)»). با انتخاب یک سرور، به‌صورت خودکار یک تونل SSH (`ssh -D` یعنی پروکسی SOCKS5 محلی) بالا بیاید و «پروکسی بالادستی» خودکار روی `socks5://127.0.0.1:10800` تنظیم شود؛ پروکسی مسیریابی xray (پورت 10990) مثل قبل کار کند و سایت‌های ایرانی مستقیم بمانند. با انتخاب «بدون سرور»، تونل خاموش و پروکسی بالادستی خالی شود. UI ماکاپ تأییدشدهٔ کاربر است؛ ظاهر و رشته‌ها را عوض نکن.

## طراحی تصمیم‌گیری‌شده (تغییرش نده)

- تونل یک یونیت systemd کاربری جدا است: `hermes-ssh-proxy` (مثل `hermes-proxy` موجود)، با `Restart=always` و `ssh -N -D 127.0.0.1:10800` روی **alias** هاست (تا ssh خودش User/Port/IdentityFile را از `~/.ssh/config` بخواند). پورت ثابت `SSH_PROXY_PORT = 10800`.
- انتخاب سرور = ذخیرهٔ کلید `config.sshProxyHost` (نام alias) + `config.proxyUpstream = "socks5://127.0.0.1:10800"` + `config.proxyOn = true`. همهٔ منطق xray موجود (`build_proxy_config`, `apply_proxy`, قواعد `geosite:category-ir` / `geoip:ir` / `geoip:private`) دست‌نخورده می‌ماند؛ فقط upstream عوض می‌شود.
- فهرست سرورها از `~/.ssh/config` خوانده می‌شود: همهٔ بلوک‌های `Host` که `HostName` دارند و `ProxyCommand` ندارند (شامل سرورهای محلی `192.168.x`). alias‌های فقط‌ProxyCommand (مثل `gitlab-ssh`) و الگوهای wildcard (`* ? !`) رد می‌شوند. نام نمایشی = اولین alias هر بلوک؛ dedupe بر اساس (host, port, user) به نفع اولی.
- «بدون سرور»: `sshProxyHost = ""` و `proxyUpstream = ""` → `apply_ssh_proxy` یونیت را disable/stop و فایلش را حذف می‌کند و `apply_proxy` فقط outbound مستقیم می‌سازد.
- گزینه‌های جایگزین ردشده: پروکسی HTTP روی ssh (به‌جای `-D` SOCKS5) لازم نیست چون xray خودش outbound socks دارد؛ نصب autossh لازم نیست چون systemd خودش Restart دارد.

## قرارداد بسته

### ۱) Rust — `src/main.rs`

در همسایگی بخش routing proxy (حدود خطوط 1524–1712؛ `const PROXY_PORT: u16 = 10990;` را پیدا کن):

```rust
const SSH_PROXY_PORT: u16 = 10800;

fn ssh_unit_file() -> PathBuf {
    home().join(".config/systemd/user/hermes-ssh-proxy.service")
}
```

- `fn ssh_hosts_from(text: &str) -> Vec<Value>` (تابع خالص، تست‌پذیر):
  - خط‌به‌خط؛ `trim`؛ خط خالی یا شروع با `#` رد شود.
  - کلیدها case-insensitive. خط `Host <rest>` بلوک جدیدی شروع می‌کند؛ `Match ...` بلوک جاری را می‌بندد. `Include` نادیده گرفته شود.
  - داخل بلوک: `HostName`، `User`، `Port` (پیش‌فرض 22؛ اگر parse نشد 22)، و وجود `ProxyCommand` علامت‌گذاری شود.
  - نام نمایشی = اولین توکن `Host`؛ اگر آن توکن (یا هر alias) شامل `*` یا `?` یا `!` یا `[` بود، آن بلوک رد شود.
  - در پایان بلوک (هنگام `Host` بعدی، `Match`، یا EOF): اگر `host` خالی نبود و `ProxyCommand` نداشت، آیتم `{"name": name, "host": host, "user": user, "port": port}` اضافه شود (`user` می‌تواند `""` باشد).
  - dedupe بر اساس `(host, port, user)`؛ اولی بماند.
- `fn ssh_hosts() -> Vec<Value>` = خواندن `home().join(".ssh/config")` (نبودن فایل = آرایهٔ خالی) و صدا زدن `ssh_hosts_from`.
- `fn ssh_unit_text(host: &str) -> String`:
  ```
  [Unit]
  Description=Hermes SSH SOCKS proxy (hermes-lite)
  After=network-online.target

  [Service]
  Type=simple
  ExecStart=/usr/bin/ssh -N -D 127.0.0.1:10800 -o ExitOnForwardFailure=yes -o BatchMode=yes -o ServerAliveInterval=30 -o ServerAliveCountMax=3 <host>
  Restart=always
  RestartSec=5

  [Install]
  WantedBy=default.target
  ```
  (پورت از `SSH_PROXY_PORT` بیاید.)
- `fn apply_ssh_proxy(cfg: &Value) -> Result<(), String>`:
  - `host = cfg["sshProxyHost"].as_str().unwrap_or("").trim()`.
  - اگر خالی: اگر فایل یونیت وجود دارد `systemctl --user disable --now hermes-ssh-proxy` (شکستش را نادیده بگیر، ولی خروجی مهم نیست)، فایل را حذف کن و `systemctl --user daemon-reload`؛ برگردان `Ok(())`.
  - اگر پر: باید `host` دقیقاً در نام‌های `ssh_hosts()` باشد وگرنه `Err(format!("ssh host not found: {host}"))`. متن یونیت را با `ssh_unit_text(host)` بساز؛ اگر با فایل فعلی فرق داشت بنویس و `daemon-reload` کن. سپس `systemctl --user enable hermes-ssh-proxy` و اگر یونیت عوض شده `restart hermes-ssh-proxy` وگرنه `start hermes-ssh-proxy` (روی خطای systemctl `Err(...)` با stderr برگردان).
- `proxy_sig(cfg)` (حدود خط 1709): `sshProxyHost` را هم به آرایهٔ json اضافه کن تا تغییرش `proxy_changed` را فعال کند.
- اتصال به مسیرهای اجرای موجود:
  - در نخ استارتاپ که `apply_proxy(&cfg0)` صدا زده می‌شود (حدود خط 12225): بعد از آن `let _ = apply_ssh_proxy(&cfg0);` هم اجرا شود (همان نخ).
  - در بلوک `if proxy_changed { ... }` هندلر IPC «config» (حدود خطوط 12348–12368): قبل/بعد از `apply_proxy(&cfg)` خطای `apply_ssh_proxy(&cfg)` را هم با همان الگوی `window.__proxyError` گزارش کن (اگر `apply_proxy` خطا داد همان کافی است).
  - `toggle_proxy` در `PreviewCtl` (حدود خط 6688) تغییری لازم ندارد.
- IPC در هندلر پنجرهٔ اصلی (مچ بزرگ `match msg["cmd"]` از حدود خط 12252): شاخهٔ جدید
  ```
  "ssh_hosts" => { /* نخ جدا: payload = ssh_hosts(); js eval: window.__sshHosts && window.__sshHosts(<json>) */ }
  ```
  مثل الگوی `"git_changes"`/`"branches"` با `js_tx_ui.clone()`.
- تست‌های واحد (در `mod tests`، حدود خط 13604، کنار `proxy_switch_disables_upstream`):
  - `ssh_hosts_parses_config` با نمونهٔ زیر: نتیجه باید دقیقاً ۲ آیتم `alpha` (10.0.0.5، root، 2222) و `services` (37.32.24.206، ubuntu، 22) باشد؛ `gitlab-ssh` (ProxyCommand)، `nohost` (بدون HostName)، `wild*`، بلوک `Match` و `dup` (تکراری) حذف شوند:
    ```sshconfig
    # comment
    Host alpha beta
      HostName 10.0.0.5
      User root
      Port 2222

    Host gitlab-ssh
      HostName git.example.com
      ProxyCommand ssh -W %h:%p jump

    Host nohost
      User ubuntu

    Host wild*
      HostName 1.2.3.4

    Host services
      HostName 37.32.24.206
      User ubuntu
      IdentityFile ~/.ssh/laptop

    Host dup
      HostName 37.32.24.206
      User ubuntu

    Match host foo
      HostName 9.9.9.9
    ```
  - `ssh_unit_names_the_alias`: `ssh_unit_text("h100")` باید شامل `ExecStart=/usr/bin/ssh -N -D 127.0.0.1:10800`، `BatchMode=yes`، `ExitOnForwardFailure=yes`، `Restart=always` و پایان خط ` h100` باشد.

### ۲) HTML — `ui/index.html`

در `#set-pane-proxy`، **قبل از** سکشن موجود «Routing & proxy» (آن سکشن دست‌نخورده می‌ماند)، این سکشن عیناً اضافه شود:

```html
<section class="set-group">
  <h3 class="set-group-title" data-i18n="grpSsh">SSH servers</h3>
  <div class="set-card" id="ssh-list"></div>
  <p class="ssh-status" id="ssh-status" hidden><span data-i18n="sshActive">Active tunnel:</span> <b>socks5://127.0.0.1:10800</b></p>
  <p class="set-hint" data-i18n="sshHint">Pick a server to bring up an SSH tunnel automatically and point the upstream proxy at it; Iranian sites stay direct.</p>
</section>
```

### ۳) CSS — `ui/app.css`

بعد از بلوک `body[data-theme="dark"] .set-row input[type="checkbox"]:checked::after { ... }` (حدود خط 2169) عیناً این بلوک اضافه شود:

```css
.ssh-row {
  display: flex; align-items: center; justify-content: space-between; gap: 14px;
  width: 100%; text-align: start; background: transparent; border: 0;
  border-top: 1px solid var(--border2); margin: 0; padding: 10px 16px;
  min-height: 44px; font: inherit; font-size: 13.5px; color: var(--text);
  cursor: pointer; transition: background 0.1s ease;
}
.set-card > .ssh-row:first-child { border-top: 0; }
.ssh-row:hover { background: color-mix(in srgb, var(--hover) 45%, transparent); }
.ssh-row .ssh-id { display: flex; align-items: baseline; gap: 10px; min-width: 0; }
.ssh-row .ssh-name { font-weight: 500; }
.ssh-row .ssh-meta { color: var(--muted); opacity: 0.72; font-size: 11.5px; font-family: var(--mono); direction: ltr; }
.ssh-row .ssh-check {
  flex: 0 0 auto; width: 16px; height: 16px; border-radius: 50%;
  border: 1px solid var(--border); display: inline-flex; align-items: center; justify-content: center;
}
.ssh-row.selected { background: color-mix(in srgb, var(--accent) 8%, transparent); }
.ssh-row.selected .ssh-check { border-color: var(--accent); background: var(--accent); }
.ssh-row.selected .ssh-check::after {
  content: ''; width: 8px; height: 4px; border-left: 1.6px solid var(--card);
  border-bottom: 1.6px solid var(--card); transform: rotate(-45deg) translateY(-1px);
}
body[data-theme="dark"] .ssh-row.selected .ssh-check::after { border-color: #181818; }
.ssh-status { color: var(--muted); opacity: 0.72; font-size: 12px; margin: 8px 4px 0; }
.ssh-status b { font-weight: 500; color: var(--text); direction: ltr; unicode-bidi: embed; }
```

### ۴) JS — `ui/app.js`

- رشته‌های i18n در هر دو دیکشنری (کلیدهای پروکسی در `I18N.en` حدود خط 273 و `I18N.fa` حدود خط 545) — عین این متن‌ها:
  - en: `grpSsh: 'SSH servers'`, `sshNone: 'No server (direct)'`, `sshHint: 'Pick a server to bring up an SSH tunnel automatically and point the upstream proxy at it; Iranian sites stay direct.'`, `sshActive: 'Active tunnel:'`, `sshNoHosts: 'No SSH hosts found in ~/.ssh/config'`
  - fa: `grpSsh: 'سرورهای SSH'`, `sshNone: 'بدون سرور (مستقیم)'`, `sshHint: 'با انتخاب سرور، تونل SSH و پروکسی خودکار بالا می‌آید و پروکسی بالادستی روی آن تنظیم می‌شود؛ سایت‌های ایرانی مستقیم می‌مانند.'`, `sshActive: 'تونل فعال:'`, `sshNoHosts: 'در ~/.ssh/config سرور SSH پیدا نشد'`
- در `config = Object.assign({ ... }, data.config || {})` (حدود خط 4886) پیش‌فرض `sshProxyHost: ''` اضافه شود.
- متغیر کش `let sshHostsCache = null;` و توابع:
  - `async function loadSshHosts()` (یا sync): `send({ cmd: 'ssh_hosts' });`
  - `window.__sshHosts = (hosts) => { sshHostsCache = Array.isArray(hosts) ? hosts : []; renderSshHosts(); };`
  - `function renderSshHosts()`: محتوای `#ssh-list` را از صفر با `document.createElement` بساز (هرگز `innerHTML` با مقادیر ssh config — همه با `textContent`):
    - اگر `sshHostsCache` خالی/`null` بود: یک `<p class="set-row-note top">` با متن `t('sshNoHosts')`.
    - ردیف اول همیشه `button.ssh-row` (type=button) برای «بدون سرور»: `span.ssh-id > span.ssh-name` با متن `t('sshNone')`؛ بدون `.ssh-meta`؛ اگر `!config.sshProxyHost` کلاس `selected` بگیرد.
    - برای هر هاست: `button.ssh-row` با `dataset.host = h.name`; داخلش `span.ssh-id > (span.ssh-name | span.ssh-meta)`؛ `ssh-name` = `h.name`; `ssh-meta` = `h.user ? h.user + '@' + h.host + ':' + h.port : h.host + ':' + h.port`؛ `span.ssh-check` آخرین فرزند. اگر `config.sshProxyHost === h.name` کلاس `selected`.
    - کلیک هر ردیف: `pickSshHost(name)` (برای ردیف «بدون سرور» با `''`).
    - `#ssh-status.hidden = !config.sshProxyHost`.
  - `function pickSshHost(name)`:
    - اگر `name` خالی است: `config.sshProxyHost = ''; config.proxyUpstream = '';`
    - وگرنه: `config.sshProxyHost = name; config.proxyUpstream = 'socks5://127.0.0.1:10800'; config.proxyOn = true;`
    - همگام‌سازی فیلدها: `$('#set-proxy-upstream').value = config.proxyUpstream; $('#set-proxy-on').checked = config.proxyOn !== false;`
    - `renderSshHosts(); saveConfig();`
  - در `showSettings()` (حدود خطوط 4370–4400، کنار `$('#proxy-error').hidden = true;`): `loadSshHosts();` و `$('#ssh-status').hidden = !config.sshProxyHost;`
  - در هندلر `$('#set-proxy-upstream').onchange` (حدود خط 12268): اگر مقدار تایپ‌شده با `'socks5://127.0.0.1:10800'` فرق داشت و `config.sshProxyHost` پر بود، `config.sshProxyHost = ''` و `renderSshHosts()` (که `#ssh-status` را هم مخفی می‌کند)؛ بعد `saveConfig()` مثل قبل.
- `saveConfig()` موجود دست‌نخورده استفاده شود (کل config را می‌فرستد و Rust `apply_proxy` + `apply_ssh_proxy` را روی کلیدهای عوض‌شده اجرا می‌کند).

### ۵) تست UI — `tests/ssh-proxy.js`

یک تست headless با همان الگوی `tests/omnibox.js` (صفحهٔ inline از `ui/index.html` + CSS/JS، اسکریپت stub برای `window.ipc.postMessage` که پیام‌ها را در `window.__sent` می‌ریزد، اجرا با `/usr/bin/google-chrome-stable --headless=new --no-sandbox --disable-gpu --virtual-time-budget=4000 --dump-dom file://…` و خواندن `<pre id="test-result">`). باید با `node tests/ssh-proxy.js` اجرا شود و در پایان `ssh-proxy checks passed` چاپ کند. موارد اجباری:

1. `window.__boot({ config: { lang: 'fa', proxyOn: false, proxyUpstream: 'socks5://127.0.0.1:9600', sshProxyHost: '' }, sessions: [], fonts: [] })`، کلیک `#settings-btn`، کلیک `.set-tab[data-set-tab="proxy"]`؛ سپس `window.__sshHosts([{name:'h100',host:'80.191.92.187',user:'najm',port:5233},{name:'services',host:'37.32.24.206',user:'ubuntu',port:22}])`.
2. `#ssh-list .ssh-row` دقیقاً ۳ ردیف؛ ردیف اول `.ssh-name` برابر متن `t('sshNone')` (فارسی «بدون سرور (مستقیم)»)؛ هیچ ردیف `selected` ندارد؛ `#ssh-status.hidden === true`.
3. کلیک ردیف `h100` → آخرین پیام `{cmd:'config'}` در `__sent` دارای `config.sshProxyHost === 'h100'`، `config.proxyUpstream === 'socks5://127.0.0.1:10800'`، `config.proxyOn === true`؛ `#ssh-status.hidden === false`؛ `#set-proxy-upstream.value === 'socks5://127.0.0.1:10800'`.
4. کلیک ردیف «بدون سرور» → آخرین پیام `{cmd:'config'}` دارای `sshProxyHost === ''` و `proxyUpstream === ''`؛ `#ssh-status.hidden === true`.
5. بوت دوم با `sshProxyHost: 'services'`: بعد از `__sshHosts` ردیف services کلاس `selected` دارد و `#ssh-status.hidden === false`.
6. تغییر دستی `#set-proxy-upstream` به `'http://127.0.0.1:1'` و dispatch رویداد `change` → پیام config دارای `proxyUpstream === 'http://127.0.0.1:1'` و `sshProxyHost === ''`.

## دست نزن

- `ui/preview.js`، `ui/markdown.js`، `ui/pure-icons.js`، `ui/session-color.js`، `qt/`، `scripts/`، `README.md` (فقط بخوان).
- منطق موجود پروکسی: `PROXY_PORT`، `proxy_bypass_hosts`، `build_proxy_config`، `upstream_outbound`، `split_direct`، `apply_proxy` و قواعد مسیریابی xray، `hermes-proxy` unit. تست‌های موجود `mod tests` (فقط اضافه کن، تغییر نده).
- `#set-pane-proxy` موجود در `ui/index.html` و سکشن «Routing & proxy» (تا حد ممکن دست‌نخورده بماند).
- فایل‌های موازی/سایر تسک‌ها: درخت الان تمیز است؛ اگر چیزی غیرمنتظره دیدی، دست نزن و در گزارش بنویس.

## پذیرش (این دستورها را اجرا کن و خروجی‌شان را در گزارش بگذار)

```bash
cd /data/Codes/hermes-lite
cargo build --release
cargo test --release ssh_ 2>&1 | tail -30
node tests/ssh-proxy.js
```

- در این محیط `ssh`/`systemctl` واقعی را با انتخاب هاست اجرا نکن و `~/.config/hermes-lite/config.json` کاربر را دست نزن (تأیید زنده را خود هرمس انجام می‌دهد).
- اگر جایی برخوردی (دوگزینه‌ای، خط نامنتظر، امبiguous بودن جای کد) تصمیم معقول بگیر، چیز موجود را نشکن، و یک خط در گزارش بنویس. با `ask_user_question` توقف نکن.

## گزارش پایانی (کوتاه، فارسی)

فایل‌های تغییرکرده، خروجی سه دستور بالا، انحراف از این اسپک (اگر بود) و دلیلش.
