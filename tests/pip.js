// Checks for the Picture-in-Picture helpers: `node tests/pip.js`
// Runs tiny pages in headless Chrome and inspects the dumped DOM.
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const cp = require('child_process');
const assert = require('assert');

const CHROME = '/usr/bin/google-chrome-stable';
const root = path.join(__dirname, '..');
const pipJs = fs.readFileSync(path.join(root, 'ui', 'pip.js'), 'utf8');
const playerHtml = fs.readFileSync(path.join(root, 'ui', 'pip-player.html'), 'utf8');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hl-pip-'));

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

function overlayPage() {
  return '<!DOCTYPE html><html><head><meta charset="utf-8"><title>Overlay Test</title></head><body>' +
    '<video id="v" src="https://example.test/movie.mp4"></video>' +
    '<pre id="test-result"></pre>' +
    '<script>window.ipc = { postMessage(s) { (window.__sent = window.__sent || []).push(JSON.parse(s)); } };</script>' +
    '<script>' + pipJs + '</script>' +
    '<script>' +
    '(function(){' +
    'const out = { name: "overlay" };' +
    'try {' +
    '  const v = document.getElementById("v");' +
    '  Object.defineProperty(v, "videoWidth", { value: 640, configurable: true });' +
    '  Object.defineProperty(v, "videoHeight", { value: 360, configurable: true });' +
    '  let ct = 12.5;' +
    '  Object.defineProperty(v, "currentTime", { configurable: true, get() { return ct; }, set(x) { ct = x; window.__ct = x; } });' +
    '  Object.defineProperty(v, "duration", { value: 100, configurable: true });' +
    '  let paused = false;' +
    '  Object.defineProperty(v, "paused", { configurable: true, get() { return paused; } });' +
    '  Object.defineProperty(v, "ended", { value: false, configurable: true });' +
    '  v.pause = function () { paused = true; };' +
    '  v.play = function () { paused = false; return Promise.resolve(); };' +
    '  window.__hlPipInstall({ label: "تصویر در تصویر" });' +
    '  v.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));' +
    '  const btn = document.getElementById("hl-pip-btn");' +
    '  out.btnExists = !!btn;' +
    '  out.btnDisplay = btn ? btn.style.display : "";' +
    '  out.btnLabel = btn ? btn.getAttribute("aria-label") : "";' +
    '  btn.click();' +
    '  out.sent = window.__sent || [];' +
    '  out.videoSrc = v.currentSrc || v.src || "";' +
    '  out.page = location.href;' +
    '  out.title = document.title;' +
    '  out.hlPip = v.getAttribute("data-hl-pip");' +
    '  out.pausedAfter = v.paused;' +
    '  out.ok = true;' +
    '} catch (e) { out.ok = false; out.error = String(e && e.stack || e); }' +
    'document.getElementById("test-result").textContent = JSON.stringify(out);' +
    '})();' +
    '</script></body></html>';
}

function mismatchPage() {
  return '<!DOCTYPE html><html><head><meta charset="utf-8"><title>Mismatch Test</title></head><body>' +
    '<video id="v" src="https://example.test/movie.mp4"></video>' +
    '<pre id="test-result"></pre>' +
    '<script>window.ipc = { postMessage(s) { (window.__sent = window.__sent || []).push(JSON.parse(s)); } };</script>' +
    '<script>' + pipJs + '</script>' +
    '<script>' +
    '(function(){' +
    'const out = { name: "src-mismatch" };' +
    'try {' +
    '  const v = document.getElementById("v");' +
    '  Object.defineProperty(v, "paused", { configurable: true, get() { return false; } });' +
    '  let pauseCalls = 0;' +
    '  v.pause = function () { pauseCalls++; };' +
    '  out.ret = window.__hlPipRequest({ src: "http://nope/x.mp4" });' +
    '  out.sent = window.__sent || [];' +
    '  out.pauseCalls = pauseCalls;' +
    '  out.paused = v.paused;' +
    '  out.installed = !!window.__hlPipInstalled;' +
    '  out.btnExists = !!document.getElementById("hl-pip-btn");' +
    '  out.ok = true;' +
    '} catch (e) { out.ok = false; out.error = String(e && e.stack || e); }' +
    'document.getElementById("test-result").textContent = JSON.stringify(out);' +
    '})();' +
    '</script></body></html>';
}

