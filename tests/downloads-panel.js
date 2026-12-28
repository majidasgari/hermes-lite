// Checks for the Chrome-style downloads panel: grouping, tiles, search and row actions.
// `node tests/downloads-panel.js`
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
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hl-downloads-'));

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

function downloadsPanelTest() {
  const out = { name: 'downloads-panel' };
  try {
    window.__boot({ config: { lang: 'en' }, osTheme: 'light' });
    window.__sent = [];
    window.__pvTogglePanel('downloads');
    const items = [
      { id: 1, filename: 'archive.pdf', url: 'https://example.com/archive.pdf', path: '/home/maxv/Takeout/archive.pdf', total: 10, received: 10, progress: 1, state: 'done', ts: 1798312437 },
      { id: 2, filename: 'big.bin', url: 'https://example.com/big.bin', path: '', total: 0, received: 0, progress: 0, state: 'active', ts: 1798312437 },
      { id: 3, filename: 'data.xlsx', url: 'https://example.com/data.xlsx', path: '', total: 5, received: 5, progress: 1, state: 'done', ts: 1798226037 },
    ];
    const cards = () => Array.from(document.querySelectorAll('#pd-list .pd-card'));
    const msgs = () => (window.__sent || []).map((raw) => {
      try { return typeof raw === 'string' ? JSON.parse(raw) : raw; } catch (e) { return null; }
    }).filter(Boolean);
    const lastCmd = (cmd) => {
      const hits = msgs().filter((m) => m.cmd === cmd);
      return hits.length ? hits[hits.length - 1] : null;
    };

    window.__pvDownloads({ items, activeCount: 1 });
    out.cardCount = cards().length;
    const dates = Array.from(document.querySelectorAll('#pd-list .pd-date'));
    out.dateCount = dates.length;
    out.dateTexts = dates.map((x) => x.textContent);
    out.tiles = cards().map((c) => {
      const tile = c.querySelector('.pd-tile');
      return tile ? tile.textContent : null;
    });

    const first = cards()[0];
    const firstDir = first.querySelector('.pd-dir');
    out.firstDir = firstDir ? firstDir.textContent : null;
    out.firstDirAttr = firstDir ? firstDir.dir : null;
    out.firstHasNameBtn = !!first.querySelector('button.pd-name');
    window.__sent = [];
    const nameBtn = first.querySelector('button.pd-name');
    if (nameBtn) nameBtn.click();
    out.openMsg = lastCmd('pv_download_open');

    window.__sent = [];
    const folderBtn = first.querySelector('[data-act="folder"]');
    if (folderBtn) folderBtn.click();
    out.folderMsg = lastCmd('pv_download_folder');

    window.__sent = [];
    const linkBtn = first.querySelector('[data-act="link"]');
    if (linkBtn) linkBtn.click();
    out.linkMsg = lastCmd('copy');
    out.linkDone = !!(linkBtn && linkBtn.classList.contains('done'));

    window.__sent = [];
    const removeBtn = first.querySelector('[data-act="remove"]');
    if (removeBtn) removeBtn.click();
    out.removeMsg = lastCmd('pv_download_remove');

    const second = cards()[1];
    out.secondHasDir = !!second.querySelector('.pd-dir');
    window.__sent = [];
    const cancelBtn = second.querySelector('[data-act="cancel"]');
    if (cancelBtn) cancelBtn.click();
    out.cancelMsg = lastCmd('pv_download_cancel');
    out.secondHasRemove = !!second.querySelector('[data-act="remove"]');

    const search = document.querySelector('#pd-search');
    const setSearch = (val) => {
      search.value = val;
      search.dispatchEvent(new Event('input', { bubbles: true }));
    };
    setSearch('archive');
    out.searchArchiveCards = cards().length;
    setSearch('zzz');
    const empty = document.querySelector('#pd-list .pb-empty');
    out.searchNoMatchText = empty ? empty.textContent : null;
    out.searchNoMatchCards = cards().length;
    setSearch('');
    out.searchResetCards = cards().length;

    window.__sent = [];
    document.querySelector('#pd-clear-btn').click();
    out.clearMsg = lastCmd('pv_download_clear');

    out.absent = ['pd-rail', 'pd-count', 'pd-clear-nav'].every((id) => !document.getElementById(id));
    out.ok = true;
  } catch (e) {
    out.ok = false;
    out.error = String(e && e.stack || e);
  }
  document.getElementById('test-result').textContent = JSON.stringify(out);
}

try {
  const r = runDom(buildPage(downloadsPanelTest), 'downloads-panel');
  assert.strictEqual(r.ok, true, r.error);
  assert.strictEqual(r.cardCount, 3, 'three download cards');
  assert.strictEqual(r.dateCount, 2, 'two day groups');
  assert(r.dateTexts.every((x) => x && x.trim()), 'day labels are not empty');
  assert.strictEqual(r.tiles[0], 'PDF', 'first card tile is PDF');
  assert.strictEqual(r.tiles[2], 'XLS', 'third card tile is XLS');
  assert.strictEqual(r.firstHasNameBtn, true, 'done card with path has file link button');
  assert.deepStrictEqual(r.openMsg, { cmd: 'pv_download_open', path: '/home/maxv/Takeout/archive.pdf' }, 'file name opens the download');
  assert.strictEqual(r.firstDir, '/home/maxv/Takeout', 'first card shows its folder');
  assert.strictEqual(r.firstDirAttr, 'ltr', 'folder line is ltr');
  assert.deepStrictEqual(r.folderMsg, { cmd: 'pv_download_folder', path: '/home/maxv/Takeout/archive.pdf' }, 'folder button opens the folder');
  assert.deepStrictEqual(r.linkMsg, { cmd: 'copy', text: 'https://example.com/archive.pdf' }, 'link button copies the url');
  assert.strictEqual(r.linkDone, true, 'link button shows done feedback');
  assert.deepStrictEqual(r.removeMsg, { cmd: 'pv_download_remove', id: 1 }, 'remove button removes the item');
  assert.strictEqual(r.secondHasDir, false, 'active card without path has no folder line');
  assert.strictEqual(r.secondHasRemove, false, 'active card has no remove button');
  assert.deepStrictEqual(r.cancelMsg, { cmd: 'pv_download_cancel', id: 2 }, 'cancel button cancels the active download');
  assert.strictEqual(r.searchArchiveCards, 1, 'search filters by filename/url/folder');
  assert.strictEqual(r.searchNoMatchCards, 0, 'no cards for unmatched search');
  assert.strictEqual(r.searchNoMatchText, 'No matching downloads', 'no-match message shown');
  assert.strictEqual(r.searchResetCards, 3, 'clearing search restores all cards');
  assert.deepStrictEqual(r.clearMsg, { cmd: 'pv_download_clear' }, 'clear all button clears downloads');
  assert.strictEqual(r.absent, true, 'old rail, count and clear-nav are removed');
  console.log('downloads panel ok');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
