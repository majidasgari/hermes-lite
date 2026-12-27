// Checks for the Chrome-style address-bar suggestions (action row, live engine suggestions,
// one-line local rows with favicon, highlight and keyboard navigation).
// `node tests/omnibox.js`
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
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hl-omnibox-'));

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

async function omniboxTest() {
  const out = { name: 'omnibox' };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  try {
    window.__boot({ config: { lang: 'en' }, osTheme: 'light' });
    window.__previewState({ open: true, width: 360, active: 0, tabs: [{ id: 1, kind: 'web', url: 'https://example.com', title: 'ex', active: true }] });
    window.__sent = [];

    const addr = document.querySelector('#pv-address');
    const box = document.querySelector('#pv-suggest');
    const rows = () => Array.from(document.querySelectorAll('#pv-suggest .pv-sg'));
    const msgs = () => (window.__sent || []).map((raw) => {
      try { return typeof raw === 'string' ? JSON.parse(raw) : raw; } catch (e) { return null; }
    }).filter(Boolean);
    const setInput = (val) => {
      addr.value = val;
      addr.dispatchEvent(new Event('input', { bubbles: true }));
    };
    const key = (k) => {
      addr.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
    };

    setInput('chat.deep');
    const r0 = rows()[0];
    out.actionKind = r0 && r0.dataset.kind;
    out.actionOn = !!(r0 && r0.classList.contains('on'));
    out.actionText = r0 ? r0.textContent : null;
    out.actionHit = r0 && r0.querySelector('b.pv-sg-hit') ? r0.querySelector('b.pv-sg-hit').textContent : null;
    out.actionIconSvg = !!(r0 && r0.querySelector('.pv-sg-ico svg'));
    out.boxOpen = !box.hidden;

    await sleep(220);
    const histMsg = msgs().filter((m) => m.cmd === 'pv_history').slice(-1)[0] || null;
    const sugMsg = msgs().filter((m) => m.cmd === 'pv_suggest').slice(-1)[0] || null;
    out.histMsg = histMsg;
    out.sugMsg = sugMsg;
    out.sameId = !!(histMsg && sugMsg && histMsg.id === sugMsg.id && histMsg.id > 0);
    const id = histMsg ? histMsg.id : 0;

    window.__pvSuggest(id, ['chat.deepseek', 'chat.deepseek.com api']);
    const r2 = rows()[1], r3 = rows()[2];
    out.sug1Kind = r2 && r2.dataset.kind;
    out.sug1Text = r2 ? r2.textContent : null;
    out.sug1Svg = !!(r2 && r2.querySelector('.pv-sg-ico svg'));
    out.sug1Hit = r2 && r2.querySelector('b.pv-sg-hit') ? r2.querySelector('b.pv-sg-hit').textContent : null;
    out.sug1Html = r2 ? r2.innerHTML : null;
    out.sug2Kind = r3 && r3.dataset.kind;
    out.sug2Text = r3 ? r3.textContent : null;
    out.sug2Hit = r3 && r3.querySelector('b.pv-sg-hit') ? r3.querySelector('b.pv-sg-hit').textContent : null;

    window.__pvHistory(id, [{
      kind: 'history',
      url: 'https://chat.deepseek.com',
      title: 'DeepSeek - Into the Unknown',
      favicon: 'data:image/png;base64,AA==',
    }]);
    const r4 = rows()[3];
    const u4 = r4 && r4.querySelector('.pv-sg-url');
    const hit4 = r4 && r4.querySelector('.pv-sg-text b.pv-sg-hit');
    out.historyKind = r4 && r4.dataset.kind;
    out.historyHasFavicon = !!(r4 && r4.querySelector('img.pv-sg-favicon'));
    out.historyFaviconSrc = r4 && r4.querySelector('img.pv-sg-favicon') ? r4.querySelector('img.pv-sg-favicon').src : null;
    out.historyUrlText = u4 ? u4.textContent : null;
    out.historyUrlDir = u4 ? u4.dir : null;
    out.historyHit = hit4 ? hit4.textContent : null;
    out.historyRowText = r4 ? r4.textContent : null;
    out.historyHtml = r4 ? r4.innerHTML : null;
    out.rowCount = rows().length;

    key('ArrowDown');
    out.downOnRow2 = !!(rows()[1] && rows()[1].classList.contains('on'));
    out.downOnRow1 = !!(rows()[0] && rows()[0].classList.contains('on'));
    window.__sent = [];
    key('Enter');
    const nav = msgs().filter((m) => m.cmd === 'pv_navigate').slice(-1)[0] || null;
    out.enterNav = nav;
    out.hiddenAfterEnter = box.hidden;

    window.__sent = [];
    setInput('chat.deep');
    out.reopenHidden = box.hidden;
    key('Enter');
    out.actionEnterNav = msgs().filter((m) => m.cmd === 'pv_navigate').slice(-1)[0] || null;
    out.actionEnterHidden = box.hidden;
    setInput('chat.deep');
    key('Escape');
    out.hiddenAfterEscape = box.hidden;

    setInput('chat.deepseek.com');
    const ru = rows()[0];
    out.urlKind = ru && ru.dataset.kind;
    out.urlText = ru ? ru.textContent : null;
    out.urlHasOpen = !!(ru && /Open link/.test(ru.textContent));
    out.urlIconGlobe = !!(ru && ru.querySelector('.pv-sg-ico svg'));

    setInput('hermes://settings');
    const rset = rows()[0];
    out.settingsRowKind = rset && rset.dataset.kind;
    window.__sent = [];
    key('Enter');
    out.settingsNav = msgs().filter((m) => m.cmd === 'pv_navigate').length;
    out.settingsTabMsg = msgs().filter((m) => m.cmd === 'pv_settings_tab').slice(-1)[0] || null;
    out.settingsBoxHidden = box.hidden;

    const testSpecial = (input, cmd) => {
      window.__sent = [];
      setInput(input);
      const row = rows()[0];
      const kind = row && row.dataset.kind;
      key('Enter');
      const sent = msgs().filter((m) => m.cmd === cmd).slice(-1)[0] || null;
      const navCount = msgs().filter((m) => m.cmd === 'pv_navigate').length;
      return { kind, sent, navCount, hidden: box.hidden };
    };
    out.spSettingsApp = testSpecial('hermes://settings/appearance', 'pv_settings_tab');
    out.spDownloads = testSpecial('hermes://downloads', 'pv_downloads_tab');
    out.spBookmarks = testSpecial('hermes://bookmarks', 'pv_bookmarks_tab');
    out.spHistory = testSpecial('hermes://history', 'pv_history_tab');
    out.spHistoryClear = testSpecial('hermes://history/clear', 'pv_history_tab');

    setInput('hello world');
    const rs = rows()[0];
    out.searchKind = rs && rs.dataset.kind;
    out.searchText = rs ? rs.textContent : null;

    const testNav = (input) => {
      window.__sent = [];
      setInput(input);
      const row = rows()[0];
      const kind = row && row.dataset.kind;
      key('Enter');
      const nav = msgs().filter((m) => m.cmd === 'pv_navigate').slice(-1)[0] || null;
      return { kind, nav, addrVal: addr.value };
    };
    out.gitNajm = testNav('git.najm.ac');
    out.gitNajmPath = testNav('git.najm.ac/maxv/hermes-lite');
    out.httpGitNajm = testNav('http://git.najm.ac');
    out.localhostPort = testNav('localhost:3000');
    out.lanIpPort = testNav('192.168.1.1:8080');
    out.reportPdf = testNav('report.pdf');
    out.siteQuery = testNav('site:github.com');
    out.timeQuery = testNav('12:30');

    setInput('');
    out.emptyHidden = box.hidden;
    out.ok = true;
  } catch (e) {
    out.ok = false;
    out.error = String(e && e.stack || e);
  }
  document.getElementById('test-result').textContent = JSON.stringify(out);
}

