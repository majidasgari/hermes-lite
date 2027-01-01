// Static contract checks for persisted web protocol-handler decisions:
//   node tests/protocol-handler.js
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const qtH = fs.readFileSync(path.join(root, 'qt', 'hermes_qt.h'), 'utf8');
const qtCpp = fs.readFileSync(path.join(root, 'qt', 'hermes_qt.cpp'), 'utf8');
const qtFfi = fs.readFileSync(path.join(root, 'src', 'qt_ffi.rs'), 'utf8');
const mainRs = fs.readFileSync(path.join(root, 'src', 'main.rs'), 'utf8');
const appJs = fs.readFileSync(path.join(root, 'ui', 'app.js'), 'utf8');

let failed = false;
function check(name, cond, detail) {
  if (!cond) {
    failed = true;
    console.error(`FAIL ${name}${detail ? ': ' + detail : ''}`);
    process.exit(1);
  }
  console.log(`PASS ${name}`);
}

// ---- C ABI struct order: on_protocol_handler must be the last field in both ----
const hLoad = qtH.indexOf('void (*on_load)(');
const hErr = qtH.indexOf('void (*on_load_error)(');
const hTitle = qtH.indexOf('void (*on_title)(');
const hProto = qtH.indexOf('void (*on_protocol_handler)(');
const hClose = qtH.indexOf('} HqWebCallbacks;');
check('header on_load/on_load_error/on_title order', hLoad > 0 && hErr > hLoad && hTitle > hErr);
check('header on_protocol_handler declared after on_cert_error',
  hProto > qtH.indexOf('int (*on_cert_error)(') && hProto < hClose);
check('header on_protocol_handler is last field',
  hClose > 0 && hProto > 0 && qtH.slice(hProto, hClose).indexOf('void (*') === qtH.slice(hProto, hClose).lastIndexOf('void (*'));

const fLoad = qtFfi.indexOf('pub on_load:');
const fErr = qtFfi.indexOf('pub on_load_error:');
const fTitle = qtFfi.indexOf('pub on_title:');
const fProto = qtFfi.indexOf('pub on_protocol_handler:');
const fCbsEnd = qtFfi.indexOf('}', fProto);
check('qt_ffi HqWebCallbacksRaw field order', fLoad > 0 && fErr > fLoad && fTitle > fErr);
check('qt_ffi on_protocol_handler declared after on_cert_error',
  fProto > qtFfi.indexOf('pub on_cert_error:') && fProto > 0);
const between = qtFfi.slice(fProto, fCbsEnd);
check('qt_ffi on_protocol_handler is last field',
  fProto > 0 && between.indexOf('pub ') === between.lastIndexOf('pub '));

// ---- Qt implementation ----
check('header declares hq_protoreq_reply', /void\s+hq_protoreq_reply\s*\(\s*HqProtoReq\s*\*\s*req\s*,\s*int\s+accept\s*\)\s*;/.test(qtH));
check('header declares HqProtoReq typedef', qtH.includes('typedef struct HqProtoReq HqProtoReq;'));

const protoConn = qtCpp.indexOf('QWebEnginePage::registerProtocolHandlerRequested');
const protoBlockEnd = qtCpp.indexOf('});', protoConn);
const protoBlock = protoConn >= 0 && protoBlockEnd > protoConn ? qtCpp.slice(protoConn, protoBlockEnd) : '';
check('qt connects registerProtocolHandlerRequested', protoConn > 0);
check('qt protocol handler block invokes cbs.on_protocol_handler',
  protoBlock.includes('impl->cbs.on_protocol_handler('));
check('qt protocol handler block no longer builds QMessageBox',
  protoBlock.length > 0 && !protoBlock.includes('QMessageBox'));
check('qt old Allow message removed', !qtCpp.includes('Allow %1 to open all'));

const replyDef = qtCpp.indexOf('void hq_protoreq_reply(');
const replyBody = replyDef >= 0 ? qtCpp.slice(replyDef, qtCpp.indexOf('\n}', replyDef) + 2) : '';
check('qt defines hq_protoreq_reply', replyDef > 0);
check('hq_protoreq_reply calls accept()', replyBody.includes('accept()'));
check('hq_protoreq_reply calls reject()', replyBody.includes('reject()'));

// ---- Rust side ----
check('main.rs defines proto_handler_perm_key', mainRs.includes('fn proto_handler_perm_key('));
check('main.rs sets h.on_protocol_handler', mainRs.includes('h.on_protocol_handler = Some('));
const protoHandlerStart = mainRs.indexOf('h.on_protocol_handler = Some(');
const protoHandlerSlice = protoHandlerStart >= 0 ? mainRs.slice(protoHandlerStart, protoHandlerStart + 2600) : '';
check('protocol handler reads browser_db::perm_get', protoHandlerSlice.includes('browser_db::perm_get('));
check('protocol handler writes browser_db::perm_set', protoHandlerSlice.includes('browser_db::perm_set('));
check('protocol handler Persian dialog text present', protoHandlerSlice.includes('می‌خواهد پیوندهای'));

check('qt_ffi declares HqProtoReqRaw', /pub struct HqProtoReqRaw\s*\{/.test(qtFfi));
check('qt_ffi declares hq_protoreq_reply import', qtFfi.includes('fn hq_protoreq_reply('));
check('qt_ffi exposes HqProtoReq reply wrapper', /impl HqProtoReq\s*\{/.test(qtFfi));
check('qt_ffi HqWebHandlers has on_protocol_handler',
  /pub on_protocol_handler:\s*Option<Box<dyn Fn\(&str,\s*&str,\s*HqProtoReq\)>>/.test(qtFfi));

// ---- UI labels ----
const labelStart = appJs.indexOf('function permLabel(kind)');
const labelEnd = appJs.indexOf('\n  }', labelStart);
const labelBody = labelStart >= 0 ? appJs.slice(labelStart, labelEnd) : '';
check('ui permLabel handles proto:', labelBody.includes("k.startsWith('proto:')"));
check('ui permLabel uses perm_proto_fmt', labelBody.includes("t('perm_proto_fmt')"));
const protoEn = appJs.indexOf("perm_proto_fmt: '{scheme}: link handler'");
const protoFa = appJs.indexOf("perm_proto_fmt: 'بازکنندهٔ پیوند {scheme}:'");
check('ui has English perm_proto_fmt', protoEn > 0);
check('ui has Persian perm_proto_fmt', protoFa > 0);
check('ui dicts are distinct entries', protoEn > 0 && protoFa > 0 && protoEn !== protoFa);

if (!failed) console.log('protocol-handler ok');
