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

async function detachedFaTest() {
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

    // Switch theme to solarized-dark
    window.__sent = [];
    const solBtn = [...document.querySelectorAll('#nt-theme-grid .nt-theme-card')].find((b) => b.textContent.includes('سولارایزد تیره'));
    solBtn.click();
    out.paletteAfterSolDark = document.body.dataset.palette;
    out.themeAfterSolDark = document.body.dataset.theme;
    out.sentSolTheme = msgs().find((m) => m.cmd === 'pv_set_config_key' && m.key === 'pvTheme');

    // Check #set-theme options and apply solarized-light on app selector (with pvTheme back to auto)
    window.__pvConfigSync({ pvTheme: 'auto' });
    const setTheme = document.querySelector('#set-theme');
    out.setThemeValues = [...setTheme.options].map((o) => o.value);
    setTheme.value = 'solarized-light';
    setTheme.dispatchEvent(new Event('change'));
    out.appPaletteSolLight = document.body.dataset.palette;
    out.appThemeSolLight = document.body.dataset.theme;
    out.solLightCard = getComputedStyle(document.body).getPropertyValue('--card').trim();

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

    // Open Browser Settings -> Appearance (now opens in a dedicated new tab)
    window.__sent = [];
    document.querySelector('#nt-open-bsettings').click();
    out.drawerHiddenAfterSettings = document.querySelector('#nt-drawer').hidden;
    out.settingsTabMsg = msgs().find((m) => m.cmd === 'pv_settings_tab') || null;
    window.__previewState({
      open: true, undocked: true, width: 1200,
      tabs: [
        { id: 1, kind: 'web', url: 'about:blank', title: '', active: false },
        { id: 2, kind: 'settings', url: 'hermes://settings/appearance', title: '', active: true },
      ],
      bookmarks: [], topSites: [],
    });
    out.settingsAddr = document.querySelector('#pv-address').value;
    out.settingsPanelHidden = document.querySelector('#pv-bsettings').hidden;
    out.appPaneHidden = document.querySelector('#pbs-pane-appearance').hidden;
    out.pbsThemeCount = document.querySelectorAll('#pbs-theme-grid .nt-theme-card').length;
    out.pbsWallCount = document.querySelectorAll('#pbs-wall-grid .nt-wall-item').length;

    // Close settings tab and test native 3-dot browser menu (must NOT send pv_overlay: true)
    window.__sent = [];
    document.querySelector('#pbs-close').click();
    out.pbsCloseSent = msgs().find((m) => m.cmd === 'pv_close_tab') || null;
    window.__previewState({
      open: true, undocked: true, width: 1200,
      tabs: [{ id: 1, kind: 'web', url: 'https://example.com/', title: 'Example', active: true }],
      bookmarks: [], topSites: [],
    });
    window.__sent = [];
    document.querySelector('#pv-menu-btn').click();
    const sentAfterMenu = msgs();
    out.menuMsg = sentAfterMenu.find((m) => m.cmd === 'pv_popup_menu') || null;
    out.menuSentOverlayTrue = sentAfterMenu.some((m) => m.cmd === 'pv_overlay' && m.over === true);
    if (out.menuMsg) {
      const appItem = out.menuMsg.items.find((it) => it.label === 'ظاهر و پوسته');
      out.menuHasApp = !!appItem;
      out.menuHasBm = out.menuMsg.items.some((it) => it.label === 'بوکمارک‌ها');
      out.menuHasDl = out.menuMsg.items.some((it) => it.label === 'دانلودها');
      out.menuHasFiles = out.menuMsg.items.some((it) => it.label === 'فایل‌ها');
      out.menuHasFind = out.menuMsg.items.some((it) => it.label === 'جستجو در صفحه');
      window.__sent = [];
      if (appItem) window.__pvPopupPick(out.menuMsg.id, appItem.id);
      out.menuAppSent = msgs().find((m) => m.cmd === 'pv_settings_tab') || null;
      window.__previewState({
        open: true, undocked: true, width: 1200,
        tabs: [
          { id: 1, kind: 'web', url: 'https://example.com/', title: 'Example', active: false },
          { id: 3, kind: 'settings', url: 'hermes://settings/appearance', title: '', active: true },
        ],
        bookmarks: [], topSites: [],
      });
      out.appOpenedViaMenu = !document.querySelector('#pv-bsettings').hidden && !document.querySelector('#pbs-pane-appearance').hidden;
    }

    // Test dedicated Downloads tab (hermes://downloads)
    document.querySelector('#pbs-close').click();
    window.__sent = [];
    document.querySelector('#pv-dl-btn').click();
    out.dlBtnSentTab = msgs().some((m) => m.cmd === 'pv_downloads_tab');
    window.__previewState({
      open: true, undocked: true, width: 1200,
      tabs: [
        { id: 1, kind: 'web', url: 'https://example.com/', title: 'Example', active: false },
        { id: 2, kind: 'downloads', url: 'hermes://downloads', title: '', active: true },
      ],
      bookmarks: [], topSites: [],
    });
    window.__pvDownloads({ items: [{ id: 9, filename: 'report.pdf', url: 'https://example.com/report.pdf', path: '/tmp/report.pdf', total: 100, received: 100, progress: 1, state: 'done', ts: 1798312437 }], activeCount: 0 });
    out.dlTabHidden = document.querySelector('#pv-downloads').hidden;
    out.dlAddr = document.querySelector('#pv-address').value;
    out.dlUrlWrapHidden = document.querySelector('#pv-urlwrap').hidden;
    out.dlTabLabel = document.querySelector('.pv-tab.active .pv-tab-label').textContent;
    out.dlCardCount = document.querySelectorAll('#pd-list .pd-card').length;

    // Test always-LTR modernized #pv-suggest in Persian RTL mode, dedup & 5-remote cap
    window.__previewState({
      open: true, undocked: true, width: 1200,
      tabs: [{ id: 1, kind: 'web', url: 'https://example.com/', title: 'Example', active: true }],
      bookmarks: [], topSites: [],
    });
    const addr = document.querySelector('#pv-address');
    addr.value = 'chatgpt';
    addr.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 180));
    const sugMsg = msgs().filter((m) => m.cmd === 'pv_suggest').slice(-1)[0];
    if (sugMsg) {
      window.__pvSuggest(sugMsg.id, ['chatgpt', 'chatgpt web', 'chatgpt login', 'chatgpt app', 'chatgpt free', 'chatgpt ai', 'chatgpt extra']);
      window.__pvHistory(sugMsg.id, [{ kind: 'tab', tabId: 1, url: 'https://chatgpt.com/', title: 'ChatGPT' }]);
    }
    const pvSug = document.querySelector('#pv-suggest');
    out.pvSugDir = getComputedStyle(pvSug).direction;
    out.pvSugRowCount = pvSug.querySelectorAll('.pv-sg').length;
    out.pvSugRemoteCount = pvSug.querySelectorAll('.pv-sg[data-kind="suggest"]').length;
    out.pvSugHasTab = !!pvSug.querySelector('.pv-sg[data-kind="tab"]');
    out.pvSugTextDir = getComputedStyle(pvSug.querySelector('.pv-sg-text')).direction;

    // Test New Tab #nt-search live Google autocomplete
    window.__previewState({
      open: true, undocked: true, width: 1200,
      tabs: [{ id: 3, kind: 'web', url: 'about:blank', title: '', active: true }],
      bookmarks: [], topSites: [],
    });
    window.__sent = [];
    const ntInp = document.querySelector('#nt-search');
    ntInp.value = 'chatgpt';
    ntInp.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 180));
    const ntSugMsg = msgs().filter((m) => m.cmd === 'pv_suggest').slice(-1)[0];
    out.ntSentSuggest = !!ntSugMsg;
    if (ntSugMsg) window.__pvSuggest(ntSugMsg.id, ['chatgpt', 'chatgpt web', 'chatgpt download']);
    const ntBox = document.querySelector('#nt-suggest');
    out.ntBoxHidden = ntBox.hidden;
    out.ntBoxDir = getComputedStyle(ntBox).direction;
    out.ntRowCount = ntBox.querySelectorAll('.nt-sg').length;
    window.__sent = [];
    ntInp.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
    ntInp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    out.ntEnterNav = msgs().find((m) => m.cmd === 'pv_navigate') || null;

    // Test right-click tab context menu defers popup until right button release
    const tabEl = document.querySelector('.pv-tab');
    window.__sent = [];
    tabEl.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 100, clientY: 20, buttons: 2 }));
    out.tabCtxSentWhileHeld = msgs().some((m) => m.cmd === 'pv_popup_menu');
    window.dispatchEvent(new MouseEvent('mouseup', { button: 2 }));
    out.tabCtxSentAfterRelease = msgs().some((m) => m.cmd === 'pv_popup_menu');

    // Keyboard / buttons===0 right-click sends immediately
    window.__sent = [];
    tabEl.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 100, clientY: 20, buttons: 0 }));
    out.tabCtxImmediateZero = msgs().some((m) => m.cmd === 'pv_popup_menu');

    // Project files button visible in detached browser + local path routing
    const fbtn = document.querySelector('#pv-files-btn');
    out.filesBtnExists = !!fbtn;
    out.filesBtnVisible = !!(fbtn && getComputedStyle(fbtn).display !== 'none');
    window.__sent = [];
    if (fbtn) fbtn.click();
    out.filesBtnSentTab = msgs().some((m) => m.cmd === 'pv_files_tab');

    const addrInput = document.querySelector('#pv-address');
    const navFor = (val) => {
      window.__sent = [];
      addrInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      addrInput.value = val;
      addrInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      const nav = msgs().find((m) => m.cmd === 'pv_navigate');
      return nav ? nav.url : null;
    };
    out.navAbsPath = navFor('/data/Codes/hermes-lite');
    out.navTilde = navFor('~');
    out.navFileUrl = navFor('file:///tmp/test.txt');

    window.__sent = [];
    window.__filesOpenPath('/tmp', true);
    out.openDirMsg = msgs().find((m) => m.cmd === 'files_list') || null;
    window.__sent = [];
    window.__filesOpenPath('/tmp/a.txt', false);
    const openFileList = msgs().find((m) => m.cmd === 'files_list') || null;
    out.openFileDir = openFileList ? openFileList.path : null;

    // State-driven filesOpen delivery (cold launch / undock race-free path opening)
    window.__sent = [];
    window.__previewState({
      open: true, undocked: true, width: 1200,
      tabs: [{ id: 10, kind: 'files', url: '', title: '', active: true }],
      bookmarks: [], topSites: [],
      filesOpen: { seq: 1, path: '/data/Codes/najm-portal', isDir: true },
    });
    const fo1 = msgs().filter((m) => m.cmd === 'files_list');
    out.filesOpen1Count = fo1.length;
    out.filesOpen1Path = fo1[0] ? fo1[0].path : null;

    // Same seq must NOT re-send files_list
    window.__sent = [];
    window.__previewState({
      open: true, undocked: true, width: 1200,
      tabs: [{ id: 10, kind: 'files', url: '', title: '', active: true }],
      bookmarks: [], topSites: [],
      filesOpen: { seq: 1, path: '/data/Codes/najm-portal', isDir: true },
    });
    out.filesOpenRepeatCount = msgs().filter((m) => m.cmd === 'files_list').length;

    // New seq MUST send files_list for the new path
    window.__sent = [];
    window.__previewState({
      open: true, undocked: true, width: 1200,
      tabs: [{ id: 10, kind: 'files', url: '', title: '', active: true }],
      bookmarks: [], topSites: [],
      filesOpen: { seq: 2, path: '/data/Codes/hermes-lite', isDir: true },
    });
    const fo2 = msgs().filter((m) => m.cmd === 'files_list');
    out.filesOpen2Count = fo2.length;
    out.filesOpen2Path = fo2[0] ? fo2[0].path : null;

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

