// Checks for Hermes Browser multi-sessions (horizontal trigger, vertical header/mini/dock, popover):
// `node tests/sessions.js`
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
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hl-sessions-'));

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
    '--window-size=1400,900',
    '--virtual-time-budget=3000', '--dump-dom', 'file://' + file,
  ], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
  const m = dom.match(/<pre id="test-result"[^>]*>([\s\S]*?)<\/pre>/);
  assert(m, name + ': test-result missing');
  const text = m[1]
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'").replace(/&amp;/g, '&');
  return JSON.parse(text);
}

async function horizontalSessionsTest(lang) {
  const out = {};
  try {
    window.__boot({ config: { lang, theme: 'light', pvVertical: false }, browserWindow: true, osTheme: 'light' });
    window.__sent = [];
    const msgs = () => (window.__sent || []).map((r) => { try { return JSON.parse(r); } catch (_) { return null; } }).filter(Boolean);
    window.__previewState({
      open: true, undocked: true, width: 1400,
      activeSession: 2,
      sessions: [
        { id: 1, name: '', color: 'blue', active: false, tabCount: 1, pinnedCount: 0, playingAudio: false, projectId: '' },
        { id: 2, name: 'هوش مصنوعی', color: 'purple', active: true, tabCount: 2, pinnedCount: 0, playingAudio: false, projectId: '' },
        { id: 3, name: 'خرید دوربین', color: 'teal', active: false, tabCount: 1, pinnedCount: 0, playingAudio: true, projectId: '' },
      ],
      tabs: [
        { id: 10, kind: 'web', url: 'https://claude.ai', title: 'Claude', active: true },
        { id: 11, kind: 'web', url: 'https://chatgpt.com', title: 'ChatGPT', active: false },
      ],
      groups: [],
    });
    const btn = document.getElementById('pv-session-btn');
    const nameEl = document.getElementById('pv-session-name');
    const tabsEl = document.getElementById('pv-tabs');
    const pop = document.getElementById('pv-sessions-pop');
    const br = btn.getBoundingClientRect();
    const tr = tabsEl.getBoundingClientRect();
    out.btnDisplay = getComputedStyle(btn).display;
    out.btnText = nameEl.textContent;
    out.btnBeforeTabs = br.right <= tr.left + 8;

    // Open popover -> sends pv_overlay: true
    window.__sent = [];
    btn.click();
    out.popHiddenAfterClick = pop.hidden;
    out.popDisplay = getComputedStyle(pop).display;
    out.overlayOnOpen = msgs().find((m) => m.cmd === 'pv_overlay' && m.over === true) || null;
    out.rowCount = pop.querySelectorAll('.pv-sess-row:not(.pv-sess-all)').length;

    // Switch session by clicking row 3
    window.__sent = [];
    const row3 = pop.querySelector('.pv-sess-row[data-session-id="3"]');
    row3.click();
    out.switchMsg = msgs().find((m) => m.cmd === 'pv_session_switch') || null;
    out.popHiddenAfterSwitch = pop.hidden;

    // Re-open & create new session
    btn.click();
    document.getElementById('pv-sp-new-btn').click();
    document.getElementById('pv-sp-input').value = 'شبکه اجتماعی';
    window.__sent = [];
    document.getElementById('pv-sp-create').click();
    out.createMsg = msgs().find((m) => m.cmd === 'pv_session_create') || null;

    // Re-open & test delete confirmation
    window.__pvSessionResult({ ok: true, op: 'create', id: 4 });
    btn.click();
    const delBtn = pop.querySelector('.pv-sess-row[data-session-id="3"] .pv-sess-act.del');
    delBtn.click();
    window.__sent = [];
    const confirmYes = pop.querySelector('.pv-sess-confirm .pv-sp-danger');
    out.hasConfirmYes = !!confirmYes;
    confirmYes.click();
    out.deleteMsg = msgs().find((m) => m.cmd === 'pv_session_delete') || null;

    // Fallback when sessions array omitted
    window.__previewState({
      open: true, undocked: true, width: 1400,
      tabs: [{ id: 1, kind: 'web', url: 'https://example.com', title: 'Example', active: true }],
      groups: [],
    });
    out.fallbackText = nameEl.textContent;
    out.ok = true;
  } catch (e) {
    out.ok = false;
    out.error = String(e && e.stack || e);
  }
  document.getElementById('test-result').textContent = JSON.stringify(out);
}

async function verticalSessionsTest(lang) {
  const out = {};
  try {
    window.__boot({
      config: { lang, theme: 'light', pvVertical: true, pvVtabCollapsed: false, pvVtabWidth: 240, pvVtabAutoExpand: true },
      browserWindow: true,
      osTheme: 'light',
    });
    window.__sent = [];
    const msgs = () => (window.__sent || []).map((r) => { try { return JSON.parse(r); } catch (_) { return null; } }).filter(Boolean);
    window.__previewState({
      open: true, undocked: true, width: 1400,
      activeSession: 2,
      sessions: [
        { id: 1, name: '', color: 'blue', active: false, tabCount: 1, pinnedCount: 0, playingAudio: false, projectId: '' },
        { id: 2, name: 'AI Research', color: 'purple', active: true, tabCount: 2, pinnedCount: 0, playingAudio: false, projectId: 'p1' },
      ],
      tabs: [
        { id: 10, kind: 'web', url: 'https://arxiv.org', title: 'arXiv', active: true },
        { id: 11, kind: 'web', url: 'https://huggingface.co', title: 'HF', active: false },
      ],
      groups: [],
    });
    const vSess = document.getElementById('pv-vtabs-session');
    const vTitle = document.getElementById('pv-vtabs-title');
    const vCount = document.getElementById('pv-vtabs-scount');
    const vMini = document.getElementById('pv-vtabs-sess-mini');
    const dock = document.getElementById('pv-vtabs-dock');
    const pop = document.getElementById('pv-sessions-pop');
    out.vSessDisplay = getComputedStyle(vSess).display;
    out.vTitle = vTitle.textContent;
    out.vCount = vCount.textContent;
    out.vMiniDisplayExpanded = getComputedStyle(vMini).display;
    out.dockItems = dock.querySelectorAll('.pv-vdock-item').length;

    // Click inactive dock item -> switches session
    window.__sent = [];
    dock.querySelector('.pv-vdock-item[data-session-id="1"]').click();
    out.dockSwitchMsg = msgs().find((m) => m.cmd === 'pv_session_switch') || null;

    // Collapsed mode shows mini badge and keeps dock visible
    window.__pvConfigSync({ pvVtabCollapsed: true });
    await new Promise((r) => setTimeout(r, 80));
    out.vSessDisplayCollapsed = getComputedStyle(vSess).display;
    out.vMiniDisplayCollapsed = getComputedStyle(vMini).display;
    out.vMiniLetter = document.getElementById('pv-vtabs-sess-letter').textContent;
    vMini.click();
    out.popHiddenFromMini = pop.hidden;
    out.popDisplayFromMini = getComputedStyle(pop).display;
    out.ok = true;
  } catch (e) {
    out.ok = false;
    out.error = String(e && e.stack || e);
  }
  document.getElementById('test-result').textContent = JSON.stringify(out);
}

