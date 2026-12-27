#!/usr/bin/env python3
"""Acceptance probe for the RTL composer caret bug (WebKitGTK textarea).

Runs the REAL UI (ui/index.html + app.css + app.js inlined, like the binary) in
WebKitGTK (MiniBrowser under Xvfb + xfwm4 so the caret blinks) and measures WHERE
the caret is painted for a text position, comparing it with the char position
measured by a mirror Range (same computed styles).

Usage:
    /usr/bin/python3 tests/caret_probe/verify_caret.py

Exit code 0 = every assertion passed. Prints one PASS/FAIL line each.
"""
import base64, io, json, os, pathlib, shutil, signal, socket, subprocess, sys, tempfile, time, urllib.request
import numpy as np
from PIL import Image

REPO = pathlib.Path(__file__).resolve().parents[2]
PORT = int(os.environ.get("CARET_PROBE_PORT", "4490"))
BASE = f"http://127.0.0.1:{PORT}"
TMP = tempfile.mkdtemp(prefix="caret_probe_")
PAGE = pathlib.Path(TMP) / "app_inlined.html"


def port_in_use(port):
    """True when something is already listening on the probe port."""
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.settimeout(0.3)
        try:
            s.connect(("127.0.0.1", port))
            return True
        except OSError:
            return False


