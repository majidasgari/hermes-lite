/* Hermes Lite — Picture-in-Picture helpers.
 * No auto-run: it only defines functions on window.
 *  - window.__hlPipInstall(opts): injected into web tabs by src/main.rs on page load.
 *  - window.__hlPipRequest / __hlPipRestore: page-side request and restore from the source tab.
 *  - window.__hlPipPageAttach(cfg): runs in the PiP window's page copy (mode "page"). */
(function () {
  'use strict';

  function pipSvg() {
    return '<svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" aria-hidden="true">' +
      '<rect x="1.2" y="2.4" width="11.6" height="9.2" rx="1.5"/>' +
      '<rect x="7.2" y="7.4" width="4.2" height="3" rx="0.8" fill="currentColor" stroke="none"/>' +
      '</svg>';
  }

  window.__hlPipInstall = function (opts) {
    if (window.__hlPipInstalled) return;
    window.__hlPipInstalled = true;
    opts = opts || {};
    const label = opts.label || 'Picture in picture';

    const btn = document.createElement('button');
    btn.id = 'hl-pip-btn';
    btn.type = 'button';
    btn.title = label;
    btn.setAttribute('aria-label', label);
    btn.innerHTML = pipSvg();
    btn.style.cssText =
      'position:fixed;z-index:2147483647;width:28px;height:28px;padding:0;border:0;border-radius:50%;' +
      'background:rgba(0,0,0,.6);color:#fff;display:none;align-items:center;justify-content:center;' +
      'cursor:pointer;box-shadow:0 1px 4px rgba(0,0,0,.4);';
    document.documentElement.appendChild(btn);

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
    const showFor = (v) => {
      const r = v.getBoundingClientRect();
      if (r.bottom < 0 || r.top > window.innerHeight) { hideNow(); return; }
      current = v;
      btn.style.left = Math.max(4, r.right - 36) + 'px';
      btn.style.top = (r.top + 8) + 'px';
      btn.style.display = 'flex';
    };
    const reposition = () => {
      if (btn.style.display === 'none') return;
      const v = current;
      if (!v || !v.videoWidth) { hideNow(); return; }
      const r = v.getBoundingClientRect();
      if (r.bottom < 0 || r.top > window.innerHeight) { hideNow(); return; }
      btn.style.left = Math.max(4, r.right - 36) + 'px';
      btn.style.top = (r.top + 8) + 'px';
    };

    document.addEventListener('mouseover', (e) => {
      const t = e.target;
      if (!t || t.tagName !== 'VIDEO') return;
      if (!(t.videoWidth >= 160 && t.videoWidth > 0)) return;
      if (btn.__hideT) { clearTimeout(btn.__hideT); btn.__hideT = null; }
      showFor(t);
    }, true);

    document.addEventListener('mouseout', (e) => {
      if (!current) return;
      const to = e.relatedTarget;
      if (to === btn || (to && btn.contains && btn.contains(to)) || to === current) return;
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
    let v = null;
    if (opts.video) {
      v = opts.video;
    } else {
      const vids = document.querySelectorAll('video');
      if (opts.src) {
        for (const x of vids) {
          if (x.currentSrc === opts.src || x.src === opts.src) { v = x; break; }
        }
      }
      if (!v) {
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
    for (const x of document.querySelectorAll('video')) x.removeAttribute('data-hl-pip');
    v.setAttribute('data-hl-pip', '1');
    window.__hlPipLastSrc = payload.src;
    try { v.pause(); } catch (e) {}
    try {
      if (window.ipc && window.ipc.postMessage) {
        window.ipc.postMessage(JSON.stringify(payload));
      }
    } catch (e) {}
    return true;
  };

  window.__hlPipRestore = function (cfg) {
    cfg = cfg || {};
    const v = document.querySelector('video[data-hl-pip="1"]');
    if (!v) return false;
    try {
      const d = v.duration;
      const t = Math.max(0, Number(cfg.time) || 0);
      v.currentTime = (d > 0 && d === d) ? Math.min(t, d) : t;
    } catch (e) {}
    if (cfg.play) {
      try {
        const p = v.play();
        if (p && p.catch) p.catch(() => {});
      } catch (e) {}
    }
    v.removeAttribute('data-hl-pip');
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
    const clamp01 = (x) => Math.min(1, Math.max(0, x));

    const pick = () => {
      const vids = document.querySelectorAll('video');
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

    const attach = (v) => {
      try {
        const d = v.duration;
        let t = Math.max(0, Number(cfg.time) || 0);
        if (d > 0 && d === d) t = Math.min(t, d);
        v.currentTime = t;
      } catch (e) {}
      try {
        const rate = Number(cfg.rate);
        v.playbackRate = Math.min(4, Math.max(0.25, Number.isFinite(rate) ? rate : 1));
        const vol = Number(cfg.volume);
        v.volume = clamp01(Number.isFinite(vol) ? vol : 1);
        v.muted = !!cfg.muted;
      } catch (e) {}
      if (!cfg.paused) {
        try {
          const p = v.play();
          if (p && p.catch) p.catch(() => {});
        } catch (e) {}
      }

      // Isolate the player: dark backdrop, hide siblings all the way up the chain, then
      // pin the video over the whole window. Works for videos inside shadow roots too
      // (the parent walk simply stops at the shadow boundary).
      document.documentElement.style.background = '#000';
      if (document.body) document.body.style.overflow = 'hidden';
      try { v.scrollIntoView(); } catch (e) {}
      let cur = v;
      while (cur && cur !== document.body && cur.parentElement) {
        for (const ch of cur.parentElement.children) {
          if (ch !== cur) ch.style.visibility = 'hidden';
        }
        cur = cur.parentElement;
      }
      v.style.cssText +=
        ';position:fixed!important;inset:0!important;width:100vw!important;height:100vh!important;' +
        'max-width:none!important;object-fit:contain!important;z-index:2147483646!important;' +
        'background:#000!important;';

      // Minimal toolbar (back + close) — the site's own controls stay in place.
      if (!document.getElementById('hl-pip-ui')) {
        const style = document.createElement('style');
        style.id = 'hl-pip-style';
        style.textContent =
          '#hl-pip-ui{position:fixed;top:10px;right:10px;display:flex;gap:6px;z-index:2147483647;' +
          'pointer-events:none;opacity:1;transition:opacity .15s}' +
          '#hl-pip-ui.idle{opacity:0}' +
          '#hl-pip-ui.idle button{pointer-events:none}' +
          '#hl-pip-ui button{pointer-events:auto;width:28px;height:28px;padding:0;border:0;border-radius:50%;' +
          'background:rgba(0,0,0,.55);color:#fff;display:flex;align-items:center;justify-content:center;' +
          'cursor:pointer;box-shadow:0 1px 4px rgba(0,0,0,.4)}';
        (document.head || document.documentElement).appendChild(style);

        const ui = document.createElement('div');
        ui.id = 'hl-pip-ui';

        const back = document.createElement('button');
        back.type = 'button';
        back.id = 'pip-back';
        back.title = labels.back || 'Back to tab';
        back.setAttribute('aria-label', back.title);
        back.innerHTML =
          '<svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.4" ' +
          'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
          '<rect x="1" y="2" width="12" height="10" rx="1.6"/>' +
          '<path d="M7.2 4.8 4.6 7l2.6 2.2M4.8 7h4.4"/></svg>';
        back.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          post({ cmd: 'pip_back' });
        });

        const close = document.createElement('button');
        close.type = 'button';
        close.id = 'pip-close';
        close.title = labels.close || 'Close';
        close.setAttribute('aria-label', close.title);
        close.innerHTML =
          '<svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.4" ' +
          'stroke-linecap="round" aria-hidden="true">' +
          '<path d="M3.2 3.2 10.8 10.8M10.8 3.2 3.2 10.8"/></svg>';
        close.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          post({ cmd: 'pip_close' });
        });

        ui.append(back, close);
        (document.body || document.documentElement).appendChild(ui);

        let idleT = null;
        const wake = () => {
          ui.classList.remove('idle');
          if (idleT) clearTimeout(idleT);
          idleT = setTimeout(() => ui.classList.add('idle'), 2000);
        };
        document.addEventListener('mousemove', wake, true);
        wake();
      }

      v.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        post({ cmd: 'pip_drag' });
      });

      let lastTime = 0;
      const report = () => post({
        cmd: 'pip_time',
        time: v.currentTime || 0,
        paused: !!(v.paused || v.ended),
        duration: v.duration || 0,
      });
      v.addEventListener('timeupdate', () => {
        const now = Date.now();
        if (now - lastTime < 250) return;
        lastTime = now;
        report();
      });
      for (const name of ['play', 'pause', 'seeked', 'ended']) {
        v.addEventListener(name, report);
      }
    };

    const first = pick();
    if (first) { attach(first); return; }
    let tries = 0;
    const timer = setInterval(() => {
      tries++;
      const v = pick();
      if (v) { clearInterval(timer); attach(v); }
      else if (tries >= 100) clearInterval(timer);
    }, 200);
  };
})();
