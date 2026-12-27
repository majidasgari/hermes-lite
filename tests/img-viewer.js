// Checks for the fullscreen image viewer in chat:
// `node tests/img-viewer.js`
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
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hl-img-viewer-'));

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

function imgViewerTest() {
  const out = { name: 'img-viewer' };
  try {
    window.__boot({ config: { lang: 'fa' }, osTheme: 'light' });
    window.__sent = [];
    const msgs = () => (window.__sent || []).map((raw) => {
      try { return typeof raw === 'string' ? JSON.parse(raw) : raw; } catch (e) { return null; }
    }).filter(Boolean);
    const box = document.querySelector('#img-viewer');
    const vim = document.querySelector('#img-viewer-img');
    const dataUri = 'data:image/png;base64,iVBORw0KGgo=';
    out.initialHidden = box.hidden;

    // 1. click a user-bubble image
    const a = document.createElement('img');
    a.className = 'msg-img';
    a.src = dataUri;
    document.body.appendChild(a);
    a.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    out.openHidden = box.hidden;
    out.openSrc = vim.src;
    out.overOn = msgs().some((m) => m.cmd === 'pv_overlay' && m.over === true);

    // 2. Escape closes and clears src
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    out.escHidden = box.hidden;
    out.escSrcAttr = vim.getAttribute('src');

    // 3. click an assistant markdown image, then close by clicking the viewer
    const b = document.createElement('img');
    b.className = 'md-img';
    b.src = 'https://example.com/a.png';
    document.body.appendChild(b);
    b.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    out.mdOpenHidden = box.hidden;
    out.mdOpenSrc = vim.src;
    box.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    out.backdropHidden = box.hidden;
    out.backdropSrcAttr = vim.getAttribute('src');

    // 4. an image without src does nothing
    const c = document.createElement('img');
    c.className = 'msg-img';
    document.body.appendChild(c);
    c.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    out.emptyHidden = box.hidden;
    out.ok = true;
  } catch (e) {
    out.ok = false;
    out.error = String(e && e.stack || e);
  }
  document.getElementById('test-result').textContent = JSON.stringify(out);
}

try {
  const r = runDom(buildPage(imgViewerTest), 'img-viewer');
  assert.strictEqual(r.ok, true, r.error);
  assert.strictEqual(r.initialHidden, true, 'viewer starts hidden');
  assert.strictEqual(r.openHidden, false, 'clicking .msg-img opens viewer');
  assert.strictEqual(r.openSrc, 'data:image/png;base64,iVBORw0KGgo=', 'viewer shows the clicked data URI');
  assert.strictEqual(r.overOn, true, 'opening viewer sends pv_overlay over:true');
  assert.strictEqual(r.escHidden, true, 'Escape closes viewer');
  assert.strictEqual(r.escSrcAttr, null, 'closing clears the viewer img src');
  assert.strictEqual(r.mdOpenHidden, false, 'clicking .md-img opens viewer');
  assert.strictEqual(r.mdOpenSrc, 'https://example.com/a.png', 'viewer shows the clicked https URL');
  assert.strictEqual(r.backdropHidden, true, 'clicking the viewer closes it');
  assert.strictEqual(r.backdropSrcAttr, null, 'closing via backdrop clears the viewer img src');
  assert.strictEqual(r.emptyHidden, true, 'an image without src leaves the viewer hidden');
  console.log('img viewer ok');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