function settingsSessionsTest() {
  const out = {};
  try {
    window.__boot({ config: { lang: 'fa', theme: 'light' }, browserWindow: true, osTheme: 'light' });
    const msgs = () => (window.__sent || []).map((r) => { try { return JSON.parse(r); } catch (_) { return null; } }).filter(Boolean);
    const last = (cmd) => {
      const hits = msgs().filter((m) => m.cmd === cmd);
      return hits.length ? hits[hits.length - 1] : null;
    };
    window.__previewState({
      open: true, undocked: true, width: 1400,
      activeSession: 1,
      sessions: [
        { id: 1, name: '', color: 'blue', active: true, isDefault: true, tabCount: 2, contentTabCount: 2, pinnedCount: 0, playingAudio: false, projectId: '' },
        { id: 2, name: 'کار', color: 'purple', active: false, isDefault: false, tabCount: 1, contentTabCount: 0, pinnedCount: 0, playingAudio: false, projectId: '' },
        { id: 3, name: 'تحقیق', color: 'teal', active: false, isDefault: false, tabCount: 3, contentTabCount: 2, pinnedCount: 0, playingAudio: false, projectId: 'p1' },
      ],
      tabs: [
        { id: 10, kind: 'settings', url: 'hermes://settings/sessions', title: '', active: true },
      ],
      groups: [],
    });
    const pane = document.getElementById('pbs-pane-sessions');
    out.addr = document.getElementById('pv-address').value;
    out.paneHidden = pane.hidden;
    const autoToggle = document.getElementById('pbs-auto-proj-session');
    out.autoDefaultChecked = !!(autoToggle && autoToggle.checked);
    window.__sent = [];
    autoToggle.checked = false;
    autoToggle.dispatchEvent(new Event('change'));
    out.autoToggleMsg = last('pv_set_config_key');

    const rows = Array.from(document.querySelectorAll('#pbs-sess-list .pbc-row'));
    out.rowCount = rows.length;
    out.defaultHasDelete = !!rows[0].querySelector('[data-act="delete"]');
    out.emptyHasDelete = !!rows[1].querySelector('[data-act="delete"]');
    out.busyHasDelete = !!rows[2].querySelector('[data-act="delete"]');

    // Also verify default session has no delete button in popover
    document.getElementById('pv-session-btn').click();
    out.popoverDefaultHasDelete = !!document.querySelector('#pv-sessions-pop .pv-sess-row[data-session-id="1"] .pv-sess-act.del');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));

    // Create session from settings stays on page (switch: false)
    document.getElementById('pbs-sess-new').click();
    document.getElementById('pbs-sess-f-name').value = 'پروژه جدید';
    window.__sent = [];
    document.getElementById('pbs-sess-f-save').click();
    out.createMsg = last('pv_session_create');
    window.__pvSessionResult({ ok: true, op: 'create', id: 4 });

    // Edit session from settings
    rows[1].querySelector('[data-act="edit"]').click();
    document.getElementById('pbs-sess-f-name').value = 'کار مهم';
    window.__sent = [];
    document.getElementById('pbs-sess-f-save').click();
    out.updateMsg = last('pv_session_update');
    window.__pvSessionResult({ ok: true, op: 'update', id: 2 });

    // Delete empty session (only new tab) -> deletes immediately with no warning box
    window.__sent = [];
    document.querySelectorAll('#pbs-sess-list .pbc-row')[1].querySelector('[data-act="delete"]').click();
    out.emptyDelBox = !!document.querySelector('#pbs-sess-list .pbs-sess-delbox');
    out.emptyDelMsg = last('pv_session_delete');

    // Delete non-empty session -> shows warning + move select excluding itself, default 1 selected
    window.__sent = [];
    document.querySelectorAll('#pbs-sess-list .pbc-row')[2].querySelector('[data-act="delete"]').click();
    const delBox = document.querySelector('#pbs-sess-list .pbs-sess-delbox');
    out.busyDelBox = !!delBox;
    const sel = delBox ? delBox.querySelector('.pbs-sess-move-sel') : null;
    out.moveOptions = sel ? Array.from(sel.options).map((o) => Number(o.value)) : [];
    out.moveSelected = sel ? Number(sel.value) : 0;
    delBox.querySelector('[data-act="move-delete"]').click();
    out.moveDelMsg = last('pv_session_delete');

    // Re-open delete dialog and force delete (close tabs)
    window.__sent = [];
    document.querySelectorAll('#pbs-sess-list .pbc-row')[2].querySelector('[data-act="delete"]').click();
    document.querySelector('#pbs-sess-list .pbs-sess-delbox [data-act="force-delete"]').click();
    out.forceDelMsg = last('pv_session_delete');

    out.ok = true;
  } catch (e) {
    out.ok = false;
    out.error = String(e && e.stack || e);
  }
  document.getElementById('test-result').textContent = JSON.stringify(out);
}

