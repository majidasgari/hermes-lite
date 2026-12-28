// Checks for the Hermes Browser status bar (#pv-statusbar): `node tests/status-bar.js`
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');
const assert = require('assert');

const CHROME = '/usr/bin/google-chrome-stable';
const root = path.join(__dirname, '..');
const mainRs = fs.readFileSync(path.join(root, 'src', 'main.rs'), 'utf8');
const qtH = fs.readFileSync(path.join(root, 'qt', 'hermes_qt.h'), 'utf8');
const qtCpp = fs.readFileSync(path.join(root, 'qt', 'hermes_qt.cpp'), 'utf8');
const qtFfi = fs.readFileSync(path.join(root, 'src', 'qt_ffi.rs'), 'utf8');
const indexHtml = fs.readFileSync(path.join(root, 'ui', 'index.html'), 'utf8');
const appCss = fs.readFileSync(path.join(root, 'ui', 'app.css'), 'utf8');
const appJs = fs.readFileSync(path.join(root, 'ui', 'app.js'), 'utf8');

// Static contracts
assert(qtH.includes('hq_adblock_blocked_count'), 'qt header declares hq_adblock_blocked_count');
assert(qtCpp.includes('g_adblock_blocked.fetch_add'), 'adblock interceptor increments counter');
assert(qtFfi.includes('pub fn adblock_blocked_count()'), 'qt_ffi exposes adblock_blocked_count');
assert(mainRs.includes('const PV_STATUSBAR_H: i32 = 26;'), 'PV_STATUSBAR_H is 26');
assert(mainRs.includes('"pv_statusbar_toggle"'), 'Rust handles pv_statusbar_toggle');
assert(mainRs.includes('"pv_proxy_toggle"'), 'Rust handles pv_proxy_toggle');
assert(mainRs.includes('"pv_zoom_set"'), 'Rust handles pv_zoom_set');
assert(mainRs.includes('PvShortcut::StatusBar'), 'Ctrl+Shift+S shortcut exists');
assert(mainRs.includes('window.__pvStatusBar'), 'Rust pushes live status bar updates');
assert(indexHtml.includes('id="pv-statusbar"'), 'status bar element exists');
assert(indexHtml.includes('id="pbs-statusbar"'), 'browser settings checkbox exists');
assert(indexHtml.includes('id="set-statusbar"'), 'main settings checkbox exists');
assert(appCss.includes(':not(#pv-statusbar)'), 'detached allow-list includes #pv-statusbar');
assert(appCss.includes('body.pv-htmlfs #titlebar, body.pv-htmlfs #pv-chrome, body.pv-htmlfs #pv-vtabs, body.pv-htmlfs #pv-statusbar'), 'htmlfs hides #pv-statusbar');
assert(appJs.includes('showStatusBar: true'), 'default config enables status bar');

const mdJs = fs.readFileSync(path.join(root, 'ui', 'markdown.js'), 'utf8');
const colorJs = fs.readFileSync(path.join(root, 'ui', 'session-color.js'), 'utf8');
const pureJs = fs.readFileSync(path.join(root, 'ui', 'pure-icons.js'), 'utf8');

function runPage(name, fn, size, browserWin) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hl-sb-'));
  const file = path.join(tmp, name + '.html');
  const stub = '<script>window.ipc = { postMessage(m){ (window.__sent = window.__sent || []).push(m); } };</script>';
  const body = browserWin
    ? '<body data-theme="light" data-window="browser">' + stub
    : '<body data-theme="light">' + stub;
  const html = indexHtml
    .replace('<body data-theme="light">', () => body)
    .replace('/*__CSS__*/', () => appCss)
    .replace('/*__PURE__*/', () => pureJs)
    .replace('/*__COLOR__*/', () => colorJs)
    .replace('/*__MD__*/', () => mdJs)
    .replace('/*__APP__*/', () => appJs)
    .replace('</body>', () => '<pre id="test-result"></pre><script>(' + fn.toString() + ')()</script></body>');
  fs.writeFileSync(file, html);
  const dom = cp.execFileSync(CHROME, [
    '--headless=new', '--no-sandbox', '--disable-gpu',
    '--window-size=' + (size || '1280,800'),
    '--virtual-time-budget=3000', '--dump-dom', 'file://' + file,
  ], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
  const m = dom.match(/<pre id="test-result"[^>]*>([\s\S]*?)<\/pre>/);
  assert(m, name + ': test-result missing');
  const text = m[1]
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'").replace(/&amp;/g, '&');
  return JSON.parse(text);
}

