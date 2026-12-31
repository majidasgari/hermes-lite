// Checks for the Hermes Browser connection error page: `node tests/error-page.js`
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');
const assert = require('assert');

const CHROME = '/usr/bin/google-chrome-stable';
const root = path.join(__dirname, '..');
const qtH = fs.readFileSync(path.join(root, 'qt', 'hermes_qt.h'), 'utf8');
const qtCpp = fs.readFileSync(path.join(root, 'qt', 'hermes_qt.cpp'), 'utf8');
const qtFfi = fs.readFileSync(path.join(root, 'src', 'qt_ffi.rs'), 'utf8');
const mainRs = fs.readFileSync(path.join(root, 'src', 'main.rs'), 'utf8');
const indexHtml = fs.readFileSync(path.join(root, 'ui', 'index.html'), 'utf8');
const css = fs.readFileSync(path.join(root, 'ui', 'app.css'), 'utf8');
const colorJs = fs.readFileSync(path.join(root, 'ui', 'session-color.js'), 'utf8');
const mdJs = fs.readFileSync(path.join(root, 'ui', 'markdown.js'), 'utf8');
const pureJs = fs.readFileSync(path.join(root, 'ui', 'pure-icons.js'), 'utf8');
const appJs = fs.readFileSync(path.join(root, 'ui', 'app.js'), 'utf8');

// ---- Static contract checks: C ABI struct order, signals, Rust handling ----
const hCbIdx = qtH.indexOf('void (*on_load)(');
const hErrIdx = qtH.indexOf('void (*on_load_error)(');
const hTitleIdx = qtH.indexOf('void (*on_title)(');
assert(hCbIdx > 0 && hErrIdx > hCbIdx && hTitleIdx > hErrIdx,
  'hermes_qt.h declares on_load_error between on_load and on_title');

const fCbIdx = qtFfi.indexOf('pub on_load:');
const fErrIdx = qtFfi.indexOf('pub on_load_error:');
const fTitleIdx = qtFfi.indexOf('pub on_title:');
assert(fCbIdx > 0 && fErrIdx > fCbIdx && fTitleIdx > fErrIdx,
  'qt_ffi.rs HqWebCallbacksRaw matches hermes_qt.h field order');

assert(qtCpp.includes('#include <QWebEngineLoadingInfo>'), 'qt shim includes QWebEngineLoadingInfo');
assert(qtCpp.includes('QWebEnginePage::loadingChanged'), 'qt shim connects loadingChanged');
assert(qtCpp.includes('QWebEnginePage::renderProcessTerminated'), 'qt shim connects renderProcessTerminated');
assert(qtCpp.includes('info.isErrorPage()'), 'qt shim ignores internal error-page commits');
assert(qtCpp.includes('info.isDownload()'), 'qt shim ignores aborted downloads');
assert(qtCpp.includes('ERR_INVALID_URL'), 'qt shim reports invalid URLs');
assert(qtCpp.includes('QWebEngineLoadingInfo::HttpStatusCodeDomain'),
  'qt shim defers HttpStatusCodeDomain so server HTML (e.g. Cloudflare 403) renders');
assert(mainRs.includes('fn classify_load_error('), 'main.rs defines classify_load_error');
assert(mainRs.includes('"pv_error_search" =>'), 'main.rs handles pv_error_search');
assert(mainRs.includes('t.error.borrow().is_none()'), 'sync_content hides native host on error');
assert(css.includes(':not(#pv-error)'), 'detached browser window allows #pv-error');

// ---- Headless Chrome DOM, layout & interaction checks ----
function runPage(bodyAttr, winSize, scriptBody) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hl-error-page-'));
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
  const file = path.join(tmp, 'error-page.html');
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

