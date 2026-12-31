// Checks for Quick Tab Search (Ctrl+Shift+A), Back/Forward history menu, and Spellcheck toggle.
// `node tests/nav-tab-polish.js`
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
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hl-nav-polish-'));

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
      window.__boot({ config: { lang: 'en', spellCheck: true }, browserWindow: true, osTheme: 'light' });
      window.__previewState({
        open: true, undocked: true, width: 1200,
        tabs: [
          { id: 1, kind: 'web', url: 'https://github.com/rust-lang', title: 'Rust GitHub', active: true },
          { id: 2, kind: 'web', url: 'https://docs.rs/', title: 'Docs.rs', active: false },
        ]
      });
      window.__pvOpenTabSearch();
      const pop = document.querySelector('#pv-tabsearch');
      const inp = document.querySelector('#pv-ts-filter');
      out.open = !pop.hidden;
      out.allCount = document.querySelectorAll('#pv-ts-list .pv-ctx-item').length;
      inp.value = 'docs';
      inp.oninput();
      out.filteredCount = document.querySelectorAll('#pv-ts-list .pv-ctx-item').length;
      document.querySelector('#pv-ts-list .pv-ctx-item').click();
      out.selected2 = msgs().some(m => m.cmd === 'pv_select_tab' && m.tab === 2);
      out.closedAfter = pop.hidden;

      const back = document.querySelector('#pv-back');
      back.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 20, clientY: 20 }));
      out.histMenu = msgs().some(m => m.cmd === 'pv_history_menu' && m.forward === false);

      const sp = document.querySelector('#pbs-spellcheck');
      out.spellExists = !!sp;
      sp.checked = false;
      sp.onchange({ target: sp });
      out.spellSaved = msgs().some(m => m.cmd === 'pv_set_config_key' && m.key === 'spellCheck' && m.value === false);
    } catch (e) {
      out.error = String(e && e.stack || e);
    }
    document.querySelector('#test-result').textContent = JSON.stringify(out);
  })();</script></body>`);

const file = path.join(tmp, 'nav.html');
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
assert.strictEqual(res.open, true);
assert.strictEqual(res.allCount, 2);
assert.strictEqual(res.filteredCount, 1);
assert.strictEqual(res.selected2, true);
assert.strictEqual(res.closedAfter, true);
assert.strictEqual(res.histMenu, true);
assert.strictEqual(res.spellExists, true);
assert.strictEqual(res.spellSaved, true);
fs.rmSync(tmp, { recursive: true, force: true });
console.log('nav-tab-polish: ok');
