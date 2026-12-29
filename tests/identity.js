// Checks for the Identity & Location pane in Browser Settings and the status-bar IP chip:
// `node tests/identity.js`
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
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hl-identity-'));

function runDom(html, name) {
  const file = path.join(tmp, name + '.html');
  fs.writeFileSync(file, html);
  const dom = cp.execFileSync(CHROME, [
    '--headless=new', '--no-sandbox', '--disable-gpu',
    '--window-size=1280,860',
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

async function identityTest() {
  const out = { name: 'identity' };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  try {
    const msgs = () => (window.__sent || []).map((raw) => {
      try { return typeof raw === 'string' ? JSON.parse(raw) : raw; } catch (e) { return null; }
    }).filter(Boolean);
    const last = (cmd) => {
      const hits = msgs().filter((m) => m.cmd === cmd);
      return hits.length ? hits[hits.length - 1] : null;
    };
    const lastCfg = () => { const m = last('config'); return m && m.config ? m.config : null; };
    const webState = (url) => ({
      open: true, showStatusBar: true,
      tabs: [{ id: 1, active: true, kind: 'web', url, title: 'Example' }],
      active: 1, bookmarks: [], topSites: [],
    });
    const settingsState = () => ({
      open: true, showStatusBar: true,
      tabs: [{ id: 2, active: true, kind: 'settings', url: 'hermes://settings/identity', title: '' }],
      active: 2, bookmarks: [], topSites: [],
    });
    const tzCoords = { 'Asia/Tokyo': [35.6544, 139.7448], 'America/New_York': [40.7127, -74.0059] };

    window.__boot({
      config: { lang: 'fa' },
      sessions: [], fonts: [],
      tzCoords,
    });
    window.__sent = [];

    // 1. Open Browser Settings → Identity by clicking the status-bar IP chip.
    window.__previewState(webState('https://start.example/'));
    out.chipHiddenOnWeb = document.querySelector('#pvs-ip').hidden;
    document.querySelector('#pvs-ip').click();
    out.ipClickMsg = last('pv_settings_tab');
    window.__previewState(settingsState());
    out.paneVisible = !document.querySelector('#pbs-pane-identity').hidden;
    out.navActive = document.querySelector('#pbs-rail [data-pbs="identity"]').classList.contains('on');
    out.heading = document.querySelector('#pbs-heading').textContent;

    // 2. Defaults after syncBrowserSettingsControls (kept in sync by renderPvChrome).
    out.idEnabled = document.querySelector('#id-enabled').checked;
    out.idScopeOnly = document.querySelector('#id-scope-only').checked;
    out.idBrowser = document.querySelector('#id-browser').value;
    out.idOs = document.querySelector('#id-os').value;
    out.tzOptions = document.querySelectorAll('#id-tz option').length;
    out.tzFirstText = document.querySelector('#id-tz option').textContent;
    out.uaPreview = document.querySelector('#id-ua-preview').textContent;

    // Required browser/OS combinations render the exact UA strings.
    out.uaCombos = {};
    for (const combo of [
      ['chrome', 'win11'], ['edge', 'win10'], ['firefox', 'linux'],
      ['safari', 'macos'], ['chrome', 'android'],
    ]) {
      const bEl = document.querySelector('#id-browser');
      bEl.value = combo[0];
      bEl.dispatchEvent(new Event('change', { bubbles: true }));
      const oEl = document.querySelector('#id-os');
      oEl.value = combo[1];
      oEl.dispatchEvent(new Event('change', { bubbles: true }));
      out.uaCombos[combo[0] + '/' + combo[1]] = document.querySelector('#id-ua-preview').textContent;
    }

    // 3. Wiring: enable, scope, browser/OS, manual lat/lon, timezone (auto coords).
    window.__sent = [];
    const en = document.querySelector('#id-enabled');
    en.checked = true;
    en.dispatchEvent(new Event('change', { bubbles: true }));
    out.enabledCfg = lastCfg() && lastCfg().idEnabled;

    const scope = document.querySelector('#id-scope-only');
    scope.checked = false;
    scope.dispatchEvent(new Event('change', { bubbles: true }));
    out.scopeCfg = lastCfg() && lastCfg().idScope;

    const br = document.querySelector('#id-browser');
    br.value = 'firefox';
    br.dispatchEvent(new Event('change', { bubbles: true }));
    const osSel = document.querySelector('#id-os');
    osSel.value = 'linux';
    osSel.dispatchEvent(new Event('change', { bubbles: true }));
    out.uaPreviewFirefox = document.querySelector('#id-ua-preview').textContent;
    out.firefoxCfg = { browser: lastCfg() && lastCfg().idBrowser, os: lastCfg() && lastCfg().idOs };

    const latEl = document.querySelector('#id-lat');
    const lonEl = document.querySelector('#id-lon');
    latEl.value = '35.6892';
    latEl.dispatchEvent(new Event('change', { bubbles: true }));
    lonEl.value = '51.389';
    lonEl.dispatchEvent(new Event('change', { bubbles: true }));
    out.manualLat = { lat: lastCfg() && lastCfg().idLat, lon: lastCfg() && lastCfg().idLon };
    out.manualLatString = typeof (lastCfg() && lastCfg().idLat) === 'string';

    const tz = document.querySelector('#id-tz');
    tz.value = 'Asia/Tokyo';
    tz.dispatchEvent(new Event('change', { bubbles: true }));
    out.tokyo = {
      tz: lastCfg() && lastCfg().idTz,
      lat: lastCfg() && lastCfg().idLat,
      lon: lastCfg() && lastCfg().idLon,
      latInput: latEl.value,
      lonInput: lonEl.value,
    };

    // Manual entry stays free after the automatic fill.
    latEl.value = '10.5';
    latEl.dispatchEvent(new Event('change', { bubbles: true }));
    lonEl.value = '20.25';
    lonEl.dispatchEvent(new Event('change', { bubbles: true }));
    out.manualAgain = { lat: lastCfg() && lastCfg().idLat, lon: lastCfg() && lastCfg().idLon };

    // Next timezone change overwrites the manual coordinates.
    tz.value = 'America/New_York';
    tz.dispatchEvent(new Event('change', { bubbles: true }));
    out.newYork = {
      tz: lastCfg() && lastCfg().idTz,
      lat: lastCfg() && lastCfg().idLat,
      lon: lastCfg() && lastCfg().idLon,
      latInput: latEl.value,
      lonInput: lonEl.value,
    };

    // 5. IP chip: request, response, non-web hiding, click opens identity.
    window.__sent = [];
    window.__previewState(webState('https://example.com/'));
    out.ipHidden = document.querySelector('#pvs-ip').hidden;
    const eg = last('pv_egress_ip');
    out.egressHost = eg && eg.host;
    out.egressSeq = eg && eg.seq;
    window.__egressIp({ host: 'example.com', route: 'proxy', ip: '20.52.29.153', error: null, seq: eg && eg.seq });
    out.ipLabel = document.querySelector('#pvs-ip-lbl').textContent;
    out.ipProxyClass = document.querySelector('#pvs-ip').classList.contains('proxy');
    out.ipTitleProxy = document.querySelector('#pvs-ip').title;

    window.__previewState(settingsState());
    out.ipHiddenSettings = document.querySelector('#pvs-ip').hidden;

    window.__sent = [];
    window.__previewState(webState('https://example.com/'));
    document.querySelector('#pvs-ip').click();
    out.ipClickAgain = last('pv_settings_tab');

    // 4. MAC: fake, deterministic per host, locally administered unicast, off → dash.
    // The identity panel is only visible on a settings tab, so the host comes from the
    // last active web tab (idLastWebHost), not the active settings tab.
    window.__pvConfigSync({ idEnabled: true, idMacSeed: '0123456789abcdef' });
    window.__previewState(webState('https://example.com/'));
    window.__previewState(settingsState());
    out.macExample = document.querySelector('#id-mac-val').textContent;
    window.__pvConfigSync({ idMacEnabled: false });
    out.macDisabled = document.querySelector('#id-mac-val').textContent;
    window.__pvConfigSync({ idMacEnabled: true });
    window.__previewState(webState('https://digikala.com/'));
    window.__previewState(settingsState());
    out.macDigikala = document.querySelector('#id-mac-val').textContent;

    // 4b. IPv6 literal host: the chip/cache use the normalized host (`::1`, no brackets).
    window.__sent = [];
    window.__previewState(webState('http://[::1]/'));
    const eg6 = last('pv_egress_ip');
    out.ipv6Host = eg6 && eg6.host;
    window.__egressIp({ host: '::1', route: 'direct', ip: '2001:db8::9', error: null, seq: eg6 && eg6.seq });
    out.ipv6Label = document.querySelector('#pvs-ip-lbl').textContent;

    // 4c. __pvConfigSync proxyOn invalidates cache/pending, sends a fresh request with a
    // new seq, and ignores a late response carrying the old seq.
    window.__previewState(webState('https://example.com/'));
    window.__sent = [];
    window.__pvConfigSync({ proxyOn: true });
    const baseReq = last('pv_egress_ip');
    out.syncBaseSeq = baseReq && baseReq.seq;
    window.__sent = [];
    window.__pvConfigSync({ proxyOn: false });
    const newReq = last('pv_egress_ip');
    out.syncNewRequest = !!newReq;
    out.syncNewHost = newReq && newReq.host;
    out.syncSeqAdvanced = !!(newReq && baseReq && newReq.seq > baseReq.seq);
    window.__egressIp({ host: 'example.com', route: 'proxy', ip: '1.1.1.1', error: null, seq: baseReq && baseReq.seq });
    out.syncStaleIgnored = document.querySelector('#pvs-ip-lbl').textContent === '…';
    window.__egressIp({ host: 'example.com', route: 'proxy', ip: '2.2.2.2', error: null, seq: newReq && newReq.seq });
    out.syncFreshLabel = document.querySelector('#pvs-ip-lbl').textContent;
    out.syncFreshProxy = document.querySelector('#pvs-ip').classList.contains('proxy');

    // 4d. saveConfig() also invalidates the cached egress IP when a proxy key changes.
    window.__sent = [];
    const proxyDirect = document.querySelector('#set-proxy-direct');
    proxyDirect.value = 'save-invalidate.test';
    proxyDirect.dispatchEvent(new Event('change', { bubbles: true }));
    const saveReq = last('pv_egress_ip');
    out.saveConfigNewReq = !!saveReq;
    out.saveConfigSeqAdvanced = !!(saveReq && newReq && saveReq.seq > newReq.seq);
    window.__egressIp({ host: 'example.com', route: 'proxy', ip: '2.2.2.2', error: null, seq: saveReq && saveReq.seq });

    // 6. Language switch updates the chip title (cached egress result is still fresh).
    window.__previewState(webState('https://example.com/'));
    window.__boot({ config: { lang: 'en' }, sessions: [], fonts: [], tzCoords });
    out.titleEn = document.querySelector('#pvs-ip').title;
    window.__boot({ config: { lang: 'fa' }, sessions: [], fonts: [], tzCoords });
    out.titleFa = document.querySelector('#pvs-ip').title;

    await sleep(10);
    out.ok = true;
  } catch (e) {
    out.ok = false;
    out.error = String(e && e.stack || e);
  }
  document.getElementById('test-result').textContent = JSON.stringify(out);
}

async function identityNoWebMacTest() {
  const out = { name: 'identity-no-web-mac' };
  try {
    window.__boot({
      config: { lang: 'en', idEnabled: true, idMacEnabled: true, idMacSeed: '0123456789abcdef' },
      sessions: [], fonts: [],
      tzCoords: {},
    });
    window.__previewState({
      open: true, showStatusBar: true,
      tabs: [{ id: 2, active: true, kind: 'settings', url: 'hermes://settings/identity', title: '' }],
      active: 2, bookmarks: [], topSites: [],
    });
    out.mac = document.querySelector('#id-mac-val').textContent;
    out.paneVisible = !document.querySelector('#pbs-pane-identity').hidden;
    out.ok = true;
  } catch (e) {
    out.ok = false;
    out.error = String(e && e.stack || e);
  }
  document.getElementById('test-result').textContent = JSON.stringify(out);
}

const r = runDom(buildPage(identityTest), 'identity');
assert.strictEqual(r.ok, true, 'identity test threw: ' + r.error);
const rNoWeb = runDom(buildPage(identityNoWebMacTest), 'identity-no-web-mac');
assert.strictEqual(rNoWeb.ok, true, 'identity no-web MAC test threw: ' + rNoWeb.error);

assert.strictEqual(r.chipHiddenOnWeb, false);
assert.deepStrictEqual(r.ipClickMsg, { cmd: 'pv_settings_tab', section: 'identity' });
assert.strictEqual(r.paneVisible, true, 'identity pane visible');
assert.strictEqual(r.navActive, true, 'identity nav active');
assert.strictEqual(r.heading, 'هویت و موقعیت');

assert.strictEqual(r.idEnabled, false, 'idEnabled default off');
assert.strictEqual(r.idScopeOnly, true, 'idScope default proxy');
assert.strictEqual(r.idBrowser, 'chrome');
assert.strictEqual(r.idOs, 'linux');
assert(r.tzOptions >= 2, 'tz select populated');
assert.strictEqual(r.tzFirstText, 'زمان واقعی سیستم');
assert.strictEqual(r.uaPreview, 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36');
assert.deepStrictEqual(r.uaCombos, {
  'chrome/win11': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36',
  'edge/win10': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36 Edg/134.0.0.0',
  'firefox/linux': 'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0',
  'safari/macos': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15',
  'chrome/android': 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Mobile Safari/537.36',
});

assert.strictEqual(r.enabledCfg, true);
assert.strictEqual(r.scopeCfg, 'all');
assert.strictEqual(r.uaPreviewFirefox, 'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0');
assert.deepStrictEqual(r.firefoxCfg, { browser: 'firefox', os: 'linux' });
assert.deepStrictEqual(r.manualLat, { lat: '35.6892', lon: '51.389' });
assert.strictEqual(r.manualLatString, true);
assert.deepStrictEqual(r.tokyo, {
  tz: 'Asia/Tokyo', lat: '35.6544', lon: '139.7448', latInput: '35.6544', lonInput: '139.7448',
});
assert.deepStrictEqual(r.manualAgain, { lat: '10.5', lon: '20.25' });
assert.deepStrictEqual(r.newYork, {
  tz: 'America/New_York', lat: '40.7127', lon: '-74.0059', latInput: '40.7127', lonInput: '-74.0059',
});

assert(/^([0-9A-F]{2}:){5}[0-9A-F]{2}$/.test(r.macExample), 'MAC format: ' + r.macExample);
assert.strictEqual(r.macExample, 'E6:CC:E0:E6:4B:4E', 'MAC reference vector');
const b0 = parseInt(r.macExample.slice(0, 2), 16);
assert.strictEqual(b0 & 0x01, 0, 'MAC unicast');
assert.strictEqual(b0 & 0x02, 2, 'MAC locally administered');
assert.notStrictEqual(r.macExample, r.macDigikala, 'MAC differs per site');
assert.strictEqual(r.macDisabled, '—');
assert.strictEqual(rNoWeb.paneVisible, true);
assert.strictEqual(rNoWeb.mac, '—', 'no active/last web host → dash');

assert.strictEqual(r.ipv6Host, '::1', 'IPv6 host normalized without brackets');
assert.strictEqual(r.ipv6Label, '2001:db8::9');

assert.strictEqual(r.syncNewHost, 'example.com');
assert.strictEqual(typeof r.syncBaseSeq, 'number', 'base sync request has a numeric seq');
assert.strictEqual(r.syncNewRequest, true, 'proxyOn sync requests a fresh IP');
assert.strictEqual(r.syncSeqAdvanced, true, 'fresh request uses a new seq');
assert.strictEqual(r.syncStaleIgnored, true, 'stale seq response ignored');
assert.strictEqual(r.syncFreshLabel, '2.2.2.2');
assert.strictEqual(r.syncFreshProxy, true);
assert.strictEqual(r.saveConfigNewReq, true, 'saveConfig proxy change requests a fresh IP');
assert.strictEqual(r.saveConfigSeqAdvanced, true, 'saveConfig request uses a new seq');

assert.strictEqual(r.ipHidden, false);
assert.strictEqual(r.egressHost, 'example.com');
assert.strictEqual(typeof r.egressSeq, 'number', 'pv_egress_ip carries a numeric seq');
assert.strictEqual(r.ipLabel, '20.52.29.153');
assert.strictEqual(r.ipProxyClass, true);
assert.strictEqual(r.ipTitleProxy, 'IP دیده‌شده توسط سایت (از پراکسی)');
assert.strictEqual(r.ipHiddenSettings, true);
assert.deepStrictEqual(r.ipClickAgain, { cmd: 'pv_settings_tab', section: 'identity' });
assert.strictEqual(r.titleEn, 'IP the site sees (via proxy)');
assert.strictEqual(r.titleFa, 'IP دیده‌شده توسط سایت (از پراکسی)');

console.log('identity checks passed');
