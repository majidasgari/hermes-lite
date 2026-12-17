# hermes-lite

A lightweight, Antigravity-styled desktop chat client for [Hermes Agent](https://github.com/NousResearch/hermes-agent),
written in Rust. Linux only.

- Rust does only the plumbing (≈300 lines): spawns `hermes acp`, pipes JSON-RPC lines
  to/from the web UI, reads the session list from `state.db`, and serves settings, fonts,
  images and file snapshots.
- The whole UI is plain `index.html` + `app.css` + `app.js` + `markdown.js` embedded in the
  binary. No plugins, no framework, no build step — edit a file, `cargo build`, done.
- All agent features come from Hermes itself (`hermes acp --accept-hooks`): tools, skills,
  memory, MCP servers, models, approvals, session history.

## Features

- Sidebar conversation list (all Hermes sessions of the active profile) with a status dot:
  blue pulsing = working, green = active in the last hour, grey = older, red = last turn failed.
- Per-line automatic RTL/LTR: any line containing Persian/Arabic letters is laid out RTL and
  right-aligned; everything else (and all code) stays LTR.
- Adjustable UI font, code (monospace) font and font size, light/dark theme — stored in
  `~/.config/hermes-lite/config.json`.
- Syntax-coloured code (fences and inline, also inside "Thinking" blocks) in a configurable
  monospace font, for python, rust, js/ts, sh, json, sql, go, c-like, html/xml and css.
- Long chats open instantly from `state.db`: only the last 24 messages are read and rendered,
  scrolling to the top pulls older pages from SQLite. The ACP session is attached
  (`session/load`) only when you send a message or open the model menu.
- Copy button on every user and Hermes message (copies raw markdown for Hermes).
- Prompts sent while a turn is running are queued client-side and shown in a queued strip
  above the composer (with remove ×), then dispatched in order; Settings has a
  "Send immediately while replying (steer)" option that sends `/steer` to the live turn instead.
- Clarify questions (`elicitation/create`): modal with choice buttons, multi-select checkboxes
  or a free-text field; approvals (`session/request_permission`) show inline Allow/Deny cards.
- Desktop notifications (`notify-send`) when a reply finishes or a prompt needs input while
  the window is unfocused.
- Tool-call rows with status, collapsible output, and file-change chips (`path +N −M`).
- Background "Self-improvement review" summaries from Hermes show as a purple sparkle row.
- Model list is cached in `~/.cache/hermes-lite/models.json` (primed in the background from
  Hermes' local inventory when missing/stale) so the picker opens instantly; the provider
  name is muted in both the composer label and the picker.
- Chats open instantly from `state.db` and attach in the background (no transcript replay);
  a turn streaming in another surface shows live in the DB-rendered view.
- Needs `patches/hermes-acp-bridge.patch` applied to `~/.hermes/hermes-agent` (forwards
  `review.summary` as `_meta.hermes=review`, honours `session/load` `_meta.hermesLite.skipReplay`,
  skips the ~4.7 s model discovery for hermes-lite sessions).
- Model picker (uses Hermes's authenticated provider inventory via ACP `session/set_model`).
- Image attachments: `+` opens a multi-select file picker, `Ctrl+V` pastes an image from the
  clipboard; both insert `@name` at the cursor and send ACP image blocks.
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

## Requirements

- `hermes` on `PATH` (configured with a model/provider, as for the desktop app).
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
ui/index.html     layout: title bar, sidebar, chat card, composer, settings, resize handles
ui/app.css        Antigravity-like palette, layout, responsive drawer
ui/app.js         ACP client, rendering, model picker, attachments, titlebar/resize IPC
ui/markdown.js    markdown → HTML + small syntax highlighter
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
- Opening a session uses `session/load`; the same session is not reloaded when switching
  back within the app (its view is kept in memory).
- New files/dirs: config in `~/.config/hermes-lite/`, icon cache in `~/.local/share/hermes-lite/`.
