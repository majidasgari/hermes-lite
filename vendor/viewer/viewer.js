// In-iframe file viewer served by hermes-lite's local file server: PDF (EmbedPDF/PDFium,
// the same viewer max-file-manager uses) and EPUB (foliate-js). Same origin as /v assets,
// so the PDF worker and wasm load without CORS surprises.
const q = new URLSearchParams(location.search);
const kind = q.get('k') || '';
const url = q.get('u') || '';
const dark = q.get('theme') === 'dark';
if (dark) document.body.classList.add('dark');
// The files pane lives inside #pv-files which carries a CSS zoom of 1/app-zoom; WebKit lays
// the iframe out at 1/zoom of its visual box (leaving a 1-1/zoom blank strip on the right and
// bottom at any zoom != 1). Scaling the body by the same factor makes the content fill the box.
const appZoom = Number(q.get('z')) || 1;
if (appZoom !== 1) {
  document.body.style.transformOrigin = '0 0';
  document.body.style.transform = `scale(${appZoom})`;
  // Under the CSS-zoomed iframe WebKit reports dpr=1 while the transformed canvas is painted at
  // appZoom device px per CSS px; canvas backing stores must scale by the same factor or every
  // glyph is upscaled 1.2x and loses antialiasing.
  try { Object.defineProperty(window, 'devicePixelRatio', { get: () => appZoom }); } catch {}
}

function fail(e) {
  const d = document.getElementById('err');
  d.style.display = 'block';
  d.textContent = String((e && e.message) || e);
}

/** Book page styles: the page follows the app theme (same rule as max-file-manager's reader). */
function pageCss(isDark) {
  return `
    @namespace epub "http://www.idpf.org/2007/ops";
    html { color-scheme: ${isDark ? 'dark' : 'light'}; background: ${isDark ? '#141519' : '#fff'}; }
    body { background: ${isDark ? '#141519' : '#fff'}; color: ${isDark ? '#cfd3da' : '#1b1d21'}; }
    p, li, blockquote, dd { line-height: inherit; }
    img, svg, video { max-width: 100% !important; height: auto !important; }
    a { color: ${isDark ? '#7aa8f0' : '#1a5fb4'}; }
    pre { white-space: pre-wrap !important; }
  `;
}

function textOf(v) {
  if (typeof v === 'string') return v;
  if (Array.isArray(v)) return v.map(textOf).filter(Boolean).join('، ');
  if (v && typeof v === 'object') {
    const first = Object.values(v).find((x) => typeof x === 'string');
    return typeof first === 'string' ? first : '';
  }
  return '';
}

async function openPdf() {
  const m = await import('./pdf/embedpdf.js');
  m.default.init({
    target: document.getElementById('pdf'),
    src: url,
    readOnly: true,
    theme: dark ? 'dark' : 'light',
    locale: q.get('lang') === 'en' ? 'en' : 'fa',
  });
}

async function openEpub() {
  document.body.classList.add('epub');
  await import('./epub/view.js');
  const res = await fetch(url);
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const buf = await res.arrayBuffer();
  const node = document.createElement('foliate-view');
  node.style.width = '100%';
  node.style.height = '100%';
  document.getElementById('epub-view').appendChild(node);
  node.addEventListener('external-link', (ev) => ev.preventDefault());
  await node.open(new File([buf], 'book.epub', { type: 'application/epub+zip' }));
  node.renderer?.setStyles?.(pageCss(dark));
  await node.init({});

  const meta = node.book.metadata || {};
  document.getElementById('epub-title').textContent = textOf(meta.title) || 'EPUB';
  document.getElementById('epub-author').textContent = textOf(meta.author);
  const rtl = node.book.dir === 'rtl';
  const prev = () => (rtl ? node.goRight() : node.goLeft());
  const next = () => (rtl ? node.goLeft() : node.goRight());
  document.getElementById('epub-prev').onclick = () => void prev();
  document.getElementById('epub-next').onclick = () => void next();
  node.addEventListener('relocate', (ev) => {
    const f = ev.detail && ev.detail.fraction;
    if (typeof f === 'number' && isFinite(f)) {
      document.getElementById('epub-pct').textContent = Math.round(f * 100) + '%';
    }
  });
  window.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft') { e.preventDefault(); void (rtl ? node.goRight() : node.goLeft()); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); void (rtl ? node.goLeft() : node.goRight()); }
    else if (e.key === 'PageUp') { e.preventDefault(); void prev(); }
    else if (e.key === 'PageDown') { e.preventDefault(); void next(); }
  });

  // Table of contents: nested rows, one click jumps.
  const toc = document.getElementById('epub-toc');
  const tocBtn = document.getElementById('epub-toc-btn');
  const walk = (items, depth, frag) => {
    for (const it of items || []) {
      const b = document.createElement('button');
      b.textContent = it.label || it.href;
      b.style.paddingLeft = (12 + depth * 14) + 'px';
      b.title = it.href;
      b.onclick = () => { void node.goTo(it.href); toc.hidden = true; };
      frag.appendChild(b);
      if (it.subitems && it.subitems.length) walk(it.subitems, depth + 1, frag);
    }
  };
  walk(node.book.toc, 0, toc);
  tocBtn.onclick = () => { toc.hidden = !toc.hidden; };
}