async function sheetAllSessionsTest(lang) {
  const out = {};
  try {
    window.__boot({ config: { lang, theme: 'light' }, browserWindow: true, osTheme: 'light' });
    window.__sent = [];
    const msgs = () => (window.__sent || []).map((r) => { try { return JSON.parse(r); } catch (_) { return null; } }).filter(Boolean);
    const allTabs = [
      { id: 10, session: 1, kind: 'web', url: 'https://one.example.com', title: 'One', active: false },
      { id: 11, session: 2, kind: 'web', url: 'https://two-a.example.com', title: 'Two A', active: true },
      { id: 12, session: 2, kind: 'web', url: 'https://two-b.example.com', title: 'Two B', active: false },
      { id: 13, session: 3, kind: 'web', url: 'https://three.example.com', title: 'Three', active: false },
    ];
    window.__previewState({
      open: true, undocked: true, width: 400,
      activeSession: 2,
      sessions: [
        { id: 1, name: '', color: 'blue', active: false, tabCount: 1, pinnedCount: 0, playingAudio: false, projectId: '' },
        { id: 2, name: 'AI', color: 'purple', active: true, tabCount: 2, pinnedCount: 0, playingAudio: false, projectId: '' },
        { id: 3, name: 'Camera', color: 'teal', active: false, tabCount: 1, pinnedCount: 0, playingAudio: true, projectId: '' },
      ],
      tabs: allTabs.filter((t) => t.session === 2),
      allTabs,
      groups: [],
    });
    out.narrowBefore = document.getElementById('pv-chrome').classList.contains('narrow');
    const pop = document.getElementById('pv-sessions-pop');
    document.getElementById('pv-session-btn').click();
    const listBox = document.getElementById('pv-sp-list');
    const first = listBox.firstElementChild;
    out.firstIsAllRow = !!first && first.classList.contains('pv-sess-row') && first.classList.contains('pv-sess-all');
    out.allName = first ? first.querySelector('.pv-sess-row-name').textContent : '';
    out.allSub = first ? first.querySelector('.pv-sess-row-sub').textContent : '';
    out.secondIsSep = !!(listBox.children[1] && listBox.children[1].classList.contains('pv-sp-sep'));
    const kids = Array.from(listBox.children);
    out.sepIndex = kids.findIndex((e) => e.classList.contains('pv-sp-sep'));
    out.firstRowIndex = kids.findIndex((e) => e.classList.contains('pv-sess-row') && !e.classList.contains('pv-sess-all'));
    const rows = Array.from(listBox.querySelectorAll('.pv-sess-row:not(.pv-sess-all)'));
    out.rowNames = rows.map((r) => r.querySelector('.pv-sess-row-name').textContent);
    out.rowIds = rows.map((r) => r.dataset.sessionId);

    // The header button opens the grouped all-sessions card sheet; a second click closes it.
    document.getElementById('pv-session-btn').click();
    out.popHidden = pop.hidden;
    const allBtn = document.getElementById('pv-all-btn');
    out.allBtnInRow = !!(allBtn && allBtn.parentElement && allBtn.parentElement.id === 'pv-tabs-row');
    out.allBtnAfterVertical = !!(allBtn && allBtn.previousElementSibling && allBtn.previousElementSibling.id === 'pv-vertical-btn');
    const sheet = document.getElementById('pv-tabsheet');
    allBtn.click();
    out.sheetHidden = sheet.hidden;
    out.sheetDisplay = getComputedStyle(sheet).display;
    out.allBtnOn = allBtn.classList.contains('on');
    const sessBar = document.getElementById('pv-sheet-sessions');
    const allChip = sessBar.querySelector('.pv-sheet-schip-all');
    out.allChipActive = !!allChip && allChip.classList.contains('active');
    out.allChipLabel = allChip ? allChip.children[0].textContent : '';
    out.allChipCount = allChip ? allChip.children[1].textContent : '';
    out.activeSessionChips = sessBar.querySelectorAll('.pv-sheet-schip:not(.pv-sheet-schip-all).active').length;
    out.countAll = document.getElementById('pv-sheet-count').textContent;
    const sheetList = document.getElementById('pv-sheet-list');
    const sections = [];
    let cur = null;
    for (const ch of Array.from(sheetList.children)) {
      if (ch.classList.contains('pv-sheet-sess-sec')) {
        cur = {
          name: (ch.querySelector('.n') || {}).textContent || '',
          count: (ch.querySelector('.c') || {}).textContent || '',
          cards: [],
        };
        sections.push(cur);
      } else if (ch.classList.contains('pv-sheet-tab') && cur) {
        cur.cards.push((ch.querySelector('.pv-sheet-title') || {}).textContent || '');
      }
    }
    out.sections = sections;
    out.sectionCount = sheetList.querySelectorAll('.pv-sheet-sess-sec').length;
    out.totalCards = sheetList.querySelectorAll('.pv-sheet-tab').length;

    allBtn.click();
    out.allBtnClosed = sheet.hidden;
    out.allBtnOff = !allBtn.classList.contains('on');
    allBtn.click();
    out.allBtnReopened = !sheet.hidden && allBtn.classList.contains('on');

    // Clicking the active session chip returns to the normal (single-session) view.
    window.__sent = [];
    const activeChip = Array.from(sessBar.querySelectorAll('.pv-sheet-schip:not(.pv-sheet-schip-all)'))
      .find((c) => c.querySelector('span') && c.querySelector('span').textContent === 'AI');
    activeChip.click();
    const chipsAfter = Array.from(sessBar.querySelectorAll('.pv-sheet-schip'));
    out.normalActiveChips = chipsAfter
      .filter((c) => c.classList.contains('active'))
      .map((c) => (c.querySelector('span') || {}).textContent || '');
    out.normalAllActive = chipsAfter.some((c) => c.classList.contains('pv-sheet-schip-all') && c.classList.contains('active'));
    out.normalSecCount = sheetList.querySelectorAll('.pv-sheet-sess-sec').length;
    out.normalCardCount = sheetList.querySelectorAll('.pv-sheet-tab').length;
    out.normalCount = document.getElementById('pv-sheet-count').textContent;
    out.switchAfterChip = msgs().filter((m) => m.cmd === 'pv_session_switch').length;

    // Narrow layout keeps the sheet open when an inactive session chip asks for a switch.
    window.__sent = [];
    const otherChip = Array.from(sessBar.querySelectorAll('.pv-sheet-schip:not(.pv-sheet-schip-all)'))
      .find((c) => c.querySelector('span') && c.querySelector('span').textContent === 'Camera');
    otherChip.click();
    out.narrowOtherChipSwitch = msgs().find((m) => m.cmd === 'pv_session_switch') || null;
    out.narrowOtherChipHidden = sheet.hidden;

    // Reopen the all view from the header button, then click a card belonging to another session.
    document.getElementById('pv-all-btn').click();
    out.reopenedAllCount = document.getElementById('pv-sheet-count').textContent;
    out.reopenedAllChipActive = !!sessBar.querySelector('.pv-sheet-schip-all.active');
    window.__sent = [];
    const allCards = Array.from(sheetList.querySelectorAll('.pv-sheet-tab'));
    const otherCard = allCards.find((c) => {
      const ttl = c.querySelector('.pv-sheet-title');
      return !!ttl && ttl.textContent === 'One';
    });
    otherCard.click();
    out.selectMsg = msgs().find((m) => m.cmd === 'pv_select_tab') || null;
    out.sheetHiddenAfterSelect = document.getElementById('pv-tabsheet').hidden;
    out.switchAfterSelect = msgs().filter((m) => m.cmd === 'pv_session_switch').length;

    const sessionsFixture = () => ([
      { id: 1, name: '', color: 'blue', active: false, tabCount: 1, pinnedCount: 0, playingAudio: false, projectId: '' },
      { id: 2, name: 'AI', color: 'purple', active: true, tabCount: 2, pinnedCount: 0, playingAudio: false, projectId: '' },
      { id: 3, name: 'Camera', color: 'teal', active: false, tabCount: 1, pinnedCount: 0, playingAudio: true, projectId: '' },
    ]);
    const baseState = () => ({
      open: true, undocked: true, width: 400,
      activeSession: 2,
      sessions: sessionsFixture(),
      tabs: allTabs.filter((t) => t.session === 2),
      groups: [],
    });

    // Missing allTabs: the All view falls back to the active session's tabs.
    window.__previewState(baseState());
    document.getElementById('pv-all-btn').click();
    out.noAllTabsHidden = document.getElementById('pv-tabsheet').hidden;
    out.noAllTabsCount = document.getElementById('pv-sheet-count').textContent;
    out.noAllTabsSecCount = sheetList.querySelectorAll('.pv-sheet-sess-sec').length;
    out.noAllTabsCards = Array.from(sheetList.querySelectorAll('.pv-sheet-tab'))
      .map((c) => (c.querySelector('.pv-sheet-title') || {}).textContent || '');
    out.noAllTabsAllChipActive = !!sessBar.querySelector('.pv-sheet-schip-all.active');
    out.noAllTabsActiveChips = Array.from(sessBar.querySelectorAll('.pv-sheet-schip:not(.pv-sheet-schip-all).active'))
      .map((c) => (c.querySelector('span') || {}).textContent || '');

    // allTabs: null behaves like a missing field (pvSheetAll stays on in the background).
    window.__previewState({ ...baseState(), allTabs: null });
    out.nullAllTabsCount = document.getElementById('pv-sheet-count').textContent;
    out.nullAllTabsSecCount = sheetList.querySelectorAll('.pv-sheet-sess-sec').length;
    out.nullAllTabsCards = Array.from(sheetList.querySelectorAll('.pv-sheet-tab'))
      .map((c) => (c.querySelector('.pv-sheet-title') || {}).textContent || '');
    out.nullAllTabsAllChipActive = !!sessBar.querySelector('.pv-sheet-schip-all.active');
    out.nullAllTabsActiveChips = Array.from(sessBar.querySelectorAll('.pv-sheet-schip:not(.pv-sheet-schip-all).active'))
      .map((c) => (c.querySelector('span') || {}).textContent || '');
    document.getElementById('pv-sheet-close-btn').click();

    // Hibernated groups are hidden in the All view and return in the normal view.
    const hibState = () => ({
      ...baseState(),
      allTabs,
      hibernated: [
        { id: 7, name: 'Old group', color: 'blue', savedAt: 1700000000, tabs: 3 },
      ],
      hibTabs: 3,
    });
    window.__previewState(hibState());
    document.getElementById('pv-all-btn').click();
    out.hibAllHibCount = sheetList.querySelectorAll('.pv-sheet-hib').length;
    out.hibAllSecCount = sheetList.querySelectorAll('.pv-sheet-sec').length;
    out.hibAllSessionSecCount = sheetList.querySelectorAll('.pv-sheet-sess-sec').length;
    out.hibAllCardCount = sheetList.querySelectorAll('.pv-sheet-tab').length;
    out.hibAllCount = document.getElementById('pv-sheet-count').textContent;
    const backChip = Array.from(sessBar.querySelectorAll('.pv-sheet-schip:not(.pv-sheet-schip-all)'))
      .find((c) => c.querySelector('span') && c.querySelector('span').textContent === 'AI');
    backChip.click();
    out.hibNormalHibCount = sheetList.querySelectorAll('.pv-sheet-hib').length;
    out.hibNormalSecCount = sheetList.querySelectorAll('.pv-sheet-sec').length;
    out.hibNormalSessionSecCount = sheetList.querySelectorAll('.pv-sheet-sess-sec').length;
    out.hibNormalCardCount = sheetList.querySelectorAll('.pv-sheet-tab').length;

    // A tab in allTabs whose session is unknown produces no header and no card.
    window.__previewState({
      ...baseState(),
      allTabs: allTabs.concat([
        { id: 14, session: 99, kind: 'web', url: 'https://ghost.example.com', title: 'Ghost', active: false },
      ]),
    });
    sessBar.querySelector('.pv-sheet-schip-all').click();
    out.unknownSecCount = sheetList.querySelectorAll('.pv-sheet-sess-sec').length;
    out.unknownCardCount = sheetList.querySelectorAll('.pv-sheet-tab').length;
    out.unknownTitles = Array.from(sheetList.querySelectorAll('.pv-sheet-title')).map((e) => e.textContent);
    out.unknownHeaders = Array.from(sheetList.querySelectorAll('.pv-sheet-sess-sec .n')).map((e) => e.textContent);
    out.unknownCount = document.getElementById('pv-sheet-count').textContent;
    document.getElementById('pv-sheet-close-btn').click();

    // The All row stays the first child of the popover list during edit/delete confirm.
    document.getElementById('pv-session-btn').click();
    pop.querySelector('.pv-sess-row[data-session-id="2"] .pv-sess-act').click();
    out.editVisible = !!pop.querySelector('.pv-sess-edit');
    const editFirst = listBox.firstElementChild;
    out.editFirstIsAll = !!editFirst && editFirst.classList.contains('pv-sess-row') && editFirst.classList.contains('pv-sess-all');
    document.getElementById('pv-session-btn').click();
    document.getElementById('pv-session-btn').click();
    pop.querySelector('.pv-sess-row[data-session-id="2"] .pv-sess-act.del').click();
    out.confirmVisible = !!pop.querySelector('.pv-sess-confirm');
    const confirmFirst = listBox.firstElementChild;
    out.confirmFirstIsAll = !!confirmFirst && confirmFirst.classList.contains('pv-sess-row') && confirmFirst.classList.contains('pv-sess-all');
    document.getElementById('pv-session-btn').click();

    // Closing the sheet resets pvSheetAll; reopening from #pv-tabcount shows normal view.
    document.getElementById('pv-all-btn').click();
    out.resetAllChipActiveBefore = !!sessBar.querySelector('.pv-sheet-schip-all.active');
    document.getElementById('pv-sheet-close-btn').click();
    out.resetClosedHidden = document.getElementById('pv-tabsheet').hidden;
    document.getElementById('pv-tabcount').click();
    out.resetSheetHidden = document.getElementById('pv-tabsheet').hidden;
    out.resetAllChipActive = !!sessBar.querySelector('.pv-sheet-schip-all.active');
    out.resetSecCount = sheetList.querySelectorAll('.pv-sheet-sess-sec').length;
    out.resetCardCount = sheetList.querySelectorAll('.pv-sheet-tab').length;
    out.resetCount = document.getElementById('pv-sheet-count').textContent;
    out.resetActiveChips = Array.from(sessBar.querySelectorAll('.pv-sheet-schip:not(.pv-sheet-schip-all).active'))
      .map((c) => (c.querySelector('span') || {}).textContent || '');

    // Wide (non-narrow) regression: the All-sessions sheet must survive the state push that
    // follows openAllTabsSheet() (pv_overlay -> Rust push -> __previewState -> applyPvWidth).
    const wideState = () => ({
      open: true, undocked: true, width: 1400,
      activeSession: 2,
      sessions: sessionsFixture(),
      tabs: allTabs.filter((t) => t.session === 2),
      allTabs,
      groups: [],
    });
    window.__previewState(wideState());
    const wideChrome = document.getElementById('pv-chrome');
    out.wideNarrowBefore = wideChrome.classList.contains('narrow');
    window.__sent = [];
    document.getElementById('pv-all-btn').click();
    out.wideSheetHiddenAfterAll = document.getElementById('pv-tabsheet').hidden;
    window.__previewState(wideState());
    const wideSheet = document.getElementById('pv-tabsheet');
    const wideSessBar = document.getElementById('pv-sheet-sessions');
    const wideList = document.getElementById('pv-sheet-list');
    out.wideSheetHiddenAfterState = wideSheet.hidden;
    out.wideAllChipActiveAfterState = !!wideSessBar.querySelector('.pv-sheet-schip-all.active');
    out.wideCardCountAfterState = wideList.querySelectorAll('.pv-sheet-tab').length;
    out.wideSecCountAfterState = wideList.querySelectorAll('.pv-sheet-sess-sec').length;
    out.wideSecNamesAfterState = Array.from(wideList.querySelectorAll('.pv-sheet-sess-sec .n'))
      .map((e) => e.textContent);
    window.__sent = [];
    const wideActiveChip = Array.from(wideSessBar.querySelectorAll('.pv-sheet-schip:not(.pv-sheet-schip-all)'))
      .find((c) => c.querySelector('span') && c.querySelector('span').textContent === 'AI');
    wideActiveChip.click();
    out.wideSheetHiddenAfterChip = wideSheet.hidden;
    out.wideSwitchAfterChip = msgs().filter((m) => m.cmd === 'pv_session_switch').length;
    out.ok = true;
  } catch (e) {
    out.ok = false;
    out.error = String(e && e.stack || e);
  }
  document.getElementById('test-result').textContent = JSON.stringify(out);
}

