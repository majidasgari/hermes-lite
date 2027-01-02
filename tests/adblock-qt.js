// Real-engine acceptance test for ABP filter option parsing and adblock decisions.
//
//   node tests/adblock-qt.js
//
// Compiles tests/adblock-qt-probe.cpp against the app's latest static Qt shim library
// and runs it. The probe must print one `ADBLOCK_QT_RESULT {json}` line with failed:0.
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');

const root = path.join(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hl-adblock-qt-'));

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

function main() {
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
  const probe = path.join(tmp, 'adblock-qt-probe');
  const cpp = path.join(root, 'tests', 'adblock-qt-probe.cpp');
  const flags = pkg.stdout.trim().split(/\s+/).filter(Boolean);
  const compile = cp.spawnSync('g++', [
    '-std=c++20', '-fPIC', '-O1', '-I' + path.join(root, 'qt'),
    cpp, lib, ...flags, '-lpthread', '-ldl', '-o', probe,
  ], { stdio: 'inherit' });
  if (compile.status !== 0) {
    console.error('failed to compile tests/adblock-qt-probe.cpp against ' + lib);
    fs.rmSync(tmp, { recursive: true, force: true });
    process.exit(1);
  }

  const run = cp.spawnSync(probe, [], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  const out = run.stdout || '';
  const line = out.split('\n').find((l) => l.startsWith('ADBLOCK_QT_RESULT '));
  if (!line) {
    console.error(`ADBLOCK_QT_RESULT missing (exit ${run.status}, signal ${run.signal || '-'})`);
    if (run.stderr) console.error(run.stderr.split('\n').slice(-30).join('\n'));
    fs.rmSync(tmp, { recursive: true, force: true });
    process.exit(1);
  }
  console.log(line);
  let result;
  try {
    result = JSON.parse(line.slice('ADBLOCK_QT_RESULT '.length));
  } catch (e) {
    console.error('invalid ADBLOCK_QT_RESULT JSON: ' + e.message);
    fs.rmSync(tmp, { recursive: true, force: true });
    process.exit(1);
  }
  const checks = Array.isArray(result.checks) ? result.checks : [];
  const bad = checks.filter((c) => !c || c.ok !== true);
  if (result.failed !== 0 || bad.length > 0) {
    console.error('adblock checks failed: ' + bad.map((c) => (c && c.name) || '?').join(', '));
    fs.rmSync(tmp, { recursive: true, force: true });
    process.exit(1);
  }
  if (run.status !== 0) {
    console.error(`probe exited with ${run.status}`);
    fs.rmSync(tmp, { recursive: true, force: true });
    process.exit(1);
  }
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('adblock-qt: ok');
}

main();
