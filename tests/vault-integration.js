// Checks for the optional Secure Vault integration UI (notes dialog, folder picker,
// chat buttons/menu, settings pane): `node tests/vault-integration.js`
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
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hl-vault-'));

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

function runDom(html, name) {
  const file = path.join(tmp, name + '.html');
  fs.writeFileSync(file, html);
  const dom = cp.execFileSync(CHROME, [
    '--headless=new', '--no-sandbox', '--disable-gpu',
    '--window-size=1400,900',
    '--virtual-time-budget=4000', '--dump-dom', 'file://' + file,
  ], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
  const m = dom.match(/<pre id="test-result"[^>]*>([\s\S]*?)<\/pre>/);
  assert(m, name + ': test-result missing from dumped DOM');
  const text = m[1]
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'").replace(/&amp;/g, '&');
  return JSON.parse(text);
}

async function vaultTest() {
  const out = { name: 'vault' };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const msgs = () => (window.__sent || []).map((raw) => {
    try { return typeof raw === 'string' ? JSON.parse(raw) : raw; } catch (e) { return null; }
  }).filter(Boolean);
  const last = (cmd) => {
    const hits = msgs().filter((m) => m.cmd === cmd);
    return hits.length ? hits[hits.length - 1] : null;
  };
  try {
    const recent = ['/Projects/Alpha', '/Projects/Beta', '/Notes/Alpha', '/Personal/Gamma', '/Archive/Delta'];
    window.__boot({
      config: {
        lang: 'fa', vaultEnabled: true, vaultNotes: true,
        vaultRecentFolders: recent.slice(), vaultLearnLast: true, resumeLast: false,
      },
      sessions: [{ id: 's1', title: 'گفتگوی آزمایش', at: Math.floor(Date.now() / 1000), project: '', cwd: '/tmp' }],
      fonts: [], osTheme: 'light',
    });
    window.__sent = [];

    // ---- settings pane: both switches + status + port ----
    document.querySelector('#pbs-rail [data-pbs="vault"]').click();
    out.paneVisible = !document.querySelector('#pbs-pane-vault').hidden;
    out.navOn = document.querySelector('#pbs-rail [data-pbs="vault"]').classList.contains('on');
    out.navText = document.querySelector('#pbs-rail [data-pbs="vault"]').textContent;
    out.enabledChecked = document.querySelector('#pbs-vault-enabled').checked;
    out.notesChecked = document.querySelector('#pbs-vault-notes').checked;
    out.statusRequested = !!last('vault_status');
    window.__vaultStatus({ state: 'ok', port: 8788, notesAvailable: true });
    out.statusText = document.querySelector('#pbs-vault-status').textContent;
    out.portText = document.querySelector('#pbs-vault-port').textContent;
    out.dotStyle = document.querySelector('#pbs-vault-status .statdot').style.background;
    window.__vaultStatus({ state: 'locked', port: 8789, notesAvailable: false });
    out.lockedText = document.querySelector('#pbs-vault-status').textContent;
    // both switches off: no status request is sent
    window.__pvConfigSync({ vaultEnabled: false, vaultNotes: false });
    window.__sent = [];
    document.querySelector('#pbs-rail [data-pbs="vault"]').click();
    out.noStatusWhenOff = !last('vault_status');
    out.offText = document.querySelector('#pbs-vault-status').textContent;
    window.__pvConfigSync({ vaultEnabled: true, vaultNotes: true });
    window.__sent = [];

    // ---- note dialog from a page selection ----
    window.__vaultNoteOpen({
      kind: 'page', text: 'متن انتخاب‌شدهٔ صفحه\nخط دوم', sourceTitle: 'عنوان صفحه', url: 'https://example.com/p',
    });
    out.dlgOpen = !!document.querySelector('.modal-backdrop > .modal.vm-modal');
    out.dlgTitle = document.querySelector('.modal-backdrop .modal-title').textContent;
    out.dlgHint = !!document.querySelector('.modal-backdrop .modal-hint');
    out.quote = document.querySelector('.vm-quote').textContent;
    out.titleValue = document.querySelector('.vm-modal .modal-input').value;
    out.learnChecked = document.querySelector('.vm-check input').checked;
    out.chips = Array.from(document.querySelectorAll('.vm-chip:not(.more)'));
    out.recentCount = out.chips.length;
    out.onChip = out.chips.find((c) => c.classList.contains('on'));
    out.moreChip = document.querySelector('.vm-chip.more');
    out.chipTitles = out.chips.map((c) => c.title);
    out.chipLabels = out.chips.map((c) => c.textContent);
    out.moreText = out.moreChip ? out.moreChip.textContent : '';
    out.chipCount = out.chips.length;
    out.chipFirstOn = out.chips[0] && out.chips[0].classList.contains('on');
    // choose the second recent folder
    out.chips[1].click();
    document.querySelector('.vm-modal .modal-input').value = 'یادداشت تست';
    window.__sent = [];
    document.querySelector('.vm-modal .modal-actions button.primary').click();
    out.saveMsg = last('vault_note_save');
    window.__vaultNoteSaved({ ok: true, path: '/Projects/Beta/یادداشت تست.md', learning: true, error: null });
    out.closedAfterSave = !document.querySelector('.modal-backdrop');
    const cfgMsg = (() => {
      const hits = msgs().filter((m) => m.cmd === 'config');
      return hits.length ? hits[hits.length - 1].config : null;
    })();
    out.recentAfterSave = cfgMsg && cfgMsg.vaultRecentFolders;
    out.learnAfterSave = cfgMsg && cfgMsg.vaultLearnLast;
    const toast = document.querySelector('.vm-toast');
    out.toastText = toast ? toast.textContent : '';
    out.toastLink = toast && toast.querySelector('a') ? toast.querySelector('a').textContent : '';
    window.__sent = [];
    if (toast && toast.querySelector('a')) toast.querySelector('a').click();
    out.toastOpenMsg = last('vault_open_app');

    // ---- save failure keeps the dialog open with an error ----
    window.__vaultNoteOpen({ kind: 'page', text: 'متن دوم', sourceTitle: 'صفحه دوم', url: 'https://example.com/2' });
    window.__sent = [];
    document.querySelector('.vm-modal .modal-actions button.primary').click();
    window.__vaultNoteSaved({ ok: false, path: '', learning: false, error: { code: 'VAULT_LOCKED', text: 'قفل است' } });
    out.failedStillOpen = !!document.querySelector('.modal-backdrop');
    out.failText = document.querySelector('.vm-error') ? document.querySelector('.vm-error').textContent : '';
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    out.escClosed = !document.querySelector('.modal-backdrop');

    // ---- folder picker with client-side filtering ----
    window.__vaultNoteOpen({ kind: 'page', text: 'متن سوم', sourceTitle: 'صفحه سوم', url: 'https://example.com/3' });
    window.__sent = [];
    document.querySelector('.vm-chip.more').click();
    out.foldersMsg = last('vault_folders');
    window.__vaultFolders({
      ok: true, error: null,
      folders: [
        { path: '/Projects/Alpha', name: 'Alpha' },
        { path: '/Projects/Beta', name: 'Beta' },
        { path: '/Notes/Alpha', name: 'Alpha' },
        { path: '/Personal/Gamma', name: 'Gamma' },
      ],
    });
    const cards = Array.from(document.querySelectorAll('.modal.vm-modal'));
    const folderCard = cards[cards.length - 1];
    out.twoModals = cards.length === 2;
    out.firstHidden = cards[0] && cards[0].hidden;
    const folderSearch = folderCard.querySelector('.modal-input');
    out.folderRowsBefore = folderCard.querySelectorAll('.vm-frow').length;
    folderSearch.value = 'alpha';
    folderSearch.dispatchEvent(new Event('input', { bubbles: true }));
    out.folderRowsFiltered = folderCard.querySelectorAll('.vm-frow').length;
    out.folderRowPaths = Array.from(folderCard.querySelectorAll('.vm-frow .path')).map((e) => e.textContent);
    folderCard.querySelectorAll('.vm-frow')[1].click();
    const chooseBtn = Array.from(folderCard.querySelectorAll('.modal-actions button')).find((b) => b.classList.contains('primary'));
    chooseBtn.click();
    out.backToOneModal = document.querySelectorAll('.modal.vm-modal').length === 1;
    const chosenChip = document.querySelector('.vm-chip.on');
    out.chosenChip = chosenChip ? chosenChip.title : '';
    window.__sent = [];
    document.querySelector('.vm-modal .modal-actions button.primary').click();
    const save2 = last('vault_note_save');
    out.pickedFolderSent = save2 && save2.folder;
    window.__vaultNoteSaved({ ok: true, path: '/Notes/Alpha/یادداشت.md', learning: false, error: null });
    const cfg2 = (() => {
      const hits = msgs().filter((m) => m.cmd === 'config');
      return hits.length ? hits[hits.length - 1].config : null;
    })();
    out.learnAfterSaveFalse = cfg2 && cfg2.vaultLearnLast;
    out.recentAfterPicked = cfg2 && cfg2.vaultRecentFolders;

    // ---- a fresh folder outside recents takes one of the five chip slots ----
    window.__vaultNoteOpen({ kind: 'page', text: 'متن چهارم', sourceTitle: 'صفحه چهارم', url: 'https://example.com/4' });
    window.__sent = [];
    document.querySelector('.vm-chip.more').click();
    const freshFoldersReq = last('vault_folders');
    out.foldersReqHasId = !!(freshFoldersReq && typeof freshFoldersReq.id === 'number');
    const liveFolderCard = Array.from(document.querySelectorAll('.modal.vm-modal')).pop();
    window.__vaultFolders({
      id: (freshFoldersReq.id || 0) + 1000,
      ok: true, error: null,
      folders: [{ path: '/Wrong/One', name: 'Wrong' }],
    });
    out.staleFoldersIgnored = liveFolderCard.querySelectorAll('.vm-frow').length === 0;
    window.__vaultFolders({
      id: freshFoldersReq && freshFoldersReq.id,
      ok: true, error: null,
      folders: [
        { path: '/Fresh/NewFolder', name: 'NewFolder' },
        { path: '/Projects/Alpha', name: 'Alpha' },
      ],
    });
    liveFolderCard.querySelectorAll('.vm-frow')[0].click();
    Array.from(liveFolderCard.querySelectorAll('.modal-actions button'))
      .find((b) => b.classList.contains('primary')).click();
    const freshChips = Array.from(document.querySelectorAll('.vm-chip:not(.more)'));
    out.freshChipCount = freshChips.length;
    out.freshChipTitles = freshChips.map((c) => c.title);
    out.freshChipFirstOn = !!(freshChips[0] && freshChips[0].classList.contains('on'));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    out.afterFreshClosed = !document.querySelector('.modal-backdrop');

    // ---- with no recents the "more" chip uses the folder label ----
    window.__pvConfigSync({ vaultRecentFolders: [] });
    window.__vaultNoteOpen({ kind: 'page', text: 'متن پنجم', sourceTitle: 'صفحه پنجم', url: 'https://example.com/5' });
    out.emptyMoreText = (document.querySelector('.vm-chip.more') || {}).textContent || '';
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));

    // ---- chat answer .msg-vault button + whole-chat menu option ----
    document.querySelector('.session[data-sid="s1"]').click();
    const tailMsg = last('session_tail');
    window.__tail(tailMsg.id, {
      before: 0,
      rows: [
        { id: 1, role: 'user', content: 'سلام', tool_calls: '', tool_name: '', tool_call_id: '', reasoning: '' },
        { id: 2, role: 'assistant', content: '## عنوان پاسخ\n\nمتن پاسخ', tool_calls: '', tool_name: '', tool_call_id: '', reasoning: '' },
      ],
    });
    await sleep(80);
    out.hasAssistant = !!document.querySelector('.msg.assistant');
    out.vaultBtn = !!document.querySelector('.msg.assistant .msg-vault');
    if (document.querySelector('.msg.assistant .msg-vault')) document.querySelector('.msg.assistant .msg-vault').click();
    out.answerDlgTitle = document.querySelector('.vm-modal .modal-input') ? document.querySelector('.vm-modal .modal-input').value : '';
    out.answerSource = document.querySelector('.vm-quote') ? document.querySelector('.vm-quote').textContent : '';
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));

    const row = document.querySelector('.session[data-sid="s1"]');
    row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 60, clientY: 60 }));
    const menuItems = Array.from(document.querySelectorAll('.ctx-menu .ctx-item'));
    out.menuTexts = menuItems.map((b) => b.textContent);
    const saveChatItem = menuItems.find((b) => b.textContent === 'ذخیرهٔ چت در گاوصندوق');
    out.hasSaveChatItem = !!saveChatItem;
    if (saveChatItem) saveChatItem.click();
    out.chatRowsMsg = (() => {
      const m = last('session_chat_rows');
      return m ? { session: m.session, sid: m.sid } : null;
    })();
    window.__chatRows('s1', [
      { role: 'user', content: 'سلام' },
      { role: 'assistant', content: 'پاسخ' },
    ]);
    out.chatTitle = document.querySelector('.vm-modal .modal-input') ? document.querySelector('.vm-modal .modal-input').value : '';
    out.chatContent = document.querySelector('.vm-quote') ? document.querySelector('.vm-quote').textContent : '';
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));

    // ---- checkbox toggles use pv_set_config_key ----
    window.__sent = [];
    const en = document.querySelector('#pbs-vault-enabled');
    en.checked = false;
    en.dispatchEvent(new Event('change', { bubbles: true }));
    out.toggleEnabledMsg = last('pv_set_config_key');
    const vn = document.querySelector('#pbs-vault-notes');
    vn.checked = false;
    vn.dispatchEvent(new Event('change', { bubbles: true }));
    out.toggleNotesMsg = last('pv_set_config_key');
    out.openBtnWired = !!document.querySelector('#pbs-vault-open');
    // no request to vault while both switches are off
    window.__sent = [];
    document.querySelector('#pbs-vault-open').click();
    out.openVaultMsg = last('vault_open_app');

    // ---- notes feature off hides the answer shield and the save-chat menu item ----
    window.__pvConfigSync({ vaultEnabled: true, vaultNotes: false });
    const noteBtnOff = document.querySelector('.msg.assistant .msg-vault');
    out.vaultBtnHidden = !!noteBtnOff && window.getComputedStyle(noteBtnOff).display === 'none';
    const rowOff = document.querySelector('.session[data-sid="s1"]');
    rowOff.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 60, clientY: 60 }));
    const itemsOff = Array.from(document.querySelectorAll('.ctx-menu .ctx-item'));
    const chatItemOff = itemsOff.find((b) => b.textContent === 'ذخیرهٔ چت در گاوصندوق');
    out.saveChatHidden = !!chatItemOff && chatItemOff.hidden === true;
    window.__pvConfigSync({ vaultEnabled: true, vaultNotes: true });

    out.ok = true;
  } catch (e) {
    out.ok = false;
    out.error = String(e && e.stack || e);
  }
  document.getElementById('test-result').textContent = JSON.stringify(out);
}

