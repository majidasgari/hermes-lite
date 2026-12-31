// Checks the in-page identity shim (assets/identity-spoof.js) in a real headless Chrome:
// `node tests/identity-spoof.js`
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const cp = require('child_process');
const assert = require('assert');

const CHROME = '/usr/bin/google-chrome-stable';
const root = path.join(__dirname, '..');
const shim = fs.readFileSync(path.join(root, 'assets', 'identity-spoof.js'), 'utf8');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hl-identity-spoof-'));

const UA_CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';
const UA_FIREFOX = 'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0';

const baseCfg = {
  on: true,
  scope: 'proxy',
  proxyActive: true,
  proxyIran: true,
  proxyDirect: 'direct.test',
  tz: 'America/New_York',
  loc: [40.7128, -74.006],
  ua: UA_CHROME,
  platform: 'Win32',
  uaData: {
    platform: 'Windows',
    mobile: false,
    brands: [['Chromium', '134'], ['Google Chrome', '134'], ['Not_A Brand', '24']],
    hi: {
      architecture: 'x86',
      bitness: '64',
      model: '',
      platformVersion: '15.0.0',
      uaFullVersion: '134.0.0.0',
      fullVersionList: [['Chromium', '134.0.0.0'], ['Google Chrome', '134.0.0.0'], ['Not_A Brand', '24.0.0.0']],
    },
  },
};

async function proxyTest() {
  const out = {};
  try {
    out.ua = navigator.userAgent;
    out.appVersion = navigator.appVersion;
    out.platform = navigator.platform;
    out.tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    out.winter = new Date('2026-01-15T00:00:00Z').getTimezoneOffset();
    out.summer = new Date('2026-07-15T00:00:00Z').getTimezoneOffset();
    out.explicitTz = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC' }).resolvedOptions().timeZone;
    out.dateStr = new Date('2026-01-15T00:00:00Z').toString();
    out.timeStr = new Date('2026-01-15T00:00:00Z').toTimeString();
    out.locale = new Date('2026-01-15T00:00:00Z').toLocaleTimeString('en-US', { hour12: false });
    out.localized = new Date('2026-01-15T00:00:00Z').toLocaleString('en-US', { hour12: false });
    out.localeDate = new Date('2026-01-15T00:00:00Z').toLocaleDateString('en-US');
    out.fmtResolved = new Intl.DateTimeFormat('en-US').resolvedOptions().timeZone;
    out.dtfLocalesOf = (function () {
      try {
        return Intl.DateTimeFormat.supportedLocalesOf(['en-US', 'fa-IR']).join(',');
      } catch (e) {
        return String(e);
      }
    })();
    out.localeParts = (function () {
      try {
        const parts = new Intl.DateTimeFormat('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).formatToParts(new Date('2026-01-15T00:00:00Z'));
        const h = parts.find((p) => p.type === 'hour');
        return h ? h.value : 'missing';
      } catch (e) {
        return String(e);
      }
    })();
    out.fmtTime = (function () {
      try {
        return new Intl.DateTimeFormat('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(new Date('2026-01-15T00:00:00Z'));
      } catch (e) {
        return String(e);
      }
    })();

    const pos = await new Promise((resolve) => {
      let done = false;
      const timer = setTimeout(() => resolve({ timeout: true }), 2000);
      navigator.geolocation.getCurrentPosition((p) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(p);
      }, (e) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve({ err: e && e.code });
      }, { timeout: 1000 });
    });
    out.geo = pos.coords ? {
      latitude: pos.coords.latitude,
      longitude: pos.coords.longitude,
      accuracy: pos.coords.accuracy,
      altitude: pos.coords.altitude,
      altitudeAccuracy: pos.coords.altitudeAccuracy,
      heading: pos.coords.heading,
      speed: pos.coords.speed,
    } : pos;
    out.geoTime = typeof pos.timestamp;
    const wid = navigator.geolocation.watchPosition(() => {}, () => {});
    out.watchInt = Number.isFinite(wid);
    let cleared = true;
    try { navigator.geolocation.clearWatch(wid); } catch (e) { cleared = false; }
    out.clearOk = cleared;
    const wpos = await new Promise((resolve) => {
      const timer = setTimeout(() => resolve({ timeout: true }), 2000);
      const id = navigator.geolocation.watchPosition((p) => {
        clearTimeout(timer);
        resolve(p);
      }, () => {}, { timeout: 1000 });
      navigator.geolocation.clearWatch(id);
    });
    out.watchGeo = wpos.coords ? [wpos.coords.latitude, wpos.coords.longitude] : wpos;

    const ud = navigator.userAgentData;
    out.uaData = ud ? {
      platform: ud.platform,
      mobile: ud.mobile,
      brands: (ud.brands || []).map((b) => b.brand + ' ' + b.version),
    } : null;
    if (ud && typeof ud.getHighEntropyValues === 'function') {
      const hi = await ud.getHighEntropyValues(['platformVersion', 'uaFullVersion']);
      out.hi = {
        platformVersion: hi.platformVersion,
        uaFullVersion: hi.uaFullVersion,
        architecture: hi.architecture,
        bitness: hi.bitness,
        model: hi.model,
        brands: (hi.brands || []).map((b) => b.brand),
        fullVersionList: (hi.fullVersionList || []).map((b) => b.brand + ' ' + b.version),
        mobile: hi.mobile,
        platform: hi.platform,
      };
    }

    // Re-evaluating the shim with a new cfg reconnects the existing wrappers.
    window.__hlIdentityCfg = Object.assign({}, window.__hlIdentityCfg, {
      tz: 'Asia/Tokyo',
      ua: 'Mozilla/5.0 TEST-NEW-UA',
      platform: 'TestPlatform',
    });
    (0, eval)(window.__SHIM_SRC);
    out.ua2 = navigator.userAgent;
    out.platform2 = navigator.platform;
    out.tz2 = Intl.DateTimeFormat().resolvedOptions().timeZone;
    out.tokyoOffset = new Date('2026-01-15T00:00:00Z').getTimezoneOffset();
    out.explicitTz2 = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC' }).resolvedOptions().timeZone;
    out.ok = true;
  } catch (e) {
    out.ok = false;
    out.error = String(e && e.stack || e);
  }
  return out;
}

