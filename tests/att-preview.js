// Checks that clicking an attached-image chip opens it in the chat image viewer.
// `node tests/att-preview.js`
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
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hl-att-preview-'));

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

async function attPreviewTest() {
  const out = { name: 'att-preview' };
  const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
  try {
    window.__boot({ config: { lang: 'fa' }, osTheme: 'light' });
    window.__sent = [];
    const msgs = () => (window.__sent || []).map((raw) => {
      try { return typeof raw === 'string' ? JSON.parse(raw) : raw; } catch (e) { return null; }
    }).filter(Boolean);
    const readImages = () => msgs().filter((m) => m.cmd === 'read_image');
    const box = document.querySelector('#img-viewer');
    const vim = document.querySelector('#img-viewer-img');

    // 1. one chip is rendered with clickable name and path title.
    window.__picked(['/tmp/pasted-1.png']);
    const nm = document.querySelector('.att .att-name');
    out.chipCount = document.querySelectorAll('.att').length;
    out.hasName = !!nm;
    out.nameTitle = nm ? nm.title : null;
    out.cursor = nm ? getComputedStyle(nm).cursor : null;

    // 2. clicking the name requests the image and opens the viewer.
    nm.click();
    const req1 = readImages().find((m) => m.path === '/tmp/pasted-1.png') || null;
    out.firstReq = req1 ? { cmd: req1.cmd, path: req1.path } : null;
    window.__readImage(req1 ? req1.id : -1, { data: 'iVBORw0KGgo=', mime: 'image/png' });
    await tick();
    out.openHidden = box.hidden;
    out.openSrc = vim.src;

    // 3. Escape closes the viewer.
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    out.escHidden = box.hidden;

    // 4. clicking again uses imgCache and sends no new read_image.
    nm.click();
    await tick();
    out.reopenHidden = box.hidden;
    out.reopenSrc = vim.src;
    out.cachedReqCount = readImages().filter((m) => m.path === '/tmp/pasted-1.png').length;

    // 5. the remove button deletes the chip without opening the viewer or reading the image.
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    out.beforeRemoveHidden = box.hidden;
    const beforeRemoveReads = readImages().length;
    document.querySelector('.att button').click();
    await tick();
    out.afterRemoveChildren = document.querySelector('#attachments').children.length;
    out.afterRemoveHidden = box.hidden;
    out.afterRemoveReads = readImages().length - beforeRemoveReads;

    // 6. a non-image path fails silently and the viewer stays hidden.
    window.__picked(['/tmp/not-image.bin']);
    const nm2 = document.querySelector('.att .att-name');
    nm2.click();
    const req2 = readImages().find((m) => m.path === '/tmp/not-image.bin') || null;
    out.secondReq = req2 ? { cmd: req2.cmd, path: req2.path } : null;
    window.__readImage(req2 ? req2.id : -1, null);
    await tick();
    out.errorHidden = box.hidden;
    out.ok = true;
  } catch (e) {
    out.ok = false;
    out.error = String(e && e.stack || e);
  }
  document.getElementById('test-result').textContent = JSON.stringify(out);
}

try {
  const r = runDom(buildPage(attPreviewTest), 'att-preview');
  assert.strictEqual(r.ok, true, r.error);
  assert.strictEqual(r.chipCount, 1, 'one attachment chip is rendered');
  assert.strictEqual(r.hasName, true, '.att-name exists');
  assert.strictEqual(r.nameTitle, '/tmp/pasted-1.png', 'chip name title is the image path');
  assert.strictEqual(r.cursor, 'zoom-in', 'chip name uses zoom-in cursor');
  assert.deepStrictEqual(r.firstReq, { cmd: 'read_image', path: '/tmp/pasted-1.png' }, 'clicking the chip name sends read_image');
  assert.strictEqual(r.openHidden, false, 'clicking the chip name opens the viewer');
  assert.strictEqual(r.openSrc, 'data:image/png;base64,iVBORw0KGgo=', 'viewer shows the attached image');
  assert.strictEqual(r.escHidden, true, 'Escape closes the attachment viewer');
  assert.strictEqual(r.reopenHidden, false, 'second click reopens the viewer');
  assert.strictEqual(r.reopenSrc, 'data:image/png;base64,iVBORw0KGgo=', 'reopened viewer shows the cached image');
  assert.strictEqual(r.cachedReqCount, 1, 'second click uses imgCache with no new read_image');
  assert.strictEqual(r.beforeRemoveHidden, true, 'viewer is closed before remove click');
  assert.strictEqual(r.afterRemoveChildren, 0, 'remove button deletes the chip');
  assert.strictEqual(r.afterRemoveHidden, true, 'remove button does not open the viewer');
  assert.strictEqual(r.afterRemoveReads, 0, 'remove button sends no read_image');
  assert.deepStrictEqual(r.secondReq, { cmd: 'read_image', path: '/tmp/not-image.bin' }, 'clicking the second chip requests its image');
  assert.strictEqual(r.errorHidden, true, 'failed image read leaves the viewer hidden');
  console.log('att-chip preview ok');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
