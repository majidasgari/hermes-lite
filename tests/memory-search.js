// Checks for automatic tab Memory Saver UI (discarded class + settings) and Custom Search Engines.
// `node tests/memory-search.js`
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
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hl-mem-search-'));

const stub = '<script>window.ipc = { postMessage(m){ (window.__sent = window.__sent || []).push(m); } };</script>';
const html = indexHtml
  .replace('<body data-theme="light">', () => '<body data-theme="light" data-window="browser">' + stub)
  .replace('/*__CSS__*/', () => css)
  .replace('/*__COLOR__*/', () => colorJs)
  .replace('/*__MD__*/', () => mdJs)
  .replace('/*__PURE__*/', () => pureJs)
  .replace('/*__APP__*/', () => appJs)
  .replace('</body>', () => `<pre id="test-result"></pre><script>(function(){
    const out = {};
    try {
      const msgs = () => (window.__sent || []).map(r => { try { return JSON.parse(r); } catch (_) { return null; } }).filter(Boolean);
      window.__boot({ config: { lang: 'en', memorySaver: true, memorySaverMinutes: 60 }, browserWindow: true, osTheme: 'light' });
      window.__previewState({
        open: true, undocked: true, width: 1200,
        tabs: [
          { id: 1, kind: 'web', url: 'https://example.com', title: 'Active', active: true, discarded: false },
          { id: 2, kind: 'web', url: 'https://docs.rs/', title: 'Sleeping', active: false, discarded: true },
        ]
      });
      const sleeping = document.querySelector('.pv-tab[data-tab-id="2"]');
      out.hasDiscardedClass = !!(sleeping && sleeping.classList.contains('discarded'));
      const active = document.querySelector('.pv-tab[data-tab-id="1"]');
      out.activeNotDiscarded = !!(active && !active.classList.contains('discarded'));

      const ms = document.querySelector('#pbs-mem-saver');
      out.msExists = !!ms;
      ms.checked = false;
      ms.onchange({ target: ms });
      out.msSaved = msgs().some(m => m.cmd === 'pv_set_config_key' && m.key === 'memorySaver' && m.value === false);

      const mm = document.querySelector('#pbs-mem-minutes');
      mm.value = '15';
      mm.onchange({ target: mm });
      out.mmSaved = msgs().some(m => m.cmd === 'pv_set_config_key' && m.key === 'memorySaverMinutes' && m.value === 15);

      const me = document.querySelector('#pbs-mem-exclude');
      me.value = 'mail.google.com';
      me.onchange({ target: me });
      out.meSaved = msgs().some(m => m.cmd === 'pv_set_config_key' && m.key === 'memorySaverExclude' && m.value === 'mail.google.com');

      document.querySelector('#pbs-cse-name').value = 'MDN';
      document.querySelector('#pbs-cse-kw').value = '@mdn';
      document.querySelector('#pbs-cse-url').value = 'https://developer.mozilla.org/en-US/search?q=%s';
      document.querySelector('#pbs-cse-add').click();
      const cseMsg = msgs().filter(m => m.cmd === 'pv_set_config_key' && m.key === 'customSearchEngines').pop();
      out.cseAdded = !!(cseMsg && Array.isArray(cseMsg.value) && cseMsg.value.some(x => x.keyword === 'mdn' && x.name === 'MDN'));
      out.cseRowCount = document.querySelectorAll('#pbs-cse-list .pbs-cse-row').length;
      out.cseInSelect = !!document.querySelector('#pbs-search option[value="custom:mdn"]');
    } catch (e) {
      out.error = String(e && e.stack || e);
    }
    document.querySelector('#test-result').textContent = JSON.stringify(out);
  })();</script></body>`);

const file = path.join(tmp, 'mem-search.html');
fs.writeFileSync(file, html);
const dom = cp.execFileSync(CHROME, [
  '--headless=new', '--no-sandbox', '--disable-gpu',
  '--window-size=1280,860',
  '--virtual-time-budget=4000', '--dump-dom', 'file://' + file,
], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
const m = dom.match(/<pre id="test-result"[^>]*>([\s\S]*?)<\/pre>/);
assert(m, 'test-result missing');
const res = JSON.parse(m[1].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&'));
assert(!res.error, res.error);
assert.strictEqual(res.hasDiscardedClass, true);
assert.strictEqual(res.activeNotDiscarded, true);
assert.strictEqual(res.msExists, true);
assert.strictEqual(res.msSaved, true);
assert.strictEqual(res.mmSaved, true);
assert.strictEqual(res.meSaved, true);
assert.strictEqual(res.cseAdded, true);
assert.ok(res.cseRowCount >= 4, 'expected default 3 + MDN');
assert.strictEqual(res.cseInSelect, true);
console.log('memory-search OK:', res);