const commonHelpers = `
  const msgs = () => (window.__sent || []).map((r) => { try { return JSON.parse(r); } catch (_) { return null; } }).filter(Boolean);
  const last = (cmd) => { const h = msgs().filter((m) => m.cmd === cmd); return h.length ? h[h.length - 1] : null; };
  let nextTabId = 1;
  function setErr(err, extraTab = {}, extraState = {}) {
    const tid = extraTab.id != null ? extraTab.id : nextTabId++;
    window.__previewState(Object.assign({
      open: true, undocked: true, width: 1200, proxyOn: true, adblock: true,
      activeSession: 1,
      sessions: [{ id: 1, name: '', color: 'blue', active: true, isDefault: true, tabCount: 1, contentTabCount: 1, pinnedCount: 0, playingAudio: false, projectId: '' }],
      tabs: [Object.assign({ id: tid, kind: 'web', url: err.url, title: err.host || err.url, status: 'failed', active: true, can_back: true, can_forward: false, error: err }, extraTab)],
      groups: [],
    }, extraState));
  }
  function snap() {
    const p = document.getElementById('pv-error');
    const r = p.getBoundingClientRect();
    const sc = p.querySelector('.pve-scroll');
    return {
      hidden: p.hidden,
      top: r.top,
      bottom: r.bottom,
      ih: window.innerHeight,
      overflowX: sc ? sc.scrollWidth - sc.clientWidth : 0,
      cat: p.querySelector('.pve-card').dataset.cat,
      title: document.getElementById('pve-title').textContent,
      desc: document.getElementById('pve-desc').textContent,
      url: document.getElementById('pve-url').textContent,
      retryHidden: document.getElementById('pve-retry').hidden,
      proxyHidden: document.getElementById('pve-proxy').hidden,
      proxyText: document.getElementById('pve-proxy').textContent,
      searchHidden: document.getElementById('pve-search').hidden,
      adblockHidden: document.getElementById('pve-adblock').hidden,
      backHidden: document.getElementById('pve-back').hidden,
      tech: document.getElementById('pve-tech').textContent,
    };
  }
`;

// 1) English LTR detached browser window: all key categories + IPC checks.
const en = runPage('data-theme="light" data-window="browser"', '1280,820', `
  (function() {
    ${commonHelpers}
    const out = {};
    window.__boot({ config: { lang: 'en', theme: 'light' }, browserWindow: true, osTheme: 'light' });

    setErr({ url: 'https://example.com', host: 'example.com', category: 'offline', code: -106, domain: 2, rawError: 'ERR_INTERNET_DISCONNECTED', isLocal: false });
    out.offline = snap();

    setErr({ url: 'https://nosuchdomain.invalid', host: 'nosuchdomain.invalid', category: 'dns', code: -105, domain: 6, rawError: 'ERR_NAME_NOT_RESOLVED', isLocal: false });
    out.dns = snap();
    window.__sent = [];
    document.getElementById('pve-retry').click();
    out.retryMsg = last('pv_reload');
    document.getElementById('pve-search').click();
    out.searchMsg = last('pv_error_search');
    document.getElementById('pve-back').click();
    out.backMsg = last('pv_back');
    document.getElementById('pve-copy').click();
    out.copyMsg = last('copy');
    document.getElementById('pve-proxy').click();
    out.proxyMsg = last('pv_proxy_toggle');

    setErr({ url: 'http://:bad', host: '', category: 'invalid_url', code: -300, domain: 1, rawError: 'ERR_INVALID_URL', isLocal: false });
    out.invalid = snap();

    setErr({ url: 'https://openai.com', host: 'openai.com', category: 'proxy', code: -130, domain: 2, rawError: 'ERR_PROXY_CONNECTION_FAILED', isLocal: false });
    out.proxy = snap();

    setErr({ url: 'http://127.0.0.1:8788/missing', host: '127.0.0.1', category: 'not_found', code: 404, domain: 7, rawError: 'HTTP 404 Not Found', isLocal: true });
    out.notFound = snap();

    setErr({ url: 'http://127.0.0.1:8080/api', host: '127.0.0.1', category: 'refused', code: -102, domain: 2, rawError: 'ERR_CONNECTION_REFUSED', isLocal: true });
    out.refusedLocal = snap();

    setErr({ url: 'https://expired.badssl.com', host: 'expired.badssl.com', category: 'ssl', code: -201, domain: 3, rawError: 'ERR_CERT_DATE_INVALID', isLocal: false });
    out.ssl = snap();

    setErr({ url: 'https://ads.example.com', host: 'ads.example.com', category: 'blocked', code: -20, domain: 1, rawError: 'ERR_BLOCKED_BY_CLIENT', isLocal: false });
    out.blocked = snap();

    document.getElementById('test-result').textContent = JSON.stringify(out);
  })();
`);

assert.strictEqual(en.offline.hidden, false);
assert(Math.abs(en.offline.top - 78) < 1, 'detached error panel starts below 78px chrome');
assert(Math.abs(en.offline.bottom - en.offline.ih) < 1, 'detached error panel reaches bottom edge');
assert(en.offline.overflowX <= 1, 'no horizontal overflow in detached window');
assert.strictEqual(en.offline.title, 'No internet connection');
assert.strictEqual(en.offline.proxyHidden, true, 'offline hides proxy button');

