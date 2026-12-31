# hermes-lite

A lightweight, Antigravity-styled desktop chat client for [Hermes Agent](https://github.com/NousResearch/hermes-agent),
written in Rust. Linux only.

- Rust does only the plumbing: spawns `hermes acp`, pipes JSON-RPC lines
  to/from the web UI, reads the session list from `state.db`, and serves settings, fonts,
  images and file snapshots.
- The whole UI is plain `index.html` + `app.css` + `app.js` + `markdown.js` embedded in the
  binary. No plugins, no framework, no build step — edit a file, `cargo build`, done.
- All agent features come from Hermes itself (`hermes acp --accept-hooks`): tools, skills,
  memory, MCP servers, models, approvals, session history.

<p align="center">
  <img src="docs/screenshots/light.png" alt="hermes-lite — light theme with the user-message rail" width="49%">
  <img src="docs/screenshots/dark.png" alt="hermes-lite — dark theme" width="49%">
</p>

## Features

- Sidebar conversation list (all Hermes sessions of the active profile) with a status dot:
  blue pulsing = working, green = active in the last hour, grey = older, red = last turn failed,
  amber pulsing = waiting on you (pending approval or question — the row is highlighted, labelled
  and floats to the top of its group until handled).
- Projects above Conversations (from Hermes' `projects.db`): folder-backed projects, per-project
  colour, click to filter, right-click to rename/colour, "group by project" in the Conversations
  menu, and a project picker + git branch picker in the composer footer (switching branch runs
  `git checkout` in the project folder).
- **Message jump rail**: a thin rail on the chat edge with one tick per prompt you sent. The
  ticks come from a tiny SQLite index (id + first line, no message bodies), so the rail covers
  the whole chat while history stays paged; hovering a tick shows the first few words of that
  prompt and clicking it jumps there — straight scroll if the message is already loaded,
  otherwise it pulls only the page holding it.
- **Unified launcher** (`Ctrl+K` or `Ctrl+Alt+Space`): one Spotlight/KRunner-style overlay for
  apps, chat messages (archived chats included; picking a hit opens that conversation on a
  page ending at that message), files, calculator (`= ` or any arithmetic expression), URLs,
  web search (`? query`), shell commands (`> cmd`), system actions (lock/suspend/logout/
  restart/shutdown) and "Ask Hermes" with the last selected model/effort.
- Per-block automatic text direction: the first strong character of each block picks LTR or RTL
  (Persian/Arabic/Hebrew → RTL, otherwise LTR); code blocks, inline code and terminal commands
  always stay LTR. The interface itself is available in English and Persian (full RTL layout).
- Adjustable UI font, code (monospace) font, font size, message width (Comfortable / Wide /
  Full), light/dark + extra themes (book paper, rose, ocean, sunset, Solarized Light/Dark,
  Gruvbox Light/Dark, Catppuccin Latte/Mocha, midnight, forest, Nord, amethyst, Dracula,
  Tokyo Night, One Dark, Everforest, or follow the system theme), an accent colour, ambient
  background effects (snow, galaxy, rain, fireflies,
  aquarium, music waves, tide, pouring water, full water) and sidebar materials (brushed metal,
  paper, fabric, marble, wood, leather, glass, velvet) — stored in
  `~/.config/hermes-lite/config.json`.
- **Custom background image** (Settings → Appearance): pick any image file to show behind the
  UI, set its opacity (1–100%) and choose where it shows — chat only, chat + chat list, or the
  whole window including the header. The image sits over the theme background so text stays
  readable, and replacing the sidebar with the image temporarily hides its material.
- **Header options** (Settings → Appearance): hide the logo, put the title in the centre (the
  logo follows it), hide the title entirely, or replace its text with your own.
- Settings → General also toggles the ring around chat status dots, the provider name next to
  the model, read-aloud (see below), queued-prompt steering, the wake-word listener and
  "Reopen the last chat on launch".
- Syntax-coloured code (fences and inline, also inside "Thinking" blocks) in a configurable
  monospace font, for python, rust, js/ts, sh, json, sql, go, c-like, html/xml and css.
- Long chats open instantly from `state.db`: only the last 24 messages are read and rendered,
  scrolling to the top pulls older pages from SQLite. The ACP session is attached
  (`session/load`) only when you send a message or open the model menu.
- Copy button on every user and Hermes message (copies raw markdown for Hermes).
- **Branch from any message**: a fork button on every user and Hermes message copies the
  chat's transcript through that message into a new conversation (`session/fork` with the
  message's `state.db` row id) and opens it. Live messages get their row id back as soon as
  the turn is committed.
- A failed connection (`Gateway disconnected` in a turn) shows a blue underlined
  **Reconnect now** link in the error row: it re-attaches the session and pulls anything
  that landed in `state.db` while the gateway was away.
- Prompts sent while a turn is running are queued client-side and shown in a queued strip
  above the composer (with remove ×), then dispatched in order; Settings has a
  "Send immediately while replying (steer)" option that sends `/steer` to the live turn instead.
- **Running terminals & queue popover**: the terminal button in the composer row opens a
  popover listing queued prompts and background terminal jobs Hermes is running (read from
  `~/.hermes/processes.json`, alive checked against the kernel start time).
- **Hermes Browser (مرورگر هرمس / «هرمس براوزر»)**: the preview pane is the in-app browser
  (globe button in the composer / split-panes button in the titlebar). Its header is
  always two rows: row 1 has the icon buttons (back, reload, bookmark star, new tab, project
  files, close) and row 2 has the rounded URL bar beside the tab button (narrow) or tab
  pills (wide). The URL bar is Firefox-style two-tone: host in strong ink, scheme/path muted;
  clicking swaps in the editable input (Enter navigates, Ctrl+Enter appends `.com`, sessions
  persist). Web pages follow Hermes Lite's light/dark theme live: GtkSettings' prefer-dark
  flag is synced with the app theme so `prefers-color-scheme` and the page backdrop match
  dark/light, and open tabs update when the theme changes. When the pane is narrow (< 480px)
  the tab pills collapse into a Chrome-mobile-style tab sheet: a count button in the tab row
  opens a page of tab cards (`#pv-tabsheet`) with page-preview thumbnails, close × and a New
  tab card. New tabs show **bookmarks as cards** (star button in the header adds/removes the
  current page; bookmarks live in the same SQLite database as history, with folders and an
  optional bookmarks bar; each card shows a cached preview thumbnail of the page if it was
  loaded before, stored by URL hash in `~/.local/share/hermes-lite/thumbs/`). A **saved
  session** option (Settings → General, `savedSession`, on by default) persists open tabs,
  the active tab and pane visibility in `~/.local/share/hermes-lite/session.json` and reloads
  them at launch. The address bar suggests like Chrome once you start typing: a first action row
  (open the URL as typed, or search with the default engine), live suggestions from that search
  engine, and one-line history / bookmark / open-tab rows with favicons and the typed part in
  bold (↑/↓ + Enter; history is in `~/.local/share/hermes-lite/browser.db`, one entry per URL). It runs on **Qt 6 WebEngine (Chromium)**
  and is also a side browser view
  Hermes opens and drives with its preview tools — `desktop_preview` (open/close/read page text) and `drive_preview`
  (elements/click/hover/type/press/scroll/back/forward/reload, `screenshot` returning the
  pane image, `script` for arbitrary JS with DOM access and awaited promises). The tools
  arrive through an editor-MCP shim (`scripts/preview_mcp.py`) that hermes-lite passes in
  ACP `session/new` / `session/load`, so they appear as
  `mcp__editor_preview_<tag>__desktop_preview` / `...__drive_preview` (no Hermes config
  change). The pane is closed with its × button or `desktop_preview action=close`.
- **Hermes Browser — full browser controls**: the header has Reader Mode (`Alt+R`), inline
  full-page translation, ad-blocker, downloads and browser-menu buttons; the menu opens
  **Browser Settings** (`#pv-bsettings`: General — default search engine, **custom search
  engines & keyword shortcuts** like `gh hermes` or `@wiki rust`, **Memory Saver** idle tab
  discarding with exclusion list, restore tabs, bookmarks bar, vertical tabs, download folder,
  spellcheck; Reading & Display — Persian font on websites and forced dark on light sites;
  Privacy & Security — popup/autoplay blockers, ABP/EasyList/hosts ad blocker with per-site
  allowlist and custom rules, clear browsing data by time range, site permissions, password
  manager; UserScripts & Styles — custom CSS/JS rules matched by host or glob; Shortcuts),
  bookmarks/history management with **import from Firefox / Chrome / HTML / CSV and export HTML**
  (SQLite in `~/.local/share/hermes-lite/browser.db`: history, bookmarks + folders/bar, site
  permissions). Supports `window.open()`/OAuth popups, external protocol handlers with
  confirmation, HTTP/proxy auth & JS dialogs, WebAuthn/Passkeys, Widevine DRM auto-detection,
  Back/Forward history dropdowns, case-sensitive Find, Quick Tab Search (`Ctrl+Shift+A`), and
  **downloads** with pause/resume, speed/ETA, retry, and dangerous-extension warnings
  (`downloads.json`). **Ad blocker** intercepts requests in Qt WebEngine using bundled +
  updatable EasyList/EasyPrivacy/Peter Lowe/Persian ABP filter lists;
  save dialog (default `~/Downloads`) and are listed with progress, their folder path and
  open / open-folder / cancel / remove actions in the downloads menu (`downloads.json`).
  **Private tabs** (`Ctrl+Shift+N`) skip history, password saving and
  persisted state. **Find in page** (`Ctrl+F`). **PDF links** open in a built-in local PDF
  viewer (served by the app's file server, theme-aware, zoomable; cached under
  `~/.cache/hermes-lite/web-pdfs/`) instead of downloading. Tabs can be pinned, muted (audio
  indicator) and shown as a vertical strip. Right-clicking a page selection (or page) offers
  **Explain / Translate / Summarize with Hermes**, which sends the selected text (or page
  title/URL/snippet) straight to the active chat. Saving a login prompts once per site and
  stores it encrypted with GPG + OS keyring (`passwords.enc`), with copy/edit/delete in
  Browser Settings; cookies and site storage use the same GPG + keyring protection.
  In-browser shortcuts: `Ctrl+T/W/Shift+T/L/R/Shift+R/D/Shift+B/H/J/P/F`, `Ctrl+Shift+N`,
  `Ctrl+Tab`/`Ctrl+1–9`, `Alt+←/→`, `F11`, `Ctrl+K`.
- **Picture in picture (PiP)** in Hermes Browser: the video button / video context menu opens
  a frameless always-on-top window with the video filling the window (`object-fit: contain`,
  black bars) and a fading toolbar (back, close, play/pause, seek bar; drag to move, edge
  handles to resize). The live web tab is moved into the PiP window without reload or seek, so
  blob/MSE streams keep playing — works around Qt WebEngine lacking native video PiP. While the
  tab plays in PiP, scrolling is locked and the browser pane shows a themed "Playing in picture
  in picture" card with a Back-to-tab button; closing PiP from any path returns the same page
  with its styles, controls and scroll position restored. Media tabs use the standalone
  `ui/pip-player.html`.
- **File browser tab in the preview pane**: the folder button next to `+` opens a
  read-only file browser (starting at the active project or session folder) in the same
  left pane — folders navigate in place (symlinked folders too; broken links are marked),
  files open with line numbers and the same syntax colouring as chat code blocks (up to
  2 MB, read-only), and a header button reveals hidden files (`.git` stays hidden until then).
- **Code changes tab**: when the selected project is a git repository with uncommitted
  changes, a compact `+added −removed` counter sits at the left end of the composer footer
  (hidden for non-git projects or clean trees). Clicking it opens a read-only changes view
  in the same pane as the web preview / file browser (only one of the three is shown at a
  time): every changed file with its `+ / −` line counts (untracked files count as fully
  added), and clicking a file reviews its unified diff — with a toggle to view the whole
  file instead. Counts include staged + unstaged changes against `HEAD`.
- **Zoom**: `Ctrl` `+` / `Ctrl` `-` / `Ctrl` `0` (or `Ctrl` + mouse wheel, or Settings →
  General) scales the whole UI via the native webview zoom; the level persists in
  `config.json`.
- Clarify questions (`elicitation/create`): modal with choice buttons, multi-select checkboxes
  or a free-text field; approvals (`session/request_permission`) show inline Allow/Deny cards.
- Desktop notifications (`notify-send`) when a reply finishes or a prompt needs input while
  the window is unfocused.
- Tool-call rows with status, collapsible output, and file-change chips (`path +N −M`).
- Background "Self-improvement review" summaries from Hermes show as a purple sparkle row.
- Model list is cached in `~/.cache/hermes-lite/models.json` (primed in the background from
  Hermes' local inventory when missing/stale) so the picker opens instantly; the provider
  name is muted in both the composer label and the picker, and the provider's brand mark
  (lobe-icons SVG set, MIT; monochrome marks follow the theme colour) is drawn next to it.
- Chats open instantly from `state.db` and attach in the background (no transcript replay);
  a turn streaming in another surface shows live in the DB-rendered view.
- Needs `patches/hermes-acp-bridge.patch` applied to `~/.hermes/hermes-agent` (forwards
  `review.summary` as `_meta.hermes=review` and live retry/status lines as
  `_meta.hermes=status`, honours `session/load` `_meta.hermesLite.skipReplay`,
  skips the ~4.7 s model discovery for hermes-lite sessions).
- Model picker (uses Hermes's authenticated provider inventory via ACP `session/set_model`).
- Image attachments: `+` opens a multi-select file picker, `Ctrl+V` pastes an image from the
  clipboard; both insert `@name` at the cursor and send ACP image blocks.
- **Voice commands**: the mic button in the composer records from the default audio input
  (`arecord`, 16 kHz mono) and transcribes locally with Telegram's `tinyasr` engine
  (Persian + English `en-fa` model, `vendor/tinyasr/`), inserting the text at the cursor.
  The engine, model and Silero VAD are embedded in the binary and unpacked to
  `~/.local/share/hermes-lite/tinyasr/` — fully offline, nothing to install. Click to
  record, click again (or Esc to cancel) to stop; the button pulses while recording.
  While recording, saying **«دستور تمام» or «تمام هرمس»** stops the recording, strips the
  phrase from the end of the transcript and sends the command — no keypress needed.
- **Wake word «هی هرمس» / “hey hermes” (offline)**: while hermes-lite is running, a background
  thread keeps listening to the microphone, cuts speech by energy and checks each utterance
  with the same bundled `tinyasr` — nothing leaves the laptop and no audio is stored. Saying
  the wake phrase raises the Hermes window, opens a new chat and starts recording; the
  command is then ended with «دستور تمام» / «تمام هرمس» (or Space/click) and sent. Settings →
  General has the on/off switch and a plain-language notice: the microphone stays on, every
  nearby utterance costs a brief CPU burst (battery), and anyone near the laptop can open the
  window and start recording by saying the phrase. A green dot on the mic button marks the
  listener as active, and the first start shows a one-time desktop notification.
- **Light wake engine (openWakeWord, ported from the Najm portal's light «هی دستیار» mode)**:
  Settings → General → «موتور کلمهٔ بیدارباش» can switch the listener to a much lighter
  engine: Silero VAD gates 80 ms chunks through tiny openWakeWord ONNX models
  (`melspectrogram -> embedding -> wake`, run in-process by pure-Rust `tract`, ~3 % CPU
  idle). It only knows fixed English phrases — pick **Hey Jarvis** (default), **Alexa** or
  **Hey Mycroft** — and uses the same «هی هرمس» flow (raise window, new chat, start
  recording, «دستور تمام» to send). Models stay embedded in the binary; nothing leaves the
  laptop.
- **Read aloud — Mana voice (final answer only)**: with Settings → General → "Read the final
  answer aloud (Mana voice)" on, every final answer gets a small speaker button next to its
  copy button (only the last assistant message of each turn — never thinking rows, tool calls,
  intermediate messages or streaming text). Clicking it reads the answer sentence by sentence;
  clicking again (or the stop button) stops playback. The voice is the same hybrid pipeline the
  Najm portal uses on its services: Piper Persian voice `mana`, Persian G2P (`persian-text-to-ipa-byt5`
  by default) and `ipa_to_piper` mapping, speed 0.75, minimal diacritics — markdown, code fences
  and links are stripped before speaking. The engine runs as a lazily started line-JSON helper
  (`scripts/mana_tts.py`, embedded in the binary) on the portal backend's Python env
  (`/data/Codes/najm-portal/backend/.venv/bin/python`, override with `MANA_TTS_PY`) and reads
  the models already installed in that backend's `tts_models/` directory. The setting is off by
  default; turning it on first checks the models — if anything is missing, a hint appears with
  a "Download voice model (1.3 GB)" button that downloads the weights only when the user clicks
  it, then enables the feature. The helper warms up in the background when the setting is on,
  so the first sentence still takes several seconds on CPU (the byt5 grapheme-to-phoneme step).
- **Ask DeepSeek web from the composer**: a prompt that starts with `?` or `؟` (e.g.
  `? قیمت دلار امروز`) is not sent to Hermes — it goes to DeepSeek's web chat
  (`chat.deepseek.com`) opened inside the preview pane: the injected script types the question,
  submits it, waits for the answer and renders it as the Hermes reply. Each Hermes chat keeps its
  own DeepSeek conversation (path in `~/.cache/hermes-lite/ds_chats.json`); the first ask starts
  a fresh DeepSeek chat, later asks continue it. The Q/A pair is also appended to the Hermes
  session's `messages` in `state.db` (with the question as the chat title if it had none) so it
  stays in history; only one DeepSeek ask can be in flight at a time. Needs the DeepSeek login
  already present in the preview pane's browser profile.
- **Per-block copy button**: every fenced code block is wrapped with its own copy icon
  (appears on hover) that copies the code text — on top of the message-level copy button which
  copies the raw markdown.
- **Theme toggle button** in the title bar (moon/sun) switches light ↔ dark directly, without
  opening Settings.
- **Preview pane tabs**: the `+` button next to the file-browser icon opens a new web tab; tabs
  (web, project files) share the pane and are clickable.
- Sent and received images render inline: user bubbles show pasted/attached images as
  thumbnails (and `[Image attached at: …]` / `@image:\`…\`` history markers become images),
  assistant markdown `![alt](path|url)` images and `MEDIA:/path.png` lines load in place.
- Auto-scroll follows a running answer only while you are at the bottom; scrolling up
  stops it, scrolling back down resumes.
- Frameless window with its own title bar and rounded corners. On Wayland GTK3 has no
  xdg-decoration, so KWin always drew a server titlebar; the app forces GDK_BACKEND=x11
  (XWayland) where `set_decorated(false)` is honoured and an ARGB visual gives rounded corners.
- Below 760px the sidebar floats over the chat.
- Approvals (`session/request_permission`) render as inline Allow/Deny cards; stop button
  cancels the running turn (`session/cancel`).

## Desktop integration (Linux / KDE for now)

- **Global shortcuts** registered through KDE's KGlobalAccel (visible and editable in System
  Settings → Shortcuts → Hermes Lite). Defaults: `Meta+H` show/raise Hermes, `Ctrl+Alt+Space`
  open the launcher, `Meta+Shift+H` raise Hermes and start voice recording. They only work
  while hermes-lite is running.
- **Launcher** (KRunner-style overlay, also opened by Ctrl+K): searches desktop applications
  from XDG `.desktop` entries (localized names + the live GTK icon theme, so KDE and GNOME
  icons work), chat messages from `state.db`, files indexed by name from the folders set in
  Settings → Launcher, arithmetic expressions, URLs, `? web` searches, `> shell` commands,
  power actions and a final “Ask Hermes” row that opens a new chat with the last selected
  model and reasoning effort and sends the query. File rows have `Firefox`, `Chrome` and
  `Folder` actions; Enter opens the file with the default application. The file-name index
  lives in `~/.cache/hermes-lite/files.db` and is rebuilt in the background (atomically
  swapped) on startup and when the folder list changes.
- **Voice shortcut**: raises the window, opens a new chat and starts recording with the
  bundled tinyasr engine; saying «دستور تمام» / «تمام هرمس» — or pressing the shortcut again
  (or clicking the wave) — stops recording; the command phrase is cut and the text is sent.
- **Wake word**: the always-on offline listener described above runs inside the app process
  (no daemon); it only listens while hermes-lite is running and `config.wakeWord` is on.
- **Platform seams**: `src/platform.rs` holds the desktop/icon/shortcut hooks (Linux: XDG +
  GTK + KGlobalAccel via `gdbus`); Windows/macOS implementations go next to the `#[cfg]`
  branches.

## Requirements

- `hermes` on `PATH` (configured with a model/provider, as for the desktop app).
- `arecord` (alsa-utils) on `PATH` for voice commands.
- Build deps: `./scripts/install-deps.sh` (`libgtk-3-dev`, `libwebkit2gtk-4.1-dev`, …).
- Rust toolchain (`cargo`).

## Build & install

```bash
./scripts/install.sh      # cargo build --release + binary, icon, .desktop entry for the user
hermes-lite               # or: cargo run --release
```

The `.desktop` entry is `ac.najm.hermes-lite.desktop` with `Icon=hermes-lite`, so the taskbar
and app launcher use `assets/icon.svg` / `assets/icon.png`.

## Files

```
src/main.rs       GTK window, ACP child process pump, IPC (config, fonts, sessions, images, snapshots)
src/browser_db.rs SQLite browser store (history, bookmarks, site permissions) + importers/exporters
src/platform.rs   OS integration: XDG desktop apps, GTK icons, KGlobalAccel shortcuts, open-with
src/launcher.rs   Launcher search: app matching + SQLite file-name index over configured folders
assets/adblock-rules.json  bundled ad/tracker filter list for Hermes Browser
ui/index.html     layout: title bar, sidebar, chat card, composer, settings, resize handles
ui/app.css        Antigravity-like palette, layout, responsive drawer
ui/app.js         ACP client, rendering, model picker, attachments, titlebar/resize IPC
ui/markdown.js    markdown → HTML + small syntax highlighter
ui/preview.js     DOM engine for the preview pane (elements inventory, click/type/scroll)
docs/screenshots/ light/dark theme screenshots used in this README
scripts/preview_mcp.py  MCP stdio shim: desktop_preview / drive_preview -> unix socket
scripts/mana_tts.py     read-aloud helper daemon: portal TTS stack over line-JSON stdin/stdout
vendor/tinyasr/   embedded voice engine (tinyasr-cli, en-fa model, Silero VAD, GPL-3.0)
vendor/openwakeword/  openWakeWord ONNX models (mel + embedding + Hey Jarvis/Alexa/Hey Mycroft, Apache-2.0)
tests/check.js    node tests/check.js
```

## Notes / limits

- `shortcut: edit-tool diffs are computed from a before/after file snapshot; replayed history
  has no diff data, so old sessions only show tool rows without +/− chips.`
- Attached chats keep their DOM in memory; a turn that ran in another surface while the app
  was open is only picked up for not-yet-opened chats. Reopen the app to resync.
- A sudo/root password dialog is not available: Hermes's ACP bridge only forwards approvals
  and clarify questions (the sudo prompt is gateway-native), so sudo commands still need
  `SUDO_PASSWORD` in Hermes's `.env`.
- Turbo mode (Settings → General) answers Hermes approval requests with Allow once and declines
  clarify questions (same as Skip), so a turn runs to its end without waiting for clicks.
- Opening a session uses `session/load`; the same session is not reloaded when switching
  back within the app (its view is kept in memory).
- New files/dirs: config in `~/.config/hermes-lite/` (`config.json`, `userscripts.json`),
  browser state in `~/.local/share/hermes-lite/` (`browser.db`, `session.json`,
  `downloads.json`, `passwords.enc`, `thumbs/`), web-PDF cache in
  `~/.cache/hermes-lite/web-pdfs/`, ad-block store in `~/.cache/hermes-lite/adblock-store/`,
  preview bridge socket in `~/.cache/hermes-lite/preview.sock` (0600), installed MCP shim
  at `~/.local/share/hermes-lite/preview_mcp.py`, unpacked wake models in
  `~/.local/share/hermes-lite/tinyasr/`, unpacked read-aloud helper at
  `~/.cache/hermes-lite/mana_tts.py` and the Hermes-chat → DeepSeek-chat map at
  `~/.cache/hermes-lite/ds_chats.json`.
- Read-aloud needs the Najm portal backend checkout with its Python venv and TTS models
  (`tts_models/` under that backend); the path is fixed at
  `/data/Codes/najm-portal/backend` unless overridden with `MANA_TTS_PY` (interpreter) or the
  helper's own `MANA_TTS_BACKEND`. On CPU the byt5 G2P step takes a few seconds per sentence,
  so speech starts a few seconds after the click and streams sentence by sentence (the helper
  keeps the loaded model warm while the app runs). No model files are bundled or downloaded
  automatically.
- One preview pane per window, shared by all chats. Chats created before this feature only get
  the preview tools when they're attached while idle (the gateway rebinds editor MCP per session).
- `shortcut: the preview shim assumes the Hermes gateway (which spawns it) runs on the same
  machine as hermes-lite, since it reaches the pane over a local unix socket.`
- `shortcut: global shortcuts use KDE's KGlobalAccel via gdbus; GNOME needs the xdg portal
  GlobalShortcuts path and Windows/macOS need their own registrars.`
- `shortcut: the file index is a full rebuild on startup/config change, and name search is a
  LIKE scan; add an incremental watcher / FTS5 trigram if indexed trees grow past ~200k files.`
- Wake word matching is loose on purpose (tinyasr hears the phrase as هی هرمز / حرمس / حرمه /
  He harmes / Say Hermise …): the wake call token (هی/های/ای/hey/hay/he/say) plus a hermes-like
  name is required, so a bare «هرمس» never wakes it, and unusual pronunciations
  (e.g. «این حرمه») can be missed — tune the lists in `wake_call_and_name` / `wake_name` in
  `src/main.rs`. The end phrases are «دستور تمام» and «تمام هرمس» (fuzzy: تموم/تمامه, Latin
  dastoor tamam / tamam hermes, glued «دستورتمام»/«تمامهرمس»); only a trailing phrase is
  stripped, so speech after saying it stays in the text.
