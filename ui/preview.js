function (o) {
  const st = window.__hl || (window.__hl = { n: 0, refs: new Map() });
  const collapse = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return false;
    const cs = getComputedStyle(el);
    return cs.visibility !== 'hidden' && cs.display !== 'none' && cs.opacity !== '0';
  };
  const roleOf = (el) => el.getAttribute('role') || el.tagName.toLowerCase();
  const labelOf = (el) => {
    let t = el.getAttribute('aria-label') || '';
    if (!t) t = el.getAttribute('title') || el.getAttribute('placeholder') || el.getAttribute('alt') || '';
    if (!t) t = el.innerText || el.textContent || '';
    if (!t) t = el.getAttribute('name') || el.id || '';
    return collapse(t).slice(0, 80);
  };
  const valueOf = (el) => {
    const tag = el.tagName;
    if (tag === 'INPUT') {
      const type = (el.type || '').toLowerCase();
      if (type === 'password') return undefined;
      if (type === 'checkbox' || type === 'radio') return el.checked ? 'checked' : 'unchecked';
      return String(el.value || '').slice(0, 80);
    }
    if (tag === 'SELECT' || tag === 'TEXTAREA') return String(el.value || '').slice(0, 80);
    if (el.isContentEditable) return collapse(el.textContent).slice(0, 80);
    return undefined;
  };
  const refOf = (el) => {
    const prev = el.__hlRef;
    if (prev && st.refs.get(prev) === el) return prev;
    const tag = el.tagName;
    const p = tag === 'A' ? 'link' : tag === 'BUTTON' ? 'btn' : tag === 'INPUT' ? 'input'
      : tag === 'SELECT' ? 'select' : tag === 'TEXTAREA' ? 'textarea' : 'el';
    const ref = p + '-' + (++st.n);
    el.__hlRef = ref;
    st.refs.set(ref, el);
    return ref;
  };
  const info = (el) => {
    const out = { ref: refOf(el), role: roleOf(el), label: labelOf(el) };
    if (el.id) out.selector = '#' + el.id;
    const v = valueOf(el);
    if (v !== undefined) out.value = v;
    if (el.disabled || el.getAttribute('aria-disabled') === 'true') out.disabled = true;
    return out;
  };
  const resolve = (o) => {
    if (o.ref) {
      const el = st.refs.get(o.ref);
      if (!el || !el.isConnected) throw new Error('stale ref ' + o.ref + ' — call elements again');
      return el;
    }
    if (o.selector) {
      const el = document.querySelector(o.selector);
      if (!el) throw new Error('no element matches selector ' + o.selector);
      return el;
    }
    throw new Error('needs a ref from elements or a CSS selector');
  };
  const survey = (o) => {
    const max = Math.min(Math.max(Number(o.max) || 200, 1), 1000);
    const sel = 'a[href],button,input:not([type="hidden"]),select,textarea,summary,[contenteditable="true"],[onclick],[tabindex]:not([tabindex="-1"]),[role="button"],[role="link"],[role="tab"],[role="menuitem"],[role="checkbox"],[role="radio"],[role="switch"],[role="option"],[role="combobox"],[role="textbox"],[role="searchbox"]';
    const elements = [];
    for (const el of document.querySelectorAll(sel)) {
      if (!visible(el)) continue;
      elements.push(info(el));
      if (elements.length >= max) break;
    }
    return { success: true, url: location.href, title: document.title, count: elements.length, elements };
  };
  const fire = (el, type, Ctor, init) => {
    const E = Ctor || MouseEvent;
    el.dispatchEvent(new E(type, Object.assign({ bubbles: true, cancelable: true, view: window }, init || {})));
  };
  const typed = (el, text) => {
    if (el.isContentEditable) {
      el.textContent = text;
      fire(el, 'input', InputEvent, { data: text, inputType: 'insertText' });
      return true;
    }
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype
      : el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    const desc = Object.getOwnPropertyDescriptor(proto, 'value');
    if (desc && desc.set) desc.set.call(el, text); else el.value = text;
    fire(el, 'input', InputEvent, { data: text, inputType: 'insertText' });
    fire(el, 'change', Event);
    return true;
  };
  const keyEvents = (el, key) => {
    const init = { key, code: key };
    fire(el, 'keydown', KeyboardEvent, init);
    fire(el, 'keypress', KeyboardEvent, init);
    fire(el, 'keyup', KeyboardEvent, init);
  };
  const submit = (el) => {
    const form = el.form || (el.closest && el.closest('form'));
    if (form && form.requestSubmit) { form.requestSubmit(); return true; }
    keyEvents(el, 'Enter');
    return false;
  };
  const pos = () => ({ url: location.href, title: document.title });
  const glow = (el, kind) => {
    try {
      const r = el.getBoundingClientRect();
      if (r.width <= 0 && r.height <= 0) return;
      const d = document.createElement('div');
      const pad = 3;
      d.style.cssText = 'position:fixed;box-sizing:border-box;pointer-events:none;z-index:2147483647;'
        + 'border:2px solid #3b82f6;border-radius:5px;transition:opacity .3s ease;opacity:1;'
        + 'left:' + Math.max(0, r.left - pad) + 'px;top:' + Math.max(0, r.top - pad) + 'px;'
        + 'width:' + Math.max(2, r.width + pad * 2) + 'px;height:' + Math.max(2, r.height + pad * 2) + 'px;'
        + 'background:' + (kind === 'type' ? 'rgba(59,130,246,.12)' : 'rgba(59,130,246,.06)') + ';'
        + 'box-shadow:0 0 0 4px rgba(59,130,246,.18);';
      if (kind) {
        const tag = document.createElement('div');
        tag.textContent = String(kind).slice(0, 14);
        const below = r.top < 24;
        tag.style.cssText = 'position:absolute;left:-2px;background:#3b82f6;color:#fff;'
          + 'font:600 10px/16px sans-serif;padding:0 5px;white-space:nowrap;'
          + (below ? 'bottom:-20px;border-radius:0 4px 4px 4px;' : 'top:-20px;border-radius:4px 4px 4px 0;');
        d.appendChild(tag);
      }
      document.documentElement.appendChild(d);
      setTimeout(() => { d.style.opacity = '0'; }, 900);
      setTimeout(() => d.remove(), 1300);
    } catch (e) { /* ignore */ }
  };
  let out;
  try {
    const action = String(o.action || '').toLowerCase();
    if (action === 'elements') {
      out = survey(o);
    } else if (action === 'click') {
      const el = resolve(o);
      if (el.scrollIntoView) el.scrollIntoView({ block: 'center', inline: 'center' });
      glow(el, 'click');
      if (el.focus) { try { el.focus({ preventScroll: true }); } catch (e) { /* ignore */ } }
      if (o.dry) {
        // Dry run: only scroll + glow + focus. No synthetic event is dispatched —
        // the trusted QTest click is driven by the bridge instead.
        out = Object.assign({ success: true, acted: el.tagName.toLowerCase() + ' ' + labelOf(el) }, pos());
      } else {
        fire(el, 'pointerdown', PointerEvent);
        fire(el, 'mousedown', MouseEvent);
        fire(el, 'pointerup', PointerEvent);
        fire(el, 'mouseup', MouseEvent);
        el.click();
        out = Object.assign({ success: true, acted: el.tagName.toLowerCase() + ' ' + labelOf(el) }, pos());
      }
    } else if (action === 'locate') {
      const el = resolve(o);
      if (el.scrollIntoView) el.scrollIntoView({ block: 'center', inline: 'center' });
      const r = el.getBoundingClientRect();
      out = Object.assign({ success: true, x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }, pos());
    } else if (action === 'hover') {
      const el = resolve(o);
      glow(el, 'hover');
      fire(el, 'mouseover');
      fire(el, 'mouseenter');
      fire(el, 'mousemove');
      out = Object.assign({ success: true, acted: el.tagName.toLowerCase() + ' ' + labelOf(el) }, pos());
    } else if (action === 'type') {
      const el = resolve(o);
      if (el.scrollIntoView) el.scrollIntoView({ block: 'center', inline: 'center' });
      glow(el, 'type');
      if (el.focus) { try { el.focus({ preventScroll: true }); } catch (e) { /* ignore */ } }
      typed(el, String(o.text == null ? '' : o.text));
      let submitted = false;
      if (o.submit) submitted = submit(el);
      out = Object.assign({ success: true, acted: el.tagName.toLowerCase() + ' ' + labelOf(el), submitted }, pos());
    } else if (action === 'press') {
      const el = (o.ref || o.selector) ? resolve(o) : (document.activeElement || document.body);
      glow(el, String(o.key || 'Enter'));
      if (el.focus) { try { el.focus({ preventScroll: true }); } catch (e) { /* ignore */ } }
      const key = String(o.key || 'Enter');
      let submitted = false;
      if (key === 'Enter' && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') && (el.form || el.closest('form'))) submitted = submit(el);
      keyEvents(el, key);
      out = Object.assign({ success: true, acted: el.tagName.toLowerCase() + ' ' + key, submitted }, pos());
    } else if (action === 'scroll') {
      const vh = window.innerHeight || document.documentElement.clientHeight || 600;
      if (o.to === 'top') window.scrollTo(0, 0);
      else if (o.to === 'bottom') window.scrollTo(0, document.documentElement.scrollHeight || document.body.scrollHeight);
      else window.scrollBy(0, Number(o.amount) || Math.round(vh * 0.9));
      out = Object.assign({ success: true, scrollY: window.scrollY }, pos());
    } else {
      out = { success: false, error: 'unknown preview action: ' + action };
    }
  } catch (e) {
    out = Object.assign({ success: false, error: String((e && e.message) || e) }, pos());
  }
  return out;
}
