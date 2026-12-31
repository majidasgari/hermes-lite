// Real-engine acceptance test for the trusted (QTest) click bridge in Hermes Browser.
//
//   node tests/preview-click-qt.js
//
// Compiles tests/preview-click-qt-probe.cpp against the app's own static Qt shim library and
// runs it under xvfb-run with an isolated HOME. The page's `#row` only accepts clicks where
// `event.isTrusted === true` (the WhatsApp-Web behaviour), so a QTest click must land while a
// synthetic `el.click()` must be ignored. Scenarios: trusted@1.0, trusted@1.25 (zoom point
// mapping), and control (synthetic click).
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const cp = require('child_process');
const assert = require('assert');

const root = path.join(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hl-preview-click-qt-'));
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
<html><head><meta charset="utf-8"><title>Preview Click Qt Test</title>
<style>
  body { margin: 0; font-family: sans-serif; }
  #row { position: absolute; left: 40px; top: 40px; width: 320px; height: 120px; font-size: 22px; background: #eef; }
  #out { position: absolute; left: 40px; top: 200px; white-space: pre-wrap; font-size: 18px; }
</style></head>
<body>
<div id="row">Row</div>
<div id="out">untrusted-ignored</div>
<script>
  const out = document.getElementById('out');
  const row = document.getElementById('row');
  // Like WhatsApp Web: only accept clicks the browser itself dispatched (isTrusted === true).
  row.addEventListener('pointerdown', (e) => { if (e.isTrusted) out.textContent = 'trusted-click-ok'; });
  row.addEventListener('click', (e) => { if (e.isTrusted) out.textContent = 'trusted-click-ok'; });
</script>
</body></html>`;

function runProbe(probe, scenario, zoom, url, env) {
  return new Promise((resolve) => {
    const xvfb = fs.existsSync('/usr/bin/xvfb-run') ? '/usr/bin/xvfb-run' : null;
    let cmd = probe;
    let args = [scenario, zoom, url];
    if (xvfb) {
      cmd = xvfb;
      args = ['-a', '-s', '-screen 0 1280x900x24', probe, scenario, zoom, url];
    }
    const child = cp.spawn(cmd, args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch (_) {} }, 90000);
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
  const probe = path.join(tmp, 'preview-click-qt-probe');
  const cpp = path.join(root, 'tests', 'preview-click-qt-probe.cpp');
  const flags = pkg.stdout.trim().split(/\s+/).filter(Boolean);
  try {
    cp.execFileSync('g++', [
      '-std=c++20', '-fPIC', '-O1', '-I' + path.join(root, 'qt'),
      cpp, lib, ...flags, '-lpthread', '-ldl', '-o', probe,
    ], { stdio: 'inherit' });
  } catch (_) {
    console.error('failed to compile tests/preview-click-qt-probe.cpp against ' + lib);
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
  const url = `http://127.0.0.1:${server.address().port}/`;

  const scenarios = [
    { name: 'trusted-click@zoom1', scenario: 'trusted', zoom: '1', expect: 'trusted-click-ok' },
    { name: 'trusted-click@zoom1.25', scenario: 'trusted', zoom: '1.25', expect: 'trusted-click-ok' },
    { name: 'synthetic-click-ignored', scenario: 'control', zoom: '1', expect: 'untrusted-ignored' },
  ];

  for (const s of scenarios) {
    const run = await runProbe(probe, s.scenario, s.zoom, url, env);
    const line = (run.stdout || '').split('\n').find((l) => l.startsWith('PREVIEW_CLICK_RESULT '));
    if (!line) {
      console.error(`PREVIEW_CLICK_RESULT missing for ${s.name} (exit ${run.status}, signal ${run.signal || '-'})`);
      if (run.stderr) console.error(run.stderr.split('\n').slice(-30).join('\n'));
      server.close();
      process.exit(1);
    }
    const r = JSON.parse(line.slice('PREVIEW_CLICK_RESULT '.length));
    assert.strictEqual(r.out, s.expect, `${s.name}: #out must be "${s.expect}", got "${r.out}"`);
    if (run.status !== 0) {
      console.error(`probe exited with ${run.status} for ${s.name}`);
      if (run.stderr) console.error(run.stderr.split('\n').slice(-30).join('\n'));
      server.close();
      process.exit(1);
    }
    console.log(`PASS ${s.name}`);
  }
  server.close();
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('all passed');
}

main().catch((e) => {
  console.error(e && e.stack ? e.stack : String(e));
  process.exit(1);
});
