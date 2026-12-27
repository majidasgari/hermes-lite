// Checks for the detached browser window's panel geometry: `node tests/browser-window.js`
// Static checks on the GTK/WebKit contract in src/main.rs plus a headless-Chrome layout
// check of the real ui/app.css: panels in the detached window must reach the bottom edge.
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');
const assert = require('assert');

const CHROME = '/usr/bin/google-chrome-stable';
const root = path.join(__dirname, '..');
const mainRs = fs.readFileSync(path.join(root, 'src', 'main.rs'), 'utf8');
const appCss = fs.readFileSync(path.join(root, 'ui', 'app.css'), 'utf8');

// ---- Rust side: the chrome webview is always full-window; only its input region toggles. ----
const boundsIdx = mainRs.indexOf('fn detached_chrome_bounds(');
assert(boundsIdx >= 0, 'detached_chrome_bounds exists');
const boundsEnd = mainRs.indexOf('\n}', boundsIdx);
const boundsBody = mainRs.slice(boundsIdx, boundsEnd);
assert(boundsBody.includes('gdk::Rectangle::new(0, 0, ow.max(1), oh.max(1))'),
  'chrome webview geometry always spans the full window');

const posIdx = mainRs.indexOf('overlay.connect_get_child_position');
assert(posIdx >= 0, 'detached overlay has get-child-position');
const posBlock = mainRs.slice(posIdx, mainRs.indexOf('});', posIdx) + 3);
assert(posBlock.includes('detached_chrome_bounds(ow, oh)'),
  'detached chrome allocation uses the full-window bounds');
assert(!posBlock.includes('chrome_extra_h'), 'top bar height no longer changes chrome geometry');

const rectIdx = mainRs.indexOf('fn detached_chrome_rect(');
assert(rectIdx >= 0, 'detached_chrome_rect exists');
const rectBody = mainRs.slice(rectIdx, mainRs.indexOf('\n}', rectIdx));
assert(rectBody.includes('if full { oh } else { (PV_WIDE_TOP + extra).min(oh) }'),
  'input region is full only while an HTML overlay is open, else the top bar');
assert(/const PV_WIDE_TOP: i32 = 78;/.test(mainRs), 'PV_WIDE_TOP is 78');

const inputIdx = mainRs.indexOf('fn apply_detached_chrome_input(');
assert(inputIdx >= 0, 'apply_detached_chrome_input exists');
const inputBody = mainRs.slice(inputIdx, mainRs.indexOf('\n    }', inputIdx));
assert(inputBody.includes('wv.input_shape_combine_region(Some(&reg))'),
  'input shape is combined on the chrome webview');
assert(inputBody.includes('pw.input_shape_combine_region(&reg, 0, 0)'),
  'the GtkOverlay child window also gets the trimmed input region');

const armIdx = mainRs.indexOf('"pv_chrome_h" => {');
assert(armIdx >= 0, 'pv_chrome_h IPC arm exists');
const armEnd = mainRs.indexOf('"pv_undock"', armIdx);
const armBody = mainRs.slice(armIdx, armEnd);
assert(armBody.includes('apply_detached_chrome_input()'),
  'pv_chrome_h updates the input region');
assert(!armBody.includes('set_size_request'), 'pv_chrome_h never resizes the chrome widget');
assert(!armBody.includes('set_vexpand'), 'pv_chrome_h never toggles chrome expansion');
assert(!armBody.includes('set_valign'), 'pv_chrome_h never changes the holder alignment');