function selfInstallPage() {
  return '<!DOCTYPE html><html><head><meta charset="utf-8"><title>Self Install Test</title></head><body>' +
    '<video id="v" src="https://example.test/match.mp4"></video>' +
    '<pre id="test-result"></pre>' +
    '<script>window.ipc = { postMessage(s) { (window.__sent = window.__sent || []).push(JSON.parse(s)); } };</script>' +
    '<script>' + pipJs + '</script>' +
    '<script>' +
    '(function(){' +
    'const out = { name: "self-install" };' +
    'try {' +
    '  const v = document.getElementById("v");' +
    '  Object.defineProperty(v, "paused", { configurable: true, get() { return false; } });' +
    '  let pauseCalls = 0;' +
    '  v.pause = function () { pauseCalls++; };' +
    '  out.src = v.currentSrc || v.src;' +
    '  out.installedBefore = !!window.__hlPipInstalled;' +
    '  out.ret = window.__hlPipRequest({ src: out.src });' +
    '  out.installed = !!window.__hlPipInstalled;' +
    '  out.btnExists = !!document.getElementById("hl-pip-btn");' +
    '  out.sent = window.__sent || [];' +
    '  out.pauseCalls = pauseCalls;' +
    '  out.paused = v.paused;' +
    '  out.ok = true;' +
    '} catch (e) { out.ok = false; out.error = String(e && e.stack || e); }' +
    'document.getElementById("test-result").textContent = JSON.stringify(out);' +
    '})();' +
    '</script></body></html>';
}

function playerPage() {
  const cfg = {
    src: 'http://127.0.0.1:9/x.mp4', time: 12.5, paused: true, rate: 1, volume: 0.5, muted: false,
    labels: { back: 'B', close: 'C', play: 'P', pause: 'Q', pip: 'X' },
  };
  const stub = '<script>window.ipc = { postMessage(s) { (window.__sent = window.__sent || []).push(JSON.parse(s)); } };</script>';
  let html = playerHtml.replace('/*__PIP_CONFIG__*/null', JSON.stringify(cfg));
  html = html.replace('<head>', '<head>\n' + stub);
  const test = '<pre id="test-result"></pre>' +
    '<script>' +
    '(function(){' +
    'const out = { name: "player" };' +
    'try {' +
    '  const v = document.getElementById("pip-video");' +
    '  out.videoExists = !!v;' +
    '  out.videoSrc = v ? v.getAttribute("src") : "";' +
    '  const back = document.getElementById("pip-back");' +
    '  const close = document.getElementById("pip-close");' +
    '  const play = document.getElementById("pip-play");' +
    '  out.backLabel = back ? (back.getAttribute("aria-label") || back.title) : "";' +
    '  out.closeLabel = close ? (close.getAttribute("aria-label") || close.title) : "";' +
    '  out.playSvgs = play ? { play: !!play.querySelector("svg.i-play"), pause: !!play.querySelector("svg.i-pause") } : null;' +
    '  close.click();' +
    '  v.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));' +
    '  out.sent = window.__sent || [];' +
    '  out.ok = true;' +
    '} catch (e) { out.ok = false; out.error = String(e && e.stack || e); }' +
    'document.getElementById("test-result").textContent = JSON.stringify(out);' +
    '})();' +
    '</script>';
  html = html.replace('</body>', test + '</body>');
  return { html, cfg };
}

