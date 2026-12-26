#!/usr/bin/env python3
"""MCP stdio shim for hermes-lite's preview pane (the in-app browser).

hermes-lite passes this server to `hermes acp` in session/new mcpServers, so the
agent gets desktop_preview / drive_preview in every hermes-lite chat. Each call
is forwarded over a unix socket to the running hermes-lite window, which drives
the preview WebKit view (Rust owns the browser, this file only translates).
"""
import json
import os
import socket
import sys

SOCK = os.environ.get("HERMES_LITE_PREVIEW_SOCK") or os.path.expanduser("~/.cache/hermes-lite/preview.sock")
# Windows builds of hermes-lite serve the bridge on a localhost TCP port and write it here.
PORT_FILE = os.environ.get("HERMES_LITE_PREVIEW_PORT_FILE") or ""
HANDSHAKE_VERSIONS = ("2024-11-05", "2025-03-26", "2025-06-18", "2025-11-25")


def _bridge_target():
    """("tcp", port) when a port file exists (hermes-lite on Windows), else ("unix", path)."""
    if PORT_FILE:
        try:
            with open(PORT_FILE, "r", encoding="utf-8") as fh:
                return ("tcp", int(fh.read().strip()))
        except (OSError, ValueError):
            pass
    if os.name == "nt":
        raise RuntimeError(
            "hermes-lite preview pane is not running (no bridge port file at %s)" % PORT_FILE)
    return ("unix", SOCK)


def bridge(method, params=None, timeout=60):
    kind, target = _bridge_target()
    if kind == "tcp":
        s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        where = "127.0.0.1:%d" % target
    else:
        s = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        where = target
    s.settimeout(timeout)
    try:
        s.connect(("127.0.0.1", target) if kind == "tcp" else target)
    except OSError as exc:
        raise RuntimeError(
            "hermes-lite preview pane is not running (no bridge at %s)" % where) from exc
    s.sendall((json.dumps({"method": method, "params": params or {}}) + "\n").encode())
    buf = b""
    while not buf.endswith(b"\n"):
        chunk = s.recv(1 << 20)
        if not chunk:
            break
        buf += chunk
    s.close()
    if not buf.strip():
        raise RuntimeError("hermes-lite closed the preview bridge without an answer")
    return json.loads(buf.decode())


def file_url(path):
    import pathlib
    try:
        return pathlib.Path(os.path.abspath(path)).as_uri()
    except ValueError:
        return "file://" + os.path.abspath(path).replace("\\", "/")


def normalize_target(raw):
    v = (raw or "").strip().strip("`").strip()
    if not v:
        return ""
    low = v.lower()
    if low.startswith(("http://", "https://", "file://")):
        return v
    if v.startswith(("/", "./", "../", "~")):
        return file_url(os.path.expanduser(v))
    if v.startswith("localhost") or v.startswith("127.0.0.1") or v.startswith("0.0.0.0"):
        return "http://" + v
    if "." in v.split("/")[0] and " " not in v:
        return "https://" + v
    if os.path.exists(v):
        return file_url(v)
    return v


PREVIEW_TOOL = {
    "name": "desktop_preview",
    "description": (
        "Hermes Browser (هرمس براوزر) — control hermes-lite's tabbed in-app browser beside the chat. "
        "Tabs keep their own page/state; one is active at a time. "
        "open: show a URL in the active tab (or a new tab with new_tab=true); bare domains, "
        "localhost dev servers and file paths are fine. "
        "new_tab: open a fresh tab (optional url; blank tab otherwise). "
        "containers keep separate cookies/logins; use action='containers' to list them; tabs report their container. "
        "private=true (open/new_tab): open a private tab — ephemeral, its own isolated session, nothing saved to disk. "
        "tabs: list every tab with its id, url, title and which one is active. "
        "switch_tab: make tab <tab> active. close_tab: close tab <tab>. "
        "close: hide the pane (tabs stay alive and reopen with the same content). "
        "read: what a tab (default: active) currently shows — {kind,url,title,text,start,end,total_chars}; "
        "text is the rendered page's visible text, paged with start/count (char offsets). "
        "Use drive_preview to click/type/scroll/take screenshots/run JS; pass tab to target any tab."
    ),
    "inputSchema": {
        "type": "object",
        "properties": {
            "action": {"type": "string", "enum": ["open", "close", "read", "tabs", "containers", "new_tab", "switch_tab", "close_tab"]},
            "url": {"type": "string", "description": "open/new_tab: the target URL or file path."},
            "label": {"type": "string", "description": "open: optional tab label."},
            "new_tab": {"type": "boolean", "description": "open: open the url in a new tab instead of the active one."},
            "private": {"type": "boolean", "description": "open/new_tab: open as a private tab (ephemeral, isolated per tab, nothing saved to disk)."},
            "container": {"type": "string", "description": "open/new_tab: container name or id (see action='containers'); with open, a container opens the url in a new tab inside it. Omitted = no container."},
            "tab": {"type": "integer", "description": "read/switch_tab/close_tab: tab id from action='tabs' (default: active tab)."},
            "start": {"type": "integer", "description": "read: 0-indexed char offset."},
            "count": {"type": "integer", "description": "read: chars to return."},
        },
        "required": ["action"],
    },
}