async function directTest() {
  const out = {};
  try {
    out.ua = navigator.userAgent;
    out.realUa = window.__REAL_UA;
    out.sameUa = navigator.userAgent === window.__REAL_UA;
    out.platform = navigator.platform;
    out.realPlatform = window.__REAL_PLATFORM;
    out.tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    out.realTz = window.__REAL_TZ;
    out.sameTz = out.tz === out.realTz;
    out.offset = new Date('2026-01-15T00:00:00Z').getTimezoneOffset();
    out.realOffset = window.__REAL_OFFSET;
    out.uaDataUndefined = navigator.userAgentData === undefined;
    out.ok = true;
  } catch (e) {
    out.ok = false;
    out.error = String(e && e.stack || e);
  }
  return out;
}

async function allTest() {
  const out = {};
  try {
    out.ua = navigator.userAgent;
    out.tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    out.winter = new Date('2026-01-15T00:00:00Z').getTimezoneOffset();
    out.uaData = navigator.userAgentData ? navigator.userAgentData.platform : null;
    out.ok = true;
  } catch (e) {
    out.ok = false;
    out.error = String(e && e.stack || e);
  }
  return out;
}

async function offTest() {
  const out = {};
  try {
    out.sameUa = navigator.userAgent === window.__REAL_UA;
    out.tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    out.realTz = window.__REAL_TZ;
    out.sameTz = out.tz === out.realTz;
    out.offset = new Date('2026-01-15T00:00:00Z').getTimezoneOffset();
    out.realOffset = window.__REAL_OFFSET;
    out.uaDataUndefined = navigator.userAgentData === undefined;
    out.ok = true;
  } catch (e) {
    out.ok = false;
    out.error = String(e && e.stack || e);
  }
  return out;
}

