#!/usr/bin/env python3
"""Build a self-contained hermes-lite UI page for headless-Chrome probes.

The app embeds ui/* into one HTML string at build time (src/main.rs `include_str!` +
`.replace("/*__CSS__*/", ...)`); a `file://` <link> to app.css paints white in headless
Chrome, so the CSS must be INLINED exactly like the binary does it.

Usage:
    python3 inlined_page.py --out /tmp/p.html [--detached] [--no-ipc-stub] [--repo /data/Codes/hermes-lite]

--detached           body gets data-window="browser" (the undocked Hermes Browser window)
--no-ipc-stub        skip the window.ipc stub (when a test injects its own before app.js)

The IPC stub records every message in window.__sent so assertions can read what the page sent
(pv_chrome_h, pv_panel_ctx, git_changes, ...).
Then in the page: `window.__boot({config:{lang:'fa'}, browserWindow:true, osTheme:'light'})`,
`window.__previewState({open:true, undocked:true, width:600, tabs:[...]})` and read
`getComputedStyle(...)`, rects and `window.__sent`.
"""
import argparse
import pathlib

FILES = [
    ("/*__CSS__*/", "ui/app.css"),
    ("/*__COLOR__*/", "ui/session-color.js"),
    ("/*__MD__*/", "ui/markdown.js"),
    ("/*__PURE__*/", "ui/pure-icons.js"),
    ("/*__APP__*/", "ui/app.js"),
]
STUB = (
    '<script>window.ipc={postMessage:function(m){'
    '(window.__sent=window.__sent||[]).push(m);}};</script>'
)


def build(repo: pathlib.Path, detached: bool, ipc_stub: bool) -> str:
    html = (repo / "ui/index.html").read_text(encoding="utf-8")
    for marker, rel in FILES:
        html = html.replace(marker, (repo / rel).read_text(encoding="utf-8"))
    body = '<body data-theme="light" data-window="browser">' if detached else '<body data-theme="light">'
    if detached:
        html = html.replace('<body data-theme="light">', body, 1)
    if ipc_stub:
        html = html.replace(body, body + STUB, 1)
    return html


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--repo", default="/data/Codes/hermes-lite")
    ap.add_argument("--out", required=True)
    ap.add_argument("--detached", action="store_true")
    ap.add_argument("--no-ipc-stub", action="store_true")
    a = ap.parse_args()
    out = pathlib.Path(a.out)
    out.write_text(build(pathlib.Path(a.repo), a.detached, not a.no_ipc_stub), encoding="utf-8")
    print(out)


if __name__ == "__main__":
    main()