function pageAttachPage() {
  return '<!DOCTYPE html><html><head><meta charset="utf-8"><title>Attach Test</title></head><body>' +
    '<div id="main"><video id="v" src="https://example.test/movie.mp4"></video><span id="sp">extra</span></div>' +
    '<pre id="test-result"></pre>' +
    '<script>window.ipc = { postMessage(s) { (window.__sent = window.__sent || []).push(JSON.parse(s)); } };</script>' +
    '<script>' + pipJs + '</script>' +
    '<script>' +
    '(function(){' +
    'const out = { name: "page-attach" };' +
    'try {' +
    '  const v = document.getElementById("v");' +
    '  Object.defineProperty(v, "videoWidth", { value: 320, configurable: true });' +
    '  Object.defineProperty(v, "videoHeight", { value: 180, configurable: true });' +
    '  Object.defineProperty(v, "readyState", { value: 4, configurable: true });' +
    '  Object.defineProperty(v, "duration", { value: 60, configurable: true });' +
    '  let ct = 12.5;' +
    '  Object.defineProperty(v, "currentTime", { configurable: true, get() { return ct; }, set(x) { ct = x; } });' +
    '  let paused = false;' +
    '  Object.defineProperty(v, "paused", { configurable: true, get() { return paused; } });' +
    '  Object.defineProperty(v, "ended", { value: false, configurable: true });' +
    '  window.__pauseCalls = 0;' +
    '  window.__playCalls = 0;' +
    '  v.play = function () { window.__playCalls++; paused = false; return Promise.resolve(); };' +
    '  v.pause = function () { window.__pauseCalls++; paused = true; return Promise.resolve(); };' +
    '  const sp = document.getElementById("sp");' +
    '  out.spBefore = getComputedStyle(sp).visibility;' +
    '  out.hadStyleBefore = v.hasAttribute("style");' +
    '  out.src = v.currentSrc || v.src;' +
    '  window.__hlPipPageAttach({ labels: { back: "B", close: "C", play: "P", pause: "Q" }, src: out.src });' +
    '  out.attached = window.__hlPipAttached;' +
    '  out.ctAfterAttach = v.currentTime;' +
    '  const ui = document.getElementById("hl-pip-ui");' +
    '  out.uiExists = !!ui;' +
    '  out.backExists = !!document.getElementById("pip-back");' +
    '  out.closeExists = !!document.getElementById("pip-close");' +
    '  const playBtn = document.getElementById("pip-play");' +
    '  out.playSvgs = playBtn ? { play: !!playBtn.querySelector("svg.i-play"), pause: !!playBtn.querySelector("svg.i-pause") } : null;' +
    '  out.barExists = !!document.getElementById("pip-bar");' +
    '  out.spVisibility = getComputedStyle(sp).visibility;' +
    '  out.videoPosition = getComputedStyle(v).position;' +
    '  out.backLabel = document.getElementById("pip-back") ? (document.getElementById("pip-back").getAttribute("aria-label") || "") : "";' +
    '  out.closeLabel = document.getElementById("pip-close") ? (document.getElementById("pip-close").getAttribute("aria-label") || "") : "";' +
    '  out.uiPlaying = ui ? ui.classList.contains("playing") : false;' +
    '  if (playBtn) playBtn.click();' +
    '  out.pauseCalls = window.__pauseCalls;' +
    '  out.pausedAfterPlay = v.paused;' +
    '  const bar = document.getElementById("pip-bar");' +
    '  const r = bar.getBoundingClientRect();' +
    '  out.barWidth = r.width;' +
    '  bar.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, clientX: r.left + r.width / 2, clientY: r.top + 6, pointerId: 1, button: 0 }));' +
    '  out.ctAfterSeek = v.currentTime;' +
    '  const fill = document.getElementById("pip-fill");' +
    '  out.fillWidth = fill ? fill.style.width : "";' +
    '  window.__hlPipPageDetach();' +
    '  out.attachedAfter = window.__hlPipAttached;' +
    '  out.uiAfter = !!document.getElementById("hl-pip-ui");' +
    '  out.styleAfter = !!document.getElementById("hl-pip-style");' +
    '  out.spVisibilityAfter = getComputedStyle(sp).visibility;' +
    '  out.videoPositionAfter = getComputedStyle(v).position;' +
    '  out.hadStyleAfter = v.hasAttribute("style");' +
    '  out.ctAfterDetach = v.currentTime;' +
    '  out.pausedAfterDetach = v.paused;' +
    '  out.ok = true;' +
    '} catch (e) { out.ok = false; out.error = String(e && e.stack || e); }' +
    'document.getElementById("test-result").textContent = JSON.stringify(out);' +
    '})();' +
    '</script></body></html>';
}

