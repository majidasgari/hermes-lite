// Checks for Reader Mode (`ui/reader.js`), Translate (`ui/translate.js`), and toolbar buttons.
// `node tests/reader-translate.js`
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
const readerJs = fs.readFileSync(path.join(root, 'ui', 'reader.js'), 'utf8');
const translateJs = fs.readFileSync(path.join(root, 'ui', 'translate.js'), 'utf8').replace('__HL_TARGET_LANG__', '"fa"');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hl-reader-trans-'));

// 1. Check toolbar buttons emit expected IPC commands
const stub = '<script>window.ipc = { postMessage(m){ (window.__sent = window.__sent || []).push(m); } };</script>';
const chromeHtml = indexHtml
  .replace('<body data-theme="light">', () => '<body data-theme="light" data-window="browser">' + stub)
  .replace('/*__CSS__*/', () => css)
  .replace('/*__COLOR__*/', () => colorJs)
  .replace('/*__MD__*/', () => mdJs)
  .replace('/*__PURE__*/', () => pureJs)
  .replace('/*__APP__*/', () => appJs)
  .replace('</body>', () => `<pre id="test-result"></pre><script>(function(){
    const out = {};
    const msgs = () => (window.__sent || []).map(r => { try { return JSON.parse(r); } catch (_) { return null; } }).filter(Boolean);
    window.__boot({ config: { lang: 'en' }, browserWindow: true, osTheme: 'light' });
    const rb = document.querySelector('#pv-reader-btn');
    const tb = document.querySelector('#pv-translate-btn');
    out.readerBtn = !!rb;
    out.transBtn = !!tb;
    rb.click();
    tb.click();
    out.readerIpc = msgs().some(m => m.cmd === 'pv_reader_toggle');
    out.transIpc = msgs().some(m => m.cmd === 'pv_translate_page' && m.lang === 'en');

    function checkRightSide(lang, tab) {
      window.__boot({ config: { lang }, browserWindow: true, osTheme: 'light' });
      window.__previewState({ open: true, undocked: true, width: 1200, active: 0, tabs: [tab] });
      const wrap = document.querySelector('#pv-urlwrap');
      const wrapRect = wrap.getBoundingClientRect();
      const siRect = document.querySelector('#pv-siteinfo-btn').getBoundingClientRect();
      const mid = wrapRect.left + wrapRect.width / 2;
      const btns = ['#pv-reader-btn', '#pv-translate-btn', '#pv-pastego'].map((s) => {
        const b = document.querySelector(s);
        const r = b.getBoundingClientRect();
        const cs = getComputedStyle(b);
        return {
          s,
          w: cs.width,
          h: cs.height,
          onRight: r.left > mid && r.right <= wrapRect.right + 1,
          noOverlapSi: r.left >= siRect.right - 1,
        };
      });
      return { dir: document.documentElement.dir, wrapW: wrapRect.width, btns };
    }
    out.geomFaBlank = checkRightSide('fa', { id: 1, kind: 'web', url: 'about:blank', title: 'New', active: true });
    out.geomFaView = checkRightSide('fa', { id: 1, kind: 'web', url: 'https://example.com/page', title: 'Ex', active: true });
    out.geomEnBlank = checkRightSide('en', { id: 1, kind: 'web', url: 'about:blank', title: 'New', active: true });
    out.geomEnView = checkRightSide('en', { id: 1, kind: 'web', url: 'https://example.com/page', title: 'Ex', active: true });
    document.querySelector('#test-result').textContent = JSON.stringify(out);
  })();</script></body>`);

const f1 = path.join(tmp, 'chrome.html');
fs.writeFileSync(f1, chromeHtml);
const dom1 = cp.execFileSync(CHROME, [
  '--headless=new', '--no-sandbox', '--disable-gpu', '--window-size=1280,860',
  '--virtual-time-budget=3000', '--dump-dom', 'file://' + f1,
], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
const m1 = dom1.match(/<pre id="test-result"[^>]*>([\s\S]*?)<\/pre>/);
assert(m1, 'chrome test-result missing');
const r1 = JSON.parse(m1[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&'));
assert.strictEqual(r1.readerBtn, true);
assert.strictEqual(r1.transBtn, true);
assert.strictEqual(r1.readerIpc, true);
assert.strictEqual(r1.transIpc, true);
for (const key of ['geomFaBlank', 'geomFaView', 'geomEnBlank', 'geomEnView']) {
  const g = r1[key];
  assert.ok(g && g.wrapW > 200, key + ' wrap width');
  for (const b of g.btns) {
    assert.strictEqual(b.w, '22px', key + ' ' + b.s + ' width');
    assert.strictEqual(b.h, '22px', key + ' ' + b.s + ' height');
    assert.strictEqual(b.onRight, true, key + ' ' + b.s + ' should be on right side');
    assert.strictEqual(b.noOverlapSi, true, key + ' ' + b.s + ' should not overlap siteinfo');
  }
}

// 2. Check reader.js opens ShadowRoot overlay, switches theme, closes on toggle + translate.js batches & restores
const pageHtml = `<!doctype html><html><head><title>Sample Article</title></head><body>
  <script>window.__batches = []; window.ipc = { postMessage(m){ window.__batches.push(JSON.parse(m)); } };</script>
  <article><h1>Hello World</h1><p>This is a sample article paragraph with plenty of readable content so the reader mode extractor selects it properly over navigation chrome.</p><p>Second paragraph with additional text for testing inline translation and restoration behavior cleanly.</p></article>
  <pre id="test-result"></pre>
  <script>
    const out = {};
    ${readerJs}
    const host = document.getElementById('__hermes_reader_host__');
    out.readerOpened = !!(host && host.shadowRoot);
    const darkBtn = host.shadowRoot.querySelector('button[data-theme="dark"]');
    darkBtn.click();
    out.readerDark = host.shadowRoot.querySelector('.wrap').dataset.theme === 'dark';
    ${readerJs}
    out.readerClosed = !document.getElementById('__hermes_reader_host__');

    ${translateJs}
    out.batchCount = window.__batches.filter(b => b.cmd === 'page_translate_batch').length;
    out.hasBanner = !!document.getElementById('__hl_translate_banner');
    const b0 = window.__batches[0];
    window.__hlTranslateApply(b0.id, b0.texts.map(t => 'TR:' + t));
    out.applied = document.querySelector('h1').textContent.startsWith('TR:');
    window.__hlTranslateRestore();
    out.restored = document.querySelector('h1').textContent === 'Hello World' && !document.getElementById('__hl_translate_banner');
    document.querySelector('#test-result').textContent = JSON.stringify(out);
  </script>
</body></html>`;

const f2 = path.join(tmp, 'page.html');
fs.writeFileSync(f2, pageHtml);
const dom2 = cp.execFileSync(CHROME, [
  '--headless=new', '--no-sandbox', '--disable-gpu',
  '--virtual-time-budget=3000', '--dump-dom', 'file://' + f2,
], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
const m2 = dom2.match(/<pre id="test-result"[^>]*>([\s\S]*?)<\/pre>/);
assert(m2, 'page test-result missing');
const r2 = JSON.parse(m2[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&'));
assert.strictEqual(r2.readerOpened, true);
assert.strictEqual(r2.readerDark, true);
assert.strictEqual(r2.readerClosed, true);
assert.ok(r2.batchCount >= 1, 'expected at least 1 translation batch');
assert.strictEqual(r2.hasBanner, true);
assert.strictEqual(r2.applied, true);
assert.strictEqual(r2.restored, true);
console.log('reader-translate OK:', { r1, r2 });
