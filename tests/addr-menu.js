// Checks for the Chrome-style address-bar right-click menu.
// `node tests/addr-menu.js`
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');
const assert = require('assert');

const CHROME = '/usr/bin/google-chrome-stable';
const root = path.join(__dirname, '..');
const indexHtml = fs.readFileSync(path.join(root, 'ui', 'index.html'), 'utf8');
const css = fs.readFileSync(path.join(root, 'ui', 'app.css'), 'utf8');
const colorJs = fs.readFileSync(path.join(root, 'ui', 'session-color.js'), 'utf8');
const mdJs = fs.readFileSync(path.join(root, 'ui', 'markdown.js'), 'utf8');
const pureJs = fs.readFileSync(path.join(root, 'ui', 'pure-icons.js'), 'utf8');
const appJs = fs.readFileSync(path.join(root, 'ui', 'app.js'), 'utf8');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hl-addr-menu-'));

function runDom(html, name) {
  const file = path.join(tmp, name + '.html');
  fs.writeFileSync(file, html);
  const dom = cp.execFileSync(CHROME, [
    '--headless=new', '--no-sandbox', '--disable-gpu',
    '--virtual-time-budget=4000', '--dump-dom', 'file://' + file,
  ], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
  const m = dom.match(/<pre id="test-result"[^>]*>([\s\S]*?)<\/pre>/);
  assert(m, name + ': test-result missing from dumped DOM');
  const text = m[1]
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
  return JSON.parse(text);
}

function buildPage(testFn) {
  const stub = '<script>window.ipc = { postMessage(m){ (window.__sent = window.__sent || []).push(m); } };</script>';
  const body = '<body data-theme="light">' + stub;
  let html = indexHtml.replace('<body data-theme="light">', () => body);
  html = html
    .replace('/*__CSS__*/', () => css)
    .replace('/*__COLOR__*/', () => colorJs)
    .replace('/*__MD__*/', () => mdJs)
    .replace('/*__PURE__*/', () => pureJs)
    .replace('/*__APP__*/', () => appJs)
    .replace('</body>', () => '<pre id="test-result"></pre><script>(' + testFn.toString() + ')();</script></body>');
  return html;
}

async function addrMenuTest() {
  const out = { name: 'addr-menu' };
  try {
    const msgs = () => (window.__sent || []).map((raw) => {
      try { return typeof raw === 'string' ? JSON.parse(raw) : raw; } catch (e) { return null; }
    }).filter(Boolean);
    const preview = () => window.__previewState({ open: true, width: 672, active: 0, tabs: [{ id: 1, kind: 'web', url: 'https://example.com', title: 'ex', active: true }] });
    const summarize = (pm) => (pm ? pm.items : []).map((it) => it.sep
      ? 'sep'
      : { label: it.label, kbd: it.kbd || null, disabled: !!it.disabled });
    const openMenu = (addr) => {
      window.__sent = [];
      const ev = new MouseEvent('contextmenu', {
        bubbles: true, cancelable: true, clientX: 200, clientY: 80, button: 2,
      });
      const notCancelled = addr.dispatchEvent(ev);
      const pm = msgs().filter((m) => m.cmd === 'pv_popup_menu').slice(-1)[0] || null;
      return { ev, pm, notCancelled };
    };
    const itemByLabel = (pm, label) => (pm ? pm.items.find((it) => !it.sep && it.label === label) : null);
    const pick = (pm, label) => {
      const it = itemByLabel(pm, label);
      if (!it) throw new Error('menu item not found: ' + label);
      window.__pvPopupPick(pm.id, it.id);
      return it;
    };

    // Persian boot.
    window.__boot({ config: { lang: 'fa' }, osTheme: 'light' });
    preview();
    const addr = document.querySelector('#pv-address');
    const wrap = document.querySelector('#pv-urlwrap');
    out.hasWrap = !!wrap && !!addr;
    addr.value = 'https://example.com';
    addr.setSelectionRange(0, 4);

    // 1) contextmenu on #pv-address suppresses default and sends pv_popup_menu.
    const m1 = openMenu(addr);
    out.defaultPrevented = m1.ev.defaultPrevented;
    out.notCancelled = m1.notCancelled;
    out.sentMenu = !!m1.pm;
    out.menuId = m1.pm ? m1.pm.id : null;

    // 2) exact item sequence, labels, kbds, disabled flags.
    const itemsFa = summarize(m1.pm);
    out.itemsFa = itemsFa;
    const labelsFa = itemsFa.filter((x) => x !== 'sep').map((x) => x.label);
    out.noDuplicates = labelsFa.length === new Set(labelsFa).size;
    out.noMatchStyle = !labelsFa.some((l) => /match style/i.test(l));

    // 3) English labels.
    window.__boot({ config: { lang: 'en' }, osTheme: 'light' });
    preview();
    const addrEn = document.querySelector('#pv-address');
    addrEn.value = 'https://example.com';
    addrEn.setSelectionRange(0, 4);
    const mEn = openMenu(addrEn);
    out.itemsEn = summarize(mEn.pm);

    // Back to Persian for the rest of the checks.
    window.__boot({ config: { lang: 'fa' }, osTheme: 'light' });
    preview();
    const addr2 = document.querySelector('#pv-address');

    // 4) Disabled states for empty input and with a selection.
    addr2.value = '';
    addr2.setSelectionRange(0, 0);
    const mEmpty = openMenu(addr2);
    const empty = {};
    for (const lbl of ['برش', 'کپی', 'حذف', 'انتخاب همه']) {
      const it = itemByLabel(mEmpty.pm, lbl);
      empty[lbl] = it ? !!it.disabled : null;
    }
    out.emptyDisabled = empty;

    addr2.value = 'https://example.com';
    addr2.setSelectionRange(0, 4);
    const mSel = openMenu(addr2);
    const sel = {};
    for (const lbl of ['برش', 'کپی', 'حذف', 'انتخاب همه']) {
      const it = itemByLabel(mSel.pm, lbl);
      sel[lbl] = it ? !!it.disabled : null;
    }
    out.selDisabled = sel;

    // 5) Copy sends {cmd:'copy', text}.
    addr2.value = 'https://example.com';
    addr2.setSelectionRange(0, 6);
    const mCopy = openMenu(addr2);
    window.__sent = [];
    pick(mCopy.pm, 'کپی');
    out.copyMsg = msgs().filter((m) => m.cmd === 'copy').slice(-1)[0] || null;

    // 6) Cut sends copy then removes the selection.
    addr2.value = 'https://example.com';
    addr2.setSelectionRange(0, 6);
    const mCut = openMenu(addr2);
    window.__sent = [];
    pick(mCut.pm, 'برش');
    out.cutMsg = msgs().filter((m) => m.cmd === 'copy').slice(-1)[0] || null;
    out.cutValue = addr2.value;

    // 7) Delete removes the selection and sends no copy.
    addr2.value = 'https://example.com';
    addr2.setSelectionRange(0, 6);
    const mDel = openMenu(addr2);
    window.__sent = [];
    pick(mDel.pm, 'حذف');
    out.delValue = addr2.value;
    out.delCopyCount = msgs().filter((m) => m.cmd === 'copy').length;

    // 8) Select all selects the whole value.
    addr2.value = 'https://example.com';
    addr2.setSelectionRange(2, 4);
    const mAll = openMenu(addr2);
    window.__sent = [];
    pick(mAll.pm, 'انتخاب همه');
    out.selectAll = { s: addr2.selectionStart, e: addr2.selectionEnd, len: addr2.value.length };

    // 9) Paste inserts the clipboard text at the caret without navigating.
    addr2.value = 'https://ex.com/';
    addr2.setSelectionRange(addr2.value.length, addr2.value.length);
    const mPaste = openMenu(addr2);
    window.__sent = [];
    pick(mPaste.pm, 'چسباندن');
    const pasteReq = msgs().filter((m) => m.cmd === 'clipboard_text').slice(-1)[0] || null;
    out.pasteReqId = pasteReq ? pasteReq.id : null;
    window.__sent = [];
    window.__clipboardText(pasteReq ? pasteReq.id : -1, 'foo');
    out.pasteValue = addr2.value;
    out.pasteNavCount = msgs().filter((m) => m.cmd === 'pv_navigate').length;

    // 10) Paste and go still navigates.
    addr2.value = 'https://example.com';
    addr2.setSelectionRange(0, 0);
    const mGo = openMenu(addr2);
    window.__sent = [];
    pick(mGo.pm, 'چسباندن و رفتن');
    const goReq = msgs().filter((m) => m.cmd === 'clipboard_text').slice(-1)[0] || null;
    out.goReqId = goReq ? goReq.id : null;
    window.__sent = [];
    window.__clipboardText(goReq ? goReq.id : -1, 'https://example.org/x');
    out.goNav = msgs().filter((m) => m.cmd === 'pv_navigate').slice(-1)[0] || null;

    // 11) Undo reverts an insertText on the input.
    addr2.value = 'https://example.com';
    addr2.focus();
    addr2.setSelectionRange(0, 0);
    document.execCommand('insertText', false, 'zz');
    const beforeUndo = addr2.value;
    const mUndo = openMenu(addr2);
    window.__sent = [];
    pick(mUndo.pm, 'واگرد');
    out.undoBefore = beforeUndo;
    out.undoAfter = addr2.value;

    out.ok = true;
  } catch (e) {
    out.ok = false;
    out.error = String(e && e.stack || e);
  }
  document.getElementById('test-result').textContent = JSON.stringify(out);
}

const expectedFa = [
  { label: 'واگرد', kbd: 'Ctrl+Z', disabled: false },
  { label: 'از نو', kbd: 'Ctrl+Shift+Z', disabled: false },
  'sep',
  { label: 'برش', kbd: 'Ctrl+X', disabled: false },
  { label: 'کپی', kbd: 'Ctrl+C', disabled: false },
  { label: 'چسباندن', kbd: 'Ctrl+V', disabled: false },
  { label: 'چسباندن و رفتن', kbd: null, disabled: false },
  { label: 'حذف', kbd: null, disabled: false },
  'sep',
  { label: 'انتخاب همه', kbd: 'Ctrl+A', disabled: false },
];
const expectedEn = [
  { label: 'Undo', kbd: 'Ctrl+Z', disabled: false },
  { label: 'Redo', kbd: 'Ctrl+Shift+Z', disabled: false },
  'sep',
  { label: 'Cut', kbd: 'Ctrl+X', disabled: false },
  { label: 'Copy', kbd: 'Ctrl+C', disabled: false },
  { label: 'Paste', kbd: 'Ctrl+V', disabled: false },
  { label: 'Paste and go', kbd: null, disabled: false },
  { label: 'Delete', kbd: null, disabled: false },
  'sep',
  { label: 'Select all', kbd: 'Ctrl+A', disabled: false },
];

try {
  const r = runDom(buildPage(addrMenuTest), 'addr-menu');
  assert.strictEqual(r.ok, true, r.error);
  assert.strictEqual(r.hasWrap, true, '#pv-urlwrap and #pv-address exist');
  assert.strictEqual(r.defaultPrevented, true, 'contextmenu default prevented');
  assert.strictEqual(r.sentMenu, true, 'pv_popup_menu sent');
  assert.deepStrictEqual(r.itemsFa, expectedFa, 'persian menu items');
  assert.strictEqual(r.noDuplicates, true, 'no duplicate labels');
  assert.strictEqual(r.noMatchStyle, true, 'no Paste and match style');
  assert.deepStrictEqual(r.itemsEn, expectedEn, 'english menu items');
  assert.deepStrictEqual(r.emptyDisabled, {
    'برش': true, 'کپی': true, 'حذف': true, 'انتخاب همه': true,
  }, 'empty input disables cut/copy/delete/select-all');
  assert.deepStrictEqual(r.selDisabled, {
    'برش': false, 'کپی': false, 'حذف': false, 'انتخاب همه': false,
  }, 'selection enables cut/copy/delete/select-all');
  assert.deepStrictEqual(r.copyMsg, { cmd: 'copy', text: 'https:' }, 'copy sends selected text');
  assert.deepStrictEqual(r.cutMsg, { cmd: 'copy', text: 'https:' }, 'cut copies selected text');
  assert.strictEqual(r.cutValue, '//example.com', 'cut removes selection');
  assert.strictEqual(r.delValue, '//example.com', 'delete removes selection');
  assert.strictEqual(r.delCopyCount, 0, 'delete sends no copy');
  assert.deepStrictEqual(r.selectAll, { s: 0, e: 19, len: 19 }, 'select all selects whole value');
  assert(r.pasteReqId > 0, 'paste sends clipboard_text with id');
  assert.strictEqual(r.pasteValue, 'https://ex.com/foo', 'paste inserts at caret');
  assert.strictEqual(r.pasteNavCount, 0, 'paste does not navigate');
  assert(r.goReqId > 0, 'paste and go sends clipboard_text with id');
  assert.deepStrictEqual(r.goNav, { cmd: 'pv_navigate', url: 'https://example.org/x' }, 'paste and go navigates');
  assert.notStrictEqual(r.undoBefore, 'https://example.com', 'insertText edited the input');
  assert.strictEqual(r.undoAfter, 'https://example.com', 'undo restores previous value');
  console.log('addr-menu ok');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
