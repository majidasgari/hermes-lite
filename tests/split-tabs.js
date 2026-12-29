// Checks split-view tabs in Hermes Browser: `node tests/split-tabs.js`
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

function runPage(scriptBody) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hl-split-tabs-'));
  const stub = '<script>window.__sent = []; window.ipc = { postMessage(m){ window.__sent.push(m); } };</script>';
  const html = indexHtml
    .replace('<body data-theme="light">', () => `<body data-theme="light">${stub}`)
    .replace('/*__CSS__*/', () => css)
    .replace('/*__COLOR__*/', () => colorJs)
    .replace('/*__MD__*/', () => mdJs)
    .replace('/*__PURE__*/', () => pureJs)
    .replace('/*__APP__*/', () => appJs)
    .replace('</body>', () => `<pre id="test-result"></pre><script>
      try {
        ${scriptBody}
      } catch (e) {
        document.getElementById('test-result').textContent = JSON.stringify({ __error: String(e && e.stack || e) });
      }
    </script></body>`);
  const file = path.join(tmp, 'split-tabs.html');
  fs.writeFileSync(file, html);
  const dom = cp.execFileSync(CHROME, [
    '--headless=new', '--no-sandbox', '--disable-gpu',
    '--window-size=1400,900', '--virtual-time-budget=4000',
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

const out = runPage(`
  window.__boot({ config: { lang: 'en', theme: 'light', previewWidth: 720, pvSplitDrag: true, savedSession: false }, osTheme: 'light' });
  window.__sent = [];
  const msgs = () => (window.__sent || []).map((raw) => {
    try { return typeof raw === 'string' ? JSON.parse(raw) : raw; } catch (e) { return null; }
  }).filter(Boolean);
  const last = (cmd) => {
    const hits = msgs().filter((m) => m.cmd === cmd);
    return hits.length ? hits[hits.length - 1] : null;
  };
  const clear = () => { window.__sent = []; };
  const labelsOf = (menu) => (menu && menu.items ? menu.items.map((i) => i.label || '').filter(Boolean) : []);

  function mkTab(id, active, split, axis, ratio) {
    return {
      id, kind: 'web', private: false, pinned: false,
      url: 'https://site' + id + '.example/page',
      title: 'Site ' + id + ' Title',
      status: '', error: null, loading: false,
      active: !!active, can_back: false, can_forward: false, bookmarked: false,
      unloaded: false, playingAudio: false, muted: false, favicon: '', zoom: 1,
      container: 0, group: 0,
      split: split || 0, splitAxis: axis || 'h', splitRatio: ratio == null ? 0.5 : ratio,
    };
  }
  const pairTabs = () => [mkTab(1, true, 2), mkTab(2, false, 1)];
  const singleTabs = () => [mkTab(1, true), mkTab(2, false)];
  function baseState(tabs) {
    const n = tabs.length;
    const activeId = (tabs.find((t) => t.active) || tabs[0] || {}).id || 0;
    return {
      open: true, undocked: false, fill: false, overlay: false, width: 720,
      active: activeId, activeSession: 1,
      sessions: [{ id: 1, name: '', color: 'blue', active: true, isDefault: true, tabCount: n, contentTabCount: n, pinnedCount: 0, playingAudio: false, projectId: '' }],
      containers: [], groups: [], bookmarks: [],
      tabs, splitNarrow: false, splitWide: false,
    };
  }
  function push(tabs, extra) {
    window.__previewState(Object.assign(baseState(tabs), extra || {}));
  }
  const out = {};
  const ctx = (node, x, y) => node.dispatchEvent(new MouseEvent('contextmenu', {
    bubbles: true, cancelable: true, button: 2, buttons: 0, clientX: x == null ? 160 : x, clientY: y == null ? 120 : y,
  }));
  const pointer = (type, x, y, id) => new PointerEvent(type, {
    bubbles: true, cancelable: true, pointerId: id || 1, button: 0, buttons: 1, clientX: x, clientY: y,
  });

  // 1. A split pair is one framed strip unit; clicking the second tab selects it.
  push(pairTabs());
  const stripPair = document.querySelector('#pv-tabs .pv-split');
  out.stripSplitCount = document.querySelectorAll('#pv-tabs .pv-split').length;
  out.stripPairIds = stripPair ? Array.from(stripPair.querySelectorAll('.pv-tab')).map((n) => n.dataset.tabId) : [];
  out.stripActiveIds = Array.from(document.querySelectorAll('#pv-tabs .pv-tab.active')).map((n) => n.dataset.tabId);
  clear();
  stripPair.querySelectorAll('.pv-tab')[1].click();
  out.stripSelect = last('pv_select_tab');

  // 2. Right-clicking a split tab shows the four management items; i0 separates.
  clear();
  ctx(stripPair.querySelectorAll('.pv-tab')[1], 180, 130);
  const splitMenu = last('pv_popup_menu');
  out.splitMenuLabels = labelsOf(splitMenu);
  window.__pvPopupPick(splitMenu.id, 'i0');
  out.separateMsg = last('pv_split_separate');

  // 3. Split button visibility and its four-item management menu.
  push(pairTabs());
  const splitBtn = document.getElementById('pv-split-btn');
  out.splitBtnShown = !splitBtn.hidden;
  clear();
  splitBtn.click();
  const splitBtnMenu = last('pv_popup_menu');
  out.splitBtnMenuLabels = labelsOf(splitBtnMenu);
  push(singleTabs());
  out.splitBtnHiddenNoSplit = splitBtn.hidden;

  // 4. Active tab menu -> split picker -> pv_split_with.
  push(singleTabs());
  clear();
  ctx(document.querySelector('#pv-tabs .pv-tab[data-tab-id="1"]'), 200, 130);
  const activeMenu = last('pv_popup_menu');
  out.activeMenuHasAdd = labelsOf(activeMenu).includes('Add tab to new split view');
  window.__pvPopupPick(activeMenu.id, 'i0');
  const pickerMenu = last('pv_popup_menu');
  out.pickerLabels = labelsOf(pickerMenu);
  window.__pvPopupPick(pickerMenu.id, 'i0');
  out.addSplitMsg = last('pv_split_with');

  // 5. Inactive tab menu -> new split with current tab directly.
  push(singleTabs());
  clear();
  ctx(document.querySelector('#pv-tabs .pv-tab[data-tab-id="2"]'), 200, 130);
  const inactiveMenu = last('pv_popup_menu');
  out.inactiveMenuHasNewWithCurrent = labelsOf(inactiveMenu).includes('New split view with current tab');
  window.__pvPopupPick(inactiveMenu.id, 'i0');
  out.newWithCurrentMsg = last('pv_split_with');

  // 6. Narrow mode switcher bar.
  push(pairTabs(), { splitNarrow: true, splitWide: false });
  const bar = document.getElementById('pv-split-bar');
  const segs = Array.from(bar.querySelectorAll('.pv-split-seg'));
  out.narrowBarShown = !bar.hidden;
  out.narrowBodyClass = document.body.classList.contains('pv-split-narrow');
  out.narrowSegCount = segs.length;
  out.narrowActiveSeg = segs.map((s) => s.classList.contains('on'));
  clear();
  segs[1].click();
  out.narrowSelect = last('pv_select_tab');
  clear();
  segs[1].querySelector('.pv-split-seg-close').click();
  out.narrowClose = last('pv_close_tab');

  // 7. Narrow tab sheet: a split pair is one card with two rows.
  push(pairTabs());
  clear();
  document.getElementById('pv-tabcount').click();
  const sheet = document.getElementById('pv-tabsheet');
  out.sheetOpen = !sheet.hidden;
  out.sheetSplitCards = sheet.querySelectorAll('#pv-sheet-list .pv-sheet-split').length;
  out.sheetCards = sheet.querySelectorAll('#pv-sheet-list .pv-sheet-tab').length;
  const rows = Array.from(sheet.querySelectorAll('#pv-sheet-list .pv-sheet-split-row'));
  out.sheetRowCount = rows.length;
  out.sheetRowActive = rows.map((r) => r.classList.contains('on'));
  clear();
  rows[1].click();
  out.sheetRowSelect = last('pv_select_tab');
  out.sheetClosedAfterRow = sheet.hidden;

  // 8. Draggable HTML divider.
  push(pairTabs(), {
    splitWide: true, splitNarrow: false,
    areaRect: { x: 800, y: 156, w: 700, h: 600 },
    hostRect: { x: 800, y: 156, w: 347, h: 600 },
  });
  const divider = document.getElementById('pv-divider');
  out.dividerShown = !divider.hidden;
  out.dividerAxisClass = divider.classList.contains('h');
  out.dividerLeft = parseFloat(divider.style.left);
  out.dividerTop = parseFloat(divider.style.top);
  out.dividerWidth = parseFloat(divider.style.width);
  out.dividerHeight = parseFloat(divider.style.height);
  clear();
  divider.dispatchEvent(pointer('pointerdown', 1150, 300, 7));
  divider.dispatchEvent(pointer('pointermove', 5000, 300, 7));
  out.dividerRatioMove = last('pv_split_ratio');
  divider.dispatchEvent(pointer('pointerup', 5000, 300, 7));

  // 8b. The divider lives under zoom: var(--pv-inv), so its inline geometry is raw device px,
  // while pointer positions are still compared in CSS px.
  const zoomArea = { x: 800, y: 156, w: 700, h: 600 };
  window.__pvConfigSync({ zoom: 1.5 });
  push(pairTabs(), {
    splitWide: true, splitNarrow: false,
    areaRect: zoomArea,
    hostRect: { x: 800, y: 156, w: 347, h: 600 },
  });
  const zoomDivider = document.getElementById('pv-divider');
  out.zoomDividerLeft = parseFloat(zoomDivider.style.left);
  out.zoomDividerTop = parseFloat(zoomDivider.style.top);
  out.zoomDividerWidth = parseFloat(zoomDivider.style.width);
  out.zoomDividerHeight = parseFloat(zoomDivider.style.height);
  const zoomUsable = zoomArea.w / 1.5 - 6 / 1.5;
  const zoomTarget = 0.6;
  const zoomClientX = zoomArea.x / 1.5 + zoomUsable * zoomTarget;
  clear();
  zoomDivider.dispatchEvent(pointer('pointerdown', zoomClientX, 300, 8));
  zoomDivider.dispatchEvent(pointer('pointermove', zoomClientX, 300, 8));
  out.zoomDividerRatio = last('pv_split_ratio');
  out.zoomDividerDraggingLeft = parseFloat(zoomDivider.style.left);
  zoomDivider.dispatchEvent(pointer('pointerup', zoomClientX, 300, 8));
  window.__pvConfigSync({ zoom: 1 });

  // 9. Browser Settings checkbox.
  window.__pvConfigSync({ pvSplitDrag: true });
  const setting = document.getElementById('pbs-splitdrag');
  out.settingExists = !!setting;
  clear();
  setting.click();
  out.settingMsg = last('pv_set_config_key');

  // 10. Drag a tab to the left edge of the page area.
  window.__pvConfigSync({ pvSplitDrag: true });
  push(singleTabs(), {
    splitWide: false, splitNarrow: false,
    areaRect: { x: 50, y: 156, w: 1200, h: 600 },
    hostRect: { x: 50, y: 156, w: 1200, h: 600 },
  });
  clear();
  const dragTab = document.querySelector('#pv-tabs .pv-tab[data-tab-id="2"]');
  dragTab.dispatchEvent(pointer('pointerdown', 100, 80, 11));
  document.dispatchEvent(pointer('pointermove', 100, 250, 11));
  out.dragHint = last('pv_split_hint');
  document.dispatchEvent(pointer('pointerup', 100, 250, 11));
  out.dragDrop = last('pv_split_drop');

  // Same drag with the setting off: no hint, no drop.
  window.__pvConfigSync({ pvSplitDrag: false });
  push(singleTabs(), {
    splitWide: false, splitNarrow: false,
    areaRect: { x: 50, y: 156, w: 1200, h: 600 },
    hostRect: { x: 50, y: 156, w: 1200, h: 600 },
  });
  clear();
  const dragTabOff = document.querySelector('#pv-tabs .pv-tab[data-tab-id="2"]');
  dragTabOff.dispatchEvent(pointer('pointerdown', 100, 80, 12));
  document.dispatchEvent(pointer('pointermove', 100, 250, 12));
  out.dragHintOff = last('pv_split_hint');
  document.dispatchEvent(pointer('pointerup', 100, 250, 12));
  out.dragDropOff = last('pv_split_drop');

  document.getElementById('test-result').textContent = JSON.stringify(out);
`);

assert.strictEqual(out.stripSplitCount, 1, 'one .pv-split frame in the tab strip');
assert.deepStrictEqual(out.stripPairIds, ['1', '2'], 'pair/frame order matches tabs');
assert.deepStrictEqual(out.stripActiveIds, ['1'], 'active tab keeps .active');
assert.deepStrictEqual(out.stripSelect, { cmd: 'pv_select_tab', tab: 2 }, 'clicking the second tab selects it');

for (const label of ['Separate split view', 'Close other view', 'Reverse position', 'Change to stacked view']) {
  assert(out.splitMenuLabels.includes(label), 'split tab menu includes ' + label);
}
assert.deepStrictEqual(out.separateMsg, { cmd: 'pv_split_separate', tab: 2 }, 'i0 separates the split');

assert.strictEqual(out.splitBtnShown, true, '#pv-split-btn is visible for an active split tab');
for (const label of ['Separate split view', 'Close other view', 'Reverse position', 'Change to stacked view']) {
  assert(out.splitBtnMenuLabels.includes(label), 'split button menu includes ' + label);
}
assert.strictEqual(out.splitBtnHiddenNoSplit, true, '#pv-split-btn hides without a split');

assert.strictEqual(out.activeMenuHasAdd, true, 'active tab menu offers Add tab to new split view');
assert(out.pickerLabels.includes('Choose a tab to split with'), 'picker has the chooser header');
assert(out.pickerLabels.includes('Site 2 Title'), 'picker lists the other eligible tab');
assert.deepStrictEqual(out.addSplitMsg, { cmd: 'pv_split_with', left: 1, right: 2, axis: 'h' }, 'picker creates the split with the active tab on the left');
assert.strictEqual(out.inactiveMenuHasNewWithCurrent, true, 'inactive tab menu offers New split view with current tab');
assert.deepStrictEqual(out.newWithCurrentMsg, { cmd: 'pv_split_with', left: 1, right: 2, axis: 'h' }, 'inactive tab starts split with the current tab');

assert.strictEqual(out.narrowBarShown, true, 'narrow mode shows #pv-split-bar');
assert.strictEqual(out.narrowBodyClass, true, 'narrow mode marks body.pv-split-narrow');
assert.strictEqual(out.narrowSegCount, 2, 'narrow switcher has two segments');
assert.deepStrictEqual(out.narrowActiveSeg, [true, false], 'only the active segment is marked on');
assert.deepStrictEqual(out.narrowSelect, { cmd: 'pv_select_tab', tab: 2 }, 'clicking a segment selects its tab');
assert.deepStrictEqual(out.narrowClose, { cmd: 'pv_close_tab', tab: 2 }, 'clicking × closes that tab');

assert.strictEqual(out.sheetOpen, true, 'tab sheet opens');
assert.strictEqual(out.sheetSplitCards, 1, 'the tab sheet draws one split card');
assert.strictEqual(out.sheetCards, 1, 'the pair is not repeated as two single cards');
assert.strictEqual(out.sheetRowCount, 2, 'the split card has two rows');
assert.deepStrictEqual(out.sheetRowActive, [true, false], 'the active row is highlighted');
assert.deepStrictEqual(out.sheetRowSelect, { cmd: 'pv_select_tab', tab: 2 }, 'clicking a row selects its tab');
assert.strictEqual(out.sheetClosedAfterRow, true, 'selecting from the sheet closes it');

assert.strictEqual(out.dividerShown, true, 'wide split shows #pv-divider');
assert.strictEqual(out.dividerAxisClass, true, 'side-by-side split uses the h divider');
assert.strictEqual(out.dividerLeft, 1147, 'divider left matches the ratio formula');
assert.strictEqual(out.dividerTop, 156, 'divider top matches the area');
assert.strictEqual(out.dividerWidth, 6, 'divider width is the 6px gap');
assert.strictEqual(out.dividerHeight, 600, 'divider height matches the area');
assert(out.dividerRatioMove && Math.abs(out.dividerRatioMove.ratio - 0.75) < 1e-6, 'divider drag sends a clamped ratio');

assert.strictEqual(out.zoomDividerLeft, 1147, 'under zoom the divider left is raw device px (not divided by zoom)');
assert.strictEqual(out.zoomDividerTop, 156, 'under zoom the divider top is raw device px');
assert.strictEqual(out.zoomDividerWidth, 6, 'under zoom the divider keeps the raw 6px gap');
assert.strictEqual(out.zoomDividerHeight, 600, 'under zoom the divider height is raw device px');
assert(out.zoomDividerRatio && Math.abs(out.zoomDividerRatio.ratio - 0.6) < 1e-6, 'pointermove in CSS px maps to the zoomed ratio');
assert(Math.abs(out.zoomDividerDraggingLeft - (800 + (700 - 6) * 0.6)) < 1e-6, 'dragging repositions the divider in raw device px');

assert(out.dragHint && out.dragHint.edge === 'left', 'dragging to the left edge sends pv_split_hint left');
assert.deepStrictEqual(out.dragDrop, { cmd: 'pv_split_drop', tab: 2, edge: 'left' }, 'dropping at the left edge sends pv_split_drop');
assert.strictEqual(out.dragHintOff, null, 'pvSplitDrag=false sends no hint');
assert.strictEqual(out.dragDropOff, null, 'pvSplitDrag=false sends no drop');

assert.strictEqual(out.settingExists, true, '#pbs-splitdrag exists in Browser Settings');
assert.deepStrictEqual(out.settingMsg, { cmd: 'pv_set_config_key', key: 'pvSplitDrag', value: false }, 'the checkbox sends pvSplitDrag');

console.log('split-tabs ok');