try {
  const r = runDom(buildPage(omniboxTest), 'omnibox');
  assert.strictEqual(r.ok, true, r.error);
  assert.strictEqual(r.actionKind, 'search', 'first row is search action');
  assert.strictEqual(r.actionOn, true, 'first row is selected by default');
  assert.strictEqual(r.actionText, 'chat.deep - Google Search', 'search action text');
  assert.strictEqual(r.actionHit, 'chat.deep', 'typed query is bold');
  assert.strictEqual(r.actionIconSvg, true, 'search action has an SVG icon');
  assert.strictEqual(r.boxOpen, true, 'suggest box opens on input');
  assert.strictEqual(r.histMsg && r.histMsg.query, 'chat.deep', 'pv_history sent for query');
  assert.strictEqual(r.histMsg && r.histMsg.limit, 8, 'pv_history asks for 8');
  assert.strictEqual(r.sugMsg && r.sugMsg.query, 'chat.deep', 'pv_suggest sent for query');
  assert.strictEqual(r.sugMsg && r.sugMsg.engine, 'google', 'pv_suggest sends engine');
  assert.strictEqual(r.sugMsg && r.sugMsg.hl, 'en', 'pv_suggest sends language');
  assert.strictEqual(r.sameId, true, 'pv_history and pv_suggest share one id');
  assert.strictEqual(r.sug1Kind, 'suggest', 'remote suggestion row kind');
  assert.strictEqual(r.sug1Text, 'chat.deepseek', 'remote suggestion text');
  assert.strictEqual(r.sug1Svg, true, 'remote suggestion has svg icon');
  assert.strictEqual(r.sug1Hit, 'chat.deep', 'suggestion match bold');
  assert.strictEqual(r.sug2Kind, 'suggest', 'second remote suggestion kind');
  assert.strictEqual(r.sug2Text, 'chat.deepseek.com api', 'second remote suggestion text');
  assert.strictEqual(r.historyKind, 'history', 'history row kind');
  assert.strictEqual(r.historyHasFavicon, true, 'history row shows favicon image');
  assert.strictEqual(r.historyFaviconSrc, 'data:image/png;base64,AA==', 'favicon src');
  assert.strictEqual(r.historyUrlText, 'chat.deepseek.com', 'url label strips scheme and slash');
  assert.strictEqual(r.historyUrlDir, 'ltr', 'url label is ltr');
  assert(r.historyHit && /deep/i.test(r.historyHit), 'history title has bold match, got ' + r.historyHit + ' / ' + r.historyHtml);
  assert.strictEqual(r.rowCount, 4, 'action + 2 suggestions + history');
  assert.strictEqual(r.downOnRow2, true, 'ArrowDown selects second row');
  assert.strictEqual(r.downOnRow1, false, 'first row loses selection');
  assert.deepStrictEqual(r.enterNav, { cmd: 'pv_navigate', url: 'https://www.google.com/search?q=chat.deepseek' }, 'Enter searches with selected suggestion');
  assert.strictEqual(r.hiddenAfterEnter, true, 'box closes after Enter');
  assert.strictEqual(r.reopenHidden, false, 'typing reopens box');
  assert.deepStrictEqual(r.actionEnterNav, { cmd: 'pv_navigate', url: 'https://www.google.com/search?q=chat.deep' }, 'Enter on first row searches chat.deep');
  assert.strictEqual(r.actionEnterHidden, true, 'box closes after action Enter');
  assert.strictEqual(r.hiddenAfterEscape, true, 'Escape hides box');
  assert.strictEqual(r.urlKind, 'url', 'dot-containing input is a url action');
  assert(r.urlText && r.urlText.includes('chat.deepseek.com') && r.urlText.includes('Open link'), 'url row text: ' + r.urlText);
  assert.strictEqual(r.settingsRowKind, 'url', 'hermes://settings is a url action row');
  assert.strictEqual(r.settingsNav, 0, 'hermes://settings sends no pv_navigate');
  assert.deepStrictEqual(r.settingsTabMsg, { cmd: 'pv_settings_tab', section: 'general' }, 'hermes://settings opens Settings in a new tab');
  assert.strictEqual(r.settingsBoxHidden, true, 'suggest box closes after hermes://settings');
  assert.strictEqual(r.spSettingsApp.kind, 'url', 'hermes://settings/appearance is a url row');
  assert.strictEqual(r.spSettingsApp.navCount, 0, 'hermes://settings/appearance sends no pv_navigate');
  assert.deepStrictEqual(r.spSettingsApp.sent, { cmd: 'pv_settings_tab', section: 'appearance' }, 'hermes://settings/appearance opens appearance settings tab');
  assert.strictEqual(r.spSettingsApp.hidden, true, 'suggest closes after hermes://settings/appearance');
  assert.deepStrictEqual(r.spDownloads.sent, { cmd: 'pv_downloads_tab' }, 'hermes://downloads opens downloads tab');
  assert.deepStrictEqual(r.spBookmarks.sent, { cmd: 'pv_bookmarks_tab' }, 'hermes://bookmarks opens bookmarks tab');
  assert.deepStrictEqual(r.spHistory.sent, { cmd: 'pv_history_tab', view: 'history' }, 'hermes://history opens history tab');
  assert.deepStrictEqual(r.spHistoryClear.sent, { cmd: 'pv_history_tab', view: 'clear' }, 'hermes://history/clear opens history clear tab');
  assert.strictEqual(r.searchKind, 'search', 'plain phrase is a search action');
  assert(r.searchText && r.searchText.includes('Google Search'), 'search row text: ' + r.searchText);
  assert.strictEqual(r.gitNajm.kind, 'url', 'git.najm.ac is a url action');
  assert.deepStrictEqual(r.gitNajm.nav, { cmd: 'pv_navigate', url: 'https://git.najm.ac' }, 'git.najm.ac prepends https://');
  assert.strictEqual(r.gitNajm.addrVal, 'https://git.najm.ac', 'address value updated to https://git.najm.ac');
  assert.strictEqual(r.gitNajmPath.kind, 'url', 'git.najm.ac/path is a url action');
  assert.deepStrictEqual(r.gitNajmPath.nav, { cmd: 'pv_navigate', url: 'https://git.najm.ac/maxv/hermes-lite' }, 'git.najm.ac/path prepends https://');
  assert.strictEqual(r.httpGitNajm.kind, 'url', 'http://git.najm.ac is a url action');
  assert.deepStrictEqual(r.httpGitNajm.nav, { cmd: 'pv_navigate', url: 'http://git.najm.ac' }, 'http://git.najm.ac stays http://');
  assert.strictEqual(r.localhostPort.kind, 'url', 'localhost:3000 is a url action');
  assert.deepStrictEqual(r.localhostPort.nav, { cmd: 'pv_navigate', url: 'http://localhost:3000' }, 'localhost:3000 prepends http://');
  assert.strictEqual(r.lanIpPort.kind, 'url', '192.168.1.1:8080 is a url action');
  assert.deepStrictEqual(r.lanIpPort.nav, { cmd: 'pv_navigate', url: 'http://192.168.1.1:8080' }, '192.168.1.1:8080 prepends http://');
  assert.strictEqual(r.reportPdf.kind, 'search', 'report.pdf stays search');
  assert.strictEqual(r.siteQuery.kind, 'search', 'site:github.com stays search');
  assert.strictEqual(r.timeQuery.kind, 'search', '12:30 stays search');
  assert.strictEqual(r.emptyHidden, true, 'empty input hides box');
  console.log('omnibox ok');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
