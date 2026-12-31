// Checks for the Picture-in-Picture helpers: `node tests/pip.js`
// Runs tiny pages in headless Chrome and inspects the dumped DOM.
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

const mockVideoSetup = `
function mockVideo(v, opts) {
  opts = opts || {};
  Object.defineProperty(v, "videoWidth", { value: opts.vw || 640, configurable: true });
  Object.defineProperty(v, "videoHeight", { value: opts.vh || 360, configurable: true });
  Object.defineProperty(v, "readyState", { value: opts.readyState || 4, configurable: true });
  let ct = opts.ct || 12.5;
  Object.defineProperty(v, "currentTime", { configurable: true, get() { return ct; }, set(x) { ct = x; } });
  Object.defineProperty(v, "duration", { value: opts.duration !== undefined ? opts.duration : 100, configurable: true });
  let paused = !!opts.paused;
  Object.defineProperty(v, "paused", { configurable: true, get() { return paused; } });
  Object.defineProperty(v, "ended", { value: false, configurable: true });
  v.__pauseCalls = 0;
  v.__playCalls = 0;
  v.pause = function () { v.__pauseCalls++; paused = true; v.dispatchEvent(new Event("pause")); };
  v.play = function () { v.__playCalls++; paused = false; v.dispatchEvent(new Event("play")); return Promise.resolve(); };
  v.captureStream = function () {
    if (opts.throwSecurityError) {
      const err = new Error("tainted");
      err.name = "SecurityError";
      throw err;
    }
    const stopped = [];
    const track = {
      readyState: "live",
      stop() { this.readyState = "ended"; stopped.push(this); },
      addEventListener() {},
    };
    const st = { getTracks() { return [track]; }, __track: track, __stopped: stopped };
    (window.__streams = window.__streams || []).push(st);
    return st;
  };
}
`;