async function firefoxTest() {
  const out = {};
  try {
    out.ua = navigator.userAgent;
    out.appVersion = navigator.appVersion;
    out.platform = navigator.platform;
    out.tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    out.uaDataUndefined = navigator.userAgentData === undefined;
    out.ok = true;
  } catch (e) {
    out.ok = false;
    out.error = String(e && e.stack || e);
  }
  return out;
}

async function blankTest() {
  const out = {};
  try {
    const f = document.createElement('iframe');
    document.body.appendChild(f);
    f.contentWindow.__hlIdentityCfg = window.__hlIdentityCfg;
    f.contentWindow.eval(window.__SHIM_SRC);
    out.blankUa = f.contentWindow.navigator.userAgent;
    out.realUa = window.__REAL_UA;
    out.blankTz = f.contentWindow.Intl.DateTimeFormat().resolvedOptions().timeZone;
    out.realTz = window.__REAL_TZ;
    out.parentUa = navigator.userAgent;
    out.ok = true;
  } catch (e) {
    out.ok = false;
    out.error = String(e && e.stack || e);
  }
  return out;
}

async function framesTest() {
  const out = {};
  try {
    const frame = document.getElementById('child');
    await new Promise((resolve) => {
      if (frame.contentWindow && frame.contentWindow.__hlIdentityState) {
        resolve();
        return;
      }
      frame.addEventListener('load', () => resolve(), { once: true });
    });
    out.initial = frame.contentWindow.navigator.userAgent;
    window.__hlIdentityCfg = Object.assign({}, window.__hlIdentityCfg, {
      tz: 'Asia/Tokyo',
      ua: 'Mozilla/5.0 FRAME-NEW-UA',
    });
    (0, eval)(window.__SHIM_SRC);
    await new Promise((resolve) => setTimeout(resolve, 50));
    out.after = frame.contentWindow.navigator.userAgent;
    out.afterTz = frame.contentWindow.Intl.DateTimeFormat().resolvedOptions().timeZone;
    out.ok = true;
  } catch (e) {
    out.ok = false;
    out.error = String(e && e.stack || e);
  }
  return out;
}

async function secureFirefoxTest() {
  const out = {};
  try {
    out.secure = window.isSecureContext;
    out.ua = navigator.userAgent;
    out.uaDataUndefined = navigator.userAgentData === undefined;
    out.ok = true;
  } catch (e) {
    out.ok = false;
    out.error = String(e && e.stack || e);
  }
  return out;
}

async function secureOffTest() {
  const out = {};
  try {
    out.secure = window.isSecureContext;
    out.ua = navigator.userAgent;
    out.sameUa = navigator.userAgent === window.__REAL_UA;
    out.uaDataPresent = !!(navigator.userAgentData && typeof navigator.userAgentData === 'object');
    out.uaDataPlatform = navigator.userAgentData ? navigator.userAgentData.platform : null;
    out.ok = true;
  } catch (e) {
    out.ok = false;
    out.error = String(e && e.stack || e);
  }
  return out;
}

async function fileTest() {
  const out = {};
  try {
    out.ua = navigator.userAgent;
    out.realUa = window.__REAL_UA;
    out.sameUa = out.ua === out.realUa;
    out.tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    out.realTz = window.__REAL_TZ;
    out.sameTz = out.tz === out.realTz;
    out.uaDataUndefined = navigator.userAgentData === undefined;
    out.realUaDataUndefined = window.__REAL_UADATA_UNDEFINED;
    out.ok = true;
  } catch (e) {
    out.ok = false;
    out.error = String(e && e.stack || e);
  }
  return out;
}

