// Real-engine test for the PiP page-attach contract on Qt WebEngine.
//
//   node tests/pip-qt.js
//
// Compiles tests/pip-qt-probe.cpp against the system Qt6 WebEngine and runs it under
// xvfb-run with an isolated HOME. Unlike tests/pip.js (headless Chrome), this exercises the
// actual engine used by Hermes Browser: a video inside an open shadow root with transformed
// ancestors and a scrolling document, then programmatic/wheel/keyboard scroll attempts, a
// resize, reparenting the live QWebEngineView into a second top-level window, and Detach.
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

// A real H.264 clip when ffmpeg is available so playback continuity is also exercised.
let hasVideo = false;
if (cp.spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status === 0) {
  const gen = cp.spawnSync('ffmpeg', [
    '-y', '-hide_banner', '-loglevel', 'error',
    '-f', 'lavfi', '-i', 'testsrc=duration=60:size=640x360:rate=30',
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
  window.__v0 = v;
  window.__loadstarts = 0;
  window.__emptied = 0;
  v.addEventListener('loadstart', () => { window.__loadstarts++; });
  v.addEventListener('emptied', () => { window.__emptied++; });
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
if (r.missing) {
  console.error('probe lost the page/video: ' + JSON.stringify(r));
  process.exit(1);
}
function near(a, b, eps = 1.0) { return Math.abs(a - b) <= eps; }
function assertFill(m, label) {
  assert(m && m.rect, label + ': metrics missing');
  assert(near(m.rect.x, 0), label + ': video x=' + m.rect.x);
  assert(near(m.rect.y, 0), label + ': video y=' + m.rect.y);
  assert(near(m.rect.w, m.iw), label + ': video width ' + m.rect.w + ' != viewport ' + m.iw);
  assert(near(m.rect.h, m.ih), label + ': video height ' + m.rect.h + ' != viewport ' + m.ih);
  assert.strictEqual(m.sx, 0, label + ': scrollX');
  assert.strictEqual(m.sy, 0, label + ': scrollY');
  assert.strictEqual(m.dt, 0, label + ': documentElement.scrollTop');
  assert.strictEqual(m.bt, 0, label + ': body.scrollTop');
  assert.strictEqual(m.vPos, 'fixed', label + ': video position');
  assert.strictEqual(m.htmlO, 'hidden', label + ': html overflow');
  assert.strictEqual(m.bodyO, 'hidden', label + ': body overflow');
  assert.strictEqual(m.wrapTransform, 'none', label + ': shadow wrapper transform neutralized');
  assert.strictEqual(m.hostTransform, 'none', label + ': host transform neutralized');
  assert.strictEqual(m.sibVis, 'hidden', label + ': shadow sibling hidden');
  assert.strictEqual(m.sibOpacity, '0', label + ': shadow sibling transparent');
  assert.strictEqual(m.controls, false, label + ': native controls hidden');
  assert.strictEqual(m.attached, true, label + ': still attached');
  assert.strictEqual(m.ui, true, label + ': toolbar preset');
  assert.strictEqual(m.sameVideo, true, label + ': video element not cloned');
}

let failed = null;
try {
  assert(r.attached === true, 'attach did not become active');
  assert.strictEqual(r.pre.sy > 0, true, 'page was not pre-scrolled');
  assertFill(r.afterAttach, 'afterAttach');
  // Scroll attempts must not move the page or the video.
  for (const k of ['afterScrollJs', 'afterWheel', 'afterKey']) {
    assertFill(r[k], k);
    assert.deepStrictEqual(r[k].rect, r.afterAttach.rect, k + ': video rect moved');
  }
  // Resize keeps filling the viewport.
  assertFill(r.afterResize, 'afterResize');
  assert(r.afterResize.ih > 0 && r.afterResize.iw > 0, 'resize metrics');
  // Reparenting the live view into a second window keeps the same page and fills it.
  assertFill(r.afterReparent, 'afterReparent');
  assert(near(r.afterReparent.iw, 480), 'reparented viewport width ' + r.afterReparent.iw);
  assert(near(r.afterReparent.ih, 270), 'reparented viewport height ' + r.afterReparent.ih);
  assertFill(r.afterReparentResize, 'afterReparentResize');
  assert(near(r.afterReparentResize.iw, 420), 'resized PiP viewport width ' + r.afterReparentResize.iw);
  assert(near(r.afterReparentResize.ih, 300), 'resized PiP viewport height ' + r.afterReparentResize.ih);
  // Detach restores the exact pre-attach appearance and scroll position.
  const d = r.afterDetach;
  assert.strictEqual(d.attached, false, 'detach: attached flag');
  assert.strictEqual(d.ui, false, 'detach: toolbar removed');
  assert.strictEqual(d.styleTag, false, 'detach: injected style removed');
  assert.strictEqual(d.vPos, 'static', 'detach: video position restored');
  assert.strictEqual(d.vStyle, null, 'detach: video style restored');
  assert.strictEqual(d.htmlStyle, null, 'detach: html style restored');
  assert.strictEqual(d.bodyStyle, null, 'detach: body style restored');
  assert.strictEqual(d.wrapStyle, null, 'detach: shadow wrapper style restored');
  assert.strictEqual(d.hostStyle, null, 'detach: host style restored');
  assert.strictEqual(d.wrapTransform, r.pre.wrapTransform, 'detach: shadow wrapper transform restored');
  assert.strictEqual(d.hostTransform, r.pre.hostTransform, 'detach: host transform restored');
  assert.strictEqual(d.sibVis, r.pre.sibVis, 'detach: shadow sibling restored');
  assert.strictEqual(d.controls, r.pre.controls, 'detach: native controls restored');
  assert.strictEqual(d.sy, r.pre.sy, 'detach: previous scrollY restored');
  assert.strictEqual(d.sx, 0, 'detach: scrollX stays 0');
  assert.strictEqual(d.docId, r.pre.docId, 'detach: page was not reloaded');
  assert.strictEqual(d.sameVideo, true, 'detach: same video element');
  assert.strictEqual(d.activeAttr, null, 'detach: data-hl-pip-active removed');
  assert.strictEqual(d.wrapAnc, null, 'detach: data-hl-pip-anc removed from shadow wrapper');
  assert.strictEqual(d.hostAnc, null, 'detach: data-hl-pip-anc removed from host');
  assert.strictEqual(d.ancCount, 0, 'detach: no data-hl-pip-anc left');
  assert.strictEqual(d.loadstarts, r.pre.loadstarts, 'no new loadstart during PiP');
  assert.strictEqual(d.emptied, r.pre.emptied, 'no new emptied during PiP');
  assert.strictEqual(r.afterAttach.loadstarts, r.pre.loadstarts, 'attach: no loadstart');
  assert.strictEqual(r.afterAttach.emptied, r.pre.emptied, 'attach: no emptied');
  if (hasVideo && r.pre.ready >= 2 && r.pre.vw > 0) {
    assert.strictEqual(r.pre.paused, false, 'video was playing before PiP');
    assert.strictEqual(r.afterAttach.paused, false, 'video kept playing in PiP');
    assert(r.afterAttach.time >= r.pre.time, 'attach did not reset currentTime');
    assert(r.afterReparent.time >= r.afterAttach.time, 'currentTime advanced after reparent');
    assert(r.afterDetach.time > r.pre.time, 'currentTime advanced across PiP');
    assert(r.afterDetach.paused === false || r.afterDetach.time > 0, 'video still alive after detach');
  }
  // Once Detach's restore timers are over the page must be scrollable again.
  const ds = r.afterDetachScroll;
  assert.strictEqual(ds.sy, 320, 'detach: scrollTo works again after detach');
  assert.strictEqual(ds.sx, 0, 'detach: scrollX stays 0 after detach');
  // A navigation/reload in the live view creates a fresh document with no attach state;
  // the load-finished handler must run attach again (mirrored here by re-running attach).
  const rb = r.afterReloadBeforeAttach;
  assert.notStrictEqual(rb.docId, r.pre.docId, 'reload: document changed');
  assert.strictEqual(rb.attached, false, 'reload: fresh document starts unattached');
  assert.strictEqual(rb.ui, false, 'reload: toolbar absent before reattach');
  assert.strictEqual(rb.sy, 0, 'reload: fresh document at top');
  const rr = r.afterReloadReattach;
  assertFill(rr, 'afterReloadReattach');
  assert.strictEqual(rr.styleTag, true, 'reload: injected style present after reattach');
  console.log('pip-qt ok');
  console.log('  attached=' + r.attached + ' viewport=' + r.afterAttach.iw + 'x' + r.afterAttach.ih +
    ' rect=' + JSON.stringify(r.afterAttach.rect));
  console.log('  scroll attempts: js/wheel/key scrollY=' +
    [r.afterScrollJs.sy, r.afterWheel.sy, r.afterKey.sy].join('/') +
    ' rect=' + JSON.stringify(r.afterScrollJs.rect));
    console.log('  reparent=' + r.afterReparent.iw + 'x' + r.afterReparent.ih +
      ' resized=' + r.afterReparentResize.iw + 'x' + r.afterReparentResize.ih +
      ' detach scrollY=' + r.afterDetach.sy + ' videoStyle=' + r.afterDetach.vStyle +
      ' htmlStyle=' + r.afterDetach.htmlStyle + ' controls=' + r.afterDetach.controls);
    console.log('  after detach scrollY=' + ds.sy + ' reload docChanged=' + (rb.docId !== r.pre.docId) +
      ' reattach viewport=' + rr.iw + 'x' + rr.ih + ' ui=' + rr.ui);
  if (hasVideo) {
    console.log('  playback time: pre=' + r.pre.time.toFixed(2) + ' attach=' + r.afterAttach.time.toFixed(2) +
      ' reparent=' + r.afterReparent.time.toFixed(2) + ' detach=' + r.afterDetach.time.toFixed(2));
  }
} catch (e) {
  failed = e;
}
if (failed) {
  console.error('pip-qt failed: ' + failed.message);
  console.error('probe result: ' + JSON.stringify(r));
  if (err) console.error(err.split('\n').slice(-12).join('\n'));
  process.exit(1);
}
