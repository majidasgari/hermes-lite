// Checks for automatic mobile-type tab holding when tabs get too narrow:
// `node tests/mobile-tabs.js`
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

function runPage(bodyAttr, winSize, scriptBody) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hl-mobile-tabs-'));
  const stub = '<script>window.__sent = []; window.ipc = { postMessage(s) { window.__sent.push(s); } };</script>';
  const html = indexHtml
    .replace('<body data-theme="light">', () => `<body ${bodyAttr}>${stub}`)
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
  const file = path.join(tmp, 'mobile-tabs.html');
  fs.writeFileSync(file, html);
  const dom = cp.execFileSync(CHROME, [
    '--headless=new', '--no-sandbox', '--disable-gpu',
    `--window-size=${winSize}`, '--virtual-time-budget=2500',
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

const makeTabsFn = `
  function makeTabs(n, activeIdx = 0) {
    const out = [];
    for (let i = 0; i < n; i++) {
      out.push({
        id: i + 1,
        kind: 'web',
        url: 'https://site' + (i + 1) + '.example.com/',
        title: 'Site ' + (i + 1) + ' Title',
        status: '',
        active: i === activeIdx,
        can_back: false,
        can_forward: false,
        pinned: false,
        private: false,
        container: 0,
        group: 0,
      });
    }
    return out;
  }
  function pushTabs(width, tabs, opts = {}) {
    window.__previewState(Object.assign({
      open: true,
      undocked: !!opts.undocked,
      fill: !!opts.fill,
      width,
      activeSession: 1,
      sessions: [{ id: 1, name: '', color: 'blue', active: true, isDefault: true, tabCount: tabs.length, contentTabCount: tabs.length, pinnedCount: 0, playingAudio: false, projectId: '' }],
      tabs,
      groups: opts.groups || [],
      containers: opts.containers || [],
    }, opts.extra || {}));
  }
  function snap() {
    const chrome = document.getElementById('pv-chrome');
    const row = document.getElementById('pv-tabs-row');
    const tabsEl = document.getElementById('pv-tabs');
    const activePill = document.getElementById('pv-tab-active');
    const activeLbl = document.getElementById('pv-tab-active-label');
    const countEl = document.getElementById('pv-tabcount');
    const countN = document.getElementById('pv-tabcount-n');
    const sheet = document.getElementById('pv-tabsheet');
    const cards = document.querySelectorAll('#pv-sheet-list .pv-sheet-tab:not(.pv-sheet-new)');
    return {
      narrow: chrome.classList.contains('narrow'),
      tabsDisplay: getComputedStyle(tabsEl).display,
      activeDisplay: getComputedStyle(activePill).display,
      activeLabel: activeLbl.textContent,
      activeOn: activePill.classList.contains('on'),
      countDisplay: getComputedStyle(countEl).display,
      countText: countN.textContent,
      sheetHidden: sheet.hidden,
      cardCount: cards.length,
      rowOverflow: row.scrollWidth - row.clientWidth,
      rowClientW: row.clientWidth,
    };
  }
`;

// 1) Medium docked pane (600px): 2 tabs desktop -> 6 tabs mobile -> sheet toggle -> back to 2 tabs desktop.
const docked = runPage('data-theme="light"', '1400,900', `
  ${makeTabsFn}
  const out = {};
  window.__boot({ config: { lang: 'en', theme: 'light', previewWidth: 600 }, osTheme: 'light' });

  pushTabs(600, makeTabs(2, 1));
  out.twoTabs = snap();

  pushTabs(600, makeTabs(6, 2));
  out.sixTabs = snap();

  document.getElementById('pv-tab-active').click();
  out.sheetOpen = snap();

  document.getElementById('pv-tab-active').click();
  out.sheetClosed = snap();

  // Open again, then shrink tab count back to 2 -> should exit mobile mode and close sheet.
  document.getElementById('pv-tab-active').click();
  pushTabs(600, makeTabs(2, 0));
  out.backToTwo = snap();

  // Narrow docked pane (360px) with 1 tab -> stays mobile with no horizontal overflow.
  pushTabs(360, makeTabs(1, 0));
  out.narrowOne = snap();

  document.getElementById('test-result').textContent = JSON.stringify(out);
`);

assert.strictEqual(docked.twoTabs.narrow, false, '600px with 2 tabs stays desktop');
assert.notStrictEqual(docked.twoTabs.tabsDisplay, 'none');
assert.strictEqual(docked.twoTabs.activeDisplay, 'none');

assert.strictEqual(docked.sixTabs.narrow, true, '600px with 6 tabs switches to mobile tab holding');
assert.strictEqual(docked.sixTabs.tabsDisplay, 'none');
assert.strictEqual(docked.sixTabs.activeDisplay, 'flex');
assert.strictEqual(docked.sixTabs.activeLabel, 'Site 3 Title');
assert.strictEqual(docked.sixTabs.countDisplay, 'flex');
assert.strictEqual(docked.sixTabs.countText, '6');

assert.strictEqual(docked.sheetOpen.sheetHidden, false, 'clicking active pill opens tabsheet');
assert.strictEqual(docked.sheetOpen.activeOn, true);
assert.strictEqual(docked.sheetOpen.cardCount, 6);

assert.strictEqual(docked.sheetClosed.sheetHidden, true, 'clicking active pill again closes tabsheet');
assert.strictEqual(docked.sheetClosed.activeOn, false);

assert.strictEqual(docked.backToTwo.narrow, false, 'dropping back to 2 tabs exits mobile mode');
assert.strictEqual(docked.backToTwo.sheetHidden, true, 'exiting mobile mode closes tabsheet');

assert.strictEqual(docked.narrowOne.narrow, true, '360px pane stays mobile even with 1 tab');
assert(docked.narrowOne.rowOverflow <= 1, '360px narrow row has no horizontal overflow (got ' + docked.narrowOne.rowOverflow + ')');

// 2) Wide detached window (1280px): 4 tabs desktop -> 12 tabs mobile -> vertical tabs stay non-narrow.
const wide = runPage('data-theme="dark" data-window="browser"', '1280,820', `
  ${makeTabsFn}
  const out = {};
  window.__boot({ config: { lang: 'en', theme: 'dark' }, browserWindow: true, osTheme: 'dark' });

  pushTabs(1280, makeTabs(4, 0), { undocked: true });
  out.fourTabs = snap();

  pushTabs(1280, makeTabs(12, 5), { undocked: true });
  out.twelveTabs = snap();

  // Switch to vertical tabs with 12 tabs -> must stay non-narrow.
  window.__pvConfigSync({ pvVertical: true });
  pushTabs(1280, makeTabs(12, 5), { undocked: true });
  out.verticalTwelve = snap();

  document.getElementById('test-result').textContent = JSON.stringify(out);
`);

assert.strictEqual(wide.fourTabs.narrow, false, '1280px detached with 4 tabs stays desktop');
assert.strictEqual(wide.twelveTabs.narrow, true, '1280px detached with 12 tabs switches to mobile tab holding');
assert.strictEqual(wide.twelveTabs.countText, '12');
assert.strictEqual(wide.twelveTabs.activeLabel, 'Site 6 Title');
assert(wide.twelveTabs.rowOverflow <= 1, '1280px mobile tab row has no overflow');
assert.strictEqual(wide.verticalTwelve.narrow, false, 'vertical tabs stay non-narrow with 12 tabs');

// 3) Persian RTL docked pane (600px) with multiple sessions + containers:
//    sessions strip is full width above grid, containers strip is full width below grid,
//    cards use clean Chrome-Mobile .pv-sc-head + .pv-sc-foot, and header buttons work.
const sheetLayout = runPage('data-theme="light"', '1400,900', `
  ${makeTabsFn}
  const out = {};
  window.__boot({ config: { lang: 'fa', theme: 'light', previewWidth: 600 }, osTheme: 'light' });
  window.__previewState({
    open: true, undocked: false, fill: false, width: 600,
    activeSession: 1,
    sessions: [
      { id: 1, name: '', color: 'blue', active: true, isDefault: true, tabCount: 6, contentTabCount: 6, pinnedCount: 0, playingAudio: false, projectId: '' },
      { id: 2, name: 'هوش مصنوعی', color: 'purple', active: false, isDefault: false, tabCount: 2, contentTabCount: 2, pinnedCount: 0, playingAudio: false, projectId: '' },
      { id: 3, name: 'هرمس لایت', color: 'teal', active: false, isDefault: false, tabCount: 1, contentTabCount: 1, pinnedCount: 0, playingAudio: false, projectId: '' },
      { id: 4, name: 'هارت فال', color: 'pink', active: false, isDefault: false, tabCount: 5, contentTabCount: 5, pinnedCount: 0, playingAudio: false, projectId: '' },
    ],
    containers: [
      { id: 1, name: 'شخصی', color: 'blue' },
      { id: 2, name: 'dev', color: 'orange' },
    ],
    tabs: makeTabs(6, 1),
    groups: [],
  });
  document.getElementById('pv-tabcount').click();
  const sheet = document.getElementById('pv-tabsheet');
  const head = document.getElementById('pv-sheet-head');
  const sess = document.getElementById('pv-sheet-sessions');
  const list = document.getElementById('pv-sheet-list');
  const foot = document.getElementById('pv-sheet-foot');
  const sr = sheet.getBoundingClientRect();
  const hr = head.getBoundingClientRect();
  const ssr = sess.getBoundingClientRect();
  const lr = list.getBoundingClientRect();
  const fr = foot.getBoundingClientRect();
  const cards = [...list.querySelectorAll('.pv-sheet-tab')];
  out.sessHidden = sess.hidden;
  out.footHidden = foot.hidden;
  out.sessFullWidth = ssr.width >= sr.width - 4;
  out.footFullWidth = fr.width >= sr.width - 4;
  out.sessAboveList = ssr.bottom <= lr.top + 1;
  out.headAboveSess = hr.bottom <= ssr.top + 1;
  out.footBelowList = fr.top >= lr.bottom - 1;
  out.cardCount = cards.length;
  out.allCardsHaveHeader = cards.every((c) => !!c.querySelector('.pv-sc-head .pv-sheet-close'));
  out.noDashedInList = list.querySelectorAll('.pv-sheet-new').length === 0;
  out.noSessionsInList = list.querySelectorAll('.pv-sheet-sessions, .pv-sheet-schip').length === 0;
  out.noCtxInList = list.querySelectorAll('.pv-sheet-ctxrow, .pv-sheet-chip').length === 0;
  out.listOverflowX = list.scrollWidth - list.clientWidth;
  window.__sent = [];
  document.getElementById('pv-sheet-new-btn').click();
  out.newBtnClosed = sheet.hidden;
  out.newBtnMsg = (window.__sent || []).map((s) => JSON.parse(s)).find((m) => m.cmd === 'pv_new_tab');
  document.getElementById('pv-tabcount').click();
  document.getElementById('pv-sheet-close-btn').click();
  out.closeBtnClosed = sheet.hidden;
  document.getElementById('test-result').textContent = JSON.stringify(out);
`);

assert.strictEqual(sheetLayout.sessHidden, false, 'multi-session bar is visible');
assert.strictEqual(sheetLayout.footHidden, false, 'containers footer bar is visible');
assert.strictEqual(sheetLayout.sessFullWidth, true, 'sessions bar spans full sheet width');
assert.strictEqual(sheetLayout.footFullWidth, true, 'containers footer spans full sheet width');
assert.strictEqual(sheetLayout.headAboveSess, true, 'header sits above sessions bar');
assert.strictEqual(sheetLayout.sessAboveList, true, 'sessions bar sits above card grid');
assert.strictEqual(sheetLayout.footBelowList, true, 'containers bar sits below card grid');
assert.strictEqual(sheetLayout.cardCount, 6);
assert.strictEqual(sheetLayout.allCardsHaveHeader, true, 'every card has clean .pv-sc-head with close button');
assert.strictEqual(sheetLayout.noDashedInList, true, 'no dashed new-tab cards inside grid');
assert.strictEqual(sheetLayout.noSessionsInList, true, 'no session chips inside grid');
assert.strictEqual(sheetLayout.noCtxInList, true, 'no container chips inside grid');
assert(sheetLayout.listOverflowX <= 1, 'no horizontal overflow inside card grid');
assert.strictEqual(sheetLayout.newBtnClosed, true, 'header new-tab button closes sheet');
assert.deepStrictEqual(sheetLayout.newBtnMsg, { cmd: 'pv_new_tab' });
assert.strictEqual(sheetLayout.closeBtnClosed, true, 'header close button closes sheet');

console.log('mobile-tabs ok');
