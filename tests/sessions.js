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
    out.rowCount = pop.querySelectorAll('.pv-sess-row').length;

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
  console.log('sessions ok');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