function flatAllSessionsTest(lang) {
  const out = {};
  try {
    window.__boot({ config: { lang, theme: 'light' }, browserWindow: true, osTheme: 'light' });
    window.__sent = [];
    const msgs = () => (window.__sent || []).map((r) => { try { return JSON.parse(r); } catch (_) { return null; } }).filter(Boolean);
    const allTabs = [
      { id: 10, session: 1, kind: 'web', url: 'https://one.example.com', title: 'One', active: false },
      { id: 11, session: 2, kind: 'web', url: 'https://two-a.example.com', title: 'Two A', active: true },
      { id: 12, session: 2, kind: 'web', url: 'https://two-b.example.com', title: 'Two B', active: false },
      { id: 13, session: 3, kind: 'web', url: 'https://three.example.com', title: 'Three', active: false },
    ];
    const sessions = [
      { id: 1, name: '', color: 'blue', active: false, tabCount: 1, pinnedCount: 0, playingAudio: false, projectId: '' },
      { id: 2, name: 'AI', color: 'purple', active: false, tabCount: 2, pinnedCount: 0, playingAudio: false, projectId: '' },
      { id: 3, name: 'Camera', color: 'teal', active: false, tabCount: 1, pinnedCount: 0, playingAudio: true, projectId: '' },
    ];
    const flatState = (width) => ({
      open: true, undocked: true, width,
      activeSession: 2,
      allView: true,
      sessions,
      tabs: allTabs,
      allTabs,
      groups: [],
    });

    // Wide layout: flat strip lists every session's tabs and the chrome says "All".
    window.__previewState(flatState(1400));
    out.wideNarrow = document.getElementById('pv-chrome').classList.contains('narrow');
    out.sessionName = document.getElementById('pv-session-name').textContent;
    const pills = Array.from(document.querySelectorAll('#pv-tabs .pv-tab'));
    out.pillCount = pills.length;
    out.pillTitles = pills.map((p) => (p.querySelector('.pv-tab-label') || {}).textContent || '');
    window.__sent = [];
    const otherPill = pills.find((p) => p.dataset.tabId === '10');
    otherPill.click();
    out.pillSelect = msgs().find((m) => m.cmd === 'pv_select_tab') || null;

    // All row in the popover is active with a checkmark; no real session row is active.
    const pop = document.getElementById('pv-sessions-pop');
    document.getElementById('pv-session-btn').click();
    const allRow = pop.querySelector('.pv-sess-all');
    out.popAllActive = !!allRow && allRow.classList.contains('active');
    out.popAllCheck = !!(allRow && allRow.querySelector('.pv-sess-check'));
    out.popSessionActiveCount = pop.querySelectorAll('.pv-sess-row:not(.pv-sess-all).active').length;
    document.getElementById('pv-session-btn').click();

    // Narrow layout: the tab sheet is a flat card list with the All chip active.
    window.__previewState(flatState(400));
    out.narrow = document.getElementById('pv-chrome').classList.contains('narrow');
    document.getElementById('pv-tabcount').click();
    const sheet = document.getElementById('pv-tabsheet');
    out.sheetHidden = sheet.hidden;
    const sheetList = document.getElementById('pv-sheet-list');
    out.flatCards = Array.from(sheetList.querySelectorAll('.pv-sheet-tab'))
      .map((c) => (c.querySelector('.pv-sheet-title') || {}).textContent || '');
    out.flatSecCount = sheetList.querySelectorAll('.pv-sheet-sess-sec').length;
    const sessBar = document.getElementById('pv-sheet-sessions');
    out.flatAllChipActive = !!sessBar.querySelector('.pv-sheet-schip-all.active');
    window.__sent = [];
    const cameraChip = Array.from(sessBar.querySelectorAll('.pv-sheet-schip:not(.pv-sheet-schip-all)'))
      .find((c) => c.querySelector('span') && c.querySelector('span').textContent === 'Camera');
    cameraChip.click();
    out.flatSwitchMsg = msgs().find((m) => m.cmd === 'pv_session_switch') || null;
    document.getElementById('pv-sheet-close-btn').click();
    out.sheetClosed = sheet.hidden;

    // Normal (non-all) popover: the All row is not active; clicking it requests the flat
    // view and closes the popover instead of opening the card sheet.
    const normalSessions = [
      { id: 1, name: '', color: 'blue', active: false, tabCount: 1, pinnedCount: 0, playingAudio: false, projectId: '' },
      { id: 2, name: 'AI', color: 'purple', active: true, tabCount: 2, pinnedCount: 0, playingAudio: false, projectId: '' },
      { id: 3, name: 'Camera', color: 'teal', active: false, tabCount: 1, pinnedCount: 0, playingAudio: true, projectId: '' },
    ];
    window.__previewState({
      open: true, undocked: true, width: 1400,
      activeSession: 2,
      allView: false,
      sessions: normalSessions,
      tabs: allTabs.filter((t) => t.session === 2),
      allTabs,
      groups: [],
    });
    window.__sent = [];
    const pop2 = document.getElementById('pv-sessions-pop');
    document.getElementById('pv-session-btn').click();
    const normalAllRow = pop2.querySelector('.pv-sess-all');
    out.normalAllActive = !!normalAllRow && normalAllRow.classList.contains('active');
    out.normalAllCheck = !!(normalAllRow && normalAllRow.querySelector('.pv-sess-check'));
    window.__sent = [];
    normalAllRow.click();
    out.allViewMsg = msgs().find((m) => m.cmd === 'pv_all_view') || null;
    out.popClosedAfterAll = pop2.hidden;
    out.sheetHiddenAfterAll = document.getElementById('pv-tabsheet').hidden;
    out.ok = true;
  } catch (e) {
    out.ok = false;
    out.error = String(e && e.stack || e);
  }
  document.getElementById('test-result').textContent = JSON.stringify(out);
}

