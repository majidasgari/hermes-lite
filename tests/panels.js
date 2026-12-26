// Checks for the files/changes panels in the detached browser window:
// `node tests/panels.js`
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
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hl-panels-'));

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

function browserPanelsTest() {
  const out = { name: 'browser-window' };
  try {
    window.__boot({ config: { lang: 'fa' }, browserWindow: true, osTheme: 'light' });
    window.__sent = [];
    const base = { open: true, undocked: true, width: 600 };
    const tabsFor = (activeKind) => [
      { id: 1, kind: 'web', url: 'https://example.com', title: 'ex', active: activeKind === 'web' },
      { id: 2, kind: 'git', url: '', title: '', active: activeKind === 'git' },
      { id: 3, kind: 'files', url: '', title: '', active: activeKind === 'files' },
    ];
    const state = (activeKind, extra) =>
      Object.assign({}, base, { tabs: tabsFor(activeKind) }, extra || {});
    const msgs = () => (window.__sent || []).map((raw) => {
      try { return typeof raw === 'string' ? JSON.parse(raw) : raw; } catch (e) { return null; }
    }).filter(Boolean);
    const last = (cmd) => {
      const list = msgs().filter((m) => m.cmd === cmd);
      return list.length ? list[list.length - 1] : null;
    };

    window.__previewState(state('git'));
    const gitEl = document.querySelector('#pv-git');
    const gitRect = gitEl.getBoundingClientRect();
    out.gitHidden = gitEl.hidden;
    out.gitDisplay = getComputedStyle(gitEl).display;
    out.gitHeight = gitRect.height;
    out.gitTop = gitRect.top;
    out.chromeAfterGit = last('pv_chrome_h');

    window.__previewState(state('files'));
    const filesEl = document.querySelector('#pv-files');
    out.filesHidden = filesEl.hidden;
    out.filesDisplay = getComputedStyle(filesEl).display;
    out.chromeAfterFiles = last('pv_chrome_h');

    window.__previewState(state('web'));
    out.chromeAfterWeb = last('pv_chrome_h');

    window.__previewState(state('files', { panelProject: 'p1', panelRoot: '/tmp/x' }));
    out.panelPath = document.querySelector('#pv-path').value;
    const fl = msgs().filter((m) => m.cmd === 'files_list' && m.path === '/tmp/x');
    out.filesListMsg = fl.length ? fl[fl.length - 1] : null;

    window.__previewState(state('git', { panelProject: 'p1', panelRoot: '/tmp/x' }));
    const gc = msgs().filter((m) => m.cmd === 'git_changes' && m.id === 'p1');
    out.gitChangesMsg = gc.length ? gc[gc.length - 1] : null;
    out.ok = true;
  } catch (e) {
    out.ok = false;
    out.error = String(e && e.stack || e);
  }
  document.getElementById('test-result').textContent = JSON.stringify(out);
}

function plainPanelsTest() {
  const out = { name: 'plain-window' };
  try {
    window.__boot({ config: { lang: 'fa' }, osTheme: 'light' });
    window.__sent = [];
    window.__previewState({
      open: true, undocked: false, width: 600,
      tabs: [
        { id: 1, kind: 'web', url: 'https://example.com', title: 'ex', active: false },
        { id: 2, kind: 'git', url: '', title: '', active: true },
      ],
    });
    const gitEl = document.querySelector('#pv-git');
    out.gitHidden = gitEl.hidden;
    out.gitDisplay = getComputedStyle(gitEl).display;
    out.gitHeight = gitEl.getBoundingClientRect().height;
    out.chromeMsgs = (window.__sent || []).map((raw) => {
      try { return typeof raw === 'string' ? JSON.parse(raw) : raw; } catch (e) { return null; }
    }).filter((m) => m && m.cmd === 'pv_chrome_h');
    out.ok = true;
  } catch (e) {
    out.ok = false;
    out.error = String(e && e.stack || e);
  }
  document.getElementById('test-result').textContent = JSON.stringify(out);
}

try {
  const b = runDom(buildPage(browserPanelsTest, true), 'browser-window');
  assert.strictEqual(b.ok, true, b.error);
  assert.notStrictEqual(b.gitDisplay, 'none', 'browser window: #pv-git visible');
  assert.strictEqual(b.gitHidden, false, 'browser window: #pv-git not hidden');
  assert(b.gitHeight > 100, 'browser window: #pv-git height > 100, got ' + b.gitHeight);
  assert(b.gitTop >= 70, 'browser window: #pv-git top >= 70, got ' + b.gitTop);
  assert(b.chromeAfterGit && b.chromeAfterGit.full === true, 'browser window: git tab asks for full chrome');
  assert.notStrictEqual(b.filesDisplay, 'none', 'browser window: #pv-files visible');
  assert.strictEqual(b.filesHidden, false, 'browser window: #pv-files not hidden');
  assert(b.chromeAfterFiles && b.chromeAfterFiles.full === true, 'browser window: files tab keeps full chrome');
  assert(b.chromeAfterWeb && b.chromeAfterWeb.full === false, 'browser window: web tab restores short chrome');
  assert.strictEqual(b.panelPath, '/tmp/x', 'browser window: files panel uses panelRoot');
  assert(b.filesListMsg && b.filesListMsg.path === '/tmp/x', 'browser window: files_list uses panelRoot');
  assert(b.gitChangesMsg && b.gitChangesMsg.id === 'p1', 'browser window: git_changes uses panelProject');
  console.log('browser window ok');

  const p = runDom(buildPage(plainPanelsTest, false), 'plain-window');
  assert.strictEqual(p.ok, true, p.error);
  assert.notStrictEqual(p.gitDisplay, 'none', 'plain window: #pv-git visible');
  assert.strictEqual(p.gitHidden, false, 'plain window: #pv-git not hidden');
  assert(p.gitHeight > 0, 'plain window: #pv-git has height, got ' + p.gitHeight);
  assert.strictEqual(p.chromeMsgs.length, 0, 'plain window: no pv_chrome_h sent');
  console.log('plain window ok');
  console.log('panels ok');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