assert.strictEqual(en.dns.cat, 'dns');
assert(en.dns.desc.includes('nosuchdomain.invalid'));
assert.strictEqual(en.dns.searchHidden, false);
assert.strictEqual(en.dns.proxyHidden, false);
assert.strictEqual(en.dns.retryHidden, false);
assert.strictEqual(en.dns.backHidden, false);
assert.strictEqual(en.dns.adblockHidden, true);
assert(en.dns.tech.includes('ERR_NAME_NOT_RESOLVED'));
assert(en.dns.tech.includes('DnsErrorDomain'));
assert.deepStrictEqual(en.retryMsg, { cmd: 'pv_reload' });
assert.deepStrictEqual(en.searchMsg, { cmd: 'pv_error_search', query: 'nosuchdomain.invalid' });
assert.deepStrictEqual(en.backMsg, { cmd: 'pv_back' });
assert.deepStrictEqual(en.copyMsg, { cmd: 'copy', text: 'https://nosuchdomain.invalid' });
assert.deepStrictEqual(en.proxyMsg, { cmd: 'pv_proxy_toggle' });

assert.strictEqual(en.invalid.title, 'Invalid web address');
assert.strictEqual(en.invalid.searchHidden, false);
assert.strictEqual(en.invalid.proxyHidden, true);

assert.strictEqual(en.proxy.title, 'Proxy connection failed');
assert.strictEqual(en.proxy.proxyHidden, false);
assert(en.proxy.proxyText.includes('Turn proxy off'));

assert.strictEqual(en.refusedLocal.cat, 'refused');
assert(en.refusedLocal.desc.includes('Nothing is accepting connections'));
assert.strictEqual(en.refusedLocal.proxyHidden, true, 'localhost hides proxy toggle');

assert.strictEqual(en.ssl.title, 'Connection is not secure');
assert.strictEqual(en.blocked.title, 'This page was blocked');
assert.strictEqual(en.blocked.adblockHidden, false);

// 404: the server answered, only the address is missing — its own page, no proxy hints.
assert.strictEqual(en.notFound.cat, 'not_found');
assert.strictEqual(en.notFound.title, 'Page not found (404)');
assert(en.notFound.desc.includes('127.0.0.1'));
assert(en.notFound.desc.includes('up'), '404 copy says the server itself is up');
assert.strictEqual(en.notFound.proxyHidden, true, '404 hides the proxy toggle');
assert(en.notFound.tech.includes('HTTP 404 Not Found'), '404 details carry a clean HTTP status line');
assert(!/<strong>|\$1/.test(en.notFound.tech), 'no raw HTML template in the technical details');

// 2) Persian RTL docked narrow pane (360px): no overflow + Persian copy.
const fa = runPage('data-theme="dark"', '900,720', `
  (function() {
    ${commonHelpers}
    const out = {};
    window.__boot({ config: { lang: 'fa', theme: 'dark', previewWidth: 360 }, osTheme: 'dark' });
    window.__previewState({
      open: true, undocked: false, width: 360, proxyOn: false, adblock: true,
      activeSession: 1,
      sessions: [{ id: 1, name: '', color: 'blue', active: true, isDefault: true, tabCount: 1, contentTabCount: 1, pinnedCount: 0, playingAudio: false, projectId: '' }],
      tabs: [{
        id: 2, kind: 'web', url: 'https://example.invalid', title: 'example.invalid',
        status: 'failed', active: true, can_back: false, can_forward: false,
        error: { url: 'https://example.invalid', host: 'example.invalid', category: 'dns', code: -105, domain: 6, rawError: 'ERR_NAME_NOT_RESOLVED', isLocal: false },
      }],
      groups: [],
    });
    out.dir = document.documentElement.dir;
    out.snap = snap();
    document.getElementById('test-result').textContent = JSON.stringify(out);
  })();
`);

assert.strictEqual(fa.dir, 'rtl', 'Persian mode uses RTL');
assert.strictEqual(fa.snap.hidden, false);
assert.strictEqual(fa.snap.title, 'این سایت پیدا نشد');
assert(fa.snap.proxyText.includes('روشن کردن پروکسی'), 'proxy off shows Turn proxy on in Persian');
assert(fa.snap.overflowX <= 1, 'no horizontal overflow in narrow 360px docked pane');
assert.strictEqual(fa.snap.backHidden, true, 'no back button when can_back is false');

console.log('error-page ok');
