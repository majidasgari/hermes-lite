// Real-engine acceptance test for screen sharing (getDisplayMedia) in Hermes Browser.
//
//   node tests/screen-share-qt.js
//
// Compiles tests/screen-share-qt-probe.cpp against the app's own static Qt shim library and
// runs it under xvfb-run with an isolated HOME. The page is served over http://127.0.0.1
// (a secure context) so getDisplayMedia is allowed. Three scenarios exercise the real
// QtWebEngine signal order: accept (pick a screen in the native dialog), reject (cancel the
// dialog), deny (no dialog, HqDeskReq cancelled directly like a saved browser.db denial),
// and parent_close (the parent window is destroyed while the picker is open).
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const cp = require('child_process');
const assert = require('assert');

const root = path.join(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hl-screen-share-qt-'));
const home = path.join(tmp, 'home');
const runtime = path.join(tmp, 'run');
fs.mkdirSync(home, { recursive: true });
fs.mkdirSync(runtime, { recursive: true, mode: 0o700 });

function latestQtLib() {
  const buildRoot = path.join(root, 'target', 'release', 'build');
  let dirs = [];
  try {
    dirs = fs.readdirSync(buildRoot).filter((d) => d.startsWith('hermes-lite-'));
  } catch (_) {
    dirs = [];
  }
  let best = null;
  for (const d of dirs) {
    const lib = path.join(buildRoot, d, 'out', 'qt-build', 'libhermes_qt.a');
    try {
      const st = fs.statSync(lib);
      if (!best || st.mtimeMs > best.mtimeMs) best = { lib, mtimeMs: st.mtimeMs };
    } catch (_) {}
  }
  return best ? best.lib : null;
}

const page = `<!doctype html>
<html><head><meta charset="utf-8"><title>Screen Share Qt Test</title>
<style>
  body { margin: 0; font-family: sans-serif; }
  #b { position: absolute; left: 40px; top: 40px; width: 240px; height: 80px; font-size: 20px; }
  #out { position: absolute; left: 40px; top: 150px; white-space: pre-wrap; font-size: 16px; }
</style></head>
<body>
<button id="b">Share screen</button>
<div id="out"></div>
<script>
  const out = document.getElementById('out');
  document.getElementById('b').addEventListener('click', async () => {
    try {
      const s = await navigator.mediaDevices.getDisplayMedia({ video: true });
      const t = s.getVideoTracks()[0];
      const st = t.getSettings();
      out.textContent = 'OK ' + st.width + 'x' + st.height + ' ' + (st.displaySurface || '') + ' ' + t.label;
      document.title = 'OK';
    } catch (e) {
      out.textContent = 'ERR ' + e.name + ': ' + e.message;
      document.title = 'ERR';
    }
  });
</script>
</body></html>`;

function runProbe(probe, scenario, url, env) {
  return new Promise((resolve) => {
    const xvfb = fs.existsSync('/usr/bin/xvfb-run') ? '/usr/bin/xvfb-run' : null;
    let cmd = probe;
    let args = [scenario, url];
    if (xvfb) {
      cmd = xvfb;
      args = ['-a', '-s', '-screen 0 1280x900x24', probe, scenario, url];
    }
    const child = cp.spawn(cmd, args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch (_) {}
    }, 90000);
    child.on('close', (status, signal) => {
      clearTimeout(timer);
      resolve({ status, signal, stdout, stderr });
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ status: null, stdout, stderr: stderr + '\n' + err.message });
    });
  });
}

