// hermes-lite UI: speaks ACP JSON-RPC to the Rust shell, renders chat Antigravity-style.
(() => {
  const $ = (s) => document.querySelector(s);
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  };
  const send = (msg) => window.ipc.postMessage(JSON.stringify(msg));
  const sendRaw = (obj) => send({ cmd: 'acp', line: JSON.stringify(obj) });
  const RTL = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
  const ARROW = '<svg viewBox="0 0 16 16" width="16" height="16"><path d="M8 13V3M3.5 7.5 8 3l4.5 4.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const STOP = '<svg viewBox="0 0 16 16" width="16" height="16"><rect x="4" y="4" width="8" height="8" rx="1.5" fill="currentColor"/></svg>';
  const KIND_ICON = { execute: '>_', read: '▤', edit: '✎', delete: '⌫', search: '⌕', think: '✻', fetch: '⇣' };
  const MAX_SVG = '<svg width="12" height="12" viewBox="0 0 12 12"><rect x="2.2" y="2.2" width="7.6" height="7.6" rx="1.4" fill="none" stroke="currentColor" stroke-width="1.1"/></svg>';
  const RESTORE_SVG = '<svg width="12" height="12" viewBox="0 0 12 12"><rect x="2" y="3.6" width="6.4" height="6.4" rx="1.2" fill="none" stroke="currentColor" stroke-width="1.1"/><path d="M4.2 3.4V2.6a1.2 1.2 0 0 1 1.2-1.2h4a1.2 1.2 0 0 1 1.2 1.2v4a1.2 1.2 0 0 1-1.2 1.2h-.8" fill="none" stroke="currentColor" stroke-width="1.1"/></svg>';

  const input = $('#input');
  const sendBtn = $('#send');
  const scrollBox = $('#scroll');
  const msgsHost = $('#msgs');
  const hero = $('#hero');
  const attachBox = $('#attachments');

  // ---------- state ----------
  const I18N = {
    en: {
      appTitle: 'Hermes Lite by Max.',
      toggleSidebar: 'Toggle sidebar', minimize: 'Minimize', maximize: 'Maximize', restore: 'Restore', close: 'Close',
      newConversation: 'New Conversation', projects: 'Projects', newProject: 'New Project', conversations: 'Conversations',
      showArchived: 'Show archived', groupByProject: 'Group by project', settings: 'Settings',
      greeting: 'Hey Max, what should we build today?', hideSnow: 'Hide snow ×',
      askAnything: 'Ask anything…', queueMessage: 'Queue a message…', steerReply: 'Steer the current reply…',
      attachImages: 'Attach images', project: 'Project', noProject: 'No Project', model: 'Model', send: 'Send', done: 'Done',
      font: 'Font', codeFont: 'Code font', fontSize: 'Font size', theme: 'Theme', light: 'Light', dark: 'Dark', language: 'Language',
      autoCollapse: 'Auto-collapse thinking', steerSetting: 'Send immediately while replying (steer)', snow: 'Snow',
      showProjects: 'Show projects above Conversations', copy: 'Copy', copied: 'Copied', thinking: 'Thinking',
      reviewTitle: 'Self-improvement review', note: 'Note', loadingModels: 'Loading models…', queued: 'Queued · {n}',
      remove: 'Remove', removeFromQueue: 'Remove from queue', noProjectLower: 'No project', archive: 'Archive', unarchive: 'Unarchive',
      moveToProject: 'Move to project…', deleteChat: 'Delete chat…', deleteTitle: 'Delete this conversation?',
      deleteBody: 'This permanently removes the chat and its messages on this machine.', cancel: 'Cancel', delete: 'Delete',
      searchProjects: 'Search projects', chooseFolder: 'Choose a folder…', projectName: 'Project name', create: 'Create',
      question: 'Question', skip: 'Skip', typeAnswer: 'Type your answer…', newChatTitle: 'New chat',
      notifyApproval: 'Approval needed', notifyQuestion: 'You have a question', notifyReady: 'Answer is ready',
      exited: 'Hermes process exited', couldNotUpdateArchive: 'Could not update archive state',
      couldNotUpdateProject: 'Could not update project', couldNotCreateProject: 'Could not create project',
      couldNotStartChat: 'Could not start a new conversation: ', deleteFailed: 'Delete failed: ',
      steerFailed: 'Steer failed: ', couldNotReadImage: 'Could not read image: ', modelSwitchFailed: 'Model switch failed: ',
      couldNotOpenChat: 'Could not open this conversation: ', attachFailed: 'Could not attach session: ',
      promptFailed: 'prompt failed', unknownError: 'unknown error', tool: 'tool',
    },
    fa: {
      appTitle: 'هرمس لایت ساخته شده توسط مکس.',
      toggleSidebar: 'نمایش/پنهان سایدبار', minimize: 'کوچک کردن', maximize: 'بزرگ کردن', restore: 'بازگردانی', close: 'بستن',
      newConversation: 'گفتگوی جدید', projects: 'پروژه‌ها', newProject: 'پروژهٔ جدید', conversations: 'گفتگوها',
      showArchived: 'نمایش آرشیو‌شده‌ها', groupByProject: 'گروه‌بندی بر اساس پروژه', settings: 'تنظیمات',
      greeting: 'سلام مکس، امروز چی بسازیم؟', hideSnow: 'پنهان‌کردن برف ×',
      askAnything: 'هر چیزی بپرس…', queueMessage: 'پیامی در صف بنویس…', steerReply: 'به پاسخ فعلی راهنمایی بده…',
      attachImages: 'پیوست تصویر', project: 'پروژه', noProject: 'بدون پروژه', model: 'مدل', send: 'ارسال', done: 'تمام',
      font: 'فونت', codeFont: 'فونت کد', fontSize: 'اندازهٔ فونت', theme: 'پوسته', light: 'روشن', dark: 'تیره', language: 'زبان',
      autoCollapse: 'جمع‌کردن خودکار تفکر', steerSetting: 'ارسال فوری حین پاسخ (راهنمایی)', snow: 'برف',
      showProjects: 'نمایش پروژه‌ها بالای گفتگوها', copy: 'کپی', copied: 'کپی شد', thinking: 'تفکر',
      reviewTitle: 'مرور خودبهبودی', note: 'یادداشت', loadingModels: 'در حال بارگذاری مدل‌ها…', queued: 'در صف · {n}',
      remove: 'حذف', removeFromQueue: 'حذف از صف', noProjectLower: 'بدون پروژه', archive: 'آرشیو', unarchive: 'خروج از آرشیو',
      moveToProject: 'انتقال به پروژه…', deleteChat: 'حذف گفتگو…', deleteTitle: 'این گفتگو حذف شود؟',
      deleteBody: 'این گفتگو و پیام‌هایش برای همیشه از این رایانه پاک می‌شود.', cancel: 'انصراف', delete: 'حذف',
      searchProjects: 'جستجوی پروژه‌ها', chooseFolder: 'انتخاب پوشه…', projectName: 'نام پروژه', create: 'ساخت',
      question: 'پرسش', skip: 'رد شدن', typeAnswer: 'پاسخت را بنویس…', newChatTitle: 'گفتگوی جدید',
      notifyApproval: 'تأیید اجرا لازم است', notifyQuestion: 'سؤالی از شما پرسیده شد', notifyReady: 'پاسخ آماده است',
      exited: 'پروسهٔ هرمس بسته شد', couldNotUpdateArchive: 'به‌روزرسانی وضعیت آرشیو ناموفق بود',
      couldNotUpdateProject: 'به‌روزرسانی پروژه ناموفق بود', couldNotCreateProject: 'ساخت پروژه ناموفق بود',
      couldNotStartChat: 'گفتگوی جدید شروع نشد: ', deleteFailed: 'حذف ناموفق بود: ',
      steerFailed: 'ارسال راهنمایی ناموفق بود: ', couldNotReadImage: 'خواندن تصویر ناموفق بود: ', modelSwitchFailed: 'تغییر مدل ناموفق بود: ',
      couldNotOpenChat: 'بازکردن گفتگو ناموفق بود: ', attachFailed: 'اتصال نشست ناموفق بود: ',
      promptFailed: 'ارسال پیام ناموفق بود', unknownError: 'خطای ناشناخته', tool: 'ابزار',
    },
  };
  let lang = 'en';
  // Hermes' clarify payload sometimes carries literal "\u200c" escapes; show the real ZWNJ.
  function unescapeU(text) {
    let out = String(text == null ? '' : text);
    for (let i = 0; i < 2 && /\\u[0-9a-fA-F]{4}/.test(out); i++) {
      out = out.replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
    }
    return out;
  }
  function t(key, vars) {
    const d = I18N[lang] || I18N.en;
    let str = d[key] != null ? d[key] : I18N.en[key] != null ? I18N.en[key] : key;
    if (vars) for (const k of Object.keys(vars)) str = str.replace('{' + k + '}', vars[k]);
    return str;
  }
  function applyLang() {
    lang = config.lang === 'fa' ? 'fa' : 'en';
    const rtl = lang === 'fa';
    document.documentElement.lang = lang;
    document.documentElement.dir = rtl ? 'rtl' : 'ltr';
    document.body.dir = rtl ? 'rtl' : 'ltr';
    document.querySelectorAll('[data-i18n]').forEach((e) => { e.textContent = t(e.dataset.i18n); });
    const tbTitle = document.getElementById('tb-title');
    if (tbTitle) tbTitle.textContent = t('appTitle');
    document.title = t('appTitle');
    document.querySelectorAll('[data-i18n-title]').forEach((e) => { e.title = t(e.dataset.i18nTitle); });
    document.querySelectorAll('[data-i18n-ph]').forEach((e) => { e.placeholder = t(e.dataset.i18nPh); });
    document.querySelectorAll('details.thought > summary').forEach((sm) => { sm.textContent = t('thinking'); });
    renderProjects();
    renderSessions();
    renderQueue(activeId ? views.get(activeId) : null);
    updateComposer();
  }
  let config = { font: 'Inter', mono: 'JetBrains Mono', size: 15, theme: 'light' };
  let cachedModels = null;
  let drafts = {};
  let draftTimer = 0;
  let projectsList = [];
  let projectFilter = null;
  let pendingProject = null;
  let projectPickerState = null;
  let snowRAF = 0;
  let snowResize = null;
  let sessionsList = [];
  let home = '';
  let activeId = null;
  let acpDead = false;
  let attachments = [];
  const views = new Map(); // sessionId -> view

  // ---------- ACP client ----------
  let nextId = 1;
  const pending = new Map();

  function rpc(method, params) {
    return new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      sendRaw({ jsonrpc: '2.0', id, method, params });
    });
  }

  window.__acpLine = (line) => {
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      return;
    }
    if (msg.id !== undefined && !msg.method) {
      const p = pending.get(msg.id);
      if (!p) return;
      pending.delete(msg.id);
      if (msg.error) p.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
      else p.resolve(msg.result || {});
    } else if (msg.method === 'session/update') {
      onUpdate(msg.params.sessionId, msg.params.update || {});
    } else if (msg.method === 'session/request_permission') {
      onPermission(msg);
    } else if (msg.method === 'elicitation/create') {
      onElicit(msg);
    } else if (msg.method && msg.id !== undefined) {
      // Unknown agent->client request: answer so the agent never hangs.
      sendRaw({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'method not supported' } });
    }
  };

  window.__acpExit = () => {
    acpDead = true;
    input.placeholder = t('exited');
    updateComposer();
  };

  // ---------- file helpers (Rust IPC) ----------
  let nextRead = 1;
  const reads = new Map();
  function readTextFile(path) {
    return new Promise((res) => {
      const id = nextRead++;
      reads.set('t' + id, res);
      send({ cmd: 'read_text', id, path });
    });
  }
  function readImageFile(path) {
    return new Promise((res) => {
      const id = nextRead++;
      reads.set('i' + id, res);
      send({ cmd: 'read_image', id, path });
    });
  }
  window.__readText = (id, value) => {
    const r = reads.get('t' + id);
    reads.delete('t' + id);
    if (r) r(value);
  };
  window.__readImage = (id, value) => {
    const r = reads.get('i' + id);
    reads.delete('i' + id);
    if (r) r(value);
  };
  function ipcPaste() {
    return new Promise((res) => {
      const id = nextIpc++;
      ipcWait.set('p' + id, res);
      send({ cmd: 'paste_image', id });
    });
  }
  window.__paste = (id, payload) => {
    const r = ipcWait.get('p' + id);
    ipcWait.delete('p' + id);
    if (r) r(payload);
  };

  // DB-backed history paging + clipboard + notifications.
  let nextIpc = 1;
  const ipcWait = new Map();
  function ipcTail(sid, before, limit, after) {
    return new Promise((res) => {
      const id = nextIpc++;
      ipcWait.set(id, res);
      send({ cmd: 'session_tail', id, sid, before, limit, after });
    });
  }
  window.__tail = (id, payload) => {
    const r = ipcWait.get(id);
    ipcWait.delete(id);
    if (r) r(payload || { rows: [], before: null });
  };
  const rawText = new WeakMap();
  function copyBtn(wrap) {
    const b = el('button', 'msg-copy');
    b.title = t('copy');
    b.innerHTML = '<svg width="14" height="14" viewBox="0 0 16 16"><rect x="5" y="5" width="8" height="8" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M3.5 10.5H3a1.5 1.5 0 0 1-1.5-1.5V3A1.5 1.5 0 0 1 3 1.5h6A1.5 1.5 0 0 1 10.5 3v.5" fill="none" stroke="currentColor" stroke-width="1.3"/></svg>';
    b.onclick = (e) => {
      e.stopPropagation();
      send({ cmd: 'copy', text: rawText.get(wrap) || '' });
      b.classList.add('done');
      b.title = t('copied');
      setTimeout(() => {
        b.classList.remove('done');
        b.title = t('copy');
      }, 1200);
    };
    wrap.appendChild(b);
    return b;
  }
  function notify(title, body) {
    send({ cmd: 'notify', title, body });
  }
  function windowFocused() {
    return !document.hidden && document.hasFocus();
  }

  // ---------- line diff ----------
  function lineDiff(before, after) {
    const A = before == null ? [] : String(before).split('\n');
    const B = after == null ? [] : String(after).split('\n');
    let s = 0;
    while (s < A.length && s < B.length && A[s] === B[s]) s++;
    let e = 0;
    while (e < A.length - s && e < B.length - s && A[A.length - 1 - e] === B[B.length - 1 - e]) e++;
    const x = A.slice(s, A.length - e);
    const y = B.slice(s, B.length - e);
    if (!x.length) return { added: y.length, removed: 0 };
    if (!y.length) return { added: 0, removed: x.length };
    // shortcut: very large rewrites report the gross change instead of a full LCS table
    if (x.length * y.length > 400000) return { added: y.length, removed: x.length };
    const dp = Array.from({ length: x.length + 1 }, () => new Uint16Array(y.length + 1));
    for (let i = 1; i <= x.length; i++) {
      for (let j = 1; j <= y.length; j++) {
        dp[i][j] = x[i - 1] === y[j - 1] ? dp[i - 1][j - 1] + 1 : Math.max(dp[i - 1][j], dp[i][j - 1]);
      }
    }
    const lcs = dp[x.length][y.length];
    return { added: y.length - lcs, removed: x.length - lcs };
  }

  // ---------- views ----------
  function ensureView(sid, cwd) {
    let v = views.get(sid);
    if (v) return v;
    const root = el('div', 'msgs-root');
    v = {
      sid, cwd: cwd || '', root, cur: null, tools: new Map(),
      busy: false, busyCount: 0, error: false, attached: false, models: null,
      loading: false, dbBefore: null, itemsLoaded: false, stick: true, lastRowId: 0,
      queued: [],
    };
    views.set(sid, v);
    return v;
  }

  function showView(v) {
    for (const child of [...msgsHost.children]) {
      if (child !== v.root) child.remove();
    }
    if (v.root.parentNode !== msgsHost) msgsHost.appendChild(v.root);
    hero.hidden = v.root.childNodes.length > 0;
    scrollBottom();
  }

  function scrollBottom() {
    scrollBox.scrollTop = scrollBox.scrollHeight;
  }

  function scrollIfActive(v) {
    if (v.sid === activeId && v.stick) scrollBottom();
  }

  // Direction is strictly per block (p / li / td / th ...): containers stay neutral so one
  // Persian sentence never flips the English paragraphs around it.
  function applyDir(root) {
    const sel = 'p, li, td, th, h1, h2, h3, h4, blockquote, .user-bubble, .what';
    root.querySelectorAll(sel).forEach(setDir);
    if (root.matches && root.matches(sel)) setDir(root);
    function setDir(b) {
      if (b.closest('pre')) return;
      let own = '';
      for (const n of b.childNodes) {
        if (n.nodeType === 3) own += n.nodeValue;
        else if (n.nodeType === 1 && !n.matches('pre, ul, ol, p, div, table, blockquote')) own += n.textContent;
      }
      b.setAttribute('dir', RTL.test(own || b.textContent || '') ? 'rtl' : 'ltr');
    }
  }

  // Image references Hermes stores in user history: "[Image attached at: path]",
  // "[Attached image: label]\nURI: path" and the native "@image:`path`" mention.
  function extractUserImages(text) {
    const imgs = [];
    let t = String(text || '');
    t = t.replace(/\[Image attached at:\s*([^\]\n]+)\]/g, (m, p) => {
      imgs.push(p.trim());
      return '';
    });
    t = t.replace(/\[Attached image:[^\]\n]*\](?:\s*\n?\s*URI:\s*([^\s]+))?/gi, (m, p) => {
      if (p) imgs.push(p.trim());
      return '';
    });
    t = t.replace(/@image:\s*`([^`]+)`/g, (m, p) => {
      imgs.push(p.trim());
      return '';
    });
    t = t.replace(/@image:(\/[^\s`]+)/g, (m, p) => {
      imgs.push(p.trim());
      return '';
    });
    t = t
      .split('\n')
      .filter((ln) => !/^\s*\[(screenshot|image|attached image)\]\s*$/i.test(ln))
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    return { text: t, imgs: [...new Set(imgs)] };
  }

  const imgCache = new Map();
  async function loadLocalImage(img) {
    const path = img.dataset.local;
    if (!path) return;
    if (imgCache.has(path)) {
      img.src = imgCache.get(path);
      return;
    }
    img.classList.add('loading');
    try {
      const r = await readImageFile(path);
      if (r && r.data) {
        const src = 'data:' + (r.mime || 'image/png') + ';base64,' + r.data;
        imgCache.set(path, src);
        img.src = src;
      } else {
        img.remove();
      }
    } catch (e) {
      img.remove();
    }
    img.classList.remove('loading');
  }

  function hydrateImages(root) {
    root.querySelectorAll('img[data-local]:not([data-loading])').forEach((img) => {
      img.dataset.loading = '1';
      loadLocalImage(img);
    });
  }

  function renderUserBubble(bubble, text, imgs) {
    bubble.textContent = text;
    applyDir(bubble);
    if (imgs && imgs.length) {
      const row = el('div', 'msg-imgs');
      for (const p of imgs) {
        const img = el('img', 'msg-img');
        img.alt = p.split('/').pop();
        img.title = p;
        img.dataset.local = p;
        row.appendChild(img);
        loadLocalImage(img);
      }
      bubble.appendChild(row);
    }
  }

  // ---------- rendering ----------
  function addUser(v, text, files) {
    const wrap = el('div', 'msg user');
    const bubble = el('div', 'user-bubble');
    wrap.appendChild(bubble);
    const ex = extractUserImages(text);
    const paths = (files || [])
      .map((f) => (typeof f === 'string' ? '' : f && f.path))
      .filter(Boolean);
    renderUserBubble(bubble, ex.text, [...new Set([...ex.imgs, ...paths])]);
    rawText.set(wrap, ex.text);
    copyBtn(wrap);
    v.root.appendChild(wrap);
    v.cur = null;
    v.stick = true;
    hero.hidden = true;
    scrollIfActive(v);
    return bubble;
  }

  function pushUserChunk(v, text) {
    if (v.cur && v.cur.kind === 'user') {
      v.cur.el.textContent += text;
      applyDir(v.cur.el);
    } else {
      const bubble = addUser(v, text);
      v.cur = { kind: 'user', el: bubble };
    }
    scrollIfActive(v);
  }

  // Background self-improvement review: one sparkle row per summary instead of a chat bubble.
  function appendReview(v, raw) {
    const text = String(raw || '').trim().replace(/^[^\p{L}\p{N}]+/u, '');
    if (!text) return;
    const m = text.match(/^Self-improvement review:?\s*/i);
    const body = m ? text.slice(m[0].length).trim() : text;
    const row = el('div', 'review');
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'rv-ic');
    svg.setAttribute('width', '15');
    svg.setAttribute('height', '15');
    svg.setAttribute('viewBox', '0 0 16 16');
    svg.innerHTML = '<path d="M8 1.2l1.5 4.1 4.1 1.5-4.1 1.5L8 12.4 6.5 8.3 2.4 6.8l4.1-1.5L8 1.2z" fill="currentColor"/><path d="M12.9 10.7l.7 1.9 1.9.7-1.9.7-.7 1.9-.7-1.9-1.9-.7 1.9-.7.7-1.9z" fill="currentColor"/>';
    row.appendChild(svg);
    const content = el('div', 'rv-body');
    const rvT = el('div', 'rv-title', m ? t('reviewTitle') : t('note'));
    rvT.setAttribute('dir', 'auto');
    content.appendChild(rvT);
    const items = el('div', 'rv-items');
    body.split(/\s*·\s*/).filter(Boolean).forEach((part, i, arr) => {
      const span = el('span', 'rv-item', part);
      span.setAttribute('dir', 'auto');
      items.appendChild(span);
      if (i < arr.length - 1) items.appendChild(el('span', 'rv-sep', ' · '));
    });
    content.appendChild(items);
    row.appendChild(content);
    v.cur = null;
    v.root.appendChild(row);
    hero.hidden = true;
    scrollIfActive(v);
  }

  // Optional: fold a Thinking block away as soon as the thought ends (assistant text,
  // tool call or turn end), so long reasoning doesn't stay in the way. Off by default.
  function closeThought(v) {
    if (config.autoCollapseThinking && v.cur && v.cur.kind === 'thought' && v.cur.box) {
      v.cur.box.open = false;
    }
  }

  function appendAssistant(v, text) {
    if (v.cur && v.cur.kind === 'thought') closeThought(v);
    if (!v.cur || v.cur.kind !== 'assistant') {
      const wrap = el('div', 'msg assistant');
      const md = el('div', 'md');
      wrap.appendChild(md);
      rawText.set(wrap, '');
      copyBtn(wrap);
      v.root.appendChild(wrap);
      v.cur = { kind: 'assistant', el: md, wrap, text: '', timer: 0 };
    }
    v.cur.text += text;
    rawText.set(v.cur.wrap, v.cur.text);
    scheduleRender(v);
  }

  function scheduleRender(v) {
    const cur = v.cur;
    if (!cur || cur.timer) return;
    cur.timer = setTimeout(() => {
      cur.timer = 0;
      cur.el.innerHTML = window.renderMarkdown(cur.text);
      applyDir(cur.el);
      hydrateImages(cur.el);
      scrollIfActive(v);
    }, 60);
  }

  function appendThought(v, text) {
    if (!v.cur || v.cur.kind !== 'thought') {
      const box = el('details', 'thought');
      box.open = true;
      box.appendChild(el('summary', '', t('thinking')));
      const body = el('div', 'body md');
      box.appendChild(body);
      v.root.appendChild(box);
      v.cur = { kind: 'thought', el: body, box, text: '', timer: 0 };
    }
    v.cur.text += text;
    scheduleRender(v);
    scrollIfActive(v);
  }

  function toolText(u) {
    const parts = [];
    for (const item of u.content || []) {
      const block = item && item.type === 'content' ? item.content : item;
      if (block && block.type === 'text' && block.text) parts.push(block.text);
    }
    return parts.join('\n').slice(0, 4000);
  }

  function diffBlocks(u) {
    const out = [];
    for (const item of u.content || []) {
      if (item && item.type === 'diff' && item.path) out.push(item);
    }
    return out;
  }

  function paintTool(v, row, status) {
    row.glyph.textContent =
      status === 'completed' ? '✓' : status === 'failed' ? '✗' : (KIND_ICON[row.kind] || '●');
    const title = row.title || 'tool';
    row.body.textContent = '';
    if (row.text) {
      const det = el('details');
      const sm = el('summary', '', title);
      sm.setAttribute('dir', 'ltr');
      const pre = el('pre', '', row.text);
      pre.setAttribute('dir', 'ltr');
      det.append(sm, pre);
      row.body.appendChild(det);
    } else {
      row.body.textContent = title;
      row.body.setAttribute('dir', 'ltr');
    }
    if (v.sid === activeId) scrollBottom();
  }

  function toolUpdate(v, u, isStart) {
    let row = v.tools.get(u.toolCallId);
    if (!row) {
      row = {
        glyph: el('span', 'glyph'), body: el('span', 'name'), root: el('div', 'tool'),
        chips: new Map(), chipsWrap: el('div', 'chips'), snapState: 'none',
      };
      row.root.append(row.glyph, row.body, row.chipsWrap);
      v.root.appendChild(row.root);
      v.tools.set(u.toolCallId, row);
    }
    if (u.kind) row.kind = u.kind;
    if (u.title) row.title = u.title;
    if (u.status) row.status = u.status;
    const text = toolText(u);
    if (text) row.text = text;
    const status = u.status || row.status || (isStart ? 'pending' : 'in_progress');
    row.status = status;

    // File-change chips: prefer the structured diff ACP sends; otherwise diff our
    // own before/after snapshot of the file.
    // shortcut: replayed history carries neither, so old sessions show no file chips.
    for (const d of diffBlocks(u)) {
      const st = lineDiff(d.oldText ?? null, d.newText ?? null);
      addFileChip(row, d.path, st.added, st.removed);
    }
    if (!row.path && u.locations && u.locations[0] && u.locations[0].path) {
      row.path = u.locations[0].path;
    }
    if (row.kind === 'edit' && row.path && !diffBlocks(u).length) {
      if (isStart && row.snapState === 'none') {
        row.snapState = 'pending';
        readTextFile(row.path).then((before) => {
          row.before = before;
          row.snapState = 'ready';
          maybeFileDiff(row);
        });
      }
      if (status === 'completed' && row.snapState !== 'done') {
        readTextFile(row.path).then((after) => {
          row.after = after;
          maybeFileDiff(row);
        });
      }
    }

    paintTool(v, row, status);
    v.cur = null;
    hero.hidden = true;
  }

  function maybeFileDiff(row) {
    if (row.snapState === 'done' || row.before === undefined || row.after === undefined) return;
    row.snapState = 'done';
    const st = lineDiff(row.before, row.after);
    if (st.added || st.removed) addFileChip(row, row.path, st.added, st.removed);
  }

  function addFileChip(row, path, added, removed) {
    let chip = row.chips.get(path);
    if (!chip) {
      chip = el('span', 'chip');
      chip.title = path;
      chip.appendChild(el('span', 'fname', path.split('/').pop()));
      chip.appendChild(el('span', 'add'));
      chip.appendChild(el('span', 'del'));
      row.chips.set(path, chip);
      row.chipsWrap.appendChild(chip);
    }
    chip.add = (chip.add || 0) + added;
    chip.del = (chip.del || 0) + removed;
    chip.children[1].textContent = chip.add ? '+' + chip.add : '';
    chip.children[2].textContent = chip.del ? '−' + chip.del : '';
  }

  function addError(v, text) {
    v.root.appendChild(el('div', 'err', text));
    v.cur = null;
    scrollIfActive(v);
  }

  // ---------- history: DB rows -> items, paged from the tail ----------
  const TAIL_LIMIT = 24;

  function toolGlyph(status, kind) {
    return status === 'completed' ? '✓' : status === 'failed' ? '✗' : (KIND_ICON[kind] || '●');
  }

  function makeChipEl(path, added, removed) {
    const chip = el('span', 'chip');
    chip.title = path;
    chip.appendChild(el('span', 'fname', path.split('/').pop()));
    chip.appendChild(el('span', 'add', added ? '+' + added : ''));
    chip.appendChild(el('span', 'del', removed ? '−' + removed : ''));
    return chip;
  }

  const TOOL_KINDS = {
    read_file: 'read', skill_view: 'read', skills_list: 'read',
    write_file: 'edit', patch: 'edit', skill_manage: 'edit',
    search_files: 'search',
    terminal: 'execute', process: 'execute', execute_code: 'execute', delegate_task: 'execute',
    web_search: 'fetch', web_extract: 'fetch', browser_navigate: 'fetch',
  };

  function parseJson(s) {
    try {
      return JSON.parse(s);
    } catch {
      return null;
    }
  }

  function dbToolTitle(name, args) {
    const a = args && typeof args === 'object' ? args : {};
    const hint = a.command || a.path || a.file_path || a.pattern || a.query || a.name || '';
    const text = hint ? String(hint).split('\n')[0].slice(0, 90) : '';
    return name + (text ? ': ' + text : '');
  }

  function dbToolOutput(content) {
    const data = parseJson(content);
    if (data && typeof data === 'object' && typeof data.output === 'string') return data.output.slice(0, 2000);
    if (data && typeof data === 'object' && typeof data.diff === 'string') return data.diff.slice(0, 2000);
    return String(content || '').slice(0, 2000);
  }

  function dbToolStatus(content) {
    const data = parseJson(content);
    if (data && typeof data === 'object' && (data.success === false || data.error)) return 'failed';
    return 'completed';
  }

  // Patch rows carry a unified diff: count +/- lines for the Hermes-style file chips.
  function addDiffChips(item, content) {
    const data = parseJson(content);
    if (!data || typeof data.diff !== 'string') return;
    const m = data.diff.match(/^(?:\+\+\+|---)\s+(?:a\/|b\/)?(\S+)/m);
    const path = (data.path && String(data.path)) || (m && m[1]) || 'file';
    let add = 0;
    let del = 0;
    for (const line of data.diff.split('\n')) {
      if (line.startsWith('+++') || line.startsWith('---')) continue;
      if (line.startsWith('+')) add++;
      else if (line.startsWith('-')) del++;
    }
    if (add || del) item.chips.set(path, { add, del });
  }

  function rowsToItems(rows) {
    const items = [];
    const byCall = new Map();
    const textOfBlock = (c) => {
      if (typeof c !== 'string') return '';
      if (c.startsWith('[')) {
        const arr = parseJson(c);
        if (Array.isArray(arr)) {
          const joined = arr.map((b) => (b && b.type === 'text' && b.text) || '').filter(Boolean).join('\n');
          if (joined) return joined;
        }
      }
      return c;
    };
    for (const r of rows || []) {
      if (r.role === 'user') {
        const text = textOfBlock(r.content);
        if (text) items.push({ type: 'user', text });
      } else if (r.role === 'assistant') {
        if (r.reasoning) items.push({ type: 'thought', text: r.reasoning });
        const text = textOfBlock(r.content);
        if (text) items.push({ type: 'assistant', text });
        const calls = parseJson(r.tool_calls);
        for (const tc of Array.isArray(calls) ? calls : []) {
          const fn = tc.function || {};
          const name = fn.name || 'tool';
          const args = typeof fn.arguments === 'string' ? parseJson(fn.arguments) : fn.arguments;
          const item = {
            type: 'tool', kind: TOOL_KINDS[name] || 'other', title: dbToolTitle(name, args),
            text: '', status: 'completed', path: (args && args.path) || '', chips: new Map(),
          };
          items.push(item);
          if (tc.id) byCall.set(tc.id, item);
        }
      } else if (r.role === 'tool') {
        const item = byCall.get(r.tool_call_id);
        if (item) {
          item.text = dbToolOutput(r.content);
          item.status = dbToolStatus(r.content);
          addDiffChips(item, r.content);
        }
      }
    }
    return items;
  }

  function historyEl(item) {
    if (item.type === 'user') {
      const wrap = el('div', 'msg user');
      const bubble = el('div', 'user-bubble');
      wrap.appendChild(bubble);
      const ex = extractUserImages(item.text);
      renderUserBubble(bubble, ex.text, ex.imgs);
      rawText.set(wrap, ex.text);
      copyBtn(wrap);
      return wrap;
    }
    if (item.type === 'assistant') {
      const wrap = el('div', 'msg assistant');
      const md = el('div', 'md');
      md.innerHTML = window.renderMarkdown(item.text);
      applyDir(md);
      hydrateImages(md);
      wrap.appendChild(md);
      rawText.set(wrap, item.text);
      copyBtn(wrap);
      return wrap;
    }
    if (item.type === 'thought') {
      const box = el('details', 'thought');
      box.appendChild(el('summary', '', t('thinking')));
      const body = el('div', 'body md');
      body.innerHTML = window.renderMarkdown(item.text);
      applyDir(body);
      hydrateImages(body);
      box.appendChild(body);
      return box;
    }
    const row = el('div', 'tool');
    const glyph = el('span', 'glyph', toolGlyph(item.status, item.kind));
    const body = el('span', 'name');
    if (item.text) {
      const det = el('details');
      const sm = el('summary', '', item.title || 'tool');
      sm.setAttribute('dir', 'ltr');
      const pre = el('pre', '', item.text);
      pre.setAttribute('dir', 'ltr');
      det.append(sm, pre);
      body.appendChild(det);
    } else {
      body.textContent = item.title || 'tool';
      body.setAttribute('dir', 'ltr');
    }
    const chips = el('div', 'chips');
    for (const [path, c] of item.chips) chips.appendChild(makeChipEl(path, c.add, c.del));
    row.append(glyph, body, chips);
    return row;
  }

  // Fast view: pull one page of rows straight from state.db (no ACP replay).
  async function loadTailPage(v, before, initial) {
    const payload = await ipcTail(v.sid, before, TAIL_LIMIT);
    const items = rowsToItems(payload.rows);
    const frag = document.createDocumentFragment();
    for (const it of items) frag.appendChild(historyEl(it));
    if (initial) {
      // A rebuild from state.db must not fold Thinking blocks the reader had open.
      const openThoughts = [...v.root.querySelectorAll('details.thought')].map((d) => d.open);
      v.root.textContent = '';
      v.root.appendChild(frag);
      if (openThoughts.length) {
        [...v.root.querySelectorAll('details.thought')].forEach((d, i) => {
          if (i < openThoughts.length) d.open = openThoughts[i];
        });
      }
      v.dbBefore = payload.before;
      v.itemsLoaded = true;
      v.lastRowId = payload.rows.length ? payload.rows[payload.rows.length - 1].id : 0;
      if (v.sid === activeId) {
        hero.hidden = v.root.childNodes.length > 0;
        v.stick = true;
        scrollBottom();
      }
    } else if (items.length) {
      const prev = scrollBox.scrollHeight;
      v.root.insertBefore(frag, v.root.firstChild);
      v.dbBefore = payload.before;
      if (v.sid === activeId) scrollBox.scrollTop += scrollBox.scrollHeight - prev;
    } else {
      v.dbBefore = null;
    }
  }

  // Cache invalidation on tab switch: fetch rows written since this view was rendered.
  // A DB-only view appends them; an attached view (its live messages have no stable DOM cursor)
  // is rebuilt from the latest tail page once it is no longer busy.
  async function refreshFromDb(v) {
    if (v.busy) return;
    try {
      if (v.attached) {
        const probe = await ipcTail(v.sid, null, 1, v.lastRowId || 0);
        const fresh = (probe.rows || []).filter((r) => r.id > (v.lastRowId || 0));
        if (!fresh.length || v.sid !== activeId || v.busy) return;
        await loadTailPage(v, null, true);
        return;
      }
      let after = v.lastRowId || 0;
      for (;;) {
        const payload = await ipcTail(v.sid, null, 200, after);
        const rows = (payload.rows || []).filter((r) => r.id > after);
        if (!rows.length) return;
        const frag = document.createDocumentFragment();
        for (const it of rowsToItems(rows)) frag.appendChild(historyEl(it));
        if (v.sid !== activeId || v.busy) return;
        v.root.appendChild(frag);
        after = rows[rows.length - 1].id;
        v.lastRowId = after;
        hero.hidden = true;
        if (v.stick) scrollBottom();
        if (rows.length < 200) return;
      }
    } catch (e) {
      /* cursor unchanged; next open retries */
    }
  }

  // An old chat is shown from the DB; the ACP session is only attached when we actually
  // prompt (session/load replays the whole transcript and takes seconds on long chats).
  function attachSession(v) {
    if (v.attachPromise) return v.attachPromise;
    v.attached = true;
    v.loading = true;
    // skipReplay: hermes-lite already paints state.db; replaying the whole transcript over
    // session/update took seconds on long chats. The live feed still flows after attach.
    v.attachPromise = rpc('session/load', {
      sessionId: v.sid,
      cwd: v.cwd || home || '/',
      mcpServers: [],
      _meta: { hermesLite: { skipReplay: true } },
    }).then(
      (r) => {
        setModels(v, r.models);
        v.loading = false;
        v.cur = null;
      },
      (e) => {
        v.attached = false;
        v.loading = false;
        v.attachPromise = null;
        throw e;
      }
    );
    return v.attachPromise;
  }

  // Open chats also attach in the background (cheap now, no replay) so a turn running in
  // another surface streams into the DB-rendered view instead of freezing on old rows.
  function ensureAttached(v) {
    if (v.attached || v.attachPromise) return;
    attachSession(v)
      .then(() => {
        if (v.sid === activeId) updateComposer();
      })
      .catch(() => {});
  }

  // ---------- session updates ----------
  function onUpdate(sid, u) {
    const v = ensureView(sid);
    if (v.loading) {
      if (u.sessionUpdate === 'session_info_update' && u.title) setTitle(sid, u.title);
      return;
    }
    if (u.sessionUpdate !== 'agent_thought_chunk') closeThought(v);
    switch (u.sessionUpdate) {
      case 'user_message_chunk':
        pushUserChunk(v, (u.content && u.content.text) || '');
        break;
      case 'agent_message_chunk': {
        const t = (u.content && u.content.text) || '';
        if (u._meta && u._meta.hermes === 'review') {
          if (t) appendReview(v, t);
        } else if (t) appendAssistant(v, t);
        break;
      }
      case 'agent_thought_chunk':
        appendThought(v, (u.content && u.content.text) || '');
        break;
      case 'tool_call':
        toolUpdate(v, u, true);
        break;
      case 'tool_call_update':
        toolUpdate(v, u, false);
        break;
      case 'session_info_update':
        if (u.title) setTitle(sid, u.title);
        break;
      default:
        break; // plan, usage_update, available_commands_update: not shown
    }
    // Remote turn (not ours) in an attached view: once it settles, the committed rows land in
    // state.db; re-sync so the final message is complete even if early deltas were missed.
    if (v.attached && !v.busy) {
      clearTimeout(v.syncTimer);
      v.syncTimer = setTimeout(() => refreshFromDb(v), 1200);
      setTimeout(() => refreshFromDb(v), 3500);
    }
  }

  function onPermission(msg) {
    const p = msg.params || {};
    const v = ensureView(p.sessionId || activeId);
    const card = el('div', 'approval');
    const what = el('div', 'what', [(p.toolCall && p.toolCall.title) || '', toolText(p.toolCall || {})].filter(Boolean).join('\n'));
    applyDir(what);
    const opts = el('div', 'opts');
    (p.options || []).forEach((o, i) => {
      const b = el('button', i === 0 ? 'primary' : '', o.name || o.optionId);
      b.onclick = () => {
        sendRaw({ jsonrpc: '2.0', id: msg.id, result: { outcome: { outcome: 'selected', optionId: o.optionId } } });
        card.remove();
      };
      opts.appendChild(b);
    });
    card.append(what, opts);
    v.root.appendChild(card);
    hero.hidden = true;
    scrollIfActive(v);
    if (v.sid !== activeId || !windowFocused()) notify('Hermes', t('notifyApproval'));
  }

  function onElicit(msg) {
    const p = msg.params || {};
    const v = ensureView(p.sessionId || activeId);
    const schema = (p.requestedSchema && p.requestedSchema.properties && p.requestedSchema.properties.answer) || { type: 'string' };
    const overlay = el('div', 'modal-backdrop');
    const card = el('div', 'modal');
    const title = el('div', 'modal-title', unescapeU(p.message) || t('question'));
    title.setAttribute('dir', 'auto');
    card.appendChild(title);
    const body = el('div', 'modal-body');
    card.appendChild(body);
    const footer = el('div', 'modal-actions');
    const finish = (result) => {
      sendRaw({ jsonrpc: '2.0', id: msg.id, result });
      overlay.remove();
    };
    if (Array.isArray(schema.enum)) {
      let selected = null;
      const row = el('div', 'opt-row');
      for (const opt of schema.enum) {
        const b = el('button', 'opt', unescapeU(opt));
        b.setAttribute('dir', 'auto');
        b.onclick = () => {
          row.querySelectorAll('button').forEach((x) => x.classList.remove('picked'));
          b.classList.add('picked');
          selected = opt;
        };
        row.appendChild(b);
      }
      body.appendChild(row);
      const skip = el('button', '', t('skip'));
      skip.onclick = () => finish({ action: 'decline' });
      const ok = el('button', 'primary', t('send'));
      ok.onclick = () => {
        if (selected !== null) finish({ action: 'accept', content: { answer: selected } });
      };
      footer.append(skip, ok);
    } else if (schema.type === 'array' && schema.items && Array.isArray(schema.items.enum)) {
      const boxes = [];
      const list = el('div', 'opt-col');
      for (const opt of schema.items.enum) {
        const lab = el('label', 'opt-check');
        lab.setAttribute('dir', 'auto');
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.value = opt;
        boxes.push(cb);
        lab.append(cb, document.createTextNode(' ' + unescapeU(opt)));
        list.appendChild(lab);
      }
      body.appendChild(list);
      const skip = el('button', '', t('skip'));
      skip.onclick = () => finish({ action: 'decline' });
      const ok = el('button', 'primary', t('send'));
      ok.onclick = () => finish({ action: 'accept', content: { answer: boxes.filter((b) => b.checked).map((b) => b.value) } });
      footer.append(skip, ok);
    } else {
      const field = document.createElement('input');
      field.className = 'modal-input';
      field.type = 'text';
      field.setAttribute('dir', 'auto');
      field.placeholder = t('typeAnswer');
      body.appendChild(field);
      const skip = el('button', '', t('skip'));
      skip.onclick = () => finish({ action: 'decline' });
      const ok = el('button', 'primary', t('send'));
      ok.onclick = () => finish({ action: 'accept', content: { answer: field.value } });
      field.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          ok.click();
        }
      });
      footer.append(skip, ok);
      setTimeout(() => field.focus(), 0);
    }
    card.appendChild(footer);
    overlay.appendChild(card);
    document.body.appendChild(overlay);
    if (v.sid !== activeId || !windowFocused()) notify('Hermes', t('notifyQuestion'));
  }

  function setTitle(sid, title) {
    const s = sessionsList.find((x) => x.id === sid);
    if (s) s.title = title;
    else sessionsList.unshift({ id: sid, title, cwd: '', at: Math.floor(Date.now() / 1000) });
    renderSessions();
  }

  // ---------- sidebar ----------
  function ageLabel(ts) {
    const d = Math.max(0, Math.floor(Date.now() / 1000) - Number(ts || 0));
    if (d < 60) return 'now';
    if (d < 3600) return Math.floor(d / 60) + 'm';
    if (d < 86400) return Math.floor(d / 3600) + 'h';
    if (d < 30 * 86400) return Math.floor(d / 86400) + 'd';
    return Math.floor(d / (30 * 86400)) + 'mo';
  }

  function dotClass(s) {
    const v = views.get(s.id);
    if ((v && v.busy) || s.busy) return 'dot busy';
    if (v && v.error) return 'dot err';
    return Date.now() / 1000 - (s.at || 0) < 3600 ? 'dot on' : 'dot idle';
  }

  function renderProjects() {
    const box = $('#projects');
    const head = $('#projects-head');
    const show = config.showProjects !== false;
    if (head) head.hidden = !show;
    if (!box) return;
    if (!show) {
      box.hidden = true;
      return;
    }
    box.textContent = '';
    box.hidden = projectsList.length === 0;
    for (const p of projectsList) {
      const row = el('div', 'proj' + (projectFilter === p.id ? ' active' : ''));
      row.dataset.pid = p.id;
      row.title = p.path || '';
      row.innerHTML = '<svg width="13" height="13" viewBox="0 0 16 16"><path d="M1.5 4.2c0-.7.6-1.2 1.2-1.2h3.1l1.4 1.5h6.1c.7 0 1.2.6 1.2 1.2v6.1c0 .7-.6 1.2-1.2 1.2H2.7c-.7 0-1.2-.6-1.2-1.2V4.2z" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/></svg>';
      row.appendChild(el('span', 'pname', p.name || p.id));
      row.onclick = () => {
        projectFilter = projectFilter === p.id ? null : p.id;
        renderProjects();
        renderSessions();
      };
      box.appendChild(row);
    }
  }

  function renderSessions() {
    const box = $('#sessions');
    box.textContent = '';
    const visible = sessionsList.filter((s) => {
      if (s.archived && !config.showArchived) return false;
      if (projectFilter && (s.project || '') !== projectFilter) return false;
      return true;
    });
    const addRow = (s) => {
      const row = el('div', 'session' + (s.id && s.id === activeId ? ' active' : '') + (s.archived ? ' archived' : ''));
      row.dataset.sid = s.id || '';
      const st = s.title && s.title !== 'New chat' && s.title !== 'New Conversation' ? s.title : t('newChatTitle');
      const ttl = el('span', 't', st);
      ttl.setAttribute('dir', 'auto');
      row.append(el('span', dotClass(s)), ttl, el('span', 'age', ageLabel(s.at)));
      if (s.id) {
        row.onclick = () => openSession(s.id);
        row.oncontextmenu = (e) => {
          e.preventDefault();
          openSessionMenu(s, e.clientX, e.clientY);
        };
      }
      box.appendChild(row);
    };
    if (!config.groupByProject) {
      visible.forEach(addRow);
      return;
    }
    const projName = (id) => (projectsList.find((p) => p.id === id) || {}).name || t('project');
    const groups = new Map();
    for (const s of visible) {
      const k = s.project || '';
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(s);
    }
    const order = projectFilter ? [projectFilter] : [...projectsList.map((p) => p.id), ''];
    for (const k of groups.keys()) if (!order.includes(k)) order.push(k);
    for (const k of order) {
      const list = groups.get(k);
      if (!list || !list.length) continue;
      const head = el('div', 'session-group', k ? projName(k) : t('noProjectLower'));
      box.appendChild(head);
      list.forEach(addRow);
    }
  }

  // Right-click menu on a chat row: archive/unarchive or delete.
  let ctxMenu = null;
  function closeCtxMenu() {
    if (ctxMenu) {
      ctxMenu.remove();
      ctxMenu = null;
    }
  }
  function openSessionMenu(s, x, y) {
    closeCtxMenu();
    const menu = el('div', 'ctx-menu');
    const mk = (label, cls, fn) => {
      const b = el('button', 'ctx-item' + (cls ? ' ' + cls : ''), label);
      b.onclick = (ev) => {
        ev.stopPropagation();
        closeCtxMenu();
        fn();
      };
      menu.appendChild(b);
    };
    mk(s.archived ? t('unarchive') : t('archive'), '', () => archiveSession(s, !s.archived));
    mk(t('moveToProject'), '', () => openProjectPicker(s.id));
    mk(t('deleteChat'), 'danger', () => confirmDeleteSession(s));
    document.body.appendChild(menu);
    const r = menu.getBoundingClientRect();
    menu.style.left = Math.min(x, window.innerWidth - r.width - 8) + 'px';
    menu.style.top = Math.min(y, window.innerHeight - r.height - 8) + 'px';
    ctxMenu = menu;
  }
  function archiveSession(s, archived) {
    send({ cmd: 'session_archive', session: s.id, archived });
    s.archived = archived;
    renderSessions();
  }
  window.__archived = (sid, ok) => {
    if (ok) return;
    const s = sessionsList.find((x) => x.id === sid);
    if (s) {
      s.archived = !s.archived;
      renderSessions();
    }
    setStatus(t('couldNotUpdateArchive'));
  };
  function confirmDeleteSession(s) {
    const overlay = el('div', 'modal-backdrop');
    const card = el('div', 'modal');
    card.appendChild(el('div', 'modal-title', t('deleteTitle')));
    const body = el('div', 'modal-body');
    body.appendChild(el('div', '', t('deleteBody')));
    card.appendChild(body);
    const footer = el('div', 'modal-actions');
    const cancel = el('button', '', t('cancel'));
    cancel.onclick = () => overlay.remove();
    const del = el('button', 'primary danger-btn', t('delete'));
    del.onclick = () => {
      overlay.remove();
      send({ cmd: 'session_delete', session: s.id });
    };
    footer.append(cancel, del);
    card.appendChild(footer);
    overlay.appendChild(card);
    overlay.onclick = (e) => {
      if (e.target === overlay) overlay.remove();
    };
    document.body.appendChild(overlay);
  }
  window.__deleteResult = (sid, res) => {
    if (!res || !res.ok) {
      setStatus(t('deleteFailed') + ((res && res.error) || t('unknownError')));
      return;
    }
    sessionsList = sessionsList.filter((x) => x.id !== sid);
    if (drafts[sid]) {
      delete drafts[sid];
      send({ cmd: 'drafts_save', drafts });
    }
    if (activeId === sid) {
      activeId = null;
      views.delete(sid);
      for (const child of [...msgsHost.children]) child.remove();
      hero.hidden = false;
      closeModelMenu();
      restoreDraftFor('');
    }
    renderSessions();
    updateComposer();
  };

  function updateArchivedToggle() {
    $('#archived-toggle').classList.toggle('on', !!config.showArchived);
    const g = $('#group-projects-toggle');
    if (g) g.classList.toggle('on', !!config.groupByProject);
  }

  // ---------- projects ----------
  function applyProjectChoice(sid, pid) {
    if (sid) {
      const s = sessionsList.find((x) => x.id === sid);
      send({ cmd: 'session_project', session: sid, project: pid || null });
      if (s) s.project = pid || '';
      renderSessions();
    } else {
      pendingProject = pid || null;
    }
    updateComposer();
  }
  window.__projectSet = (sid, project, ok) => {
    if (ok) return;
    const s = sessionsList.find((x) => x.id === sid);
    if (s) s.project = project || '';
    renderSessions();
    setStatus(t('couldNotUpdateProject'));
  };
  function refreshProjects() {
    send({ cmd: 'projects_list' });
  }
  window.__projectsLoaded = (list) => {
    if (!Array.isArray(list)) return;
    projectsList = list;
    if (projectFilter && !projectsList.some((p) => p.id === projectFilter)) projectFilter = null;
    renderProjects();
    renderSessions();
    updateComposer();
  };
  window.addEventListener('focus', refreshProjects);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) refreshProjects();
  });
  window.__projectCreated = (proj) => {
    if (!proj || !proj.id) {
      setStatus(t('couldNotCreateProject'));
      return;
    }
    projectsList.push(proj);
    projectsList.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
    renderProjects();
    const st = projectPickerState;
    closeProjectPicker();
    if (st) applyProjectChoice(st.sid, proj.id);
    else {
      renderSessions();
      updateComposer();
    }
    refreshProjects();
  };
  function closeProjectPicker() {
    const ov = $('#proj-picker');
    if (ov) ov.remove();
    projectPickerState = null;
  }
  function openProjectPicker(sid, openNew) {
    closeCtxMenu();
    const cur = sid ? ((sessionsList.find((x) => x.id === sid) || {}).project || '') : (pendingProject || '');
    projectPickerState = { sid: sid || null, current: cur };
    const old = $('#proj-picker');
    if (old) old.remove();
    const overlay = el('div', 'modal-backdrop');
    overlay.id = 'proj-picker';
    const card = el('div', 'modal proj-modal');
    const search = document.createElement('input');
    search.className = 'modal-input';
    search.id = 'proj-search';
    search.placeholder = t('searchProjects');
    search.setAttribute('dir', 'auto');
    card.appendChild(search);
    const list = el('div', '');
    list.id = 'proj-list';
    card.appendChild(list);
    const folderSvg = '<svg width="14" height="14" viewBox="0 0 16 16"><path d="M1.5 4.2c0-.7.6-1.2 1.2-1.2h3.1l1.4 1.5h6.1c.7 0 1.2.6 1.2 1.2v6.1c0 .7-.6 1.2-1.2 1.2H2.7c-.7 0-1.2-.6-1.2-1.2V4.2z" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/></svg>';
    const noneSvg = '<svg width="14" height="14" viewBox="0 0 16 16"><path d="M2.5 4h11l-1 8.7c-.1.7-.6 1.3-1.3 1.3H4.8c-.7 0-1.2-.6-1.3-1.3L2.5 4z" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/><path d="M1.5 4h13M6 2h4" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/></svg>';
    const renderList = () => {
      list.textContent = '';
      const q = search.value.trim().toLowerCase();
      const mkRow = (id, name, icon) => {
        const b = el('button', 'proj-item');
        b.innerHTML = icon;
        b.appendChild(el('span', 'pn', name));
        if (cur === id) b.appendChild(el('span', 'pc', '✓'));
        b.onclick = () => {
          closeProjectPicker();
          applyProjectChoice(sid || null, id);
        };
        list.appendChild(b);
      };
      if (!q) mkRow('', t('noProject'), noneSvg);
      for (const p of projectsList) {
        if (q && !(p.name || '').toLowerCase().includes(q)) continue;
        mkRow(p.id, p.name || p.id, folderSvg);
      }
    };
    search.addEventListener('input', renderList);
    renderList();
    card.appendChild(el('div', 'proj-divider'));
    const newBtn = el('button', 'proj-item proj-new');
    newBtn.innerHTML = '<svg width="14" height="14" viewBox="0 0 16 16"><path d="M1.5 4.2c0-.7.6-1.2 1.2-1.2h3.1l1.4 1.5h6.1c.7 0 1.2.6 1.2 1.2v6.1c0 .7-.6 1.2-1.2 1.2H2.7c-.7 0-1.2-.6-1.2-1.2V4.2z" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/><path d="M8 7v4M6 9h4" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/></svg>';
    newBtn.appendChild(el('span', 'pn', t('newProject')));
    card.appendChild(newBtn);
    const form = el('div', 'proj-newform');
    form.id = 'proj-newform';
    form.hidden = true;
    const nameIn = document.createElement('input');
    nameIn.className = 'modal-input';
    nameIn.id = 'proj-new-name';
    nameIn.placeholder = t('projectName');
    nameIn.setAttribute('dir', 'auto');
    const pathIn = document.createElement('input');
    pathIn.className = 'modal-input';
    pathIn.id = 'proj-new-path';
    pathIn.placeholder = t('chooseFolder');
    pathIn.readOnly = true;
    pathIn.setAttribute('dir', 'ltr');
    const pickFolder = () => send({ cmd: 'pick_folder' });
    pathIn.onclick = pickFolder;
    const row = el('div', 'row');
    const cancel = el('button', '', t('cancel'));
    cancel.onclick = () => { form.hidden = true; };
    const create = el('button', 'primary', t('create'));
    create.onclick = () => {
      const nm = nameIn.value.trim();
      if (!nm) return;
      create.disabled = true;
      send({ cmd: 'project_create', name: nm, path: pathIn.value.trim() });
    };
    nameIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') create.click(); });
    row.append(cancel, create);
    form.append(nameIn, pathIn, row);
    card.appendChild(form);
    newBtn.onclick = pickFolder;
    overlay.appendChild(card);
    overlay.onclick = (e) => { if (e.target === overlay) closeProjectPicker(); };
    document.body.appendChild(overlay);
    if (openNew) setTimeout(pickFolder, 0);
  }
  window.__pickedFolder = (path) => {
    if (!path) return;
    const form = document.getElementById('proj-newform');
    const nameIn = document.getElementById('proj-new-name');
    const pathIn = document.getElementById('proj-new-path');
    if (!form || !nameIn || !pathIn) return;
    pathIn.value = path;
    nameIn.value = String(path).replace(/\/+$/, '').split('/').pop() || t('project');
    form.hidden = false;
    setTimeout(() => { nameIn.focus(); nameIn.select(); }, 0);
  };

  // Small inline provider marks (no external assets); unknown providers get a coloured initial.
  function escH(x) {
    return String(x).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function providerIcon(provider) {
    const p = String(provider || '').toLowerCase();
    if (p.includes('google') || p.includes('gemini')) {
      return '<svg viewBox="0 0 16 16"><path d="M8 1.2l1.55 4.35 4.35 1.55-4.35 1.55L8 13l-1.55-4.35L2.1 7.1l4.35-1.55z" fill="#8ab4f8"/><path d="M8 4.6l.8 1.7 1.7.8-1.7.8L8 11.4l-.8-1.7-1.7-.8 1.7-.8z" fill="#9b72cb"/></svg>';
    }
    if (p.includes('anthropic') || p.includes('claude')) {
      return '<svg viewBox="0 0 16 16"><path d="M6.9 2h2.2l4.4 12h-2.2l-1-2.9H4.7l-1 2.9H1.5L6.9 2zm.2 3.6L6 9.3h2.4L7.1 5.6z" fill="#d97757"/></svg>';
    }
    if (p.includes('openai') || p.includes('gpt') || p.includes('codex')) {
      return '<svg viewBox="0 0 16 16"><path d="M8 1.4a3 3 0 0 1 2.9 2.2 3 3 0 0 1 2.6 4.4 3 3 0 0 1-4 3.6A3 3 0 0 1 5 13.7a3 3 0 0 1-2.6-4.5 3 3 0 0 1 1.6-5.6A3 3 0 0 1 8 1.4zm0 4.1a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z" fill="#10a37f"/></svg>';
    }
    if (p.includes('deepseek')) {
      return '<svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="6.4" fill="#4d6bfe"/><path d="M4.7 9.2c1 .9 2.1 1.3 3.3 1.3s2.3-.4 3.3-1.3" stroke="#fff" stroke-width="1.2" fill="none" stroke-linecap="round"/><circle cx="6.1" cy="6.7" r=".8" fill="#fff"/></svg>';
    }
    if (p.includes('nous') || p.includes('hermes')) {
      return '<svg viewBox="0 0 16 16"><path d="M1.2 14C2.8 6.8 5.4 2 8 2s5.2 4.8 6.8 12h-2.6C11 9.6 9.5 7.2 8 7.2S5 9.6 3.8 14H1.2z" fill="#8b5cf6"/></svg>';
    }
    if (p.includes('openrouter')) {
      return '<svg viewBox="0 0 16 16"><path d="M2 4h4l2 4-2 4H2l2-4-2-4zm6 0h4l2 4-2 4h-2l2-4-2-4h-2z" fill="#6467f2"/></svg>';
    }
    if (p.includes('xai') || p.includes('grok')) {
      return '<svg viewBox="0 0 16 16"><path d="M2 2h3l3 4 3-4h3l-4.6 6L14 14h-3l-3-4-3 4H2l4.6-6L2 2z" fill="currentColor"/></svg>';
    }
    if (p.includes('mistral')) {
      return '<svg viewBox="0 0 16 16"><rect x="2" y="3" width="12" height="10" rx="1.5" fill="#fa520f"/><path d="M4 11V6h2v2h1V6h2v2h1V6h2v5" stroke="#ffd800" stroke-width="1.3" fill="none"/></svg>';
    }
    if (p.includes('avalai')) {
      return '<svg viewBox="0 0 16 16"><path d="M8 1.5l2 4.5 4.5 2-4.5 2L8 14.5 6 10 1.5 8 6 5.5z" fill="#12b5a6"/></svg>';
    }
    const colors = ['#3b82f6', '#8b5cf6', '#ec4899', '#f59e0b', '#10b981', '#ef4444', '#6366f1'];
    let h = 0;
    for (const ch of p || '?') h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    const letter = ((provider || '?').trim().charAt(0) || '?').toUpperCase();
    return `<span class="pl-letter" style="background:${colors[h % colors.length]}">${escH(letter)}</span>`;
  }

  // ---------- model picker ----------
  function setModels(v, models) {
    if (models && models.availableModels) {
      v.models = models;
      cachedModels = models;
      send({ cmd: 'save_models', models });
      refreshModelMenuIfOpen();
    }
  }

  function refreshModelMenuIfOpen() {
    const menu = $('#model-menu');
    if (menu && !menu.hidden) openModelMenu();
  }

  function closeModelMenu() {
    $('#model-menu').hidden = true;
  }

  function openModelMenu() {
    const v = activeId ? views.get(activeId) : null;
    const menu = $('#model-menu');
    menu.textContent = '';
    const mm = (v && v.models) || cachedModels;
    const models = (mm && mm.availableModels) || [];
    if (!models.length) {
      menu.appendChild(el('div', 'model-item loading', t('loadingModels')));
      // Models arrive from session/new, a session/load reply, or the background primer in Rust.
      if (v) ensureAttached(v);
    }
    for (const m of models) {
      const item = el('div', 'model-item');
      const info = el('div', 'info');
      const mn = el('div', 'mn');
      mn.setAttribute('dir', 'auto');
      const raw = m.name || m.modelId;
      const sep = raw.indexOf(' · ');
      if (sep > 0) {
        mn.appendChild(el('span', 'prov', raw.slice(0, sep)));
        mn.appendChild(document.createTextNode(' · ' + raw.slice(sep + 3)));
      } else {
        mn.textContent = raw;
      }
      const prov = sep > 0 ? raw.slice(0, sep) : '';
      const head = el('div', 'mhead');
      const ico = el('span', 'mico');
      ico.innerHTML = providerIcon(prov);
      head.append(ico, mn);
      info.appendChild(head);
      // Hermes inventory descriptions often start with "Provider: X", which just repeats
      // the already-shown provider prefix; drop that part and keep any real description.
      const desc = (m.description || '').replace(/^Provider:\s*[^·\n]*(·\s*)?/i, '').trim();
      if (desc) {
        const d2 = el('div', 'md2', desc);
        d2.setAttribute('dir', 'auto');
        info.appendChild(d2);
      }
      item.appendChild(info);
      if (mm.currentModelId === m.modelId) item.appendChild(el('span', 'tick', '✓'));
      item.onclick = () => pickModel(m.modelId, m);
      menu.appendChild(item);
    }
    menu.hidden = false;
  }

  async function pickModel(modelId, pickedModel) {
    const v = activeId ? views.get(activeId) : null;
    closeModelMenu();
    if (!v) return;
    const mm = v.models || cachedModels;
    if (mm && mm.currentModelId === modelId) return;
    try {
      await attachSession(v); // needed before session/set_model on a DB-only view
      await rpc('session/set_model', { sessionId: v.sid, modelId });
      const cur = v.models || cachedModels || { availableModels: [] };
      cur.currentModelId = modelId;
      if (!cur.availableModels.length && pickedModel) cur.availableModels = [pickedModel];
      cachedModels = cur;
      send({ cmd: 'save_models', models: cur });
      updateComposer();
    } catch (e) {
      setStatus(t('modelSwitchFailed') + (e.message || ''));
    }
  }

  // ---------- attachments ----------
  function insertAtCursor(text) {
    const s = input.selectionStart ?? input.value.length;
    const e = input.selectionEnd ?? s;
    input.value = input.value.slice(0, s) + text + input.value.slice(e);
    input.selectionStart = input.selectionEnd = s + text.length;
  }

  function renderAttachments() {
    attachBox.textContent = '';
    attachBox.hidden = attachments.length === 0;
    attachments.forEach((a, i) => {
      const chip = el('span', 'att');
      chip.appendChild(el('span', '', '🖼 ' + a.name));
      const x = el('button', '', '×');
      x.title = t('remove');
      x.onclick = () => {
        attachments.splice(i, 1);
        input.value = input.value.replace('@' + a.name + ' ', '');
        renderAttachments();
        autosize();
        updateComposer();
        scheduleDraftSave();
      };
      chip.appendChild(x);
      attachBox.appendChild(chip);
    });
  }

  function currentDraftKey() {
    return activeId || '';
  }

  function saveDraftNow() {
    clearTimeout(draftTimer);
    const k = currentDraftKey();
    const text = input.value;
    if (text || attachments.length) {
      drafts[k] = { text, attachments: attachments.map((a) => ({ name: a.name, path: a.path })) };
    } else {
      delete drafts[k];
    }
    send({ cmd: 'drafts_save', drafts });
  }

  function scheduleDraftSave() {
    clearTimeout(draftTimer);
    draftTimer = setTimeout(saveDraftNow, 150);
  }

  // Restore the persisted draft (text + attached image chips) of the opened chat, or ''.
  function restoreDraftFor(k) {
    clearTimeout(draftTimer);
    const d = drafts[k];
    input.value = (d && d.text) || '';
    attachments = ((d && d.attachments) || [])
      .filter((a) => a && a.path)
      .map((a) => ({ name: a.name || a.path.split('/').pop(), path: a.path }));
    renderAttachments();
    autosize();
    updateComposer();
  }

  function addAttachment(path, name) {
    if (attachments.some((a) => a.path === path)) return;
    attachments.push({ name: name || path.split('/').pop(), path });
    insertAtCursor('@' + (name || path.split('/').pop()) + ' ');
    renderAttachments();
    autosize();
    updateComposer();
    scheduleDraftSave();
    input.focus();
  }

  window.__picked = (paths) => {
    for (const p of paths || []) addAttachment(p);
  };

  // ---------- actions ----------
  function closeSidebar() {
    document.body.classList.remove('sidebar-open');
  }

  $("#tb-menu").onclick = (e) => {
    e.stopPropagation();
    document.body.classList.toggle("sidebar-open");
  };
  $("#backdrop").onclick = closeSidebar;

  async function openSession(sid) {
    saveDraftNow();
    const meta = sessionsList.find((s) => s.id === sid) || {};
    const v = ensureView(sid, meta.cwd);
    hideSettings();
    closeModelMenu();
    closeSidebar();
    activeId = sid;
    renderSessions();
    showView(v);
    renderQueue(v);
    restoreDraftFor(sid);
    updateComposer();
    if (v.busy) return;
    if (v.attached || v.itemsLoaded) {
      v.stick = true;
      scrollBottom();
      refreshFromDb(v);
      ensureAttached(v);
      return;
    }
    v.itemsLoaded = true;
    try {
      await loadTailPage(v, null, true);
    } catch (e) {
      v.itemsLoaded = false;
      addError(v, t('couldNotOpenChat') + (e.message || ''));
    }
    ensureAttached(v);
    if (v.sid === activeId) updateComposer();
  }

  async function newChat() {
    saveDraftNow();
    hideSettings();
    closeModelMenu();
    closeSidebar();
    const placeholder = { id: '', title: t('newChatTitle'), cwd: home, at: Math.floor(Date.now() / 1000) };
    sessionsList.unshift(placeholder);
    renderSessions();
    try {
      const r = await rpc('session/new', { cwd: home || '/', mcpServers: [] });
      const sid = r.sessionId;
      placeholder.id = sid;
      if (pendingProject) {
        placeholder.project = pendingProject;
        send({ cmd: 'session_project', session: sid, project: pendingProject });
        pendingProject = null;
      }
      const v = ensureView(sid, home);
      v.attached = true;
      setModels(v, r.models);
      activeId = sid;
      renderSessions();
      showView(v);
      renderQueue(v);
      restoreDraftFor(sid);
      updateComposer();
      input.focus();
    } catch (e) {
      sessionsList = sessionsList.filter((s) => s !== placeholder);
      renderSessions();
      setStatus(t('couldNotStartChat') + (e.message || ''));
    }
  }

  function queueLabels(files) {
    return (files || []).map((f) => '🖼 ' + (f.name || (f.path || '').split('/').pop())).join(' ');
  }

  // Queued follow-ups shown above the composer (like Hermes' queue strip) while a turn runs.
  function renderQueue(v) {
    const box = $('#queue');
    if (!box) return;
    const vv = v || (activeId ? views.get(activeId) : null);
    if (!vv || vv.sid !== activeId || !vv.queued || !vv.queued.length) {
      box.hidden = true;
      box.textContent = '';
      return;
    }
    box.hidden = false;
    box.textContent = '';
    box.appendChild(el('div', 'queue-head', t('queued', { n: vv.queued.length })));
    vv.queued.forEach((q, i) => {
      const row = el('div', 'queue-item');
      const qtxt = el('span', 'qt', q.text + (q.files && q.files.length ? ' ' + queueLabels(q.files) : ''));
      applyDir(qtxt);
      const x = el('button', 'qx', '×');
      x.title = t('removeFromQueue');
      x.onclick = () => {
        vv.queued.splice(i, 1);
        renderQueue(vv);
      };
      row.append(qtxt, x);
      box.appendChild(row);
    });
  }

  async function submit() {
    const text = input.value.trim();
    if (!text || acpDead) return;
    if (!activeId) await newChat();
    const v = views.get(activeId);
    if (!v) return;
    const files = attachments.slice();
    attachments = [];
    renderAttachments();
    input.value = '';
    autosize();
    saveDraftNow();
    if (v.busy && !config.steerWhileBusy) {
      v.queued.push({ text, files });
      renderQueue(v);
      updateComposer();
      input.focus();
      return;
    }
    if (v.busy && config.steerWhileBusy && files.length === 0) {
      // /steer injects guidance into the running turn right now instead of queueing a turn.
      addUser(v, text, []);
      v.cur = null;
      updateComposer();
      rpc('session/prompt', { sessionId: v.sid, prompt: [{ type: 'text', text: '/steer ' + text }] }).catch((e) => {
        setStatus(t('steerFailed') + (e.message || ''));
      });
      return;
    }
    await dispatchPrompt(v, text, files);
  }

  async function dispatchPrompt(v, text, files) {
    addUser(v, text, files);
    v.cur = null;
    v.busyCount += 1;
    v.busy = true;
    v.error = false;
    updateComposer();
    renderSessions();
    const blocks = [{ type: 'text', text }];
    const unread = [];
    for (const f of files || []) {
      const img = await readImageFile(f.path);
      if (img && img.data) blocks.push({ type: 'image', data: img.data, mimeType: img.mime });
      else unread.push(f.name);
    }
    if (unread.length) setStatus(t('couldNotReadImage') + unread.join(', '));
    try {
      await attachSession(v);
      await rpc('session/prompt', { sessionId: v.sid, prompt: blocks });
      if (!windowFocused() || v.sid !== activeId) notify('Hermes', t('notifyReady'));
    } catch (e) {
      v.error = true;
      addError(v, e.message || t('promptFailed'));
    } finally {
      v.busyCount -= 1;
      v.busy = v.busyCount > 0;
      closeThought(v);
      if (v.sid === activeId) updateComposer();
      renderQueue(v);
      const s = sessionsList.find((x) => x.id === v.sid);
      if (s) s.at = Math.floor(Date.now() / 1000);
      renderSessions();
      if (!v.busy) {
        // Our own turn was rendered live; just advance the DB cursor (a full rebuild here
        // would collapse Thinking blocks and drop ephemeral rows like the review note).
        setTimeout(() => syncCursor(v), 300);
        if (v.queued.length) {
          const next = v.queued.shift();
          renderQueue(v);
          setTimeout(() => dispatchPrompt(v, next.text, next.files), 0);
        }
      }
    }
  }

  // Advance lastRowId over rows state.db already holds for this view, without touching DOM.
  async function syncCursor(v) {
    try {
      let after = v.lastRowId || 0;
      for (;;) {
        const payload = await ipcTail(v.sid, null, 200, after);
        const rows = (payload.rows || []).filter((r) => r.id > after);
        if (!rows.length) return;
        after = rows[rows.length - 1].id;
        v.lastRowId = after;
        if (rows.length < 200) return;
      }
    } catch (e) {
      /* cursor stays; next open's refreshFromDb catches up */
    }
  }

  function updateComposer() {
    const v = activeId ? views.get(activeId) : null;
    const busy = !!(v && v.busy);
    const hasText = input.value.trim().length > 0;
    // While a turn is running, a typed message is still sendable (Hermes queues it);
    // an empty composer turns the button into stop.
    const showStop = busy && !hasText;
    sendBtn.innerHTML = showStop ? STOP : ARROW;
    sendBtn.classList.toggle('stop', showStop);
    sendBtn.classList.toggle('ready', showStop || hasText);
    input.disabled = acpDead;
    if (!acpDead) {
      input.placeholder = busy
        ? (config.steerWhileBusy ? t('steerReply') : t('queueMessage'))
        : t('askAnything');
    }
    let name = t('model');
    let providerName = '';
    const mm = (v && v.models) || cachedModels;
    const nm = $('#model-name');
    nm.setAttribute('dir', 'auto');
    nm.textContent = t('model');
    if (mm && mm.availableModels) {
      const cur = mm.availableModels.find((x) => x.modelId === mm.currentModelId);
      name = cur ? cur.name || cur.modelId : mm.currentModelId || t('model');
      const sep = name.indexOf(' · ');
      nm.textContent = '';
      if (sep > 0) {
        providerName = name.slice(0, sep);
        nm.appendChild(el('span', 'prov', providerName));
        nm.appendChild(document.createTextNode(' · ' + name.slice(sep + 3)));
      } else {
        nm.textContent = name;
      }
    }
    const dot = $('#model-dot');
    if (dot) dot.innerHTML = mm && mm.availableModels ? providerIcon(providerName) : '<span class="dot-fallback"></span>';
    const pn = $('#project-name');
    const pbtn = $('#project-btn');
    if (pn && pbtn) {
      let pid = '';
      if (activeId) {
        const s = sessionsList.find((x) => x.id === activeId);
        pid = (s && s.project) || '';
      } else {
        pid = pendingProject || '';
      }
      const proj = projectsList.find((x) => x.id === pid);
      pn.setAttribute('dir', 'auto');
      pn.textContent = proj ? proj.name : t('noProject');
      pbtn.classList.toggle('set', !!proj);
      pbtn.title = proj && proj.path ? proj.path : t('project');
    }
    $('#model-btn').style.opacity = v && (v.models || cachedModels) ? '1' : '0.7';
  }

  function autosize() {
    input.style.height = 'auto';
    input.style.height = Math.min(input.scrollHeight, 180) + 'px';
  }

  function setStatus(text) {
    let box = $('#status');
    if (!box) {
      box = el('div', 'err');
      box.id = 'status';
      msgsHost.appendChild(box);
    }
    box.textContent = text;
  }

  // ---------- settings ----------
  function applyConfig() {
    document.documentElement.style.setProperty(
      '--font',
      `"${String(config.font).replace(/["\\]/g, '')}", "Noto Sans Arabic", "Google Sans Flex", Inter, sans-serif`
    );
    document.documentElement.style.setProperty(
      '--mono',
      `"${String(config.mono || 'JetBrains Mono').replace(/["\\]/g, '')}", "DejaVu Sans Mono", ui-monospace, monospace`
    );
    document.documentElement.style.setProperty('--fs', (Number(config.size) || 15) + 'px');
    document.body.dataset.theme = config.theme === 'dark' ? 'dark' : 'light';
  }

  function saveConfig() {
    send({ cmd: 'config', config });
  }

  function fillFonts(fonts) {
    const popular = ['Inter', 'Google Sans Flex', 'Vazirmatn', 'Noto Sans Arabic', 'Sahel', 'Ubuntu', 'DejaVu Sans'];
    const rest = [...new Set([...popular.filter((f) => fonts.includes(f)), ...fonts])];
    const sel = $('#set-font');
    sel.textContent = '';
    for (const f of rest) sel.appendChild(el('option', '', f));
    if (!rest.includes(config.font)) sel.appendChild(el('option', '', config.font));
    sel.value = config.font;
  }

  function fillMonoFonts(fonts) {
    const popular = ['JetBrains Mono', 'Fira Code', 'Cascadia Code', 'Source Code Pro', 'Ubuntu Mono', 'DejaVu Sans Mono', 'Liberation Mono'];
    const rest = [...new Set([...popular.filter((f) => fonts.includes(f)), ...fonts])];
    const sel = $('#set-mono');
    sel.textContent = '';
    for (const f of rest) sel.appendChild(el('option', '', f));
    if (!rest.includes(config.mono)) sel.appendChild(el('option', '', config.mono));
    sel.value = config.mono;
  }

  function showSettings() {
    $('#chat').hidden = true;
    $('#settings').hidden = false;
    $('#set-size-val').textContent = config.size + 'px';
    $('#set-size').value = config.size;
    $('#set-theme').value = config.theme || 'light';
    $('#set-autocollapse').checked = !!config.autoCollapseThinking;
    $('#set-steer').checked = !!config.steerWhileBusy;
    $('#set-snow').checked = config.snow !== false;
    $('#set-showprojects').checked = config.showProjects !== false;
    $('#set-lang').value = config.lang === 'fa' ? 'fa' : 'en';
    closeModelMenu();
  }

  function hideSettings() {
    $('#settings').hidden = true;
    $('#chat').hidden = false;
  }

  // ---------- window chrome ----------
  const tb = $('#titlebar');
  tb.addEventListener('mousedown', (e) => {
    if (e.button === 0 && !e.target.closest('button')) send({ cmd: 'drag' });
  });
  tb.addEventListener('dblclick', (e) => {
    if (!e.target.closest('button')) send({ cmd: 'win', action: 'max' });
  });
  $('#wc-min').onclick = () => send({ cmd: 'win', action: 'min' });
  $('#wc-max').onclick = () => send({ cmd: 'win', action: 'max' });
  $('#wc-close').onclick = () => send({ cmd: 'win', action: 'close' });
  document.querySelectorAll('.rz').forEach((h) => {
    h.addEventListener('mousedown', (e) => {
      if (e.button === 0) {
        e.preventDefault();
        send({ cmd: 'resize', edge: h.dataset.edge });
      }
    });
  });
  window.__winState = (max) => {
    document.body.classList.toggle('maximized', !!max);
    $('#wc-max').innerHTML = max ? RESTORE_SVG : MAX_SVG;
    $('#wc-max').title = max ? t('restore') : t('maximize');
  };

  // Background primer (Rust thread) pushed the discovered model list once it was ready.
  window.__models = (models) => {
    if (!models || !models.availableModels) return;
    cachedModels = models;
    if (activeId) {
      const v = views.get(activeId);
      if (v && !v.models) v.models = models;
    }
    updateComposer();
    refreshModelMenuIfOpen();
  };

  // ---------- snow overlay ----------
  function stopSnow() {
    cancelAnimationFrame(snowRAF);
    snowRAF = 0;
    const cv = $('#snow');
    if (cv) cv.remove();
    const t = $('#snow-toggle');
    if (t) t.hidden = true;
  }
  function startSnow() {
    const card = $('#card');
    if (!card) return;
    if (!config.snow) {
      stopSnow();
      return;
    }
    let cv = $('#snow');
    if (!cv) {
      cv = document.createElement('canvas');
      cv.id = 'snow';
      card.appendChild(cv);
    }
    const t = $('#snow-toggle');
    if (t) t.hidden = false;
    const ctx = cv.getContext('2d');
    let w = 1;
    let h = 1;
    const resize = () => {
      const r = card.getBoundingClientRect();
      w = Math.max(1, Math.floor(r.width));
      h = Math.max(1, Math.floor(r.height));
      cv.width = w;
      cv.height = h;
      cv.style.width = w + 'px';
      cv.style.height = h + 'px';
    };
    resize();
    if (snowResize) window.removeEventListener('resize', snowResize);
    snowResize = resize;
    window.addEventListener('resize', resize);
    const N = Math.min(90, Math.max(30, Math.round(w / 12)));
    const mk = (init) => ({
      x: Math.random() * w,
      y: init ? Math.random() * h : -8,
      r: 0.9 + Math.random() * 2.1,
      vy: 0.22 + Math.random() * 0.65,
      vx: (Math.random() - 0.5) * 0.22,
      ph: Math.random() * 6.28,
      sp: 0.008 + Math.random() * 0.02,
    });
    const flakes = Array.from({ length: N }, () => mk(true));
    const dark = () => document.body.dataset.theme === 'dark';
    cancelAnimationFrame(snowRAF);
    let last = 0;
    const tick = (ts) => {
      if (!config.snow || !document.body.contains(cv)) {
        snowRAF = 0;
        return;
      }
      snowRAF = requestAnimationFrame(tick);
      if (ts - last < 30) return;
      last = ts;
      ctx.clearRect(0, 0, w, h);
      for (const f of flakes) {
        f.y += f.vy;
        f.ph += f.sp;
        f.x += f.vx + Math.sin(f.ph) * 0.28;
        if (f.y > h + 8) Object.assign(f, mk(false));
        if (f.x < -8) f.x = w + 6;
        else if (f.x > w + 8) f.x = -6;
        ctx.beginPath();
        ctx.arc(f.x, f.y, f.r, 0, 6.283);
        ctx.fillStyle = dark()
          ? `rgba(255,255,255,${0.32 + f.r * 0.14})`
          : `rgba(145,180,232,${0.26 + f.r * 0.13})`;
        ctx.fill();
      }
    };
    snowRAF = requestAnimationFrame(tick);
  }

  // ---------- boot ----------
  window.__boot = (data) => {
    config = Object.assign({ font: 'Inter', mono: 'JetBrains Mono', size: 15, theme: 'light', showArchived: false, autoCollapseThinking: false, steerWhileBusy: false, groupByProject: false, snow: true, showProjects: true, lang: 'en' }, data.config || {});
    cachedModels = data.models && data.models.availableModels ? data.models : null;
    drafts = data.drafts && typeof data.drafts === 'object' ? data.drafts : {};
    projectsList = data.projects || [];
    sessionsList = data.sessions || [];
    home = data.home || '';
    applyConfig();
    fillFonts(data.fonts || []);
    fillMonoFonts(data.monofonts || data.fonts || []);
    applyLang();
    restoreDraftFor('');
    renderProjects();
    renderSessions();
    updateArchivedToggle();
    updateComposer();
    startSnow();
    if (data.error) {
      acpDead = true;
      input.placeholder = data.error;
      updateComposer();
    } else {
      rpc('initialize', {
        protocolVersion: 1,
        clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, elicitation: { form: {} } },
        clientInfo: { name: 'hermes-lite', version: '0.1' },
      }).catch(() => {});
    }
  };

  // ---------- wiring ----------
  $('#new-chat').onclick = newChat;
  $('#new-chat-plus').onclick = newChat;
  function closeConvMenu() {
    const menu = $('#conv-menu');
    if (menu) menu.hidden = true;
    const chev = document.querySelector('#conv-head .chev');
    if (chev) chev.classList.remove('open');
  }
  function toggleConvMenu() {
    const menu = $('#conv-menu');
    const chev = document.querySelector('#conv-head .chev');
    if (!menu.hidden) {
      closeConvMenu();
      return;
    }
    const r = chev.getBoundingClientRect();
    menu.hidden = false;
    menu.style.left = r.left + 'px';
    menu.style.top = r.bottom + 4 + 'px';
    chev.classList.add('open');
  }
  document.querySelector('#conv-head .chev').onclick = (e) => {
    e.stopPropagation();
    toggleConvMenu();
  };
  $('#archived-toggle').onclick = (e) => {
    e.stopPropagation();
    config.showArchived = !config.showArchived;
    saveConfig();
    renderSessions();
    updateArchivedToggle();
    closeConvMenu();
  };
  $('#settings-btn').onclick = showSettings;
  $('#settings-close').onclick = hideSettings;
  $('#attach').onclick = () => {
    if (!acpDead) send({ cmd: 'pick_images' });
  };
  $('#model-btn').onclick = async (e) => {
    e.stopPropagation();
    const menu = $('#model-menu');
    if (!menu.hidden) {
      closeModelMenu();
      return;
    }
    const v = activeId ? views.get(activeId) : null;
    if (v && !v.models && !cachedModels) {
      try {
        await attachSession(v);
        updateComposer();
      } catch (err) {
        setStatus(t('attachFailed') + (err.message || ''));
        return;
      }
    }
    openModelMenu();
  };
  document.addEventListener('click', (e) => {
    if (!e.target.closest('#model-wrap')) closeModelMenu();
    if (!e.target.closest('.ctx-menu')) closeCtxMenu();
    if (!e.target.closest('#conv-menu') && !e.target.closest('#conv-head .chev')) closeConvMenu();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeModelMenu();
      closeCtxMenu();
      closeConvMenu();
      closeProjectPicker();
    }
  });
  // Persist drafts when the app closes or is hidden; input changes save after 150ms.
  window.addEventListener('beforeunload', () => {
    clearTimeout(draftTimer);
    saveDraftNow();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) saveDraftNow();
  });

  $('#set-font').onchange = (e) => {
    config.font = e.target.value;
    applyConfig();
    saveConfig();
  };
  $('#set-mono').onchange = (e) => {
    config.mono = e.target.value;
    applyConfig();
    saveConfig();
  };
  $('#set-size').oninput = (e) => {
    config.size = Number(e.target.value);
    $('#set-size-val').textContent = config.size + 'px';
    applyConfig();
  };
  $('#set-size').onchange = saveConfig;
  $('#set-theme').onchange = (e) => {
    config.theme = e.target.value;
    applyConfig();
    saveConfig();
  };
  $('#set-autocollapse').onchange = (e) => {
    config.autoCollapseThinking = e.target.checked;
    saveConfig();
  };
  $('#set-steer').onchange = (e) => {
    config.steerWhileBusy = e.target.checked;
    saveConfig();
  };
  $('#set-snow').onchange = (e) => {
    config.snow = e.target.checked;
    saveConfig();
    startSnow();
  };
  $('#snow-toggle').onclick = () => {
    config.snow = false;
    saveConfig();
    startSnow();
  };
  $('#set-showprojects').onchange = (e) => {
    config.showProjects = e.target.checked;
    saveConfig();
    if (!config.showProjects) {
      projectFilter = null;
      renderSessions();
    }
    renderProjects();
  };
  $('#set-lang').onchange = (e) => {
    config.lang = e.target.value === 'fa' ? 'fa' : 'en';
    saveConfig();
    applyLang();
  };
  $('#group-projects-toggle').onclick = (e) => {
    e.stopPropagation();
    config.groupByProject = !config.groupByProject;
    saveConfig();
    updateArchivedToggle();
    renderSessions();
    closeConvMenu();
  };
  $('#project-btn').onclick = (e) => {
    e.stopPropagation();
    openProjectPicker(activeId, false);
  };
  $('#project-new-plus').onclick = (e) => {
    e.stopPropagation();
    openProjectPicker(activeId, true);
  };

  input.addEventListener('input', () => {
    autosize();
    updateComposer();
    scheduleDraftSave();
  });
  // Ctrl+V: an image on the clipboard becomes an attachment, text is pasted normally.
  input.addEventListener('paste', (e) => {
    e.preventDefault();
    const text = (e.clipboardData && e.clipboardData.getData('text/plain')) || '';
    ipcPaste().then((img) => {
      if (img && img.path) addAttachment(img.path, img.name);
      else if (text) {
        insertAtCursor(text);
        autosize();
        updateComposer();
      }
    });
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      submit();
    }
  });
  sendBtn.onclick = () => {
    const v = activeId ? views.get(activeId) : null;
    if (v && v.busy && !input.value.trim()) {
      sendRaw({ jsonrpc: '2.0', method: 'session/cancel', params: { sessionId: activeId } });
    } else {
      submit();
    }
  };
  scrollBox.addEventListener('scroll', () => {
    const v = activeId ? views.get(activeId) : null;
    if (!v) return;
    const distBottom = scrollBox.scrollHeight - scrollBox.scrollTop - scrollBox.clientHeight;
    v.stick = distBottom < 40;
    // Tiny viewports mistook "content shorter than the screen" for "scrolled to the top"
    // and paged in the whole history; only page when there is real scrollback above.
    if (v.dbBefore && scrollBox.scrollTop < 160 && distBottom > 160) {
      const before = v.dbBefore;
      v.dbBefore = null;
      loadTailPage(v, before, false).catch(() => {
        v.dbBefore = before;
      });
    }
  });
  document.addEventListener('click', (e) => {
    const a = e.target.closest && e.target.closest('a[href]');
    if (a) {
      e.preventDefault();
      send({ cmd: 'open_url', url: a.href });
    }
  });
  input.focus();
  send({ cmd: 'boot' });
})();