const r = runPage('detached-sb', function () {
  const out = {};
  try {
  window.__boot({
    config: { lang: 'en', theme: 'light', showStatusBar: true, proxyOn: true, adBlock: true },
    browserWindow: true,
    osTheme: 'light',
  });
  window.__sent = [];
  const msgs = () => window.__sent.map((x) => { try { return JSON.parse(x); } catch (_) { return null; } }).filter(Boolean);

  window.__previewState({
    open: true, undocked: true, width: 1280,
    showStatusBar: true, statusBarH: 26,
    adblock: true, adblockBlocked: 14, proxyOn: true,
    activeDownloads: 2,
    sessions: [{ id: 1, name: 'Work', color: 'blue' }],
    activeSession: 1,
    containers: [{ id: 1, name: 'Personal', color: 'pink' }],
    tabs: [
      { id: 1, kind: 'web', url: 'https://github.com/nous', title: 'GitHub', active: true, container: 1, zoom: 1.25, playingAudio: true, muted: false },
      { id: 2, kind: 'web', url: 'https://example.com', title: 'Example', active: false },
    ],
  });

  const sb = document.getElementById('pv-statusbar');
  const bset = document.getElementById('pv-bsettings');
  bset.hidden = false;
  const sr = sb.getBoundingClientRect();
  const br = bset.getBoundingClientRect();
  out.ih = window.innerHeight;
  out.sbHiddenOn = sb.hidden;
  out.sbH = Math.round(sr.height);
  out.sbBottom = Math.round(sr.bottom);
  out.panelBottomOn = Math.round(br.bottom);
  out.secSecure = document.getElementById('pvs-sec').classList.contains('secure');
  out.ctxText = document.getElementById('pvs-ctx-name').textContent;
  out.abNum = document.getElementById('pvs-adblock-n').textContent;
  out.dlNum = document.getElementById('pvs-dl-n').textContent;
  out.zoomText = document.getElementById('pvs-zoom-pct').textContent;
  out.tabsLbl = document.getElementById('pvs-tabs-lbl').textContent;
  out.audHidden = document.getElementById('pvs-audio').hidden;

  // Live hover & loading update
  window.__pvStatusBar({ status: 'loading', text: 'Loading…', hover: '', blocked: 19 });
  out.loadMsg = document.getElementById('pvs-msg').textContent;
  out.loadDotHidden = document.getElementById('pvs-load-dot').hidden;
  out.abNumLive = document.getElementById('pvs-adblock-n').textContent;

  window.__pvStatusBar({ status: '', text: '', hover: 'https://docs.rs/serde/latest' });
  out.hoverHost = document.querySelector('#pvs-msg .pvs-url-host').textContent;
  out.hoverRest = document.querySelector('#pvs-msg .pvs-url-rest').textContent;
  out.loadDotHiddenAfter = document.getElementById('pvs-load-dot').hidden;

  // Zoom live push
  window.__pvZoom(1, 1.5);
  out.zoomAfterPush = document.getElementById('pvs-zoom-pct').textContent;

  // Interactive clicks
  window.__sent = [];
  document.getElementById('pvs-adblock').click();
  document.getElementById('pvs-proxy').click();
  document.getElementById('pvs-dark').click();
  document.getElementById('pvs-pfont').click();
  document.getElementById('pvs-find').click();
  document.getElementById('pvs-dl').click();
  document.getElementById('pvs-zoom-in').click();
  document.getElementById('pvs-zoom-out').click();
  document.getElementById('pvs-zoom-pct').click();
  out.cmds = msgs().map((m) => m.cmd + (m.key ? ':' + m.key : '') + ('dir' in m ? ':' + m.dir : ''));

  // Disable via Browser Settings checkbox & state push
  window.__pvConfigSync({ showStatusBar: true });
  const cb = document.getElementById('pbs-statusbar');
  out.cbChecked = cb ? cb.checked : null;
  window.__previewState({
    open: true, undocked: true, width: 1280,
    showStatusBar: false, statusBarH: 26,
    tabs: [{ id: 1, kind: 'web', url: 'https://github.com/nous', title: 'GitHub', active: true }],
  });
  out.sbHiddenOff = sb.hidden;
  bset.hidden = false;
  out.panelBottomOff = Math.round(bset.getBoundingClientRect().bottom);

  document.getElementById('test-result').textContent = JSON.stringify(out);
  } catch (e) {
    document.getElementById('test-result').textContent = JSON.stringify({ error: String(e && e.stack || e) });
  }
}, '1280,800', true);

if (r.error) throw new Error(r.error);
assert.strictEqual(r.sbHiddenOn, false, 'status bar visible when enabled');
assert.strictEqual(r.sbH, 26, 'status bar is 26px tall');
assert.strictEqual(r.sbBottom, r.ih, 'status bar sits at bottom edge');
assert.strictEqual(r.panelBottomOn, r.ih - 26, 'panels leave 26px for status bar when enabled');
assert.strictEqual(r.secSecure, true, 'HTTPS shows secure lock');
assert.strictEqual(r.ctxText, 'Personal', 'container badge shown');
assert.strictEqual(r.abNum, '14', 'initial blocked count shown');
assert.strictEqual(r.dlNum, '2', 'active downloads count shown');
assert.strictEqual(r.zoomText, '125%', 'zoom badge reflects active tab zoom');
assert.strictEqual(r.tabsLbl, 'Work · 2', 'session and tab count shown');
assert.strictEqual(r.audHidden, false, 'audio button shown when playing');
assert.strictEqual(r.loadMsg, 'Loading…', 'loading status shown');
assert.strictEqual(r.loadDotHidden, false, 'loading dot pulses while loading');
assert.strictEqual(r.abNumLive, '19', 'live blocked count updates');
assert.strictEqual(r.hoverHost, 'https://docs.rs', 'hover URL host highlighted');
assert.strictEqual(r.hoverRest, '/serde/latest', 'hover URL path muted');
assert.strictEqual(r.loadDotHiddenAfter, true, 'loading dot hides after load');
assert.strictEqual(r.zoomAfterPush, '150%', '__pvZoom updates status bar zoom');
assert.deepStrictEqual(r.cmds, [
  'pv_adblock_toggle',
  'pv_proxy_toggle',
  'pv_set_config_key:webForceDark',
  'pv_set_config_key:webPersianFont',
  'pv_find_open',
  'pv_downloads_tab',
  'pv_zoom:1',
  'pv_zoom:-1',
  'pv_zoom:0',
], 'all status bar buttons emit expected IPC commands');
assert.strictEqual(r.cbChecked, true, 'settings checkbox reflects enabled state');
assert.strictEqual(r.sbHiddenOff, true, 'status bar hides when disabled');
assert.strictEqual(r.panelBottomOff, r.ih, 'panels reclaim full height when disabled');

console.log('status-bar ok');