DRIVE_TOOL = {
    "name": "drive_preview",
    "description": (
        "Interact with Hermes Browser (هرمس براوزر) — the page desktop_preview opens: "
        "log in, fill forms, click through flows, read the DOM. "
        "ALWAYS start with action='elements' — it inventories clickable/typable things as refs "
        "('btn-3') with role/label/value; act by ref, not guessed selectors. Refs die on "
        "navigation (you'll be told they're stale — call elements again). "
        "Actions: elements, click, hover, type (submit=true also presses Enter), press, scroll, "
        "back, forward, reload, screenshot (returns the pane image). "
        "DOM only — there is no script/eval action, so a page's cookies and sessions are not "
        "reachable through this tool. Page text only: desktop_preview action=read."
    ),
    "inputSchema": {
        "type": "object",
        "properties": {
            "action": {
                "type": "string",
                "enum": ["elements", "click", "hover", "type", "press", "scroll",
                         "back", "forward", "reload", "screenshot"],
                "description": "Start with 'elements'.",
            },
            "ref": {"type": "string", "description": "Element ref from an earlier elements call."},
            "selector": {"type": "string", "description": "CSS selector fallback. Prefer ref."},
            "text": {"type": "string", "description": "type: the text to enter."},
            "submit": {"type": "boolean", "description": "type: press Enter + submit the form after."},
            "key": {"type": "string", "description": "press: key name ('Enter', 'Escape', 'ArrowDown')."},
            "amount": {"type": "integer", "description": "scroll: pixels (negative = up)."},
            "to": {"type": "string", "enum": ["top", "bottom"], "description": "scroll: jump to top/bottom."},
            "max": {"type": "integer", "description": "elements: cap the inventory."},
            "full": {"type": "boolean", "description": "screenshot: capture the full document."},
            "tab": {"type": "integer", "description": "Which preview tab to act on (id from desktop_preview action='tabs'); default: the active tab."},
        },
        "required": ["action"],
    },
}

TOOLS = [PREVIEW_TOOL, DRIVE_TOOL]


def text_content(payload):
    return [{"type": "text", "text": json.dumps(payload, ensure_ascii=False)}]