// Page WebViews keep WebKitGTK's accelerated-compositing default; only the explicit opt-out
// (config.pvAccel === false, or HERMES_LITE_PV_NO_ACCEL) forces the non-composited path.
const addIdx = mainRs.indexOf('fn add_tab_kind_full_opt(');
assert(addIdx >= 0, 'add_tab_kind_full_opt exists');
const pageWvIdx = mainRs.indexOf('let wv = pv.webview();', addIdx);
assert(pageWvIdx >= 0, 'page webview creation exists');
const pageWvBlock = mainRs.slice(pageWvIdx, pageWvIdx + 1400);
assert(/if\s+preview_no_accel\(/.test(pageWvBlock), 'acceleration is the default; Never only under opt-out');
// The Never policy exists exactly once in the file (inside the opt-out gate).
assert.strictEqual(mainRs.split('HardwareAccelerationPolicy::Never').length - 1, 1,
  'HardwareAccelerationPolicy::Never appears exactly once (inside the opt-out gate)');
const fnIdx = mainRs.indexOf('fn preview_no_accel(');
assert(fnIdx >= 0, 'preview_no_accel exists');
const fnBody = mainRs.slice(fnIdx, mainRs.indexOf('\n}', fnIdx) + 2);
assert(fnBody.includes('env_flag ||'), 'env opt-out forces the non-composited path');
assert(fnBody.includes('cfg["pvAccel"].as_bool() == Some(false)'), 'only an explicit pvAccel:false opts out');

// The page host must be unmapped while an HTML overlay/panel is open — in the detached
// window too — so an accelerated page surface never paints over the chrome's HTML.
const syncIdx = mainRs.indexOf('fn sync_content(');
assert(syncIdx >= 0, 'sync_content exists');
const syncBody = mainRs.slice(syncIdx, mainRs.indexOf('\n    fn set_overlay(', syncIdx));
assert(!syncBody.includes('s.undocked || !s.overlay'), 'no undocked bypass in the overlay predicate');
assert(/&& !s\.overlay\b/.test(syncBody), 'page host hidden while an overlay is open');
const detIdx = mainRs.indexOf('fn detached_ipc(');
assert(detIdx >= 0, 'detached_ipc exists');
const detBody = mainRs.slice(detIdx, mainRs.indexOf('\n    fn ', detIdx + 10));
assert(/"pv_overlay"\s*=>\s*self\.set_overlay\(/.test(detBody),
  'the detached chrome window reports pv_overlay to set_overlay');
// select() must not clear overlay eagerly: the page would remap over an open panel for a
// round trip until JS re-sends pv_overlay.
const selIdx = mainRs.indexOf('fn select(');
assert(selIdx >= 0, 'select exists');
const selBody = mainRs.slice(selIdx, mainRs.indexOf('self.sync_content();', selIdx));
assert(!selBody.includes('s.overlay = false'), 'select() leaves overlay ownership to set_overlay');

const appJs = fs.readFileSync(path.join(root, 'ui', 'app.js'), 'utf8');
const indexHtml = fs.readFileSync(path.join(root, 'ui', 'index.html'), 'utf8');
const socIdx = appJs.indexOf('function syncOverlay(');
assert(socIdx >= 0, 'syncOverlay exists');
const socBody = appJs.slice(socIdx, socIdx + 460);
assert(socBody.includes('browserWin() || !pvState.undocked'),
  'both windows report overlays without the chat echoing over:false');
assert(!/if\s*\(\s*browserWin\(\)\s*&&/.test(socBody), 'the docked window still reports overlays');
assert(socBody.includes("send({ cmd: 'pv_overlay', over: want })"), 'pv_overlay still sent');
assert(appJs.includes('pvOverlaySent = !!pvState.overlay'), '__previewState syncs pvOverlaySent');
const showIdx = appJs.indexOf('function showSettings(');
assert(showIdx >= 0, 'showSettings exists');
const showBody = appJs.slice(showIdx, appJs.indexOf('\n  }', showIdx));
assert(showBody.includes("$('#set-pv-accel').checked = config.pvAccel !== false;"),
  'showSettings fills the setting');
assert(/pvAccel:\s*true/.test(appJs), 'default is accelerated');
assert(appJs.includes("$('#set-pv-accel').onchange = (e) => {"), 'setting onchange wired');
assert.strictEqual(appJs.split('pvAccelSetting:').length - 1, 2, 'pvAccelSetting in both dictionaries');
assert.strictEqual(appJs.split('grpHermesBrowser:').length - 1, 2, 'grpHermesBrowser in both dictionaries');
assert(indexHtml.includes('id="set-pv-accel"'), 'settings row for page acceleration exists');
assert(indexHtml.includes('data-i18n="pvAccelSetting"'), 'settings row label is translated');

// ---- CSS side: actual detached-window panels fill from the chrome bar to the bottom edge. ----
const panels = [
  'pv-bsettings', 'pv-about', 'pv-tabsheet', 'pv-files', 'pv-git',
  'pv-bookmarks', 'pv-history', 'pv-creds', 'pv-downloads',
];
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hl-browser-window-'));
const html = '<!DOCTYPE html><html><head><meta charset="utf-8"><style>' + appCss + '</style></head>' +
  '<body data-window="browser" style="--pv-extra:0px">' +
  panels.map((id) => '<div id="' + id + '"></div>').join('') +
  '<pre id="test-result"></pre>' +
  '<script>(function(){' +
  'const out = { checks: [], ok: true };' +
  'const ids = ' + JSON.stringify(panels) + ';' +
  'for (const extra of [0, 26, 56]) {' +
  '  document.body.style.setProperty("--pv-extra", extra + "px");' +
  '  const ih = window.innerHeight;' +
  '  const chrome = document.getElementById("pv-chrome") ? document.getElementById("pv-chrome").getBoundingClientRect() : null;' +
  '  for (const id of ids) {' +
  '    const el = document.getElementById(id);' +
  '    const r = el.getBoundingClientRect();' +
  '    const display = getComputedStyle(el).display;' +
  '    out.checks.push({ id, extra, ih, top: r.top, bottom: r.bottom, display });' +
  '    if (display === "none") out.ok = false;' +
  '    if (Math.abs(r.bottom - ih) > 0.5) out.ok = false;' +
  '    if (Math.abs(r.top - (78 + extra)) > 0.5) out.ok = false;' +
  '  }' +
  '}' +
  'out.innerHeight = window.innerHeight;' +
  'out.message = out.ok ? "panels reach the bottom" : "panel geometry mismatch";' +
  'document.getElementById("test-result").textContent = JSON.stringify(out);' +
  '})();</script></body></html>';
const file = path.join(tmp, 'browser-window.html');
fs.writeFileSync(file, html);
const dom = cp.execFileSync(CHROME, [
  '--headless=new', '--no-sandbox', '--disable-gpu',
  '--window-size=1920,1154', '--virtual-time-budget=1000',
  '--dump-dom', 'file://' + file,
], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
const m = dom.match(/<pre id="test-result"[^>]*>([\s\S]*?)<\/pre>/);
assert(m, 'test-result missing from dumped DOM');
const text = m[1]
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
  .replace(/&#39;/g, "'").replace(/&amp;/g, '&');
const result = JSON.parse(text);
assert(result.ok, result.message + ' ' + JSON.stringify(result.checks.find((c) => c.display === 'none' ||
  Math.abs(c.bottom - c.ih) > 0.5 || Math.abs(c.top - (78 + c.extra)) > 0.5)));
assert.strictEqual(result.checks.length, panels.length * 3, 'checked every panel at 3 extra heights');
assert(result.innerHeight > 900, 'headless viewport is tall enough (innerHeight=' + result.innerHeight + ')');
// The inline chrome bar also grows with the extra rows.
assert(/body\[data-window="browser"\] #pv-chrome \{[\s\S]*?height: calc\(78px \+ var\(--pv-extra, 0px\)\);/.test(appCss),
  'detached chrome height follows the extra rows');
console.log('browser-window ok');
