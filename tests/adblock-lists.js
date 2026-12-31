// Checks for upgraded Ad Blocker UI: per-site pause toggle in Site Info + filter list update/custom rules.
// `node tests/adblock-lists.js`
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
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hl-adblock-lists-'));

function buildPage(testFn) {
  const stub = '<script>window.ipc = { postMessage(m){ (window.__sent = window.__sent || []).push(m); } };</script>';
  const body = '<body data-theme="light" data-window="browser">' + stub;
  return indexHtml
    .replace('<body data-theme="light">', () => body)
    .replace('/*__CSS__*/', () => css)
    .replace('/*__COLOR__*/', () => colorJs)
    .replace('/*__MD__*/', () => mdJs)
    .replace('/*__PURE__*/', () => pureJs)
    .replace('/*__APP__*/', () => appJs)
    .replace('</body>', () => '<pre id="test-result"></pre><script>(' + testFn.toString() + ')();</script></body>');
}

function adblockTest() {
  const out = {};
  try {
    const msgs = () => (window.__sent || []).map((raw) => {
      try { return typeof raw === 'string' ? JSON.parse(raw) : raw; } catch (_) { return null; }
    }).filter(Boolean);

    window.__boot({ config: { lang: 'en', adBlock: true, adblockCustomRules: '||ads.example.com^' }, browserWindow: true, osTheme: 'light' });
    window.__previewState({ open: true, undocked: true, width: 1200, adblock: true, tabs: [{ id: 1, kind: 'web', url: 'https://news.example.org/', title: 'News', active: true, certState: 'secure' }] });

    // Open site info and check adblock toggle row
    document.querySelector('#pv-siteinfo-btn').click();
    const si = msgs().filter((m) => m.cmd === 'pv_site_info').pop();
    window.__pvSiteInfo(si.id, {
      id: si.id, host: 'news.example.org', port: 443, url: 'https://news.example.org/',
      perms: [], exception: null, certIssue: null, certInfo: null,
      adblockSitePaused: false, adblockSiteBlocked: 7,
    });
    const row = document.querySelector('#pv-si-adblock-row');
    const lbl = document.querySelector('#pv-si-adblock-lbl');
    const btn = document.querySelector('#pv-si-adblock-btn');
    out.rowVisible = !row.hidden;
    out.lblHasCount = lbl.textContent.includes('7');
    out.pauseText = btn.textContent;
    btn.click();
    out.toggledCmd = msgs().some((m) => m.cmd === 'pv_adblock_toggle_site' && m.host === 'news.example.org');

    window.__pvAdblockSite('news.example.org', true);
    out.resumeText = btn.textContent;

    // Check filter list update & custom rules buttons
    document.querySelector('#pbs-ab-update').click();
    out.updateCmd = msgs().some((m) => m.cmd === 'pv_adblock_update_lists');
    window.__pvAdblockUpdated({ updated: 3, failed: 1 });
    out.statusText = document.querySelector('#pbs-ab-status').textContent;

    document.querySelector('#pbs-ab-custom').value = '||tracker.test^';
    document.querySelector('#pbs-ab-save').click();
    out.savedCustom = msgs().some((m) => m.cmd === 'pv_set_config_key' && m.key === 'adblockCustomRules' && m.value === '||tracker.test^');
  } catch (e) {
    out.error = String(e && e.stack || e);
  }
  document.querySelector('#test-result').textContent = JSON.stringify(out);
}

const file = path.join(tmp, 'adblock.html');
fs.writeFileSync(file, buildPage(adblockTest));
const dom = cp.execFileSync(CHROME, [
  '--headless=new', '--no-sandbox', '--disable-gpu',
  '--window-size=1280,860',
  '--virtual-time-budget=4000', '--dump-dom', 'file://' + file,
], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
const m = dom.match(/<pre id="test-result"[^>]*>([\s\S]*?)<\/pre>/);
assert(m, 'test-result missing');
const res = JSON.parse(m[1].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&'));
assert(!res.error, res.error);
assert.strictEqual(res.rowVisible, true);
assert.strictEqual(res.lblHasCount, true);
assert.strictEqual(res.pauseText, 'Pause');
assert.strictEqual(res.resumeText, 'Resume');
assert.strictEqual(res.toggledCmd, true);
assert.strictEqual(res.updateCmd, true);
assert(res.statusText.includes('3') && res.statusText.includes('1'), res.statusText);
assert.strictEqual(res.savedCustom, true);
fs.rmSync(tmp, { recursive: true, force: true });
console.log('adblock-lists: ok');