def call_tool(name, args):
    """-> (content blocks, is_error)"""
    if name == "desktop_preview":
        action = (args.get("action") or "").strip()
        tab = args.get("tab")
        if action == "open":
            url = normalize_target(args.get("url") or "")
            if not url:
                return text_content({"success": False, "error": "url is required"}), True
            params = {"url": url, "label": (args.get("label") or "").strip(),
                      "new_tab": bool(args.get("new_tab")), "private": bool(args.get("private"))}
            if args.get("container"):
                params["container"] = str(args["container"])
            r = bridge("open", params)
        elif action == "new_tab":
            params = {"url": normalize_target(args.get("url") or ""), "private": bool(args.get("private"))}
            if args.get("container"):
                params["container"] = str(args["container"])
            r = bridge("new_tab", params)
        elif action == "containers":
            r = bridge("containers", {})
        elif action == "close":
            r = bridge("close", {})
        elif action == "tabs":
            r = bridge("tabs", {})
        elif action == "switch_tab":
            if tab is None:
                return text_content({"success": False, "error": "switch_tab needs tab (id from action='tabs')"}), True
            r = bridge("select_tab", {"tab": tab})
        elif action == "close_tab":
            if tab is None:
                return text_content({"success": False, "error": "close_tab needs tab (id from action='tabs')"}), True
            r = bridge("close_tab", {"tab": tab})
        elif action == "read":
            r = bridge("read", {"start": args.get("start"), "count": args.get("count"), "tab": tab})
        else:
            return text_content({"success": False, "error": "action must be one of: open, close, read, tabs, containers, new_tab, switch_tab, close_tab"}), True
    elif name == "drive_preview":
        action = (args.get("action") or "").strip().lower()
        tab = args.get("tab")
        if action in ("click", "hover", "type", "press") and not (args.get("ref") or args.get("selector")):
            return text_content({"success": False,
                                 "error": "%s needs a ref from action='elements' or a CSS selector" % action}), True
        if action == "type" and args.get("text") is None:
            return text_content({"success": False, "error": "type needs the text to enter"}), True
        if action == "press" and not args.get("key"):
            return text_content({"success": False, "error": "press needs a key, e.g. 'Enter'"}), True
        if action == "screenshot":
            r = bridge("screenshot", {"full": bool(args.get("full")), "tab": tab})
            if not r.get("ok"):
                return text_content({"success": False, "error": r.get("error", "screenshot failed")}), True
            res = r.get("result") or {}
            meta = {k: res[k] for k in ("url", "title", "width", "height") if k in res}
            meta["success"] = True
            blocks = [{"type": "image", "data": res.get("png", ""), "mimeType": "image/png"},
                      {"type": "text", "text": json.dumps(meta, ensure_ascii=False)}]
            return blocks, False
        if action in ("elements", "click", "hover", "type", "press", "scroll", "back", "forward", "reload"):
            payload = {"action": action}
            for key in ("ref", "selector", "text", "submit", "key", "amount", "to", "max"):
                if args.get(key) is not None:
                    payload[key] = args[key]
            if tab is not None:
                payload["tab"] = tab
            r = bridge("act", payload)
        else:
            return text_content({"success": False, "error": "unknown drive_preview action: %s" % action}), True
    else:
        return text_content({"success": False, "error": "unknown tool: %s" % name}), True

    if not r.get("ok"):
        return text_content({"success": False, "error": r.get("error", "bridge error")}), True
    return text_content(r.get("result")), False


def send(obj):
    sys.stdout.write(json.dumps(obj, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def handle(msg):
    method = msg.get("method")
    mid = msg.get("id")
    if mid is None:
        return  # notification (initialized, cancelled, ...)
    if method == "initialize":
        params = msg.get("params") or {}
        ver = params.get("protocolVersion")
        if ver not in HANDSHAKE_VERSIONS:
            ver = "2025-11-25"
        send({"jsonrpc": "2.0", "id": mid, "result": {
            "protocolVersion": ver,
            "capabilities": {"tools": {}},
            "serverInfo": {"name": "hermes-lite-preview", "version": "0.1"},
        }})
    elif method == "ping":
        send({"jsonrpc": "2.0", "id": mid, "result": {}})
    elif method == "tools/list":
        send({"jsonrpc": "2.0", "id": mid, "result": {"tools": TOOLS}})
    elif method == "tools/call":
        params = msg.get("params") or {}
        try:
            content, is_error = call_tool(params.get("name"), params.get("arguments") or {})
        except Exception as exc:  # noqa: BLE001 - the agent needs the message, not a traceback
            content, is_error = text_content({"success": False, "error": str(exc)}), True
        send({"jsonrpc": "2.0", "id": mid, "result": {"content": content, "isError": is_error}})
    else:
        # Notifications we don't care about, and unknown probes (server/discover falls
        # back to the legacy initialize handshake on a -32601).
        send({"jsonrpc": "2.0", "id": mid,
              "error": {"code": -32601, "message": "Method not found: %s" % method}})


def main():
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            msg = json.loads(line)
        except ValueError:
            continue
        if isinstance(msg, dict):
            handle(msg)


if __name__ == "__main__":
    main()