function overlayPage() {
  return '<!DOCTYPE html><html><head><meta charset="utf-8"><title>Overlay Test</title></head><body>' +
    '<video id="v" src="https://example.test/movie.mp4"></video>' +
    '<pre id="test-result"></pre>' +
    '<script>window.ipc = { postMessage(s) { (window.__sent = window.__sent || []).push(JSON.parse(s)); } };</script>' +
    '<script>' + pipJs + '</script>' +
    '<script>' + mockVideoSetup +
    '(function(){' +
    'const out = { name: "overlay" };' +
    'try {' +
    '  const v = document.getElementById("v");' +
    '  mockVideo(v, { vw: 640, vh: 360, ct: 12.5, paused: false });' +
    '  window.__hlIpcNonce = "n-ov";' +
    '  window.__hlPipInstall({ label: "تصویر در تصویر" });' +
    '  v.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));' +
    '  const btn = document.getElementById("hl-pip-btn");' +
    '  out.btnExists = !!btn;' +
    '  out.btnDisplay = btn ? btn.style.display : "";' +
    '  out.btnLabel = btn ? btn.getAttribute("aria-label") : "";' +
    '  btn.click();' +
    '  out.sent = window.__sent || [];' +
    '  out.videoSrc = v.currentSrc || v.src || "";' +
    '  out.pausedAfter = v.paused;' +
    '  out.pauseCalls = v.__pauseCalls;' +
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
    '<script>' + mockVideoSetup +
    '(function(){' +
    'const out = { name: "src-mismatch" };' +
    'try {' +
    '  const v = document.getElementById("v");' +
    '  mockVideo(v, { paused: false });' +
    '  out.ret = window.__hlPipRequest({ src: "http://nope/x.mp4" });' +
    '  out.sent = window.__sent || [];' +
    '  out.pauseCalls = v.__pauseCalls;' +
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
    '<script>' + mockVideoSetup +
    '(function(){' +
    'const out = { name: "self-install" };' +
    'try {' +
    '  const v = document.getElementById("v");' +
    '  mockVideo(v, { paused: false });' +
    '  out.src = v.currentSrc || v.src;' +
    '  out.installedBefore = !!window.__hlPipInstalled;' +
    '  out.ret = window.__hlPipRequest({ src: out.src });' +
    '  out.installed = !!window.__hlPipInstalled;' +
    '  out.btnExists = !!document.getElementById("hl-pip-btn");' +
    '  out.sent = window.__sent || [];' +
    '  out.pauseCalls = v.__pauseCalls;' +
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

function mirrorPage() {
  return '<!DOCTYPE html><html><head><meta charset="utf-8"><title>Mirror Test</title>' +
    '<style>html{overflow-y:scroll}body{margin:0}#wrap{transform:translateZ(0)}#tall{height:2400px}</style></head><body>' +
    '<div id="wrap"><video id="v" src="blob:https://example.test/1234" controls style="width:320px"></video><span id="sp">extra</span></div>' +
    '<div id="tall">other content</div>' +
    '<iframe id="pop-frame" src="about:blank" style="width:480px;height:270px;border:0"></iframe>' +
    '<pre id="test-result"></pre>' +
    '<script>window.ipc = { postMessage(s) { (window.__sent = window.__sent || []).push(JSON.parse(s)); } };</script>' +
    '<script>' + pipJs + '</script>' +
    '<script>' + mockVideoSetup +
    '(function(){' +
    'const out = { name: "mirror" };' +
    'try {' +
    '  window.__hlIpcNonce = "n-mir";' +
    '  const v = document.getElementById("v");' +
    '  const sp = document.getElementById("sp");' +
    '  const wrap = document.getElementById("wrap");' +
    '  const frame = document.getElementById("pop-frame");' +
    '  const popWin = frame.contentWindow;' +
    '  let _so = null;' +
    '  Object.defineProperty(popWin.HTMLMediaElement.prototype, "srcObject", { configurable: true, get() { return _so; }, set(x) { _so = x; } });' +
    '  let popClosed = false;' +
    '  const origOpen = window.open;' +
    '  window.openCalls = [];' +
    '  window.open = function (url, name, feats) {' +
    '    window.openCalls.push({ url, name, feats });' +
    '    return {' +
    '      document: popWin.document,' +
    '      get closed() { return popClosed; },' +
    '      close() { popClosed = true; },' +
    '      addEventListener: popWin.addEventListener.bind(popWin),' +
    '      removeEventListener: popWin.removeEventListener.bind(popWin),' +
    '    };' +
    '  };' +
    '  mockVideo(v, { vw: 640, vh: 360, ct: 12.5, duration: 100, paused: false });' +
    '  window.scrollTo(0, 180);' +
    '  const htmlBefore = document.documentElement.getAttribute("style");' +
    '  const bodyBefore = document.body.getAttribute("style");' +
    '  const vStyleBefore = v.getAttribute("style");' +
    '  const vCtrlBefore = v.controls;' +
    '  const spVisBefore = getComputedStyle(sp).visibility;' +
    '  const wrapTrBefore = getComputedStyle(wrap).transform;' +
    '  const syBefore = window.scrollY;' +
    '  window.__hlPipInstall({ label: "PiP" });' +
    '  window.__hlPipRequest({ video: v });' +
    '  const opened = window.__hlPipMirrorOpen({ labels: { back: "B", close: "C", play: "P", pause: "Q" }, src: v.src, width: 480, height: 270 });' +
    '  const pdoc = popWin.document;' +
    '  const pv = pdoc.getElementById("pip-video");' +
    '  const ui = pdoc.getElementById("hl-pip-ui");' +
    '  out.opened = opened;' +
    '  out.openCalls = window.openCalls;' +
    '  out.attached = !!window.__hlPipAttached;' +
    '  out.popHasVideo = !!pv;' +
    '  out.popVideoMuted = pv ? pv.muted : null;' +
    '  out.popHasStream = !!(pv && pv.srcObject);' +
    '  out.popHasUi = !!ui;' +
    '  out.popHasBack = !!pdoc.getElementById("pip-back");' +
    '  out.popHasClose = !!pdoc.getElementById("pip-close");' +
    '  out.popHasPlay = !!pdoc.getElementById("pip-play");' +
    '  out.popHasBar = !!pdoc.getElementById("pip-bar");' +
    '  /* Source HTML page must be completely untouched! */' +
    '  out.htmlUntouched = document.documentElement.getAttribute("style") === htmlBefore;' +
    '  out.bodyUntouched = document.body.getAttribute("style") === bodyBefore;' +
    '  out.vStyleUntouched = v.getAttribute("style") === vStyleBefore;' +
    '  out.vCtrlUntouched = v.controls === vCtrlBefore;' +
    '  out.spUntouched = getComputedStyle(sp).visibility === spVisBefore;' +
    '  out.wrapUntouched = getComputedStyle(wrap).transform === wrapTrBefore;' +
    '  out.scrollUntouched = window.scrollY === syBefore;' +
    '  out.pauseCallsOnOpen = v.__pauseCalls;' +
    '  const ph = document.getElementById("hl-pip-placeholder");' +
    '  const phBack = document.getElementById("hl-pip-placeholder-back");' +
    '  out.phMountedByDefault = !!ph;' +
    '  out.phHasBack = !!phBack;' +
    '  out.phDisplayDefault = ph ? ph.style.display : "";' +
    '  if (phBack) phBack.click();' +
    '  window.__hlPipSetPlaceholder(false);' +
    '  out.phAfterDisable = !!document.getElementById("hl-pip-placeholder");' +
    '  window.__hlPipSetPlaceholder(true);' +
    '  out.phAfterReenable = !!document.getElementById("hl-pip-placeholder");' +
    '  /* Controls inside popup operate the source video and post IPC. */' +
    '  pdoc.getElementById("pip-play").click();' +
    '  out.pausedAfterPlayClick = v.paused;' +
    '  pdoc.getElementById("pip-play").click();' +
    '  out.pausedAfterResumeClick = v.paused;' +
    '  pdoc.dispatchEvent(new KeyboardEvent("keydown", { key: "m", bubbles: true }));' +
    '  out.mutedAfterM = v.muted;' +
    '  pdoc.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true }));' +
    '  out.pausedAfterSpace = v.paused;' +
    '  pdoc.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));' +
    '  pdoc.getElementById("pip-back").click();' +
    '  pdoc.getElementById("pip-close").click();' +
    '  pdoc.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));' +
    '  const pauseBeforeClose = v.__pauseCalls;' +
    '  window.__hlPipMirrorClose();' +
    '  out.phAfterClose = !!document.getElementById("hl-pip-placeholder");' +
    '  out.attachedAfterClose = !!window.__hlPipAttached;' +
    '  out.popClosedAfterClose = popClosed;' +
    '  out.pauseCallsDuringClose = v.__pauseCalls - pauseBeforeClose;' +
    '  out.activeStreamStopped = window.__streams[window.__streams.length - 1].__track.readyState === "ended";' +
    '  out.sent = window.__sent || [];' +
    '  window.open = origOpen;' +
    '  out.ok = true;' +
    '} catch (e) { out.ok = false; out.error = String(e && e.stack || e); }' +
    'document.getElementById("test-result").textContent = JSON.stringify(out);' +
    '})();' +
    '</script></body></html>';
}

function crossOriginFallbackPage() {
  return '<!DOCTYPE html><html><head><meta charset="utf-8"><title>Fallback Test</title></head><body>' +
    '<div id="keep">keep me</div>' +
    '<video id="v" src="https://cdn.other.test/movie.mp4"></video>' +
    '<pre id="test-result"></pre>' +
    '<script>window.ipc = { postMessage(s) { (window.__sent = window.__sent || []).push(JSON.parse(s)); } };</script>' +
    '<script>' + pipJs + '</script>' +
    '<script>' + mockVideoSetup +
    '(function(){' +
    'const out = { name: "cross-origin-fallback" };' +
    'try {' +
    '  const v = document.getElementById("v");' +
    '  mockVideo(v, { vw: 640, vh: 360, ct: 5.0, duration: 100, paused: false, throwSecurityError: true });' +
    '  window.__hlPipRequest({ video: v });' +
    '  out.sent = window.__sent || [];' +
    '  out.pausedOnFallback = v.paused;' +
    '  out.keepExists = !!document.getElementById("keep");' +
    '  out.ret = window.__hlPipReturn({ time: 42.5, play: true, src: v.src });' +
    '  out.ctAfterReturn = v.currentTime;' +
    '  out.pausedAfterReturn = v.paused;' +
    '  out.ok = true;' +
    '} catch (e) { out.ok = false; out.error = String(e && e.stack || e); }' +
    'document.getElementById("test-result").textContent = JSON.stringify(out);' +
    '})();' +
    '</script></body></html>';
}

function trustedTypesPage() {
  return '<!DOCTYPE html><html><head><meta charset="utf-8">' +
    '<meta http-equiv="Content-Security-Policy" content="require-trusted-types-for \'script\'">' +
    '<title>Trusted Types Test</title></head><body>' +
    '<video id="v" src="blob:https://www.youtube.com/abc"></video>' +
    '<iframe id="pop-frame" src="about:blank"></iframe>' +
    '<pre id="test-result"></pre>' +
    '<script>window.ipc = { postMessage(s) { (window.__sent = window.__sent || []).push(JSON.parse(s)); } };</script>' +
    '<script>' + pipJs + '</script>' +
    '<script>' + mockVideoSetup +
    '(function(){' +
    'const out = { name: "trusted-types" };' +
    'try {' +
    '  const v = document.getElementById("v");' +
    '  const frame = document.getElementById("pop-frame");' +
    '  const popWin = frame.contentWindow;' +
    '  let _so = null;' +
    '  Object.defineProperty(popWin.HTMLMediaElement.prototype, "srcObject", { configurable: true, get() { return _so; }, set(x) { _so = x; } });' +
    '  window.open = function () {' +
    '    return {' +
    '      document: popWin.document, closed: false, close() {},' +
    '      addEventListener: popWin.addEventListener.bind(popWin),' +
    '      removeEventListener: popWin.removeEventListener.bind(popWin),' +
    '    };' +
    '  };' +
    '  mockVideo(v, { vw: 640, vh: 360, paused: false });' +
    '  window.__hlPipInstall({ label: "PiP" });' +
    '  const opened = window.__hlPipMirrorOpen({ labels: { back: "B", close: "C", play: "P", pause: "Q" }, src: v.src, width: 480, height: 270 });' +
    '  out.opened = opened;' +
    '  out.popHasUi = !!popWin.document.getElementById("hl-pip-ui");' +
    '  out.popHasVideo = !!popWin.document.getElementById("pip-video");' +
    '  out.phMountedUnderTT = !!document.getElementById("hl-pip-placeholder");' +
    '  window.__hlPipMirrorClose();' +
    '  out.phRemovedUnderTT = !document.getElementById("hl-pip-placeholder");' +
    '  out.ok = true;' +
    '} catch (e) { out.ok = false; out.error = String(e && e.stack || e); }' +
    'document.getElementById("test-result").textContent = JSON.stringify(out);' +
    '})();' +
    '</script></body></html>';
}

try {
  // 1) Overlay button
  const ov = runDom(overlayPage(), 'overlay');
  assert(ov.ok, 'overlay threw: ' + ov.error);
  assert.strictEqual(ov.btnExists, true);
  assert.strictEqual(ov.btnDisplay, 'flex');
  assert.strictEqual(ov.btnLabel, 'تصویر در تصویر');
  assert.strictEqual(ov.sent.length, 1);
  assert.strictEqual(ov.sent[0].cmd, 'pip_open');
  assert.strictEqual(ov.sent[0].canCapture, true);
  assert.strictEqual(ov.sent[0].nonce, 'n-ov');
  assert.strictEqual(ov.pauseCalls, 0);
  assert.strictEqual(ov.pausedAfter, false);
  console.log('overlay ok');

  // 2) Src mismatch
  const mm = runDom(mismatchPage(), 'src-mismatch');
  assert(mm.ok, 'src-mismatch threw: ' + mm.error);
  assert.strictEqual(mm.ret, false);
  assert.strictEqual(mm.sent.length, 0);
  assert.strictEqual(mm.pauseCalls, 0);
  assert.strictEqual(mm.installed, true);
  console.log('src-mismatch ok');

  // 3) Self install
  const si = runDom(selfInstallPage(), 'self-install');
  assert(si.ok, 'self-install threw: ' + si.error);
  assert.strictEqual(si.installedBefore, false);
  assert.strictEqual(si.ret, true);
  assert.strictEqual(si.installed, true);
  assert.strictEqual(si.sent.length, 1);
  assert.strictEqual(si.sent[0].cmd, 'pip_open');
  assert.strictEqual(si.pauseCalls, 0);
  console.log('self-install ok');

  // 4) Standalone player
  const pl = playerPage();
  const pr = runDom(pl.html, 'player');
  assert(pr.ok, 'player threw: ' + pr.error);
  assert.strictEqual(pr.videoExists, true);
  assert.strictEqual(pr.videoSrc, pl.cfg.src);
  assert.strictEqual(pr.backLabel, 'B');
  assert.strictEqual(pr.closeLabel, 'C');
  assert.deepStrictEqual(pr.playSvgs, { play: true, pause: true });
  assert.strictEqual(pr.sent[0].cmd, 'pip_close');
  assert.strictEqual(pr.sent[1].cmd, 'pip_drag');
  console.log('player ok');

  // 5) Live mirror (source page 100% untouched + empty window.open name + controls + cleanup)
  const mr = runDom(mirrorPage(), 'mirror');
  assert(mr.ok, 'mirror threw: ' + mr.error);
  assert.strictEqual(mr.opened, true);
  assert.strictEqual(mr.openCalls[0].url, 'about:blank');
  assert.strictEqual(mr.openCalls[0].name, '');
  assert.strictEqual(mr.attached, true);
  assert.strictEqual(mr.popHasVideo, true);
  assert.strictEqual(mr.popVideoMuted, true);
  assert.strictEqual(mr.popHasStream, true);
  assert.strictEqual(mr.popHasUi, true);
  assert.strictEqual(mr.popHasBack, true);
  assert.strictEqual(mr.popHasClose, true);
  assert.strictEqual(mr.popHasPlay, true);
  assert.strictEqual(mr.popHasBar, true);
  assert.strictEqual(mr.htmlUntouched, true, 'source html style untouched');
  assert.strictEqual(mr.bodyUntouched, true, 'source body style untouched');
  assert.strictEqual(mr.vStyleUntouched, true, 'source video style untouched');
  assert.strictEqual(mr.vCtrlUntouched, true, 'source video controls untouched');
  assert.strictEqual(mr.spUntouched, true, 'source sibling untouched');
  assert.strictEqual(mr.wrapUntouched, true, 'source ancestor untouched');
  assert.strictEqual(mr.scrollUntouched, true, 'source scrollY untouched');
  assert.strictEqual(mr.pauseCallsOnOpen, 0, 'source video not paused on open');
  assert.strictEqual(mr.phMountedByDefault, true, 'dark placeholder mounted by default');
  assert.strictEqual(mr.phHasBack, true, 'dark placeholder has back button');
  assert.strictEqual(mr.phAfterDisable, false, 'live toggle off removes placeholder');
  assert.strictEqual(mr.phAfterReenable, true, 'live toggle on restores placeholder');
  assert.strictEqual(mr.phAfterClose, false, 'close removes placeholder');
  assert.strictEqual(mr.pausedAfterPlayClick, true);
  assert.strictEqual(mr.pausedAfterResumeClick, false);
  assert.strictEqual(mr.mutedAfterM, true);
  assert.strictEqual(mr.pausedAfterSpace, true);
  assert.strictEqual(mr.attachedAfterClose, false);
  assert.strictEqual(mr.popClosedAfterClose, true);
  assert.strictEqual(mr.pauseCallsDuringClose, 0);
  assert.strictEqual(mr.activeStreamStopped, true);
  const cmds = mr.sent.map((x) => x.cmd);
  assert(cmds.includes('pip_back'), 'pip_back sent');
  assert(cmds.includes('pip_close'), 'pip_close sent');
  assert(cmds.includes('pip_drag'), 'pip_drag sent');
  assert(mr.sent.every((x) => x.nonce === 'n-mir'), 'all IPC messages include nonce');
  console.log('mirror ok');

  // 6) Cross-origin fallback
  const fb = runDom(crossOriginFallbackPage(), 'cross-origin-fallback');
  assert(fb.ok, 'cross-origin-fallback threw: ' + fb.error);
  assert.strictEqual(fb.sent[0].cmd, 'pip_open');
  assert.strictEqual(fb.sent[0].canCapture, false);
  assert.strictEqual(fb.pausedOnFallback, true);
  assert.strictEqual(fb.keepExists, true);
  assert.strictEqual(fb.ret, true);
  assert.strictEqual(fb.ctAfterReturn, 42.5);
  assert.strictEqual(fb.pausedAfterReturn, false);
  console.log('cross-origin-fallback ok');

  // 7) Trusted Types CSP
  const tt = runDom(trustedTypesPage(), 'trusted-types');
  assert(tt.ok, 'trusted-types threw: ' + tt.error);
  assert.strictEqual(tt.opened, true);
  assert.strictEqual(tt.popHasUi, true);
  assert.strictEqual(tt.popHasVideo, true);
  assert.strictEqual(tt.phMountedUnderTT, true, 'placeholder works under Trusted Types');
  assert.strictEqual(tt.phRemovedUnderTT, true, 'placeholder removed under Trusted Types');
  console.log('trusted-types ok');

  console.log('pip ok');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