function pageHtml(cfg, fn, extra) {
  return '<!doctype html><html><head><meta charset="utf-8"></head><body>' +
    (extra || '') +
    '<script>' +
    'window.__REAL_UA = navigator.userAgent;' +
    'window.__REAL_PLATFORM = navigator.platform;' +
    'window.__REAL_TZ = Intl.DateTimeFormat().resolvedOptions().timeZone;' +
    'window.__REAL_OFFSET = new Date("2026-01-15T00:00:00Z").getTimezoneOffset();' +
    'window.__REAL_UADATA_UNDEFINED = navigator.userAgentData === undefined;' +
    'window.__SHIM_SRC = ' + JSON.stringify(shim) + ';' +
    'window.__hlIdentityCfg = ' + JSON.stringify(cfg) + ';' +
    '</script>' +
    '<script>' + shim + '</script>' +
    '<pre id="test-result"></pre>' +
    '<script>(' + fn.toString() + ')().then(function(out){document.getElementById("test-result").textContent=JSON.stringify(out);})' +
    '.catch(function(e){document.getElementById("test-result").textContent=JSON.stringify({ok:false,error:String(e&&e.stack||e)});});</script>' +
    '</body></html>';
}

const cases = {
  proxy: { cfg: baseCfg, fn: proxyTest },
  direct: { cfg: baseCfg, fn: directTest },
  iran: { cfg: Object.assign({}, baseCfg, { proxyDirect: '' }), fn: directTest },
  all: { cfg: Object.assign({}, baseCfg, { scope: 'all' }), fn: allTest },
  off: { cfg: Object.assign({}, baseCfg, { on: false }), fn: offTest },
  firefox: {
    cfg: Object.assign({}, baseCfg, { ua: UA_FIREFOX, platform: 'Linux x86_64', uaData: null, tz: 'Asia/Tokyo' }),
    fn: firefoxTest,
  },
  blank: { cfg: baseCfg, fn: blankTest },
  frames: {
    cfg: baseCfg,
    fn: framesTest,
    extra: '<iframe id="child" src="/frame"></iframe>',
  },
  secureFirefox: {
    cfg: Object.assign({}, baseCfg, { ua: UA_FIREFOX, platform: 'Linux x86_64', uaData: null, scope: 'all' }),
    fn: secureFirefoxTest,
  },
  secureOff: {
    cfg: Object.assign({}, baseCfg, { on: false, scope: 'all' }),
    fn: secureOffTest,
  },
};

function frameHtml() {
  return '<!doctype html><html><head><meta charset="utf-8"></head><body>' +
    '<script>window.__hlIdentityCfg = ' + JSON.stringify(baseCfg) + ';</script>' +
    '<script>' + shim + '</script>' +
    '</body></html>';
}

function runChrome(url) {
  return new Promise((resolve, reject) => {
    const p = cp.spawn(CHROME, [
      '--headless=new', '--no-sandbox', '--disable-gpu',
      '--window-size=900,650',
      '--virtual-time-budget=6000',
      '--dump-dom',
      '--no-proxy-server',
      '--host-resolver-rules=MAP example.test 127.0.0.1, MAP direct.test 127.0.0.1, MAP foo.ir 127.0.0.1',
      url,
    ], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    const timer = setTimeout(() => {
      try { p.kill('SIGKILL'); } catch (e) {}
      reject(new Error('chrome timeout for ' + url));
    }, 25000);
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { err += d; });
    p.on('error', (e) => { clearTimeout(timer); reject(e); });
    p.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        reject(new Error('chrome exited ' + code + ' for ' + url + '\n' + err.slice(-2000)));
        return;
      }
      resolve(out);
    });
  });
}

function parseResult(dom, name) {
  const m = dom.match(/<pre id="test-result"[^>]*>([\s\S]*?)<\/pre>/);
  assert(m, name + ': test-result missing');
  const text = m[1]
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
  return JSON.parse(text);
}

