// Checks for the address-bar "Paste and go" button (clipboard -> navigate/search/special).
// `node tests/paste-go.js`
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
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hl-pastego-'));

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

async function pasteGoTest() {
  const out = { name: 'paste-go' };
  try {
    window.__boot({ config: { lang: 'fa' }, osTheme: 'light' });
    const btn = document.querySelector('#pv-pastego');
    const wrap = document.querySelector('#pv-urlwrap');
    const addr = document.querySelector('#pv-address');
    out.exists = !!btn;
    out.inWrap = !!(btn && wrap && wrap.contains(btn));
    out.afterAddr = !!(btn && addr && (addr.compareDocumentPosition(btn) & Node.DOCUMENT_POSITION_FOLLOWING));
    out.titleFa = btn ? btn.title : null;

    window.__boot({ config: { lang: 'en' }, osTheme: 'light' });
    out.titleEn = document.querySelector('#pv-pastego').title;

    window.__previewState({ open: true, width: 672, active: 0, tabs: [{ id: 1, kind: 'web', url: 'https://example.com', title: 'ex', active: true }] });
    window.__sent = [];
    const b2 = document.querySelector('#pv-pastego');
    const a2 = document.querySelector('#pv-address');
    const bs = getComputedStyle(b2);
    out.styleWidth = bs.width;
    out.styleHeight = bs.height;
    out.styleDisplay = bs.display;
    out.addrPadRight = getComputedStyle(a2).paddingRight;

    const msgs = () => (window.__sent || []).map((raw) => {
      try { return typeof raw === 'string' ? JSON.parse(raw) : raw; } catch (e) { return null; }
    }).filter(Boolean);
    const clickPaste = () => {
      window.__sent = [];
      b2.click();
      const m = msgs().filter((x) => x.cmd === 'clipboard_text').slice(-1)[0] || null;
      return m ? m.id : null;
    };

    const id1 = clickPaste();
    out.id1 = id1;
    window.__clipboardText(id1, 'https://example.org/x');
    const nav1 = msgs().filter((m) => m.cmd === 'pv_navigate').slice(-1)[0] || null;
    out.nav1 = nav1;
    out.addrAfterNav1 = a2.value;

    const id2 = clickPaste();
    window.__clipboardText(id2, 'قیمت دلار');
    const nav2 = msgs().filter((m) => m.cmd === 'pv_navigate').slice(-1)[0] || null;
    out.nav2 = nav2;

    const id3 = clickPaste();
    window.__sent = [];
    window.__clipboardText(id3, '   ');
    out.blankNavCount = msgs().filter((m) => m.cmd === 'pv_navigate').length;

    const id4 = clickPaste();
    window.__sent = [];
    window.__clipboardText(id4, 'hermes://settings');
    out.specialSettings = msgs().filter((m) => m.cmd === 'pv_settings_tab').slice(-1)[0] || null;
    out.specialNavCount = msgs().filter((m) => m.cmd === 'pv_navigate').length;

    // Stale id after a fresh click must be ignored.
    clickPaste();
    window.__sent = [];
    window.__clipboardText(id1, 'https://stale.example/');
    out.staleNavCount = msgs().filter((m) => m.cmd === 'pv_navigate').length;

    out.ok = true;
  } catch (e) {
    out.ok = false;
    out.error = String(e && e.stack || e);
  }
  document.getElementById('test-result').textContent = JSON.stringify(out);
}

try {
  const r = runDom(buildPage(pasteGoTest), 'paste-go');
  assert.strictEqual(r.ok, true, r.error);
  assert.strictEqual(r.exists, true, '#pv-pastego exists');
  assert.strictEqual(r.inWrap, true, '#pv-pastego is inside #pv-urlwrap');
  assert.strictEqual(r.afterAddr, true, '#pv-pastego comes after #pv-address');
  assert.strictEqual(r.titleFa, 'چسباندن و رفتن', 'persian title');
  assert.strictEqual(r.titleEn, 'Paste and go', 'english title');
  assert.strictEqual(r.styleWidth, '22px', 'button width 22px');
  assert.strictEqual(r.styleHeight, '22px', 'button height 22px');
  assert.strictEqual(r.styleDisplay, 'flex', 'button display flex');
  assert.strictEqual(r.addrPadRight, '84px', 'address padding-right reserves space for url actions');
  assert(r.id1 > 0, 'click sends clipboard_text with id');
  assert.deepStrictEqual(r.nav1, { cmd: 'pv_navigate', url: 'https://example.org/x' }, 'url paste navigates');
  assert.strictEqual(r.addrAfterNav1, 'https://example.org/x', 'address value holds pasted text');
  assert(r.nav2 && r.nav2.cmd === 'pv_navigate', 'search paste sends pv_navigate');
  assert(r.nav2.url.startsWith('https://www.google.com/search?q='), 'search uses engine base, got ' + r.nav2.url);
  assert(r.nav2.url.includes('%D9%82%DB%8C%D9%85%D8%AA'), 'search url encodes persian text');
  assert.strictEqual(r.blankNavCount, 0, 'blank clipboard sends no navigate');
  assert.deepStrictEqual(r.specialSettings, { cmd: 'pv_settings_tab', section: 'general' }, 'hermes://settings opens settings tab');
  assert.strictEqual(r.specialNavCount, 0, 'hermes://settings sends no navigate');
  assert.strictEqual(r.staleNavCount, 0, 'stale id response is ignored');
  console.log('paste-go ok');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