// 1) Overlay button on a web page (__hlPipInstall / __hlPipRequest).
const o = runDom(overlayPage(), 'overlay');
assert.strictEqual(o.ok, true, o.error);
assert.strictEqual(o.btnExists, true, 'overlay: PiP button created');
assert.strictEqual(o.btnDisplay, 'flex', 'overlay: PiP button shown on hover');
assert.strictEqual(o.btnLabel, 'تصویر در تصویر', 'overlay: tooltip label');
const open = o.sent.find((m) => m.cmd === 'pip_open');
assert(open, 'overlay: pip_open posted');
assert.strictEqual(open.src, o.videoSrc, 'overlay: src');
assert.strictEqual(open.time, 12.5, 'overlay: time');
assert.strictEqual(open.paused, false, 'overlay: paused state sent');
assert.strictEqual(open.vw, 640, 'overlay: vw');
assert.strictEqual(open.vh, 360, 'overlay: vh');
assert.strictEqual(open.page, o.page, 'overlay: page');
assert.strictEqual(open.title, 'Overlay Test', 'overlay: title');
assert.strictEqual(o.hlPip, null, 'overlay: data-hl-pip not set');
assert.strictEqual(o.pausedAfter, false, 'overlay: source video not paused');
console.log('overlay ok');

// 2) Request with a src that matches no video is rejected without pausing or posting.
const mm = runDom(mismatchPage(), 'src-mismatch');
assert.strictEqual(mm.ok, true, mm.error);
assert.strictEqual(mm.ret, false, 'src-mismatch: request rejected');
assert.strictEqual(mm.sent.length, 0, 'src-mismatch: no message posted');
assert.strictEqual(mm.pauseCalls, 0, 'src-mismatch: pause never called');
assert.strictEqual(mm.paused, false, 'src-mismatch: video still playing');
assert.strictEqual(mm.btnExists, true, 'src-mismatch: hover button self-installed');
console.log('src-mismatch ok');

// 2b) Request on a page with no prior install: installs itself and posts the matching video.
const si = runDom(selfInstallPage(), 'self-install');
assert.strictEqual(si.ok, true, si.error);
assert.strictEqual(si.installedBefore, false, 'self-install: not installed before');
assert.strictEqual(si.ret, true, 'self-install: request accepted');
assert.strictEqual(si.installed, true, 'self-install: install ran');
assert.strictEqual(si.btnExists, true, 'self-install: hover button created');
assert.strictEqual(si.pauseCalls, 0, 'self-install: pause never called');
assert.strictEqual(si.paused, false, 'self-install: video still playing');
const siOpen = si.sent.find((m) => m.cmd === 'pip_open');
assert(siOpen, 'self-install: pip_open posted');
assert.strictEqual(siOpen.src, si.src, 'self-install: src');
console.log('self-install ok');

// 3) Media PiP window player (ui/pip-player.html).
const p = playerPage();
const r = runDom(p.html, 'player');
assert.strictEqual(r.ok, true, r.error);
assert.strictEqual(r.videoExists, true, 'player: #pip-video exists');
assert.strictEqual(r.videoSrc, p.cfg.src, 'player: video src');
assert.strictEqual(r.backLabel, 'B', 'player: back label');
assert.strictEqual(r.closeLabel, 'C', 'player: close label');
assert(r.playSvgs && r.playSvgs.play && r.playSvgs.pause, 'player: play/pause svgs');
assert(r.sent.some((m) => m.cmd === 'pip_close'), 'player: close posts pip_close');
assert(r.sent.some((m) => m.cmd === 'pip_drag'), 'player: mousedown posts pip_drag');
console.log('player ok');