async function main() {
  const lib = latestQtLib();
  if (!lib) {
    console.error('libhermes_qt.a not found under target/release/build/hermes-lite-*/out/qt-build/ — run `cargo build --release` first.');
    process.exit(1);
  }
  const pkg = cp.spawnSync('pkg-config', [
    '--cflags', '--libs',
    'Qt6WebEngineWidgets', 'Qt6WebEngineCore', 'Qt6WebChannel', 'Qt6PrintSupport', 'Qt6Multimedia',
    'Qt6Widgets', 'Qt6Gui', 'Qt6WaylandClient', 'Qt6Network', 'Qt6Core', 'Qt6Test',
  ], { encoding: 'utf8' });
  if (pkg.status !== 0) {
    console.error('pkg-config for Qt6 failed: ' + (pkg.stderr || ''));
    process.exit(1);
  }
  const probe = path.join(tmp, 'screen-share-qt-probe');
  const cpp = path.join(root, 'tests', 'screen-share-qt-probe.cpp');
  const flags = pkg.stdout.trim().split(/\s+/).filter(Boolean);
  try {
    cp.execFileSync('g++', [
      '-std=c++20', '-fPIC', '-O1', '-I' + path.join(root, 'qt'),
      cpp, lib, ...flags, '-lpthread', '-ldl', '-o', probe,
    ], { stdio: 'inherit' });
  } catch (_) {
    console.error('failed to compile tests/screen-share-qt-probe.cpp against ' + lib);
    process.exit(1);
  }

  const env = {
    ...process.env,
    HOME: home,
    XDG_CONFIG_HOME: path.join(tmp, 'config'),
    XDG_DATA_HOME: path.join(tmp, 'data'),
    XDG_CACHE_HOME: path.join(tmp, 'cache'),
    XDG_RUNTIME_DIR: runtime,
    QT_QPA_PLATFORM: 'xcb',
    QTWEBENGINE_CHROMIUM_FLAGS: '--disable-gpu --no-sandbox',
    QTWEBENGINE_DISABLE_SANDBOX: '1',
  };

  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(page);
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const host = '127.0.0.1';
  const url = `http://${host}:${server.address().port}/`;

  const results = {};
  for (const scenario of ['accept', 'reject', 'deny', 'parent_close']) {
    const run = await runProbe(probe, scenario, url, env);
    const out = run.stdout || '';
    const line = out.split('\n').find((l) => l.startsWith('SCREEN_SHARE_RESULT '));
    if (!line) {
      console.error(`SCREEN_SHARE_RESULT missing for ${scenario} (exit ${run.status}, signal ${run.signal || '-'})`);
      if (run.stderr) console.error(run.stderr.split('\n').slice(-30).join('\n'));
      server.close();
      process.exit(1);
    }
    console.log(line);
    const r = JSON.parse(line.slice('SCREEN_SHARE_RESULT '.length));
    results[scenario] = r;
    if (scenario === 'accept') {
      assert.strictEqual(r.attr, true, 'ScreenCaptureEnabled attribute must be true on the hq_wv_create view');
      assert.strictEqual(r.dialog_seen, true, 'the source picker dialog must have been shown');
      assert.strictEqual(r.host, host, 'desktop media request host');
      assert.strictEqual(r.kind, 'screen', 'permission kind after selecting a screen');
      assert.ok(typeof r.out === 'string' && r.out.startsWith('OK '), 'getDisplayMedia must resolve: ' + r.out);
    } else if (scenario === 'reject') {
      assert.strictEqual(r.dialog_seen, true, 'the source picker dialog must have been shown');
      assert.ok(typeof r.out === 'string' && r.out.startsWith('ERR '), 'cancelled picker must reject: ' + r.out);
    } else if (scenario === 'deny') {
      assert.strictEqual(r.dialog_seen, false, 'deny must not show the dialog');
      assert.ok(typeof r.out === 'string' && r.out.startsWith('ERR '), 'deny must reject: ' + r.out);
    } else if (scenario === 'parent_close') {
      assert.strictEqual(r.dialog_seen, true, 'the source picker dialog must have been shown before the parent closed');
    }
    if (run.status !== 0) {
      console.error(`probe exited with ${run.status} for ${scenario}`);
      if (run.stderr) console.error(run.stderr.split('\n').slice(-30).join('\n'));
      server.close();
      process.exit(1);
    }
  }
  server.close();
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('all passed');
}

main().catch((e) => {
  console.error(e && e.stack ? e.stack : String(e));
  process.exit(1);
});
