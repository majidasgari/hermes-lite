(function (targetLang) {
  if (!window.__hlTranslateState) {
    window.__hlTranslateState = { originals: [], batches: {} };
  }
  const st = window.__hlTranslateState;

  window.__hlTranslateRestore = function () {
    for (const item of st.originals) {
      if (item.node && item.node.parentNode) {
        item.node.nodeValue = item.text;
      }
    }
    st.originals = [];
    st.batches = {};
    const banner = document.getElementById('__hl_translate_banner');
    if (banner) banner.remove();
  };

  window.__hlTranslateApply = function (batchId, translated) {
    const nodes = st.batches[batchId];
    if (!nodes || !Array.isArray(translated)) return;
    nodes.forEach((node, i) => {
      const next = translated[i];
      if (node && typeof next === 'string' && next.trim()) {
        node.nodeValue = next;
      }
    });
    delete st.batches[batchId];
  };

  if (targetLang === '__restore__') {
    window.__hlTranslateRestore();
    return;
  }

  window.__hlTranslateRestore();
  const lang = (targetLang || 'en').trim() || 'en';
  const skipTags = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'CODE', 'PRE', 'TEXTAREA', 'INPUT', 'SELECT', 'SVG', 'MATH']);
  const walker = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const p = node.parentElement;
      if (!p || skipTags.has(p.tagName)) return NodeFilter.FILTER_REJECT;
      if (p.closest('#__hermes_reader_host__, #__hl_translate_banner')) return NodeFilter.FILTER_REJECT;
      const t = (node.nodeValue || '').trim();
      if (t.length < 2 || !/[A-Za-z\u0600-\u06FF\u0400-\u04FF\u4E00-\u9FFF]/.test(t)) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    }
  });

  const nodes = [];
  let cur;
  while ((cur = walker.nextNode()) && nodes.length < 350) {
    nodes.push(cur);
    st.originals.push({ node: cur, text: cur.nodeValue });
  }
  if (!nodes.length) return;

  const CHUNK = 20;
  for (let i = 0; i < nodes.length; i += CHUNK) {
    const slice = nodes.slice(i, i + CHUNK);
    const id = 'b' + i;
    st.batches[id] = slice;
    const texts = slice.map((n) => (n.nodeValue || '').trim());
    try {
      window.ipc.postMessage(JSON.stringify({
        cmd: 'page_translate_batch',
        nonce: window.__hlIpcNonce || '',
        id,
        targetLang: lang,
        texts,
      }));
    } catch (_) {}
  }

  const banner = document.createElement('div');
  banner.id = '__hl_translate_banner';
  banner.style.cssText = 'position:fixed;bottom:14px;right:14px;z-index:2147483646;display:flex;align-items:center;gap:8px;padding:7px 12px;border-radius:10px;background:#1f2937;color:#f9fafb;font:12.5px/1.3 system-ui,sans-serif;box-shadow:0 6px 20px rgba(0,0,0,0.28);';
  const lbl = document.createElement('span');
  lbl.textContent = 'Translated → ' + lang.toUpperCase();
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.textContent = 'Show original';
  btn.style.cssText = 'border:1px solid rgba(255,255,255,0.28);background:transparent;color:#fff;border-radius:6px;padding:3px 8px;cursor:pointer;font:inherit;';
  btn.onclick = () => window.__hlTranslateRestore();
  banner.appendChild(lbl);
  banner.appendChild(btn);
  document.body.appendChild(banner);
})(__HL_TARGET_LANG__);
