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
HANDSHAKE_VERSIONS = ("2024-11-05", "2025-03-26", "2025-06-18", "2025-11-25")


def bridge(method, params=None, timeout=60):
    s = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    s.settimeout(timeout)
    try:
        s.connect(SOCK)
    except OSError as exc:
        raise RuntimeError(
            "hermes-lite preview pane is not running (no bridge socket at %s)" % SOCK) from exc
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


def normalize_target(raw):
    v = (raw or "").strip().strip("`").strip()
    if not v:
        return ""
    low = v.lower()
    if low.startswith(("http://", "https://", "file://")):
        return v
    if v.startswith(("/", "./", "../", "~")):
        return "file://" + os.path.abspath(os.path.expanduser(v))
    if v.startswith("localhost") or v.startswith("127.0.0.1") or v.startswith("0.0.0.0"):
        return "http://" + v
    if "." in v.split("/")[0] and " " not in v:
        return "https://" + v
    if os.path.exists(v):
        return "file://" + os.path.abspath(v)
    return v


PREVIEW_TOOL = {
    "name": "desktop_preview",
    "description": (
        "Hermes Browser (هرمس براوزر) — control hermes-lite's tabbed, multi-session in-app browser beside the chat. "
        "Sessions (سشن‌ها) are named, color-coded workspaces — each session holds its own set of tabs and tab groups "
        "(like 'Social Media', 'AI Research', 'Camera Shopping', or one session per project). "
        "PROACTIVELY use sessions to keep the user's browsing tidy: when starting work on a distinct project, "
        "research topic, shopping comparison, or site workflow, check action='sessions', then create/switch to a "
        "dedicated named color-coded session (via new_session or by passing session='...' and color='...' directly "
        "to open/new_tab — which auto-creates and switches to that session in one call). "
        "Tabs keep their own page/state; one tab is active per session. "
        "open: show a URL in the active tab (or a new tab with new_tab=true); bare domains, "
        "localhost dev servers and file paths are fine. Pass session='<name>' (and optional color) to open it in that session. "
        "new_tab: open a fresh tab (optional url, session, color, container, private). "
        "sessions: list all open sessions with id, name, color, tab_count, project_id, and active flag. "
        "new_session: create (or reuse) a named color-coded session (name, optional color, optional url, switch=true). "
        "switch_session: switch the browser to an existing session (session: name or id). "
        "rename_session: rename or recolor a session (optional session, default active; name, color). "
        "delete_session: delete a session and close its tabs (session: name or id; cannot delete the last session). "
        "move_tab: move a tab (default active) into another session (session: name or id). "
        "containers keep separate cookies/logins; use action='containers' to list them; tabs report their container. "
        "private=true (open/new_tab): open a private tab — ephemeral, its own isolated session, nothing saved to disk. "
        "tabs: list tabs (active session by default; pass all_sessions=true or session='<name|id>' to inspect other sessions). "
        "switch_tab: make tab <tab> active (auto-switches to its session). close_tab: close tab <tab>. "
        "close: hide the pane (tabs and sessions stay alive and reopen with the same content). "
        "read: what a tab (default: active) currently shows — {kind,url,title,text,start,end,total_chars}; "
        "text is the rendered page's visible text, paged with start/count (char offsets). "
        "Use drive_preview to click/type/scroll/take screenshots; pass tab to target any tab. "
        "read: what a tab currently shows; pass tab to target any tab. "
        "html: the page's HTML (or an element's outerHTML with selector), truncated to max. "
        "links: visible <a href> links ({text, href}). "
        "eval: run js in the page and return its JSON-serialized result. "
        "wait: poll until a selector is visible or text appears (timeoutMs). "
        "zoom: set the tab zoom (value 0.25..5 or dir 1/-1/0). "
        "find: search in page (query, next, or close). "
        "reader: toggle reader mode. translate: translate the page (lang) or restore (off=true). "
        "bookmarks: op=list|add|remove. history: search browsing history (query, limit). "
        "downloads: list download entries. tab_action: op=pin|unpin|mute|unmute|duplicate. "
        "Every action marks the target page as 'in the agent's hands' (a badge in the address bar)."
    ),
    "inputSchema": {
        "type": "object",
        "properties": {
            "action": {
                "type": "string",
                "enum": [
                    "open", "close", "read", "tabs", "containers",
                    "new_tab", "switch_tab", "close_tab",
                    "sessions", "new_session", "switch_session", "rename_session", "delete_session", "move_tab",
                    "html", "links", "eval", "wait", "zoom", "find", "reader", "translate",
                    "bookmarks", "history", "downloads", "tab_action",
                ],
            },
            "url": {"type": "string", "description": "open/new_tab/new_session: the target URL or file path."},
            "label": {"type": "string", "description": "open: optional tab label."},
            "new_tab": {"type": "boolean", "description": "open: open the url in a new tab instead of the active one."},
            "private": {"type": "boolean", "description": "open/new_tab: open as a private tab (ephemeral, isolated per tab, nothing saved to disk)."},
            "container": {"type": "string", "description": "open/new_tab: container name or id (see action='containers'); with open, a container opens the url in a new tab inside it. Omitted = no container."},
            "session": {"type": "string", "description": "Session name or numeric id (e.g. 'خرید دوربین', 'AI Research', 'default', or '2'). On open/new_tab, auto-creates the named session if it does not exist and switches to it."},
            "name": {"type": "string", "description": "new_session/rename_session: session display name (max 40 chars)."},
            "color": {
                "type": "string",
                "enum": ["blue", "purple", "pink", "red", "orange", "yellow", "green", "teal"],
                "description": "new_session/rename_session/open/new_tab: session accent color (auto-picked if omitted).",
            },
            "switch": {"type": "boolean", "description": "new_session: switch to the new session immediately (default true)."},
            "reuse": {"type": "boolean", "description": "new_session: if a session with this name already exists, reuse and switch to it instead of failing (default true)."},
            "all_sessions": {"type": "boolean", "description": "tabs: list tabs across all open sessions instead of only the active session."},
            "tab": {"type": "integer", "description": "read/switch_tab/close_tab/move_tab: tab id from action='tabs' (default: active tab)."},
            "start": {"type": "integer", "description": "read: 0-indexed char offset."},
            "count": {"type": "integer", "description": "read: chars to return."},
            "selector": {"type": "string", "description": "html: CSS selector to return one element's outerHTML instead of the whole page. wait: element to wait for."},
            "max": {"type": "integer", "description": "html: max characters of HTML (default 200000). links: max links (default 200)."},
            "js": {"type": "string", "description": "eval: JavaScript to evaluate in the page."},
            "value": {"type": "number", "description": "zoom: zoom factor (0.25..5)."},
            "dir": {"type": "integer", "description": "zoom: 1 zoom in, -1 zoom out, 0 reset."},
            "query": {"type": "string", "description": "find: search text. history: search query."},
            "next": {"type": "boolean", "description": "find: step to the next/previous match."},
            "close": {"type": "boolean", "description": "find: close the search."},
            "lang": {"type": "string", "description": "translate: target language (default: app language)."},
            "off": {"type": "boolean", "description": "translate: restore the original page."},
            "op": {"type": "string", "description": "bookmarks: list|add|remove. tab_action: pin|unpin|mute|unmute|duplicate."},
            "url": {"type": "string", "description": "bookmarks add/remove: the URL to bookmark (default: the target tab's URL)."},
            "text": {"type": "string", "description": "wait: wait until this text appears in the page body."},
            "timeoutMs": {"type": "integer", "description": "wait: how long to poll before failing (default 10000)."},
            "limit": {"type": "integer", "description": "history: max entries (default 20)."},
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
        "back, forward, reload, screenshot (returns the pane image), locate (element center in "
        "CSS px, {x,y}), wait (poll until selector/text appears). "
        "Click is a real (trusted) mouse click; pages that ignore synthetic clicks (e.g. WhatsApp "
        "Web) still respond. DOM only — there is no script/eval action here; use "
        "desktop_preview action=eval for JavaScript. Page text only: desktop_preview action=read."
    ),
    "inputSchema": {
        "type": "object",
        "properties": {
            "action": {
                "type": "string",
                "enum": ["elements", "click", "hover", "type", "press", "scroll",
                         "back", "forward", "reload", "screenshot", "locate", "wait"],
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
            "timeoutMs": {"type": "integer", "description": "wait: how long to poll before failing (default 10000)."},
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
            if args.get("session") is not None and str(args.get("session")).strip():
                params["session"] = str(args["session"]).strip()
            if args.get("color"):
                params["color"] = str(args["color"]).strip()
            r = bridge("open", params)
        elif action == "new_tab":
            params = {"url": normalize_target(args.get("url") or ""), "private": bool(args.get("private"))}
            if args.get("container"):
                params["container"] = str(args["container"])
            if args.get("session") is not None and str(args.get("session")).strip():
                params["session"] = str(args["session"]).strip()
            if args.get("color"):
                params["color"] = str(args["color"]).strip()
            r = bridge("new_tab", params)
        elif action == "sessions":
            r = bridge("sessions", {})
        elif action == "new_session":
            name = (args.get("name") or args.get("session") or "").strip()
            if not name:
                return text_content({"success": False, "error": "new_session needs name"}), True
            params = {
                "name": name,
                "switch": True if args.get("switch") is None else bool(args.get("switch")),
                "reuse": True if args.get("reuse") is None else bool(args.get("reuse")),
            }
            if args.get("color"):
                params["color"] = str(args["color"]).strip()
            if args.get("url"):
                params["url"] = normalize_target(args.get("url") or "")
            r = bridge("new_session", params)
        elif action == "switch_session":
            sess = str(args.get("session") or args.get("name") or "").strip()
            if not sess:
                return text_content({"success": False, "error": "switch_session needs session (name or id from action='sessions')"}), True
            r = bridge("switch_session", {"session": sess})
        elif action == "rename_session":
            params = {}
            sess = str(args.get("session") or "").strip()
            if sess:
                params["session"] = sess
            if args.get("name") is not None and str(args.get("name")).strip():
                params["name"] = str(args.get("name")).strip()
            if args.get("color"):
                params["color"] = str(args["color"]).strip()
            if not params.get("name") and not params.get("color"):
                return text_content({"success": False, "error": "rename_session needs name and/or color"}), True
            r = bridge("rename_session", params)
        elif action == "delete_session":
            sess = str(args.get("session") or args.get("name") or "").strip()
            if not sess:
                return text_content({"success": False, "error": "delete_session needs session (name or id from action='sessions')"}), True
            r = bridge("delete_session", {"session": sess})
        elif action == "move_tab":
            sess = str(args.get("session") or args.get("name") or "").strip()
            if not sess:
                return text_content({"success": False, "error": "move_tab needs session (name or id from action='sessions')"}), True
            params = {"session": sess}
            if tab is not None:
                params["tab"] = tab
            r = bridge("move_tab", params)
        elif action == "containers":
            r = bridge("containers", {})
        elif action == "close":
            r = bridge("close", {})
        elif action == "tabs":
            params = {}
            if args.get("all_sessions"):
                params["all_sessions"] = True
            if args.get("session") is not None and str(args.get("session")).strip():
                params["session"] = str(args["session"]).strip()
            r = bridge("tabs", params)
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
        elif action == "html":
            params = {"tab": tab}
            if args.get("selector"):
                params["selector"] = str(args["selector"])
            if args.get("max") is not None:
                params["max"] = int(args["max"])
            r = bridge("html", params)
        elif action == "links":
            params = {"tab": tab}
            if args.get("max") is not None:
                params["max"] = int(args["max"])
            r = bridge("links", params)
        elif action == "eval":
            if not (args.get("js") or "").strip():
                return text_content({"success": False, "error": "eval needs a 'js' string"}), True
            r = bridge("eval", {"js": str(args["js"]), "tab": tab})
        elif action == "wait":
            params = {"tab": tab}
            if args.get("selector"):
                params["selector"] = str(args["selector"])
            if args.get("text") is not None:
                params["text"] = str(args["text"])
            if args.get("timeoutMs") is not None:
                params["timeoutMs"] = int(args["timeoutMs"])
            r = bridge("wait", params)
        elif action == "zoom":
            params = {"tab": tab}
            if args.get("value") is not None:
                params["value"] = float(args["value"])
            elif args.get("dir") is not None:
                params["dir"] = int(args["dir"])
            r = bridge("zoom", params)
        elif action == "find":
            params = {"tab": tab}
            if args.get("query") is not None:
                params["query"] = str(args["query"])
            if args.get("next") is not None:
                params["next"] = bool(args["next"])
            if args.get("close") is not None:
                params["close"] = bool(args["close"])
            r = bridge("find", params)
        elif action == "reader":
            r = bridge("reader", {"tab": tab})
        elif action == "translate":
            params = {"tab": tab}
            if args.get("lang"):
                params["lang"] = str(args["lang"])
            if args.get("off") is not None:
                params["off"] = bool(args["off"])
            r = bridge("translate", params)
        elif action == "bookmarks":
            params = {"op": str(args.get("op") or "list"), "tab": tab}
            if args.get("url"):
                params["url"] = str(args["url"])
            r = bridge("bookmarks", params)
        elif action == "history":
            params = {}
            if args.get("query"):
                params["query"] = str(args["query"])
            if args.get("limit") is not None:
                params["limit"] = int(args["limit"])
            r = bridge("history", params)
        elif action == "downloads":
            r = bridge("downloads", {})
        elif action == "tab_action":
            op = str(args.get("op") or "")
            if not op:
                return text_content({"success": False, "error": "tab_action needs op=pin|unpin|mute|unmute|duplicate"}), True
            r = bridge("tab_action", {"op": op, "tab": tab})
        else:
            return text_content({"success": False, "error": "action must be one of: open, close, read, tabs, containers, new_tab, switch_tab, close_tab, sessions, new_session, switch_session, rename_session, delete_session, move_tab, html, links, eval, wait, zoom, find, reader, translate, bookmarks, history, downloads, tab_action"}), True
    elif name == "drive_preview":
        action = (args.get("action") or "").strip().lower()
        tab = args.get("tab")
        if action in ("click", "hover", "type", "press", "locate") and not (args.get("ref") or args.get("selector")):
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
        if action == "wait":
            params = {"tab": tab}
            if args.get("selector"):
                params["selector"] = str(args["selector"])
            if args.get("text") is not None:
                params["text"] = str(args["text"])
            if args.get("timeoutMs") is not None:
                params["timeoutMs"] = int(args["timeoutMs"])
            r = bridge("wait", params)
        elif action in ("elements", "click", "hover", "type", "press", "scroll", "back", "forward", "reload", "locate"):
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
