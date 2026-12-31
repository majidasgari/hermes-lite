(function (targetLang) {
  if (!window.__hlTranslateState) {
    window.__hlTranslateState = {
      originals: [],
      dirSaved: [],
      batches: {},
      queue: [],
      inFlight: 0,
      maxConcurrent: 2,
      seq: 0,
      lang: 'en',
      observer: null,
      mutTimer: null,
      seenNodes: new WeakSet(),
      active: false,
    };
  }
  const st = window.__hlTranslateState;
  const RTL_LANGS = new Set(['fa', 'ar', 'he', 'ur']);
  const LANG_OPTIONS = [
    ['fa', 'فارسی (FA)'],
    ['en', 'English (EN)'],
    ['ar', 'العربية (AR)'],
    ['de', 'Deutsch (DE)'],
    ['fr', 'Français (FR)'],
    ['es', 'Español (ES)'],
    ['tr', 'Türkçe (TR)'],
    ['ru', 'Русский (RU)'],
    ['zh-CN', '中文 (ZH)'],
    ['ja', '日本語 (JA)'],
  ];
  const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'CODE', 'PRE', 'TEXTAREA', 'INPUT', 'SELECT', 'SVG', 'MATH']);
  const BLOCK_TAGS = new Set(['P', 'LI', 'TD', 'TH', 'BLOCKQUOTE', 'FIGCAPTION', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'DIV', 'ARTICLE', 'SECTION', 'DT', 'DD']);
  const MAX_NODES = 4000;
  const CHUNK = 15;

  function stopObserver() {
    if (st.observer) {
      try { st.observer.disconnect(); } catch (_) {}
      st.observer = null;
    }
    if (st.mutTimer) {
      clearTimeout(st.mutTimer);
      st.mutTimer = null;
    }
  }

  function restoreDirs() {
    for (const item of st.dirSaved) {
      try {
        if (item.had) item.el.setAttribute('dir', item.val);
        else item.el.removeAttribute('dir');
      } catch (_) {}
    }
    st.dirSaved = [];
  }

  function markRtlContainer(node) {
    if (!RTL_LANGS.has(st.lang)) return;
    let el = node && node.parentElement;
    while (el && el !== document.body && !BLOCK_TAGS.has(el.tagName)) {
      el = el.parentElement;
    }
    if (!el || el.__hlDirMarked) return;
    el.__hlDirMarked = true;
    st.dirSaved.push({ el, had: el.hasAttribute('dir'), val: el.getAttribute('dir') });
    el.setAttribute('dir', 'auto');
  }

  function collectNodes(root) {
    const out = [];
    if (!root || st.originals.length >= MAX_NODES) return out;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (st.seenNodes.has(node)) return NodeFilter.FILTER_REJECT;
        const p = node.parentElement;
        if (!p || SKIP_TAGS.has(p.tagName)) return NodeFilter.FILTER_REJECT;
        if (p.closest('#__hermes_reader_host__, #__hl_translate_banner')) return NodeFilter.FILTER_REJECT;
        const t = (node.nodeValue || '').trim();
        if (t.length < 2 || !/[A-Za-z\u0600-\u06FF\u0400-\u04FF\u4E00-\u9FFF\u3040-\u30FF]/.test(t)) {
          return NodeFilter.FILTER_REJECT;
        }
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    let cur;
    while ((cur = walker.nextNode()) && st.originals.length + out.length < MAX_NODES) {
      st.seenNodes.add(cur);
      out.push(cur);
    }
    return out;
  }

  function enqueueNodes(nodes) {
    if (!nodes.length) return;
    for (const n of nodes) {
      st.originals.push({ node: n, text: n.nodeValue });
    }
    for (let i = 0; i < nodes.length; i += CHUNK) {
      const slice = nodes.slice(i, i + CHUNK);
      const id = 'b' + (++st.seq);
      st.queue.push({ id, slice, texts: slice.map((n) => (n.nodeValue || '').trim()) });
    }
    pumpQueue();
  }

  function pumpQueue() {
    while (st.active && st.inFlight < st.maxConcurrent && st.queue.length > 0) {
      const job = st.queue.shift();
      st.batches[job.id] = job.slice;
      st.inFlight += 1;
      try {
        window.ipc.postMessage(JSON.stringify({
          cmd: 'page_translate_batch',
          nonce: window.__hlIpcNonce || '',
          id: job.id,
          targetLang: st.lang,
          texts: job.texts,
        }));
      } catch (_) {
        st.inFlight = Math.max(0, st.inFlight - 1);
        delete st.batches[job.id];
      }
    }
  }

  window.__hlTranslateRestore = function () {
    st.active = false;
    stopObserver();
    for (const item of st.originals) {
      if (item.node && item.node.parentNode) {
        item.node.nodeValue = item.text;
      }
    }
    for (const item of st.dirSaved) {
      try { delete item.el.__hlDirMarked; } catch (_) {}
    }
    restoreDirs();
    st.originals = [];
    st.batches = {};
    st.queue = [];
    st.inFlight = 0;
    st.seenNodes = new WeakSet();
    const banner = document.getElementById('__hl_translate_banner');
    if (banner) banner.remove();
  };

  window.__hlTranslateApply = function (batchId, translated) {
    const nodes = st.batches[batchId];
    if (nodes) {
      delete st.batches[batchId];
      st.inFlight = Math.max(0, st.inFlight - 1);
    }
    if (nodes && Array.isArray(translated)) {
      nodes.forEach((node, i) => {
        const next = translated[i];
        if (node && typeof next === 'string' && next.trim()) {
          node.nodeValue = next;
          markRtlContainer(node);
        }
      });
    }
    pumpQueue();
  };

  if (targetLang === '__restore__') {
    window.__hlTranslateRestore();
    return;
  }

  function startTranslation(langCode) {
    window.__hlTranslateRestore();
    st.lang = (langCode || 'en').trim() || 'en';
    st.active = true;
    const nodes = collectNodes(document.body || document.documentElement);
    if (!nodes.length) return;
    enqueueNodes(nodes);

    if (typeof MutationObserver === 'function' && document.body) {
      const pendingRoots = new Set();
      st.observer = new MutationObserver((mutations) => {
        if (!st.active) return;
        for (const m of mutations) {
          for (const added of m.addedNodes) {
            if (added.nodeType === 1 && !added.closest?.('#__hl_translate_banner, #__hermes_reader_host__')) {
              pendingRoots.add(added);
            }
          }
        }
        if (pendingRoots.size > 0 && !st.mutTimer) {
          st.mutTimer = setTimeout(() => {
            st.mutTimer = null;
            if (!st.active) return;
            const roots = [...pendingRoots];
            pendingRoots.clear();
            const found = [];
            for (const r of roots) {
              if (r && r.isConnected) {
                found.push(...collectNodes(r));
              }
            }
            if (found.length) enqueueNodes(found);
          }, 350);
        }
      });
      try {
        st.observer.observe(document.body, { childList: true, subtree: true });
      } catch (_) {}
    }

    const banner = document.createElement('div');
    banner.id = '__hl_translate_banner';
    banner.setAttribute('dir', 'ltr');
    banner.style.cssText = 'position:fixed;bottom:14px;right:14px;z-index:2147483646;display:flex;align-items:center;gap:8px;padding:7px 12px;border-radius:10px;background:#1f2937;color:#f9fafb;font:12.5px/1.3 system-ui,sans-serif;box-shadow:0 6px 20px rgba(0,0,0,0.28);';
    const lbl = document.createElement('span');
    lbl.textContent = 'Translated →';
    const sel = document.createElement('select');
    sel.style.cssText = 'background:#374151;color:#f9fafb;border:1px solid rgba(255,255,255,0.22);border-radius:6px;padding:2px 6px;font:inherit;cursor:pointer;';
    let hasCur = false;
    for (const [code, label] of LANG_OPTIONS) {
      const opt = document.createElement('option');
      opt.value = code;
      opt.textContent = label;
      if (code === st.lang) { opt.selected = true; hasCur = true; }
      sel.appendChild(opt);
    }
    if (!hasCur) {
      const opt = document.createElement('option');
      opt.value = st.lang;
      opt.textContent = st.lang.toUpperCase();
      opt.selected = true;
      sel.appendChild(opt);
    }
    sel.onchange = () => startTranslation(sel.value);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = 'Show original';
    btn.style.cssText = 'border:1px solid rgba(255,255,255,0.28);background:transparent;color:#fff;border-radius:6px;padding:3px 8px;cursor:pointer;font:inherit;';
    btn.onclick = () => window.__hlTranslateRestore();
    banner.appendChild(lbl);
    banner.appendChild(sel);
    banner.appendChild(btn);
    document.body.appendChild(banner);
  }

  startTranslation(targetLang);
})(__HL_TARGET_LANG__);
