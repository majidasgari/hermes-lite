# hermes-lite

A lightweight, Antigravity-styled desktop client for [Hermes Agent](https://github.com/NousResearch/hermes-agent) with a built-in, Chromium-powered desktop web browser (**Hermes Browser / مرورگر هرمس**). Written in Rust + Qt 6 WebEngine (Chromium) for Linux (native Wayland).

- **Architecture:** Rust handles process plumbing, SQLite stores, networking/proxies, voice engines, and OS integration; Qt 6 + QtWebEngine (`qt/hermes_qt.cpp`) renders the UI and isolated web tabs; the UI is plain HTML/CSS/JS (`ui/index.html`, `ui/app.css`, `ui/app.js`, `ui/markdown.js`, `ui/reader.js`, `ui/translate.js`, `ui/pip.js`) embedded directly in the binary with no frontend build step.
- **Standalone & Integrated:** Run `hermes-lite` as your AI chat workspace, `hermes-lite --browser` as a standalone default desktop browser (with lazy `hermes acp` startup), or `hermes-lite --app=<url>` for chromeless web apps (PWAs).

<p align="center">
  <img src="docs/screenshots/light.png" alt="hermes-lite — light theme with the user-message rail" width="49%">
  <img src="docs/screenshots/dark.png" alt="hermes-lite — dark theme" width="49%">
</p>

---

## Hermes Browser (مرورگر هرمس)

Hermes Browser runs on **Qt 6 WebEngine (Chromium)** and is available both as a docked side pane inside Hermes Lite and as a standalone, multi-window Linux desktop browser (`ac.najm.hermes-lite-browser.desktop`).

### Window Modes & Default Browser
- **Docked preview pane** inside Hermes Lite, **Fill window** mode, and **Detached multi-window** browser windows (state persists across restarts).
- **Standalone browser mode (`--browser`):** Skips spawning `hermes acp` on cold start until the chat window or an AI action is actually invoked, keeping browser startup fast.
- **Default browser setup:** Browser Settings → General displays whether Hermes Browser is the system default and provides a one-click **Set as default** button (`xdg-settings` + `xdg-mime`).
- **PWA / "Install site as app…":** Creates a `.desktop` launcher (`~/.local/share/applications/ac.najm.hermes-pwa-<slug>.desktop`) and icon for the active site, launching it in chromeless `--app=<url>` mode (tab strip, URL bar, bookmarks bar, vertical tabs, and status bar hidden).

### Tab & Workspace Management
- **Vertical tabs** (collapsible icon rail with hover auto-expand & resizable width).
- **Tab groups** with custom colours, collapse, and full **hibernation** (save/restore groups later).
- **Sessions (Workspaces):** Named, colour-coded tab workspaces with optional auto-switching per Hermes project, plus an **All sessions** overview.
- **Multi-Account Containers:** Isolated `QWebEngineProfile`s (separate cookies, storage, and cache per container).
- **Chrome-style Split View:** Side-by-side or stacked two-pane browsing with drag-and-drop edge docking, swap, axis toggle, and resizable divider.
- **Tab tear-off:** Drag a tab pill vertically out of the tab bar to detach it into its own browser window; move tabs between windows or merge windows back together.
- **Memory Saver:** Automatically sleeps/discards idle background tabs after a configurable timeout with a domain exclusion list.
- **Responsive tab sheet:** Narrow panes (< 480 px) collapse tabs into a mobile-style card grid with thumbnails.
- **Pin, Mute, Duplicate, Close right/other, Reopen closed (`Ctrl+Shift+T`), Quick Tab Search (`Ctrl+Shift+A`).**

### Navigation, Content & Productivity Tools
- **Omnibox:** Two-tone Firefox-style URL display, Chrome-style live search suggestions, history/bookmark/open-tab ranking, Paste & Go button, custom search engines & keyword shortcuts (e.g. `gh hermes`, `@wiki rust`).
- **Bookmarks & History:** Backed by SQLite (`~/.local/share/hermes-lite/browser.db`) with folders, optional bookmarks bar, New Tab preview cards/compact tiles, and **Chrome/Firefox migration wizard** (import bookmarks + history from local browser profiles, plus HTML import/export and CSV password import).
- **AI New Tab Dashboard:** Optionally replace the New Tab page with an auto-refreshed, theme-aware HTML dashboard generated from your prompt.
- **Reader Mode (`Alt+R`):** Readability-style scoring, figure/blockquote/table/code preservation, automatic `dir="auto"` per block for Persian/mixed articles, Light/Sepia/Dark themes, Serif/Sans/Vazirmatn fonts, font size & width controls, and Print support.
- **Full-Page Inline Translation:** Click the toolbar translate button or pick a default target language in Browser Settings → Reading & Display. Uses `POST` requests with numbered markers (and per-item fallback), bounded concurrent queue (up to 4,000 text nodes), debounced `MutationObserver` for SPA content, automatic RTL `dir="auto"` on translated blocks, and a floating banner with an inline language switcher + **Show original**.
- **Picture-in-Picture (PiP):** Mirrors the playing `<video>` via `captureStream()` into an always-on-top frameless popup window without reloading or touching the rest of the source HTML page (keeps MSE/blob streams playing even when scrolled away or switched to another tab, with a player fallback for cross-origin non-CORS direct video URLs).
- **Global Media Controls Hub:** Appears in the browser header whenever any tab plays or mutes audio — play/pause, mute/unmute, and jump directly to the media tab.
- **Built-in Screenshot Tool (`Ctrl+Shift+X`):** Saves full-resolution PNG screenshots of the active web tab to `~/Pictures/` (fallback `~/Downloads/`).
- **Downloads Manager (`Ctrl+J` / `hermes://downloads`):** Pause/resume, cancel, retry, speed/ETA, dangerous-extension warnings, Safe Browsing URL check, search, and configurable download folder / Ask where to save.
- **Printing & Save as PDF:** Safe `printFinished`-driven `QPrinter` lifecycle plus native **Save as PDF…** (`QWebEnginePage::printToPdf`, A4).
- **Real Inspect Element (`F12` / `Ctrl+Shift+I`):** Right-click → Inspect attaches DevTools and selects the clicked element.
- **Built-in local viewers:** PDF, EPUB, Office (DOCX/PPTX/XLSX), Markdown (Milkdown), images, audio/video, and archives.
- **Spellcheck, case-sensitive Find in page (`Ctrl+F`), Back/Forward history dropdowns, UserScripts & UserStyles, Persian font override, Forced dark mode on light sites.**
- **AI & MCP integration:** Right-click any selection or page to **Explain / Translate / Summarize with Hermes**; Hermes Agent can also inspect and drive tabs via `desktop_preview` and `drive_preview` (`scripts/preview_mcp.py`). `desktop_preview` actions: `open`, `new_tab`, `tabs`, `sessions`, `containers`, `read`, `html`, `links`, `eval`, `wait`, `zoom`, `find`, `reader`, `translate`, `bookmarks`, `history`, `downloads`, `tab_action` (pin/mute/duplicate), and session/tab management. `drive_preview` actions: `elements`, `click` (real trusted mouse click), `hover`, `type`, `press`, `scroll`, `locate`, `wait`, `back`, `forward`, `reload`, `screenshot` (any tab). Every action briefly marks the target page as **in the agent's hands** with a badge in the address bar and a tinted tab pill.

### Privacy, Security & Networking
- **Isolated-world IPC (`ApplicationWorld`):** On untrusted web tabs, `QWebChannel` and `window.ipc` are bound strictly to `QWebEngineScript::ApplicationWorld` (never exposed to page JS in `MainWorld`), with per-tab nonce validation on every privileged host command (`sv_call`, `cred_found`, `icon`, `page_translate_batch`, `pip_*`, `ctx_action`). Screen sharing uses a `CustomEvent` relay with no `window.ipc` in `MainWorld`.
- **Clipboard & Autofill hardening:** Global `JavascriptCanAccessClipboard` and `JavascriptCanPaste` are disabled on web tabs. Built-in saved passwords always require an explicit click in the account picker dropdown (no silent password filling on page load).
- **JS dialog throttling:** Repeated `alert()`/`confirm()`/`prompt()` dialogs display a **Prevent this page from creating additional dialogs** checkbox.
- **HTTPS-First mode:** Automatically upgrades `http://` navigations to `https://` (exempting localhost, LAN IPs, and `.local`), with a clear `#pv-error` warning and explicit **Continue to HTTP (not secure)** fallback.
- **Third-party cookie blocking:** Thread-safe `QWebEngineCookieStore::setCookieFilter` enabled by default across all profiles (configurable in Privacy & Security).
- **Safe Browsing:** Blocks known malware/phishing hosts from an updatable URLHaus hostlist (`~/.cache/hermes-lite/safebrowsing.txt`) across both main-frame navigations and downloads, with explicit **Proceed anyway (unsafe)** bypass.
- **WebRTC IP leak protection:** Forces `WebRTCPublicInterfacesOnly` and `--force-webrtc-ip-handling-policy=disable_non_proxied_udp` by default.
- **DNS-over-HTTPS (DoH):** Optional secure DoH resolver (Cloudflare, Quad9, Google, or custom HTTPS template; applies on restart).
- **Ad & tracker blocker:** Native IO-thread `QWebEngineUrlRequestInterceptor` using bundled + updatable EasyList, EasyPrivacy, Peter Lowe, and PersianBlocker lists, custom ABP/hosts rules, and per-site allowlist.
- **Identity & Location spoofing:** Spoofs User-Agent, Client Hints (`Sec-CH-UA*`), timezone (`Intl.DateTimeFormat` / `Date`), and `navigator.geolocation` (globally or only for proxied sites).
- **Site Info & Certificate Manager:** View TLS connection state, full certificate chain, manage per-site exceptions and custom trusted root CAs, and revoke site permissions (`hermes://settings/certificates`, `hermes://history/permissions`).
- **Live local routing proxy (`xray`) + SSH SOCKS5 tunnel:** Toggle proxy at runtime without restarting the browser (`QNetworkProxy::setApplicationProxy`). Iran + user direct rules bypass upstream proxy.
- **Password managers & Form Autofill:**
  - Built-in GPG + OS keyring encrypted password store (`passwords.enc`).
  - Optional **Secure Vault** integration for passwords, TOTP, Shetab cards, notes, and auto-sync for history/bookmarks/chats.
  - **General Form Autofill:** SQLite `autofill_profiles` for names, emails, phones, organizations, and addresses with `ApplicationWorld` click-to-fill dropdowns.
- **WebAuthn/Passkeys, Widevine DRM auto-detection, HTTP/proxy auth dialogs, external protocol confirmation, and desktop Web Notifications (`setNotificationPresenter` → `notify-send`).**
- **Crash recovery & `beforeunload` protection:** Closing loaded web tabs triggers `QWebEnginePage::RequestClose` so unsaved-form prompts are respected; renderer crashes save the session immediately and show a themed reload page.

### Internal Pages (`hermes://`)
| URL | Page |
|---|---|
| `hermes://settings` | Browser Settings (General, Appearance, Dashboard, Reading, Privacy, Certificates, Vault, Identity, Sessions, Containers, UserScripts, Shortcuts) |
| `hermes://settings/certificates` | Certificate Manager & Custom Root CAs |
| `hermes://downloads` | Downloads history & active transfers |
| `hermes://bookmarks` | Bookmarks manager & folders |
| `hermes://history` | Browsing history |
| `hermes://history/clear` | Clear browsing data by time range |
| `hermes://history/permissions` | Per-site permissions |
| `hermes://files` | Local project file browser |

---

## Hermes Chat Client Features

- **Sidebar conversations & Projects:** Live status dots (working, recent, idle, failed, waiting on you), folder-backed projects (`projects.db`), per-project colours, and git branch switcher.
- **Message jump rail:** Lightweight SQLite index of every user prompt for instant jumping across long paged chats.
- **Unified Launcher (`Ctrl+K` / `Ctrl+Alt+Space`):** Search apps, chat messages, indexed files (`files.db`), calculator, URLs, `? web`, `> shell`, power actions, and "Ask Hermes".
- **Themes, fonts & RTL:** English and Persian UI with automatic per-block LTR/RTL direction, 18+ themes, accent colour, ambient effects, custom background image, and separate UI/code/English fonts.
- **Code diff & file viewers:** Uncommitted `+added −removed` diff counter and read-only git diff/file browser sharing the preview pane.
- **Voice commands & Wake word:** Fully offline Persian/English speech-to-text (`tinyasr` + Silero VAD), optional **«هی هرمس»** wake word, and lightweight `openWakeWord` engine (pure-Rust `tract`, ~3% idle CPU).
- **Read-aloud (Mana TTS):** Optional Persian sentence-by-sentence voice playback via `scripts/mana_tts.py`.
- **DeepSeek web shortcut:** Prefix a composer prompt with `?` or `؟` to route it through `chat.deepseek.com` in the browser pane and persist the Q/A in `state.db`.
- **Approvals, Clarify modals, Fork from any message, Queued prompts / steering, Running terminals popover, Desktop notifications.**

---

## Keyboard Shortcuts (Hermes Browser)

| Shortcut | Action |
|---|---|
| `Ctrl+T` / `Ctrl+W` / `Ctrl+Shift+T` | New tab / Close tab / Reopen closed tab |
| `Ctrl+N` / `Ctrl+Shift+N` | New window / New private tab |
| `Ctrl+L` / `Ctrl+F` | Focus address bar / Find in page |
| `Ctrl+R` / `F5` / `Ctrl+Shift+R` | Reload / Hard reload |
| `Ctrl+D` / `Ctrl+Shift+B` / `Ctrl+Shift+O` | Bookmark / Toggle bookmarks bar / Bookmarks manager |
| `Ctrl+H` / `Ctrl+J` / `Ctrl+Shift+S` | History / Downloads / Toggle status bar |
| `Ctrl+Shift+A` / `Ctrl+Tab` / `Ctrl+1–9` | Quick Tab Search / Switch tabs |
| `Ctrl+Shift+E` / `Ctrl+Shift+[` `]` | Sessions switcher / Previous & next session |
| `Alt+←` / `Alt+→` / `Alt+R` | Back / Forward / Reader Mode |
| `Ctrl+P` / `Ctrl+S` / `Ctrl+U` | Print / Save page / View page source |
| `F12` / `Ctrl+Shift+I` | Developer Tools / Inspect Element |
| `Ctrl+Shift+X` | Take screenshot |
| `Ctrl+Shift+,` / `Shift+Alt+N` | Vertical tabs / Split View |
| `F11` / `Ctrl+K` | Fullscreen / Unified Launcher |

---

## CLI Flags

```bash
hermes-lite                      # Start chat client + docked browser pane
hermes-lite --browser [url]      # Standalone Hermes Browser (lazy hermes acp)
hermes-lite --app=<url>          # Chromeless PWA app window
hermes-lite --replace            # Replace any running instance
hermes-lite <url>                # Open URL in the running instance (or launch)
```

---

## Requirements

- Linux desktop with Qt 6 development packages: `qt6-base-dev`, `qt6-webengine-dev`, `qt6-webchannel-dev`, `qt6-multimedia-dev`, `qt6-wayland-dev`, `cmake`, `pkg-config`, C++20 compiler.
- Rust toolchain (`cargo`).
- `hermes` on `PATH` (for AI chat / MCP features).
- `arecord` (`alsa-utils`) for voice commands, `notify-send` for desktop notifications, `xdg-utils` for default browser registration.
- Optional: `xray` for the local split-routing proxy, `gpg` + OS keyring (`libsecret`) for encrypted password/cookie storage.

---

## Build & Install

```bash
./scripts/install.sh     # Builds release binary, installs ~/.local/bin/hermes-lite, icons & .desktop files
hermes-lite --browser    # Launch Hermes Browser
```

The installer creates both `ac.najm.hermes-lite.desktop` (chat client) and `ac.najm.hermes-lite-browser.desktop` (web browser with HTTP/HTTPS handlers).

---
### Ubuntu / KDE Wayland notes

- **Rootless build deps:** if you cannot use `sudo apt install`, stage the dev packages
  (`apt-get -s install ...` → `apt-get download` → `dpkg-deb -x`) in a user prefix and source
  an env script exporting `PATH`, `LD_LIBRARY_PATH`, `PKG_CONFIG_PATH`,
  `PKG_CONFIG_SYSROOT_DIR`, `CMAKE_PREFIX_PATH`, `CC`, `CXX` before running
  `./scripts/install.sh`. On this machine that script is
  `~/.local/share/hermes-lite-build-env.sh` (prefix
  `~/.local/share/hermes-lite-build-deps`; Rust is in `~/.cargo/bin`).
- **KDE menu launcher:** KDE's GUI session PATH does not include `~/.local/bin`, so an
  `Exec=hermes-lite` desktop entry does nothing. Point both desktop entries at a wrapper
  that exports PATH and the software Qt Quick backend:

  ```sh
  cat > ~/.local/bin/hermes-lite-launcher <<'EOF'
  #!/bin/sh
  export PATH="$HOME/.local/bin:$HOME/.cargo/bin:$PATH"
  # Avoid blank QWebEngineView panes on some graphics stacks
  # ("Compositor returned null texture").
  export QT_QUICK_BACKEND="${QT_QUICK_BACKEND:-software}"
  exec "$HOME/.local/bin/hermes-lite" "$@"
  EOF
  chmod +x ~/.local/bin/hermes-lite-launcher
  sed -i 's|^Exec=hermes-lite$|Exec='"$HOME"'/.local/bin/hermes-lite-launcher|' \
      ~/.local/share/applications/ac.najm.hermes-lite.desktop
  sed -i 's|^Exec=hermes-lite %u$|Exec='"$HOME"'/.local/bin/hermes-lite-launcher %u|' \
      ~/.local/share/applications/ac.najm.hermes-lite-browser.desktop
  kbuildsycoca6 --noincremental >/dev/null 2>&1 || true
  ```
- **Blank browser pane:** `Compositor returned null texture` means the Qt Quick scene graph
  failed to share textures between WebEngine views; `QT_QUICK_BACKEND=software` (set by the
  launcher above) fixes it.
- **Proxy switch:** the embedded browser routes QtWebEngine through the local xray proxy
  (`127.0.0.1:10990`) only when `proxyOn` is true in `~/.config/hermes-lite/config.json`;
  when off it connects directly (no `ERR_PROXY_CONNECTION_FAILED`).
- `./scripts/install.sh` rewrites the desktop entries with `Exec=hermes-lite`; re-run the
  two `sed` lines above after reinstalling.

## Files

## Project Layout

```text
src/main.rs                Windowing, ACP bridge, browser controller, IPC, proxy, vault, voice
src/browser_db.rs          SQLite browser store (history, bookmarks, permissions, certs, custom CAs, autofill profiles) + importers/exporters
src/qt_ffi.rs              Safe Rust wrappers over the Qt 6 C++ shim
src/launcher.rs            Unified Ctrl+K launcher + SQLite file-name index
src/dashboard.rs           AI-generated New Tab Dashboard runner
src/platform.rs            Linux/XDG/KGlobalAccel OS integration
qt/hermes_qt.h/.cpp        Qt 6 + QtWebEngine C++ shim (Wayland, profiles, adblock, certs, notifications, printing, screen share)
ui/index.html              Chat + browser chrome layout
ui/app.css                 Themes, layout, RTL, PWA app mode
ui/app.js                  Chat client, browser chrome, settings, migration wizard, media hub, i18n (EN/FA)
ui/reader.js               Built-in Reader Mode overlay
ui/translate.js            Full-page inline translation (queued, MutationObserver, RTL, language switcher)
ui/pip.js                  Picture-in-Picture live tab attach/detach
ui/markdown.js             Markdown renderer & syntax highlighter
ui/preview.js              DOM engine for Hermes Agent preview MCP tools
assets/adblock-rules.json  Bundled ad/tracker filter rules
assets/identity-spoof.js   Timezone / UA / Client Hints / Geolocation spoofing script
scripts/install.sh         Release build & user-local installer
scripts/preview_mcp.py     MCP stdio shim (desktop_preview / drive_preview)
scripts/mana_tts.py        Optional Persian Mana TTS helper daemon
vendor/tinyasr/            Embedded offline voice engine (GPL-3.0)
vendor/openwakeword/       Embedded openWakeWord ONNX models (Apache-2.0)
tests/                     Rust unit tests + Node/Chrome/QtWebEngine acceptance tests
```

---

## Storage Paths

- **Config:** `~/.config/hermes-lite/` (`config.json`, `userscripts.json`, `proxy.json`)
- **Browser data:** `~/.local/share/hermes-lite/` (`browser.db`, `session.json`, `downloads.json`, `passwords.enc`, `pagezoom.json`, `thumbs/`)
- **Caches & runtime:** `~/.cache/hermes-lite/` (`qt-webdata/`, `web-pdfs/`, `adblock-store/`, `safebrowsing.txt`, `files.db`, `models.json`, `ds_chats.json`, `preview.sock`)
- **Screenshots:** `~/Pictures/hermes-shot-*.png` (fallback `~/Downloads/`)

---

## Testing

```bash
cargo test                         # Rust unit tests (184 tests)
node tests/check.js                # Markdown renderer check
node tests/reader-translate.js     # Reader Mode + Translation UI/DOM check
node tests/vault-integration.js    # Secure Vault integration check
node tests/pip.js                  # PiP JS contract tests
node tests/error-page.js           # Bilingual error page tests
node tests/site-info-certs.js      # Site Info & Certificate Manager tests
node tests/browser-window.js       # Standalone browser window tests
node tests/multi-window.js         # Multi-window management tests
node tests/nav-tab-polish.js       # Navigation & tab strip polish tests
node tests/screen-share-qt.js      # Real QtWebEngine screen-share probe (requires release build)
```

---

## Notes & Known Limits

- **No Chrome/Firefox WebExtensions:** QtWebEngine does not support `chrome.*`/`browser.*` extensions. Built-in ad blocking, UserScripts/UserStyles, Reader Mode, Translation, PiP, and Vault integration cover the core daily workflows instead.
- **Engine updates:** Chromium version tracks the system Qt 6 WebEngine package.
- **Translation endpoint:** Full-page translation uses Google Translate's public `translate_a/single?client=gtx` endpoint (bounded to 2 concurrent requests to minimize rate-limiting).
- **Safe Browsing list:** Uses the downloadable URLHaus malware hostfile; click **Update lists** in Browser Settings → Privacy & Security to refresh.
- **DoH changes** require restarting Hermes Browser because Chromium applies `--dns-over-https-*` flags at startup.
- **Global shortcuts** use KDE's `KGlobalAccel` via `gdbus`; GNOME/Wayland portal support requires separate integration.