try {
  for (const lang of ['en', 'fa']) {
    const hFn = new Function('return (' + horizontalSessionsTest.toString() + ')(' + JSON.stringify(lang) + ')');
    const hr = runDom(buildPage(hFn, true), 'h-' + lang);
    assert(hr.ok, 'horizontal ' + lang + ': ' + hr.error);
    assert.notStrictEqual(hr.btnDisplay, 'none', lang + ' h: session button visible');
    assert.strictEqual(hr.btnText, 'هوش مصنوعی', lang + ' h: active session label shown');
    assert.strictEqual(hr.btnBeforeTabs, true, lang + ' h: session button precedes tabs');
    assert.strictEqual(hr.popHiddenAfterClick, false, lang + ' h: popover opens');
    assert.notStrictEqual(hr.popDisplay, 'none', lang + ' h: popover visible in detached window');
    assert(hr.overlayOnOpen, lang + ' h: opening popover sends pv_overlay true');
    assert.strictEqual(hr.rowCount, 3, lang + ' h: 3 session rows');
    assert(hr.switchMsg && hr.switchMsg.session === 3, lang + ' h: switch sends session 3');
    assert.strictEqual(hr.popHiddenAfterSwitch, true, lang + ' h: popover closes after switch');
    assert(hr.createMsg && hr.createMsg.name === 'شبکه اجتماعی', lang + ' h: create sends name');
    assert.strictEqual(hr.hasConfirmYes, true, lang + ' h: delete shows confirm button');
    assert(hr.deleteMsg && hr.deleteMsg.session === 3, lang + ' h: confirm sends pv_session_delete 3');
    assert.strictEqual(hr.fallbackText, lang === 'fa' ? 'پیش‌فرض' : 'Default', lang + ' h: fallback label when sessions omitted');

    const vFn = new Function('return (' + verticalSessionsTest.toString() + ')(' + JSON.stringify(lang) + ')');
    const vr = runDom(buildPage(vFn, true), 'v-' + lang);
    assert(vr.ok, 'vertical ' + lang + ': ' + vr.error);
    assert.notStrictEqual(vr.vSessDisplay, 'none', lang + ' v: header session button visible');
    assert.strictEqual(vr.vTitle, 'AI Research', lang + ' v: header shows active session name');
    assert.strictEqual(vr.vCount, '2', lang + ' v: header shows tab count');
    assert.strictEqual(vr.vMiniDisplayExpanded, 'none', lang + ' v: mini badge hidden when expanded');
    assert.strictEqual(vr.dockItems, 2, lang + ' v: dock shows 2 session dots');
    assert(vr.dockSwitchMsg && vr.dockSwitchMsg.session === 1, lang + ' v: dock dot switches session');
    assert.strictEqual(vr.vSessDisplayCollapsed, 'none', lang + ' v: header session button hidden when collapsed');
    assert.notStrictEqual(vr.vMiniDisplayCollapsed, 'none', lang + ' v: mini badge visible when collapsed');
    assert.strictEqual(vr.vMiniLetter, 'A', lang + ' v: mini badge shows initial letter');
    assert.strictEqual(vr.popHiddenFromMini, false, lang + ' v: clicking mini badge opens popover');
    assert.notStrictEqual(vr.popDisplayFromMini, 'none', lang + ' v: popover visible from mini badge');
  }
  const sr = runDom(buildPage(settingsSessionsTest, true), 'settings-sessions');
  assert(sr.ok, 'settings-sessions: ' + sr.error);
  assert.strictEqual(sr.addr, 'hermes://settings/sessions', 'settings sessions url');
  assert.strictEqual(sr.paneHidden, false, 'settings sessions pane visible');
  assert.strictEqual(sr.autoDefaultChecked, true, 'auto project session toggle defaults ON');
  assert.deepStrictEqual(sr.autoToggleMsg, { cmd: 'pv_set_config_key', key: 'pvAutoProjectSession', value: false }, 'auto project session toggle persists');
  assert.strictEqual(sr.rowCount, 3, 'three sessions rendered in settings');
  assert.strictEqual(sr.defaultHasDelete, false, 'default session cannot be deleted in settings');
  assert.strictEqual(sr.popoverDefaultHasDelete, false, 'default session cannot be deleted in popover');
  assert.strictEqual(sr.emptyHasDelete, true, 'non-default empty session can be deleted');
  assert.strictEqual(sr.busyHasDelete, true, 'non-default busy session can be deleted');
  assert(sr.createMsg && sr.createMsg.name === 'پروژه جدید' && sr.createMsg.switch === false, 'create in settings keeps switch false');
  assert(sr.updateMsg && sr.updateMsg.session === 2 && sr.updateMsg.name === 'کار مهم', 'edit in settings sends pv_session_update');
  assert.strictEqual(sr.emptyDelBox, false, 'deleting session with only new tab skips warning');
  assert.deepStrictEqual(sr.emptyDelMsg, { cmd: 'pv_session_delete', session: 2 }, 'empty session deleted directly');
  assert.strictEqual(sr.busyDelBox, true, 'deleting session with open tabs shows warning box');
  assert.deepStrictEqual(sr.moveOptions, [1, 2], 'move target excludes self and puts default first');
  assert.strictEqual(sr.moveSelected, 1, 'default session pre-selected as move target');
  assert.deepStrictEqual(sr.moveDelMsg, { cmd: 'pv_session_delete', session: 3, moveTo: 1 }, 'move-delete sends moveTo');
  assert.deepStrictEqual(sr.forceDelMsg, { cmd: 'pv_session_delete', session: 3 }, 'force-delete omits moveTo');

  for (const lang of ['en', 'fa']) {
    const aFn = new Function('return (' + sheetAllSessionsTest.toString() + ')(' + JSON.stringify(lang) + ')');
    const ar = runDom(buildPage(aFn, false), 'sheet-all-' + lang);
    assert(ar.ok, 'sheet-all ' + lang + ': ' + ar.error);
    const allLabel = lang === 'fa' ? 'همه' : 'All';
    const defLabel = lang === 'fa' ? 'پیش‌فرض' : 'Default';
    const tabsLabel = (n) => lang === 'fa' ? n + ' تب' : n + ' tabs';
    assert.strictEqual(ar.narrowBefore, true, 'sheet-all ' + lang + ': narrow sheet view');
    assert.strictEqual(ar.firstIsAllRow, true, 'sheet-all ' + lang + ': first row is the All row');
    assert.strictEqual(ar.allName, allLabel, 'sheet-all ' + lang + ': All row label');
    assert.strictEqual(ar.allSub, tabsLabel(4), 'sheet-all ' + lang + ': All row tab count');
    assert.strictEqual(ar.allBtnInRow, true, 'sheet-all ' + lang + ': All button lives in the tab row');
    assert.strictEqual(ar.allBtnAfterVertical, true, 'sheet-all ' + lang + ': All button follows vertical button');
    assert.strictEqual(ar.secondIsSep, true, 'sheet-all ' + lang + ': separator follows the All row');
    assert.strictEqual(ar.sepIndex, 1, 'sheet-all ' + lang + ': separator is second child');
    assert.strictEqual(ar.firstRowIndex, 2, 'sheet-all ' + lang + ': session rows follow the separator');
    assert.deepStrictEqual(ar.rowNames, [defLabel, 'AI', 'Camera'], 'sheet-all ' + lang + ': session rows keep order');
    assert.deepStrictEqual(ar.rowIds, ['1', '2', '3'], 'sheet-all ' + lang + ': session ids');
    assert.strictEqual(ar.popHidden, true, 'sheet-all ' + lang + ': popover closes');
    assert.strictEqual(ar.sheetHidden, false, 'sheet-all ' + lang + ': tab sheet opens');
    assert.notStrictEqual(ar.sheetDisplay, 'none', 'sheet-all ' + lang + ': tab sheet visible');
    assert.strictEqual(ar.allBtnOn, true, 'sheet-all ' + lang + ': All button is on while the sheet is open');
    assert.strictEqual(ar.countAll, '4', 'sheet-all ' + lang + ': all tabs count');
    assert.strictEqual(ar.allChipActive, true, 'sheet-all ' + lang + ': All chip active');
    assert.strictEqual(ar.allChipLabel, allLabel, 'sheet-all ' + lang + ': All chip label');
    assert.strictEqual(ar.allChipCount, '4', 'sheet-all ' + lang + ': All chip count');
    assert.strictEqual(ar.activeSessionChips, 0, 'sheet-all ' + lang + ': no active session chip in All view');
    assert.strictEqual(ar.sectionCount, 3, 'sheet-all ' + lang + ': one header per session');
    assert.deepStrictEqual(ar.sections, [
      { name: defLabel, count: tabsLabel(1), cards: ['One'] },
      { name: 'AI', count: tabsLabel(2), cards: ['Two A', 'Two B'] },
      { name: 'Camera', count: tabsLabel(1), cards: ['Three'] },
    ], 'sheet-all ' + lang + ': cards grouped under their session header');
    assert.strictEqual(ar.totalCards, 4, 'sheet-all ' + lang + ': four cards total');
    assert.strictEqual(ar.allBtnClosed, true, 'sheet-all ' + lang + ': second All button click closes the sheet');
    assert.strictEqual(ar.allBtnOff, true, 'sheet-all ' + lang + ': All button off after closing');
    assert.strictEqual(ar.allBtnReopened, true, 'sheet-all ' + lang + ': All button reopens the sheet');
    assert.deepStrictEqual(ar.normalActiveChips, ['AI'], 'sheet-all ' + lang + ': active session chip after switching back');
    assert.strictEqual(ar.normalAllActive, false, 'sheet-all ' + lang + ': All chip no longer active');
    assert.strictEqual(ar.normalSecCount, 0, 'sheet-all ' + lang + ': no session headers in normal view');
    assert.strictEqual(ar.normalCardCount, 2, 'sheet-all ' + lang + ': only active session tabs in normal view');
    assert.strictEqual(ar.normalCount, '2', 'sheet-all ' + lang + ': normal tab count');
    assert.strictEqual(ar.switchAfterChip, 0, 'sheet-all ' + lang + ': active chip sends no switch');
    assert.deepStrictEqual(ar.narrowOtherChipSwitch, { cmd: 'pv_session_switch', session: 3 }, 'sheet-all ' + lang + ': narrow inactive chip requests session switch');
    assert.strictEqual(ar.narrowOtherChipHidden, false, 'sheet-all ' + lang + ': narrow remains open after session switch chip');
    assert.strictEqual(ar.reopenedAllCount, '4', 'sheet-all ' + lang + ': All view reopens with four tabs');
    assert.strictEqual(ar.reopenedAllChipActive, true, 'sheet-all ' + lang + ': All chip active on reopen');
    assert.deepStrictEqual(ar.selectMsg, { cmd: 'pv_select_tab', tab: 10 }, 'sheet-all ' + lang + ': card click selects its tab');
    assert.strictEqual(ar.sheetHiddenAfterSelect, true, 'sheet-all ' + lang + ': sheet closes after selecting a tab');
    assert.strictEqual(ar.switchAfterSelect, 0, 'sheet-all ' + lang + ': card click sends no session switch');
    assert.strictEqual(ar.noAllTabsHidden, false, 'sheet-all ' + lang + ': no-allTabs fallback keeps sheet open');
    assert.strictEqual(ar.noAllTabsCount, '2', 'sheet-all ' + lang + ': no-allTabs fallback shows active session count');
    assert.strictEqual(ar.noAllTabsSecCount, 0, 'sheet-all ' + lang + ': no-allTabs fallback has no session headers');
    assert.deepStrictEqual(ar.noAllTabsCards, ['Two A', 'Two B'], 'sheet-all ' + lang + ': no-allTabs fallback shows active session cards');
    assert.strictEqual(ar.noAllTabsAllChipActive, false, 'sheet-all ' + lang + ': no-allTabs fallback All chip not active');
    assert.deepStrictEqual(ar.noAllTabsActiveChips, ['AI'], 'sheet-all ' + lang + ': no-allTabs fallback active session chip');
    assert.strictEqual(ar.nullAllTabsCount, '2', 'sheet-all ' + lang + ': null allTabs fallback shows active session count');
    assert.strictEqual(ar.nullAllTabsSecCount, 0, 'sheet-all ' + lang + ': null allTabs fallback has no session headers');
    assert.deepStrictEqual(ar.nullAllTabsCards, ['Two A', 'Two B'], 'sheet-all ' + lang + ': null allTabs fallback shows active session cards');
    assert.strictEqual(ar.nullAllTabsAllChipActive, false, 'sheet-all ' + lang + ': null allTabs fallback All chip not active');
    assert.deepStrictEqual(ar.nullAllTabsActiveChips, ['AI'], 'sheet-all ' + lang + ': null allTabs fallback active session chip');
    assert.strictEqual(ar.hibAllHibCount, 0, 'sheet-all ' + lang + ': no hibernated rows in All view');
    assert.strictEqual(ar.hibAllSecCount, 0, 'sheet-all ' + lang + ': no hibernated section in All view');
    assert.strictEqual(ar.hibAllSessionSecCount, 3, 'sheet-all ' + lang + ': All view still has session headers');
    assert.strictEqual(ar.hibAllCardCount, 4, 'sheet-all ' + lang + ': All view still has all cards');
    assert.strictEqual(ar.hibAllCount, '4', 'sheet-all ' + lang + ': All view count with hibernated state');
    assert.strictEqual(ar.hibNormalHibCount, 1, 'sheet-all ' + lang + ': hibernated row returns in normal view');
    assert.strictEqual(ar.hibNormalSecCount, 1, 'sheet-all ' + lang + ': hibernated section returns in normal view');
    assert.strictEqual(ar.hibNormalSessionSecCount, 0, 'sheet-all ' + lang + ': normal view has no session headers');
    assert.strictEqual(ar.hibNormalCardCount, 2, 'sheet-all ' + lang + ': normal view cards with hibernated state');
    assert.strictEqual(ar.unknownSecCount, 3, 'sheet-all ' + lang + ': unknown session adds no header');
    assert.strictEqual(ar.unknownCardCount, 4, 'sheet-all ' + lang + ': unknown session adds no card');
    assert.deepStrictEqual(ar.unknownTitles, ['One', 'Two A', 'Two B', 'Three'], 'sheet-all ' + lang + ': unknown session tab omitted');
    assert.deepStrictEqual(ar.unknownHeaders, [defLabel, 'AI', 'Camera'], 'sheet-all ' + lang + ': known session headers unchanged');
    assert.strictEqual(ar.unknownCount, '4', 'sheet-all ' + lang + ': count ignores unknown session tab');
    assert.strictEqual(ar.editVisible, true, 'sheet-all ' + lang + ': edit box opens');
    assert.strictEqual(ar.editFirstIsAll, true, 'sheet-all ' + lang + ': All row stays first during edit');
    assert.strictEqual(ar.confirmVisible, true, 'sheet-all ' + lang + ': delete confirm opens');
    assert.strictEqual(ar.confirmFirstIsAll, true, 'sheet-all ' + lang + ': All row stays first during delete confirm');
    assert.strictEqual(ar.resetAllChipActiveBefore, true, 'sheet-all ' + lang + ': All view active before closing');
    assert.strictEqual(ar.resetClosedHidden, true, 'sheet-all ' + lang + ': close button hides the sheet');
    assert.strictEqual(ar.resetSheetHidden, false, 'sheet-all ' + lang + ': tabcount reopens the sheet');
    assert.strictEqual(ar.resetAllChipActive, false, 'sheet-all ' + lang + ': closing resets All chip');
    assert.strictEqual(ar.resetSecCount, 0, 'sheet-all ' + lang + ': reopened sheet has no session headers');
    assert.strictEqual(ar.resetCardCount, 2, 'sheet-all ' + lang + ': reopened sheet shows active session cards');
    assert.strictEqual(ar.resetCount, '2', 'sheet-all ' + lang + ': reopened sheet count');
    assert.deepStrictEqual(ar.resetActiveChips, ['AI'], 'sheet-all ' + lang + ': reopened sheet active session chip');
    assert.strictEqual(ar.wideNarrowBefore, false, 'sheet-all ' + lang + ': wide layout is not narrow');
    assert.strictEqual(ar.wideSheetHiddenAfterAll, false, 'sheet-all ' + lang + ': wide All opens the sheet');
    assert.strictEqual(ar.wideSheetHiddenAfterState, false, 'sheet-all ' + lang + ': wide All sheet survives state push');
    assert.strictEqual(ar.wideAllChipActiveAfterState, true, 'sheet-all ' + lang + ': wide All chip stays active');
    assert.strictEqual(ar.wideCardCountAfterState, 4, 'sheet-all ' + lang + ': wide All sheet lists every session tab');
    assert.strictEqual(ar.wideSecCountAfterState, 3, 'sheet-all ' + lang + ': wide All sheet keeps session headers');
    assert.deepStrictEqual(ar.wideSecNamesAfterState, [defLabel, 'AI', 'Camera'], 'sheet-all ' + lang + ': wide All headers keep session order');
    assert.strictEqual(ar.wideSheetHiddenAfterChip, true, 'sheet-all ' + lang + ': wide session chip closes the sheet');
    assert.strictEqual(ar.wideSwitchAfterChip, 0, 'sheet-all ' + lang + ': wide active chip sends no switch');
  }
  for (const lang of ['en', 'fa']) {
    const fFn = new Function('return (' + flatAllSessionsTest.toString() + ')(' + JSON.stringify(lang) + ')');
    const fr = runDom(buildPage(fFn, false), 'flat-all-' + lang);
    assert(fr.ok, 'flat-all ' + lang + ': ' + fr.error);
    const allLabel = lang === 'fa' ? 'همه' : 'All';
    assert.strictEqual(fr.wideNarrow, false, 'flat-all ' + lang + ': wide layout is not narrow');
    assert.strictEqual(fr.sessionName, allLabel, 'flat-all ' + lang + ': session chrome says All');
    assert.strictEqual(fr.pillCount, 4, 'flat-all ' + lang + ': flat strip lists every session tab');
    assert.deepStrictEqual(fr.pillTitles, ['One', 'Two A', 'Two B', 'Three'], 'flat-all ' + lang + ': flat pill titles');
    assert.deepStrictEqual(fr.pillSelect, { cmd: 'pv_select_tab', tab: 10 }, 'flat-all ' + lang + ': flat pill selects its tab');
    assert.strictEqual(fr.popAllActive, true, 'flat-all ' + lang + ': popover All row is active in flat view');
    assert.strictEqual(fr.popAllCheck, true, 'flat-all ' + lang + ': popover All row shows a checkmark');
    assert.strictEqual(fr.popSessionActiveCount, 0, 'flat-all ' + lang + ': no session row active in flat view');
    assert.strictEqual(fr.narrow, true, 'flat-all ' + lang + ': 400px layout is narrow');
    assert.strictEqual(fr.sheetHidden, false, 'flat-all ' + lang + ': tab sheet opens in narrow layout');
    assert.deepStrictEqual(fr.flatCards, ['One', 'Two A', 'Two B', 'Three'], 'flat-all ' + lang + ': tab sheet lists every tab flat');
    assert.strictEqual(fr.flatSecCount, 0, 'flat-all ' + lang + ': no session headers in flat tab sheet');
    assert.strictEqual(fr.flatAllChipActive, true, 'flat-all ' + lang + ': All chip active in flat view');
    assert.deepStrictEqual(fr.flatSwitchMsg, { cmd: 'pv_session_switch', session: 3 }, 'flat-all ' + lang + ': session chip requests switch');
    assert.strictEqual(fr.sheetClosed, true, 'flat-all ' + lang + ': sheet closes');
    assert.strictEqual(fr.normalAllActive, false, 'flat-all ' + lang + ': normal All row not active');
    assert.strictEqual(fr.normalAllCheck, false, 'flat-all ' + lang + ': normal All row has no checkmark');
    assert.deepStrictEqual(fr.allViewMsg, { cmd: 'pv_all_view', on: true }, 'flat-all ' + lang + ': All row requests the flat view');
    assert.strictEqual(fr.popClosedAfterAll, true, 'flat-all ' + lang + ': All row closes the popover');
    assert.strictEqual(fr.sheetHiddenAfterAll, true, 'flat-all ' + lang + ': All row does not open the card sheet');
  }
  console.log('sessions ok');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
