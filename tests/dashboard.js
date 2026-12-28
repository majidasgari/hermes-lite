// Checks for Hermes Browser Dashboard (New Tab replacement + live theme sync + settings pane):
// `node tests/dashboard.js`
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
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hl-dash-'));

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

function runDom(html, name) {
  const file = path.join(tmp, name + '.html');
  fs.writeFileSync(file, html);
  const dom = cp.execFileSync(CHROME, [
    '--headless=new', '--no-sandbox', '--disable-gpu',
    '--virtual-time-budget=4000', '--dump-dom', 'file://' + file,
  ], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
  const m = dom.match(/<pre id="test-result"[^>]*>([\s\S]*?)<\/pre>/);
  assert(m, name + ': test-result missing');
  const text = m[1]
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'").replace(/&amp;/g, '&');
  return JSON.parse(text);
}

async function dashboardFlowTest() {
  const out = {};
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  try {
    window.__boot({
      config: { lang: 'fa', theme: 'light', pvDashEnabled: false, pvDashPrompt: '', pvDashIntervalHours: 6 },
      browserWindow: true,
      osTheme: 'light',
    });
    window.__sent = [];
    const msgs = () => (window.__sent || []).map((r) => { try { return JSON.parse(r); } catch (_) { return null; } }).filter(Boolean);

    // 1. Default off: normal new tab is shown, dashboard hidden.
    window.__previewState({
      open: true, undocked: true, width: 1100,
      tabs: [{ id: 1, kind: 'web', url: 'about:blank', title: '', active: true }],
      topSites: [], bookmarks: [], bookmarkFolders: [],
    });
    out.defaultDashHidden = document.querySelector('#nt-dashboard').hidden;
    out.defaultScrollHidden = document.querySelector('#nt-scroll').hidden;
    out.defaultTabLabel = document.querySelector('.pv-tab .pv-tab-label').textContent;

    // 2. Enable dashboard with empty prompt -> empty card shown, tab label updated.
    window.__pvConfigSync({ pvDashEnabled: true });
    out.enabledDashHidden = document.querySelector('#nt-dashboard').hidden;
    out.enabledScrollHidden = document.querySelector('#nt-scroll').hidden;
    out.enabledTabLabel = document.querySelector('.pv-tab .pv-tab-label').textContent;
    out.emptyHidden = document.querySelector('#nt-dash-empty').hidden;
    out.frameHiddenWhenNoHtml = document.querySelector('#nt-dash-frame').hidden;
    out.dashBarHidden = document.querySelector('#nt-dash-bar').hidden;

    // 3. Bookmarks internal page MUST NOT be overridden by Dashboard.
    window.__previewState({
      open: true, undocked: true, width: 1100,
      tabs: [{ id: 2, kind: 'bookmarks', url: 'hermes://bookmarks', title: 'Bookmarks', active: true }],
      topSites: [], bookmarks: [], bookmarkFolders: [],
    });
    out.bmPageDashHidden = document.querySelector('#nt-dashboard').hidden;
    out.bmPageScrollHidden = document.querySelector('#nt-scroll').hidden;
    out.bmPageAttr = document.querySelector('#pv-bookmarks').dataset.page;

    // 4. Back to New Tab with mock iframe HTML & verify live theme postMessage sync.
    const iframeHtml = '<!DOCTYPE html><html><head><style>'
      + 'body { margin: 0; background: transparent; color: var(--hb-fg, #000); }'
      + '</style></head><body>'
      + '<a id="ext-link" href="https://example.com/news">News</a>'
      + '<script>'
      + 'window.__themeUpdates = [];'
      + 'window.addEventListener("message", function(e) {'
      + '  var d = e.data;'
      + '  if (!d || d.type !== "hermes-dash-theme") return;'
      + '  window.__themeUpdates.push(d);'
      + '  if (d.attrs) Object.keys(d.attrs).forEach(function(k){ document.documentElement.setAttribute(k, d.attrs[k]); });'
      + '  if (d.vars) Object.keys(d.vars).forEach(function(k){ document.documentElement.style.setProperty(k, d.vars[k]); });'
      + '});'
      + 'document.getElementById("ext-link").addEventListener("click", function(e){'
      + '  e.preventDefault();'
      + '  window.parent.postMessage({ type: "hermes-dash-nav", url: this.href, newTab: false }, "*");'
      + '});'
      + 'window.parent.postMessage({ type: "hermes-dash-ready" }, "*");'
      + '<' + '/script>'
      + '</body></html>';
    const mockUrl = 'about:blank#dash-mock';
    window.__previewState({
      open: true, undocked: true, width: 1100,
      tabs: [{ id: 1, kind: 'web', url: 'about:blank', title: '', active: true }],
      topSites: [], bookmarks: [], bookmarkFolders: [],
    });
    window.__pvConfigSync({ pvDashPrompt: 'اخبار روز و آب‌وهوای تهران' });
    const frame = document.querySelector('#nt-dash-frame');
    frame.srcdoc = iframeHtml;
    window.__pvDashboardState({
      hasHtml: true, url: mockUrl, running: false, startedAt: 0,
      lastGeneratedAt: Math.floor(Date.now() / 1000) - 120,
      nextRefreshAt: Math.floor(Date.now() / 1000) + 3600,
      lastDurationMs: 4200, lastError: '', version: 1,
    });
    await sleep(300);
    // Restore srcdoc in case setting frame.src cleared it in headless Chrome.
    if (!frame.contentWindow || !frame.contentWindow.document.getElementById('ext-link')) {
      frame.srcdoc = iframeHtml;
      await sleep(300);
    }
    out.frameHiddenWithHtml = frame.hidden;
    out.emptyHiddenWithHtml = document.querySelector('#nt-dash-empty').hidden;
    out.statusText = document.querySelector('#nt-dash-status-text').textContent;

    // Switch browser theme live to dracula
    window.__pvConfigSync({ pvTheme: 'dracula', pvBgPreset: 'none' });
    await sleep(150);
    // Switch browser theme live to paper + custom accent
    window.__pvConfigSync({ pvTheme: 'paper', pvAccent: '#16a34a' });
    await sleep(150);

    // Check theme state received by iframe via postMessage
    const cw = frame.contentWindow;
    out.iframeUpdates = (cw.__themeUpdates || []).length;
    out.iframePalette = cw.document.documentElement.getAttribute('data-palette');
    out.iframeTheme = cw.document.documentElement.getAttribute('data-theme');
    out.iframeAccent = cw.document.documentElement.style.getPropertyValue('--hb-accent');
    out.iframeHasBg = cw.document.documentElement.getAttribute('data-has-bg');

    // Click link inside iframe -> should trigger pv_navigate IPC
    window.__sent = [];
    cw.document.getElementById('ext-link').click();
    await sleep(100);
    out.navMsg = msgs().find((m) => m.cmd === 'pv_navigate') || null;

    // 5. Dashboard Settings pane (hermes://settings/dashboard)
    window.__previewState({
      open: true, undocked: true, width: 1100,
      tabs: [{ id: 3, kind: 'settings', url: 'hermes://settings/dashboard', title: 'Settings', active: true }],
      topSites: [], bookmarks: [], bookmarkFolders: [],
    });
    await sleep(100);
    out.settingsPaneHidden = document.querySelector('#pbs-pane-dashboard').hidden;
    out.settingsHeading = document.querySelector('#pbs-heading').textContent;
    const promptEl = document.querySelector('#pbs-dash-prompt');
    promptEl.value = 'پرامپت آزمایشی داشبورد';
    promptEl.dispatchEvent(new Event('input'));
    const invEl = document.querySelector('#pbs-dash-interval');
    invEl.value = '12';
    window.__sent = [];
    document.querySelector('#pbs-dash-save-gen').click();
    out.saveMsg = msgs().find((m) => m.cmd === 'pv_dash_save') || null;
    window.__pvDashboardPromptPreview('## System Context\ntest preview');
    out.previewText = document.querySelector('#pbs-dash-ctx-pre').textContent;
  } catch (err) {
    out.error = String(err && err.stack || err);
  }
  document.getElementById('test-result').textContent = JSON.stringify(out);
}

const res = runDom(buildPage(dashboardFlowTest, true), 'dashboard-flow');
assert(!res.error, 'dashboardFlowTest threw: ' + res.error);
assert.strictEqual(res.defaultDashHidden, true, 'dashboard should be hidden by default');
assert.strictEqual(res.defaultScrollHidden, false, 'default new tab scroll should be visible');
assert.strictEqual(res.defaultTabLabel, 'زبانهٔ جدید');

assert.strictEqual(res.enabledDashHidden, false, 'dashboard should show when enabled');
assert.strictEqual(res.enabledScrollHidden, true, 'default new tab scroll should hide when dashboard enabled');
assert.strictEqual(res.enabledTabLabel, 'داشبورد');
assert.strictEqual(res.emptyHidden, false, 'empty card should show without HTML');
assert.strictEqual(res.frameHiddenWhenNoHtml, true, 'iframe should stay hidden without HTML');
assert.strictEqual(res.dashBarHidden, false, 'dashboard status bar should show when enabled');

assert.strictEqual(res.bmPageDashHidden, true, 'bookmarks page must not show dashboard');
assert.strictEqual(res.bmPageScrollHidden, false, 'bookmarks page must keep #nt-scroll visible');
assert.strictEqual(res.bmPageAttr, 'bookmarks');

assert.strictEqual(res.frameHiddenWithHtml, false, 'iframe should show when hasHtml is true');
assert.strictEqual(res.emptyHiddenWithHtml, true, 'empty card should hide when hasHtml is true');
assert(res.iframeUpdates >= 2, 'expected live theme updates inside iframe, got ' + res.iframeUpdates);
assert.strictEqual(res.iframePalette, 'paper');
assert.strictEqual(res.iframeTheme, 'light');
assert.strictEqual(res.iframeAccent, '#16a34a');
assert.strictEqual(res.iframeHasBg, '0');
assert(res.navMsg && res.navMsg.url === 'https://example.com/news', 'expected pv_navigate from iframe link');

assert.strictEqual(res.settingsPaneHidden, false, 'dashboard settings pane should be visible');
assert.strictEqual(res.settingsHeading, 'داشبورد');
assert(res.saveMsg, 'expected pv_dash_save IPC');
assert.strictEqual(res.saveMsg.prompt, 'پرامپت آزمایشی داشبورد');
assert.strictEqual(res.saveMsg.intervalHours, 12);
assert.strictEqual(res.saveMsg.refresh, true);
assert(res.previewText.includes('System Context'));

fs.rmSync(tmp, { recursive: true, force: true });
console.log('dashboard tests passed');
