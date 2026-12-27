// Checks for Edge-style vertical tabs across detached, fill, and docked modes:
// `node tests/vertical-tabs.js`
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
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hl-vtabs-'));

function buildPage(testFn, detached) {
  const stub = '<script>window.ipc = { postMessage(m){ (window.__sent = window.__sent || []).push(m); } };</script>';
  const body = detached
    ? '<body data-theme="light" data-window="browser">' + stub
    : '<body data-theme="light">' + stub;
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

function runDom(html, name, size) {
  const file = path.join(tmp, name + '.html');
  fs.writeFileSync(file, html);
  const dom = cp.execFileSync(CHROME, [
    '--headless=new', '--no-sandbox', '--disable-gpu',
    '--window-size=' + (size || '1400,900'),
    '--virtual-time-budget=3000', '--dump-dom', 'file://' + file,
  ], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
  const m = dom.match(/<pre id="test-result"[^>]*>([\s\S]*?)<\/pre>/);
  assert(m, name + ': test-result missing');
  const text = m[1]
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'").replace(/&amp;/g, '&');
  return JSON.parse(text);
}

async function detachedVerticalTest(lang) {
  const out = {};
  try {
    window.__boot({
      config: { lang, theme: 'light', pvVertical: true, pvVtabCollapsed: false, pvVtabWidth: 240, pvVtabAutoExpand: true },
      browserWindow: true,
      osTheme: 'light',
    });
    window.__sent = [];
    const msgs = () => (window.__sent || []).map((r) => { try { return JSON.parse(r); } catch (_) { return null; } }).filter(Boolean);
    window.__previewState({
      open: true, undocked: true, width: 1400,
      containers: [{ id: 1, name: 'Personal', color: 'pink' }],
      tabs: [
        { id: 1, kind: 'web', url: 'https://example.com', title: 'Example Pinned', pinned: true, active: false },
        { id: 2, kind: 'web', url: 'https://github.com', title: 'GitHub', container: 1, active: true },
        { id: 3, kind: 'web', url: 'https://docs.rs', title: 'Docs.rs', container: 1, active: false },
      ],
      groups: [],
    });
    const chrome = document.getElementById('pv-chrome');
    const vtabs = document.getElementById('pv-vtabs');
    const vbtn = document.getElementById('pv-vertical-btn');
    const winctl = document.getElementById('pv-winctl');
    const pinned = document.getElementById('pv-vtabs-pinned');
    const list = document.getElementById('pv-vtabs-list');
    const bset = document.getElementById('pv-bsettings');
    bset.hidden = false;

    const cr = chrome.getBoundingClientRect();
    const vr = vtabs.getBoundingClientRect();
    const br = bset.getBoundingClientRect();
    out.ih = window.innerHeight;
    out.chromeH = cr.height;
    out.vtabsDisplay = getComputedStyle(vtabs).display;
    out.vtabsHidden = vtabs.hidden;
    out.vtabsLeft = vr.left;
    out.vtabsTop = vr.top;
    out.vtabsWidth = vr.width;
    out.vtabsBottom = vr.bottom;
    out.vbtnDisplay = getComputedStyle(vbtn).display;
    out.vbtnOn = vbtn.classList.contains('on');
    out.winctlDisplay = getComputedStyle(winctl).display;
    out.winctlParent = winctl.parentElement.id;
    out.pinnedCount = pinned.querySelectorAll('.pv-vtab.pinned').length;
    out.regularCount = list.querySelectorAll('.pv-vtab').length;
    out.bsetLeft = br.left;
    out.bsetTop = br.top;
    out.bsetBottom = br.bottom;

    const regItems = list.querySelectorAll('.pv-vtab');
    const actBefore = getComputedStyle(regItems[0], '::before');
    const inactBefore = getComputedStyle(regItems[1], '::before');
    out.ctxActiveTop = actBefore.top;
    out.ctxActiveBg = actBefore.backgroundColor;
    out.ctxInactiveTop = inactBefore.top;
    out.ctxInactiveBg = inactBefore.backgroundColor;

    // Close button on regular tab sends pv_close_tab
    window.__sent = [];
    const closeBtn = list.querySelector('.pv-vtab-close');
    out.hasCloseBtn = !!closeBtn;
    if (closeBtn) closeBtn.click();
    out.closeMsg = msgs().find((m) => m.cmd === 'pv_close_tab') || null;

    // New tab button sends pv_new_tab
    window.__sent = [];
    document.getElementById('pv-vtabs-newtab').click();
    out.newTabMsg = msgs().find((m) => m.cmd === 'pv_new_tab') || null;

    // Collapse button sends pv_set_config_key pvVtabCollapsed: true
    window.__sent = [];
    document.getElementById('pv-vtabs-pin').click();
    out.collapseMsg = msgs().find((m) => m.cmd === 'pv_set_config_key' && m.key === 'pvVtabCollapsed') || null;

    // Simulate collapsed state + hover expand: never sends pv_overlay: true!
    window.__sent = [];
    window.__pvConfigSync({ pvVtabCollapsed: true });
    await new Promise((r) => setTimeout(r, 220));
    out.collapsedW = vtabs.getBoundingClientRect().width;
    vtabs.dispatchEvent(new Event('mouseenter'));
    await new Promise((r) => setTimeout(r, 220));
    out.hoverMsg = msgs().find((m) => m.cmd === 'pv_vtab_hover') || null;
    out.overlayMsgOnHover = msgs().find((m) => m.cmd === 'pv_overlay' && m.over === true) || null;
    out.ok = true;
  } catch (e) {
    out.ok = false;
    out.error = String(e && e.stack || e);
  }
  document.getElementById('test-result').textContent = JSON.stringify(out);
}

async function dockedAndFillTest(lang) {
  const out = {};
  try {
    window.__boot({
      config: { lang, theme: 'light', pvVertical: true, pvVtabCollapsed: false, pvVtabWidth: 220, zoom: 1, previewWidth: 500 },
      osTheme: 'light',
      projects: [], sessions: [], fonts: [],
    });
    window.__previewState({
      open: true, undocked: false, fill: false, width: 500,
      tabs: [{ id: 1, kind: 'web', url: 'https://example.com', title: 'Example', active: true }],
      groups: [],
    });
    const chrome = document.getElementById('pv-chrome');
    const vtabs = document.getElementById('pv-vtabs');
    const bset = document.getElementById('pv-bsettings');
    bset.hidden = false;
    out.docked = {
      chromeH: chrome.getBoundingClientRect().height,
      chromeW: chrome.getBoundingClientRect().width,
      vtabsTop: vtabs.getBoundingClientRect().top,
      vtabsLeft: vtabs.getBoundingClientRect().left,
      vtabsW: vtabs.getBoundingClientRect().width,
      bsetLeft: bset.getBoundingClientRect().left,
      bsetTop: bset.getBoundingClientRect().top,
      bsetW: bset.getBoundingClientRect().width,
    };

    window.__previewState({
      open: true, undocked: false, fill: true, width: 500,
      tabs: [{ id: 1, kind: 'web', url: 'https://example.com', title: 'Example', active: true }],
      groups: [],
    });
    bset.hidden = false;
    out.fill = {
      chromeH: chrome.getBoundingClientRect().height,
      vtabsTop: vtabs.getBoundingClientRect().top,
      vtabsLeft: vtabs.getBoundingClientRect().left,
      vtabsW: vtabs.getBoundingClientRect().width,
      bsetLeft: bset.getBoundingClientRect().left,
      bsetTop: bset.getBoundingClientRect().top,
      bsetBottom: bset.getBoundingClientRect().bottom,
      ih: window.innerHeight,
    };
    out.ok = true;
  } catch (e) {
    out.ok = false;
    out.error = String(e && e.stack || e);
  }
  document.getElementById('test-result').textContent = JSON.stringify(out);
}

for (const lang of ['en', 'fa']) {
  const fn = new Function('return (' + detachedVerticalTest.toString() + ')(' + JSON.stringify(lang) + ')');
  const r = runDom(buildPage(fn, true), 'detached-' + lang);
  assert(r.ok, 'detached ' + lang + ' failed: ' + r.error);
  assert.strictEqual(r.vtabsHidden, false, lang + ' detached: vtabs visible');
  assert.notStrictEqual(r.vtabsDisplay, 'none', lang + ' detached: vtabs display not none');
  assert.strictEqual(Math.round(r.chromeH), 46, lang + ' detached: chrome height is 46');
  assert.strictEqual(Math.round(r.vtabsLeft), 0, lang + ' detached: vtabs at left 0');
  assert.strictEqual(Math.round(r.vtabsTop), 46, lang + ' detached: vtabs top 46');
  assert.strictEqual(Math.round(r.vtabsWidth), 240, lang + ' detached: vtabs width 240');
  assert.strictEqual(Math.round(r.vtabsBottom), r.ih, lang + ' detached: vtabs reaches bottom');
  assert.notStrictEqual(r.vbtnDisplay, 'none', lang + ' detached: vertical toggle button visible');
  assert.strictEqual(r.vbtnOn, true, lang + ' detached: vertical toggle button active');
  assert.notStrictEqual(r.winctlDisplay, 'none', lang + ' detached: window controls visible');
  assert.strictEqual(r.winctlParent, 'pv-head-row', lang + ' detached: window controls moved to head row');
  assert.strictEqual(r.pinnedCount, 1, lang + ' detached: 1 pinned tab');
  assert.strictEqual(r.regularCount, 2, lang + ' detached: 2 regular tabs');
  assert.strictEqual(Math.round(r.bsetLeft), 240, lang + ' detached: panel starts after sidebar');
  assert.strictEqual(Math.round(r.bsetTop), 46, lang + ' detached: panel starts below toolbar');
  assert.strictEqual(Math.round(r.bsetBottom), r.ih, lang + ' detached: panel reaches bottom');
  assert.strictEqual(r.ctxActiveTop, '17px', lang + ' detached: active container bar centered');
  assert.strictEqual(r.ctxInactiveTop, '17px', lang + ' detached: inactive container bar centered');
  assert.notStrictEqual(r.ctxActiveBg, 'rgba(0, 0, 0, 0)', lang + ' detached: active container bar colored');
  assert.notStrictEqual(r.ctxInactiveBg, 'rgba(0, 0, 0, 0)', lang + ' detached: inactive container bar colored');
  assert.strictEqual(r.hasCloseBtn, true, lang + ' detached: close button rendered');
  assert(r.closeMsg && r.closeMsg.tab === 2, lang + ' detached: close button sends pv_close_tab');
  assert(r.newTabMsg, lang + ' detached: new tab button sends pv_new_tab');
  assert(r.collapseMsg && r.collapseMsg.value === true, lang + ' detached: collapse sends pvVtabCollapsed: true');
  assert.strictEqual(Math.round(r.collapsedW), 48, lang + ' detached: collapsed width is 48');
  assert(r.hoverMsg && r.hoverMsg.hover === true, lang + ' detached: hover sends pv_vtab_hover: true');
  assert.strictEqual(r.overlayMsgOnHover, null, lang + ' detached: hover never sends pv_overlay: true');
}

for (const lang of ['en', 'fa']) {
  const fn = new Function('return (' + dockedAndFillTest.toString() + ')(' + JSON.stringify(lang) + ')');
  const r = runDom(buildPage(fn, false), 'docked-fill-' + lang);
  assert(r.ok, 'docked/fill ' + lang + ' failed: ' + r.error);
  assert.strictEqual(Math.round(r.docked.chromeH), 74, lang + ' docked: chrome height is 74');
  assert.strictEqual(Math.round(r.docked.vtabsTop), 120, lang + ' docked: vtabs top is 120');
  assert.strictEqual(Math.round(r.docked.vtabsW), 220, lang + ' docked: vtabs width is 220');
  assert.strictEqual(Math.round(r.docked.bsetTop), 120, lang + ' docked: panel top is 120');
  assert.strictEqual(Math.round(r.docked.bsetLeft), Math.round(r.docked.vtabsLeft + r.docked.vtabsW),
    lang + ' docked: panel sits immediately right of sidebar');
  assert.strictEqual(Math.round(r.fill.chromeH), 46, lang + ' fill: chrome height is 46');
  assert.strictEqual(Math.round(r.fill.vtabsLeft), 0, lang + ' fill: vtabs at left 0');
  assert.strictEqual(Math.round(r.fill.vtabsTop), 82, lang + ' fill: vtabs top is 82');
  assert.strictEqual(Math.round(r.fill.bsetLeft), 220, lang + ' fill: panel starts after sidebar');
  assert.strictEqual(Math.round(r.fill.bsetTop), 82, lang + ' fill: panel top is 82');
  assert.strictEqual(Math.round(r.fill.bsetBottom), r.fill.ih, lang + ' fill: panel reaches bottom');
}

console.log('vertical-tabs ok');
