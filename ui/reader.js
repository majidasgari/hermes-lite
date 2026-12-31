(function () {
  const HOST_ID = '__hermes_reader_host__';
  const existing = document.getElementById(HOST_ID);
  if (existing) {
    const prevY = Number(existing.dataset.scrollY || 0);
    existing.remove();
    document.documentElement.style.overflow = existing.dataset.prevOverflow || '';
    window.scrollTo(0, prevY);
    if (window.__hlReaderEsc) {
      window.removeEventListener('keydown', window.__hlReaderEsc, true);
      window.__hlReaderEsc = null;
    }
    return;
  }

  function scoreNode(el) {
    const tag = (el.tagName || '').toUpperCase();
    if (/^(SCRIPT|STYLE|NOSCRIPT|SVG|NAV|FOOTER|ASIDE|HEADER|FORM)$/.test(tag)) return -1000;
    const text = (el.innerText || '').trim();
    if (text.length < 120) return 0;
    let score = text.length;
    if (tag === 'ARTICLE') score *= 1.8;
    if (tag === 'MAIN') score *= 1.4;
    const pCount = el.querySelectorAll('p').length;
    score += pCount * 80;
    const links = [...el.querySelectorAll('a')];
    const linkLen = links.reduce((a, l) => a + (l.innerText || '').length, 0);
    const density = text.length ? linkLen / text.length : 1;
    if (density > 0.45) score *= 0.3;
    return score;
  }

  function extractArticle() {
    let best = document.querySelector('article, main, [role="main"]');
    let bestScore = best ? scoreNode(best) : 0;
    const candidates = document.querySelectorAll('article, main, section, div');
    for (const c of candidates) {
      const s = scoreNode(c);
      if (s > bestScore) {
        bestScore = s;
        best = c;
      }
    }
    const root = best || document.body;
    const clone = root.cloneNode(true);
    clone.querySelectorAll('script, style, noscript, iframe, nav, footer, aside, form, button, svg, [aria-hidden="true"]').forEach((n) => n.remove());
    clone.querySelectorAll('*').forEach((n) => {
      n.removeAttribute('style');
      n.removeAttribute('class');
      n.removeAttribute('id');
      n.removeAttribute('onclick');
    });
    const title = (document.querySelector('h1')?.innerText || document.title || '').trim();
    const byline = (
      document.querySelector('meta[name="author"]')?.getAttribute('content') ||
      document.querySelector('[rel="author"], .author, .byline')?.innerText ||
      ''
    ).trim();
    const words = (clone.innerText || '').trim().split(/\s+/).filter(Boolean).length;
    const mins = Math.max(1, Math.round(words / 220));
    return { title, byline, mins, html: clone.innerHTML, site: location.hostname };
  }

  const art = extractArticle();
  const prevOverflow = document.documentElement.style.overflow;
  const scrollY = window.scrollY;
  document.documentElement.style.overflow = 'hidden';

  const host = document.createElement('div');
  host.id = HOST_ID;
  host.dataset.scrollY = String(scrollY);
  host.dataset.prevOverflow = prevOverflow || '';
  host.style.cssText = 'position:fixed;inset:0;z-index:2147483647;display:block;';
  const shadow = host.attachShadow({ mode: 'open' });

  let state = { theme: 'light', size: 18, width: 'medium' };
  try {
    const saved = JSON.parse(localStorage.getItem('__hl_reader_prefs') || '{}');
    if (['light', 'sepia', 'dark'].includes(saved.theme)) state.theme = saved.theme;
    if (Number(saved.size) >= 14 && Number(saved.size) <= 28) state.size = Number(saved.size);
    if (['narrow', 'medium', 'wide'].includes(saved.width)) state.width = saved.width;
  } catch (_) {}

  const style = document.createElement('style');
  style.textContent = `
    :host { all: initial; }
    .wrap {
      position: fixed; inset: 0; overflow-y: auto;
      font-family: Georgia, "Noto Sans Arabic", "Vazirmatn", serif;
      line-height: 1.75; transition: background 0.18s, color 0.18s;
      background: #fafafa; color: #1f2328;
    }
    .wrap[data-theme="sepia"] { background: #f4ecd8; color: #433422; }
    .wrap[data-theme="dark"] { background: #16181d; color: #e2e5ea; }
    .bar {
      position: sticky; top: 0; z-index: 2;
      display: flex; align-items: center; justify-content: center; gap: 8px; flex-wrap: wrap;
      padding: 8px 14px; font-family: system-ui, -apple-system, sans-serif; font-size: 13px;
      border-bottom: 1px solid rgba(128,128,128,0.22);
      background: rgba(250,250,250,0.92); backdrop-filter: blur(8px);
    }
    .wrap[data-theme="sepia"] .bar { background: rgba(244,236,216,0.92); }
    .wrap[data-theme="dark"] .bar { background: rgba(22,24,29,0.92); }
    .bar button {
      border: 1px solid rgba(128,128,128,0.3); background: transparent; color: inherit;
      padding: 4px 10px; border-radius: 7px; cursor: pointer; font: inherit; font-size: 12px;
    }
    .bar button.active { background: rgba(59,130,246,0.18); border-color: #3b82f6; }
    .sep { width: 1px; height: 18px; background: rgba(128,128,128,0.28); margin: 0 2px; }
    .page { margin: 0 auto; padding: 34px 24px 80px; max-width: 720px; }
    .wrap[data-width="narrow"] .page { max-width: 560px; }
    .wrap[data-width="wide"] .page { max-width: 960px; }
    .meta { font-family: system-ui, sans-serif; font-size: 13px; opacity: 0.68; margin-bottom: 10px; }
    h1.title { font-size: 1.9em; line-height: 1.25; margin: 0 0 18px; }
    .body img { max-width: 100%; height: auto; border-radius: 6px; margin: 12px 0; }
    .body pre, .body code { font-family: ui-monospace, monospace; font-size: 0.88em; }
    .body pre { overflow-x: auto; padding: 12px; border-radius: 8px; background: rgba(128,128,128,0.12); }
    .body a { color: #2563eb; }
    .wrap[data-theme="dark"] .body a { color: #60a5fa; }
  `;

  const wrap = document.createElement('div');
  wrap.className = 'wrap';
  const bar = document.createElement('div');
  bar.className = 'bar';
  const page = document.createElement('main');
  page.className = 'page';
  page.setAttribute('dir', 'auto');

  const meta = document.createElement('div');
  meta.className = 'meta';
  meta.textContent = [art.site, art.byline, art.mins + ' min read'].filter(Boolean).join(' · ');
  const h1 = document.createElement('h1');
  h1.className = 'title';
  h1.textContent = art.title;
  const body = document.createElement('div');
  body.className = 'body';
  body.innerHTML = art.html;
  page.appendChild(meta);
  if (art.title) page.appendChild(h1);
  page.appendChild(body);

  function closeReader() {
    host.remove();
    document.documentElement.style.overflow = prevOverflow || '';
    window.scrollTo(0, scrollY);
    if (window.__hlReaderEsc) {
      window.removeEventListener('keydown', window.__hlReaderEsc, true);
      window.__hlReaderEsc = null;
    }
  }

  function apply() {
    wrap.dataset.theme = state.theme;
    wrap.dataset.width = state.width;
    page.style.fontSize = state.size + 'px';
    try { localStorage.setItem('__hl_reader_prefs', JSON.stringify(state)); } catch (_) {}
    bar.querySelectorAll('button[data-theme]').forEach((b) => b.classList.toggle('active', b.dataset.theme === state.theme));
    bar.querySelectorAll('button[data-width]').forEach((b) => b.classList.toggle('active', b.dataset.width === state.width));
  }

  function mkBtn(label, onClick, attr) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    if (attr) Object.entries(attr).forEach(([k, v]) => { b.dataset[k] = v; });
    b.onclick = onClick;
    return b;
  }
  const sep = () => { const s = document.createElement('span'); s.className = 'sep'; return s; };

  bar.appendChild(mkBtn('Light', () => { state.theme = 'light'; apply(); }, { theme: 'light' }));
  bar.appendChild(mkBtn('Sepia', () => { state.theme = 'sepia'; apply(); }, { theme: 'sepia' }));
  bar.appendChild(mkBtn('Dark', () => { state.theme = 'dark'; apply(); }, { theme: 'dark' }));
  bar.appendChild(sep());
  bar.appendChild(mkBtn('A−', () => { state.size = Math.max(14, state.size - 2); apply(); }));
  bar.appendChild(mkBtn('A+', () => { state.size = Math.min(28, state.size + 2); apply(); }));
  bar.appendChild(sep());
  bar.appendChild(mkBtn('Narrow', () => { state.width = 'narrow'; apply(); }, { width: 'narrow' }));
  bar.appendChild(mkBtn('Medium', () => { state.width = 'medium'; apply(); }, { width: 'medium' }));
  bar.appendChild(mkBtn('Wide', () => { state.width = 'wide'; apply(); }, { width: 'wide' }));
  bar.appendChild(sep());
  bar.appendChild(mkBtn('Exit Reader (Esc)', closeReader));

  wrap.appendChild(bar);
  wrap.appendChild(page);
  shadow.appendChild(style);
  shadow.appendChild(wrap);
  document.documentElement.appendChild(host);
  apply();

  window.__hlReaderEsc = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeReader();
    }
  };
  window.addEventListener('keydown', window.__hlReaderEsc, true);
})();
