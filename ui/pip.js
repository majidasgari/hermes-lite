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

  window.__hlPipPageAttach = function (cfg) {
    cfg = cfg || {};
    const labels = cfg.labels || {};
    const post = (o) => {
      try {
        if (window.ipc && window.ipc.postMessage) {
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
      const state = {
        v: v,
        listeners: [],
        prevSiblings: [],
        ancestors: [],
        idleT: null,
        pollT: null,
        hadVideoStyle: v.hasAttribute('style'),
        prevVideoStyle: v.getAttribute('style') || '',
        prevHtmlBg: document.documentElement ? document.documentElement.style.background : '',
        hadBody: !!document.body,
        prevBodyOverflow: document.body ? document.body.style.overflow : '',
        btn: null,
        prevBtnDisplay: '',
        ui: null,
        style: null,
        lastTime: 0,
      };
      window.__hlPipState = state;

      // Isolate the player: dark backdrop, hide siblings along the parent chain, neutralize
      // ancestor containing-block properties (transform/contain/overflow) and pin the video
      // over the whole window. Every change is recorded so Detach can undo it exactly.
      if (document.documentElement) document.documentElement.style.background = '#000';
      if (document.body) document.body.style.overflow = 'hidden';
      let cur = v;
      while (cur && cur !== document.body && cur.parentElement) {
        for (const ch of cur.parentElement.children) {
          if (ch === cur) continue;
          state.prevSiblings.push({ el: ch, visibility: ch.style.visibility });
          ch.style.visibility = 'hidden';
        }
        cur = cur.parentElement;
        if (cur && cur !== document.documentElement) {
          cur.setAttribute('data-hl-pip-anc', '1');
          state.ancestors.push(cur);
        }
      }
      v.setAttribute('data-hl-pip-active', '1');
      // Write the attribute directly (instead of CSSOM `style.cssText`) so Detach can
      // restore/remove the original attribute without leaving a stale empty `style=""`.
      const prevStyle = state.prevVideoStyle.trim();
      const baseStyle = prevStyle ? (prevStyle.endsWith(';') ? prevStyle : prevStyle + ';') : '';
      v.setAttribute('style', baseStyle +
        'position:fixed!important;inset:0!important;width:100vw!important;height:100vh!important;' +
        'max-width:none!important;object-fit:contain!important;z-index:2147483646!important;' +
        'background:#000!important;');

      // Keep the hover overlay button hidden while the tab lives in the PiP window.
      const hoverBtn = document.getElementById('hl-pip-btn');
      if (hoverBtn) {
        state.btn = hoverBtn;
        state.prevBtnDisplay = hoverBtn.style.display;
        hoverBtn.style.display = 'none';
      }

      // Same toolbar appearance/behaviour as ui/pip-player.html.
      const style = document.createElement('style');
      style.id = 'hl-pip-style';
      style.textContent =
        '[data-hl-pip-anc="1"]{transform:none!important;filter:none!important;perspective:none!important;' +
        'contain:none!important;clip-path:none!important;mask:none!important;overflow:visible!important;' +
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

      const add = (target, type, fn, opts) => {
        target.addEventListener(type, fn, opts);
        state.listeners.push([target, type, fn, opts]);
      };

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
    for (let i = state.prevSiblings.length - 1; i >= 0; i--) {
      const rec = state.prevSiblings[i];
      try {
        rec.el.style.visibility = rec.visibility || '';
        if (!rec.el.getAttribute('style')) rec.el.removeAttribute('style');
      } catch (e) {}
    }
    for (const anc of state.ancestors || []) {
      try { anc.removeAttribute('data-hl-pip-anc'); } catch (e) {}
    }
    try { state.v.removeAttribute('data-hl-pip-active'); } catch (e) {}
    try {
      if (state.hadVideoStyle) state.v.setAttribute('style', state.prevVideoStyle);
      else state.v.removeAttribute('style');
    } catch (e) {}
    try {
      if (document.documentElement) {
        document.documentElement.style.background = state.prevHtmlBg || '';
        if (!document.documentElement.getAttribute('style')) {
          document.documentElement.removeAttribute('style');
        }
      }
      if (state.hadBody && document.body) {
        document.body.style.overflow = state.prevBodyOverflow || '';
        if (!document.body.getAttribute('style')) document.body.removeAttribute('style');
      }
    } catch (e) {}
    if (state.btn && state.btn.style) {
      state.btn.style.display = state.prevBtnDisplay || '';
    }
    window.__hlPipAttached = false;
    window.__hlPipState = null;
    try { window.dispatchEvent(new Event('resize')); } catch (e) {}
  };
})();