async function main() {
  const server = http.createServer((req, res) => {
    const name = String(req.url || '').split('?')[0].replace(/^\//, '');
    if (name === 'frame') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(frameHtml());
      return;
    }
    const c = cases[name];
    if (!c) {
      res.statusCode = 404;
      res.end('not found');
      return;
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(pageHtml(c.cfg, c.fn, c.extra));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const base = 'http://example.test:' + port + '/';
  const results = {};
  try {
    for (const name of Object.keys(cases)) {
      const host = name === 'direct' || name === 'all' ? 'direct.test'
        : name === 'iran' ? 'foo.ir'
          : name === 'secureFirefox' || name === 'secureOff' ? 'localhost'
            : 'example.test';
      const url = 'http://' + host + ':' + port + '/' + name;
      const dom = await runChrome(url);
      results[name] = parseResult(dom, name);
      assert.strictEqual(results[name].ok, true, name + ' threw: ' + results[name].error);
    }

    // file:// page: the shim must leave it alone.
    const file = path.join(tmp, 'identity-file.html');
    fs.writeFileSync(file, pageHtml(baseCfg, fileTest));
    const fileDom = await runChrome('file://' + file);
    results.file = parseResult(fileDom, 'file');
    assert.strictEqual(results.file.ok, true, 'file threw: ' + results.file.error);
  } finally {
    server.close();
  }

  // 1. Proxied host: UA, platform, timezone (DST), explicit tz untouched, geolocation, uaData.
  const p = results.proxy;
  assert.strictEqual(p.ua, UA_CHROME);
  assert.strictEqual(p.appVersion, UA_CHROME.replace(/^Mozilla\//, ''));
  assert.strictEqual(p.platform, 'Win32');
  assert.strictEqual(p.tz, 'America/New_York');
  assert.strictEqual(p.fmtResolved, 'America/New_York');
  assert.strictEqual(p.dtfLocalesOf, 'en-US,fa-IR', 'Intl.DateTimeFormat.supportedLocalesOf survives the wrapper');
  assert.strictEqual(p.winter, 300);
  assert.strictEqual(p.summer, 240);
  assert.strictEqual(p.explicitTz, 'UTC');
  assert(p.dateStr.indexOf('GMT-0500') >= 0, 'toString offset: ' + p.dateStr);
  assert(p.timeStr.indexOf('19:00:00 GMT-0500') === 0, 'toTimeString: ' + p.timeStr);
  assert(p.locale.indexOf('19:00:00') === 0, 'toLocaleTimeString: ' + p.locale);
  assert(p.localized.indexOf('19:00:00') >= 0, 'toLocaleString: ' + p.localized);
  assert(p.localeDate.indexOf('1/14/2026') >= 0, 'toLocaleDateString: ' + p.localeDate);
  assert(p.localized.indexOf('1/14/2026') >= 0, 'toLocaleString date: ' + p.localized);
  assert.strictEqual(p.localeParts, '19');
  assert(p.fmtTime.indexOf('19:00:00') >= 0, 'Intl format: ' + p.fmtTime);

  assert.strictEqual(p.geo.latitude, 40.7128);
  assert.strictEqual(p.geo.longitude, -74.006);
  assert.strictEqual(p.geo.accuracy, 10);
  assert.strictEqual(p.geo.altitude, null);
  assert.strictEqual(p.geo.heading, null);
  assert.strictEqual(p.geo.speed, null);
  assert.strictEqual(p.geoTime, 'number');
  assert.strictEqual(p.watchInt, true);
  assert.strictEqual(p.clearOk, true);
  assert.deepStrictEqual(p.watchGeo, [40.7128, -74.006]);

  assert(p.uaData, 'userAgentData present');
  assert.strictEqual(p.uaData.platform, 'Windows');
  assert.strictEqual(p.uaData.mobile, false);
  assert(p.uaData.brands.indexOf('Google Chrome 134') >= 0, 'brands: ' + JSON.stringify(p.uaData.brands));
  assert(p.uaData.brands.indexOf('Chromium 134') >= 0);
  assert.strictEqual(p.hi.platformVersion, '15.0.0');
  assert.strictEqual(p.hi.uaFullVersion, '134.0.0.0');
  assert.strictEqual(p.hi.architecture, 'x86');
  assert.strictEqual(p.hi.bitness, '64');
  assert.strictEqual(p.hi.model, '');
  assert.strictEqual(p.hi.mobile, false);
  assert.strictEqual(p.hi.platform, 'Windows');
  assert(p.hi.brands.indexOf('Google Chrome') >= 0);
  assert(p.hi.fullVersionList.indexOf('Google Chrome 134.0.0.0') >= 0);

  // Re-eval with a new cfg: new UA/timezone, still one layer of wrappers.
  assert.strictEqual(p.ua2, 'Mozilla/5.0 TEST-NEW-UA');
  assert.strictEqual(p.platform2, 'TestPlatform');
  assert.strictEqual(p.tz2, 'Asia/Tokyo');
  assert.strictEqual(p.tokyoOffset, -540);
  assert.strictEqual(p.explicitTz2, 'UTC');

  // 2/4. Direct hosts: proxyDirect and .ir → untouched.
  for (const key of ['direct', 'iran']) {
    const d = results[key];
    assert.strictEqual(d.sameUa, true, key + ': UA must stay real');
    assert.strictEqual(d.sameTz, true, key + ': timezone must stay real');
    assert.strictEqual(d.platform, d.realPlatform, key + ': platform must stay real');
    assert.strictEqual(d.offset, d.realOffset, key + ': offset must stay real');
    assert.strictEqual(d.uaDataUndefined, true);
  }

  // 5. scope 'all' applies to direct hosts too.
  assert.strictEqual(results.all.ua, UA_CHROME);
  assert.strictEqual(results.all.tz, 'America/New_York');
  assert.strictEqual(results.all.winter, 300);
  assert.strictEqual(results.all.uaData, 'Windows');

  // 6. on:false does nothing.
  assert.strictEqual(results.off.sameUa, true);
  assert.strictEqual(results.off.sameTz, true);
  assert.strictEqual(results.off.offset, results.off.realOffset);
  assert.strictEqual(results.off.uaDataUndefined, true);

  // 9. Non-Chromium browser: UA spoofed, userAgentData undefined.
  assert.strictEqual(results.firefox.ua, UA_FIREFOX);
  assert.strictEqual(results.firefox.appVersion, UA_FIREFOX.replace(/^Mozilla\//, ''));
  assert.strictEqual(results.firefox.platform, 'Linux x86_64');
  assert.strictEqual(results.firefox.tz, 'Asia/Tokyo');
  assert.strictEqual(results.firefox.uaDataUndefined, true);

  // 8. about:blank iframe and file:// page stay real.
  assert.strictEqual(results.blank.blankUa, results.blank.realUa);
  assert.strictEqual(results.blank.blankTz, results.blank.realTz);
  assert.strictEqual(results.blank.parentUa, UA_CHROME);
  assert.strictEqual(results.file.sameUa, true);
  assert.strictEqual(results.file.sameTz, true);
  assert.strictEqual(results.file.uaDataUndefined, results.file.realUaDataUndefined);

  // 3b. Frames: re-evaluating the shim in the parent broadcasts the new cfg to open frames.
  assert.strictEqual(results.frames.initial, UA_CHROME);
  assert.strictEqual(results.frames.after, 'Mozilla/5.0 FRAME-NEW-UA');
  assert.strictEqual(results.frames.afterTz, 'Asia/Tokyo');

  // 9b. On a secure context (localhost) native userAgentData exists: active uaData:null
  // hides it, while on:false falls back to the native object.
  assert.strictEqual(results.secureFirefox.secure, true, 'localhost is a secure context');
  assert.strictEqual(results.secureFirefox.uaDataUndefined, true, 'active uaData:null hides native UAData');
  assert.strictEqual(results.secureOff.secure, true, 'localhost is a secure context');
  assert.strictEqual(results.secureOff.uaDataPresent, true, 'on:false exposes native UAData');
  assert.strictEqual(typeof results.secureOff.uaDataPlatform, 'string', 'native UAData platform');
  assert.strictEqual(results.secureOff.sameUa, true);

  console.log('identity-spoof checks passed');
}

main().catch((e) => {
  console.error(String(e && e.stack || e));
  process.exit(1);
});
