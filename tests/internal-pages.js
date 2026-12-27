// Checks for dedicated hermes:// internal browser pages (settings, downloads, bookmarks, history):
// `node tests/internal-pages.js`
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
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hl-internal-pages-'));

function runDom(html, name) {
  const file = path.join(tmp, name + '.html');
  fs.writeFileSync(file, html);
  const dom = cp.execFileSync(CHROME, [
    '--headless=new', '--no-sandbox', '--disable-gpu',
    '--window-size=1280,860',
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
  const body = '<body data-theme="light" data-window="browser">' + stub;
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

function internalPagesTest() {
  const out = {};
  try {
    window.__boot({
      config: { lang: 'fa', pvNtShowBookmarks: false },
      browserWindow: true,
      osTheme: 'light',
    });
    const msgs = () => (window.__sent || []).map((raw) => {
      try { return typeof raw === 'string' ? JSON.parse(raw) : raw; } catch (_) { return null; }
    }).filter(Boolean);
    const last = (cmd) => {
      const hits = msgs().filter((m) => m.cmd === cmd);
      return hits.length ? hits[hits.length - 1] : null;
    };
    const pushTab = (tab, extra) => {
      window.__previewState(Object.assign({
        open: true, undocked: true, width: 1200,
        tabs: [
          { id: 1, kind: 'web', url: 'https://example.com', title: 'Example', active: false },
          Object.assign({ active: true }, tab),
        ],
        bookmarks: [{ id: 1, title: 'Rust', url: 'https://rust-lang.org/', folder: '', on_bar: true }],
        topSites: [],
      }, extra || {}));
    };

    // 1. Settings tab (general -> appearance -> privacy -> containers)
    window.__sent = [];
    pushTab({ id: 2, kind: 'settings', url: 'hermes://settings', title: '' });
    out.setAddr = document.querySelector('#pv-address').value;
    out.setHidden = document.querySelector('#pv-bsettings').hidden;
    out.setTabLabel = document.querySelector('.pv-tab.active .pv-tab-label').textContent;
    out.setHasIcon = !!document.querySelector('.pv-tab.active .pv-tab-fav svg');
    out.setChromeFull = last('pv_chrome_h');
    out.setOverlayTrue = msgs().some((m) => m.cmd === 'pv_overlay' && m.over === true);

    window.__sent = [];
    document.querySelector('#pbs-rail [data-pbs="appearance"]').click();
    out.setAppAddr = document.querySelector('#pv-address').value;
    out.setAppUrlMsg = last('pv_set_internal_url');
    out.setAppPaneVisible = !document.querySelector('#pbs-pane-appearance').hidden;

    // Internal links in Settings -> Privacy open dedicated new tabs
    document.querySelector('#pbs-rail [data-pbs="privacy"]').click();
    window.__sent = [];
    document.querySelector('#pbs-open-bm').click();
    out.openBmMsg = last('pv_bookmarks_tab');
    window.__sent = [];
    document.querySelector('#pbs-open-clear').click();
    out.openClearMsg = last('pv_history_tab');
    window.__sent = [];
    document.querySelector('#pbs-open-perms').click();
    out.openPermsMsg = last('pv_history_tab');

    window.__sent = [];
    document.querySelector('#pbs-close').click();
    out.setCloseMsg = last('pv_close_tab');

    // 2. Downloads tab (toolbar button ALWAYS opens new tab even while on downloads)
    window.__sent = [];
    pushTab({ id: 3, kind: 'downloads', url: 'hermes://downloads', title: '' });
    out.dlAddr = document.querySelector('#pv-address').value;
    out.dlHidden = document.querySelector('#pv-downloads').hidden;
    out.dlTabLabel = document.querySelector('.pv-tab.active .pv-tab-label').textContent;
    out.dlOverlayTrue = msgs().some((m) => m.cmd === 'pv_overlay' && m.over === true);
    window.__sent = [];
    document.querySelector('#pv-dl-btn').click();
    out.dlBtnWhileOnDl = last('pv_downloads_tab');
    window.__sent = [];
    document.querySelector('#pd-close').click();
    out.dlCloseMsg = last('pv_close_tab');

    // 3. Bookmarks tab (hides New Tab chrome, forces bookmarks visible even if pvNtShowBookmarks === false)
    window.__sent = [];
    pushTab({ id: 4, kind: 'bookmarks', url: 'hermes://bookmarks', title: '' });
    const bmEl = document.querySelector('#pv-bookmarks');
    out.bmAddr = document.querySelector('#pv-address').value;
    out.bmHidden = bmEl.hidden;
    out.bmDataPage = bmEl.dataset.page;
    out.bmTabLabel = document.querySelector('.pv-tab.active .pv-tab-label').textContent;
    out.bmHasIcon = !!document.querySelector('.pv-tab.active .pv-tab-fav svg');
    out.bmHeroDisplay = getComputedStyle(document.querySelector('#nt-hero')).display;
    out.bmSearchDisplay = getComputedStyle(document.querySelector('#nt-search-box')).display;
    out.bmCustDisplay = getComputedStyle(document.querySelector('#nt-customize-btn')).display;
    out.bmSecDisplay = getComputedStyle(document.querySelector('#nt-bm-sec')).display;
    out.bmCloseDisplay = getComputedStyle(document.querySelector('#pb-close')).display;
    out.bmCards = document.querySelectorAll('#pb-list .pv-bm-card').length;
    out.bmOverlayTrue = msgs().some((m) => m.cmd === 'pv_overlay' && m.over === true);
    window.__sent = [];
    document.querySelector('#pb-close').click();
    out.bmCloseMsg = last('pv_close_tab');

    // 4. History tab (renders __pvHistoryPage rows, rail updates URL)
    window.__sent = [];
    pushTab({ id: 5, kind: 'history', url: 'hermes://history', title: '' });
    const hpReq = last('pv_history_page');
    out.histAddr = document.querySelector('#pv-address').value;
    out.histHidden = document.querySelector('#pv-history').hidden;
    out.histTabLabel = document.querySelector('.pv-tab.active .pv-tab-label').textContent;
    out.histHasIcon = !!document.querySelector('.pv-tab.active .pv-tab-fav svg');
    out.histOverlayTrue = msgs().some((m) => m.cmd === 'pv_overlay' && m.over === true);
    if (hpReq) {
      window.__pvHistoryPage(hpReq.id, {
        page: 0,
        total: 1,
        items: [{ url: 'https://rust-lang.org/', title: 'Rust', ts: 1798312437, favicon: '' }],
      });
    }
    out.histRowCount = document.querySelectorAll('#ph-list .ph-row').length;

    window.__sent = [];
    document.querySelector('#ph-clear-nav').click();
    out.histClearAddr = document.querySelector('#pv-address').value;
    out.histClearUrlMsg = last('pv_set_internal_url');

    window.__sent = [];
    document.querySelector('#ph-perms-nav').click();
    out.histPermsAddr = document.querySelector('#pv-address').value;
    out.histPermsUrlMsg = last('pv_set_internal_url');

    window.__sent = [];
    document.querySelector('#ph-close').click();
    out.histCloseMsg = last('pv_close_tab');

    // 5. History clear sub-URL opens directly on clear view
    window.__sent = [];
    pushTab({ id: 6, kind: 'history', url: 'hermes://history/clear', title: '' });
    out.histDirectClearAddr = document.querySelector('#pv-address').value;
    out.histDirectClearVisible = !document.querySelector('#ph-clear-view').hidden;

    // 6. Tab sheet shows localized title + canonical URL for all 4 internal pages
    window.__previewState({
      open: true, undocked: true, width: 1200,
      tabs: [
        { id: 10, kind: 'settings', url: 'hermes://settings/appearance', title: '', active: true },
        { id: 11, kind: 'downloads', url: 'hermes://downloads', title: '', active: false },
        { id: 12, kind: 'bookmarks', url: 'hermes://bookmarks', title: '', active: false },
        { id: 13, kind: 'history', url: 'hermes://history/permissions', title: '', active: false },
      ],
      bookmarks: [], topSites: [],
    });
    document.querySelector('#pv-tabcount').click();
    out.sheetUrls = [...document.querySelectorAll('#pv-sheet-list .pv-sheet-url')].map((el) => el.textContent);

    out.ok = true;
  } catch (e) {
    out.ok = false;
    out.error = String(e && e.stack || e);
  }
  document.getElementById('test-result').textContent = JSON.stringify(out);
}

try {
  const r = runDom(buildPage(internalPagesTest), 'internal-pages');
  assert.strictEqual(r.ok, true, r.error);

  assert.strictEqual(r.setAddr, 'hermes://settings');
  assert.strictEqual(r.setHidden, false);
  assert.strictEqual(r.setTabLabel, 'تنظیمات مرورگر');
  assert.strictEqual(r.setHasIcon, true);
  assert.deepStrictEqual(r.setChromeFull, { cmd: 'pv_chrome_h', full: true });
  assert.strictEqual(r.setOverlayTrue, false);
  assert.strictEqual(r.setAppAddr, 'hermes://settings/appearance');
  assert.deepStrictEqual(r.setAppUrlMsg, { cmd: 'pv_set_internal_url', url: 'hermes://settings/appearance' });
  assert.strictEqual(r.setAppPaneVisible, true);
  assert.deepStrictEqual(r.openBmMsg, { cmd: 'pv_bookmarks_tab' });
  assert.deepStrictEqual(r.openClearMsg, { cmd: 'pv_history_tab', view: 'clear' });
  assert.deepStrictEqual(r.openPermsMsg, { cmd: 'pv_history_tab', view: 'perms' });
  assert.deepStrictEqual(r.setCloseMsg, { cmd: 'pv_close_tab', tab: 2 });

  assert.strictEqual(r.dlAddr, 'hermes://downloads');
  assert.strictEqual(r.dlHidden, false);
  assert.strictEqual(r.dlTabLabel, 'دانلودها');
  assert.strictEqual(r.dlOverlayTrue, false);
  assert.deepStrictEqual(r.dlBtnWhileOnDl, { cmd: 'pv_downloads_tab' });
  assert.deepStrictEqual(r.dlCloseMsg, { cmd: 'pv_close_tab', tab: 3 });

  assert.strictEqual(r.bmAddr, 'hermes://bookmarks');
  assert.strictEqual(r.bmHidden, false);
  assert.strictEqual(r.bmDataPage, 'bookmarks');
  assert.strictEqual(r.bmTabLabel, 'بوکمارک‌ها');
  assert.strictEqual(r.bmHasIcon, true);
  assert.strictEqual(r.bmHeroDisplay, 'none');
  assert.strictEqual(r.bmSearchDisplay, 'none');
  assert.strictEqual(r.bmCustDisplay, 'none');
  assert.strictEqual(r.bmSecDisplay, 'block');
  assert.notStrictEqual(r.bmCloseDisplay, 'none');
  assert.strictEqual(r.bmCards, 1);
  assert.strictEqual(r.bmOverlayTrue, false);
  assert.deepStrictEqual(r.bmCloseMsg, { cmd: 'pv_close_tab', tab: 4 });

  assert.strictEqual(r.histAddr, 'hermes://history');
  assert.strictEqual(r.histHidden, false);
  assert.strictEqual(r.histTabLabel, 'تاریخچه');
  assert.strictEqual(r.histHasIcon, true);
  assert.strictEqual(r.histOverlayTrue, false);
  assert.strictEqual(r.histRowCount, 1);
  assert.strictEqual(r.histClearAddr, 'hermes://history/clear');
  assert.deepStrictEqual(r.histClearUrlMsg, { cmd: 'pv_set_internal_url', url: 'hermes://history/clear' });
  assert.strictEqual(r.histPermsAddr, 'hermes://history/permissions');
  assert.deepStrictEqual(r.histPermsUrlMsg, { cmd: 'pv_set_internal_url', url: 'hermes://history/permissions' });
  assert.deepStrictEqual(r.histCloseMsg, { cmd: 'pv_close_tab', tab: 5 });

  assert.strictEqual(r.histDirectClearAddr, 'hermes://history/clear');
  assert.strictEqual(r.histDirectClearVisible, true);

  assert.deepStrictEqual(r.sheetUrls, [
    'hermes://settings/appearance',
    'hermes://downloads',
    'hermes://bookmarks',
    'hermes://history/permissions',
  ]);
  console.log('internal pages ok');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