try {
  const r = runDom(buildPage(vaultTest), 'vault-integration');
  assert.strictEqual(r.ok, true, r.error);
  assert.strictEqual(r.paneVisible, true, 'vault pane opens');
  assert.strictEqual(r.navOn, true, 'vault nav button active');
  assert.strictEqual(r.enabledChecked, true, 'vaultEnabled checkbox reflects config');
  assert.strictEqual(r.notesChecked, true, 'vaultNotes checkbox reflects config');
  assert.strictEqual(r.statusRequested, true, 'opening the vault pane requests vault_status');
  assert(r.statusText.includes('قفل باز است'), 'ok status text: ' + r.statusText);
  assert(r.portText.includes('8788'), 'port text shows discovered port: ' + r.portText);
  assert(r.dotStyle.length > 0, 'status dot is coloured');
  assert(r.lockedText.includes('قفل است'), 'locked status text: ' + r.lockedText);
  assert.strictEqual(r.noStatusWhenOff, true, 'no vault_status when both switches are off');
  assert(r.offText.includes('خاموش'), 'off status text: ' + r.offText);

  assert.strictEqual(r.dlgOpen, true, 'note dialog opens from __vaultNoteOpen');
  assert.strictEqual(r.dlgTitle, 'ذخیره در گاوصندوق', 'dialog title');
  assert.strictEqual(r.dlgHint, true, 'dialog hint exists');
  assert(r.quote.includes('متن انتخاب‌شدهٔ صفحه'), 'quote shows selected text');
  assert(r.quote.includes('منبع: [عنوان صفحه](https://example.com/p)'), 'page note adds source line');
  assert.strictEqual(r.titleValue, 'عنوان صفحه', 'default title is source title');
  assert.strictEqual(r.learnChecked, true, 'learning checkbox starts from vaultLearnLast');
  assert.strictEqual(r.recentCount, 5, 'five recent chips');
  assert.strictEqual(r.chipCount, 5, 'recent chip count');
  assert.strictEqual(r.chipFirstOn, true, 'first recent chip is selected');
  assert(r.moreChip && r.moreText.includes('پوشهٔ دیگر'), 'more-folder chip is present');
  assert.deepStrictEqual(r.chipTitles, ['/Projects/Alpha', '/Projects/Beta', '/Notes/Alpha', '/Personal/Gamma', '/Archive/Delta'], 'recent chip paths');
  assert.strictEqual(r.saveMsg && r.saveMsg.cmd, 'vault_note_save', 'save sends vault_note_save');
  assert.strictEqual(r.saveMsg && r.saveMsg.folder, '/Projects/Beta', 'save uses selected folder');
  assert.strictEqual(r.saveMsg && r.saveMsg.title, 'یادداشت تست', 'save sends edited title');
  assert.strictEqual(r.saveMsg && r.saveMsg.learning, true, 'save sends learning');
  assert(r.saveMsg && r.saveMsg.content.includes('متن انتخاب‌شدهٔ صفحه'), 'save sends note content');
  assert.strictEqual(r.closedAfterSave, true, 'dialog closes after success');
  assert.strictEqual(r.recentAfterSave[0], '/Projects/Beta', 'saved folder moves to front');
  assert.strictEqual(new Set(r.recentAfterSave).size, r.recentAfterSave.length, 'recent folders stay unique');
  assert(r.recentAfterSave.length <= 5, 'recent folders capped at 5');
  assert.strictEqual(r.learnAfterSave, true, 'vaultLearnLast saved');
  assert(r.toastText.includes('/Projects/Beta/یادداشت تست.md'), 'toast shows saved path');
  assert(r.toastText.includes('در چرخهٔ یادگیری ثبت شد'), 'toast shows learning text');
  assert.strictEqual(r.toastLink, 'باز کردن', 'toast has open link');
  assert.strictEqual(r.toastOpenMsg && r.toastOpenMsg.cmd, 'vault_open_app', 'open link opens the vault app');
  assert.strictEqual(r.failedStillOpen, true, 'failed save keeps dialog open');
  assert(r.failText.includes('ذخیره در گاوصندوق ناموفق بود'), 'failure text prefix: ' + r.failText);
  assert(r.failText.includes('قفل است'), 'failure text includes vault message');
  assert.strictEqual(r.escClosed, true, 'Escape closes the dialog');

  assert.strictEqual(r.foldersMsg && r.foldersMsg.cmd, 'vault_folders', 'more folder requests vault_folders');
  assert.strictEqual(r.twoModals, true, 'folder picker is a second .vm-modal');
  assert.strictEqual(r.firstHidden, true, 'first modal is hidden under the picker');
  assert.strictEqual(r.folderRowsBefore, 4, 'folder rows rendered');
  assert.strictEqual(r.folderRowsFiltered, 2, 'folder search filters on path');
  assert.deepStrictEqual(r.folderRowPaths, ['/Projects/Alpha', '/Notes/Alpha'], 'filtered rows');
  assert.strictEqual(r.backToOneModal, true, 'choose returns to the first dialog');
  assert.strictEqual(r.chosenChip, '/Notes/Alpha', 'picked folder becomes the active chip');
  assert.strictEqual(r.pickedFolderSent, '/Notes/Alpha', 'save uses picked folder');
  assert.strictEqual(r.learnAfterSaveFalse, false, 'vaultLearnLast reflects unchecked learning');
  assert.strictEqual(r.recentAfterPicked[0], '/Notes/Alpha', 'picked folder enters recents');
  assert.strictEqual(r.foldersReqHasId, true, 'vault_folders request carries an id');
  assert.strictEqual(r.staleFoldersIgnored, true, 'folder response for another request is ignored');
  assert.strictEqual(r.freshChipCount, 5, 'fresh selected folder still caps at five chips');
  assert.deepStrictEqual(
    r.freshChipTitles,
    ['/Fresh/NewFolder', '/Notes/Alpha', '/Projects/Beta', '/Projects/Alpha', '/Personal/Gamma'],
    'fresh selected folder is first, then the four most recent'
  );
  assert.strictEqual(r.freshChipFirstOn, true, 'fresh selected folder chip is active');
  assert.strictEqual(r.afterFreshClosed, true, 'Escape closes the fresh-folder dialog');
  assert(r.emptyMoreText.includes('پوشه') && !r.emptyMoreText.includes('دیگر'), 'empty recents uses the folder label: ' + r.emptyMoreText);

  assert.strictEqual(r.hasAssistant, true, 'history assistant message rendered');
  assert.strictEqual(r.vaultBtn, true, '.msg-vault button exists on assistant answers');
  assert.strictEqual(r.answerDlgTitle, 'عنوان پاسخ', 'answer title derived from first line');
  assert(r.answerSource.includes('متن پاسخ'), 'answer note has answer text');
  assert(r.answerSource.includes('منبع: چت «گفتگوی آزمایش» — هرمس'), 'answer note has source line');
  assert.deepStrictEqual(r.menuTexts.slice(-2), ['ذخیرهٔ چت در گاوصندوق', 'حذف گفتگو…'], 'save-chat menu item sits before delete');
  assert.strictEqual(r.hasSaveChatItem, true, 'save-chat menu item exists');
  assert.strictEqual(r.chatRowsMsg && r.chatRowsMsg.session, 's1', 'save chat requests session_chat_rows');
  assert.strictEqual(r.chatTitle, 'گفتگوی آزمایش', 'whole-chat title is the chat title');
  assert(r.chatContent.startsWith('# گفتگوی آزمایش\n\n**کاربر:**\nسلام\n\n**دستیار:**\nپاسخ'), 'whole chat body format: ' + r.chatContent);
  assert(r.chatContent.includes('\n\n---\nمنبع: چت هرمس — گفتگوی آزمایش · '), 'whole chat source line');
  assert(/· \d{4}-\d{2}-\d{2}$/.test(r.chatContent), 'whole chat date YYYY-MM-DD');

  assert.deepStrictEqual(r.toggleEnabledMsg, { cmd: 'pv_set_config_key', key: 'vaultEnabled', value: false }, 'vaultEnabled toggle uses pv_set_config_key');
  assert.deepStrictEqual(r.toggleNotesMsg, { cmd: 'pv_set_config_key', key: 'vaultNotes', value: false }, 'vaultNotes toggle uses pv_set_config_key');
  assert.strictEqual(r.openBtnWired, true, 'Open vault button exists');
  assert.strictEqual(r.openVaultMsg && r.openVaultMsg.cmd, 'vault_open_app', 'Open vault sends vault_open_app');
  assert.strictEqual(r.vaultBtnHidden, true, '.msg-vault hidden when vaultNotes is off');
  assert.strictEqual(r.saveChatHidden, true, 'save-chat menu option hidden when vaultNotes is off');

  console.log('vault integration ok');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
