/* Hermes Lite — Picture-in-Picture helpers.
 * No auto-run: it only defines functions on window.
 *  - window.__hlPipInstall(opts): injected into web tabs by src/main.rs on page load.
 *  - window.__hlPipRequest(opts): page-side request (hover button / context menu).
 *  - window.__hlPipPageAttach(cfg): runs in the source document after its live webview is
 *    moved into the PiP window; isolates the playing video and adds the toolbar.
 *  - window.__hlPipPageDetach(): undoes the attach when the webview moves back to the tab. */
(function () {
  'use strict';

  // All <video> elements in the document, crossing (nested) open shadow roots.
  function allVideos() {
    const out = [];
    const walk = (root) => {
      if (!root || !root.querySelectorAll) return;
      for (const v of root.querySelectorAll('video')) out.push(v);
      for (const el of root.querySelectorAll('*')) {
        if (el.shadowRoot) walk(el.shadowRoot);
      }
    };
    walk(document);
    return out;
  }

  const SVG_NS = 'http://www.w3.org/2000/svg';
  function mkSvg(attrs, children) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    for (const [k, v] of Object.entries(attrs || {})) svg.setAttribute(k, v);
    for (const [tag, cattrs] of children || []) {
      const el = document.createElementNS(SVG_NS, tag);
      for (const [k, v] of Object.entries(cattrs || {})) el.setAttribute(k, v);
      svg.appendChild(el);
    }
    return svg;
  }

  function pipSvgEl() {
    return mkSvg(
      { width: '14', height: '14', viewBox: '0 0 14 14', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.3', 'stroke-linejoin': 'round', 'aria-hidden': 'true' },
      [
        ['rect', { x: '1.2', y: '2.4', width: '11.6', height: '9.2', rx: '1.5' }],
        ['rect', { x: '7.2', y: '7.4', width: '4.2', height: '3', rx: '0.8', fill: 'currentColor', stroke: 'none' }],
      ]
    );
  }

  function videoAtPoint(x, y) {
    let best = null;
    let bestPlaying = false;
    let bestArea = -1;
    for (const v of allVideos()) {
      if (!(v.videoWidth >= 160 && v.videoHeight > 0)) continue;
      const r = v.getBoundingClientRect();
      if (r.width < 160 || r.height < 90) continue;
      if (x < r.left || x > r.right || y < r.top || y > r.bottom) continue;
      const playing = !v.paused && !v.ended;
      const area = r.width * r.height;
      if ((playing && !bestPlaying) || (playing === bestPlaying && area > bestArea)) {
        best = v;
        bestPlaying = playing;
        bestArea = area;
      }
    }
    return best;
  }

  function pointInRect(x, y, r) {
    return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
  }

  window.__hlPipInstall = function (opts) {
    if (window.__hlPipInstalled) return;
    opts = opts || {};
    const label = opts.label || 'Picture in picture';

    const btn = document.createElement('button');
    btn.id = 'hl-pip-btn';
    btn.type = 'button';
    btn.title = label;
    btn.setAttribute('aria-label', label);
    btn.appendChild(pipSvgEl());
    btn.style.cssText =
      'position:fixed;z-index:2147483647;width:28px;height:28px;padding:0;border:0;border-radius:50%;' +
      'background:rgba(0,0,0,.6);color:#fff;display:none;align-items:center;justify-content:center;' +
      'cursor:pointer;box-shadow:0 1px 4px rgba(0,0,0,.4);';
    if (!document.documentElement) return;
    document.documentElement.appendChild(btn);
    window.__hlPipInstalled = true;

    let current = null;

    const hideNow = () => {
      btn.style.display = 'none';
      if (btn.__hideT) { clearTimeout(btn.__hideT); btn.__hideT = null; }
    };
    const scheduleHide = () => {
      if (btn.__hideT) clearTimeout(btn.__hideT);
      btn.__hideT = setTimeout(() => {
        btn.__hideT = null;
        btn.style.display = 'none';
      }, 250);
    };
    const placeFor = (r) => {
      const left = Math.min(Math.max(4, window.innerWidth - 34), Math.max(4, r.right - 36));
      const top = Math.max(4, r.top + 8);
      btn.style.left = left + 'px';
      btn.style.top = top + 'px';
    };
    const showFor = (v) => {
      if (window.__hlPipAttached) { hideNow(); return; }
      if (!btn.isConnected && document.documentElement) {
        document.documentElement.appendChild(btn);
      }
      const r = v.getBoundingClientRect();
      if (r.bottom < 0 || r.top > window.innerHeight) { hideNow(); return; }
      current = v;
      placeFor(r);
      btn.style.display = 'flex';
    };
    const reposition = () => {
      if (btn.style.display === 'none') return;
      const v = current;
      if (!v || !v.videoWidth) { hideNow(); return; }
      const r = v.getBoundingClientRect();
      if (r.bottom < 0 || r.top > window.innerHeight) { hideNow(); return; }
      placeFor(r);
    };

    document.addEventListener('mouseover', (e) => {
      let t = null;
      if (e.composedPath) {
        for (const x of e.composedPath()) {
          if (x && x.tagName === 'VIDEO') { t = x; break; }
        }
      }
      if (!t && e.target && e.target.tagName === 'VIDEO') t = e.target;
      if (t) {
        if (!(t.videoWidth >= 160 && t.videoWidth > 0)) return;
        if (btn.__hideT) { clearTimeout(btn.__hideT); btn.__hideT = null; }
        showFor(t);
        return;
      }
      if (e.target === btn || (btn.contains && btn.contains(e.target))) {
        if (btn.__hideT) { clearTimeout(btn.__hideT); btn.__hideT = null; }
        return;
      }
      const hit = videoAtPoint(e.clientX, e.clientY);
      if (hit) {
        if (btn.__hideT) { clearTimeout(btn.__hideT); btn.__hideT = null; }
        showFor(hit);
      }
    }, true);

    let lastMove = 0;
    document.addEventListener('mousemove', (e) => {
      if (window.__hlPipAttached) return;
      const now = Date.now();
      if (now - lastMove < 80) return;
      lastMove = now;
      if (e.target === btn || (btn.contains && btn.contains(e.target))) {
        if (btn.__hideT) { clearTimeout(btn.__hideT); btn.__hideT = null; }
        return;
      }
      const hit = videoAtPoint(e.clientX, e.clientY);
      if (hit) {
        if (btn.__hideT) { clearTimeout(btn.__hideT); btn.__hideT = null; }
        showFor(hit);
      } else if (current) {
        const br = btn.getBoundingClientRect();
        const cr = current.getBoundingClientRect();
        if (!pointInRect(e.clientX, e.clientY, br) && !pointInRect(e.clientX, e.clientY, cr)) {
          scheduleHide();
        }
      }
    }, { capture: true, passive: true });

    document.addEventListener('mouseout', (e) => {
      if (!current) return;
      const to = e.relatedTarget;
      if (to === btn || (to && btn.contains && btn.contains(to)) || to === current) return;
      if (e.clientX || e.clientY) {
        const cr = current.getBoundingClientRect();
        if (pointInRect(e.clientX, e.clientY, cr)) return;
      }
      scheduleHide();
    }, true);

    btn.addEventListener('mouseenter', () => {
      if (btn.__hideT) { clearTimeout(btn.__hideT); btn.__hideT = null; }
    });
    btn.addEventListener('mouseleave', scheduleHide);

    document.addEventListener('scroll', reposition, { capture: true, passive: true });
    window.addEventListener('resize', reposition);

    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (!current) return;
      window.__hlPipRequest({ video: current });
    });
  };

  window.__hlPipRequest = function (opts) {
    opts = opts || {};
    if (!window.__hlPipInstalled) {
      window.__hlPipInstall({ label: opts.label || 'Picture in picture' });
    }
    let v = null;
    if (opts.video) {
      v = opts.video;
    } else {
      const vids = allVideos();
      if (opts.src) {
        for (const x of vids) {
          if (x.currentSrc === opts.src || x.src === opts.src) { v = x; break; }
        }
        if (!v) return false;
      } else {
        let best = null;
        let bestScore = -1;
        for (const x of vids) {
          const area = (x.videoWidth || 0) * (x.videoHeight || 0);
          const playing = !x.paused && !x.ended;
          const score = area + (playing ? 1e12 : 0);
          if (score > bestScore) { bestScore = score; best = x; }
        }
        v = best;
      }
    }
    if (!v) return false;
    const payload = {
      cmd: 'pip_open',
      src: v.currentSrc || v.src || '',
      page: location.href || '',
      time: v.currentTime || 0,
      paused: !!v.paused,
      duration: v.duration || 0,
      rate: v.playbackRate || 1,
      volume: v.volume,
      muted: !!v.muted,
      vw: v.videoWidth || 0,
      vh: v.videoHeight || 0,
      title: (document.title || '').slice(0, 200),
      nonce: window.__hlIpcNonce || undefined,
    };
    // The live page itself moves into the PiP window, so the video must keep playing:
    // no pause and no source marker here.
    try {
      if (window.ipc && window.ipc.postMessage) {
        window.ipc.postMessage(JSON.stringify(payload));
      }
    } catch (e) {}
    return true;
  };

  // Inline properties that make an ancestor the containing block of a position:fixed child
  // (or can hide/transparent the whole subtree). Inline `!important` works inside shadow
  // roots too, where a document-level <style> cannot reach.
  const NEUTRAL_PROPS = [
    ['transform', 'none'],
    ['translate', 'none'],
    ['rotate', 'none'],
    ['scale', 'none'],
    ['perspective', 'none'],
    ['filter', 'none'],
    ['backdrop-filter', 'none'],
    ['-webkit-backdrop-filter', 'none'],
    ['content-visibility', 'visible'],
    ['contain', 'none'],
    ['container-type', 'normal'],
    ['clip-path', 'none'],
    ['mask', 'none'],
    ['will-change', 'auto'],
    ['view-transition-name', 'none'],
    ['opacity', '1'],
    ['visibility', 'visible'],
  ];

  // A Detach happens while the webview can still have the PiP window's small size: the
  // host resize arrives afterwards and can clamp the page's scroll position. Keep a
  // temporary resize listener until that first resize (or one second) and drop it on the
  // next attach so it can never act on a later PiP session.
  let detachRestoreCleanup = null;
  const clearDetachRestore = () => {
    if (!detachRestoreCleanup) return;
    try { window.removeEventListener('resize', detachRestoreCleanup.onResize); } catch (e) {}
    if (detachRestoreCleanup.timer) clearTimeout(detachRestoreCleanup.timer);
    detachRestoreCleanup = null;
  };

  const SCROLL_KEYS = new Set([
    'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
    'PageUp', 'PageDown', 'Home', 'End', ' ',
  ]);

  window.__hlPipPageAttach = function (cfg) {
    clearDetachRestore();
    cfg = cfg || {};
    const labels = cfg.labels || {};
    const post = (o) => {
      try {
        if (window.ipc && window.ipc.postMessage) {
          if (o && typeof o === 'object' && window.__hlIpcNonce && !o.nonce) {
            o = Object.assign({}, o, { nonce: window.__hlIpcNonce });
          }
          window.ipc.postMessage(JSON.stringify(o));
        }
      } catch (e) {}
    };

    // Idempotent: just wake/show the existing toolbar.
    if (window.__hlPipAttached) {
      const ui = document.getElementById('hl-pip-ui');
      const st = window.__hlPipState;
      if (ui) { ui.style.display = ''; ui.classList.remove('idle'); }
      if (st) {
        if (st.idleT) { clearTimeout(st.idleT); st.idleT = null; }
        st.idleT = setTimeout(() => {
          const u = document.getElementById('hl-pip-ui');
          if (u) u.classList.add('idle');
        }, 2000);
      }
      return;
    }

    if (window.__hlPipState) {
      const old = window.__hlPipState;
      if (old.pollT) { clearInterval(old.pollT); old.pollT = null; }
      window.__hlPipState = null;
    }

    const pick = () => {
      const vids = allVideos();
      let best = null;
      let bestPlaying = false;
      let bestArea = -1;
      for (const v of vids) {
        if (!(v.videoWidth > 0) || !(v.readyState >= 1)) continue;
        const playing = !v.paused && !v.ended;
        const area = v.videoWidth * (v.videoHeight || 1);
        if ((playing && !bestPlaying) || (playing === bestPlaying && area > bestArea)) {
          best = v;
          bestPlaying = playing;
          bestArea = area;
        }
      }
      return best;
    };

    const findVideo = () => {
      if (cfg.src) {
        for (const v of allVideos()) {
          if (v.currentSrc === cfg.src || v.src === cfg.src) return v;
        }
      }
      return pick();
    };

    const attach = (v) => {
      if (window.__hlPipAttached) return;
      const html = document.documentElement;
      const body = document.body;
      const records = new Map();
      const state = {
        v: v,
        listeners: [],
        records: records,
        ancestors: [],
        idleT: null,
        pollT: null,
        btn: null,
        ui: null,
        style: null,
        lastTime: 0,
        prevVideoStyle: v.getAttribute('style'),
        prevControlsHad: v.hasAttribute('controls'),
        prevControlsProp: !!v.controls,
        scrollX: window.scrollX || 0,
        scrollY: window.scrollY || 0,
      };
      window.__hlPipState = state;

      // Record every inline property before changing it so Detach restores the exact
      // previous value/priority without touching unrelated style changes the site made.
      const recProps = (el) => {
        let m = records.get(el);
        if (!m) { m = new Map(); records.set(el, m); }
        return m;
      };
      const setImp = (el, prop, value) => {
        if (!el || !el.style) return;
        const m = recProps(el);
        if (!m.has(prop)) {
          m.set(prop, [el.style.getPropertyValue(prop), el.style.getPropertyPriority(prop)]);
        }
        try { el.style.setProperty(prop, value, 'important'); } catch (e) {}
      };
      // Hidden siblings keep their layout (no page reflow / ResizeObserver storms) but
      // nothing from the page may paint over the isolated player or intercept its input.
      const hideEl = (el) => {
        if (!el || !el.style) return;
        setImp(el, 'visibility', 'hidden');
        setImp(el, 'opacity', '0');
        setImp(el, 'pointer-events', 'none');
      };
      const add = (target, type, fn, opts) => {
        target.addEventListener(type, fn, opts);
        state.listeners.push([target, type, fn, opts]);
      };

      // --- full-viewport isolation + scroll lock --------------------------------
      // Save-then-zero the scroll offsets while the document is still scrollable; then lock
      // the root as a fixed 100% box with `overflow: hidden !important` on html + body.
      // Inline `!important` beats site CSS such as `html { overflow-y: scroll }` and the
      // page's own inline styles; a fixed root has no scroll range, so even programmatic
      // scrollTo/scrollTop changes leave scrollX/scrollY at zero.
      try {
        if (html) setImp(html, 'scroll-behavior', 'auto');
        window.scrollTo(0, 0);
        if (html) { html.scrollTop = 0; html.scrollLeft = 0; }
        if (body) { body.scrollTop = 0; body.scrollLeft = 0; }
      } catch (e) {}
      if (html) {
        setImp(html, 'position', 'fixed');
        setImp(html, 'inset', '0');
        setImp(html, 'width', '100%');
        setImp(html, 'height', '100%');
        setImp(html, 'overflow-x', 'hidden');
        setImp(html, 'overflow-y', 'hidden');
        setImp(html, 'overscroll-behavior', 'none');
        setImp(html, 'background-color', '#000');
        for (const [p, val] of NEUTRAL_PROPS) setImp(html, p, val);
      }
      if (body) {
        setImp(body, 'overflow-x', 'hidden');
        setImp(body, 'overflow-y', 'hidden');
        setImp(body, 'overscroll-behavior', 'none');
        setImp(body, 'background-color', '#000');
      }

      // Hide every sibling along the composed ancestor chain, then neutralize the
      // containing-block properties of the remaining ancestors (also inside shadow roots).
      const markAncestor = (el) => {
        if (!el || el === html) return;
        if (el.getAttribute && el.getAttribute('data-hl-pip-anc') === '1') return;
        for (const [p, val] of NEUTRAL_PROPS) setImp(el, p, val);
        try { el.setAttribute('data-hl-pip-anc', '1'); } catch (e) {}
        state.ancestors.push(el);
      };
      let node = v;
      for (let depth = 0; node && depth < 256; depth++) {
        const parent = node.parentNode;
        if (!parent) break;
        const kids = parent.children;
        if (kids) {
          for (const ch of kids) {
            if (ch !== node) hideEl(ch);
          }
        }
        let up = null;
        if (parent.nodeType === 11) up = parent.host || null; // ShadowRoot
        else if (parent.nodeType === 1) up = parent;          // Element
        else break;
        if (!up || up === html) break;
        markAncestor(up);
        if (up === body) break;
        node = up;
      }

      try { v.setAttribute('data-hl-pip-active', '1'); } catch (e) {}
      const videoProps = [
        ['position', 'fixed'],
        ['inset', '0'],
        ['top', '0'], ['left', '0'], ['right', '0'], ['bottom', '0'],
        ['width', '100vw'], ['height', '100vh'],
        ['min-width', '100vw'], ['min-height', '100vh'],
        ['max-width', '100vw'], ['max-height', '100vh'],
        ['margin', '0'], ['padding', '0'], ['border', '0'],
        ['box-sizing', 'border-box'],
        ['object-fit', 'contain'],
        ['z-index', '2147483646'],
        ['background-color', '#000'],
        ['visibility', 'visible'],
        ['opacity', '1'],
        ['display', 'block'],
        ['transform', 'none'],
        ['translate', 'none'],
        ['rotate', 'none'],
        ['scale', 'none'],
        ['filter', 'none'],
        ['clip-path', 'none'],
        ['mask', 'none'],
        ['pointer-events', 'auto'],
      ];
      for (const [p, val] of videoProps) setImp(v, p, val);
      // The self-drawn toolbar replaces the page's native controls while the tab is in PiP.
      try { if (v.controls) v.controls = false; } catch (e) {}

      // Keep the hover overlay button hidden while the tab lives in the PiP window.
      const hoverBtn = document.getElementById('hl-pip-btn');
      if (hoverBtn) {
        state.btn = hoverBtn;
        setImp(hoverBtn, 'display', 'none');
      }

      // Same toolbar appearance/behaviour as ui/pip-player.html.
      const style = document.createElement('style');
      style.id = 'hl-pip-style';
      style.textContent =
        '[data-hl-pip-anc="1"]{transform:none!important;filter:none!important;perspective:none!important;' +
        'contain:none!important;clip-path:none!important;mask:none!important;' +
        'will-change:auto!important;visibility:visible!important;opacity:1!important}' +
        'video[data-hl-pip-active="1"]{position:fixed!important;inset:0!important;top:0!important;' +
        'left:0!important;right:0!important;bottom:0!important;width:100vw!important;height:100vh!important;' +
        'min-width:100vw!important;min-height:100vh!important;max-width:100vw!important;' +
        'max-height:100vh!important;margin:0!important;padding:0!important;transform:none!important;' +
        'object-fit:contain!important;z-index:2147483646!important;background:#000!important;' +
        'visibility:visible!important;opacity:1!important;display:block!important}' +
        '#hl-pip-ui{position:fixed!important;inset:0!important;pointer-events:none;opacity:1;' +
        'z-index:2147483647!important;transition:opacity .15s}' +
        '#hl-pip-ui button{position:absolute;border:0;color:#fff;background:rgba(0,0,0,.55);' +
        'display:flex;align-items:center;justify-content:center;padding:0;margin:0;cursor:pointer;' +
        'box-shadow:0 1px 4px rgba(0,0,0,.4);pointer-events:auto;transition:opacity .15s}' +
        '#pip-back,#pip-close{top:10px;width:28px;height:28px;border-radius:50%}' +
        '#pip-back{right:44px}' +
        '#pip-close{right:10px}' +
        '#pip-play{top:50%;left:50%;width:46px;height:46px;margin:-23px 0 0 -23px;border-radius:50%}' +
        '#pip-bar{position:absolute;left:0;right:0;bottom:0;height:12px;cursor:pointer;' +
        'pointer-events:auto;transition:opacity .15s}' +
        '#pip-track{position:absolute;left:0;right:0;bottom:0;height:3px;background:rgba(255,255,255,.25)}' +
        '#pip-fill{height:3px;background:#fff;width:0%}' +
        '#hl-pip-ui .i-play,#hl-pip-ui .i-pause{display:none}' +
        '#hl-pip-ui:not(.playing) .i-play{display:block}' +
        '#hl-pip-ui.playing .i-pause{display:block}' +
        '#hl-pip-ui.idle #pip-back,#hl-pip-ui.idle #pip-close,#hl-pip-ui.idle #pip-bar' +
        '{opacity:0;pointer-events:none}' +
        '#hl-pip-ui.idle.playing #pip-play{opacity:0;pointer-events:none}';
      (document.head || document.documentElement).appendChild(style);
      state.style = style;

      const ui = document.createElement('div');
      ui.id = 'hl-pip-ui';

      const back = document.createElement('button');
      back.type = 'button';
      back.id = 'pip-back';
      back.appendChild(mkSvg(
        { width: '14', height: '14', viewBox: '0 0 14 14', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.4', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' },
        [
          ['rect', { x: '1', y: '2', width: '12', height: '10', rx: '1.6' }],
          ['path', { d: 'M7.2 4.8 4.6 7l2.6 2.2M4.8 7h4.4' }],
        ]
      ));

      const close = document.createElement('button');
      close.type = 'button';
      close.id = 'pip-close';
      close.appendChild(mkSvg(
        { width: '14', height: '14', viewBox: '0 0 14 14', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.4', 'stroke-linecap': 'round', 'aria-hidden': 'true' },
        [
          ['path', { d: 'M3.2 3.2 10.8 10.8M10.8 3.2 3.2 10.8' }],
        ]
      ));

      const playBtn = document.createElement('button');
      playBtn.type = 'button';
      playBtn.id = 'pip-play';
      playBtn.appendChild(mkSvg(
        { class: 'i-play', width: '20', height: '20', viewBox: '0 0 20 20', fill: 'currentColor', 'aria-hidden': 'true' },
        [
          ['path', { d: 'M6.5 4.2v11.6L16 10z' }],
        ]
      ));
      playBtn.appendChild(mkSvg(
        { class: 'i-pause', width: '20', height: '20', viewBox: '0 0 20 20', fill: 'currentColor', 'aria-hidden': 'true' },
        [
          ['rect', { x: '5', y: '4', width: '3.6', height: '12', rx: '0.8' }],
          ['rect', { x: '11.4', y: '4', width: '3.6', height: '12', rx: '0.8' }],
        ]
      ));

      const bar = document.createElement('div');
      bar.id = 'pip-bar';
      const track = document.createElement('div');
      track.id = 'pip-track';
      const fill = document.createElement('div');
      fill.id = 'pip-fill';
      track.appendChild(fill);
      bar.appendChild(track);
      ui.append(back, close, playBtn, bar);
      (document.body || document.documentElement).appendChild(ui);
      state.ui = ui;

      const backLabel = labels.back || 'Back to tab';
      const closeLabel = labels.close || 'Close';
      const playLabel = labels.play || 'Play';
      const pauseLabel = labels.pause || 'Pause';
      back.title = backLabel;
      back.setAttribute('aria-label', backLabel);
      close.title = closeLabel;
      close.setAttribute('aria-label', closeLabel);

      const syncPlayLabel = () => {
        const lbl = ui.classList.contains('playing') ? pauseLabel : playLabel;
        playBtn.title = lbl;
        playBtn.setAttribute('aria-label', lbl);
      };
      const syncPlaying = () => {
        if (!v.paused && !v.ended) ui.classList.add('playing');
        else ui.classList.remove('playing');
        syncPlayLabel();
      };
      syncPlaying();

      const updateFill = () => {
        const d = v.duration;
        const r = (d > 0 && isFinite(d)) ? (v.currentTime || 0) / d : 0;
        fill.style.width = Math.min(100, Math.max(0, r * 100)) + '%';
      };
      updateFill();

      const onTime = () => {
        const now = Date.now();
        if (now - state.lastTime < 250) return;
        state.lastTime = now;
        updateFill();
      };
      const onPlay = () => { syncPlaying(); };
      const onPause = () => { syncPlaying(); };
      const onEnded = () => { syncPlaying(); updateFill(); };
      const onDrag = (e) => { if (e.button === 0) post({ cmd: 'pip_drag' }); };
      add(v, 'play', onPlay);
      add(v, 'pause', onPause);
      add(v, 'ended', onEnded);
      add(v, 'timeupdate', onTime);
      add(v, 'mousedown', onDrag);

      // Scroll attempts must never move the page or the video: swallow wheel/touch motion,
      // block scroll keys outside the toolbar and force the root scroller back to 0.
      add(window, 'wheel', (e) => { e.preventDefault(); }, { capture: true, passive: false });
      add(window, 'touchmove', (e) => { e.preventDefault(); }, { capture: true, passive: false });
      add(window, 'keydown', (e) => {
        if (e.defaultPrevented) return;
        const t = e.target;
        if (t && t.closest && t.closest('#hl-pip-ui')) return;
        if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
        if (SCROLL_KEYS.has(e.key)) e.preventDefault();
      }, { capture: true });
      const resetRootScroll = () => {
        const se = document.scrollingElement || html;
        if (!se || (!se.scrollTop && !se.scrollLeft && !window.scrollX && !window.scrollY)) return;
        try {
          se.scrollTop = 0; se.scrollLeft = 0;
          if (html) { html.scrollTop = 0; html.scrollLeft = 0; }
          if (body) { body.scrollTop = 0; body.scrollLeft = 0; }
          window.scrollTo(0, 0);
        } catch (e) {}
      };
      add(window, 'scroll', resetRootScroll, { capture: true });
      add(document, 'scroll', resetRootScroll, { capture: true });

      add(playBtn, 'click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (v.paused) {
          const p = v.play();
          if (p && p.catch) p.catch(() => {});
        } else {
          v.pause();
        }
      });
      add(back, 'click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        post({ cmd: 'pip_back' });
      });
      add(close, 'click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        post({ cmd: 'pip_close' });
      });

      let dragging = false;
      const seek = (e) => {
        const r = bar.getBoundingClientRect();
        if (!r.width) return;
        const ratio = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
        if (v.duration) {
          try { v.currentTime = ratio * v.duration; } catch (err) {}
        }
        fill.style.width = (ratio * 100) + '%';
      };
      add(bar, 'pointerdown', (e) => {
        dragging = true;
        try { bar.setPointerCapture(e.pointerId); } catch (err) {}
        seek(e);
        e.preventDefault();
      });
      add(bar, 'pointermove', (e) => { if (dragging) seek(e); });
      add(bar, 'pointerup', (e) => { if (dragging) seek(e); dragging = false; });
      add(bar, 'pointercancel', () => { dragging = false; });

      const wake = () => {
        ui.classList.remove('idle');
        if (state.idleT) { clearTimeout(state.idleT); state.idleT = null; }
        state.idleT = setTimeout(() => {
          ui.classList.add('idle');
          state.idleT = null;
        }, 2000);
      };
      add(document, 'mousemove', wake, true);
      wake();

      window.__hlPipAttached = true;
    };

    const first = findVideo();
    if (first) { attach(first); return; }

    let tries = 0;
    window.__hlPipState = { pollT: null };
    const timer = setInterval(() => {
      tries++;
      const v = findVideo();
      if (v) {
        clearInterval(timer);
        window.__hlPipState = null;
        attach(v);
      } else if (tries >= 100) {
        clearInterval(timer);
        window.__hlPipState = null;
      }
    }, 200);
    window.__hlPipState.pollT = timer;
  };

  window.__hlPipPageDetach = function () {
    clearDetachRestore();
    const state = window.__hlPipState;
    if (state && state.pollT) {
      clearInterval(state.pollT);
      state.pollT = null;
    }
    if (!window.__hlPipAttached) {
      if (state && !state.v) window.__hlPipState = null;
      return;
    }
    if (!state || !state.v) {
      window.__hlPipAttached = false;
      window.__hlPipState = null;
      return;
    }
    const v = state.v;
    for (const l of state.listeners || []) {
      try { l[0].removeEventListener(l[1], l[2], l[3]); } catch (e) {}
    }
    state.listeners = [];
    if (state.idleT) { clearTimeout(state.idleT); state.idleT = null; }
    if (state.pollT) { clearInterval(state.pollT); state.pollT = null; }
    if (state.ui && state.ui.parentNode) state.ui.parentNode.removeChild(state.ui);
    else {
      const ui = document.getElementById('hl-pip-ui');
      if (ui && ui.parentNode) ui.parentNode.removeChild(ui);
    }
    if (state.style && state.style.parentNode) state.style.parentNode.removeChild(state.style);
    else {
      const style = document.getElementById('hl-pip-style');
      if (style && style.parentNode) style.parentNode.removeChild(style);
    }
    // Restore every recorded inline property (value + priority) and drop the empty
    // style attributes we created.
    if (state.records) {
      for (const [el, props] of state.records) {
        for (const [prop, pair] of props) {
          try {
            if (!pair[0] && !pair[1]) el.style.removeProperty(prop);
            else el.style.setProperty(prop, pair[0], pair[1]);
          } catch (e) {}
        }
        try {
          if (el.getAttribute && el.getAttribute('style') === '') el.removeAttribute('style');
        } catch (e) {}
      }
    }
    // Exact restore of the video's original style attribute and controls state.
    try {
      if (state.prevVideoStyle === null || state.prevVideoStyle === undefined) {
        v.removeAttribute('style');
      } else {
        v.setAttribute('style', state.prevVideoStyle);
      }
      v.controls = state.prevControlsProp;
      if (state.prevControlsHad) v.setAttribute('controls', '');
      else v.removeAttribute('controls');
    } catch (e) {}
    try { v.removeAttribute('data-hl-pip-active'); } catch (e) {}
    for (const anc of state.ancestors || []) {
      try { anc.removeAttribute('data-hl-pip-anc'); } catch (e) {}
    }
    if (state.btn && state.btn.style) {
      // The display property is part of state.records and was already restored above;
      // this only covers pages that replaced the button node itself.
      if (!state.records.has(state.btn)) state.btn.style.display = '';
    }
    window.__hlPipAttached = false;
    window.__hlPipState = null;
    // Restore the page's previous scroll position after the styles are back. The webview
    // may still be PiP-sized when Detach runs, so re-apply once the host resize arrives.
    const seq = (window.__hlPipDetachSeq || 0) + 1;
    window.__hlPipDetachSeq = seq;
    const restoreScroll = () => {
      if (window.__hlPipAttached || window.__hlPipDetachSeq !== seq) return;
      try { window.scrollTo(state.scrollX || 0, state.scrollY || 0); } catch (e) {}
    };
    restoreScroll();
    try { requestAnimationFrame(restoreScroll); } catch (e) {}
    setTimeout(restoreScroll, 120);
    try { window.dispatchEvent(new Event('resize')); } catch (e) {}
    // The host may only get the webview back at its old (PiP) size and resize it a bit
    // later. Re-apply the saved scroll on that first resize, then remove the listener.
    const onResize = () => {
      restoreScroll();
      clearDetachRestore();
    };
    try { window.addEventListener('resize', onResize); } catch (e) {}
    const timer = setTimeout(() => {
      restoreScroll();
      clearDetachRestore();
    }, 1000);
    detachRestoreCleanup = { onResize, timer };
  };
})();
