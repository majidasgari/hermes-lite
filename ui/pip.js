/* Hermes Lite — Picture-in-Picture helpers.
 * No auto-run: it only defines functions on window.
 *  - window.__hlPipInstall(opts): injected into web tabs by src/main.rs on page load.
 *  - window.__hlPipRequest(opts): page-side request (hover button / context menu).
 *  - window.__hlPipMirrorOpen(cfg): opens an about:blank popup window and mirrors the
 *    live video via captureStream(); the source HTML page is never modified.
 *  - window.__hlPipMirrorClose(): tears down the mirror popup without touching the source video.
 *  - window.__hlPipReturn(cfg): resumes a source video after the cross-origin player fallback. */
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
  function mkSvg(doc, attrs, children) {
    const svg = doc.createElementNS(SVG_NS, 'svg');
    for (const [k, v] of Object.entries(attrs || {})) svg.setAttribute(k, v);
    for (const [tag, cattrs] of children || []) {
      const el = doc.createElementNS(SVG_NS, tag);
      for (const [k, v] of Object.entries(cattrs || {})) el.setAttribute(k, v);
      svg.appendChild(el);
    }
    return svg;
  }

  function pipSvgEl(doc) {
    return mkSvg(
      doc,
      { width: '14', height: '14', viewBox: '0 0 14 14', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.3', 'stroke-linejoin': 'round', 'aria-hidden': 'true' },
      [
        ['rect', { x: '1.2', y: '2.4', width: '11.6', height: '9.2', rx: '1.5' }],
        ['rect', { x: '7.2', y: '7.4', width: '4.2', height: '3', rx: '0.8', fill: 'currentColor', stroke: 'none' }],
      ]
    );
  }

  function isDirectMediaUrl(src) {
    return typeof src === 'string' && /^(https?|file):\/\//i.test(src);
  }

  function postIpc(o) {
    try {
      if (window.ipc && window.ipc.postMessage) {
        if (o && typeof o === 'object' && window.__hlIpcNonce && !o.nonce) {
          o = Object.assign({}, o, { nonce: window.__hlIpcNonce });
        }
        window.ipc.postMessage(JSON.stringify(o));
      }
    } catch (e) {}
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

  function probeCapture(v) {
    try {
      const fn = v && (v.captureStream || v.mozCaptureStream);
      if (typeof fn !== 'function') return false;
      const st = fn.call(v);
      if (!st) return false;
      try {
        const tracks = st.getTracks ? st.getTracks() : [];
        for (const tr of tracks) {
          if (tr && tr.stop) tr.stop();
        }
      } catch (e) {}
      return true;
    } catch (e) {
      return false;
    }
  }

  function stopStream(st) {
    if (!st) return;
    try {
      const tracks = st.getTracks ? st.getTracks() : [];
      for (const tr of tracks) {
        try { if (tr && tr.stop) tr.stop(); } catch (e) {}
      }
    } catch (e) {}
  }

  function hasLiveTrack(st) {
    if (!st || !st.getTracks) return false;
    try {
      const tracks = st.getTracks();
      for (const tr of tracks) {
        if (tr && tr.readyState === 'live') return true;
      }
    } catch (e) {}
    return false;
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
    btn.appendChild(pipSvgEl(document));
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
      if (window.__hlPipMirror && window.__hlPipMirror.v === v && window.__hlPipMirror.placeholderEl) {
        hideNow();
        return;
      }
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
      if (window.__hlPipMirror && window.__hlPipMirror.v === current) {
        postIpc({ cmd: 'pip_close' });
        return;
      }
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

    const src = v.currentSrc || v.src || '';
    const canCapture = probeCapture(v);
    window.__hlPipTargetVideo = v;

    const payload = {
      cmd: 'pip_open',
      src: src,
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
      canCapture: canCapture,
      nonce: window.__hlIpcNonce || undefined,
    };

    if (!canCapture && isDirectMediaUrl(src)) {
      // Cross-origin non-CORS direct video URL: the standalone player fallback will take
      // over playback, so pause only this video while leaving the rest of the page intact.
      window.__hlPipFallbackVideo = v;
      try { v.pause(); } catch (e) {}
    } else {
      window.__hlPipFallbackVideo = null;
    }

    postIpc(payload);
    return true;
  };

  function pickBestVideo() {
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
  }

  function resolveTargetVideo(cfg) {
    const t = window.__hlPipTargetVideo;
    if (t && t.isConnected) {
      if (!cfg.src || t.currentSrc === cfg.src || t.src === cfg.src) return t;
    }
    if (cfg.src) {
      for (const v of allVideos()) {
        if (v.currentSrc === cfg.src || v.src === cfg.src) return v;
      }
    }
    if (t && t.isConnected) return t;
    return pickBestVideo();
  }

  function teardownPlaceholder(st) {
    if (!st) return;
    if (st.phTimer) { clearInterval(st.phTimer); st.phTimer = null; }
    if (st.phRO) {
      try { st.phRO.disconnect(); } catch (e) {}
      st.phRO = null;
    }
    if (st.phListeners) {
      for (const l of st.phListeners) {
        try { l[0].removeEventListener(l[1], l[2], l[3]); } catch (e) {}
      }
      st.phListeners = [];
    }
    if (st.placeholderEl && st.placeholderEl.parentNode) {
      try { st.placeholderEl.parentNode.removeChild(st.placeholderEl); } catch (e) {}
    }
    st.placeholderEl = null;
  }

  function mountPlaceholder(st) {
    if (!st || st.closed || st.placeholderEl) return;
    if (!document.documentElement) return;
    const v = st.v;
    const labels = st.labels || {};

    const ov = document.createElement('div');
    ov.id = 'hl-pip-placeholder';
    ov.setAttribute('data-hl-pip-placeholder', '1');
    ov.style.cssText =
      'position:fixed;z-index:2147483645;box-sizing:border-box;display:none;' +
      'flex-direction:column;align-items:center;justify-content:center;gap:10px;' +
      'background:rgba(14,15,18,0.96);color:#f4f4f5;' +
      'font-family:system-ui,-apple-system,sans-serif;text-align:center;' +
      'overflow:hidden;pointer-events:auto;padding:12px;';

    const icon = mkSvg(
      document,
      { width: '28', height: '28', viewBox: '0 0 24 24', fill: 'none', stroke: '#a1a1aa', 'stroke-width': '1.5', 'stroke-linejoin': 'round', 'aria-hidden': 'true' },
      [
        ['rect', { x: '2', y: '4', width: '20', height: '14', rx: '2.5' }],
        ['rect', { x: '12', y: '11', width: '8', height: '5.5', rx: '1.3', fill: '#a1a1aa', stroke: 'none' }],
      ]
    );
    const title = document.createElement('div');
    title.style.cssText = 'font-size:13px;line-height:1.4;font-weight:500;color:#f4f4f5;';
    title.textContent = labels.playing || 'Playing in picture in picture';

    const backBtn = document.createElement('button');
    backBtn.id = 'hl-pip-placeholder-back';
    backBtn.type = 'button';
    backBtn.style.cssText =
      'border:1px solid rgba(255,255,255,0.22);border-radius:999px;background:rgba(255,255,255,0.1);' +
      'color:#f4f4f5;font:inherit;font-size:12px;padding:6px 14px;cursor:pointer;';
    backBtn.textContent = labels.back || 'Back to tab';
    backBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      postIpc({ cmd: 'pip_back' });
    });

    ov.appendChild(icon);
    ov.appendChild(title);
    ov.appendChild(backBtn);
    document.documentElement.appendChild(ov);
    st.placeholderEl = ov;
    st.phListeners = [];

    const hoverBtn = document.getElementById('hl-pip-btn');
    if (hoverBtn) hoverBtn.style.display = 'none';

    const syncPlaceholder = () => {
      if (st.closed || !st.placeholderEl) return;
      if (!v || !v.isConnected) {
        ov.style.display = 'none';
        return;
      }
      const r = v.getBoundingClientRect();
      if (
        r.width < 4 || r.height < 4 ||
        r.bottom <= 0 || r.top >= window.innerHeight ||
        r.right <= 0 || r.left >= window.innerWidth
      ) {
        ov.style.display = 'none';
        return;
      }
      const left = Math.max(0, r.left);
      const top = Math.max(0, r.top);
      const right = Math.min(window.innerWidth, r.right);
      const bottom = Math.min(window.innerHeight, r.bottom);
      if (right - left < 4 || bottom - top < 4) {
        ov.style.display = 'none';
        return;
      }
      ov.style.left = left + 'px';
      ov.style.top = top + 'px';
      ov.style.width = (right - left) + 'px';
      ov.style.height = (bottom - top) + 'px';
      ov.style.display = 'flex';
    };

    const addPh = (target, type, fn, opts) => {
      if (!target || !target.addEventListener) return;
      target.addEventListener(type, fn, opts);
      st.phListeners.push([target, type, fn, opts]);
    };
    addPh(document, 'scroll', syncPlaceholder, { capture: true, passive: true });
    addPh(window, 'resize', syncPlaceholder);
    if (typeof ResizeObserver === 'function') {
      try {
        const ro = new ResizeObserver(syncPlaceholder);
        ro.observe(v);
        st.phRO = ro;
      } catch (e) {}
    }
    st.phTimer = setInterval(syncPlaceholder, 150);
    syncPlaceholder();
  }

  window.__hlPipSetPlaceholder = function (enabled) {
    const st = window.__hlPipMirror;
    if (!st || st.closed) return false;
    if (enabled) {
      mountPlaceholder(st);
    } else {
      teardownPlaceholder(st);
    }
    return true;
  };

  window.__hlPipMirrorClose = function () {
    const st = window.__hlPipMirror;
    window.__hlPipMirror = null;
    window.__hlPipAttached = false;
    if (!st) return;
    st.closed = true;
    teardownPlaceholder(st);
    for (const l of st.listeners || []) {
      try { l[0].removeEventListener(l[1], l[2], l[3]); } catch (e) {}
    }
    st.listeners = [];
    if (st.idleT) { clearTimeout(st.idleT); st.idleT = null; }
    if (st.pv) {
      try { st.pv.srcObject = null; } catch (e) {}
    }
    stopStream(st.stream);
    st.stream = null;
    if (st.pop) {
      try { if (!st.pop.closed) st.pop.close(); } catch (e) {}
    }
    st.pop = null;
  };

  window.__hlPipMirrorOpen = function (cfg) {
    cfg = cfg || {};
    window.__hlPipMirrorClose();

    const v = resolveTargetVideo(cfg);
    if (!v) {
      postIpc({ cmd: 'pip_mirror_failed' });
      return false;
    }

    const pw = Math.max(135, Math.min(480, Math.round(cfg.width || 480)));
    const ph = Math.max(135, Math.min(480, Math.round(cfg.height || 270)));

    // Empty window name prevents untrusted MainWorld scripts from referencing this popup.
    let pop = null;
    try {
      pop = window.open('about:blank', '', 'popup,width=' + pw + ',height=' + ph);
    } catch (e) {
      pop = null;
    }
    if (!pop || !pop.document) {
      postIpc({ cmd: 'pip_mirror_failed', fallbackSrc: v.currentSrc || v.src || '' });
      return false;
    }

    const doc = pop.document;
    const html = doc.documentElement;
    const head = doc.head || html;
    const body = doc.body || html;

    try {
      html.style.cssText = 'margin:0;width:100%;height:100%;background:#000;overflow:hidden;';
      body.style.cssText =
        'margin:0;width:100%;height:100%;background:#000;overflow:hidden;color:#fff;' +
        'font-family:system-ui,sans-serif;-webkit-user-select:none;user-select:none;';
    } catch (e) {}

    // Trusted-Types-safe styling and DOM construction (no innerHTML, no inline scripts).
    const style = doc.createElement('style');
    style.id = 'hl-pip-style';
    style.textContent =
      'html,body{margin:0;padding:0;width:100%;height:100%;background:#000;overflow:hidden}' +
      'body::after{content:"";position:fixed;inset:0;border:1px solid rgba(255,255,255,.14);' +
      'pointer-events:none;z-index:2147483647;box-sizing:border-box}' +
      '#pip-video{position:fixed;inset:0;width:100vw;height:100vh;object-fit:contain;' +
      'background:#000;display:block;margin:0;padding:0;border:0}' +
      '#hl-pip-ui{position:fixed;inset:0;pointer-events:none;opacity:1;' +
      'z-index:2147483646;transition:opacity .15s}' +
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
    head.appendChild(style);

    const pv = doc.createElement('video');
    pv.id = 'pip-video';
    pv.muted = true;
    pv.autoplay = true;
    pv.playsInline = true;
    pv.setAttribute('playsinline', '');
    pv.setAttribute('muted', '');
    pv.setAttribute('autoplay', '');
    body.appendChild(pv);

    const ui = doc.createElement('div');
    ui.id = 'hl-pip-ui';

    const back = doc.createElement('button');
    back.type = 'button';
    back.id = 'pip-back';
    back.appendChild(mkSvg(
      doc,
      { width: '14', height: '14', viewBox: '0 0 14 14', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.4', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' },
      [
        ['rect', { x: '1', y: '2', width: '12', height: '10', rx: '1.6' }],
        ['path', { d: 'M7.2 4.8 4.6 7l2.6 2.2M4.8 7h4.4' }],
      ]
    ));

    const close = doc.createElement('button');
    close.type = 'button';
    close.id = 'pip-close';
    close.appendChild(mkSvg(
      doc,
      { width: '14', height: '14', viewBox: '0 0 14 14', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.4', 'stroke-linecap': 'round', 'aria-hidden': 'true' },
      [
        ['path', { d: 'M3.2 3.2 10.8 10.8M10.8 3.2 3.2 10.8' }],
      ]
    ));

    const playBtn = doc.createElement('button');
    playBtn.type = 'button';
    playBtn.id = 'pip-play';
    playBtn.appendChild(mkSvg(
      doc,
      { class: 'i-play', width: '20', height: '20', viewBox: '0 0 20 20', fill: 'currentColor', 'aria-hidden': 'true' },
      [
        ['path', { d: 'M6.5 4.2v11.6L16 10z' }],
      ]
    ));
    playBtn.appendChild(mkSvg(
      doc,
      { class: 'i-pause', width: '20', height: '20', viewBox: '0 0 20 20', fill: 'currentColor', 'aria-hidden': 'true' },
      [
        ['rect', { x: '5', y: '4', width: '3.6', height: '12', rx: '0.8' }],
        ['rect', { x: '11.4', y: '4', width: '3.6', height: '12', rx: '0.8' }],
      ]
    ));

    const bar = doc.createElement('div');
    bar.id = 'pip-bar';
    const track = doc.createElement('div');
    track.id = 'pip-track';
    const fill = doc.createElement('div');
    fill.id = 'pip-fill';
    track.appendChild(fill);
    bar.appendChild(track);
    ui.appendChild(back);
    ui.appendChild(close);
    ui.appendChild(playBtn);
    ui.appendChild(bar);
    body.appendChild(ui);

    const labels = cfg.labels || {};
    const backLabel = labels.back || 'Back to tab';
    const closeLabel = labels.close || 'Close';
    const playLabel = labels.play || 'Play';
    const pauseLabel = labels.pause || 'Pause';
    back.title = backLabel;
    back.setAttribute('aria-label', backLabel);
    close.title = closeLabel;
    close.setAttribute('aria-label', closeLabel);

    const state = {
      v: v,
      pop: pop,
      pv: pv,
      ui: ui,
      labels: labels,
      stream: null,
      listeners: [],
      idleT: null,
      lastTime: 0,
      closed: false,
      placeholderEl: null,
      phListeners: [],
      phRO: null,
      phTimer: null,
    };

    const add = (target, type, fn, opts) => {
      if (!target || !target.addEventListener) return;
      target.addEventListener(type, fn, opts);
      state.listeners.push([target, type, fn, opts]);
    };

    const capturePoster = () => {
      try {
        if (!(v.videoWidth > 0 && v.videoHeight > 0 && v.readyState >= 2)) return;
        const maxW = 640;
        const scale = v.videoWidth > maxW ? maxW / v.videoWidth : 1;
        const canvas = doc.createElement('canvas');
        canvas.width = Math.max(1, Math.round(v.videoWidth * scale));
        canvas.height = Math.max(1, Math.round(v.videoHeight * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
        pv.poster = canvas.toDataURL('image/jpeg', 0.85);
      } catch (e) {}
    };

    const bindStream = (isInitial) => {
      try {
        const fn = v.captureStream || v.mozCaptureStream;
        if (typeof fn !== 'function') throw new Error('captureStream unavailable');
        const nextStream = fn.call(v);
        if (!nextStream) throw new Error('empty stream');
        const oldStream = state.stream;
        state.stream = nextStream;
        pv.srcObject = nextStream;
        if (pv.play) {
          const p = pv.play();
          if (p && p.catch) p.catch(() => {});
        }
        if (oldStream && oldStream !== nextStream) stopStream(oldStream);
        try {
          const tracks = nextStream.getTracks ? nextStream.getTracks() : [];
          for (const tr of tracks) {
            if (tr && tr.addEventListener) {
              tr.addEventListener('ended', () => {
                if (state.closed || state.stream !== nextStream) return;
                if (!v.paused && !v.ended) bindStream(false);
              });
            }
          }
        } catch (e) {}
        return true;
      } catch (e) {
        if (isInitial) {
          try { if (!pop.closed) pop.close(); } catch (err) {}
          postIpc({ cmd: 'pip_mirror_failed', fallbackSrc: v.currentSrc || v.src || '' });
        }
        return false;
      }
    };

    if (v.paused) capturePoster();
    if (!bindStream(true)) return false;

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
    const syncDurationBar = () => {
      const d = v.duration;
      const finite = d > 0 && isFinite(d);
      bar.style.display = finite ? '' : 'none';
    };
    const updateFill = () => {
      const d = v.duration;
      const finite = d > 0 && isFinite(d);
      bar.style.display = finite ? '' : 'none';
      const r = finite ? (v.currentTime || 0) / d : 0;
      fill.style.width = Math.min(100, Math.max(0, r * 100)) + '%';
    };
    const togglePlay = () => {
      if (v.paused) {
        if (!hasLiveTrack(state.stream)) bindStream(false);
        const p = v.play();
        if (p && p.catch) p.catch(() => {});
      } else {
        v.pause();
      }
    };

    syncPlaying();
    updateFill();

    add(v, 'play', () => { syncPlaying(); });
    add(v, 'playing', () => {
      syncPlaying();
      if (!hasLiveTrack(state.stream)) bindStream(false);
    });
    add(v, 'pause', () => { syncPlaying(); });
    add(v, 'ended', () => { syncPlaying(); updateFill(); });
    add(v, 'durationchange', syncDurationBar);
    add(v, 'loadedmetadata', () => {
      syncDurationBar();
      updateFill();
      if (!hasLiveTrack(state.stream)) bindStream(false);
    });
    add(v, 'seeked', () => {
      updateFill();
      if (v.paused) capturePoster();
    });
    add(v, 'timeupdate', () => {
      const now = Date.now();
      if (now - state.lastTime < 250) return;
      state.lastTime = now;
      updateFill();
    });

    add(playBtn, 'click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      togglePlay();
    });
    add(back, 'click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      postIpc({ cmd: 'pip_back' });
    });
    add(close, 'click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      postIpc({ cmd: 'pip_close' });
    });

    let dragging = false;
    const seek = (e) => {
      const r = bar.getBoundingClientRect();
      if (!r.width) return;
      const ratio = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
      if (v.duration > 0 && isFinite(v.duration)) {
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

    add(doc, 'mousedown', (e) => {
      if (e.button !== 0) return;
      const t = e.target;
      if (t && t.closest && t.closest('button,#pip-bar')) return;
      postIpc({ cmd: 'pip_drag' });
    });

    const wake = () => {
      ui.classList.remove('idle');
      if (state.idleT) { clearTimeout(state.idleT); state.idleT = null; }
      state.idleT = setTimeout(() => {
        ui.classList.add('idle');
        state.idleT = null;
      }, 2000);
    };
    add(doc, 'mousemove', wake);
    add(doc, 'keydown', (e) => {
      wake();
      if (e.key === ' ' || e.key === 'k' || e.key === 'K') {
        e.preventDefault();
        togglePlay();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        postIpc({ cmd: 'pip_close' });
      } else if (e.key === 'm' || e.key === 'M') {
        e.preventDefault();
        v.muted = !v.muted;
      } else if (e.key === 'ArrowLeft') {
        if (v.duration > 0 && isFinite(v.duration)) {
          e.preventDefault();
          try { v.currentTime = Math.max(0, (v.currentTime || 0) - 5); } catch (err) {}
        }
      } else if (e.key === 'ArrowRight') {
        if (v.duration > 0 && isFinite(v.duration)) {
          e.preventDefault();
          try { v.currentTime = Math.min(v.duration, (v.currentTime || 0) + 5); } catch (err) {}
        }
      }
    });

    const onPopClose = () => {
      if (state.closed) return;
      window.__hlPipMirrorClose();
      postIpc({ cmd: 'pip_close' });
    };
    add(pop, 'pagehide', onPopClose);
    add(pop, 'beforeunload', onPopClose);
    add(window, 'pagehide', onPopClose);

    window.__hlPipMirror = state;
    window.__hlPipAttached = true;
    if (cfg.placeholder !== false) {
      mountPlaceholder(state);
    }
    wake();
    return true;
  };

  window.__hlPipReturn = function (cfg) {
    cfg = cfg || {};
    let v = window.__hlPipFallbackVideo || null;
    window.__hlPipFallbackVideo = null;
    if ((!v || !v.isConnected) && cfg.src) {
      for (const x of allVideos()) {
        if (x.currentSrc === cfg.src || x.src === cfg.src) { v = x; break; }
      }
    }
    if (!v) return false;
    const t = Number(cfg.time);
    if (isFinite(t) && t >= 0) {
      try {
        const d = v.duration;
        v.currentTime = (d > 0 && isFinite(d)) ? Math.min(t, d) : t;
      } catch (e) {}
    }
    if (cfg.play) {
      try {
        const p = v.play();
        if (p && p.catch) p.catch(() => {});
      } catch (e) {}
    }
    return true;
  };
})();
