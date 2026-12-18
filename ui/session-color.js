// Session colour from its title — the same classifier the desktop auto-topic
// plugin uses: leading emoji first, then typed topic words, else a stable hash.
(() => {
  // The desktop's 12 session-palette hues (profile-color.ts PROFILE_SWATCHES).
  const COLORS = Array.from({ length: 12 }, (_, i) => `hsl(${i * 30} 68% 58%)`);

  // Same rows as ~/.hermes/plugins/auto-topic/desktop/plugin.js.
  const EMOJI = {
    1: ['🚀', '🐳', '🌐', '🔌', '🛰️', '🧯', '📡', '📤'],
    4: ['💳', '💰', '🧾', '💵', '🏦', '📉'],
    6: ['🔬', '🧪', '🔭', '🎓', '🧠', '📜', '🗞️'],
    7: ['💻', '🖥️', '⌨️', '🧑‍💻', '👨‍💻', '🐍', '🐛', '🧩', '⚙️', '🔧', '🛠️', '🪛'],
    8: ['🗄️', '🧮', '📊', '📈', '🔢', '📋'],
    9: ['✍️', '📝', '📄', '📃', '📚', '📖', '📑', '🗒️', '🖋️', '📓'],
    10: ['🎨', '🎬', '🎵', '🎧', '📷', '🖼️', '🎭'],
    11: ['💬', '🗣️', '📞', '✉️', '📧', '📨', '🤝']
  };
  const NAMES = {
    0: '',
    1: 'سرور، انتشار، دیپلوی، استقرار، کانتینر، بکاپ، کرون, deploy, server, docker',
    4: 'مالی، فاکتور، پرداخت، قیمت، هزینه، بودجه، قرارداد، تعرفه, invoice, payment, budget',
    6: 'تحقیق، پژوهش، مقاله علمی، آزمایش، مطالعه، پایان‌نامه, research, paper, arxiv',
    7: 'کدنویسی، کد، برنامه، باگ، ریپو، دیباگ، تست، ریفکتور, code, bug, api, commit',
    8: 'داده، دیتا، دیتابیس، کوئری، تحلیل، آمار، نمودار, data, query, database, sql',
    9: 'نوشتن، متن، مستند، مقاله، داستان، کتاب، یادداشت, writing, doc, article',
    10: 'طراحی، رابط، تم، لوگو، آیکون، ویدیو، تصویر، انیمیشن، فونت, design, ui, ux, theme',
    11: 'گفتگو، چت، پیام، تلگرام، واتساپ، ایمیل، پیامک, chat, email, telegram'
  };

  window.SESSION_COLORS = COLORS;
  window.SESSION_COLOR_NAMES = NAMES;
  window.SESSION_COLOR_EMOJI = EMOJI;

  const norm = (s) =>
    String(s || '')
      .replace(/[\uFE0F\u200D]/g, '')
      .replace(/\u200C/g, ' ')
      .replace(/[يى]/g, 'ی')
      .replace(/ك/g, 'ک')
      .toLowerCase()
      .trim();

  const words = (s) => String(s || '').split(/[,،]/).map(norm).filter(Boolean);

  // FNV-1a: stable per title, spreads near-identical titles across the palette.
  const hash = (s) => {
    let h = 2166136261;
    for (const ch of s) h = Math.imul(h ^ ch.codePointAt(0), 16777619) >>> 0;
    return h;
  };

  const UNTITLED = new Set(['', 'new chat', 'new conversation']);

  window.sessionColor = (title, names) => {
    const t = norm(title);
    if (UNTITLED.has(t)) return null;
    for (const i of Object.keys(EMOJI)) {
      if (EMOJI[i].some((e) => t.startsWith(norm(e)))) return COLORS[i];
    }
    for (let i = 0; i < COLORS.length; i++) {
      const v = names && names[i] != null ? names[i] : NAMES[i];
      if (words(v).some((w) => t.includes(w))) return COLORS[i];
    }
    return COLORS[hash(t) % COLORS.length];
  };
})();
