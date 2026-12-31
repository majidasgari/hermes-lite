// Real-engine test for the live captureStream() PiP mirror contract on Qt WebEngine.
//
//   node tests/pip-qt.js
//
// Compiles tests/pip-qt-probe.cpp against the system Qt6 WebEngine and runs it under
// xvfb-run + QT_QUICK_BACKEND=software with an isolated HOME.
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');
const assert = require('assert');

const root = path.join(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hl-pip-qt-'));
const home = path.join(tmp, 'home');
const runtime = path.join(tmp, 'run');
fs.mkdirSync(home, { recursive: true });
fs.mkdirSync(runtime, { recursive: true, mode: 0o700 });

// Generate a colorful testsrc2 H.264 clip so pixel verification proves real video renders.
let hasVideo = false;
if (cp.spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status === 0) {
  const gen = cp.spawnSync('ffmpeg', [
    '-y', '-hide_banner', '-loglevel', 'error',
    '-f', 'lavfi', '-i', 'testsrc2=duration=30:size=640x360:rate=30',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
    path.join(tmp, 'test.mp4'),
  ], { stdio: 'ignore' });
  hasVideo = gen.status === 0 && fs.existsSync(path.join(tmp, 'test.mp4'));
}

const page = `<!doctype html>
<html><head><meta charset="utf-8"><title>PiP Qt Engine Test</title>
<style>
  html { overflow-y: scroll; }
  body { margin: 0; overflow-y: scroll; background: #fff; }
  #host { display: block; width: 640px; height: 360px; transform: translateY(0); overflow: hidden; }
  #tall { height: 3000px; background: linear-gradient(#eef2ff, #fff); }
</style></head>
<body>
<div id="keep">OTHER HTML CONTENT</div>
<div id="host"></div>
<div id="tall">long page content</div>
<script>
  window.__docId = String(Math.random());
  const host = document.getElementById('host');
  const sr = host.attachShadow({ mode: 'open' });
  sr.innerHTML = '<style>#w{transform:translateZ(0);width:640px;height:360px;overflow:hidden}' +
    '#v{width:640px;height:360px;display:block;background:#000}</style>' +
    '<div id="w"><video id="v" src="test.mp4" autoplay muted loop playsinline controls></video>' +
    '<span id="sib">sibling</span></div>';
  const v = sr.querySelector('#v');
  window.__host = host;
  window.__wrap = sr.querySelector('#w');
  window.__sib = sr.querySelector('#sib');
  window.__v = v;
  window.__loadstarts = 0;
  window.__emptied = 0;
  document.documentElement.setAttribute('data-doc-id', window.__docId);
  document.documentElement.setAttribute('data-ls', '0');
  document.documentElement.setAttribute('data-em', '0');
  v.addEventListener('loadstart', () => { window.__loadstarts++; document.documentElement.setAttribute('data-ls', String(window.__loadstarts)); });
  v.addEventListener('emptied', () => { window.__emptied++; document.documentElement.setAttribute('data-em', String(window.__emptied)); });
  window.ipc = { postMessage(s) { (window.__sent = window.__sent || []).push(s); } };
</script>
</body></html>`;
const pagePath = path.join(tmp, 'page.html');
fs.writeFileSync(pagePath, page);

const probe = path.join(tmp, 'pip-qt-probe');
const cpp = path.join(root, 'tests', 'pip-qt-probe.cpp');
const pc = cp.spawnSync('pkg-config', ['--cflags', '--libs', 'Qt6WebEngineWidgets', 'Qt6Widgets', 'Qt6Network'], { encoding: 'utf8' });
if (pc.status !== 0) {
  fs.rmSync(tmp, { recursive: true, force: true });
  console.error('pkg-config Qt6WebEngineWidgets/Qt6Widgets/Qt6Network not found: ' + (pc.stderr || ''));
  process.exit(1);
}
const flags = pc.stdout.trim().split(/\s+/).filter(Boolean);
try {
  cp.execFileSync('g++', ['-std=c++20', '-fPIC', '-O1', '-o', probe, cpp, ...flags], { stdio: 'inherit' });
} catch (e) {
  fs.rmSync(tmp, { recursive: true, force: true });
  console.error('failed to compile tests/pip-qt-probe.cpp');
  process.exit(1);
}

const env = {
  ...process.env,
  HOME: home,
  XDG_RUNTIME_DIR: runtime,
  QT_QPA_PLATFORM: 'xcb',
  QT_QUICK_BACKEND: 'software',
  QTWEBENGINE_CHROMIUM_FLAGS: '--disable-gpu --no-sandbox --autoplay-policy=no-user-gesture-required',
  QTWEBENGINE_DISABLE_SANDBOX: '1',
};
const pipPath = path.join(root, 'ui', 'pip.js');
let cmd = probe;
let args = [pipPath, pagePath];
const xvfb = fs.existsSync('/usr/bin/xvfb-run') ? '/usr/bin/xvfb-run' : null;
if (xvfb) {
  cmd = xvfb;
  args = ['-a', '-s', '-screen 0 1280x900x24', probe, pipPath, pagePath];
}
const run = cp.spawnSync(cmd, args, { encoding: 'utf8', env, timeout: 90000, maxBuffer: 64 * 1024 * 1024 });
fs.rmSync(tmp, { recursive: true, force: true });
if (run.error) {
  console.error('failed to run pip-qt-probe: ' + run.error.message);
  process.exit(1);
}
const out = run.stdout || '';
const err = run.stderr || '';
const line = out.split('\n').find((l) => l.startsWith('PIP_QT_RESULT '));
if (!line) {
  console.error('PIP_QT_RESULT missing (exit ' + run.status + ')');
  if (err) console.error(err.split('\n').slice(-20).join('\n'));
  process.exit(1);
}
const r = JSON.parse(line.slice('PIP_QT_RESULT '.length));

function near(a, b, eps = 2.0) { return Math.abs(a - b) <= eps; }

try {
  assert.strictEqual(r.srcAfterOpen.attached, true, 'mirror attached');
  assert.strictEqual(r.pipAfterOpen.hasVideo, true, 'pip has video element');
  assert.strictEqual(r.pipAfterOpen.hasStream, true, 'pip has captureStream srcObject');
  assert.strictEqual(r.pipAfterOpen.hasUi, true, 'pip has toolbar');
  assert(near(r.pipAfterOpen.rect.x, 0) && near(r.pipAfterOpen.rect.y, 0), 'pip video at origin');
  assert(near(r.pipAfterOpen.rect.w, 480) && near(r.pipAfterOpen.rect.h, 270), 'pip video fills 480x270');
  assert.strictEqual(r.pipAfterOpen.sx, 0);
  assert.strictEqual(r.pipAfterOpen.sy, 0);

  // Resized PiP window keeps filling viewport with zero scrollbars.
  assert(near(r.pipAfterResize.rect.w, 420) && near(r.pipAfterResize.rect.h, 300), 'pip video fills resized 420x300');
  assert.strictEqual(r.pipAfterResize.sx, 0);
  assert.strictEqual(r.pipAfterResize.sy, 0);

  // Source HTML page is 100% untouched!
  assert.strictEqual(r.srcAfterOpen.docId, r.pre.docId, 'same document');
  assert.strictEqual(r.srcAfterOpen.keepText, 'OTHER HTML CONTENT', 'other HTML content untouched');
  assert.strictEqual(r.srcAfterOpen.htmlStyle, r.pre.htmlStyle, 'html style untouched');
  assert.strictEqual(r.srcAfterOpen.bodyStyle, r.pre.bodyStyle, 'body style untouched');
  assert.strictEqual(r.srcAfterOpen.sibVis, r.pre.sibVis, 'sibling visibility untouched');
  assert.strictEqual(r.srcAfterOpen.hostTransform, r.pre.hostTransform, 'host transform untouched');
  assert.strictEqual(r.srcAfterOpen.wrapTransform, r.pre.wrapTransform, 'shadow wrapper transform untouched');
  assert.strictEqual(r.srcAfterOpen.controls, r.pre.controls, 'native controls untouched');
  assert.strictEqual(r.srcAfterOpen.sy, r.pre.sy, 'source scrollY untouched');
  assert.strictEqual(r.srcAfterOpen.phExists, true, 'dark placeholder mounted by default');
  assert.strictEqual(r.srcAfterOpen.phDisplay, 'flex', 'dark placeholder visible over video');
  assert.strictEqual(r.srcAfterScroll.sy, 1800, 'source page stays scrollable while PiP is open');
  assert.strictEqual(r.srcAfterScroll.phDisplay, 'none', 'placeholder hides when video scrolls off-screen');
  assert.strictEqual(r.srcPhOff.phExists, false, 'live toggle off removes placeholder');
  assert.strictEqual(r.srcAfterClose.phExists, false, 'close removes placeholder');

  // Zero reloads during PiP.
  assert.strictEqual(r.srcAfterOpen.loadstarts, r.pre.loadstarts, 'no loadstart on open');
  assert.strictEqual(r.srcAfterOpen.emptied, r.pre.emptied, 'no emptied on open');
  assert.strictEqual(r.srcAfterClose.loadstarts, r.pre.loadstarts, 'no loadstart on close');
  assert.strictEqual(r.srcAfterClose.emptied, r.pre.emptied, 'no emptied on close');

  // Controls toggle source video play/pause.
  assert.strictEqual(r.srcPaused.paused, true, 'toolbar play button paused source video');
  assert.strictEqual(r.srcResumed.paused, false, 'toolbar play button resumed source video');
  assert.strictEqual(r.srcAfterClose.attached, false, 'mirror closed cleanly');

  if (hasVideo && r.pre.ready >= 2 && r.pre.vw > 0) {
    assert(r.pxVis > 500, 'PiP window renders real colorful video pixels (got ' + r.pxVis + ')');
    assert(r.pxBg > 500, 'PiP window keeps rendering video pixels in background tab (got ' + r.pxBg + ')');
    assert(r.srcBg2.frames > r.srcBg1.frames, 'PiP frames advance in background tab (' + r.srcBg1.frames + ' -> ' + r.srcBg2.frames + ')');
    assert(r.srcAfterClose.time > r.pre.time, 'currentTime advanced across PiP');
  }

  console.log('pip-qt ok');
  console.log('  colorfulPx: visible=' + r.pxVis + ' background=' + r.pxBg);
  console.log('  frames: open=' + r.srcAfterOpen.frames + ' bg1=' + r.srcBg1.frames + ' bg2=' + r.srcBg2.frames);
  console.log('  source scrollY: pre=' + r.pre.sy + ' afterOpen=' + r.srcAfterOpen.sy + ' afterScroll=' + r.srcAfterScroll.sy);
  console.log('  time: pre=' + r.pre.time.toFixed(2) + ' close=' + r.srcAfterClose.time.toFixed(2));
} catch (e) {
  console.error('pip-qt failed: ' + e.message);
  console.error('probe result: ' + JSON.stringify(r));
  if (err) console.error(err.split('\n').slice(-12).join('\n'));
  process.exit(1);
}