def stop_process_group(proc):
    """Stop only the browser tree this probe started (xvfb-run + driver + MiniBrowser + xfwm4)."""
    try:
        os.killpg(proc.pid, signal.SIGTERM)
    except ProcessLookupError:
        pass
    try:
        proc.wait(timeout=5)
    except Exception:
        try:
            os.killpg(proc.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
        try:
            proc.wait(timeout=5)
        except Exception:
            pass
    try:
        os.killpg(proc.pid, signal.SIGKILL)
    except ProcessLookupError:
        pass


def build_page():
    """Inline ui/* the way src/main.rs include_str! does it."""
    html = (REPO / "ui/index.html").read_text(encoding="utf-8")
    for marker, rel in [("/*__CSS__*/", "ui/app.css"), ("/*__COLOR__*/", "ui/session-color.js"),
                        ("/*__MD__*/", "ui/markdown.js"), ("/*__PURE__*/", "ui/pure-icons.js"),
                        ("/*__APP__*/", "ui/app.js")]:
        html = html.replace(marker, (REPO / rel).read_text(encoding="utf-8"))
    body = '<body data-theme="light">'
    stub = ('<script>window.ipc={postMessage:function(m){'
            '(window.__sent=window.__sent||[]).push(m);}};</script>')
    html = html.replace(body, body + stub, 1)
    PAGE.write_text(html, encoding="utf-8")


def req(method, path, body=None):
    data = json.dumps(body).encode() if body is not None else None
    r = urllib.request.Request(BASE + path, data=data, method=method,
                               headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(r, timeout=30) as f:
        return json.loads(f.read().decode())


def js(sid, script, args=None):
    return req("POST", f"/session/{sid}/execute/sync", {"script": script, "args": args or []}).get("value")


def grab(sid):
    png = base64.b64decode(req("GET", f"/session/{sid}/screenshot")["value"])
    return np.asarray(Image.open(io.BytesIO(png)).convert("L")).astype(int)


HELPERS = r"""
window.__setText = (v) => {
  const ta = document.getElementById('input');
  ta.focus();
  ta.value = v;
  ta.selectionStart = ta.selectionEnd = v.length;
  ta.dispatchEvent(new Event('input', { bubbles: true }));
  return ta.value.length;
};
window.__clearText = () => {
  const ta = document.getElementById('input');
  ta.value = '';
  ta.dispatchEvent(new Event('input', { bubbles: true }));
  return ta.className;
};
window.__state = () => {
  const ta = document.getElementById('input');
  const cs = getComputedStyle(ta);
  const r = ta.getBoundingClientRect();
  return { dir: ta.dir, ubid: cs.unicodeBidi, align: cs.textAlign, cls: ta.className,
           plain: ta.classList.contains('bidi-plain'), right: ta.classList.contains('bidi-right'),
           rect: [r.left, r.top, r.width, r.height], s: ta.selectionStart, e: ta.selectionEnd,
           padTop: parseFloat(cs.paddingTop), lineHeight: parseFloat(cs.lineHeight),
           padLeft: parseFloat(cs.paddingLeft), padRight: parseFloat(cs.paddingRight),
           borderRight: parseFloat(cs.borderRightWidth), borderLeft: parseFloat(cs.borderLeftWidth) };
};
// Where should the caret for offset `off` be painted? Uses a mirror div with the textarea's
// own computed styles (font/width/padding/direction/unicode-bidi/text-align) + a Range.
window.__expectedX = (off) => {
  const ta = document.getElementById('input');
  const cs = getComputedStyle(ta);
  const val = ta.value;
  const RTL = /[\p{Script=Arabic}\p{Script=Hebrew}]/u, L = /\p{L}/u;
  // paragraph around off
  let ps = off; while (ps > 0 && val[ps - 1] !== '\n') ps--;
  let pe = off; while (pe < val.length && val[pe] !== '\n') pe++;
  const para = val.slice(ps, pe);
  const m = para.match(L);
  // plaintext takes each paragraph's direction from its first strong char; isolate keeps the
  // element's base direction for every paragraph.
  const paraDir = cs.unicodeBidi === 'plaintext'
    ? (m ? (RTL.test(m[0]) ? 'rtl' : 'ltr') : cs.direction)
    : cs.direction;
  let mi = document.getElementById('__mirror');
  if (!mi) { mi = document.createElement('div'); mi.id = '__mirror'; document.body.appendChild(mi); }
  const r = ta.getBoundingClientRect();
  mi.style.cssText = 'position:fixed;left:' + r.left + 'px;top:' + r.top + 'px;' +
    'width:' + ta.clientWidth + 'px;box-sizing:border-box;margin:0;' +
    'font-family:' + cs.fontFamily + ';font-size:' + cs.fontSize + ';line-height:' + cs.lineHeight + ';' +
    'letter-spacing:' + cs.letterSpacing + ';word-spacing:' + cs.wordSpacing + ';' +
    'padding:' + cs.paddingTop + ' ' + cs.paddingRight + ' ' + cs.paddingBottom + ' ' + cs.paddingLeft + ';' +
    'border:0;direction:' + cs.direction + ';text-align:' + cs.textAlign + ';white-space:pre-wrap;' +
    'unicode-bidi:' + cs.unicodeBidi + ';visibility:hidden;pointer-events:none;z-index:0;';
  mi.textContent = val;
  const tn = mi.firstChild;
  const rectOf = (i) => { const rg = document.createRange(); rg.setStart(tn, i); rg.setEnd(tn, i + 1); return rg.getBoundingClientRect(); };
  let target, desc;
  if (para.length === 0) {
    // empty paragraph: caret sits on the line's start edge, which alignment decides
    const rightEdge = r.left + r.width - parseFloat(cs.paddingRight) - parseFloat(cs.borderRightWidth);
    const leftEdge = r.left + parseFloat(cs.paddingLeft) + parseFloat(cs.borderLeftWidth);
    target = (cs.textAlign === 'right' || (cs.textAlign === 'start' && cs.direction === 'rtl')) ? rightEdge
           : (cs.textAlign === 'left' || (cs.textAlign === 'start' && cs.direction === 'ltr')) ? leftEdge : rightEdge;
    desc = 'empty paragraph edge';
  } else if (off > ps) {
    // caret right after the previous char of this paragraph
    let i = off - 1; while (i > ps && val[i] === '\n') i--;
    const b = rectOf(i);
    target = paraDir === 'rtl' ? b.left : b.right;
    desc = 'after ' + JSON.stringify(val[i]);
  } else {
    // caret before the first char of this paragraph
    const b = rectOf(ps);
    target = paraDir === 'rtl' ? b.right : b.left;
    desc = 'before ' + JSON.stringify(val[ps]);
  }
  return { x: target, desc, paraDir };
};
"""


def place_caret(sid, off):
    js(sid, "const ta=document.getElementById('input'); ta.focus(); ta.selectionStart=ta.selectionEnd=arguments[0];", [off])
    time.sleep(0.25)


def caret_blink_x(sid, rect, inset=2):
    """x (device px) of the blinking caret column inside the textarea rect; None if nothing blinks."""
    x0 = max(0, int(rect[0]) + inset)
    y0 = max(0, int(rect[1]) + inset)
    x1 = int(rect[0] + rect[2]) - inset
    y1 = int(rect[1] + rect[3]) - inset
    time.sleep(0.35)
    base = grab(sid)[y0:y1, x0:x1]
    toggling = {}
    for _ in range(12):
        time.sleep(0.11)
        d = np.abs(grab(sid)[y0:y1, x0:x1] - base) > 30
        counts = d.sum(axis=0)
        for x, c in enumerate(counts):
            if c >= 15:
                toggling[x] = max(toggling.get(x, 0), int(c))
    if not toggling:
        return None
    best = max(toggling.items(), key=lambda kv: kv[1])
    return x0 + best[0]


def first_line_ink_bounds(sid, st):
    """Painted ink extents (device px) of the textarea's first line, plus its content box."""
    img = grab(sid)
    r = st["rect"]
    left = r[0] + st["padLeft"] + st["borderLeft"]
    right = r[0] + r[2] - st["padRight"] - st["borderRight"]
    top = r[1] + st["padTop"]
    bottom = top + st["lineHeight"]
    x0, x1 = int(round(left)), int(round(right))
    y0, y1 = int(round(top)), int(round(bottom))
    crop = img[y0:y1, x0:x1]
    if crop.size == 0:
        return None
    bg = np.median(crop)
    cols = np.where((crop < bg - 70).any(axis=0))[0]
    if not len(cols):
        return None
    return {"inkLeft": x0 + int(cols.min()), "inkRight": x0 + int(cols.max()),
            "contentLeft": left, "contentRight": right}


results = []


def check(name, ok, detail=""):
    results.append((name, ok))
    print(f"{'PASS' if ok else 'FAIL'}  {name}  {detail}")


TEXT = ("بشه مشخص کرد که توی خروجی دقیقا کدوم ستون‌ها و با چه اسمی حضور داشته باشند. "
        "پیش‌فرض همه ستون‌ها فعال باشه و اسم‌ها هم همین باشه که الان هست. ولی بشه کاستومایز کرد\n"
        "۲- به فاکتورها، ستون مرکز هزینه / بدهکاری اضافه بشه. توی اکس هم بیاد\n"
        "لطفا DNA پورتال رو رعایت کن")
LATIN_FIRST = "DNA پورتال رو رعایت کن و بعدش هم برو جلو\nسلام دنیا این یک خط دوم است"
ENGLISH = "hello world this is english\nsecond line of english text"
MIXED = "سلام این یک پاراگراف فارسی است\nEnglish only paragraph here\nبرگردیم فارسی"
EMPTY_LAST = "این یک خط فارسی است\n"
SINGLE_LONG = ("این یک متن طولانی آزمایشی است که در چند خط می‌شکند و باید کرسر در انتهای هر خط در جای درست خودش دیده شود. " * 3).strip()
PERSIAN_DIGITS = "۲- به فاکتورها، ستون مرکز هزینه / بدهکاری اضافه بشه. توی اکس هم بیاد"
ENGLISH_UI = "hello world\nsecond line"


def caret_matches(sid, off, label, rect, tol=8):
    exp = js(sid, "return window.__expectedX(arguments[0]);", [off])
    cx = caret_blink_x(sid, rect)
    if cx is None:
        check(label, False, f"no blinking caret found (expected x={exp['x']:.0f} {exp['desc']})")
        return
    ok = abs(cx - exp["x"]) <= tol
    check(label, ok, f"caret_x={cx} expected~{exp['x']:.0f} ({exp['desc']}, paraDir={exp['paraDir']})")


def run():
    if port_in_use(PORT):
        print(f"FAIL  port {PORT} is already in use; refusing to start (no global process kills)",
              file=sys.stderr)
        shutil.rmtree(TMP, ignore_errors=True)
        return 1
    build_page()
    env = {**os.environ}
    env.pop("WAYLAND_DISPLAY", None)
    env.pop("DISPLAY", None)
    env.update(GDK_BACKEND="x11", GSK_RENDERER="cairo")
    wd = subprocess.Popen(["xvfb-run", "-a", "-s", "-screen 0 1400x900x24", "sh", "-c",
                           f"xfwm4 >/dev/null 2>&1 & sleep 0.5; exec WebKitWebDriver --port={PORT}"],
                          env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                          start_new_session=True)
    try:
        for _ in range(80):
            try:
                req("GET", "/status"); break
            except Exception:
                time.sleep(0.25)
        sid = req("POST", "/session", {"capabilities": {"alwaysMatch": {"browserName": "MiniBrowser"}}})["value"]["sessionId"]
        req("POST", f"/session/{sid}/window/rect", {"width": 1250, "height": 760})
        req("POST", f"/session/{sid}/url", {"url": f"file://{PAGE}"})
        time.sleep(1.2)
        js(sid, "window.__boot({config:{lang:'fa'}, osTheme:'light'});")
        time.sleep(0.8)
        js(sid, HELPERS + ";return 'ok';")
        rect = js(sid, "const r=document.getElementById('input').getBoundingClientRect(); return [r.left,r.top,r.width,r.height];")
        req("POST", f"/session/{sid}/actions", {"actions": [{"type": "pointer", "id": "m",
            "parameters": {"pointerType": "mouse"},
            "actions": [{"type": "pointerMove", "duration": 30, "x": int(rect[0] + 30), "y": int(rect[1] + 15), "origin": "viewport"},
                        {"type": "pointerDown", "button": 0}, {"type": "pointerUp", "button": 0}]}]})
        time.sleep(0.2)

        # --- case 1: Max's screenshot text ------------------------------------
        js(sid, "return window.__setText(arguments[0]);", [TEXT])
        st = js(sid, "return window.__state();")
        check("screenshot text uses plaintext bidi", st["ubid"] == "plaintext", f"ubid={st['ubid']} align={st['align']} cls={st['cls']!r}")
        check("screenshot text right-aligned", st["align"] == "right", f"align={st['align']}")
        nls = [i for i, ch in enumerate(TEXT) if ch == "\n"]
        place_caret(sid, nls[1])          # end of paragraph 2 (before its newline)  <-- the reported bug
        caret_matches(sid, nls[1], "caret at end of paragraph before newline", st["rect"])
        place_caret(sid, nls[1] + 1)      # start of paragraph 3
        caret_matches(sid, nls[1] + 1, "caret at start of paragraph after newline", st["rect"])
        place_caret(sid, len(TEXT))       # EOF without trailing newline
        caret_matches(sid, len(TEXT), "caret at EOF (no trailing newline)", st["rect"])
        place_caret(sid, nls[0] + 25)     # mid line
        caret_matches(sid, nls[0] + 25, "caret mid-line", st["rect"])

        # --- case 2: empty last paragraph -------------------------------------
        js(sid, "return window.__setText(arguments[0]);", [EMPTY_LAST])
        st = js(sid, "return window.__state();")
        check("empty-last-paragraph text is plaintext", st["ubid"] == "plaintext", f"ubid={st['ubid']} align={st['align']}")
        place_caret(sid, len(EMPTY_LAST))
        cx = caret_blink_x(sid, st["rect"])
        right_edge = st["rect"][0] + st["rect"][2] - st["padRight"] - st["borderRight"]
        check("caret on empty new paragraph sits at the right edge", cx is not None and abs(cx - right_edge) <= 18,
              f"caret_x={cx} right_edge={right_edge:.0f}")

        # --- case 3: Latin-first paragraph, Persian majority -> isolate fallback
        js(sid, "return window.__setText(arguments[0]);", [LATIN_FIRST])
        st = js(sid, "return window.__state();")
        check("Latin-first Persian paragraph stays RTL (isolate fallback)", st["ubid"] == "isolate" and st["dir"] == "rtl",
              f"ubid={st['ubid']} dir={st['dir']} align={st['align']}")

        # --- case 4: pure English ---------------------------------------------
        js(sid, "return window.__setText(arguments[0]);", [ENGLISH])
        st = js(sid, "return window.__state();")
        check("pure English text is plaintext, not right-aligned", st["ubid"] == "plaintext" and st["align"] != "right",
              f"ubid={st['ubid']} align={st['align']} dir={st['dir']}")
        place_caret(sid, ENGLISH.index("\n"))
        caret_matches(sid, ENGLISH.index("\n"), "caret at end of an English line before newline", st["rect"])

        # --- case 5: mixed (one English-only paragraph) -----------------------
        js(sid, "return window.__setText(arguments[0]);", [MIXED])
        st = js(sid, "return window.__state();")
        check("mixed Persian/English paragraphs use plaintext + start alignment", st["ubid"] == "plaintext" and st["align"] == "start",
              f"ubid={st['ubid']} align={st['align']}")
        nlsM = [i for i, ch in enumerate(MIXED) if ch == "\n"]
        place_caret(sid, nlsM[0])
        caret_matches(sid, nlsM[0], "caret at end of Persian paragraph in mixed text", st["rect"])

        # --- case 6: soft-wrapped multi-line paragraph ------------------------
        js(sid, "return window.__setText(arguments[0]);", [SINGLE_LONG])
        st = js(sid, "return window.__state();")
        place_caret(sid, len(SINGLE_LONG))
        caret_matches(sid, len(SINGLE_LONG), "caret at EOF of long wrapped paragraph", st["rect"])

        # --- case 7: screenshot-style Persian text with leading Persian digits ------
        js(sid, "return window.__setText(arguments[0]);", [PERSIAN_DIGITS])
        st = js(sid, "return window.__state();")
        check("Persian text starting with Persian digits stays plaintext + right-aligned",
              st["plain"] and st["right"] and st["align"] == "right" and st["dir"] == "rtl",
              f"ubid={st['ubid']} dir={st['dir']} align={st['align']} cls={st['cls']!r}")

        # --- case 8: gate edge cases (classList assertions) --------------------
        edge_cases = [
            ("empty value", "", False, False, None, None),
            ("whitespace only", "   ", False, False, None, None),
            ("digits only", "123", False, False, None, None),
            ("Persian digits + punctuation only", "۲-", False, False, "ltr", "isolate"),
            ("letterless paragraph + Persian", "۲-\nسلام", False, False, "rtl", "isolate"),
            ("Persian word with ZWNJ", "می‌شود", True, True, "rtl", "plaintext"),
        ]
        for label, val, want_plain, want_right, want_dir, want_ubid in edge_cases:
            js(sid, "return window.__setText(arguments[0]);", [val])
            st = js(sid, "return window.__state();")
            ok = (st["plain"] == want_plain and st["right"] == want_right
                  and (want_dir is None or st["dir"] == want_dir)
                  and (want_ubid is None or st["ubid"] == want_ubid))
            check(f"edge {label}", ok,
                  f"cls={st['cls']!r} dir={st['dir']} ubid={st['ubid']} align={st['align']}")
        # Punctuation-led Latin word: dirOf says LTR; the gate keeps plaintext because its first
        # strong *letter* (D) is LTR and agrees with the word majority.
        js(sid, "return window.__setText(arguments[0]);", ["(DNA"])
        st = js(sid, "return window.__state();")
        check("edge punctuation-led Latin word is LTR, not right-aligned",
              st["dir"] == "ltr" and not st["right"] and st["align"] != "right"
              and st["ubid"] == "plaintext",
              f"cls={st['cls']!r} dir={st['dir']} ubid={st['ubid']} align={st['align']}")

        # --- case 9: cleared after send ----------------------------------------
        js(sid, "return window.__setText(arguments[0]);", [PERSIAN_DIGITS])
        st = js(sid, "return window.__state();")
        check("before clearing the composer carries bidi-plain + bidi-right",
              st["plain"] and st["right"], f"cls={st['cls']!r}")
        js(sid, "return window.__clearText();")
        st = js(sid, "return window.__state();")
        check("after clearing (send path) both bidi classes are gone",
              not st["plain"] and not st["right"] and st["ubid"] == "isolate",
              f"cls={st['cls']!r} ubid={st['ubid']}")

        # --- case 10: English UI (html dir=ltr) --------------------------------
        js(sid, "window.__boot({config:{lang:'en'}});")
        time.sleep(0.5)
        check("English UI boots with html dir=ltr",
              js(sid, "return document.documentElement.dir;") == "ltr")
        for label, val, also_plain_off in [
            ("spaces only", "   ", True),
            ("digits only", "123", True),
            ("newline only", "\n", True),
            ("Persian digits only", "۲-", True),
            ("punctuation-led Latin", "(DNA", False),
        ]:
            js(sid, "return window.__setText(arguments[0]);", [val])
            st = js(sid, "return window.__state();")
            ok = st["align"] != "right" and not st["right"] and st["dir"] == "ltr"
            if also_plain_off:
                ok = ok and not st["plain"]
            check(f"English UI {label} is not right-aligned / not bidi-right", ok,
                  f"cls={st['cls']!r} dir={st['dir']} align={st['align']} ubid={st['ubid']}")

        # --- case 11: first line is painted left-aligned in English UI ---------
        js(sid, "return window.__setText(arguments[0]);", [ENGLISH_UI])
        st = js(sid, "return window.__state();")
        check("English UI English text uses plaintext", st["ubid"] == "plaintext",
              f"ubid={st['ubid']} align={st['align']} cls={st['cls']!r}")
        js(sid, "document.getElementById('input').blur(); return true;")
        time.sleep(0.2)
        bounds = first_line_ink_bounds(sid, st)
        if bounds:
            content_w = bounds["contentRight"] - bounds["contentLeft"]
            left_gap = bounds["inkLeft"] - bounds["contentLeft"]
            right_gap = bounds["contentRight"] - bounds["inkRight"]
            ok = (0 <= left_gap <= 8 and right_gap > 0.5 * content_w
                  and bounds["inkRight"] > bounds["inkLeft"])
            detail = (f"ink_left={bounds['inkLeft']} content_left={bounds['contentLeft']:.0f} "
                      f"left_gap={left_gap:.0f}; ink_right={bounds['inkRight']} "
                      f"content_right={bounds['contentRight']:.0f} right_gap={right_gap:.0f} "
                      f"content_w={content_w:.0f}")
        else:
            ok = False
            detail = "no painted ink found on the first line"
        check("English UI first line is painted from the content's left edge", ok, detail)

        req("DELETE", f"/session/{sid}")
    finally:
        stop_process_group(wd)
        shutil.rmtree(TMP, ignore_errors=True)
    failed = [n for n, ok in results if not ok]
    print(f"\n{len(results) - len(failed)}/{len(results)} passed" + (f"; FAILED: {failed}" if failed else ""))
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(run())