// 4) Live page attach/detach (__hlPipPageAttach / __hlPipPageDetach).
const pa = runDom(pageAttachPage(), 'page-attach');
assert.strictEqual(pa.ok, true, pa.error);
assert.strictEqual(pa.attached, true, 'page-attach: attached flag set');
assert.strictEqual(pa.ctAfterAttach, 12.5, 'page-attach: currentTime untouched (no seek)');
assert.strictEqual(pa.uiExists, true, 'page-attach: toolbar exists');
assert.strictEqual(pa.backExists, true, 'page-attach: back button');
assert.strictEqual(pa.closeExists, true, 'page-attach: close button');
assert.strictEqual(pa.barExists, true, 'page-attach: progress bar');
assert(pa.playSvgs && pa.playSvgs.play && pa.playSvgs.pause, 'page-attach: play/pause svgs');
assert.strictEqual(pa.backLabel, 'B', 'page-attach: back label');
assert.strictEqual(pa.closeLabel, 'C', 'page-attach: close label');
assert.strictEqual(pa.spVisibility, 'hidden', 'page-attach: sibling hidden');
assert.strictEqual(pa.videoPosition, 'fixed', 'page-attach: video pinned');
assert.strictEqual(pa.pauseCalls, 1, 'page-attach: play button pauses a playing video');
assert(Math.abs(pa.ctAfterSeek - 30) < 0.01, 'page-attach: seek to 50% = 30s, got ' + pa.ctAfterSeek);
assert.strictEqual(pa.attachedAfter, false, 'page-attach: detached flag cleared');
assert.strictEqual(pa.uiAfter, false, 'page-attach: toolbar removed');
assert.strictEqual(pa.styleAfter, false, 'page-attach: style removed');
assert.strictEqual(pa.spVisibilityAfter, pa.spBefore, 'page-attach: sibling visibility restored');
assert.notStrictEqual(pa.videoPositionAfter, 'fixed', 'page-attach: video unpinned');
assert.strictEqual(pa.hadStyleAfter, false, 'page-attach: video style attribute restored');
assert.strictEqual(pa.ctAfterDetach, pa.ctAfterSeek, 'page-attach: detach does not seek');
console.log('page-attach ok');

// 5) Trusted Types CSP + YouTube-like sibling overlay hover + stale blob src fallback.
function trustedTypesPage() {
  return '<!DOCTYPE html><html><head><meta charset="utf-8"><title>YouTube TT Test</title>' +
    '<style>html,body{margin:0}#yt-wrap{position:relative;width:640px;height:360px;transform:translateZ(0);overflow:hidden}' +
    '#v{width:640px;height:360px;display:block}#yt-overlay{position:absolute;inset:0;z-index:2}</style></head><body>' +
    '<div id="yt-wrap"><video id="v" src="https://example.test/yt.mp4"></video><div id="yt-overlay"></div></div>' +
    '<pre id="test-result"></pre>' +
    '<script>window.ipc = { postMessage(s) { (window.__sent = window.__sent || []).push(JSON.parse(s)); } };</script>' +
    '<script>' + pipJs + '</script>' +
    '<script>' +
    '(function(){' +
    'const out = { name: "trusted-types" };' +
    'try {' +
    '  const v = document.getElementById("v");' +
    '  const wrap = document.getElementById("yt-wrap");' +
    '  const overlay = document.getElementById("yt-overlay");' +
    '  Object.defineProperty(v, "videoWidth", { value: 640, configurable: true });' +
    '  Object.defineProperty(v, "videoHeight", { value: 360, configurable: true });' +
    '  Object.defineProperty(v, "readyState", { value: 4, configurable: true });' +
    '  Object.defineProperty(v, "paused", { value: false, configurable: true });' +
    '  Object.defineProperty(v, "ended", { value: false, configurable: true });' +
    '  window.__hlPipInstall({ label: "تصویر در تصویر" });' +
    '  const btn = document.getElementById("hl-pip-btn");' +
    '  out.btnExists = !!btn;' +
    '  out.btnHasSvg = !!(btn && btn.querySelector("svg"));' +
    '  overlay.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX: 200, clientY: 120 }));' +
    '  out.btnDisplayOverOverlay = btn ? btn.style.display : "";' +
    '  if (btn) btn.click();' +
    '  out.sent = window.__sent || [];' +
    '  window.__hlPipPageAttach({ labels: { back: "B", close: "C", play: "P", pause: "Q" }, src: "blob:https://www.youtube.com/stale" });' +
    '  out.attached = !!window.__hlPipAttached;' +
    '  out.uiExists = !!document.getElementById("hl-pip-ui");' +
    '  out.backExists = !!document.getElementById("pip-back");' +
    '  out.closeExists = !!document.getElementById("pip-close");' +
    '  const playBtn = document.getElementById("pip-play");' +
    '  out.playSvgs = playBtn ? { play: !!playBtn.querySelector("svg.i-play"), pause: !!playBtn.querySelector("svg.i-pause") } : null;' +
    '  out.activeAttr = v.getAttribute("data-hl-pip-active");' +
    '  out.ancAttr = wrap.getAttribute("data-hl-pip-anc");' +
    '  out.videoPosition = getComputedStyle(v).position;' +
    '  window.__hlPipPageDetach();' +
    '  out.uiAfter = !!document.getElementById("hl-pip-ui");' +
    '  out.styleAfter = !!document.getElementById("hl-pip-style");' +
    '  out.activeAttrAfter = v.getAttribute("data-hl-pip-active");' +
    '  out.ancAttrAfter = wrap.getAttribute("data-hl-pip-anc");' +
    '  out.ok = true;' +
    '} catch (e) { out.ok = false; out.error = String(e && e.stack || e); }' +
    'document.getElementById("test-result").textContent = JSON.stringify(out);' +
    '})();' +
    '</script></body></html>';
}

