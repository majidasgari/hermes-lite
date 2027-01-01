// Static checks for Ctrl+N routing: `node tests/ctrl-n.js`
// Main Hermes Lite window: Ctrl+N opens a new chat; detached browser windows keep Ctrl+N = new browser window.
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const root = path.join(__dirname, '..');
const mainRs = fs.readFileSync(path.join(root, 'src', 'main.rs'), 'utf8');
const appJs = fs.readFileSync(path.join(root, 'ui', 'app.js'), 'utf8');

function blockFrom(text, start) {
  const open = text.indexOf('{', start);
  assert(open >= 0, 'opening brace not found');
  let depth = 0;
  let quote = null;
  let escaped = false;
  for (let i = open; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      if (escaped) escaped = false;
      else if (c === '\\') escaped = true;
      else if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') { quote = c; continue; }
    if (c === '{') depth++;
    else if (c === '}') {
      depth--;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  throw new Error('unclosed block');
}

// 1. Main chat window key callback: Ctrl+N sends newchat before pv.handle_shortcut.
const mainKeyNeedle = 'window.set_key_cb(move |key, sc, mods| {';
const mainKeyIdx = mainRs.indexOf(mainKeyNeedle);
assert(mainKeyIdx >= 0, 'main window set_key_cb exists');
const chatUrlIdx = mainRs.indexOf('view.load_url("hermes-ui://chat/")', mainKeyIdx);
assert(chatUrlIdx > mainKeyIdx, 'main window key callback belongs to the chat window');
const mainKeyBlock = blockFrom(mainRs, mainKeyIdx);
assert(/let\s+\w+\s*=\s*js_tx_ui\.clone\(\)\s*;/.test(mainRs.slice(0, mainKeyIdx).split('window.set_key_cb(move |key, sc, mods| {').slice(-1)[0].slice(-500)),
  'main key callback captures a clone of js_tx_ui');
assert(/if\s+let\s+Some\(shortcut\)\s*=\s*pv_key_shortcut\(key,\s*sc,\s*mods\)\s*\{/.test(mainKeyBlock),
  'main window parses shortcuts');
assert(/matches!\(shortcut,\s*PvShortcut::NewWindow\)/.test(mainKeyBlock),
  'main window intercepts PvShortcut::NewWindow with matches!');
assert(mainKeyBlock.includes('window.__shortcut && window.__shortcut(\\"newchat\\")'),
  'main window sends the newchat shortcut over JS IPC');
const newWinIdx = mainKeyBlock.indexOf('matches!(shortcut, PvShortcut::NewWindow)');
const sendIdx = mainKeyBlock.indexOf('window.__shortcut && window.__shortcut(\\"newchat\\")');
const trueAfterSend = mainKeyBlock.indexOf('return true;', sendIdx);
const handleIdx = mainKeyBlock.indexOf('pv.handle_shortcut(shortcut)');
assert(newWinIdx >= 0 && sendIdx > newWinIdx, 'NewWindow branch sends newchat');
assert(trueAfterSend > sendIdx, 'NewWindow branch returns true');
assert(handleIdx > sendIdx, 'NewWindow branch runs before pv.handle_shortcut(shortcut)');

// 2. Detached browser windows keep Ctrl+N = new browser window.
const hsIdx = mainRs.indexOf('fn handle_shortcut_in');
assert(hsIdx >= 0, 'handle_shortcut_in exists');
const hsEnd = mainRs.indexOf('\n    fn ', hsIdx + 10);
const hsBody = mainRs.slice(hsIdx, hsEnd > 0 ? hsEnd : undefined);
const nwIdx = hsBody.indexOf('PvShortcut::NewWindow');
assert(nwIdx >= 0, 'handle_shortcut_in still handles NewWindow');
const nwBranch = hsBody.slice(nwIdx, hsBody.indexOf('\n            PvShortcut::', nwIdx + 1));
assert(nwBranch.includes('new_browser_window'),
  'browser windows keep opening a new browser window on Ctrl+N');

// 3. ui/app.js window.__shortcut handles newchat and preserves existing actions.
const scNeedle = 'window.__shortcut = (name) => {';
const scIdx = appJs.indexOf(scNeedle);
assert(scIdx >= 0, 'window.__shortcut exists');
const scBlock = blockFrom(appJs, scIdx);
assert(/name\s*===\s*['"]newchat['"]/.test(scBlock), 'newchat branch exists');
const ncIdx = scBlock.indexOf("name === 'newchat'") >= 0
  ? scBlock.indexOf("name === 'newchat'")
  : scBlock.indexOf('name === "newchat"');
const ncPart = scBlock.slice(ncIdx, scIdx + scBlock.length);
assert(/newChat\(\)\s*;/.test(ncPart), 'newchat calls newChat()');
assert(/input\.focus\(\)\s*;/.test(ncPart), 'newchat focuses input');
assert(/name\s*===\s*['"]launcher['"]/.test(scBlock), 'launcher branch preserved');
assert(/name\s*===\s*['"]voice['"]/.test(scBlock), 'voice branch preserved');
assert(/name\s*===\s*['"]show['"]/.test(scBlock), 'show branch preserved');

console.log('ctrl-n ok');
