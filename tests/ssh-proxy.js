// Checks for the SSH server list in Settings → Proxy (selecting a server fills the
// upstream/on fields, "No server" clears them, manual edits drop the SSH host).
// `node tests/ssh-proxy.js`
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
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hl-ssh-proxy-'));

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

async function sshProxyTest() {
  const out = { name: 'ssh-proxy' };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  try {
    const hosts = [
      { name: 'h100', host: '80.191.92.187', user: 'najm', port: 5233 },
      { name: 'services', host: '37.32.24.206', user: 'ubuntu', port: 22 },
    ];
    const msgs = () => (window.__sent || []).map((raw) => {
      try { return typeof raw === 'string' ? JSON.parse(raw) : raw; } catch (e) { return null; }
    }).filter(Boolean);
    const lastConfig = () => msgs().filter((m) => m.cmd === 'config').slice(-1)[0] || null;
    const rows = () => Array.from(document.querySelectorAll('#ssh-list .ssh-row'));
    const openProxySettings = () => {
      document.querySelector('#settings-btn').click();
      document.querySelector('.set-tab[data-set-tab="proxy"]').click();
    };

    window.__boot({ config: { lang: 'fa', proxyOn: false, proxyUpstream: 'socks5://127.0.0.1:9600', sshProxyHost: '' }, sessions: [], fonts: [] });
    window.__sent = [];
    openProxySettings();
    window.__sshHosts(hosts);

    out.rowCount = rows().length;
    out.firstName = rows()[0].querySelector('.ssh-name').textContent;
    out.hostSelectedCount = document.querySelectorAll('#ssh-list .ssh-row.selected[data-host]').length;
    out.statusHiddenInitial = document.querySelector('#ssh-status').hidden;
    out.firstMeta = rows()[0].querySelector('.ssh-meta');
    out.hostMetas = rows().slice(1).map((r) => {
      const m = r.querySelector('.ssh-meta');
      return m ? m.textContent : null;
    });

    // Pick a server: fills upstream + turns the proxy on, shows the active tunnel.
    rows().find((r) => r.dataset.host === 'h100').click();
    const pick = lastConfig();
    out.pick = {
      sshProxyHost: pick && pick.config.sshProxyHost,
      proxyUpstream: pick && pick.config.proxyUpstream,
      proxyOn: pick && pick.config.proxyOn,
      statusHidden: document.querySelector('#ssh-status').hidden,
      upstreamValue: document.querySelector('#set-proxy-upstream').value,
      proxyOnChecked: document.querySelector('#set-proxy-on').checked,
      h100Selected: !!document.querySelector('#ssh-list .ssh-row[data-host="h100"].selected'),
    };

    // "No server (direct)" clears the upstream and hides the tunnel status.
    rows()[0].click();
    const none = lastConfig();
    out.none = {
      sshProxyHost: none && none.config.sshProxyHost,
      proxyUpstream: none && none.config.proxyUpstream,
      statusHidden: document.querySelector('#ssh-status').hidden,
      upstreamValue: document.querySelector('#set-proxy-upstream').value,
      noneSelected: rows()[0].classList.contains('selected'),
    };

    // Second boot with a saved SSH host highlights it and shows the active tunnel.
    window.__boot({ config: { lang: 'fa', proxyOn: true, proxyUpstream: 'socks5://127.0.0.1:10800', sshProxyHost: 'services' }, sessions: [], fonts: [] });
    window.__sent = [];
    openProxySettings();
    window.__sshHosts(hosts);
    out.saved = {
      servicesSelected: !!document.querySelector('#ssh-list .ssh-row[data-host="services"].selected'),
      h100Selected: !!document.querySelector('#ssh-list .ssh-row[data-host="h100"].selected'),
      statusHidden: document.querySelector('#ssh-status').hidden,
    };

    // A manual upstream edit drops the SSH host selection.
    window.__sent = [];
    const up = document.querySelector('#set-proxy-upstream');
    up.value = 'http://127.0.0.1:1';
    up.dispatchEvent(new Event('change', { bubbles: true }));
    const manual = lastConfig();
    out.manual = {
      proxyUpstream: manual && manual.config.proxyUpstream,
      sshProxyHost: manual && manual.config.sshProxyHost,
      statusHidden: document.querySelector('#ssh-status').hidden,
    };

    await sleep(10);
    out.ok = true;
  } catch (e) {
    out.ok = false;
    out.error = String(e && e.stack || e);
  }
  document.getElementById('test-result').textContent = JSON.stringify(out);
}

try {
  const r = runDom(buildPage(sshProxyTest), 'ssh-proxy');
  assert.strictEqual(r.ok, true, r.error);
  assert.strictEqual(r.rowCount, 3, 'SSH list has the no-server row + 2 hosts');
  assert.strictEqual(r.firstName, 'بدون سرور (مستقیم)', 'first row is the Persian no-server label');
  assert.strictEqual(r.hostSelectedCount, 0, 'no host row is selected when sshProxyHost is empty');
  assert.strictEqual(r.statusHiddenInitial, true, 'tunnel status is hidden without an SSH host');
  assert.strictEqual(r.firstMeta, null, 'no-server row has no meta');
  assert.deepStrictEqual(r.hostMetas, ['najm@80.191.92.187:5233', 'ubuntu@37.32.24.206:22'], 'host meta is user@host:port');
  assert.strictEqual(r.pick.sshProxyHost, 'h100', 'picking a row saves sshProxyHost');
  assert.strictEqual(r.pick.proxyUpstream, 'socks5://127.0.0.1:10800', 'picking a row sets the SSH socks upstream');
  assert.strictEqual(r.pick.proxyOn, true, 'picking a row turns the proxy on');
  assert.strictEqual(r.pick.statusHidden, false, 'active tunnel status is shown');
  assert.strictEqual(r.pick.upstreamValue, 'socks5://127.0.0.1:10800', 'upstream field follows the pick');
  assert.strictEqual(r.pick.proxyOnChecked, true, 'proxy-on checkbox follows the pick');
  assert.strictEqual(r.pick.h100Selected, true, 'picked row is marked selected');
  assert.strictEqual(r.none.sshProxyHost, '', 'no-server clears sshProxyHost');
  assert.strictEqual(r.none.proxyUpstream, '', 'no-server clears upstream');
  assert.strictEqual(r.none.statusHidden, true, 'no-server hides the tunnel status');
  assert.strictEqual(r.none.upstreamValue, '', 'no-server clears the upstream field');
  assert.strictEqual(r.none.noneSelected, true, 'no-server row becomes selected');
  assert.strictEqual(r.saved.servicesSelected, true, 'saved SSH host is selected');
  assert.strictEqual(r.saved.h100Selected, false, 'other host rows stay unselected');
  assert.strictEqual(r.saved.statusHidden, false, 'saved SSH host shows the tunnel status');
  assert.strictEqual(r.manual.proxyUpstream, 'http://127.0.0.1:1', 'manual upstream is saved');
  assert.strictEqual(r.manual.sshProxyHost, '', 'manual upstream clears sshProxyHost');
  assert.strictEqual(r.manual.statusHidden, true, 'manual upstream hides the tunnel status');
  console.log('ssh-proxy checks passed');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
