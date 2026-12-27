// Checks for modern New Tab (about:blank) and Browser Appearance controls:
// `node tests/newtab-appearance.js`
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
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hl-newtab-'));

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

function runDom(html, name) {
  const file = path.join(tmp, name + '.html');
  fs.writeFileSync(file, html);
  const dom = cp.execFileSync(CHROME, [
    '--headless=new', '--no-sandbox', '--disable-gpu',
    '--virtual-time-budget=4000', '--dump-dom', 'file://' + file,
  ], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
  const m = dom.match(/<pre id="test-result"[^>]*>([\s\S]*?)<\/pre>/);
  assert(m, name + ': test-result missing');
  const text = m[1]
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'").replace(/&amp;/g, '&');
  return JSON.parse(text);
}

function detachedFaTest() {
  const out = {};
  try {
    window.__boot({ config: { lang: 'fa', theme: 'light', searchEngine: 'google' }, browserWindow: true, osTheme: 'light' });
    window.__sent = [];
    const msgs = () => (window.__sent || []).map((r) => { try { return JSON.parse(r); } catch (_) { return null; } }).filter(Boolean);
    window.__previewState({
      open: true, undocked: true, width: 1200,
      tabs: [{ id: 1, kind: 'web', url: 'about:blank', title: '', active: true }],
      topSites: [
        { url: 'https://github.com/', title: 'GitHub', host: 'github.com', visits: 12 },
        { url: 'https://git.najm.ac/', title: 'GitLab', host: 'git.najm.ac', visits: 7 },
      ],
      bookmarks: [
        { id: 1, url: 'https://panel.arvancloud.ir/', title: 'آروان کلاد', folder: 'ابزار', on_bar: true },
        { id: 2, url: 'https://github.com/majidasgari/hermes-lite', title: 'hermes-lite', folder: '', on_bar: false },
      ],
      bookmarkFolders: ['ابزار'],
    });
    const panel = document.querySelector('#pv-bookmarks');
    out.panelHidden = panel.hidden;
    out.hasBg = panel.dataset.hasBg;
    out.clock = document.querySelector('#nt-clock').textContent;
    out.date = document.querySelector('#nt-date').textContent;
    out.greeting = document.querySelector('#nt-greeting').textContent;
    out.topSiteCount = document.querySelectorAll('.nt-ts-tile').length;
    out.bmCount = document.querySelectorAll('#pb-list .pv-bm-card').length;
    out.tabLabel = document.querySelector('.pv-tab .pv-tab-label').textContent;
    out.drawerHiddenBefore = document.querySelector('#nt-drawer').hidden;

    // Open customize drawer
    document.querySelector('#nt-customize-btn').click();
    out.drawerHiddenAfter = document.querySelector('#nt-drawer').hidden;
    out.themeCardCount = document.querySelectorAll('#nt-theme-grid .nt-theme-card').length;
    out.wallCount = document.querySelectorAll('#nt-wall-grid .nt-wall-item').length;

    // Switch theme to nord
    const nordBtn = [...document.querySelectorAll('#nt-theme-grid .nt-theme-card')].find((b) => b.textContent.includes('نورد'));
    nordBtn.click();
    out.paletteAfterNord = document.body.dataset.palette;
    out.themeAfterNord = document.body.dataset.theme;
    out.sentTheme = msgs().find((m) => m.cmd === 'pv_set_config_key' && m.key === 'pvTheme');

    // Switch chrome style to floating
    const floatBtn = [...document.querySelectorAll('#nt-chrome-style button')].find((b) => b.textContent.includes('شناور'));
    floatBtn.click();
    out.chromeStyle = document.querySelector('#pv-chrome').dataset.chromeStyle;

    // Switch wallpaper to minimal-arch (light tone)
    const archBtn = document.querySelector('#nt-wall-grid .nt-wall-item[title="طاق‌های مینیمال"]');
    archBtn.click();
    out.toneAfterArch = panel.dataset.ntTone;

    // Pick custom wallpaper sends pv_pick_bg
    document.querySelector('#nt-wall-pick').click();
    out.sentPickBg = !!msgs().find((m) => m.cmd === 'pv_pick_bg');

    // Toggle compact card style
    const csSel = document.querySelector('#nt-card-style');
    csSel.value = 'compact';
    csSel.dispatchEvent(new Event('change'));
    out.cardStyle = panel.dataset.cardStyle;

    // Submit search
    const search = document.querySelector('#nt-search');
    search.value = 'rust async';
    document.querySelector('#nt-search-go').click();
    out.sentSearch = msgs().find((m) => m.cmd === 'pv_navigate' && m.url.includes('rust%20async'));

    // Open Browser Settings -> Appearance
    document.querySelector('#nt-open-bsettings').click();
    out.drawerHiddenAfterSettings = document.querySelector('#nt-drawer').hidden;
    out.appPaneHidden = document.querySelector('#pbs-pane-appearance').hidden;
    out.pbsThemeCount = document.querySelectorAll('#pbs-theme-grid .nt-theme-card').length;
    out.pbsWallCount = document.querySelectorAll('#pbs-wall-grid .nt-wall-item').length;

    out.ok = true;
  } catch (e) {
    out.ok = false;
    out.error = String(e && e.stack || e);
  }
  document.getElementById('test-result').textContent = JSON.stringify(out);
}

function dockedEnScopeTest() {
  const out = {};
  try {
    window.__boot({ config: { lang: 'en', theme: 'light', pvTheme: 'amethyst' }, osTheme: 'light' });
    out.chatTheme = document.body.dataset.theme;
    out.chatPalette = document.body.dataset.palette;
    out.pvPalette = document.body.dataset.pvPalette;
    out.pvTheme = document.body.dataset.pvTheme;
    window.__previewState({
      open: true, undocked: false, width: 420,
      tabs: [{ id: 1, kind: 'web', url: 'about:blank', title: '', active: true }],
      bookmarks: [], topSites: [],
    });
    out.tabLabel = document.querySelector('.pv-tab .pv-tab-label').textContent;
    window.__pvConfigSync({ pvTheme: 'auto' });
    out.pvPaletteAfterAuto = document.body.dataset.pvPalette || null;
    out.ok = true;
  } catch (e) {
    out.ok = false;
    out.error = String(e && e.stack || e);
  }
  document.getElementById('test-result').textContent = JSON.stringify(out);
}

const r1 = runDom(buildPage(detachedFaTest, true), 'detached-fa');
assert(r1.ok, 'detached-fa failed: ' + r1.error);
assert.strictEqual(r1.panelHidden, false, 'New Tab panel visible');
assert.strictEqual(r1.hasBg, '1', 'default preset wallpaper active');
assert(/^\d\d:\d\d$/.test(r1.clock), 'clock HH:MM format: ' + r1.clock);
assert(r1.date.length > 5, 'date rendered');
assert(r1.greeting.length > 2, 'greeting rendered');
assert.strictEqual(r1.topSiteCount, 2, 'two top sites rendered');
assert.strictEqual(r1.bmCount, 2, 'two bookmarks rendered');
assert(r1.tabLabel !== 'about:blank', 'tab label localized instead of about:blank: ' + r1.tabLabel);
assert.strictEqual(r1.drawerHiddenBefore, true, 'drawer closed initially');
assert.strictEqual(r1.drawerHiddenAfter, false, 'drawer opened');
assert.strictEqual(r1.themeCardCount, 11, '11 theme cards in drawer');
assert.strictEqual(r1.wallCount, 12, '12 preset wallpapers in drawer');
assert.strictEqual(r1.paletteAfterNord, 'nord', 'nord palette applied');
assert.strictEqual(r1.themeAfterNord, 'dark', 'nord sets dark theme');
assert.strictEqual(r1.sentTheme && r1.sentTheme.value, 'nord', 'pvTheme persisted');
assert.strictEqual(r1.chromeStyle, 'floating', 'floating chrome style applied');
assert.strictEqual(r1.toneAfterArch, 'light', 'light wallpaper sets light tone');
assert.strictEqual(r1.sentPickBg, true, 'custom wallpaper sends pv_pick_bg');
assert.strictEqual(r1.cardStyle, 'compact', 'compact card style applied');
assert(r1.sentSearch, 'search pill navigates to search URL');
assert.strictEqual(r1.drawerHiddenAfterSettings, true, 'drawer closes when opening settings');
assert.strictEqual(r1.appPaneHidden, false, 'appearance settings pane visible');
assert.strictEqual(r1.pbsThemeCount, 11, '11 theme cards in settings');
assert.strictEqual(r1.pbsWallCount, 12, '12 wallpapers in settings');

const r2 = runDom(buildPage(dockedEnScopeTest, false), 'docked-en');
assert(r2.ok, 'docked-en failed: ' + r2.error);
assert.strictEqual(r2.chatTheme, 'light', 'chat pane stays light');
assert.strictEqual(r2.chatPalette, 'light', 'chat pane keeps light palette');
assert.strictEqual(r2.pvPalette, 'amethyst', 'docked browser gets scoped amethyst palette');
assert.strictEqual(r2.pvTheme, 'dark', 'docked browser marks dark theme');
assert.strictEqual(r2.tabLabel, 'New tab', 'English New Tab label');
assert.strictEqual(r2.pvPaletteAfterAuto, null, 'auto clears scoped browser palette');

fs.rmSync(tmp, { recursive: true, force: true });
console.log('newtab-appearance ok');