async function gitPanelWideTest() {
  const out = {};
  try {
    window.__boot({ config: { lang: 'fa', theme: 'light', projects: [{ id: 'p1', name: 'najm-portal', path: '/data/Codes/najm-portal' }] }, browserWindow: true, osTheme: 'light' });
    window.__previewState({
      open: true, undocked: true, width: 1280,
      panelProject: 'p1', panelRoot: '/data/Codes/najm-portal',
      tabs: [{ id: 1, kind: 'git', url: '', title: '', active: true }],
      bookmarks: [], topSites: [],
    });
    const panel = document.querySelector('#pv-git');
    window.__gitChanges('p1', {
      ok: true,
      root: '/data/Codes/najm-portal',
      branch: 'feat/git-panel',
      added: 221,
      removed: 8,
      files: [
        { path: 'TASK_SPEC_CREDENTIALS_403.md', added: 136, removed: 0, untracked: true },
        { path: 'backend/app/chat/service.py', added: 29, removed: 5, untracked: false },
        { path: 'backend/app/database.py', added: 20, removed: 0, untracked: false },
        { path: 'backend/tests/test_chat_pins_unread_search.py', added: 27, removed: 1, untracked: false },
        { path: 'features-log.md', added: 9, removed: 0, untracked: false },
        { path: 'frontend/src/app/modules/credentials/credentials.component.ts', added: 38, removed: 2, untracked: false },
      ],
    });
    out.wide = panel.classList.contains('wide');
    out.repo = (document.querySelector('.pg-repo') || {}).textContent;
    out.branch = (document.querySelector('.pg-branch') || {}).textContent;
    out.rowCount = document.querySelectorAll('.pg-files .pg-row').length;
    out.activeCount = document.querySelectorAll('.pg-files .pg-row.on').length;
    out.detailPath = (document.querySelector('.pg-detail-path') || {}).textContent;

    // Resolve git_diff request for the auto-selected file
    const sentDiff = (window.__sent || []).map((r) => JSON.parse(r)).find((m) => m.cmd === 'git_diff');
    out.autoDiffRequested = !!sentDiff;
    if (sentDiff) {
      window.__gitDiff(sentDiff.id, [
        'diff --git a/TASK_SPEC_CREDENTIALS_403.md b/TASK_SPEC_CREDENTIALS_403.md',
        'new file mode 100644',
        '--- /dev/null',
        '+++ b/TASK_SPEC_CREDENTIALS_403.md',
        '@@ -0,0 +1,3 @@',
        '+# Credentials 403',
        '+Fix handling for expired tokens.',
        '+Add retry notice.',
      ].join('\n'));
      await new Promise((r) => setTimeout(r, 20));
    }
    out.diffHunkCount = document.querySelectorAll('.pg-drow.pg-dhunk').length;
    out.diffAddCount = document.querySelectorAll('.pg-drow.add').length;
    out.diffLineNums = [...document.querySelectorAll('.pg-drow.add .pg-ln.new')].map((n) => n.textContent);

    // Filter preserves focus and narrows file rows
    const fi = document.querySelector('#pg-filter-input');
    fi.focus();
    fi.value = 'backend/';
    fi.dispatchEvent(new Event('input', { bubbles: true }));
    out.filterKeptFocus = document.activeElement === fi;
    out.filteredRowCount = document.querySelectorAll('.pg-files .pg-row').length;

    // Toggle Diff <-> View
    const segBtns = document.querySelectorAll('.pg-seg button');
    out.segCount = segBtns.length;
    window.__sent = [];
    segBtns[1].click();
    out.viewSentReadText = (window.__sent || []).map((r) => JSON.parse(r)).some((m) => m.cmd === 'read_text');
    out.viewBtnActive = document.querySelectorAll('.pg-seg button')[1].classList.contains('on');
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
assert.strictEqual(r1.themeCardCount, 21, '21 theme cards in drawer');
assert.strictEqual(r1.wallCount, 12, '12 preset wallpapers in drawer');
assert.strictEqual(r1.paletteAfterNord, 'nord', 'nord palette applied');
assert.strictEqual(r1.themeAfterNord, 'dark', 'nord sets dark theme');
assert.strictEqual(r1.sentTheme && r1.sentTheme.value, 'nord', 'pvTheme persisted');
assert.strictEqual(r1.paletteAfterSolDark, 'solarized-dark', 'solarized-dark palette applied');
assert.strictEqual(r1.themeAfterSolDark, 'dark', 'solarized-dark sets dark theme');
assert.strictEqual(r1.sentSolTheme && r1.sentSolTheme.value, 'solarized-dark', 'solarized-dark pvTheme persisted');
assert.strictEqual(r1.setThemeValues.length, 21, '21 options in #set-theme');
for (const id of ['solarized-light', 'solarized-dark', 'dracula', 'gruvbox-dark', 'catppuccin-mocha', 'tokyo-night', 'one-dark', 'everforest', 'nord', 'amethyst', 'sunset']) {
  assert(r1.setThemeValues.includes(id), '#set-theme includes ' + id);
}
assert.strictEqual(r1.appPaletteSolLight, 'solarized-light', 'solarized-light app palette applied');
assert.strictEqual(r1.appThemeSolLight, 'light', 'solarized-light sets light theme');
assert.strictEqual(r1.solLightCard, '#fdf6e3', 'solarized-light --card token applied');
assert.strictEqual(r1.chromeStyle, 'floating', 'floating chrome style applied');
assert.strictEqual(r1.toneAfterArch, 'light', 'light wallpaper sets light tone');
assert.strictEqual(r1.sentPickBg, true, 'custom wallpaper sends pv_pick_bg');
assert.strictEqual(r1.cardStyle, 'compact', 'compact card style applied');
assert(r1.sentSearch, 'search pill navigates to search URL');
assert.strictEqual(r1.drawerHiddenAfterSettings, true, 'drawer closes when opening settings');
assert.deepStrictEqual(r1.settingsTabMsg, { cmd: 'pv_settings_tab', section: 'appearance' }, '#nt-open-bsettings sends pv_settings_tab appearance');
assert.strictEqual(r1.settingsAddr, 'hermes://settings/appearance', 'settings tab shows hermes://settings/appearance');
assert.strictEqual(r1.settingsPanelHidden, false, 'settings panel visible in settings tab');
assert.strictEqual(r1.appPaneHidden, false, 'appearance settings pane visible');
assert.strictEqual(r1.pbsThemeCount, 21, '21 theme cards in settings');
assert.strictEqual(r1.pbsWallCount, 12, '12 wallpapers in settings');
assert.deepStrictEqual(r1.pbsCloseSent, { cmd: 'pv_close_tab', tab: 2 }, '#pbs-close closes the settings tab');
assert(r1.menuMsg, '3-dot menu emits pv_popup_menu');
assert.strictEqual(r1.menuSentOverlayTrue, false, '3-dot menu must NOT send pv_overlay: true');
assert.strictEqual(r1.menuHasApp, true, 'native menu includes Appearance');
assert.strictEqual(r1.menuHasBm, true, 'native menu includes Bookmarks');
assert.strictEqual(r1.menuHasDl, true, 'native menu includes Downloads');
assert.strictEqual(r1.menuHasFiles, true, 'native menu includes Files even in detached browser');
assert.strictEqual(r1.menuHasFind, true, 'native menu includes Find in page');
assert.deepStrictEqual(r1.menuAppSent, { cmd: 'pv_settings_tab', section: 'appearance' }, 'menu Appearance sends pv_settings_tab appearance');
assert.strictEqual(r1.appOpenedViaMenu, true, '__pvPopupPick opens appearance settings tab');
assert.strictEqual(r1.dlBtnSentTab, true, 'downloads toolbar button sends pv_downloads_tab');
assert.strictEqual(r1.dlTabHidden, false, 'downloads tab keeps #pv-downloads visible');
assert.strictEqual(r1.dlAddr, 'hermes://downloads', 'downloads tab sets address bar');
assert.strictEqual(r1.dlUrlWrapHidden, false, 'downloads tab keeps address bar visible');
assert.strictEqual(r1.dlTabLabel, 'دانلودها', 'downloads tab label is localized');
assert.strictEqual(r1.dlCardCount, 1, 'downloads tab renders download items');
assert.strictEqual(r1.pvSugDir, 'ltr', '#pv-suggest is always LTR even in Persian RTL');
assert.strictEqual(r1.pvSugTextDir, 'ltr', '#pv-suggest text is always LTR');
assert.strictEqual(r1.pvSugRemoteCount, 5, 'remote suggestions capped at 5 and exact query skipped');
assert.strictEqual(r1.pvSugHasTab, true, 'local tab row preserved alongside remote suggestions');
assert.strictEqual(r1.pvSugRowCount, 7, 'action + 5 remote + 1 tab = 7 rows');
assert.strictEqual(r1.ntSentSuggest, true, '#nt-search requests live suggestions');
assert.strictEqual(r1.ntBoxHidden, false, '#nt-suggest opens when suggestions arrive');
assert.strictEqual(r1.ntBoxDir, 'ltr', '#nt-suggest is always LTR');
assert.strictEqual(r1.ntRowCount, 2, '#nt-suggest skips exact query duplicate');
assert.deepStrictEqual(r1.ntEnterNav, { cmd: 'pv_navigate', url: 'https://www.google.com/search?q=chatgpt%20web' }, '#nt-search Enter uses selected suggestion');
assert.strictEqual(r1.tabCtxSentWhileHeld, false, 'tab right-click waits for button release');
assert.strictEqual(r1.tabCtxSentAfterRelease, true, 'tab right-click opens on mouseup');
assert.strictEqual(r1.tabCtxImmediateZero, true, 'tab contextmenu with buttons=0 opens immediately');
assert.strictEqual(r1.filesBtnExists, true, '#pv-files-btn exists');
assert.strictEqual(r1.filesBtnVisible, true, '#pv-files-btn visible in detached browser');
assert.strictEqual(r1.filesBtnSentTab, true, '#pv-files-btn sends pv_files_tab');
assert.strictEqual(r1.navAbsPath, '/data/Codes/hermes-lite', 'absolute local path navigates raw (no Google search)');
assert.strictEqual(r1.navTilde, '~', 'tilde navigates raw (no Google search)');
assert.strictEqual(r1.navFileUrl, 'file:///tmp/test.txt', 'file:// URL navigates raw');
assert.strictEqual(r1.openDirMsg && r1.openDirMsg.path, '/tmp', '__filesOpenPath(dir, true) lists directory directly');
assert.strictEqual(r1.openFileDir, '/tmp', '__filesOpenPath(file, false) lists parent directory');
assert.strictEqual(r1.filesOpen1Count, 1, 'filesOpen seq=1 sends files_list once');
assert.strictEqual(r1.filesOpen1Path, '/data/Codes/najm-portal', 'filesOpen seq=1 opens /data/Codes/najm-portal');
assert.strictEqual(r1.filesOpenRepeatCount, 0, 'filesOpen repeat seq=1 does not re-send files_list');
assert.strictEqual(r1.filesOpen2Count, 1, 'filesOpen seq=2 sends files_list once');
assert.strictEqual(r1.filesOpen2Path, '/data/Codes/hermes-lite', 'filesOpen seq=2 opens new path');

const r2 = runDom(buildPage(dockedEnScopeTest, false), 'docked-en');
assert(r2.ok, 'docked-en failed: ' + r2.error);
assert.strictEqual(r2.chatTheme, 'light', 'chat pane stays light');
assert.strictEqual(r2.chatPalette, 'light', 'chat pane keeps light palette');
assert.strictEqual(r2.pvPalette, 'amethyst', 'docked browser gets scoped amethyst palette');
assert.strictEqual(r2.pvTheme, 'dark', 'docked browser marks dark theme');
assert.strictEqual(r2.tabLabel, 'New tab', 'English New Tab label');
assert.strictEqual(r2.pvPaletteAfterAuto, null, 'auto clears scoped browser palette');

const r3 = runDom(buildPage(gitPanelWideTest, true), 'git-panel-wide');
assert(r3.ok, 'git-panel-wide failed: ' + r3.error);
assert.strictEqual(r3.wide, true, '#pv-git activates wide master-detail mode');
assert.strictEqual(r3.repo, 'najm-portal', 'repo name rendered in sidebar header');
assert.strictEqual(r3.branch, 'feat/git-panel', 'branch pill rendered in sidebar header');
assert.strictEqual(r3.rowCount, 6, 'all 6 changed files rendered');
assert.strictEqual(r3.activeCount, 1, 'first file auto-selected in wide mode');
assert.strictEqual(r3.detailPath, 'TASK_SPEC_CREDENTIALS_403.md', 'detail header shows selected file path');
assert.strictEqual(r3.autoDiffRequested, true, 'auto-selected file requests git_diff');
assert.strictEqual(r3.diffHunkCount, 1, 'hunk banner rendered');
assert.strictEqual(r3.diffAddCount, 3, 'added diff rows rendered');
assert.deepStrictEqual(r3.diffLineNums, ['1', '2', '3'], 'new line numbers parsed from @@ hunk');
assert.strictEqual(r3.filterKeptFocus, true, 'filter input preserves focus while filtering');
assert.strictEqual(r3.filteredRowCount, 3, 'filter narrows file list to backend/ matches');
assert.strictEqual(r3.segCount, 2, 'segmented Diff/View toggle rendered');
assert.strictEqual(r3.viewSentReadText, true, 'switching to View requests read_text');
assert.strictEqual(r3.viewBtnActive, true, 'View button marked active');

fs.rmSync(tmp, { recursive: true, force: true });
console.log('newtab-appearance ok');
