// Checks for per-site Site Info / Permissions popover, Certificate Viewer modal,
// Certificate Manager (hermes://settings/certificates), and SSL error page actions.
// `node tests/site-info-certs.js`
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');
const assert = require('assert');

const CHROME = '/usr/bin/google-chrome-stable';
const root = path.join(__dirname, '..');
const indexHtml = fs.readFileSync(path.join(root, 'ui', 'index.html'), 'utf8');
const css = fs.readFileSync(path.join(root, 'ui', 'app.css'), 'utf8');
const colorJs = fs.readFileSync(path.join(root, 'ui', 'session-color.js'), 'utf8');
const mdJs = fs.readFileSync(path.join(root, 'ui', 'markdown.js'), 'utf8');
const pureJs = fs.readFileSync(path.join(root, 'ui', 'pure-icons.js'), 'utf8');
const appJs = fs.readFileSync(path.join(root, 'ui', 'app.js'), 'utf8');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hl-site-info-certs-'));

function runDom(html, name) {
  const file = path.join(tmp, name + '.html');
  fs.writeFileSync(file, html);
  const dom = cp.execFileSync(CHROME, [
    '--headless=new', '--no-sandbox', '--disable-gpu',
    '--window-size=1280,860',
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

function buildPage(testFn) {
  const stub = '<script>window.ipc = { postMessage(m){ (window.__sent = window.__sent || []).push(m); } };</script>';
  const body = '<body data-theme="light" data-window="browser">' + stub;
  let html = indexHtml.replace('<body data-theme="light">', () => body);
  html = html
    .replace('/*__CSS__*/', () => css)
    .replace('/*__COLOR__*/', () => colorJs)
    .replace('/*__MD__*/', () => mdJs)
    .replace('/*__PURE__*/', () => pureJs)
    .replace('/*__APP__*/', () => appJs)
    .replace('</body>', () => '<pre id="test-result"></pre><script>(' + testFn.toString() + ')();</script></body>');
  return html;
}

function siteInfoCertsTest() {
  const out = {};
  try {
    const msgs = () => (window.__sent || []).map((raw) => {
      try { return typeof raw === 'string' ? JSON.parse(raw) : raw; } catch (_) { return null; }
    }).filter(Boolean);
    const last = (cmd) => {
      const hits = msgs().filter((m) => m.cmd === cmd);
      return hits.length ? hits[hits.length - 1] : null;
    };

    const sampleCert = {
      ok: true,
      host: 'example.com',
      port: 443,
      protocol: 'TLS 1.3',
      cipher: { name: 'TLS_AES_256_GCM_SHA384', usedBits: 256 },
      verified: true,
      errors: [],
      chain: [
        {
          subject: { cn: 'example.com', o: 'Example Inc.', ou: 'Web', displayName: 'example.com', dn: 'CN=example.com, O=Example Inc.' },
          issuer: { cn: 'Example Inter CA', o: 'Example Trust', displayName: 'Example Inter CA', dn: 'CN=Example Inter CA, O=Example Trust' },
          version: '3',
          serialNumber: '01:AB:CD',
          notBefore: '2025-01-01T00:00:00Z',
          notAfter: '2028-01-01T00:00:00Z',
          isSelfSigned: false,
          sha256: 'AA:BB:CC:DD',
          sha1: '11:22:33:44',
          publicKey: { algorithm: 'RSA', bits: 2048, pem: '-----BEGIN PUBLIC KEY-----\nPUB\n-----END PUBLIC KEY-----' },
          san: [{ type: 'DNS', value: 'example.com' }, { type: 'DNS', value: '*.example.com' }],
          extensions: [{ name: 'subjectAltName', oid: '2.5.29.17', critical: false, value: 'DNS: example.com' }],
          pem: '-----BEGIN CERTIFICATE-----\nLEAF\n-----END CERTIFICATE-----',
          text: 'Certificate:\n    Data: leaf',
        },
        {
          subject: { cn: 'Example Root CA', o: 'Example Trust', displayName: 'Example Root CA', dn: 'CN=Example Root CA' },
          issuer: { cn: 'Example Root CA', o: 'Example Trust', displayName: 'Example Root CA', dn: 'CN=Example Root CA' },
          version: '3',
          serialNumber: '99:88',
          notBefore: '2020-01-01T00:00:00Z',
          notAfter: '2035-01-01T00:00:00Z',
          isSelfSigned: true,
          sha256: 'EE:FF:00:11',
          sha1: '55:66:77:88',
          publicKey: { algorithm: 'RSA', bits: 4096, pem: '' },
          san: [],
          extensions: [],
          pem: '-----BEGIN CERTIFICATE-----\nROOT\n-----END CERTIFICATE-----',
          text: 'Certificate:\n    Data: root',
        },
      ],
    };

    window.__boot({ config: { lang: 'en' }, browserWindow: true, osTheme: 'light' });

    // 1. Site info button states across secure, insecure, error, override, internal
    const btn = document.querySelector('#pv-siteinfo-btn');
    const lbl = document.querySelector('#pv-siteinfo-lbl');
    window.__previewState({ open: true, undocked: true, width: 1200, tabs: [{ id: 1, kind: 'web', url: 'https://example.com/', title: 'Ex', active: true, certState: 'secure' }] });
    out.secureClass = btn.className;
    out.secureLblHidden = lbl.hidden;

    window.__previewState({ open: true, undocked: true, width: 1200, tabs: [{ id: 1, kind: 'web', url: 'http://plain.local/', title: 'Plain', active: true, certState: 'insecure' }] });
    out.insecureClass = btn.className;
    out.insecureLblText = lbl.textContent;

    window.__previewState({ open: true, undocked: true, width: 1200, tabs: [{ id: 1, kind: 'web', url: 'https://bad.local/', title: 'Bad', active: true, certState: 'error', certIssue: { host: 'bad.local', errType: -202, description: 'ERR_CERT_AUTHORITY_INVALID', overridable: true, overridden: false, sha256: 'AA:BB' } }] });
    out.errorClass = btn.className;

    window.__previewState({ open: true, undocked: true, width: 1200, tabs: [{ id: 1, kind: 'web', url: 'https://bad.local/', title: 'Bad', active: true, certState: 'override', certIssue: { host: 'bad.local', errType: -202, description: 'ERR_CERT_AUTHORITY_INVALID', overridable: true, overridden: true, sha256: 'AA:BB' } }] });
    out.overrideClass = btn.className;

    // 2. Back to secure HTTPS site -> open Site Info popover
    window.__previewState({ open: true, undocked: true, width: 1200, tabs: [{ id: 1, kind: 'web', url: 'https://example.com/', title: 'Ex', active: true, certState: 'secure' }] });
    window.__sent = [];
    btn.click();
    out.popVisible = !document.querySelector('#pv-siteinfo-pop').hidden;
    const siMsg = last('pv_site_info');
    out.siMsg = siMsg;
    out.siOverlayTrue = msgs().some((m) => m.cmd === 'pv_overlay' && m.over === true);
    out.siChromeFull = msgs().some((m) => m.cmd === 'pv_chrome_h' && m.full === true);

    window.__pvSiteInfo(siMsg.id, {
      id: siMsg.id,
      host: 'example.com',
      url: 'https://example.com/',
      perms: [{ host: 'example.com', kind: 'camera', allow: true }],
      exception: null,
      certIssue: null,
      certInfo: sampleCert,
    });
    out.siHostText = document.querySelector('#pv-si-host').textContent;
    out.siConnSub = document.querySelector('#pv-si-conn-sub').textContent;
    out.siCertBtnVisible = !document.querySelector('#pv-si-view-cert').hidden;
    out.siResetVisible = !document.querySelector('#pv-si-reset-perms').hidden;
    const camSel = document.querySelector('.pv-si-perm-sel[data-perm-kind="camera"]');
    out.camVal = camSel ? camSel.value : null;

    // Change mic permission to block -> pv_perm_set
    window.__sent = [];
    const micSel = document.querySelector('.pv-si-perm-sel[data-perm-kind="mic"]');
    micSel.value = 'block';
    micSel.dispatchEvent(new Event('change'));
    out.permSetMsg = last('pv_perm_set');

    // Reset permissions -> pv_perms_reset_host
    window.__sent = [];
    document.querySelector('#pv-si-reset-perms').click();
    out.permResetMsg = last('pv_perms_reset_host');

    // 3. Click View certificate -> Certificate Viewer Modal
    window.__sent = [];
    document.querySelector('#pv-si-view-cert').click();
    out.certModalOpen = !document.querySelector('#pv-cert-modal').hidden;
    out.certPopClosed = document.querySelector('#pv-siteinfo-pop').hidden;
    out.certTitle = document.querySelector('#pvc-title').textContent;
    out.certGenHasSha = document.querySelector('#pvc-tab-general').textContent.includes('AA:BB:CC:DD');
    out.certGenHasCipher = document.querySelector('#pvc-tab-general').textContent.includes('TLS_AES_256_GCM_SHA384');

    // Switch to Details tab -> hierarchy + fields
    document.querySelector('#pvc-tabs [data-pvc-tab="details"]').click();
    out.certDetVisible = !document.querySelector('#pvc-tab-details').hidden;
    out.chainNodes = document.querySelectorAll('.pvc-chain-node').length;
    out.fieldsCount = document.querySelectorAll('.pvc-field-item').length;
    document.querySelectorAll('.pvc-chain-node')[0].click(); // Root CA
    out.rootFieldVal = document.querySelector('#pvc-field-val').textContent;

    // Export & Copy PEM
    window.__sent = [];
    document.querySelector('#pvc-copy-pem').click();
    out.copyPemMsg = last('copy');
    window.__sent = [];
    document.querySelector('#pvc-export').click();
    out.exportMsg = last('pv_cert_export');

    document.querySelector('#pvc-close').click();
    out.certModalClosed = document.querySelector('#pv-cert-modal').hidden;

    // 4. Certificate Manager (hermes://settings/certificates)
    window.__sent = [];
    window.__previewState({
      open: true, undocked: true, width: 1200,
      tabs: [{ id: 2, kind: 'settings', url: 'hermes://settings/certificates', title: '', active: true }],
    });
    out.cmAddr = document.querySelector('#pv-address').value;
    out.cmPaneVisible = !document.querySelector('#pbs-pane-certificates').hidden;
    out.cmListReq = msgs().some((m) => m.cmd === 'pv_cert_manager_list');

    window.__pvCertManagerData({
      exceptions: [{ host: 'self.local', sha256: 'AA:BB', errorDesc: 'ERR_CERT_AUTHORITY_INVALID', subjectCn: 'self.local', notAfter: '2030-01-01T00:00:00Z' }],
      customCas: [{ sha256: '11:22', subjectCn: 'Dev Root CA', subjectOrg: 'Dev', issuerCn: 'Dev Root CA', notAfter: '2035-01-01T00:00:00Z', pem: 'PEM' }],
      sessionSites: [{ host: 'example.com', port: 443, protocol: 'TLS 1.3', verified: true, issuerCn: 'Example Inter CA', notAfter: '2028-01-01T00:00:00Z', data: sampleCert }],
    });
    out.excRows = document.querySelectorAll('#cm-exceptions-list .cm-row').length;
    out.sesRows = document.querySelectorAll('#cm-session-list .cm-row').length;
    window.__sent = [];
    document.querySelector('#cm-exceptions-list .cm-row button:last-child').click();
    out.revokeMsg = last('pv_cert_exception_remove');

    // Quick inspect host
    window.__sent = [];
    document.querySelector('#cm-inspect-input').value = 'github.com:443';
    document.querySelector('#cm-inspect-btn').click();
    out.inspectMsg = last('pv_cert_fetch');

    // Custom Authorities tab
    document.querySelector('.cm-tab[data-cm-tab="authorities"]').click();
    out.caRows = document.querySelectorAll('#cm-authorities-list .cm-row').length;
    window.__sent = [];
    document.querySelector('#cm-import-ca').click();
    out.importMsg = last('pv_cert_import_ca');
    window.__sent = [];
    document.querySelector('#cm-authorities-list .cm-row button:last-child').click();
    out.delCaMsg = last('pv_cert_delete_ca');

    // System Root CAs tab
    window.__sent = [];
    document.querySelector('.cm-tab[data-cm-tab="system"]').click();
    out.sysReq = !!last('pv_cert_system_cas');
    window.__pvSystemCas([
      { subjectCn: 'ISRG Root X1', subjectOrg: 'Let\'s Encrypt', sha256: '96:BC' },
      { subjectCn: 'DigiCert Global Root G2', subjectOrg: 'DigiCert', sha256: 'CB:3C' },
    ]);
    out.sysAllCount = document.querySelectorAll('#cm-system-list .cm-row').length;
    document.querySelector('#cm-system-search').value = 'isrg';
    document.querySelector('#cm-system-search').dispatchEvent(new Event('input'));
    out.sysFilteredCount = document.querySelectorAll('#cm-system-list .cm-row').length;

    // 5. SSL error page actions
    window.__previewState({
      open: true, undocked: true, width: 1200,
      tabs: [{
        id: 3, kind: 'web', url: 'https://expired.badssl.com/', title: 'expired', active: true,
        certState: 'error',
        certIssue: { host: 'expired.badssl.com', errType: -201, description: 'ERR_CERT_DATE_INVALID', overridable: true, overridden: false, sha256: 'FF:EE' },
        error: { url: 'https://expired.badssl.com/', host: 'expired.badssl.com', category: 'ssl', code: -201, domain: 3, rawError: 'ERR_CERT_DATE_INVALID', isLocal: false },
      }],
    });
    out.errViewCertVisible = !document.querySelector('#pve-view-cert').hidden;
    out.errUnsafeVisible = !document.querySelector('#pve-unsafe-row').hidden;
    window.__sent = [];
    document.querySelector('#pve-proceed-unsafe').click();
    out.proceedMsg = last('pv_cert_proceed');

    // 6. Persian localization check
    window.__boot({ config: { lang: 'fa' }, browserWindow: true, osTheme: 'dark' });
    window.__previewState({ open: true, undocked: true, width: 1200, tabs: [{ id: 1, kind: 'web', url: 'http://plain.local/', title: 'Plain', active: true, certState: 'insecure' }] });
    out.faNotSecureLbl = document.querySelector('#pv-siteinfo-lbl').textContent;
  } catch (e) {
    out.error = String(e && (e.stack || e));
  }
  document.getElementById('test-result').textContent = JSON.stringify(out);
}

const r = runDom(buildPage(siteInfoCertsTest), 'site-info-certs');
assert(!r.error, 'test threw: ' + r.error);

assert(r.secureClass.includes('secure'), 'secure state class');
assert.strictEqual(r.secureLblHidden, true, 'secure hides warning label');
assert(r.insecureClass.includes('insecure'), 'insecure state class');
assert.strictEqual(r.insecureLblText, 'Not secure', 'insecure warning label');
assert(r.errorClass.includes('error'), 'cert error class');
assert(r.overrideClass.includes('override'), 'cert override class');

assert.strictEqual(r.popVisible, true, 'site info popover opened');
assert.strictEqual(r.siMsg.host, 'example.com', 'pv_site_info host');
assert.strictEqual(r.siOverlayTrue, true, 'pv_overlay true');
assert.strictEqual(r.siChromeFull, true, 'pv_chrome_h full true');
assert.strictEqual(r.siHostText, 'example.com', 'host rendered');
assert(r.siConnSub.includes('TLS 1.3') && r.siConnSub.includes('TLS_AES_256_GCM_SHA384'), 'TLS info shown');
assert.strictEqual(r.siCertBtnVisible, true, 'view cert button shown');
assert.strictEqual(r.siResetVisible, true, 'reset perms button shown');
assert.strictEqual(r.camVal, 'allow', 'camera permission reflects saved allow');
assert.deepStrictEqual(r.permSetMsg, { cmd: 'pv_perm_set', host: 'example.com', kind: 'mic', allow: false }, 'pv_perm_set sent');
assert.deepStrictEqual(r.permResetMsg, { cmd: 'pv_perms_reset_host', host: 'example.com' }, 'pv_perms_reset_host sent');

assert.strictEqual(r.certModalOpen, true, 'cert modal opened');
assert.strictEqual(r.certPopClosed, true, 'site info popover closed when opening modal');
assert(r.certTitle.includes('example.com'), 'cert modal title includes CN');
assert.strictEqual(r.certGenHasSha, true, 'SHA-256 shown');
assert.strictEqual(r.certGenHasCipher, true, 'cipher shown');
assert.strictEqual(r.certDetVisible, true, 'details tab visible');
assert.strictEqual(r.chainNodes, 2, 'hierarchy has 2 nodes');
assert(r.fieldsCount >= 8, 'fields list populated');
assert(r.copyPemMsg && r.copyPemMsg.text.includes('ROOT'), 'copy PEM copies selected root cert');
assert.strictEqual(r.exportMsg.cmd, 'pv_cert_export', 'export sends pv_cert_export');
assert.strictEqual(r.certModalClosed, true, 'cert modal closes');

assert.strictEqual(r.cmAddr, 'hermes://settings/certificates', 'certificates canonical URL');
assert.strictEqual(r.cmPaneVisible, true, 'certificates pane visible');
assert.strictEqual(r.cmListReq, true, 'manager requests data');
assert.strictEqual(r.excRows, 1, 'exception row rendered');
assert.strictEqual(r.sesRows, 1, 'session site row rendered');
assert.deepStrictEqual(r.revokeMsg, { cmd: 'pv_cert_exception_remove', host: 'self.local' }, 'revoke sends command');
assert.strictEqual(r.inspectMsg.target, 'github.com:443', 'inspect sends pv_cert_fetch');
assert.strictEqual(r.caRows, 1, 'custom CA row rendered');
assert.strictEqual(r.importMsg.cmd, 'pv_cert_import_ca', 'import sends command');
assert.deepStrictEqual(r.delCaMsg, { cmd: 'pv_cert_delete_ca', sha256: '11:22' }, 'delete CA sends command');
assert.strictEqual(r.sysReq, true, 'system CAs requested');
assert.strictEqual(r.sysAllCount, 2, 'all system CAs rendered');
assert.strictEqual(r.sysFilteredCount, 1, 'system CAs filtered');

assert.strictEqual(r.errViewCertVisible, true, 'SSL error page shows View certificate');
assert.strictEqual(r.errUnsafeVisible, true, 'SSL error page shows Proceed (unsafe)');
assert.deepStrictEqual(r.proceedMsg, { cmd: 'pv_cert_proceed', tabId: 3 }, 'proceed sends pv_cert_proceed');

assert.strictEqual(r.faNotSecureLbl, 'ناامن', 'Persian label rendered');

console.log('site-info-certs: ok');
