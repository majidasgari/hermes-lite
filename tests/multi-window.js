// Checks multi-window & tab detaching in Hermes Browser: `node tests/multi-window.js`
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');
const assert = require('assert');

const CHROME = '/usr/bin/google-chrome-stable';
const root = path.join(__dirname, '..');
const mainRs = fs.readFileSync(path.join(root, 'src', 'main.rs'), 'utf8');
const indexHtml = fs.readFileSync(path.join(root, 'ui', 'index.html'), 'utf8');
const css = fs.readFileSync(path.join(root, 'ui', 'app.css'), 'utf8');
const colorJs = fs.readFileSync(path.join(root, 'ui', 'session-color.js'), 'utf8');
const mdJs = fs.readFileSync(path.join(root, 'ui', 'markdown.js'), 'utf8');
const pureJs = fs.readFileSync(path.join(root, 'ui', 'pure-icons.js'), 'utf8');
const appJs = fs.readFileSync(path.join(root, 'ui', 'app.js'), 'utf8');

// ---- Static Rust contract checks ----
for (const sym of [
  'struct DetachedWin',
  'fn detach_tab(',
  'fn move_tab_to_window(',
  'fn merge_window_to(',
  'fn new_browser_window(',
  'fn close_detached_window(',
  'fn extra_win_ipc(',
  'fn can_detach_tab_from(',
  'fn tab_display_order_for_window(',
  '"pv_detach_tab"',
  '"pv_move_tab_window"',
  '"pv_merge_window"',
  '"pv_new_window"',
  '"pv_detach_hint"',
  'PvShortcut::NewWindow',
  '"extraWindows"',
]) {
  assert(mainRs.includes(sym), 'src/main.rs contains ' + sym);
}
assert(css.includes('body[data-window="browser"][data-detached-win="1"] #pv-session-btn'), 'detached secondary window hides session button');

function runPage(bodyAttrs, scriptBody) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hl-multi-win-'));
  const stub = '<script>window.__sent = []; window.ipc = { postMessage(m){ window.__sent.push(m); } };</script>';
  const html = indexHtml
    .replace('<body data-theme="light">', () => `<body ${bodyAttrs}>${stub}`)
    .replace('/*__CSS__*/', () => css)
    .replace('/*__COLOR__*/', () => colorJs)
    .replace('/*__MD__*/', () => mdJs)
    .replace('/*__PURE__*/', () => pureJs)
    .replace('/*__APP__*/', () => appJs)
    .replace('</body>', () => `<pre id="test-result"></pre><script>
      (async () => {
        try {
          ${scriptBody}
        } catch (e) {
          document.getElementById('test-result').textContent = JSON.stringify({ __error: String(e && e.stack || e) });
        }
      })();
    </script></body>`);
  const file = path.join(tmp, 'multi-window.html');
  fs.writeFileSync(file, html);
  const dom = cp.execFileSync(CHROME, [
    '--headless=new', '--no-sandbox', '--disable-gpu',
    '--window-size=1280,820', '--virtual-time-budget=4000',
    '--dump-dom', 'file://' + file,
  ], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
  fs.rmSync(tmp, { recursive: true, force: true });
  const m = dom.match(/<pre id="test-result"[^>]*>([\s\S]*?)<\/pre>/);
  assert(m, 'test-result missing from dumped DOM');
  const text = m[1]
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'").replace(/&amp;/g, '&');
  const parsed = JSON.parse(text);
  assert(!parsed.__error, 'page script error: ' + parsed.__error);
  return parsed;
}

