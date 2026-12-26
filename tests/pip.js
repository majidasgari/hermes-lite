// Checks for the Picture-in-Picture helpers: `node tests/pip.js`
// Runs three tiny pages in headless Chrome and inspects the dumped DOM.
const fs = require('fs');
const os = require('os');
const path = require('path');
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
    '  out.restored = window.__hlPipRestore({ time: 42, play: false });' +
    '  out.ctAfterRestore = window.__ct;' +
    '  out.hlPipAfter = v.getAttribute("data-hl-pip");' +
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
    '<div><video id="v"></video><p>extra</p></div>' +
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
    '  let ct = 0;' +
    '  Object.defineProperty(v, "currentTime", { configurable: true, get() { return ct; }, set(x) { ct = x; } });' +
    '  let paused = false;' +
    '  Object.defineProperty(v, "paused", { configurable: true, get() { return paused; } });' +
    '  Object.defineProperty(v, "ended", { value: false, configurable: true });' +
    '  v.play = function () { paused = false; return Promise.resolve(); };' +
    '  v.pause = function () { paused = true; return Promise.resolve(); };' +
    '  window.__hlPipPageAttach({ time: 7, paused: false, rate: 1, volume: 1, muted: false, labels: { back: "B", close: "C", play: "P", pause: "Q" } });' +
    '  const p = document.querySelector("p");' +
    '  out.pVisibility = getComputedStyle(p).visibility;' +
    '  out.videoPosition = getComputedStyle(v).position;' +
    '  out.backExists = !!document.getElementById("pip-back");' +
    '  out.closeExists = !!document.getElementById("pip-close");' +
    '  out.currentTime = v.currentTime;' +
    '  v.dispatchEvent(new Event("timeupdate"));' +
    '  out.sent = window.__sent || [];' +
    '  out.ok = true;' +
    '} catch (e) { out.ok = false; out.error = String(e && e.stack || e); }' +
    'document.getElementById("test-result").textContent = JSON.stringify(out);' +
    '})();' +
    '</script></body></html>';
}

// 1) Overlay button on a web page (__hlPipInstall / __hlPipRequest / __hlPipRestore).
const o = runDom(overlayPage(), 'overlay');
assert.strictEqual(o.ok, true, o.error);
assert.strictEqual(o.btnExists, true, 'overlay: PiP button created');
assert.strictEqual(o.btnDisplay, 'flex', 'overlay: PiP button shown on hover');
assert.strictEqual(o.btnLabel, 'تصویر در تصویر', 'overlay: tooltip label');
const open = o.sent.find((m) => m.cmd === 'pip_open');
assert(open, 'overlay: pip_open posted');
assert.strictEqual(open.src, o.videoSrc, 'overlay: src');
assert.strictEqual(open.time, 12.5, 'overlay: time');
assert.strictEqual(open.paused, false, 'overlay: paused before pausing');
assert.strictEqual(open.vw, 640, 'overlay: vw');
assert.strictEqual(open.vh, 360, 'overlay: vh');
assert.strictEqual(open.page, o.page, 'overlay: page');
assert.strictEqual(open.title, 'Overlay Test', 'overlay: title');
assert.strictEqual(o.hlPip, '1', 'overlay: video marked data-hl-pip');
assert.strictEqual(o.pausedAfter, true, 'overlay: source paused');
assert.strictEqual(o.restored, true, 'overlay: restore found the marked video');
assert.strictEqual(o.ctAfterRestore, 42, 'overlay: restore seeked');
assert.strictEqual(o.hlPipAfter, null, 'overlay: data-hl-pip removed');
console.log('overlay ok');

// 2) Media PiP window player (ui/pip-player.html).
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

// 3) Page mode attach (__hlPipPageAttach).
const pa = runDom(pageAttachPage(), 'page-attach');
assert.strictEqual(pa.ok, true, pa.error);
assert.strictEqual(pa.pVisibility, 'hidden', 'page-attach: sibling hidden');
assert.strictEqual(pa.videoPosition, 'fixed', 'page-attach: video pinned');
assert.strictEqual(pa.backExists, true, 'page-attach: back button');
assert.strictEqual(pa.closeExists, true, 'page-attach: close button');
assert.strictEqual(pa.currentTime, 7, 'page-attach: seeked to cfg.time');
const pt = pa.sent.find((m) => m.cmd === 'pip_time');
assert(pt, 'page-attach: timeupdate posts pip_time');
assert.strictEqual(pt.time, 7, 'page-attach: pip_time time');
assert.strictEqual(pt.duration, 60, 'page-attach: pip_time duration');
assert.strictEqual(pt.paused, false, 'page-attach: pip_time paused');
console.log('page-attach ok');

fs.rmSync(tmp, { recursive: true, force: true });
console.log('pip ok');
