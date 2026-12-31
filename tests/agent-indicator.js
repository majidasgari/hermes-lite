// Checks for the "page in the agent's hands" indicator in Hermes Browser.
// `node tests/agent-indicator.js`
//
// Inlines index.html + css + app.js like the other harness tests, boots the browser chrome,
// feeds a __previewState payload with a tab whose `agentUntil` is in the future, and asserts
// the agent class lands on the right tab pill, the address bar, and the #pv-agent-tag badge.
// Then Date.now is advanced past expiry and the classes are asserted to revert.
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
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hl-agent-indicator-'));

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
      const BASE = 2000000;
      let now = BASE;
      Date.now = () => now;

      window.__boot({ config: { lang: 'en', spellCheck: true }, browserWindow: true, osTheme: 'light' });
      const state = {
        open: true, undocked: true, width: 1200,
        tabs: [
          { id: 1, kind: 'web', url: 'https://a.example', title: 'A', active: true, agentUntil: BASE + 5000 },
          { id: 2, kind: 'web', url: 'https://b.example', title: 'B', active: false },
        ]
      };
      window.__previewState(state);

      const pill1 = document.querySelector('#pv-tabs .pv-tab[data-tab-id="1"]');
      const pill2 = document.querySelector('#pv-tabs .pv-tab[data-tab-id="2"]');
      const tag = document.getElementById('pv-agent-tag');
      out.pillAgent = !!(pill1 && pill1.classList.contains('agent'));
      out.pill2Agent = !!(pill2 && pill2.classList.contains('agent'));
      out.urlwrapAgent = document.getElementById('pv-urlwrap').classList.contains('agent');
      out.activePillAgent = document.getElementById('pv-tab-active').classList.contains('agent');
      out.tagHidden = tag.hidden;
      out.tagText = tag.textContent;

      // Advance past expiry and re-render with the same state.
      now = BASE + 10000;
      window.__previewState(state);
      out.pillAgentAfter = !(document.querySelector('#pv-tabs .pv-tab[data-tab-id="1"]').classList.contains('agent'));
      out.urlwrapAgentAfter = !document.getElementById('pv-urlwrap').classList.contains('agent');
      out.tagHiddenAfter = tag.hidden;
    } catch (e) {
      out.error = String(e && e.stack || e);
    }
    document.querySelector('#test-result').textContent = JSON.stringify(out);
  })();</script></body>`);

const file = path.join(tmp, 'agent.html');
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
assert.strictEqual(res.pillAgent, true, 'the agent tab pill must carry the .agent class');
assert.strictEqual(res.pill2Agent, false, 'a non-agent tab pill must not carry the .agent class');
assert.strictEqual(res.urlwrapAgent, true, '#pv-urlwrap must carry the .agent class while the active tab is in the agent\'s hands');
assert.strictEqual(res.activePillAgent, true, '#pv-tab-active must carry the .agent class');
assert.strictEqual(res.tagHidden, false, '#pv-agent-tag must be visible');
assert.strictEqual(res.tagText, 'Agent', '#pv-agent-tag text must come from i18n (en = "Agent")');
assert.strictEqual(res.pillAgentAfter, true, 'agent class must clear from the tab pill after expiry');
assert.strictEqual(res.urlwrapAgentAfter, true, 'agent class must clear from #pv-urlwrap after expiry');
assert.strictEqual(res.tagHiddenAfter, true, '#pv-agent-tag must hide after expiry');
fs.rmSync(tmp, { recursive: true, force: true });
console.log('agent-indicator: ok');
