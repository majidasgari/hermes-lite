// Real-engine acceptance test for web protocol-handler registration (registerProtocolHandler)
// in Hermes Browser.
//
//   node tests/protocol-handler-qt.js
//
// Compiles tests/protocol-handler-qt-probe.cpp against the app's own static Qt shim library
// and runs it under xvfb-run with an isolated HOME. The page is served over
// http://127.0.0.1 (a secure context) and calls navigator.registerProtocolHandler('mailto',
// location.origin + '/mail?to=%s', 'Test Mail') from a real button click. Two scenarios:
// accept (hq_protoreq_reply(req, 1)) and reject (hq_protoreq_reply(req, 0)).
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const cp = require('child_process');
const assert = require('assert');

const root = path.join(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hl-protocol-handler-qt-'));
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
<html><head><meta charset="utf-8"><title>Protocol Handler Qt Test</title>
<style>
  body { margin: 0; font-family: sans-serif; }
  #b { position: absolute; left: 40px; top: 40px; width: 280px; height: 80px; font-size: 20px; }
  #out { position: absolute; left: 40px; top: 150px; white-space: pre-wrap; font-size: 16px; }
</style></head>
<body>
<button id="b">Register mailto handler</button>
<div id="out"></div>
<script>
  const out = document.getElementById('out');
  document.getElementById('b').addEventListener('click', async () => {
    try {
      const r = navigator.registerProtocolHandler('mailto', location.origin + '/mail?to=%s', 'Test Mail');
      if (r && typeof r.then === 'function') await r;
      out.textContent = 'ok';
    } catch (e) {
      out.textContent = 'error ' + e.name + ': ' + e.message;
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
  const probe = path.join(tmp, 'protocol-handler-qt-probe');
  const cpp = path.join(root, 'tests', 'protocol-handler-qt-probe.cpp');
  const flags = pkg.stdout.trim().split(/\s+/).filter(Boolean);
  try {
    cp.execFileSync('g++', [
      '-std=c++20', '-fPIC', '-O1', '-I' + path.join(root, 'qt'),
      cpp, lib, ...flags, '-lpthread', '-ldl', '-o', probe,
    ], { stdio: 'inherit' });
  } catch (_) {
    console.error('failed to compile tests/protocol-handler-qt-probe.cpp against ' + lib);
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

  for (const scenario of ['accept', 'reject']) {
    const run = await runProbe(probe, scenario, url, env);
    const out = run.stdout || '';
    const line = out.split('\n').find((l) => l.startsWith('PROTOCOL_HANDLER_RESULT '));
    if (!line) {
      console.error(`PROTOCOL_HANDLER_RESULT missing for ${scenario} (exit ${run.status}, signal ${run.signal || '-'})`);
      if (run.stderr) console.error(run.stderr.split('\n').slice(-30).join('\n'));
      server.close();
      process.exit(1);
    }
    console.log(line);
    const r = JSON.parse(line.slice('PROTOCOL_HANDLER_RESULT '.length));
    const wantAccept = scenario === 'accept';
    assert.strictEqual(r.called, true, `on_protocol_handler must be called (${scenario})`);
    assert.strictEqual(r.count, 1, `on_protocol_handler must be called exactly once (${scenario})`);
    assert.strictEqual(r.host, host, `host must be ${host} (${scenario})`);
    assert.strictEqual(r.scheme, 'mailto', `scheme must be mailto (${scenario})`);
    assert.strictEqual(r.accept, wantAccept, `accept flag for ${scenario}`);
    assert.strictEqual(r.message_box_seen, false, `no QMessageBox may appear (${scenario})`);
    assert.ok(typeof r.out === 'string' && r.out.startsWith('ok'), `registerProtocolHandler must not request a handler URL error (${scenario}): ${r.out}`);
    if (run.status !== 0) {
      console.error(`probe exited with ${run.status} for ${scenario}`);
      if (run.stderr) console.error(run.stderr.split('\n').slice(-30).join('\n'));
      server.close();
      process.exit(1);
    }
    console.log(`PASS ${scenario} host=${r.host} scheme=${r.scheme} count=${r.count} message_box_seen=${r.message_box_seen}`);
  }
  server.close();
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('all passed');
}

main().catch((e) => {
  console.error(e && e.stack ? e.stack : String(e));
  process.exit(1);
});