function runTrustedTypesTest() {
  return new Promise((resolve, reject) => {
    const html = trustedTypesPage();
    const srv = http.createServer((req, res) => {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Security-Policy': "require-trusted-types-for 'script'",
      });
      res.end(html);
    });
    srv.listen(0, '127.0.0.1', () => {
      const port = srv.address().port;
      cp.execFile(CHROME, [
        '--headless=new', '--no-sandbox', '--disable-gpu', '--no-proxy-server',
        '--virtual-time-budget=4000', '--dump-dom', `http://127.0.0.1:${port}/`,
      ], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 }, (err, stdout) => {
        srv.close();
        if (err) { reject(err); return; }
        const m = stdout.match(/<pre id="test-result"[^>]*>([\s\S]*?)<\/pre>/);
        if (!m) { reject(new Error('trusted-types: test-result missing from dumped DOM')); return; }
        const text = m[1]
          .replace(/&lt;/g, '<')
          .replace(/&gt;/g, '>')
          .replace(/&quot;/g, '"')
          .replace(/&#39;/g, "'")
          .replace(/&amp;/g, '&');
        resolve(JSON.parse(text));
      });
    });
  });
}

runTrustedTypesTest().then((tt) => {
  assert.strictEqual(tt.ok, true, tt.error);
  assert.strictEqual(tt.btnExists, true, 'tt: PiP button created');
  assert.strictEqual(tt.btnHasSvg, true, 'tt: PiP button contains svg');
  assert.strictEqual(tt.btnDisplayOverOverlay, 'flex', 'tt: PiP button shown when hovering sibling overlay');
  assert(tt.sent.some((m) => m.cmd === 'pip_open'), 'tt: click posts pip_open');
  assert.strictEqual(tt.attached, true, 'tt: attach falls back when stale blob src does not match');
  assert.strictEqual(tt.uiExists, true, 'tt: toolbar created');
  assert.strictEqual(tt.backExists, true, 'tt: back button exists');
  assert.strictEqual(tt.closeExists, true, 'tt: close button exists');
  assert(tt.playSvgs && tt.playSvgs.play && tt.playSvgs.pause, 'tt: play/pause svgs created');
  assert.strictEqual(tt.activeAttr, '1', 'tt: data-hl-pip-active set');
  assert.strictEqual(tt.ancAttr, '1', 'tt: data-hl-pip-anc set');
  assert.strictEqual(tt.videoPosition, 'fixed', 'tt: video pinned');
  assert.strictEqual(tt.uiAfter, false, 'tt: ui removed on detach');
  assert.strictEqual(tt.styleAfter, false, 'tt: style removed on detach');
  assert.strictEqual(tt.activeAttrAfter, null, 'tt: data-hl-pip-active removed on detach');
  assert.strictEqual(tt.ancAttrAfter, null, 'tt: data-hl-pip-anc removed on detach');
  console.log('trusted-types ok');
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('pip ok');
}).catch((err) => {
  fs.rmSync(tmp, { recursive: true, force: true });
  console.error(err);
  process.exit(1);
});