function toast(msg, ok) {
  const el = document.getElementById('save-state');
  el.textContent = msg;
  el.style.background = ok ? 'rgba(30, 122, 70, .92)' : 'rgba(160, 40, 40, .92)';
  el.hidden = false;
  clearTimeout(window.__toastTimer);
  window.__toastTimer = setTimeout(() => { el.hidden = true; }, 1800);
}

async function openMd() {
  document.body.classList.add('md');
  const host = document.getElementById('md-view');
  host.hidden = false;
  const res = await fetch(url);
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const text = await res.text();
  const fu = new URL(url, location.href);
  const token = fu.searchParams.get('t') || '';
  const path = fu.searchParams.get('p') || '';
  const dir = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
  const lang = q.get('lang') === 'en' ? 'en' : 'fa';
  const saveUrl = '/s?t=' + encodeURIComponent(token) + '&p=' + encodeURIComponent(path);
  const { createMarkdownEditor } = await import('./md/milkdown.js');
  const editor = await createMarkdownEditor(host, text, {
    lang,
    resolveAsset: (src) => {
      if (/^(https?:|data:)/i.test(src)) return src;
      if (src.startsWith('/')) return src;
      const clean = src.replace(/^\.\//, '');
      return '/f?t=' + encodeURIComponent(token) + '&p=' + encodeURIComponent(dir ? dir + '/' + clean : clean);
    },
  });
  window.__mdEditor = editor;
  let busy = false;
  window.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && (e.key === 's' || e.key === 'S')) {
      e.preventDefault();
      if (busy) return;
      busy = true;
      fetch(saveUrl, { method: 'POST', body: editor.getMarkdown() })
        .then((r) => r.json().then((j) => ({ ok: r.ok && j.ok })))
        .then((r) => toast(r.ok ? (lang === 'fa' ? 'ذخیره شد' : 'Saved') : (lang === 'fa' ? 'ذخیره نشد' : 'Save failed'), r.ok))
        .catch(() => toast(lang === 'fa' ? 'ذخیره نشد' : 'Save failed', false))
        .finally(() => { busy = false; });
    }
  });
}

async function openOffice(officeKind) {
  document.body.classList.add('office');
  const host = document.getElementById('office-view');
  host.hidden = false;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = `./office/${officeKind}.css`;
  document.head.appendChild(link);
  const res = await fetch(url);
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const bytes = new Uint8Array(await res.arrayBuffer());
  const mod = await import(`./office/${officeKind}.js`);
  mod.mount(host, bytes, {
    theme: dark ? 'dark' : 'light',
    token: new URL(url, location.href).searchParams.get('t') || '',
    lang: q.get('lang') === 'en' ? 'en' : 'fa',
  });
}

(async () => {
  try {
    if (kind === 'pdf') await openPdf();
    else if (kind === 'epub') await openEpub();
    else if (kind === 'md') await openMd();
    else if (kind === 'docx' || kind === 'pptx' || kind === 'xlsx') await openOffice(kind);
    else throw new Error('unknown viewer: ' + kind);
  } catch (e) {
    fail(e);
  }
})();