// ---- Test 1: Docked main window (EN) ----
const dockedEn = runPage('data-theme="light"', `
  window.__boot({ config: { lang: 'en', theme: 'light', previewWidth: 720, pvSplitDrag: true, savedSession: false }, osTheme: 'light' });
  const msgs = () => window.__sent.map((r) => JSON.parse(r));
  const last = (cmd) => msgs().filter((m) => m.cmd === cmd).slice(-1)[0] || null;
  const clear = () => { window.__sent = []; };
  const labelsOf = (m) => (m && m.items ? m.items.map((i) => i.label || '').filter(Boolean) : []);
  const mkTab = (id, active) => ({
    id, kind: 'web', private: false, pinned: false,
    url: 'https://site' + id + '.example', title: 'Site ' + id,
    status: '', error: null, loading: false, active: !!active,
    can_back: false, can_forward: false, bookmarked: false,
    unloaded: false, playingAudio: false, muted: false, favicon: '', zoom: 1,
    container: 0, group: 0, split: 0, splitAxis: 'h', splitRatio: 0.5, session: 1,
  });
  const ctx = (el) => el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: 160, clientY: 120 }));
  const ptr = (type, x, y, id) => new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: id, button: 0, buttons: 1, clientX: x, clientY: y });

  const out = {};

  // Single tab in docked main window -> Detach IS allowed.
  window.__previewState({
    open: true, undocked: false, windowId: 0, isDetachedWindow: false, winTabCount: 1,
    windows: [{ id: 0, main: true, open: true, undocked: false, tabCount: 1, title: 'Site 1' }],
    active: 1, activeSession: 1,
    sessions: [{ id: 1, name: '', color: 'blue', active: true, isDefault: true, tabCount: 1, contentTabCount: 1, pinnedCount: 0, playingAudio: false, projectId: '' }],
    containers: [], groups: [], bookmarks: [], tabs: [mkTab(1, true)],
  });
  clear();
  ctx(document.querySelector('#pv-tabs .pv-tab[data-tab-id="1"]'));
  const m1 = last('pv_popup_menu');
  out.dockedSingleLabels = labelsOf(m1);
  const detachItem = m1.items.find((i) => i.label === 'Move tab to new window');
  window.__pvPopupPick(m1.id, detachItem.id);
  out.detachMsg = last('pv_detach_tab');

  // With 2 other open windows -> shows Move tab to window header + both targets.
  window.__previewState({
    open: true, undocked: false, windowId: 0, isDetachedWindow: false, winTabCount: 2,
    windows: [
      { id: 0, main: true, open: true, undocked: false, tabCount: 2, title: 'Site 1' },
      { id: 1, main: false, open: true, undocked: true, tabCount: 1, title: 'Docs' },
      { id: 2, main: false, open: true, undocked: true, tabCount: 1, title: 'Mail' },
    ],
    active: 1, activeSession: 1,
    sessions: [{ id: 1, name: '', color: 'blue', active: true, isDefault: true, tabCount: 2, contentTabCount: 2, pinnedCount: 0, playingAudio: false, projectId: '' }],
    containers: [], groups: [], bookmarks: [], tabs: [mkTab(1, true), mkTab(2, false)],
    areaRect: { x: 50, y: 156, w: 900, h: 600 }, hostRect: { x: 50, y: 156, w: 900, h: 600 },
  });
  clear();
  ctx(document.querySelector('#pv-tabs .pv-tab[data-tab-id="2"]'));
  const m2 = last('pv_popup_menu');
  out.multiWinLabels = labelsOf(m2);
  const moveDocs = m2.items.find((i) => i.label && i.label.includes('Docs'));
  window.__pvPopupPick(m2.id, moveDocs.id);
  out.moveDocsMsg = last('pv_move_tab_window');

  // Tear-off drag: pull far down from tab strip (middle x, outside split edges) -> pv_detach_hint + pv_detach_tab.
  clear();
  const t2 = document.querySelector('#pv-tabs .pv-tab[data-tab-id="2"]');
  const tr = t2.getBoundingClientRect();
  t2.dispatchEvent(ptr('pointerdown', tr.left + 20, tr.top + 10, 21));
  document.dispatchEvent(ptr('pointermove', 500, tr.bottom + 120, 21));
  out.tearHintOn = last('pv_detach_hint');
  document.dispatchEvent(ptr('pointerup', 500, tr.bottom + 120, 21));
  out.tearDrop = last('pv_detach_tab');

  // Drag back inside strip cancels detach.
  clear();
  const t2b = document.querySelector('#pv-tabs .pv-tab[data-tab-id="2"]');
  t2b.dispatchEvent(ptr('pointerdown', tr.left + 20, tr.top + 10, 22));
  document.dispatchEvent(ptr('pointermove', 500, tr.bottom + 120, 22));
  document.dispatchEvent(ptr('pointermove', tr.left + 25, tr.top + 12, 22));
  out.tearHintBack = last('pv_detach_hint');
  document.dispatchEvent(ptr('pointerup', tr.left + 25, tr.top + 12, 22));
  out.tearDropAfterBack = last('pv_detach_tab');

  document.getElementById('test-result').textContent = JSON.stringify(out);
`);

