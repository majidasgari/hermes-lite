// Checks for Secure Vault auto-sync settings UI and status rendering:
// `node tests/vault-sync.js`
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
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hl-vault-sync-'));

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

function runDom(html, name) {
  const file = path.join(tmp, name + '.html');
  fs.writeFileSync(file, html);
  const dom = cp.execFileSync(CHROME, [
    '--headless=new', '--no-sandbox', '--disable-gpu',
    '--window-size=1400,900',
    '--virtual-time-budget=4000', '--dump-dom', 'file://' + file,
  ], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
  const m = dom.match(/<pre id="test-result"[^>]*>([\s\S]*?)<\/pre>/);
  assert(m, name + ': test-result missing from dumped DOM');
  const text = m[1]
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'").replace(/&amp;/g, '&');
  return JSON.parse(text);
}

async function vaultSyncTest() {
  const out = { name: 'vault-sync' };
  const msgs = () => (window.__sent || []).map((raw) => {
    try { return typeof raw === 'string' ? JSON.parse(raw) : raw; } catch (e) { return null; }
  }).filter(Boolean);
  const last = (cmd) => {
    const hits = msgs().filter((m) => m.cmd === cmd);
    return hits.length ? hits[hits.length - 1] : null;
  };
  const text = (sel) => {
    const el = document.querySelector(sel);
    return el ? el.textContent : '';
  };
  try {
    window.__boot({
      config: { lang: 'fa', vaultEnabled: false, vaultNotes: false, resumeLast: false },
      sessions: [],
      fonts: [], osTheme: 'light',
    });
    window.__sent = [];

    // ---- the card and controls exist; defaults come from the built-in config ----
    document.querySelector('#pbs-rail [data-pbs="vault"]').click();
    const pane = document.querySelector('#pbs-pane-vault');
    out.paneVisible = !!pane && !pane.hidden;
    out.hasCardTitle = Array.from(pane.querySelectorAll('.pbs-card-title'))
      .some((c) => c.textContent === 'همگام‌سازی خودکار');
    const $ = (sel) => document.querySelector(sel);
    out.controls = {
      browser: !!$('#pbs-sync-browser'),
      chats: !!$('#pbs-sync-chats'),
      interval: !!$('#pbs-sync-interval'),
      trigger: !!$('#pbs-sync-trigger'),
      thinking: !!$('#pbs-sync-thinking'),
      last: !!$('#pbs-sync-last'),
      now: !!$('#pbs-sync-now'),
    };
    out.defaultBrowser = $('#pbs-sync-browser').checked;
    out.defaultChats = $('#pbs-sync-chats').checked;
    out.defaultTrigger = $('#pbs-sync-trigger').checked;
    out.defaultThinking = $('#pbs-sync-thinking').checked;
    out.defaultInterval = $('#pbs-sync-interval').value;
    // both sync switches are off: opening the vault tab asks the vault for no sync status
    out.noSyncStatusWhenOff = !last('vault_sync_status');
    out.offLastText = text('#pbs-sync-last');

    // ---- with one sync switch on, opening the vault tab asks for vault_sync_status ----
    document.querySelector('#pbs-rail [data-pbs="general"]').click();
    window.__pvConfigSync({ vaultSyncBrowser: true });
    window.__sent = [];
    document.querySelector('#pbs-rail [data-pbs="vault"]').click();
    out.syncStatusWhenOn = !!last('vault_sync_status');

    // ---- checkbox / select changes send pv_set_config_key with the right payload ----
    window.__sent = [];
    const browserBox = $('#pbs-sync-browser');
    browserBox.checked = false;
    browserBox.dispatchEvent(new Event('change', { bubbles: true }));
    out.toggleBrowser = last('pv_set_config_key');
    window.__sent = [];
    const chatsBox = $('#pbs-sync-chats');
    chatsBox.checked = true;
    chatsBox.dispatchEvent(new Event('change', { bubbles: true }));
    out.toggleChats = last('pv_set_config_key');
    window.__sent = [];
    const triggerBox = $('#pbs-sync-trigger');
    triggerBox.checked = false;
    triggerBox.dispatchEvent(new Event('change', { bubbles: true }));
    out.toggleTrigger = last('pv_set_config_key');
    window.__sent = [];
    const thinkingBox = $('#pbs-sync-thinking');
    thinkingBox.checked = true;
    thinkingBox.dispatchEvent(new Event('change', { bubbles: true }));
    out.toggleThinking = last('pv_set_config_key');
    window.__sent = [];
    const intervalSel = $('#pbs-sync-interval');
    intervalSel.value = '60';
    intervalSel.dispatchEvent(new Event('change', { bubbles: true }));
    out.changeInterval = last('pv_set_config_key');
    out.intervalIsNumber = typeof (out.changeInterval || {}).value === 'number';

    // ---- "Sync now" ----
    window.__sent = [];
    $('#pbs-sync-now').click();
    out.syncNow = last('vault_sync_now');
    out.syncNowCount = msgs().filter((m) => m.cmd === 'vault_sync_now').length;

    // ---- status renderer ----
    window.__sent = [];
    window.__vaultSyncStatus({ state: 'off', running: false, last: 0, sent: { bookmarks: 0, history: 0, chats: 0 }, error: '' });
    out.offText = text('#pbs-sync-last');
    window.__vaultSyncStatus({ state: 'ok', running: false, last: 0, sent: { bookmarks: 0, history: 0, chats: 0 }, error: '' });
    out.neverText = text('#pbs-sync-last');
    const fiveMinAgo = Date.now() - 5 * 60 * 1000;
    window.__vaultSyncStatus({ state: 'ok', running: false, last: fiveMinAgo, sent: { bookmarks: 3, history: 4, chats: 5 }, error: '' });
    out.minText = text('#pbs-sync-last');
    window.__vaultSyncStatus({
      state: 'ok', running: false, last: fiveMinAgo,
      sent: { bookmarks: 3, history: 4, chats: 5 },
      pulled: { bookmarks: 2, history: 6, chats: 1 },
      error: '',
    });
    out.pulledText = text('#pbs-sync-last');
    window.__vaultSyncStatus({
      state: 'ok', running: false, last: fiveMinAgo,
      sent: { bookmarks: 3, history: 4, chats: 5 },
      pulled: { bookmarks: 0, history: 0, chats: 0 },
      error: '',
    });
    out.pulledZeroText = text('#pbs-sync-last');
    const twoHoursAgo = Date.now() - 2 * 60 * 60 * 1000;
    window.__vaultSyncStatus({ state: 'ok', running: false, last: twoHoursAgo, sent: { bookmarks: 3, history: 4, chats: 5 }, error: '' });
    out.hourText = text('#pbs-sync-last');
    const threeDaysAgo = Date.now() - 3 * 24 * 60 * 60 * 1000;
    window.__vaultSyncStatus({ state: 'ok', running: false, last: threeDaysAgo, sent: { bookmarks: 3, history: 4, chats: 5 }, error: '' });
    out.dayText = text('#pbs-sync-last');
    window.__vaultSyncStatus({ state: 'ok', running: true, last: fiveMinAgo, sent: { bookmarks: 3, history: 4, chats: 5 }, error: '' });
    out.runningText = text('#pbs-sync-last');
    window.__vaultSyncStatus({ state: 'down', running: false, last: 0, sent: { bookmarks: 0, history: 0, chats: 0 }, error: 'VAULT_NOT_RUNNING' });
    out.downText = text('#pbs-sync-last');
    window.__vaultSyncStatus({ state: 'locked', running: false, last: 0, sent: { bookmarks: 0, history: 0, chats: 0 }, error: 'VAULT_LOCKED' });
    out.lockedText = text('#pbs-sync-last');
    window.__vaultSyncStatus({ state: 'bridge_missing', running: false, last: 0, sent: { bookmarks: 0, history: 0, chats: 0 }, error: 'BRIDGE_MISSING' });
    out.missingText = text('#pbs-sync-last');
    window.__vaultSyncStatus({ state: 'off', running: true, last: fiveMinAgo, sent: { bookmarks: 3, history: 4, chats: 5 }, error: '' });
    out.offWinsOverLast = text('#pbs-sync-last');

    out.ok = true;
  } catch (e) {
    out.ok = false;
    out.error = String(e && e.stack || e);
  }
  document.getElementById('test-result').textContent = JSON.stringify(out);
}

try {
  const r = runDom(buildPage(vaultSyncTest), 'vault-sync');
  assert.strictEqual(r.ok, true, r.error);
  assert.strictEqual(r.paneVisible, true, 'vault pane opens');
  assert.strictEqual(r.hasCardTitle, true, 'Auto sync card title exists');
  assert.deepStrictEqual(r.controls, {
    browser: true, chats: true, interval: true, trigger: true,
    thinking: true, last: true, now: true,
  }, 'all sync controls are present');
  assert.strictEqual(r.defaultBrowser, false, 'sync browser defaults off');
  assert.strictEqual(r.defaultChats, false, 'sync chats defaults off');
  assert.strictEqual(r.defaultTrigger, true, 'trigger defaults on');
  assert.strictEqual(r.defaultThinking, false, 'thinking defaults off');
  assert.strictEqual(r.defaultInterval, '30', 'interval defaults to 30');
  assert.strictEqual(r.noSyncStatusWhenOff, true, 'no vault_sync_status when both sync switches are off');
  assert.strictEqual(r.offLastText, '—', 'last sync shows — while off');
  assert.strictEqual(r.syncStatusWhenOn, true, 'vault_sync_status is requested with one sync switch on');

  assert.deepStrictEqual(r.toggleBrowser, { cmd: 'pv_set_config_key', key: 'vaultSyncBrowser', value: false }, 'browser switch sends pv_set_config_key');
  assert.deepStrictEqual(r.toggleChats, { cmd: 'pv_set_config_key', key: 'vaultSyncChats', value: true }, 'chats switch sends pv_set_config_key');
  assert.deepStrictEqual(r.toggleTrigger, { cmd: 'pv_set_config_key', key: 'vaultSyncTrigger', value: false }, 'trigger switch sends pv_set_config_key');
  assert.deepStrictEqual(r.toggleThinking, { cmd: 'pv_set_config_key', key: 'vaultSyncThinking', value: true }, 'thinking switch sends pv_set_config_key');
  assert.deepStrictEqual(r.changeInterval, { cmd: 'pv_set_config_key', key: 'vaultSyncInterval', value: 60 }, 'interval sends a number');
  assert.strictEqual(r.intervalIsNumber, true, 'interval value is numeric');
  assert.strictEqual(r.syncNow && r.syncNow.cmd, 'vault_sync_now', 'Sync now sends vault_sync_now');
  assert.strictEqual(r.syncNowCount, 1, 'Sync now sends exactly one request');

  assert.strictEqual(r.offText, '—', 'off state shows —');
  assert.strictEqual(r.neverText, 'هنوز انجام نشده', 'never synced text');
  assert(r.minText.includes('5 دقیقه پیش'), 'minute ago text: ' + r.minText);
  assert(r.minText.includes('3 بوک‌مارک') && r.minText.includes('4 بازدید') && r.minText.includes('5 گفتگو'), 'summary text: ' + r.minText);
  assert(r.pulledText.includes('↓ 2 بوک‌مارک') && r.pulledText.includes('6 بازدید') && r.pulledText.includes('1 گفتگو'), 'pulled summary text: ' + r.pulledText);
  assert(!r.pulledZeroText.includes('↓'), 'zero pulled omitted: ' + r.pulledZeroText);
  assert(r.hourText.includes('2 ساعت پیش'), 'hour ago text: ' + r.hourText);
  assert(r.dayText.includes('3 روز پیش'), 'day ago text: ' + r.dayText);
  assert.strictEqual(r.runningText, 'در حال همگام‌سازی…', 'running text');
  assert.strictEqual(r.downText, 'گاوصندوق در حال اجرا نیست', 'down text');
  assert.strictEqual(r.lockedText, 'گاوصندوق قفل است', 'locked text');
  assert.strictEqual(r.missingText, 'این نسخهٔ گاوصندوق این قابلیت را ندارد', 'bridge missing text');
  assert.strictEqual(r.offWinsOverLast, '—', 'off state ignores running/last');

  console.log('vault sync ok');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