assert(dockedEn.dockedSingleLabels.includes('Move tab to new window'), 'docked single tab offers detach');
assert(dockedEn.dockedSingleLabels.includes('New window'), 'tab context menu offers New window');
assert.deepStrictEqual(dockedEn.detachMsg, { cmd: 'pv_detach_tab', tab: 1 }, 'detach sends pv_detach_tab');
assert(dockedEn.multiWinLabels.includes('Move tab to window'), 'multi-window shows Move tab to window header');
assert(dockedEn.multiWinLabels.some((l) => l.includes('Docs')), 'lists Window 1 — Docs');
assert(dockedEn.multiWinLabels.some((l) => l.includes('Mail')), 'lists Window 2 — Mail');
assert.deepStrictEqual(dockedEn.moveDocsMsg, { cmd: 'pv_move_tab_window', tab: 2, window: 1 }, 'move sends pv_move_tab_window');
assert.deepStrictEqual(dockedEn.tearHintOn, { cmd: 'pv_detach_hint', show: true }, 'tear-off shows detach hint');
assert.deepStrictEqual(dockedEn.tearDrop, { cmd: 'pv_detach_tab', tab: 2 }, 'tear-off drop detaches tab');
assert.deepStrictEqual(dockedEn.tearHintBack, { cmd: 'pv_detach_hint', show: false }, 'dragging back hides detach hint');
assert.strictEqual(dockedEn.tearDropAfterBack, null, 'dragging back does not detach');

// ---- Test 2: Secondary detached window (FA) ----
const detFa = runPage('data-theme="dark" data-window="browser"', `
  window.__boot({ config: { lang: 'fa', theme: 'dark', savedSession: false }, osTheme: 'dark', browserWindow: true, windowId: 2, isDetachedWindow: true });
  const msgs = () => window.__sent.map((r) => JSON.parse(r));
  const last = (cmd) => msgs().filter((m) => m.cmd === cmd).slice(-1)[0] || null;
  const clear = () => { window.__sent = []; };
  const labelsOf = (m) => (m && m.items ? m.items.map((i) => i.label || '').filter(Boolean) : []);
  const mkTab = (id, active) => ({
    id, kind: 'web', private: false, pinned: false,
    url: 'https://site' + id + '.example', title: 'Site ' + id,
    status: '', error: null, loading: false, active: !!active,
    can_back: false, can_forward: false, bookmarked: false,
    unloaded: false, playingAudio: false, muted: false, favicon: '', zoom: 1,
    container: 0, group: 0, split: 0, splitAxis: 'h', splitRatio: 0.5, session: 1,
  });
  const ctx = (el) => el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: 160, clientY: 120 }));

  const out = {};
  window.__previewState({
    open: true, undocked: true, windowId: 2, isDetachedWindow: true, winTabCount: 1,
    windows: [
      { id: 0, main: true, open: true, undocked: false, tabCount: 2, title: 'Main' },
      { id: 2, main: false, open: true, undocked: true, tabCount: 1, title: 'Site 9' },
    ],
    active: 9, activeSession: 1, sessions: [], containers: [], groups: [], bookmarks: [],
    tabs: [mkTab(9, true)],
  });
  out.datasetDetached = document.body.dataset.detachedWin;
  out.sessionBtnDisplay = getComputedStyle(document.getElementById('pv-session-btn')).display;
  out.undockTitle = document.getElementById('pv-undock').title;
  clear();
  ctx(document.querySelector('#pv-tabs .pv-tab[data-tab-id="9"]'));
  const m = last('pv_popup_menu');
  out.soleTabMenuLabels = labelsOf(m);
  const moveMain = m.items.find((i) => i.label === 'انتقال به پنجرهٔ اصلی');
  window.__pvPopupPick(m.id, moveMain.id);
  out.moveMainMsg = last('pv_move_tab_window');
  document.getElementById('test-result').textContent = JSON.stringify(out);
`);

assert.strictEqual(detFa.datasetDetached, '1', 'secondary window sets data-detached-win="1"');
assert.strictEqual(detFa.sessionBtnDisplay, 'none', 'secondary window hides session switcher');
assert.strictEqual(detFa.undockTitle, 'ادغام پنجره در پنجرهٔ اصلی', 'secondary window dock button tooltip is localized');
assert(!detFa.soleTabMenuLabels.includes('انتقال زبانه به پنجرهٔ جدید'), 'sole tab in detached window hides detach item');
assert(detFa.soleTabMenuLabels.includes('انتقال به پنجرهٔ اصلی'), 'offers move to main window in FA');
assert(detFa.soleTabMenuLabels.includes('پنجرهٔ جدید'), 'offers new window in FA');
assert.deepStrictEqual(detFa.moveMainMsg, { cmd: 'pv_move_tab_window', tab: 9, window: 0 }, 'move to main sends window: 0');

console.log('multi-window ok');
