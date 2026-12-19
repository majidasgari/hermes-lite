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
  // Majority of words decides the direction: more Persian/Arabic words than Latin words ⇒ rtl.
  // A Persian sentence that opens with an English word stays right-to-left and readable.
  const RTL_LETTER = /[\p{Script=Arabic}\p{Script=Hebrew}]/u;
  const ANY_LETTER = /\p{L}/u;
  const dirOf = (text) => {
    let rtl = 0, ltr = 0;
    for (const w of text.split(/\s+/)) {
      if (RTL_LETTER.test(w)) rtl++;
      else if (ANY_LETTER.test(w)) ltr++;
    }
    return rtl > ltr ? 'rtl' : 'ltr';
  };
  const setAutoDir = (el) => { el.setAttribute('dir', dirOf(el.textContent || '')); return el; };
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
  const rail = $('#msg-rail');
  const attachBox = $('#attachments');
  const voiceBtn = $('#voice');
  const voiceWave = $('#voice-wave');

  // ---------- state ----------
  const I18N = {
    en: {
      appTitle: 'Hermes Lite by Max.',
      toggleSidebar: 'Toggle sidebar', minimize: 'Minimize', maximize: 'Maximize', restore: 'Restore', close: 'Close',
      newConversation: 'New Conversation', projects: 'Projects', newProject: 'New Project', conversations: 'Conversations',
      showArchived: 'Show archived', groupByProject: 'Group by project', settings: 'Settings', resizeSidebar: 'Drag to resize sidebar',
      greetingHello: 'Hello!', greetingName: 'Hi {name}, what should we build today?',
      nameLabel: 'Name in greeting', namePh: 'Empty shows a plain hello',
      closePreview: 'Close preview', newTab: 'New tab',
      askAnything: 'Ask anything…', queueMessage: 'Queue a message…', steerReply: 'Steer the current reply…',
      attachImages: 'Attach images', project: 'Project', noProject: 'No Project', model: 'Model', searchModels: 'Search models…', reasoning: 'Reasoning effort', effortFailed: 'Could not change reasoning effort: ', send: 'Send', done: 'Done', branch: 'Branch', branchFailed: 'Could not switch branch: ',
      webPreview: 'Web preview',
      filesTab: 'Files', filesBack: 'Back', filesEmpty: 'This folder is empty',
      filesError: 'Could not read this folder', fileUnreadable: 'Not a text file or too large',
      filesTruncated: 'Showing the first {n} entries', filesHidden: 'Show hidden files', filesBroken: 'Broken link',
      changesTab: 'Changes', changesView: 'File', changesDiff: 'Changes',
      changesEmpty: 'No uncommitted changes', changesFailed: 'Could not read changes',
      searchChats: 'Search chats', searchPlaceholder: 'Search all messages…',
      searchHint: 'Type to search every chat, archived included', searchEmpty: 'No matches',
      searchArchived: 'Archived', searchYou: 'You', searchAssistant: 'Assistant',
      voice: 'Voice command', voiceStop: 'Stop recording (click)', voiceBusy: 'Transcribing…',
      voiceRecording: 'Recording… click or press Space to send, or say «دستور تمام» / «تمام هرمس»',
      voiceRecordingShortcut: 'Recording… press the shortcut again (or click) to stop',
      voiceFailed: 'Voice transcription failed: ', voiceEmpty: 'Could not hear anything',
      font: 'Font', codeFont: 'Code font', fontSize: 'Font size', zoom: 'Zoom', theme: 'Theme', light: 'Light', dark: 'Dark', systemTheme: 'System (auto)', toggleTheme: 'Toggle theme', themePaper: 'Book paper', themeRose: 'Rose', themeOcean: 'Ocean', themeMidnight: 'Midnight', themeForest: 'Forest', language: 'Language',
      widthLabel: 'Text width', widthComfortable: 'Comfortable', widthWide: 'Wide', widthFull: 'Full',
      autoCollapse: 'Auto-collapse thinking', steerSetting: 'Send immediately while replying (steer)',
      dotRingSetting: 'Ring around chat dots', showProviderSetting: 'Show provider name next to the model', hoverTimesSetting: 'Show chat times only on hover', dotModeSetting: 'Chat dots', dotModeColor: 'Coloured', dotModeMono: 'One colour', dotModeWorkColor: 'Coloured, working only', dotModeWorkMono: 'One colour, working only', dotModeOff: 'Off',
      effect: 'Background effect', effectNone: 'Off', effectSnow: 'Snow', effectGalaxy: 'Galaxy', effectRain: 'Rain', effectFireflies: 'Fireflies', effectAquarium: 'Aquarium', effectMusic: 'Music waves', effectMusicWater: 'Music waves on water', effectTide: 'Tide', effectPour: 'Pouring water', effectWater: 'Full water', waterColor: 'Water colour', waterReset: 'Default', sideTex: 'Sidebar material', sideTexNone: 'Plain', sideTexMetal: 'Brushed metal', sideTexPaper: 'Paper', sideTexFabric: 'Fabric', sideTexStone: 'Marble', accentColor: 'Accent color', accentReset: 'Theme default', accentCustom: 'Custom colour', secAppearance: 'Appearance', secLanguage: 'Language & greeting', secChatList: 'Chat list', secBehaviour: 'Behaviour', secColors: 'Colours',
      turboSetting: 'Turbo mode (auto-approve without asking)',
      wakeSetting: 'Listen for «Hey Hermes» / «هی هرمس» (offline)',
      wakeHint: 'Fully offline: the microphone stays on and speech is transcribed on this laptop only — nothing is sent or stored. Every nearby utterance costs a brief CPU burst (battery). Anyone near the laptop can open the window and start recording by saying the phrase; say «دستور تمام» or «تمام هرمس» to end a recording and send it; turn this off to stop listening.',
      voiceWake: 'Voice command — «Hey Hermes» offline listening is on',
      readAloudSetting: 'Read the final answer aloud (Mana voice)',
      readAloudDownload: 'Download voice model (1.3 GB)', readAloudDownloading: 'Downloading the voice model…',
      readAloudMissing: 'The Mana voice model is not installed yet. Download it to enable read-aloud.',
      readAloudFailed: 'Voice model download failed: ',
      speakTitle: 'Read aloud', speakStop: 'Stop reading', speakBusy: 'Preparing voice…', speakFailed: 'Read aloud failed: ',
      showProjects: 'Show projects above Conversations', renameProject: 'Rename project', projectColor: 'Project color', projLimit: 'Projects shown above Conversations', copy: 'Copy', copied: 'Copied', thinking: 'Thinking',
      branchFrom: 'Branch from here', branchFailed: 'Could not branch: ', branchUnsaved: 'This message is not saved yet; branch from it once the turn finishes.',
      reconnectNow: 'Reconnect now', reconnectFailed: 'Reconnect failed: ',
      generalTab: 'General', colorsTab: 'Colors', colorizeChats: 'Color chats from their title',
      colorsHint: 'Words that give a chat a colour, separated by commas. A leading topic emoji also colours it; anything else gets a stable fallback colour.',
      colorTopic: 'Topic words',
      reviewTitle: 'Self-improvement review', note: 'Note', loadingModels: 'Loading models…', queued: 'Queued · {n}',
      remove: 'Remove', removeFromQueue: 'Remove from queue', noProjectLower: 'No project', archive: 'Archive', unarchive: 'Unarchive',
      moveToProject: 'Move to project…', deleteChat: 'Delete chat…', deleteTitle: 'Delete this conversation?',
      deleteBody: 'This permanently removes the chat and its messages on this machine.', cancel: 'Cancel', delete: 'Delete',
      searchProjects: 'Search projects', chooseFolder: 'Choose a folder…', projectName: 'Project name', create: 'Create',
      question: 'Question', skip: 'Skip', typeAnswer: 'Type your answer…', newChatTitle: 'New chat',
      sudoTitle: 'Enter your sudo password', sudoCommand: 'Command: {cmd}', sudoPlaceholder: 'Password',
      notifyApproval: 'Approval needed', notifyQuestion: 'You have a question', notifyReady: 'Answer is ready',
      attentionApproval: 'Needs approval', attentionQuestion: 'Needs answer',
      exited: 'Hermes process exited', couldNotUpdateArchive: 'Could not update archive state',
      backendUp: 'Hermes backend is up — click to restart it', backendDown: 'Hermes backend is down — click to restart it',
      backendRestarting: 'Restarting the Hermes backend…',
      couldNotUpdateProject: 'Could not update project', couldNotCreateProject: 'Could not create project', couldNotRenameProject: 'Could not rename project',
      couldNotStartChat: 'Could not start a new conversation: ', deleteFailed: 'Delete failed: ',
      steerFailed: 'Steer failed: ', couldNotReadImage: 'Could not read image: ', modelSwitchFailed: 'Model switch failed: ',
      couldNotOpenChat: 'Could not open this conversation: ', attachFailed: 'Could not attach session: ',
      promptFailed: 'prompt failed', unknownError: 'unknown error', tool: 'tool',
      dsAsking: 'Asking DeepSeek web…', dsFailed: 'DeepSeek web: ',
      startingChat: 'Starting chat…', processing: 'Processing your message with the LLM…',
      stRetrying: 'Connection to the model failed; retrying in {s}s{att}…',
      stRateLimited: 'Rate limited; waiting {s}s and retrying{att}…',
      turnFailed: 'The reply did not complete; the reason is shown above.',
      connLost: 'Lost the connection to Hermes; this message may not have finished. Reopen the chat to check.',
      gwNoAnswer: 'Hermes did not answer in time; wait a moment and try again.',
      launcherTab: 'Launcher', launcherPlaceholder: 'Search apps, files, chats…',
      launcherFoldersHint: 'Add several folders if you like; files inside them are indexed by name for the launcher.',
      launcherAddFolder: 'Add folder…',
      launcherShortcutsHint: 'Global shortcuts: \u2066Meta+H\u2069 show · \u2066Ctrl+Alt+Space\u2069 launcher · \u2066Meta+Shift+H\u2069 voice (change them in System Settings → Shortcuts).',
      launcherSendHermes: 'Ask Hermes: {q}', launcherIndexing: 'Indexing files… ({n})',
      launcherIndexed: '{n} files indexed', launcherNoResults: 'No results',
      launcherOpen: 'Open', launcherFirefox: 'Firefox', launcherChrome: 'Chrome', launcherFolder: 'Folder',
      launcherEmptyHint: 'Apps, files, chats. Prefixes: = math · > command · ? web',
      launcherOpenUrl: 'Open URL', launcherSearchWeb: 'Search the web: {q}', launcherRunCmd: 'Run command',
      launcherPower: 'System action', powerLock: 'Lock screen', powerSuspend: 'Suspend', powerLogout: 'Log out', powerReboot: 'Restart', powerShutdown: 'Shut down',
      launcherFile: 'File', launcherNoIndex: 'No folders configured for file search',
    },
    fa: {
      appTitle: 'هرمس لایت ساخته شده توسط مکس.',
      toggleSidebar: 'نمایش/پنهان سایدبار', minimize: 'کوچک کردن', maximize: 'بزرگ کردن', restore: 'بازگردانی', close: 'بستن',
      newConversation: 'گفتگوی جدید', projects: 'پروژه‌ها', newProject: 'پروژهٔ جدید', conversations: 'گفتگوها',
      showArchived: 'نمایش آرشیو‌شده‌ها', groupByProject: 'گروه‌بندی بر اساس پروژه', settings: 'تنظیمات', resizeSidebar: 'برای تغییر اندازهٔ سایدبار بکشید',
      greetingHello: 'سلام!', greetingName: 'سلام {name}، امروز چی بسازیم؟',
      nameLabel: 'نام در سلام', namePh: 'خالی بگذارید تا فقط «سلام!» باشد',
      closePreview: 'بستن پیش‌نمایش', newTab: 'زبانهٔ جدید',
      askAnything: 'هر چیزی بپرس…', queueMessage: 'پیامی در صف بنویس…', steerReply: 'به پاسخ فعلی راهنمایی بده…',
      attachImages: 'پیوست تصویر', project: 'پروژه', noProject: 'بدون پروژه', model: 'مدل', searchModels: 'جستجوی مدل…', reasoning: 'میزان تفکر', effortFailed: 'تغییر میزان تفکر ناموفق بود: ', send: 'ارسال', done: 'تمام', branch: 'برنچ', branchFailed: 'تغییر برنچ ناموفق بود: ',
      webPreview: 'پیش‌نمایش وب',
      filesTab: 'فایل‌ها', filesBack: 'بازگشت', filesEmpty: 'این پوشه خالی است',
      filesError: 'این پوشه خوانده نشد', fileUnreadable: 'فایل متنی نیست یا بزرگ است',
      filesTruncated: 'فقط {n} مورد اول نمایش داده شد', filesHidden: 'نمایش فایل‌های مخفی', filesBroken: 'پیوند شکسته',
      changesTab: 'تغییرات', changesView: 'فایل', changesDiff: 'تغییرات',
      changesEmpty: 'تغییر ثبت‌نشده‌ای نیست', changesFailed: 'تغییرات خوانده نشد',
      searchChats: 'جستجو در گفتگوها', searchPlaceholder: 'جستجو در همهٔ پیام‌ها…',
      searchHint: 'بنویسید تا در همهٔ گفتگوها، حتی آرشیوشده‌ها، بگردد', searchEmpty: 'موردی پیدا نشد',
      searchArchived: 'آرشیو', searchYou: 'شما', searchAssistant: 'دستیار',
      voice: 'دستور صوتی', voiceStop: 'توقف ضبط (کلیک)', voiceBusy: 'در حال تبدیل صدا به متن…',
      voiceRecording: 'در حال ضبط صدا… کلیک/Space برای ارسال، یا بگو «دستور تمام» یا «تمام هرمس»',
      voiceRecordingShortcut: 'در حال ضبط صدا… برای توقف دوباره میان‌بر را بزن یا کلیک کن',
      voiceFailed: 'تبدیل صدا به متن ناموفق بود: ', voiceEmpty: 'صدایی شنیده نشد',
      font: 'فونت', codeFont: 'فونت کد', fontSize: 'اندازهٔ فونت', zoom: 'زوم', theme: 'پوسته', light: 'روشن', dark: 'تیره', systemTheme: 'هماهنگ با سیستم', toggleTheme: 'تغییر پوسته', themePaper: 'کتاب / کاغذ', themeRose: 'صورتی', themeOcean: 'اقیانوس', themeMidnight: 'نیمه‌شب', themeForest: 'جنگل', language: 'زبان',
      widthLabel: 'عرض متن', widthComfortable: 'راحت', widthWide: 'پهن', widthFull: 'تمام‌عرض',
      autoCollapse: 'جمع‌کردن خودکار تفکر', steerSetting: 'ارسال فوری حین پاسخ (راهنمایی)',
      dotRingSetting: 'حلقه دور دایره‌های گفتگو', showProviderSetting: 'نمایش نام پروایدر کنار مدل', hoverTimesSetting: 'نمایش ساعت گفتگوها فقط با هاور', dotModeSetting: 'دایره‌ی گفتگوها', dotModeColor: 'رنگی', dotModeMono: 'تک‌رنگ', dotModeWorkColor: 'رنگی، فقط برای در حال کار', dotModeWorkMono: 'تک‌رنگ، فقط برای در حال کار', dotModeOff: 'غیرفعال',
      effect: 'جلوهٔ پس‌زمینه', effectNone: 'خاموش', effectSnow: 'برف', effectGalaxy: 'کهکشان', effectRain: 'باران', effectFireflies: 'شب‌تاب', effectAquarium: 'تنگ آب', effectMusic: 'موج موسیقی', effectMusicWater: 'موج موسیقی روی آب', effectTide: 'جزر و مد', effectPour: 'پارچ آب', effectWater: 'آب کامل', waterColor: 'رنگ آب', waterReset: 'پیش‌فرض', sideTex: 'جنس پس‌زمینهٔ سایدبار', sideTexNone: 'ساده', sideTexMetal: 'فلز صیقل‌خورده', sideTexPaper: 'کاغذ', sideTexFabric: 'پارچه', sideTexStone: 'سنگ مرمر', accentColor: 'رنگ اکسنت', accentReset: 'پیش‌فرض تم', accentCustom: 'رنگ دلخواه', secAppearance: 'ظاهر', secLanguage: 'زبان و نام', secChatList: 'لیست گفتگوها', secBehaviour: 'رفتار', secColors: 'رنگ‌ها',
      turboSetting: 'حالت توربو (تأیید خودکار بدون پرسش)',
      wakeSetting: 'شنیدن «هی هرمس» (آفلاین)',
      wakeHint: 'کاملاً آفلاین: میکروفون همیشه گوش می‌دهد و صدا فقط روی همین لپ‌تاپ و بدون اینترنت پردازش می‌شود؛ جایی فرستاده یا ذخیره نمی‌شود. هر بار که کسی نزدیک دستگاه صحبت کند، پردازش کوتاهی روی CPU انجام می‌شود (هزینهٔ باتری). هر کسی نزدیک دستگاه با گفتن «هی هرمس» می‌تواند پنجره را باز کند و ضبط را شروع کند؛ برای پایان ضبط بگو «دستور تمام» یا «تمام هرمس»؛ برای خاموش‌کردن این گزینه را بردارید.',
      voiceWake: 'دستور صوتی — شنیدن آفلاین «هی هرمس» روشن است',
      readAloudSetting: 'خواندن پاسخ نهایی با صدا (صدای مانا)',
      readAloudDownload: 'دانلود مدل صدا (۱٫۳ گیگ)', readAloudDownloading: 'در حال دانلود مدل صدا…',
      readAloudMissing: 'مدل صدای مانا هنوز نصب نیست. برای فعال‌کردن، آن را دانلود کن.',
      readAloudFailed: 'دانلود مدل صدا ناموفق بود: ',
      speakTitle: 'خواندن با صدا', speakStop: 'توقف خواندن', speakBusy: 'در حال آماده‌سازی صدا…', speakFailed: 'خواندن با صدا ناموفق بود: ',
      showProjects: 'نمایش پروژه‌ها بالای گفتگوها', renameProject: 'تغییر نام پروژه', projectColor: 'رنگ پروژه', projLimit: 'تعداد پروژه‌های نمایش‌داده‌شده', copy: 'کپی', copied: 'کپی شد', thinking: 'تفکر',
      branchFrom: 'برنچ از این پیام', branchFailed: 'برنچ ناموفق بود: ', branchUnsaved: 'این پیام هنوز ذخیره نشده؛ بعد از تمام‌شدن نوبت از آن برنچ بگیر.',
      reconnectNow: 'همین حالا وصل شو', reconnectFailed: 'اتصال دوباره ناموفق بود: ',
      generalTab: 'عمومی', colorsTab: 'رنگ‌ها', colorizeChats: 'رنگ‌دار کردن چت‌ها از روی عنوان',
      colorsHint: 'کلمه‌های هر رنگ را با ویرگول جدا کن. ایموجی موضوعی اول عنوان هم رنگ می‌دهد؛ بقیه رنگ ثابت می‌گیرند.',
      colorTopic: 'کلمات موضوعی',
      reviewTitle: 'مرور خودبهبودی', note: 'یادداشت', loadingModels: 'در حال بارگذاری مدل‌ها…', queued: 'در صف · {n}',
      remove: 'حذف', removeFromQueue: 'حذف از صف', noProjectLower: 'بدون پروژه', archive: 'آرشیو', unarchive: 'خروج از آرشیو',
      moveToProject: 'انتقال به پروژه…', deleteChat: 'حذف گفتگو…', deleteTitle: 'این گفتگو حذف شود؟',
      deleteBody: 'این گفتگو و پیام‌هایش برای همیشه از این رایانه پاک می‌شود.', cancel: 'انصراف', delete: 'حذف',
      searchProjects: 'جستجوی پروژه‌ها', chooseFolder: 'انتخاب پوشه…', projectName: 'نام پروژه', create: 'ساخت',
      question: 'پرسش', skip: 'رد شدن', typeAnswer: 'پاسخت را بنویس…', newChatTitle: 'گفتگوی جدید',
      sudoTitle: 'رمز عبور sudo را وارد کنید', sudoCommand: 'فرمان: {cmd}', sudoPlaceholder: 'رمز عبور',
      notifyApproval: 'تأیید اجرا لازم است', notifyQuestion: 'سؤالی از شما پرسیده شد', notifyReady: 'پاسخ آماده است',
      attentionApproval: 'نیاز به تأیید', attentionQuestion: 'نیاز به پاسخ',
      exited: 'پروسهٔ هرمس بسته شد', couldNotUpdateArchive: 'به‌روزرسانی وضعیت آرشیو ناموفق بود',
      backendUp: 'بک‌اند هرمس بالاست — برای ری‌استارت کلیک کن', backendDown: 'بک‌اند هرمس پایین است — برای ری‌استارت کلیک کن',
      backendRestarting: 'بک‌اند هرمس در حال ری‌استارت است…',
      couldNotUpdateProject: 'به‌روزرسانی پروژه ناموفق بود', couldNotCreateProject: 'ساخت پروژه ناموفق بود', couldNotRenameProject: 'تغییر نام پروژه ناموفق بود',
      couldNotStartChat: 'گفتگوی جدید شروع نشد: ', deleteFailed: 'حذف ناموفق بود: ',
      steerFailed: 'ارسال راهنمایی ناموفق بود: ', couldNotReadImage: 'خواندن تصویر ناموفق بود: ', modelSwitchFailed: 'تغییر مدل ناموفق بود: ',
      couldNotOpenChat: 'بازکردن گفتگو ناموفق بود: ', attachFailed: 'اتصال نشست ناموفق بود: ',
      promptFailed: 'ارسال پیام ناموفق بود', unknownError: 'خطای ناشناخته', tool: 'ابزار',
      dsAsking: 'دارم از دیپ‌سیک وب می‌پرسم…', dsFailed: 'دیپ‌سیک وب: ',
      startingChat: 'در حال ساخت گفتگو…', processing: 'پیام در حال پردازش توسط LLM است…',
      stRetrying: 'ارتباط با مدل برقرار نشد؛ تلاش مجدد در {s} ثانیه{att}…',
      stRateLimited: 'محدودیت تعداد درخواست؛ {s} ثانیه صبر و تلاش مجدد{att}…',
      turnFailed: 'پاسخ کامل نشد؛ دلیل آن بالا نوشته شده است.',
      connLost: 'ارتباط با هرمس قطع شد؛ ممکن است این پیام کامل نشده باشد. برای بررسی، گفتگو را دوباره باز کن.',
      gwNoAnswer: 'هرمس به‌موقع پاسخ نداد؛ کمی بعد دوباره تلاش کن.',
      launcherTab: 'لانچر', launcherPlaceholder: 'جستجوی برنامه‌ها، فایل‌ها، گفتگوها…',
      launcherFoldersHint: 'می‌توانید چند پوشه اضافه کنید؛ فایل‌های داخل این پوشه‌ها با نام برای لانچر ایندکس می‌شوند.',
      launcherAddFolder: 'افزودن پوشه…',
      launcherShortcutsHint: 'میان‌برهای سراسری: \u2066Meta+H\u2069 نمایش · \u2066Ctrl+Alt+Space\u2069 لانچر · \u2066Meta+Shift+H\u2069 صدا (تغییر در تنظیمات سیستم → میان‌برها).',
      launcherSendHermes: 'از هرمس بپرس: {q}', launcherIndexing: 'ایندکس فایل‌ها… ({n})',
      launcherIndexed: '{n} فایل ایندکس شد', launcherNoResults: 'نتیجه‌ای پیدا نشد',
      launcherOpen: 'باز کردن', launcherFirefox: 'فایرفاکس', launcherChrome: 'کروم', launcherFolder: 'پوشه',
      launcherEmptyHint: 'برنامه‌ها، فایل‌ها و گفتگوها. پیشوندها: = محاسبه · > دستور · ? جستجوی وب',
      launcherOpenUrl: 'باز کردن نشانی', launcherSearchWeb: 'جستجوی وب: {q}', launcherRunCmd: 'اجرای دستور',
      launcherPower: 'کار سیستم', powerLock: 'قفل صفحه', powerSuspend: 'خواب', powerLogout: 'خروج از حساب', powerReboot: 'راه‌اندازی مجدد', powerShutdown: 'خاموش کردن',
      launcherFile: 'فایل', launcherNoIndex: 'پوشه‌ای برای جستجوی فایل تنظیم نشده',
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
  // The gateway names effort levels in English; the Persian UI shows them in Persian.
  const EFFORT_FA = { none: 'بدون', minimal: 'حداقل', low: 'کم', medium: 'متوسط', high: 'زیاد', xhigh: 'خیلی زیاد', max: 'حداکثر', ultra: 'فوق‌حداکثر' };
  const effortLabel = (o) => (lang === 'fa' && EFFORT_FA[o.value]) || o.name || o.value;
  function t(key, vars) {
    const d = I18N[lang] || I18N.en;
    let str = d[key] != null ? d[key] : I18N.en[key] != null ? I18N.en[key] : key;
    if (vars) for (const k of Object.keys(vars)) str = str.replace('{' + k + '}', vars[k]);
    return str;
  }
  function greetingText() {
    const name = String(config.name || '').trim();
    return name ? t('greetingName').replace('{name}', name) : t('greetingHello');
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
    const gd = document.getElementById('gw-dot');
    if (gd) gd.title = gwTitle();
    document.querySelectorAll('[data-i18n-ph]').forEach((e) => { e.placeholder = t(e.dataset.i18nPh); });
    document.querySelectorAll('details.thought > summary').forEach((sm) => { sm.textContent = t('thinking'); });
    renderProjects();
    renderSessions();
    renderQueue(activeId ? views.get(activeId) : null);
    updateComposer();
  }
  let config = { font: 'Inter', mono: 'JetBrains Mono', size: 15, zoom: 1, theme: 'light' };
  let osTheme = 'light'; // desktop light/dark, pushed by Rust (config.theme === 'system' follows it)
  let cachedModels = null;
  let cachedEffort = null; // last known reasoning_effort option, persisted as config.effortCache
  let previewMcp = null;
  let drafts = {};
  let draftTimer = 0;
  let projectsList = [];
  let projectFilter = null;
  let pendingProject = null;
  let projectPickerState = null;
  let fxRAF = 0;
  let fxResize = null;
  let fxBands = [];
  let fxSmooth = []; // eased band levels -> the music wave glides instead of jumping per frame
  const FX_BAND_COUNT = 28;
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
    for (const v of views.values()) v.pending.clear();
    input.placeholder = t('exited');
    updateComposer();
    renderSessions();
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
  function ipcUserRows(sid) {
    return new Promise((res) => {
      const id = nextIpc++;
      ipcWait.set('r' + id, res);
      send({ cmd: 'session_user_rows', id, sid });
    });
  }
  window.__railIndex = (id, rows) => {
    const r = ipcWait.get('r' + id);
    ipcWait.delete('r' + id);
    if (r) r(Array.isArray(rows) ? rows : []);
  };
  function ipcFilesList(path, hidden) {
    return new Promise((res) => {
      const id = nextIpc++;
      ipcWait.set('l' + id, res);
      send({ cmd: 'files_list', id, path, hidden: !!hidden });
    });
  }
  window.__filesList = (id, payload) => {
    const r = ipcWait.get('l' + id);
    ipcWait.delete('l' + id);
    if (r) r(payload || { ok: false });
  };
  function ipcGitDiff(root, path, untracked) {
    return new Promise((res) => {
      const id = nextIpc++;
      ipcWait.set('g' + id, res);
      send({ cmd: 'git_diff', id, root, path, untracked: !!untracked });
    });
  }
  window.__gitDiff = (id, payload) => {
    const r = ipcWait.get('g' + id);
    ipcWait.delete('g' + id);
    if (r) r(payload);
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

  // Branch a new chat from this message: ACP session/fork with the message's state.db row id.
  function branchBtn(wrap) {
    const b = el('button', 'msg-branch');
    b.title = t('branchFrom');
    b.innerHTML = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><circle cx="4" cy="3.5" r="1.6"/><circle cx="4" cy="12.5" r="1.6"/><circle cx="12" cy="6" r="1.6"/><path d="M4 5.1v5.8M12 7.6c0 2.4-2 3.2-4.4 3.5" stroke-linecap="round"/></svg>';
    b.onclick = (e) => {
      e.stopPropagation();
      branchFrom(wrap);
    };
    wrap.appendChild(b);
    return b;
  }

  async function branchFrom(wrap) {
    const v = activeId ? views.get(activeId) : null;
    if (!v || !v.sid) return;
    let rid = Number(wrap.dataset.rid || 0);
    if (!rid) {
      await syncCursor(v);
      rid = Number(wrap.dataset.rid || 0);
    }
    if (!rid) {
      setStatus(t('branchUnsaved'));
      return;
    }
    try {
      const r = await rpc('session/fork', {
        sessionId: v.sid,
        cwd: v.cwd || home || '/',
        mcpServers: previewMcp ? [previewMcp] : [],
        _meta: { hermesLite: { throughMessageId: rid } },
      });
      if (!r.sessionId) throw new Error(t('unknownError'));
      const parent = sessionsList.find((x) => x.id === v.sid) || {};
      sessionsList.unshift({ id: r.sessionId, title: t('newChatTitle'), cwd: v.cwd || home, project: parent.project || '', at: Math.floor(Date.now() / 1000) });
      send({ cmd: 'sessions_list' });
      await openSession(r.sessionId);
    } catch (e) {
      setStatus(t('branchFailed') + (e.message || ''));
    }
  }

  // ---------- read aloud: Mana voice, final answer only ----------
  let ttsSeq = 0;
  const speakBtns = new Map();  // speak request id -> its button
  let ttsCheck = null;          // {id, enableOnOk} while a model check is in flight
  let ttsDownload = null;       // request id while the model download runs
  // Strip markdown so the voice reads prose, not markup or code.
  function speechText(md) {
    return String(md || '')
      .replace(/```[\s\S]*?```/g, ' ')
      .replace(/`[^`\n]+`/g, ' ')
      .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/<[^>]+>/g, ' ')
      .replace(/^\s{0,3}#{1,6}\s+/gm, '')
      .replace(/^\s*\|.*\|\s*$/gm, ' ')
      .replace(/^\s*[-*+]\s+/gm, '')
      .replace(/[*_~>#]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }
  function speakBtn(wrap) {
    const b = el('button', 'msg-speak');
    b.title = t('speakTitle');
    b.innerHTML = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"><path d="M2 6h2.2L7.5 3v10L4.2 10H2z"/><path d="M10 5.6a3.2 3.2 0 0 1 0 4.8M11.9 3.8a5.4 5.4 0 0 1 0 8.4"/></svg>';
    b.onclick = (e) => {
      e.stopPropagation();
      if (b.classList.contains('on') || b.classList.contains('busy')) {
        send({ cmd: 'speak_stop' });
        b.classList.remove('on', 'busy');
        b.title = t('speakTitle');
        return;
      }
      const text = speechText(rawText.get(wrap) || '');
      if (!text) return;
      const id = ++ttsSeq;
      speakBtns.set(id, b);
      b.classList.add('busy');
      b.title = t('speakBusy');
      send({ cmd: 'speak', id, text });
    };
    wrap.appendChild(b);
    return b;
  }
  // Only the last assistant message of each turn (before the next user message) is the final answer.
  function markFinalSpeak(root) {
    let last = null;
    const mark = () => { if (last) last.classList.add('final'); };
    for (const ch of root.children) {
      if (ch.classList && ch.classList.contains('assistant')) { ch.classList.remove('final'); last = ch; }
      else if (ch.classList && ch.classList.contains('user')) { mark(); last = null; }
    }
    mark();
  }
  function readAloudUi() {
    return { box: $('#set-readaloud'), hint: $('#readaloud-hint'), dl: $('#readaloud-download') };
  }
  function readAloudHint(text) {
    const { hint, dl } = readAloudUi();
    if (hint) { hint.textContent = text || ''; hint.hidden = !text; }
    if (dl && !text) dl.hidden = true;
  }
  function readAloudCheck(enableOnOk) {
    const id = ++ttsSeq;
    ttsCheck = { id, enableOnOk };
    send({ cmd: 'tts_check', id });
  }
  window.__speak = (m) => {
    if (!m) return;
    const ui = readAloudUi();
    if (ttsCheck && m.id === ttsCheck.id) {
      const want = ttsCheck.enableOnOk;
      ttsCheck = null;
      if (m.state === 'ok') {
        if (want) { config.readAloud = true; applyConfig(); saveConfig(); }
        if (ui.box) ui.box.checked = !!config.readAloud;
        readAloudHint('');
      } else if (m.state === 'missing') {
        if (ui.box) ui.box.checked = !!config.readAloud;
        readAloudHint(t('readAloudMissing'));
        if (ui.dl) { ui.dl.hidden = false; ui.dl.disabled = false; ui.dl.textContent = t('readAloudDownload'); }
      } else {
        if (ui.box) ui.box.checked = !!config.readAloud;
        readAloudHint(t('speakFailed') + (m.error || t('unknownError')));
      }
      return;
    }
    if (ttsDownload && m.id === ttsDownload) {
      if (m.state === 'downloaded') {
        ttsDownload = null;
        if (ui.dl) ui.dl.disabled = false;
        readAloudCheck(true);
      } else if (m.state === 'error') {
        ttsDownload = null;
        if (ui.dl) { ui.dl.disabled = false; ui.dl.textContent = t('readAloudDownload'); }
        readAloudHint(t('readAloudFailed') + (m.error || t('unknownError')));
      }
      return;
    }
    if (m.id && speakBtns.has(m.id)) {
      const b = speakBtns.get(m.id);
      if (m.state === 'speaking') {
        b.classList.remove('busy');
        b.classList.add('on');
        b.title = t('speakStop');
      } else if (m.state === 'done') {
        b.classList.remove('on', 'busy');
        b.title = t('speakTitle');
        speakBtns.delete(m.id);
      } else if (m.state === 'error') {
        b.classList.remove('on', 'busy');
        b.title = t('speakTitle');
        speakBtns.delete(m.id);
        const err = m.error === 'missing_model' ? t('readAloudMissing') : (m.error || t('unknownError'));
        setStatus(t('speakFailed') + err);
      }
    }
  };
  // Per-block copy button injected by renderMarkdown() for fenced code.
  document.addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest('.code-copy');
    if (!b) return;
    const pre = b.parentElement.querySelector('pre');
    if (!pre) return;
    send({ cmd: 'copy', text: pre.textContent });
    const svg = b.innerHTML;
    b.classList.add('done');
    b.textContent = '✓';
    setTimeout(() => {
      b.classList.remove('done');
      b.innerHTML = svg;
    }, 1200);
  });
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
      busy: false, busyCount: 0, error: false, attached: false, models: null, configOptions: null,
      loading: false, dbBefore: null, itemsLoaded: false, stick: true, lastRowId: 0,
      waitEl: null, preShown: null,
      queued: [], pending: new Map(), approvalCards: new Map(), prompts: null, promptsPending: false,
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
    updateComposer();
    scrollBottom();
    updateRail();
  }

  // The empty-chat marker is ONE global node: another view's updates (a turn still running
  // in a chat you left, a remote turn, a review summary) must never move the visible chat.
  function hideHeroFor(v) {
    if (v.sid === activeId) hero.hidden = true;
  }

  // Unanswered approval cards live in v.approvalCards, not just in the DOM: a transcript
  // rebuild from state.db (first open, remote-turn sync) clears the root, so put them back last.
  function placeApprovals(v) {
    for (const card of v.approvalCards.values()) v.root.appendChild(card);
  }

  function scrollBottom() {
    scrollBox.scrollTop = scrollBox.scrollHeight;
  }

  function scrollIfActive(v) {
    if (v.sid === activeId && v.stick) scrollBottom();
  }

  // Rail of the user's prompts: one tick per prompt from a tiny DB index (id + first line,
  // no message bodies). Pages still load lazily; clicking a tick opens the page holding it.
  let railTicks = [];
  let railSig = '';
  let railRaf = 0;
  function promptPreview(raw) {
    let s = String(raw || '');
    if (s.startsWith('[')) {
      const a = parseJson(s);
      if (Array.isArray(a)) s = a.map((b) => (b && b.type === 'text' && b.text) || '').join('\n');
    }
    const line = s.split('\n').map((x) => x.trim()).find(Boolean) || '';
    const words = line.split(/\s+/).filter(Boolean);
    let out = words.slice(0, 7).join(' ');
    if (out.length > 64) out = out.slice(0, 64).trimEnd();
    return words.length > 7 || out.length < line.length ? out + '…' : out;
  }
  function jumpToPrompt(v, rid) {
    const m = [...v.root.querySelectorAll('.msg.user')].find((x) => +x.dataset.rid === rid);
    if (m) {
      v.stick = false;
      // instant: smooth scrolling would cross the top paging zone and get shifted by prepend
      const y = m.getBoundingClientRect().top - scrollBox.getBoundingClientRect().top + scrollBox.scrollTop;
      scrollBox.scrollTop = Math.max(0, y - 12);
    } else {
      openSession(v.sid, rid); // loads the page ending at that prompt
    }
  }
  function updateRail() {
    if (railRaf) return;
    railRaf = requestAnimationFrame(() => {
      railRaf = 0;
      const v = activeId ? views.get(activeId) : null;
      if (!v) {
        rail.hidden = true;
        return;
      }
      if (v.prompts === null && !v.promptsPending && v.sid) {
        v.promptsPending = true;
        ipcUserRows(v.sid).then((rows) => {
          v.promptsPending = false;
          v.prompts = rows;
          updateRail();
        }, () => {
          v.promptsPending = false;
          v.prompts = [];
        });
      }
      const list = v.prompts || [];
      const h = scrollBox.scrollHeight;
      const ch = scrollBox.clientHeight;
      const sig = v.sid + ':' + list.length + ':' + (list.length ? list[list.length - 1].id : 0) + ':' + h + ':' + ch;
      if (sig !== railSig) {
        railSig = sig;
        const show = list.length > 0 && h > ch + 40;
        rail.hidden = !show;
        rail.textContent = '';
        railTicks = [];
        if (show) {
          rail.style.top = scrollBox.offsetTop + 4 + 'px';
          rail.style.height = ch - 8 + 'px';
          const first = list[0].id;
          const span = Math.max(1, list[list.length - 1].id - first);
          for (const p of list) {
            const b = el('button', 'rail-tick');
            b.style.top = (3 + (p.id - first) / span * 94).toFixed(3) + '%';
            const label = promptPreview(p.text);
            if (label) {
              b.dataset.tip = label;
              b.setAttribute('aria-label', label);
            }
            b.onclick = () => jumpToPrompt(v, p.id);
            rail.appendChild(b);
            railTicks.push({ el: b, id: p.id });
          }
        }
      }
      if (rail.hidden) return;
      // Active tick: the loaded prompt closest to the top of the viewport, else the newest
      // prompt at or above the bottom row of the loaded page.
      let cur = -1;
      const loaded = [...v.root.querySelectorAll('.msg.user[data-rid]')];
      if (loaded.length) {
        const boxTop = scrollBox.getBoundingClientRect().top;
        let best = Infinity;
        for (const m of loaded) {
          const y = m.getBoundingClientRect().top - boxTop + scrollBox.scrollTop;
          const d = Math.abs(y - scrollBox.scrollTop);
          if (d < best) {
            best = d;
            cur = railTicks.findIndex((tk) => tk.id === +m.dataset.rid);
          }
        }
      } else {
        const upto = v.lastRowId || 0;
        for (let i = 0; i < railTicks.length; i++) if (railTicks[i].id <= upto) cur = i;
      }
      railTicks.forEach((tk, i) => tk.el.classList.toggle('on', i === cur));
    });
  }

  // Direction is strictly per block (p / li / td / th ...): containers stay neutral so one
  // Persian sentence never flips the English paragraphs around it.
  function applyDir(root) {
    const sel = 'p, ul, ol, li, td, th, h1, h2, h3, h4, blockquote, .user-bubble, .what';
    root.querySelectorAll(sel).forEach(setDir);
    if (root.matches && root.matches(sel)) setDir(root);
    function setDir(b) {
      if (b.closest('pre')) return;
      let own = '';
      for (const n of b.childNodes) {
        if (n.nodeType === 3) own += n.nodeValue;
        else if (n.nodeType === 1 && !n.matches('pre, ul, ol, p, div, table, blockquote')) own += n.textContent;
      }
      b.setAttribute('dir', dirOf(own || b.textContent || ''));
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
    branchBtn(wrap);
    v.root.appendChild(wrap);
    v.cur = null;
    v.stick = true;
    hideHeroFor(v);
    v.prompts = null;
    scrollIfActive(v);
    updateRail();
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
    updateRail();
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
    const rvT = setAutoDir(el('div', 'rv-title', m ? t('reviewTitle') : t('note')));
    content.appendChild(rvT);
    const items = el('div', 'rv-items');
    body.split(/\s*·\s*/).filter(Boolean).forEach((part, i, arr) => {
      const span = setAutoDir(el('span', 'rv-item', part));
      items.appendChild(span);
      if (i < arr.length - 1) items.appendChild(el('span', 'rv-sep', ' · '));
    });
    content.appendChild(items);
    row.appendChild(content);
    v.cur = null;
    v.root.appendChild(row);
    hideHeroFor(v);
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
      branchBtn(wrap);
      speakBtn(wrap);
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

  // Only the tool name is highlighted; the command after «name: » stays plain.
  function toolTitle(title) {
    const s = String(title || 'tool');
    const i = s.indexOf(': ');
    const frag = document.createDocumentFragment();
    if (i < 0) frag.appendChild(el('span', 'tname', s));
    else frag.append(el('span', 'tname', s.slice(0, i)), s.slice(i + 2));
    return frag;
  }

  function paintTool(v, row, status) {
    row.glyph.textContent =
      status === 'completed' ? '✓' : status === 'failed' ? '✗' : (KIND_ICON[row.kind] || '●');
    const title = row.title || 'tool';
    row.body.textContent = '';
    if (row.text) {
      const det = el('details');
      const sm = el('summary');
      sm.setAttribute('dir', 'ltr');
      sm.appendChild(toolTitle(title));
      const pre = el('pre', '', row.text);
      pre.setAttribute('dir', 'ltr');
      det.append(sm, pre);
      row.body.appendChild(det);
    } else {
      row.body.appendChild(toolTitle(title));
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
    hideHeroFor(v);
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

  function addError(v, text, reconnect) {
    const row = el('div', 'err', text);
    if (reconnect) {
      const a = el('a', 'reconnect-link', t('reconnectNow'));
      a.href = '#';
      a.onclick = (e) => {
        e.preventDefault();
        reconnectSession(v, row);
      };
      row.append(' ', a);
    }
    v.root.appendChild(row);
    v.cur = null;
    scrollIfActive(v);
  }

  // Re-attach the session (after the gateway restarted) and pull anything that landed in state.db.
  async function reconnectSession(v, row) {
    if (acpDead) {
      setStatus(t('reconnectFailed'));
      return;
    }
    v.error = false;
    v.attachPromise = null;
    v.attached = false;
    v.loading = false;
    clearWaiting(v);
    try {
      await attachSession(v);
      if (row) row.remove();
      await refreshFromDb(v);
      refreshSidebar();
      if (v.sid === activeId) updateComposer();
    } catch (e) {
      setStatus(t('reconnectFailed') + (e.message || ''));
    }
  }

  // A Hermes status line (retry/rate-limit/compaction) in the user's language when the
  // known retry shapes match; anything else is shown as Hermes sent it.
  function statusText(raw) {
    const s = String(raw || '').trim();
    const m = s.match(/(?:retrying in|waiting)\s+([\d.]+)s(?:\s*\(attempt\s*(\d+)\/(\d+)\))?/i);
    if (!m) return s;
    return t(/rate limited/i.test(s) ? 'stRateLimited' : 'stRetrying', {
      s: Math.round(Number(m[1])),
      att: m[2] ? ` (${m[2]}/${m[3]})` : '',
    });
  }

  // Known gateway/transport failures get a plain sentence instead of a raw error token.
  function promptError(msg) {
    const raw = String(msg || '').trim();
    if (raw === 'admitted_turn_failed') return t('turnFailed');
    if (/Gateway disconnected|Gateway connection failed/i.test(raw)) return t('connLost');
    if (/Gateway bootstrap timed out|taking too long to answer/i.test(raw)) return t('gwNoAnswer');
    return raw || t('promptFailed');
  }

  function isConnError(msg) {
    return /Gateway disconnected|Gateway connection failed|Gateway bootstrap timed out|taking too long to answer/i.test(String(msg || ''));
  }

  // Ephemeral "working on it" row at the end of the transcript while a turn waits for its
  // first tokens (or a retry is pending); removed as soon as real output lands.
  function showWaiting(v, text) {
    if (!v.waitEl) {
      const row = el('div', 'waiting');
      const dots = el('span', 'wait-dots');
      dots.append(el('i'), el('i'), el('i'));
      row.append(dots, el('span', 'wait-text'));
      v.waitEl = row;
    }
    const label = v.waitEl.querySelector('.wait-text');
    label.textContent = text;
    setAutoDir(label);
    if (v.waitEl.parentNode !== v.root) v.root.appendChild(v.waitEl);
    hideHeroFor(v);
    scrollIfActive(v);
  }

  function clearWaiting(v) {
    if (!v.waitEl) return;
    v.waitEl.remove();
    v.waitEl = null;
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
        if (text) items.push({ type: 'user', text, rid: r.id });
      } else if (r.role === 'assistant') {
        if (r.reasoning) items.push({ type: 'thought', text: r.reasoning });
        const text = textOfBlock(r.content);
        if (text) items.push({ type: 'assistant', text, rid: r.id });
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
      if (item.rid) wrap.dataset.rid = item.rid;
      const bubble = el('div', 'user-bubble');
      wrap.appendChild(bubble);
      const ex = extractUserImages(item.text);
      renderUserBubble(bubble, ex.text, ex.imgs);
      rawText.set(wrap, ex.text);
      copyBtn(wrap);
      branchBtn(wrap);
      return wrap;
    }
    if (item.type === 'assistant') {
      const wrap = el('div', 'msg assistant');
      if (item.rid) wrap.dataset.rid = item.rid;
      const md = el('div', 'md');
      md.innerHTML = window.renderMarkdown(item.text);
      applyDir(md);
      hydrateImages(md);
      wrap.appendChild(md);
      rawText.set(wrap, item.text);
      copyBtn(wrap);
      branchBtn(wrap);
      speakBtn(wrap);
      return wrap;
    }
    if (item.type === 'thought') {
      const box = el('details', 'thought');
      box.open = !config.autoCollapseThinking;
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
      const sm = el('summary');
      sm.setAttribute('dir', 'ltr');
      sm.appendChild(toolTitle(item.title || 'tool'));
      const pre = el('pre', '', item.text);
      pre.setAttribute('dir', 'ltr');
      det.append(sm, pre);
      body.appendChild(det);
    } else {
      body.appendChild(toolTitle(item.title || 'tool'));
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
      placeApprovals(v);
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
    markFinalSpeak(v.root);
    updateRail();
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
        markFinalSpeak(v.root);
        after = rows[rows.length - 1].id;
        v.lastRowId = after;
        hero.hidden = true;
        updateRail();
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
    const params = {
      sessionId: v.sid,
      cwd: v.cwd || home || '/',
      _meta: { hermesLite: { skipReplay: true } },
    };
    const previewServers = previewMcp ? [previewMcp] : [];
    v.attachPromise = rpc('session/load', { ...params, mcpServers: previewServers }).catch((e) => {
      // Old chat or a busy turn: the gateway only rebinds the editor MCP while idle; keep the
      // session's current servers instead of failing the attach.
      if (previewServers.length) return rpc('session/load', { ...params, mcpServers: [] });
      throw e;
    }).then(
      (r) => {
        setModels(v, r.models);
        setConfigOptions(v, r.configOptions);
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
    if (u._meta && u._meta.hermes === 'status') {
      const status = (u.content && u.content.text) || '';
      if (status.trim()) showWaiting(v, statusText(status));
      return;
    }
    if (u.sessionUpdate === 'hermes_prompt_closed') {
      // The gateway withdrew the prompt (timeout, Stop, answered in another window).
      if (u.prompt === 'sudo' && v.modals) [...v.modals.values()].forEach((close) => close());
      return;
    }
    if (u.sessionUpdate !== 'agent_thought_chunk') closeThought(v);
    switch (u.sessionUpdate) {
      case 'user_message_chunk':
        pushUserChunk(v, (u.content && u.content.text) || '');
        break;
      case 'agent_message_chunk': {
        const text = (u.content && u.content.text) || '';
        if (text) clearWaiting(v);
        if (u._meta && u._meta.hermes === 'review') {
          if (text) appendReview(v, text);
        } else if (text) appendAssistant(v, text);
        break;
      }
      case 'agent_thought_chunk': {
        const thought = (u.content && u.content.text) || '';
        if (thought) clearWaiting(v);
        appendThought(v, thought);
        break;
      }
      case 'tool_call':
        clearWaiting(v);
        toolUpdate(v, u, true);
        break;
      case 'tool_call_update':
        clearWaiting(v);
        toolUpdate(v, u, false);
        break;
      case 'session_info_update':
        if (u.title) setTitle(sid, u.title);
        break;
      case 'config_option_update':
        setConfigOptions(v, u.configOptions);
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

  // Turbo mode picks the least-privileged allow option (allow_once) so turns never stall,
  // without granting permanent permissions.
  function autoAllowOption(options) {
    return options.find((o) => o.kind === 'allow_once' || o.optionId === 'allow_once')
      || options.find((o) => String(o.kind || '').startsWith('allow'))
      || options[0];
  }

  function onPermission(msg) {
    const p = msg.params || {};
    if (config.turbo) {
      const o = autoAllowOption(p.options || []);
      if (o) {
        sendRaw({ jsonrpc: '2.0', id: msg.id, result: { outcome: { outcome: 'selected', optionId: o.optionId } } });
        return;
      }
    }
    const v = ensureView(p.sessionId || activeId);
    v.pending.set(msg.id, 'approval');
    renderSessions();
    const card = el('div', 'approval');
    const what = el('div', 'what', [(p.toolCall && p.toolCall.title) || '', toolText(p.toolCall || {})].filter(Boolean).join('\n'));
    applyDir(what);
    const opts = el('div', 'opts');
    (p.options || []).forEach((o, i) => {
      const b = el('button', i === 0 ? 'primary' : '', o.name || o.optionId);
      b.onclick = () => {
        sendRaw({ jsonrpc: '2.0', id: msg.id, result: { outcome: { outcome: 'selected', optionId: o.optionId } } });
        v.pending.delete(msg.id);
        v.approvalCards.delete(msg.id);
        card.remove();
        renderSessions();
      };
      opts.appendChild(b);
    });
    card.append(what, opts);
    v.approvalCards.set(msg.id, card);
    clearWaiting(v);
    v.root.appendChild(card);
    hideHeroFor(v);
    scrollIfActive(v);
    if (v.sid !== activeId || !windowFocused()) notify('Hermes', t('notifyApproval'));
  }

  function onElicit(msg) {
    const p = msg.params || {};
    const sudo = !!(p._meta && p._meta.hermes === 'sudo');
    if (config.turbo && !sudo) {
      // Same as pressing Skip: the agent carries on without a user answer.
      sendRaw({ jsonrpc: '2.0', id: msg.id, result: { action: 'decline' } });
      return;
    }
    const v = ensureView(p.sessionId || activeId);
    v.pending.set(msg.id, 'question');
    renderSessions();
    const schema = (p.requestedSchema && p.requestedSchema.properties && p.requestedSchema.properties.answer) || { type: 'string' };
    const overlay = el('div', 'modal-backdrop');
    const card = el('div', 'modal');
    const title = sudo ? el('div', 'modal-title', t('sudoTitle'))
      : setAutoDir(el('div', 'modal-title', unescapeU(p.message) || t('question')));
    card.appendChild(title);
    const body = el('div', 'modal-body');
    if (sudo && p._meta.command) {
      const cmd = el('div', 'modal-hint', t('sudoCommand').replace('{cmd}', p._meta.command));
      cmd.dir = 'auto';
      body.appendChild(cmd);
    }
    card.appendChild(body);
    const footer = el('div', 'modal-actions');
    const close = () => {
      v.pending.delete(msg.id);
      overlay.remove();
      if (v.modals) v.modals.delete(msg.id);
      renderSessions();
    };
    const finish = (result) => {
      sendRaw({ jsonrpc: '2.0', id: msg.id, result });
      close();
    };
    if (sudo) {
      if (!v.modals) v.modals = new Map();
      v.modals.set(msg.id, close);  // closed locally when the gateway withdraws the prompt
    }
    if (Array.isArray(schema.enum)) {
      let selected = null;
      const row = el('div', 'opt-row');
      for (const opt of schema.enum) {
        const b = setAutoDir(el('button', 'opt', unescapeU(opt)));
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
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.value = opt;
        boxes.push(cb);
        lab.append(cb, document.createTextNode(' ' + unescapeU(opt)));
        setAutoDir(lab);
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
      field.type = sudo || schema.format === 'password' ? 'password' : 'text';
      field.setAttribute('dir', 'auto');
      field.placeholder = sudo ? t('sudoPlaceholder') : t('typeAnswer');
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

  // Pending prompts (approval cards, clarify modals) keep a row flagged until answered.
  function attentionOf(s) {
    const v = views.get(s.id);
    if (!v || !v.pending || !v.pending.size) return '';
    for (const kind of v.pending.values()) if (kind === 'approval') return 'approval';
    return 'question';
  }

  function dotClass(s) {
    const v = views.get(s.id);
    if (attentionOf(s)) return 'dot ask';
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
    box.style.maxHeight = Math.max(1, Number(config.projectLimit) || 6) * 30 + 'px';
    for (const p of projectsList) {
      const row = el('div', 'proj' + (projectFilter === p.id ? ' active' : ''));
      row.dataset.pid = p.id;
      row.title = p.path || '';
      row.innerHTML = '<svg width="13" height="13" viewBox="0 0 16 16"><path d="M1.5 4.2c0-.7.6-1.2 1.2-1.2h3.1l1.4 1.5h6.1c.7 0 1.2.6 1.2 1.2v6.1c0 .7-.6 1.2-1.2 1.2H2.7c-.7 0-1.2-.6-1.2-1.2V4.2z" fill="currentColor" fill-opacity="0.3" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/></svg>';
      if (p.color) row.querySelector('svg').style.color = p.color;
      row.appendChild(el('span', 'pname', p.name || p.id));
      row.onclick = () => {
        projectFilter = projectFilter === p.id ? null : p.id;
        renderProjects();
        renderSessions();
      };
      row.oncontextmenu = (e) => {
        e.preventDefault();
        closeCtxMenu();
        const menu = el('div', 'ctx-menu');
        const b = el('button', 'ctx-item', t('renameProject'));
        b.onclick = (ev) => {
          ev.stopPropagation();
          closeCtxMenu();
          startRenameProject(p, row);
        };
        menu.appendChild(b);
        const sw = el('div', 'proj-swatches');
        sw.title = t('projectColor');
        const colors = [
          ...window.SESSION_COLORS,
          ...window.SESSION_COLORS.map((c) => c.replace('58%', '40%')),
        ];
        for (const c of colors) {
          const sb = el('button', 'proj-swatch' + (p.color === c ? ' on' : ''));
          sb.style.background = c;
          sb.onclick = (ev) => {
            ev.stopPropagation();
            closeCtxMenu();
            p.color = c;
            send({ cmd: 'project_color', id: p.id, color: c });
            renderProjects();
            renderSessions();
            updateComposer();
          };
          sw.appendChild(sb);
        }
        menu.appendChild(sw);
        document.body.appendChild(menu);
        const r = menu.getBoundingClientRect();
        menu.style.left = Math.min(e.clientX, window.innerWidth - r.width - 8) + 'px';
        menu.style.top = Math.min(e.clientY, window.innerHeight - r.height - 8) + 'px';
        ctxMenu = menu;
      };
      box.appendChild(row);
    }
  }

  function startRenameProject(p, row) {
    const nameEl = row.querySelector('.pname');
    if (!nameEl) return;
    const old = p.name || '';
    const inp = document.createElement('input');
    inp.className = 'proj-rename';
    inp.value = old;
    inp.setAttribute('dir', 'auto');
    nameEl.replaceWith(inp);
    inp.focus();
    inp.select();
    let done = false;
    const finish = (save) => {
      if (done) return;
      done = true;
      const name = inp.value.trim();
      if (save && name && name !== old && name.length <= 120) {
        p.name = name;
        send({ cmd: 'project_rename', id: p.id, name });
      }
      renderProjects();
      renderSessions();
      updateComposer();
    };
    inp.onclick = (e) => e.stopPropagation();
    inp.onkeydown = (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') {
        e.preventDefault();
        finish(true);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        finish(false);
      }
    };
    inp.onblur = () => finish(true);
  }

  function renderSessions() {
    const box = $('#sessions');
    const keep = box.scrollTop;
    box.textContent = '';
    const visible = sessionsList.filter((s) => {
      if (s.archived && !config.showArchived) return false;
      if (projectFilter && (s.project || '') !== projectFilter) return false;
      return true;
    });
    // Rows waiting on the user float to the top of their group until handled; the rest by last update.
    visible.sort((a, b) => (attentionOf(a) ? 0 : 1) - (attentionOf(b) ? 0 : 1) || (b.at || 0) - (a.at || 0));
    const seen = config.seen || (config.seen = {});
    let seenChanged = false;
    const addRow = (s) => {
      // A pending new chat has id ''; highlight it as active like any opened session.
      const active = s.id ? s.id === activeId : activeId === '';
      // Opening a chat (or seeing one for the first time) clears its unread mark; a newer reply sets it again.
      if (s.id && s.at && (active || seen[s.id] === undefined)) seenChanged = markSeen(s.id, s.at) || seenChanged;
      const unread = !!s.id && !active && s.at > (Number(seen[s.id]) || 0);
      const kind = attentionOf(s);
      const v = views.get(s.id);
      const work = !!(kind || unread || s.busy || (v && v.busy));
      const row = el('div', 'session' + (active ? ' active' : '') + (s.archived ? ' archived' : '') + (kind ? ' attention' : '') + (work ? ' work' : ''));
      row.dataset.sid = s.id || '';
      const named = s.title && s.title !== 'New chat' && s.title !== 'New Conversation';
      const st = named ? s.title : t('newChatTitle');
      const ttl = setAutoDir(el('span', 't', st));
      const cls = dotClass(s);
      const dot = el('span', cls);
      // A titled chat's dot carries its session colour (auto-topic classifier);
      // live/error states keep their own colour.
      const mode = dotMode();
      const col = named && config.colorize !== false && (mode === 'color' || mode === 'work-color') ? window.sessionColor(s.title, config.colorNames) : null;
      if (col && cls !== 'dot busy' && cls !== 'dot err' && cls !== 'dot ask') dot.style.background = col;
      const tail = kind
        ? el('span', 'attn-tag', t(kind === 'approval' ? 'attentionApproval' : 'attentionQuestion'))
        : el('span', 'age', ageLabel(s.at));
      row.append(dot, ttl, tail);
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
      box.scrollTop = keep;
      fitSessions();
      if (seenChanged) saveConfig();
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
    box.scrollTop = keep;
    fitSessions();
    if (seenChanged) saveConfig();
  }

  // At the top of the list no row may be cut in half: hide the one that does not fit
  // until the user scrolls (then normal clipping is fine).
  function fitSessions() {
    const box = $('#sessions');
    if (!box) return;
    const kids = box.children;
    for (let i = 0; i < kids.length; i++) kids[i].classList.remove('off');
    if (box.scrollTop > 0) return;
    const bottom = box.getBoundingClientRect().bottom;
    for (let i = 0; i < kids.length; i++) {
      if (kids[i].getBoundingClientRect().bottom > bottom + 0.5) {
        kids[i].classList.add('off');
        break;
      }
    }
  }
  $('#sessions').addEventListener('scroll', fitSessions);
  if (window.ResizeObserver) new ResizeObserver(fitSessions).observe($('#sessions'));
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(fitSessions);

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
    if ((config.lastProject || '') !== (pid || '')) {
      config.lastProject = pid || '';
      saveConfig();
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
  function refreshSidebar() {
    refreshProjects();
    send({ cmd: 'sessions_list' });
    refreshBranches(true);
    refreshChanges(true);
  }
  // Hermes backend (gateway) liveness: green/red dot at the titlebar end; a click restarts it.
  let gwUp = null;
  let gwRestarting = false;
  function gwTitle() {
    return t(gwRestarting ? 'backendRestarting' : gwUp ? 'backendUp' : 'backendDown');
  }
  function pollGateway() {
    send({ cmd: 'gateway_status' });
  }
  window.__gatewayStatus = (up) => {
    if (up && gwRestarting) gwRestarting = false;
    gwUp = !!up;
    const b = $('#gw-dot');
    if (!b) return;
    b.classList.toggle('up', gwUp);
    b.classList.toggle('down', !gwUp);
    b.title = gwTitle();
  };
  setInterval(() => {
    if (!document.hidden) pollGateway();
  }, 3000);
  pollGateway();
  $('#gw-dot').onclick = () => {
    if (gwRestarting) return;
    gwRestarting = true;
    $('#gw-dot').title = gwTitle();
    send({ cmd: 'gateway_restart' });
    setTimeout(pollGateway, 500);
  };
  // Turns running in another window change the busy flag with no focus event here.
  setInterval(() => {
    if (!document.hidden) send({ cmd: 'sessions_list' });
  }, 3000);
  window.addEventListener('focus', refreshSidebar);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) refreshSidebar();
  });
  window.__sessionsLoaded = (list) => {
    if (!Array.isArray(list)) return;
    for (const n of list) {
      const s = sessionsList.find((x) => x.id === n.id);
      if (s) Object.assign(s, { at: n.at, title: n.title, busy: n.busy, archived: n.archived, project: n.project });
      else sessionsList.push(n);
    }
    renderSessions();
    if (activeId) updateComposer();
  };
  window.__projectCreated = (proj) => {
    if (!proj || !proj.id) {
      setStatus(t('couldNotCreateProject'));
      return;
    }
    projectsList.push(proj);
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
  window.__projectColor = (id, color, ok) => {
    if (ok) return;
    refreshProjects();
    setStatus(t('couldNotUpdateProject'));
  };
  window.__projectRenamed = (id, name, ok) => {
    if (!ok) {
      refreshProjects();
      setStatus(t('couldNotRenameProject'));
      return;
    }
    const p = projectsList.find((x) => x.id === id);
    if (p) p.name = name;
    renderProjects();
    renderSessions();
    updateComposer();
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
    const folderSvg = '<svg width="14" height="14" viewBox="0 0 16 16"><path d="M1.5 4.2c0-.7.6-1.2 1.2-1.2h3.1l1.4 1.5h6.1c.7 0 1.2.6 1.2 1.2v6.1c0 .7-.6 1.2-1.2 1.2H2.7c-.7 0-1.2-.6-1.2-1.2V4.2z" fill="currentColor" fill-opacity="0.3" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/></svg>';
    const noneSvg = '<svg width="14" height="14" viewBox="0 0 16 16"><path d="M2.5 4h11l-1 8.7c-.1.7-.6 1.3-1.3 1.3H4.8c-.7 0-1.2-.6-1.3-1.3L2.5 4z" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/><path d="M1.5 4h13M6 2h4" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/></svg>';
    const renderList = () => {
      list.textContent = '';
      const q = search.value.trim().toLowerCase();
      const mkRow = (id, name, icon, color) => {
        const b = el('button', 'proj-item');
        b.innerHTML = icon;
        if (color) b.querySelector('svg').style.color = color;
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
        mkRow(p.id, p.name || p.id, folderSvg, p.color);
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

  // Reasoning effort is the gateway's `reasoning_effort` config option on the session reply.
  function effortOption(v) {
    const opts = v && v.configOptions;
    const found = Array.isArray(opts) ? opts.find((o) => o.id === 'reasoning_effort') : null;
    return found || cachedEffort;
  }

  function setConfigOptions(v, options) {
    if (!v || !Array.isArray(options)) return;
    v.configOptions = options;
    const eff = options.find((o) => o.id === 'reasoning_effort');
    if (eff && JSON.stringify(eff) !== JSON.stringify(cachedEffort)) {
      cachedEffort = eff;
      config.effortCache = eff;
      saveConfig();
    }
    if (v.sid === activeId) updateComposer();
  }

  function closeEffortMenu() {
    $('#effort-menu').hidden = true;
  }

  function openEffortMenu() {
    const v = activeId ? views.get(activeId) : null;
    const opt = effortOption(v);
    if (!opt) return;
    const menu = $('#effort-menu');
    menu.textContent = '';
    for (const o of opt.options || []) {
      const item = el('div', 'model-item');
      item.appendChild(el('span', 'mn', effortLabel(o)));
      if (o.value === opt.currentValue) item.appendChild(el('span', 'tick', '✓'));
      item.onclick = () => pickEffort(o.value);
      menu.appendChild(item);
    }
    menu.hidden = false;
  }

  async function pickEffort(value) {
    const v = activeId ? views.get(activeId) : null;
    closeEffortMenu();
    const opt = effortOption(v);
    if (!v || !v.sid || !opt || opt.currentValue === value) return;
    try {
      if (v.attachPromise) await v.attachPromise;
      else if (!v.attached) await attachSession(v);
      const r = await rpc('session/set_config_option', { sessionId: v.sid, configId: opt.id, value });
      setConfigOptions(v, r.configOptions);
    } catch (e) {
      setStatus(t('effortFailed') + (e.message || ''));
    }
  }

  function openModelMenu() {
    const v = activeId ? views.get(activeId) : null;
    const menu = $('#model-menu');
    menu.textContent = '';
    const mm = (v && v.models) || cachedModels;
    const models = (mm && mm.availableModels) || [];
    let search = null;
    const items = [];
    if (!models.length) {
      menu.appendChild(el('div', 'model-item loading', t('loadingModels')));
      // Models arrive from session/new, a session/load reply, or the background primer in Rust.
      if (v) ensureAttached(v);
    } else {
      search = el('input', 'model-search');
      search.type = 'search';
      search.placeholder = t('searchModels');
      search.oninput = () => {
        const q = search.value.trim().toLowerCase();
        for (const { item, hay } of items) item.hidden = !!q && !hay.includes(q);
      };
      menu.appendChild(search);
    }
    for (const m of models) {
      const item = el('div', 'model-item');
      const info = el('div', 'info');
      const mn = el('div', 'mn');
      const raw = m.name || m.modelId;
      const sep = raw.indexOf(' · ');
      if (sep > 0) {
        mn.appendChild(el('span', 'prov', raw.slice(0, sep)));
        mn.appendChild(document.createTextNode(' · ' + raw.slice(sep + 3)));
      } else {
        mn.textContent = raw;
      }
      setAutoDir(mn);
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
        const d2 = setAutoDir(el('div', 'md2', desc));
        info.appendChild(d2);
      }
      item.appendChild(info);
      if (mm.currentModelId === m.modelId) item.appendChild(el('span', 'tick', '✓'));
      item.onclick = () => pickModel(m.modelId, m);
      items.push({ item, hay: (raw + ' ' + (m.modelId || '')).toLowerCase() });
      menu.appendChild(item);
    }
    menu.hidden = false;
    if (search) search.focus();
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

  $('#theme-btn').onclick = () => {
    config.theme = document.body.dataset.theme === 'dark' ? 'light' : 'dark';
    applyConfig();
    saveConfig();
  };
  $('#search-btn').onclick = (e) => {
    e.stopPropagation();
    openLauncher();
  };

  $('#tb-menu').onclick = (e) => {
    e.stopPropagation();
    if (window.matchMedia('(max-width: 760px)').matches) {
      document.body.classList.toggle('sidebar-open');
    } else {
      document.body.classList.toggle('sidebar-collapsed');
    }
  };
  $("#backdrop").onclick = closeSidebar;

  async function openSession(sid, mid) {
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
    if (!mid && (v.attached || v.itemsLoaded)) {
      v.stick = true;
      scrollBottom();
      refreshFromDb(v);
      ensureAttached(v);
      return;
    }
    v.itemsLoaded = true;
    try {
      // A search hit loads the page that ends at that message, so it lands on screen.
      await loadTailPage(v, mid ? mid + 1 : null, true);
    } catch (e) {
      v.itemsLoaded = false;
      addError(v, t('couldNotOpenChat') + (e.message || ''));
    }
    ensureAttached(v);
    if (v.sid === activeId) updateComposer();
  }

  let chatPending = null;

  function newChat() {
    if (chatPending) {
      input.focus();
      return chatPending;
    }
    chatPending = startChat().finally(() => {
      chatPending = null;
    });
    return chatPending;
  }

  async function startChat() {
    saveDraftNow();
    hideSettings();
    closeModelMenu();
    closeSidebar();
    // A new chat keeps the project of the chat you left (else the sidebar's project
    // filter, else the last project used), so it never has to be picked again.
    if (!pendingProject) {
      const prev = activeId ? sessionsList.find((x) => x.id === activeId) : null;
      const id = (prev && prev.project) || projectFilter || config.lastProject || '';
      if (projectsList.some((p) => p.id === id)) pendingProject = id;
    }
    const prevId = activeId;
    if (prevId) delete drafts[''];
    const placeholder = { id: '', title: t('newChatTitle'), cwd: home, project: pendingProject || '', at: Math.floor(Date.now() / 1000) };
    sessionsList.unshift(placeholder);
    // Show the blank chat before session/new answers, so keys typed right after Ctrl+N
    // land in this chat instead of the previous one (and are not wiped on restore).
    const v = ensureView('', home);
    activeId = '';
    renderSessions();
    showView(v);
    renderQueue(v);
    restoreDraftFor('');
    input.focus();
    try {
      // Editor MCP shim (scripts/preview_mcp.py) -> hermes-lite's preview pane tools.
      const r = await rpc('session/new', {
        cwd: home || '/', mcpServers: previewMcp ? [previewMcp] : [],
        // lite caches the model picker on disk; the provider probe costs ~3s on every new chat
        _meta: { hermesLite: { skipModels: !!cachedModels } },
      });
      const sid = r.sessionId;
      placeholder.id = sid;
      if (pendingProject) {
        placeholder.project = pendingProject;
        send({ cmd: 'session_project', session: sid, project: pendingProject });
        pendingProject = null;
      }
      if (views.get('') === v) views.delete('');
      v.sid = sid;
      views.set(sid, v);
      activeId = sid;
      if (drafts['']) {
        drafts[sid] = drafts[''];
        delete drafts[''];
        saveDraftNow();
      }
      v.attached = true;
      setModels(v, r.models);
      setConfigOptions(v, r.configOptions);
      renderSessions();
      showView(v);
      renderQueue(v);
      updateComposer();
      input.focus();
    } catch (e) {
      sessionsList = sessionsList.filter((s) => s !== placeholder);
      if (views.get('') === v) views.delete('');
      if (activeId === '') {
        activeId = prevId;
        const pv = prevId ? views.get(prevId) : null;
        if (pv) {
          showView(pv);
          renderQueue(pv);
        } else {
          v.root.remove();
          hero.hidden = false;
        }
        restoreDraftFor(prevId || '');
        updateComposer();
      }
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

  // Only a message that starts with "?" / "؟" goes to DeepSeek's free web chat (logged in in the
  // preview pane); everything else is a normal Hermes turn. The leading mark is stripped.
  function deepseekRoute(text) {
    const forced = text.match(/^[?؟]+\s*([\s\S]+)/);
    return forced ? forced[1].trim() : '';
  }
  let dsSeq = 0;
  const dsPending = new Map();
  function askDeepSeek(v, text, question) {
    addUser(v, text, []);
    const wrap = el('div', 'msg assistant');
    const md = el('div', 'md');
    wrap.appendChild(md);
    rawText.set(wrap, '');
    copyBtn(wrap);
    speakBtn(wrap);
    v.root.appendChild(wrap);
    v.cur = null;
    v.stick = true;
    hideHeroFor(v);
    md.textContent = t('dsAsking');
    applyDir(md);
    scrollIfActive(v);
    const id = ++dsSeq;
    dsPending.set(id, { v, wrap, md });
    send({ cmd: 'ds_ask', id, sid: v.sid, text: question, orig: text });
  }
  window.__dsAnswer = (id, res) => {
    const p = dsPending.get(id);
    if (!p) return;
    dsPending.delete(id);
    const { v, wrap, md } = p;
    if (res && res.ok) {
      const ans = String(res.text || '');
      rawText.set(wrap, ans);
      md.innerHTML = window.renderMarkdown(ans);
      applyDir(md);
      hydrateImages(md);
      markFinalSpeak(v.root);
      scrollIfActive(v);
      syncCursor(v);
    } else {
      md.textContent = t('dsFailed') + ((res && res.error) || t('unknownError'));
      applyDir(md);
    }
  };

  async function submit() {
    const text = input.value.trim();
    if (!text || acpDead) return;
    const files = attachments.slice();
    attachments = [];
    renderAttachments();
    input.value = '';
    autosize();
    saveDraftNow();
    const dsq = deepseekRoute(text);
    if (!activeId) {
      // Paint the message and a "starting chat…" row immediately: session/new can take a
      // second, and a screen that does not change reads as a lost message.
      const pending = newChat();
      const pv = views.get('');
      if (pv && !dsq) {
        addUser(pv, text, files);
        showWaiting(pv, t('startingChat'));
        pv.preShown = text;
      }
      await pending;
      // The new chat failed (startChat dropped its view and fell back to the last one).
      if (pv && ![...views.values()].includes(pv)) {
        // The chat never came up; put the message back so it is not lost.
        if (!input.value) {
          input.value = text;
          attachments = files;
          renderAttachments();
          autosize();
          updateComposer();
        }
        return;
      }
      if (!activeId) return;
    }
    const v = views.get(activeId);
    if (!v) return;
    if (dsq) {
      askDeepSeek(v, text, dsq);
      input.focus();
      return;
    }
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
    if (v.preShown !== text) addUser(v, text, files);
    v.preShown = null;
    const started = sessionsList.find((x) => x.id === v.sid);
    if (started) started.at = Math.floor(Date.now() / 1000);
    v.cur = null;
    v.busyCount += 1;
    v.busy = true;
    v.error = false;
    showWaiting(v, t('processing'));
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
      clearWaiting(v);
      addError(v, promptError(e.message), isConnError(e.message));
    } finally {
      clearWaiting(v);
      v.busyCount -= 1;
      v.busy = v.busyCount > 0;
      closeThought(v);
      markFinalSpeak(v.root);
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
        stampRids(v, rows);
        after = rows[rows.length - 1].id;
        v.lastRowId = after;
        if (rows.length < 200) return;
      }
    } catch (e) {
      /* cursor stays; next open's refreshFromDb catches up */
    }
  }

  // Live messages streamed over ACP have no row id until the turn is committed; match the new
  // state.db rows back to them by text so "branch from here" works before the chat is reopened.
  function stampRids(v, rows) {
    const els = [...v.root.querySelectorAll('.msg:not([data-rid])')];
    if (!els.length) return;
    const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();
    for (const r of rows) {
      if (r.role !== 'user' && r.role !== 'assistant') continue;
      let text = r.content || '';
      if (text.startsWith('[')) {
        const arr = parseJson(text);
        if (Array.isArray(arr)) text = arr.map((b) => (b && b.type === 'text' && b.text) || '').join('\n');
      }
      const want = norm(text);
      if (!want) continue;
      const hit = els.find((x) => !x.dataset.rid && x.classList.contains(r.role) && norm(rawText.get(x)) === want);
      if (hit) hit.dataset.rid = String(r.id);
    }
  }

  // A turn running in another surface (or before a window restart) has no local busy flag;
  // the sidebar's turn-lease flag still tells us it is running so Stop stays available.
  function isRunning(v) {
    if (!v) return false;
    return !!v.busy || !!(v.sid && (sessionsList.find((s) => s.id === v.sid) || {}).busy);
  }

  function updateComposer() {
    // dir="auto" on an empty textarea resolves to LTR, so the Persian placeholder would sit
    // left-aligned; while empty follow the UI direction, once there is a value let auto decide.
    input.dir = input.value ? dirOf(input.value) : (document.documentElement.dir === 'rtl' ? 'rtl' : 'ltr');
    const v = activeId ? views.get(activeId) : null;
    const busy = !!(v && v.busy);
    const hasText = input.value.trim().length > 0;
    // While a turn is running, a typed message is still sendable (Hermes queues it);
    // an empty composer turns the button into stop.
    const showStop = isRunning(v) && !hasText;
    sendBtn.innerHTML = showStop ? STOP : ARROW;
    sendBtn.classList.toggle('stop', showStop);
    sendBtn.classList.toggle('ready', showStop || hasText);
    input.disabled = acpDead;
    if (!acpDead) {
      input.placeholder = busy
        ? (config.steerWhileBusy ? t('steerReply') : t('queueMessage'))
        : (hero.hidden ? t('askAnything') : greetingText());
    }
    let name = t('model');
    let providerName = '';
    const mm = (v && v.models) || cachedModels;
    const nm = $('#model-name');
    nm.textContent = t('model');
    if (mm && mm.availableModels) {
      const cur = mm.availableModels.find((x) => x.modelId === mm.currentModelId);
      name = cur ? cur.name || cur.modelId : mm.currentModelId || t('model');
      const sep = name.indexOf(' · ');
      nm.textContent = '';
      if (sep > 0) {
        providerName = name.slice(0, sep);
        if (config.showProvider !== false) {
          nm.appendChild(el('span', 'prov', providerName));
          nm.appendChild(document.createTextNode(' · ' + name.slice(sep + 3)));
        } else {
          nm.textContent = name.slice(sep + 3);
        }
      } else {
        nm.textContent = name;
      }
    }
    setAutoDir(nm);
    const dot = $('#model-dot');
    if (dot) dot.innerHTML = mm && mm.availableModels ? providerIcon(providerName) : '<span class="dot-fallback"></span>';
    const eff = effortOption(v);
    const ewrap = $('#effort-wrap');
    if (eff && (eff.options || []).length) {
      const ecur = (eff.options || []).find((o) => o.value === eff.currentValue);
      $('#effort-name').textContent = ecur ? effortLabel(ecur) : (eff.currentValue || '');
      ewrap.hidden = false;
    } else {
      ewrap.hidden = true;
      closeEffortMenu();
    }
    const pn = $('#project-name');
    const pbtn = $('#project-btn');
    if (pn && pbtn) {
      const proj = projectsList.find((x) => x.id === currentProjectId());
      pn.textContent = proj ? proj.name : t('noProject');
      setAutoDir(pn);
      pbtn.classList.toggle('set', !!proj);
      const pico = pbtn.querySelector('svg');
      if (pico) pico.style.color = (proj && proj.color) || '';
      pbtn.title = proj && proj.path ? proj.path : t('project');
    }
    refreshBranches();
    refreshChanges();
    filesFollowRoot();
    $('#model-btn').style.opacity = v && (v.models || cachedModels) ? '1' : '0.7';
  }

  function currentProjectId() {
    if (activeId) {
      const s = sessionsList.find((x) => x.id === activeId);
      return (s && s.project) || '';
    }
    return pendingProject || '';
  }

  // ---------- git branch of the selected project ----------
  let branchFor = '', branchName = '', branchList = [];
  function refreshBranches(force) {
    const pid = currentProjectId();
    if (!pid) {
      branchFor = ''; branchName = ''; branchList = [];
      applyBranch();
      return;
    }
    if (pid !== branchFor || force) {
      branchFor = pid;
      send({ cmd: 'branches', id: pid });
    }
  }
  function applyBranch() {
    const wrap = $('#branch-wrap');
    if (!wrap) return;
    wrap.hidden = !branchName;
    const bn = $('#branch-name');
    bn.textContent = branchName;
    setAutoDir(bn);
    $('#branch-btn').title = branchName || t('branch');
    if (!branchName || !branchList.includes(branchName)) return;
    if (!$('#branch-menu').hidden) renderBranchMenu();
  }
  function renderBranchMenu() {
    const menu = $('#branch-menu');
    menu.textContent = '';
    for (const b of branchList) {
      const item = el('div', 'model-item');
      const mn = setAutoDir(el('div', 'mn', b));
      item.appendChild(mn);
      if (b === branchName) item.appendChild(el('span', 'tick', '✓'));
      item.onclick = () => {
        closeBranchMenu();
        if (b !== branchName) send({ cmd: 'git_checkout', id: branchFor, branch: b });
      };
      menu.appendChild(item);
    }
    menu.hidden = false;
  }
  function closeBranchMenu() {
    const m = $('#branch-menu');
    if (m) m.hidden = true;
  }
  window.__branches = (id, payload) => {
    if (id !== branchFor) return;
    branchName = (payload && payload.branch) || '';
    branchList = (payload && payload.list) || [];
    applyBranch();
  };
  window.__branchChecked = (id, branch, res) => {
    if (res && res.ok) {
      branchName = branch;
      applyBranch();
    } else setStatus(t('branchFailed') + ((res && res.error) || ''));
    send({ cmd: 'branches', id });
  };

  // ---------- uncommitted code changes of the selected project (footer counter) ----------
  let changesFor = '', changesData = null;
  function refreshChanges(force) {
    const pid = currentProjectId();
    if (!pid) {
      if (changesFor || changesData) { changesFor = ''; changesData = null; applyChanges(); }
      return;
    }
    if (pid !== changesFor || force) {
      changesFor = pid;
      send({ cmd: 'git_changes', id: pid });
    }
  }
  function applyChanges() {
    const btn = $('#changes-btn');
    if (!btn) return;
    const d = changesData;
    const show = !!(d && d.ok && d.files && d.files.length);
    btn.hidden = !show;
    if (!show) return;
    $('#changes-add').textContent = '+' + (d.added || 0);
    $('#changes-del').textContent = '−' + (d.removed || 0);
  }
  window.__gitChanges = (id, payload) => {
    if (id !== changesFor) return;
    changesData = payload && payload.ok ? payload : null;
    applyChanges();
    renderGitPanel();
  };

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
  // User-picked accent overrides the theme's --accent and the primary (send) button colour.
  function applyAccent() {
    const acc = /^#[0-9a-fA-F]{6}$/.test(config.accent || '') ? config.accent : '';
    if (!acc) {
      for (const name of ['--accent', '--send', '--send-fg', '--accent-sel'])
        document.body.style.removeProperty(name);
      syncAccentDots();
      return;
    }
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(acc.slice(i, i + 2), 16));
    const fg = 0.2126 * r + 0.7152 * g + 0.0722 * b > 140 ? '#141414' : '#ffffff';
    document.body.style.setProperty('--accent', acc);
    document.body.style.setProperty('--send', acc);
    document.body.style.setProperty('--send-fg', fg);
    document.body.style.setProperty('--accent-sel', `color-mix(in srgb, ${acc} 20%, transparent)`);
    syncAccentDots();
  }
  function accentDots() {
    return [...document.querySelectorAll('#accent-swatches .accent-dot[data-color]')];
  }
  // Ring the chosen swatch (or the custom dot) and paint the custom dot with the live accent.
  function syncAccentDots() {
    const cur = /^#[0-9a-fA-F]{6}$/.test(config.accent || '') ? config.accent.toLowerCase() : '';
    let matched = false;
    for (const b of accentDots()) {
      const on = b.dataset.color.toLowerCase() === cur;
      b.classList.toggle('on', on);
      matched = matched || on;
    }
    const custom = $('#set-accent-custom');
    if (!custom) return;
    custom.classList.toggle('on', !!cur && !matched);
    const v = cur || accentInputValue();
    custom.style.background = v;
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(v.slice(i, i + 2), 16));
    custom.style.color = 0.2126 * r + 0.7152 * g + 0.0722 * b > 140 ? '#141414' : '#ffffff';
  }
  function accentInputValue() {
    return /^#[0-9a-fA-F]{6}$/.test(config.accent || '')
      ? config.accent
      : (getComputedStyle(document.body).getPropertyValue('--accent').trim() || '#2b2e34');
  }
  function waterColor() {
    return /^#[0-9a-fA-F]{6}$/.test(config.waterColor || '') ? config.waterColor : '#60a5fa';
  }
  function waterRgba(a) {
    const h = waterColor();
    return `rgba(${parseInt(h.slice(1, 3), 16)},${parseInt(h.slice(3, 5), 16)},${parseInt(h.slice(5, 7), 16)},${a})`;
  }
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
    const effTheme = config.theme === 'system' ? osTheme : (THEMES.includes(config.theme) ? config.theme : 'light');
    document.body.dataset.theme = DARK_THEMES.includes(effTheme) ? 'dark' : 'light';
    document.body.dataset.palette = effTheme;
    applyAccent();
    const wdot = $('#set-water-dot');
    if (wdot) {
      wdot.style.background = waterColor();
      const wi = $('#set-water');
      if (wi) wi.value = waterColor();
    }
    const themeSel = $('#set-theme');
    if (themeSel) themeSel.value = config.theme === 'system' || THEMES.includes(config.theme) ? config.theme : 'light';
    document.body.dataset.msgWidth = MSG_WIDTHS.includes(config.msgWidth) ? config.msgWidth : 'comfortable';
    document.body.classList.toggle('no-dot-ring', config.dotRing === false);
    document.body.classList.toggle('turbo', !!config.turbo);
    document.body.classList.toggle('read-aloud', !!config.readAloud);
    document.body.classList.toggle('hover-times', config.hoverTimes === true);
    document.body.dataset.dotMode = dotMode();
    document.body.dataset.sideTex = SIDETEXES.includes(config.sideTex) ? config.sideTex : '';
    const stSel = $('#set-sidetex');
    if (stSel) stSel.value = SIDETEXES.includes(config.sideTex) ? config.sideTex : 'none';
    if (voiceBtn) voiceBtn.classList.toggle('wake', config.wakeWord !== false);
    applySidebarWidth();
    applyZoom();
    fitSessions();
  }
  const ZOOM_MIN = 0.5, ZOOM_MAX = 2;
  // config.dotMode: 'color' | 'mono' | 'work-color' | 'work-mono' | 'off' (the work-* modes
  // show a dot only for working / needs-attention / unread chats); old boolean monoDots -> 'mono'.
  const DOT_MODES = ['color', 'mono', 'work-color', 'work-mono', 'off'];
  const SIDETEXES = ['metal', 'paper', 'fabric', 'stone'];
  function dotMode() {
    const m = config.dotMode || (config.monoDots === true ? 'mono' : 'color');
    return DOT_MODES.includes(m) ? m : 'color';
  }
  // Unread = a reply landed after the chat was last read; seen timestamps live in config.seen.
  function markSeen(sid, at) {
    if (!sid || !at) return false;
    const m = config.seen || (config.seen = {});
    if ((Number(m[sid]) || 0) >= at) return false;
    m[sid] = at;
    const keys = Object.keys(m);
    if (keys.length > 500) {
      keys.sort((a, b) => m[a] - m[b]);
      for (const k of keys.slice(0, keys.length - 400)) delete m[k];
    }
    return true;
  }
  function applyZoom() {
    const z = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round((Number(config.zoom) || 1) * 100) / 100));
    config.zoom = z;
    send({ cmd: 'zoom', zoom: z });
    const pct = Math.round(z * 100);
    const val = $('#set-zoom-val'), range = $('#set-zoom');
    if (val) val.textContent = pct + '%';
    if (range) range.value = pct;
    applyPvWidth();
  }
  function setZoom(level, persist) {
    config.zoom = level;
    applyZoom();
    if (persist) saveConfig();
  }
  const MSG_WIDTHS = ['comfortable', 'wide', 'full'];
  const DARK_THEMES = ['dark', 'midnight', 'forest'];
  const THEMES = ['light', 'dark', 'paper', 'rose', 'ocean', 'midnight', 'forest'];

  const SIDEBAR_MIN = 200, SIDEBAR_MAX = 560;
  function sidebarWidth() {
    const n = Number(config.sidebarWidth);
    return Number.isFinite(n) && n > 0 ? Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, n)) : 272;
  }
  function applySidebarWidth() {
    document.documentElement.style.setProperty('--sidebar-w', sidebarWidth() + 'px');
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
    $('#set-zoom').value = Math.round((Number(config.zoom) || 1) * 100);
    $('#set-theme').value = config.theme || 'light';
    $('#set-width').value = document.body.dataset.msgWidth;
    $('#set-autocollapse').checked = !!config.autoCollapseThinking;
    $('#set-steer').checked = !!config.steerWhileBusy;
    $('#set-dotring').checked = config.dotRing !== false;
    $('#set-showprovider').checked = config.showProvider !== false;
    $('#set-hovertimes').checked = config.hoverTimes === true;
    $('#set-dotmode').value = dotMode();
    $('#set-readaloud').checked = !!config.readAloud;
    $('#readaloud-hint').hidden = true;
    $('#readaloud-download').hidden = true;
    $('#readaloud-download').disabled = false;
    $('#set-turbo').checked = !!config.turbo;
    $('#set-wake').checked = config.wakeWord !== false;
    $('#set-effect').value = $('#set-effect').querySelector(`option[value="${config.effect}"]`) ? config.effect : 'snow';
    $('#set-sidetex').value = SIDETEXES.includes(config.sideTex) ? config.sideTex : 'none';
    $('#set-showprojects').checked = config.showProjects !== false;
    $('#set-projlimit').value = Number(config.projectLimit) || 6;
    $('#set-lang').value = config.lang === 'fa' ? 'fa' : 'en';
    $('#set-name').value = config.name || '';
    $('#set-accent').value = accentInputValue();
    $('#set-water').value = waterColor();
    $('#set-water-dot').style.background = waterColor();
    showSetTab('appearance');
    fillColorSettings();
    closeModelMenu();
  }

  function showSetTab(name) {
    document.querySelectorAll('.set-tab').forEach((b) => b.classList.toggle('active', b.dataset.setTab === name));
    document.querySelectorAll('.set-pane').forEach((p) => { p.hidden = p.id !== 'set-pane-' + name; });
    if (name === 'launcher') renderLauncherFolders();
  }

  function fillColorSettings() {
    const box = $('#color-rows');
    if (!box.children.length) {
      window.SESSION_COLORS.forEach((color, i) => {
        const row = el('label', 'set-row color-row');
        const lbl = el('span', 'lbl');
        const sw = el('span', 'swatch');
        sw.style.background = color;
        lbl.appendChild(sw);
        const inp = el('input');
        inp.type = 'text';
        inp.dir = 'auto';
        inp.dataset.color = i;
        inp.placeholder = window.SESSION_COLOR_NAMES[i] || t('colorTopic');
        inp.title = (window.SESSION_COLOR_EMOJI[i] || []).join(' ');
        inp.oninput = () => {
          const names = Object.assign({}, config.colorNames);
          names[i] = inp.value;
          config.colorNames = names;
          renderSessions();
        };
        inp.onchange = saveConfig;
        row.append(lbl, inp);
        box.appendChild(row);
      });
    }
    box.querySelectorAll('input').forEach((inp) => {
      const i = inp.dataset.color;
      inp.value = config.colorNames && config.colorNames[i] != null ? config.colorNames[i] : window.SESSION_COLOR_NAMES[i] || '';
    });
    $('#set-colorize').checked = config.colorize !== false;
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
  const sideRz = $('#side-resizer');
  if (sideRz) sideRz.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const rtl = document.documentElement.dir === 'rtl';
    const startX = e.clientX, startW = sidebarWidth();
    const move = (ev) => {
      const dx = rtl ? startX - ev.clientX : ev.clientX - startX;
      config.sidebarWidth = Math.round(Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, startW + dx)));
      applySidebarWidth();
    };
    const up = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      saveConfig();
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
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

  // ---------- ambient effect overlay (snow, galaxy, rain, fireflies) ----------
  function stopFx() {
    cancelAnimationFrame(fxRAF);
    fxRAF = 0;
    const cv = $('#fx');
    if (cv) cv.remove();
  }
  window.__fxBands = (a) => {
    fxBands = Array.isArray(a) ? a : [];
  };
  function startFx() {
    const card = $('#card');
    if (!card) return;
    const kind = config.effect;
    send({ cmd: 'fx_audio_stop' });
    if (!kind || kind === 'none') {
      stopFx();
      return;
    }
    if (kind === 'music' || kind === 'musicWater') {
      fxBands = [];
      fxSmooth = [];
      send({ cmd: 'fx_audio_start' });
    }
    let cv = $('#fx');
    if (!cv) {
      cv = document.createElement('canvas');
      cv.id = 'fx';
      card.appendChild(cv);
    }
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
    if (fxResize) window.removeEventListener('resize', fxResize);
    fxResize = resize;
    window.addEventListener('resize', resize);
    const dark = () => document.body.dataset.theme === 'dark';
    const rnd = (a, b) => a + Math.random() * (b - a);
    const makers = {
      snow: (init) => ({ x: Math.random() * w, y: init ? Math.random() * h : -8, r: rnd(0.9, 3), vy: rnd(0.22, 0.87), vx: rnd(-0.11, 0.11), ph: rnd(0, 6.28), sp: rnd(0.008, 0.028) }),
      galaxy: (init) => ({ x: Math.random() * w, y: init ? Math.random() * h : -8, r: rnd(0.4, 1.7), vy: rnd(0.02, 0.13), vx: rnd(-0.05, 0.05), ph: rnd(0, 6.28), sp: rnd(0.01, 0.05), hue: Math.floor(rnd(0, 360)), big: Math.random() < 0.06 }),
      rain: (init) => ({ x: Math.random() * w, y: init ? Math.random() * h : rnd(-40, -8), vy: rnd(3.2, 6.8), vx: rnd(0.5, 1.4) }),
      fireflies: (init) => ({ x: Math.random() * w, y: init ? Math.random() * h : Math.random() * h, r: rnd(1.2, 2.6), vy: rnd(-0.2, 0.2), vx: rnd(-0.2, 0.2), ph: rnd(0, 6.28), sp: rnd(0.012, 0.035) }),
    };
    const mk = makers[kind] || makers.snow;
    const N = Math.min(140, Math.max(24, Math.round(w / (kind === 'fireflies' ? 22 : 9))));
    const fishCols = ['#f59e0b', '#ef7d6b', '#38a8c9', '#e6c84f', '#a78bfa'];
    const items = kind === 'aquarium'
      ? [
        ...Array.from({ length: 5 }, (_, i) => ({ t: 'fish', x: rnd(0, w), y: rnd(h * 0.15, h * 0.7), sz: rnd(9, 16), dir: Math.random() < 0.5 ? 1 : -1, vx: rnd(0.35, 1), ph: rnd(0, 6.28), sp: rnd(0.03, 0.07), col: fishCols[i % fishCols.length] })),
        ...Array.from({ length: 20 }, () => ({ t: 'bubble', x: rnd(0, w), y: rnd(0, h), r: rnd(1, 3.2), vy: rnd(0.35, 1.1), ph: rnd(0, 6.28), sp: rnd(0.02, 0.06) })),
      ]
      : Array.from({ length: N }, () => mk(true));
    const steps = {
      snow(f) {
        f.ph += f.sp;
        f.y += f.vy;
        f.x += f.vx + Math.sin(f.ph) * 0.28;
        if (f.y > h + 8) Object.assign(f, mk(false));
        if (f.x < -8) f.x = w + 6;
        else if (f.x > w + 8) f.x = -6;
      },
      galaxy(f) {
        f.ph += f.sp;
        f.y += f.vy;
        f.x += f.vx;
        if (f.y > h + 6) Object.assign(f, mk(false));
        if (f.x < -4) f.x = w + 4;
        else if (f.x > w + 4) f.x = -4;
      },
      rain(f) {
        f.y += f.vy;
        f.x -= f.vx;
        if (f.y > h + 10) Object.assign(f, mk(false));
        if (f.x < -20) f.x = w + 10;
      },
      fireflies(f) {
        f.ph += f.sp;
        f.vx = Math.max(-0.4, Math.min(0.4, f.vx + rnd(-0.006, 0.006)));
        f.vy = Math.max(-0.4, Math.min(0.4, f.vy + rnd(-0.006, 0.006)));
        f.x += f.vx + Math.sin(f.ph * 1.3) * 0.3;
        f.y += f.vy + Math.cos(f.ph * 0.9) * 0.25;
        if (f.x < -10) f.x = w + 8;
        else if (f.x > w + 10) f.x = -8;
        if (f.y < -10) f.y = h + 8;
        else if (f.y > h + 10) f.y = -8;
      },
    };
    const step = steps[kind] || steps.snow;
    const draws = {
      snow(f) {
        ctx.beginPath();
        ctx.arc(f.x, f.y, f.r, 0, 6.283);
        ctx.fillStyle = dark()
          ? `rgba(255,255,255,${0.32 + f.r * 0.14})`
          : `rgba(145,180,232,${0.26 + f.r * 0.13})`;
        ctx.fill();
      },
      galaxy(f) {
        const a = (f.big ? 0.9 : 0.55) * (0.45 + 0.55 * Math.sin(f.ph));
        const col = dark() ? `hsla(${f.hue},85%,84%,` : `hsla(${f.hue},70%,42%,`;
        if (f.big) {
          ctx.beginPath();
          ctx.arc(f.x, f.y, f.r * 3.2, 0, 6.283);
          ctx.fillStyle = col + (a * 0.14) + ')';
          ctx.fill();
        }
        ctx.beginPath();
        ctx.arc(f.x, f.y, f.r, 0, 6.283);
        ctx.fillStyle = col + a + ')';
        ctx.fill();
      },
      rain(f) {
        ctx.beginPath();
        ctx.moveTo(f.x, f.y);
        ctx.lineTo(f.x - f.vx * 3.2, f.y + f.vy * 3.4);
        ctx.stroke();
      },
      fireflies(f) {
        const a = 0.25 + 0.55 * (0.5 + 0.5 * Math.sin(f.ph));
        ctx.beginPath();
        ctx.arc(f.x, f.y, f.r * 3.4, 0, 6.283);
        ctx.fillStyle = `rgba(255,214,110,${a * 0.16})`;
        ctx.fill();
        ctx.beginPath();
        ctx.arc(f.x, f.y, f.r, 0, 6.283);
        ctx.fillStyle = `rgba(255,224,130,${a})`;
        ctx.fill();
      },
    };
    const draw = draws[kind] || draws.snow;
    const drawAquarium = (ts) => {
      const g = ctx.createLinearGradient(0, h * 0.55, 0, h);
      g.addColorStop(0, 'rgba(70,160,220,0)');
      g.addColorStop(1, dark() ? 'rgba(70,160,220,0.12)' : 'rgba(70,160,220,0.08)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = dark() ? 'rgba(70,170,120,0.42)' : 'rgba(50,140,95,0.36)';
      ctx.lineWidth = 2;
      const t = ts / 1000;
      const clumps = Math.max(2, Math.round(w / 240));
      for (let c = 0; c < clumps; c++) {
        const bx = ((c + 0.5) / clumps) * w + Math.sin(c * 7.1) * 40;
        for (let i = 0; i < 4; i++) {
          const hgt = 34 + ((c * 37 + i * 53) % 45);
          const sway = Math.sin(t * 1.1 + c + i * 0.7) * 16;
          ctx.beginPath();
          ctx.moveTo(bx + i * 7, h + 2);
          ctx.quadraticCurveTo(bx + i * 7 + sway * 0.4, h - hgt * 0.55, bx + i * 7 + sway, h - hgt);
          ctx.stroke();
        }
      }
      for (const f of items) {
        if (f.t === 'fish') {
          f.ph += f.sp;
          f.x += f.vx * f.dir;
          f.y += Math.sin(f.ph) * 0.22;
          if (f.x < -45) f.dir = 1;
          else if (f.x > w + 45) f.dir = -1;
          const wig = Math.sin(f.ph * 6) * 0.35;
          ctx.save();
          ctx.translate(f.x, f.y);
          ctx.scale(f.dir, 1);
          ctx.fillStyle = f.col;
          ctx.globalAlpha = dark() ? 0.85 : 0.72;
          ctx.beginPath();
          ctx.moveTo(-f.sz * 0.8, 0);
          ctx.lineTo(-f.sz * 1.55, -f.sz * 0.45 + wig * f.sz * 0.4);
          ctx.lineTo(-f.sz * 1.55, f.sz * 0.45 + wig * f.sz * 0.4);
          ctx.closePath();
          ctx.fill();
          ctx.beginPath();
          ctx.ellipse(0, 0, f.sz, f.sz * 0.55, 0, 0, 6.283);
          ctx.fill();
          ctx.globalAlpha = 1;
          ctx.beginPath();
          ctx.arc(f.sz * 0.45, -f.sz * 0.12, Math.max(1, f.sz * 0.12), 0, 6.283);
          ctx.fillStyle = 'rgba(20,30,40,0.75)';
          ctx.fill();
          ctx.restore();
        } else {
          f.ph += f.sp;
          f.y -= f.vy;
          f.x += Math.sin(f.ph) * 0.35;
          if (f.y < -8) {
            f.y = h + 8;
            f.x = rnd(0, w);
          }
          ctx.beginPath();
          ctx.arc(f.x, f.y, f.r, 0, 6.283);
          ctx.lineWidth = 1;
          ctx.strokeStyle = dark() ? 'rgba(190,225,255,0.5)' : 'rgba(70,140,195,0.45)';
          ctx.stroke();
        }
      }
    };
    const drawMusic = (ts, water) => {
      const bands = fxBands;
      if (!bands.length) return;
      const n = FX_BAND_COUNT;
      const GATE = 0.05; // below this there is no audio at all: the wave shows nothing
      if (fxSmooth.length !== n) fxSmooth = Array(n).fill(0);
      const live = bands.some((b) => (b || 0) > GATE);
      for (let i = 0; i < n; i++) {
        const v = Math.max(0, Math.min(1, bands[i] || 0));
        if (live) fxSmooth[i] += (v - fxSmooth[i]) * 0.22;
        else fxSmooth[i] *= 0.55; // audio stopped: fade out in a couple of frames
      }
      if (Math.max(...fxSmooth) <= GATE) { fxSmooth = Array(n).fill(0); return; }
      const cy = h / 2; // baseline in the middle; the line swings above and below it
      const maxH = Math.min(56, h * 0.085);
      const phase = ts * 0.0022; // slow drift so a held note keeps dancing
      const x = (i) => (i / (n - 1)) * w;
      const y = (i) => cy + Math.sin(i * 0.85 + phase) * fxSmooth[i] * maxH;
      const col = getComputedStyle(document.body).getPropertyValue('--muted').trim() || '#8a8d91';
      ctx.strokeStyle = col;
      ctx.lineWidth = 1.2;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      if (water) { // faint blue water hanging below the wave surface, fading out downwards
        const grad = ctx.createLinearGradient(0, cy - maxH, 0, h);
        grad.addColorStop(0, waterRgba(0.16));
        grad.addColorStop(0.45, waterRgba(0.06));
        grad.addColorStop(1, waterRgba(0));
        ctx.globalAlpha = 1;
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.moveTo(0, y(0));
        for (let i = 1; i < n - 1; i++) {
          ctx.quadraticCurveTo(x(i), y(i), (x(i) + x(i + 1)) / 2, (y(i) + y(i + 1)) / 2);
        }
        ctx.lineTo(w, y(n - 1));
        ctx.lineTo(w, h);
        ctx.lineTo(0, h);
        ctx.closePath();
        ctx.fill();
      }
      ctx.globalAlpha = 0.22; // the zero line: faint baseline under the wave
      ctx.beginPath();
      ctx.moveTo(0, cy);
      ctx.lineTo(w, cy);
      ctx.stroke();
      ctx.globalAlpha = 0.5;
      // one continuous wave across the full width; quiet bands just rest on the zero line
      ctx.beginPath();
      ctx.moveTo(0, y(0));
      for (let i = 1; i < n - 1; i++) {
        ctx.quadraticCurveTo(x(i), y(i), (x(i) + x(i + 1)) / 2, (y(i) + y(i + 1)) / 2);
      }
      ctx.lineTo(w, y(n - 1));
      ctx.stroke();
      ctx.globalAlpha = 1;
    };
    let tideLv = [];
    let pourTilt = 0;
    const drawTide = (ts, pour) => {
      const RISE = pour ? 30 : 24;
      const HOLD = pour ? 1 : 0;
      const FALL = pour ? 8 : 8;
      const T = RISE + HOLD + FALL + 1;
      const t = ((ts / 1000) % T + T) % T;
      const ease = (u) => u * u * (3 - 2 * u);
      const level = t < RISE ? ease(t / RISE) : t < RISE + HOLD ? 1 : t < RISE + HOLD + FALL ? 1 - ease((t - RISE - HOLD) / FALL) : 0;
      if (level <= 0.001) return;
      const n = 72;
      const cy = h * (1 - level); // water surface rises from the bottom to the top of the card
      const maxH = Math.min(20, h * 0.03);
      const phase = ts * 0.0045;
      const x = (i) => (i / (n - 1)) * w;
      // random per-band amplitudes: chaotic ripples, no repeating pattern
      if (tideLv.length !== n) tideLv = Array.from({ length: n }, () => 0.25 + Math.random() * 0.7);
      for (let i = 0; i < n; i++) tideLv[i] += (0.25 + Math.random() * 0.75 - tideLv[i]) * 0.09;
      // random tilt: the container rocks by an unpredictable amount and direction
      if (pour) pourTilt = Math.max(-1, Math.min(1, pourTilt * 0.99 + (Math.random() * 2 - 1) * 0.05));
      const y = (i) => cy + (pour ? pourTilt * h * 0.1 * Math.min(1, level * 4) * (x(i) / w - 0.5) * 2 : 0) + (Math.sin(i * 0.9 + phase) * 0.6 + Math.sin(i * 2.3 - phase * 1.7) * 0.4) * tideLv[i] * maxH;
      const grad = ctx.createLinearGradient(0, cy - maxH, 0, h);
      grad.addColorStop(0, waterRgba(0.16));
      grad.addColorStop(0.45, waterRgba(0.06));
      grad.addColorStop(1, waterRgba(0));
      ctx.globalAlpha = 1;
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(0, y(0));
      for (let i = 1; i < n - 1; i++) {
        ctx.quadraticCurveTo(x(i), y(i), (x(i) + x(i + 1)) / 2, (y(i) + y(i + 1)) / 2);
      }
      ctx.lineTo(w, y(n - 1));
      ctx.lineTo(w, h);
      ctx.lineTo(0, h);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = getComputedStyle(document.body).getPropertyValue('--muted').trim() || '#8a8d91';
      ctx.lineWidth = 1.2;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.globalAlpha = 0.5;
      ctx.beginPath();
      ctx.moveTo(0, y(0));
      for (let i = 1; i < n - 1; i++) {
        ctx.quadraticCurveTo(x(i), y(i), (x(i) + x(i + 1)) / 2, (y(i) + y(i + 1)) / 2);
      }
      ctx.lineTo(w, y(n - 1));
      ctx.stroke();
      ctx.globalAlpha = 1;
    };
    const drawFullWater = () => { // static tint: exactly the look of the jug completely full
      const grad = ctx.createLinearGradient(0, 0, 0, h);
      grad.addColorStop(0, waterRgba(0.16));
      grad.addColorStop(0.45, waterRgba(0.06));
      grad.addColorStop(1, waterRgba(0));
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
    };
    cancelAnimationFrame(fxRAF);
    let last = 0;
    const tick = (ts) => {
      if (config.effect !== kind || !document.body.contains(cv)) {
        fxRAF = 0;
        return;
      }
      fxRAF = requestAnimationFrame(tick);
      if (ts - last < 30) return;
      last = ts;
      ctx.clearRect(0, 0, w, h);
      if (kind === 'music' || kind === 'musicWater') {
        drawMusic(ts, kind === 'musicWater');
        return;
      }
      if (kind === 'tide' || kind === 'pour') {
        drawTide(ts, kind === 'pour');
        return;
      }
      if (kind === 'water') {
        drawFullWater();
        return;
      }
      if (kind === 'aquarium') {
        drawAquarium(ts);
        return;
      }
      if (kind === 'rain') {
        ctx.lineWidth = 1;
        ctx.lineCap = 'round';
        ctx.strokeStyle = dark() ? 'rgba(150,200,255,0.34)' : 'rgba(90,140,210,0.32)';
      }
      for (const f of items) {
        step(f);
        draw(f);
      }
    };
    fxRAF = requestAnimationFrame(tick);
  }

  // ---------- boot ----------
  window.__osTheme = (t) => {
    osTheme = t === 'dark' ? 'dark' : 'light';
    if (config.theme === 'system') {
      applyConfig();
      saveConfig(); // lets Rust re-theme the preview pane too
    }
  };
  window.__boot = (data) => {
    osTheme = data.osTheme === 'dark' ? 'dark' : 'light';
    previewMcp = data.previewMcp || null;
    config = Object.assign({ font: 'Inter', mono: 'JetBrains Mono', size: 15, zoom: 1, theme: 'light', showArchived: false, autoCollapseThinking: false, steerWhileBusy: false, turbo: false, groupByProject: false, snow: true, showProjects: true, dotRing: true, showProvider: true, readAloud: false, lang: 'en', msgWidth: 'comfortable', wakeWord: true }, data.config || {});
    if (config.effect == null) config.effect = config.snow === false ? 'none' : 'snow'; // old configs only had boolean snow
    cachedModels = data.models && data.models.availableModels ? data.models : null;
    cachedEffort = config.effortCache && Array.isArray(config.effortCache.options) ? config.effortCache : null;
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
    startFx();
    if (config.readAloud) readAloudCheck(false);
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
  // ---------- preview browser chrome (HTML; pages are GTK WebKit behind it) ----------
  let pvW = Math.min(760, Math.max(280, Number(config.previewWidth) || 360));
  let pvState = { open: false, width: pvW, active: 0, tabs: [] };
  function applyPvWidth() {
    const z = Number(config.zoom) || 1;
    document.documentElement.style.setProperty('--pv-inv', String(1 / z));
    // Dot, gap and ring border are all whole device px and the same parity, so the ring centres.
    const dotPx = Math.round(5 * z), edgePx = Math.max(1, Math.round(z));
    document.documentElement.style.setProperty('--dot-sz', (dotPx / z) + 'px');
    document.documentElement.style.setProperty('--dot-ring-in', (2 * edgePx / z) + 'px');
    document.documentElement.style.setProperty('--dot-ring-bw', (edgePx / z) + 'px');
    document.documentElement.style.setProperty('--pv-w', pvW + 'px');
    // #pv-w is device px (the GTK overlay isn't zoomed); CSS px here are z times smaller.
    // The pane sits on the inline-end edge (left in RTL, right in LTR), so reserve the same edge.
    document.getElementById('app').style.marginInlineEnd = pvState.open ? (pvW / z) + 'px' : '';
  }
  // ---------- preview file browser (the files tab; its DOM lives here, not in WebKit) ----------
  const FOLDER_SVG = '<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"><path d="M1.5 4.2c0-.7.6-1.2 1.2-1.2h3.1l1.4 1.5h6.1c.7 0 1.2.6 1.2 1.2v6.1c0 .7-.6 1.2-1.2 1.2H2.7c-.7 0-1.2-.6-1.2-1.2V4.2z"/></svg>';
  const FILE_SVG = '<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"><path d="M4 1.8h5l3 3v9.4H4z"/><path d="M9 1.8v3h3"/></svg>';
  let pvFiles = { path: '', parent: null, entries: [], truncated: false, error: '', file: null, want: '', showHidden: false };
  const joinPath = (a, b) => a.replace(/\/+$/, '') + '/' + b;
  const fmtSize = (n) => n < 1024 ? n + ' B' : n < 1048576 ? Math.round(n / 102.4) / 10 + ' KB' : Math.round(n / 104857.6) / 10 + ' MB';
  function filesRoot() {
    const proj = projectsList.find((x) => x.id === currentProjectId());
    const v = activeId ? views.get(activeId) : null;
    return (proj && proj.path) || (v && v.cwd) || home || '/';
  }
  // Follow the active project/session: a project (or chat) switch reloads the browser at its root.
  function filesFollowRoot() {
    const panel = $('#pv-files');
    if (!panel || panel.hidden) return;
    const root = filesRoot();
    if (root === pvFiles.root) return;
    pvFiles.root = root;
    pvFiles.want = '';
    pvFiles.parent = null;
    pvFiles.entries = [];
    pvFiles.truncated = false;
    pvFiles.error = '';
    pvFiles.file = null;
    filesOpenDir(root);
  }
  function filesOpenDir(path) {
    if (!path) return;
    pvFiles.want = path;
    pvFiles.path = path;
    pvFiles.file = null;
    pvFiles.error = '';
    renderFilesPanel();
    ipcFilesList(path, pvFiles.showHidden).then((r) => {
      if (pvFiles.want !== path) return;
      if (r && r.ok) {
        pvFiles.path = r.path;
        pvFiles.parent = r.parent || null;
        pvFiles.entries = r.entries || [];
        pvFiles.truncated = !!r.truncated;
        pvFiles.error = '';
      } else {
        pvFiles.entries = [];
        pvFiles.error = t('filesError');
      }
      renderFilesPanel();
    });
  }
  function filesOpenFile(name) {
    const path = joinPath(pvFiles.path, name);
    pvFiles.file = { name, path, text: '', error: '', loading: true };
    renderFilesPanel();
    readTextFile(path).then((text) => {
      if (!pvFiles.file || pvFiles.file.path !== path) return;
      pvFiles.file.loading = false;
      if (text == null) pvFiles.file.error = t('fileUnreadable');
      else pvFiles.file.text = text;
      renderFilesPanel();
    });
  }
  function renderFilesPanel() {
    const panel = $('#pv-files');
    if (!panel || panel.hidden) return;
    const f = pvFiles.file;
    const title = $('#pf-title');
    const body = $('#pf-body');
    const pp = $('#pv-path');
    if (pp) pp.textContent = pvFiles.path || '';
    $('#pf-hidden').classList.toggle('on', pvFiles.showHidden);
    $('#pf-back').disabled = !f && !pvFiles.parent;
    title.textContent = f ? f.name : (pvFiles.path.split('/').filter(Boolean).pop() || pvFiles.path || '');
    title.title = f ? f.path : (pvFiles.path || '');
    body.textContent = '';
    if (f) {
      if (f.loading) { body.appendChild(el('div', 'pf-empty', '…')); return; }
      if (f.error) { body.appendChild(el('div', 'pf-empty', f.error)); return; }
      body.appendChild(codeBlock(f.text, f.name));
      return;
    }
    if (pvFiles.error) { body.appendChild(el('div', 'pf-empty', pvFiles.error)); return; }
    if (!pvFiles.entries.length) { body.appendChild(el('div', 'pf-empty', t('filesEmpty'))); return; }
    for (const ent of pvFiles.entries) {
      const row = el('div', 'pf-row' + (ent.dir ? ' dir' : '') + (ent.symlink ? ' link' : '') + (ent.broken ? ' broken' : ''));
      const ico = el('span', 'pf-ico');
      ico.innerHTML = ent.dir ? FOLDER_SVG : FILE_SVG;
      const name = el('span', 'pf-name', ent.name);
      name.setAttribute('dir', 'auto');
      row.append(ico, name);
      if (ent.symlink) {
        const target = el('span', 'pf-target', '→ ' + (ent.link || ''));
        target.title = ent.broken ? t('filesBroken') + ': ' + (ent.link || '') : (ent.link || '');
        row.append(target);
      }
      if (!ent.dir) row.append(el('span', 'pf-size', fmtSize(ent.size)));
      row.onclick = () => (ent.dir ? filesOpenDir(joinPath(pvFiles.path, ent.name)) : filesOpenFile(ent.name));
      body.appendChild(row);
    }
    if (pvFiles.truncated) body.appendChild(el('div', 'pf-empty', t('filesTruncated', { n: pvFiles.entries.length })));
  }
  function codeBlock(text, name) {
    const allLines = text.split('\n');
    const ext = name.includes('.') ? name.split('.').pop() : '';
    const fam = window.codeFamily ? window.codeFamily(ext) : null;
    // Prose in Persian reads per-line right-to-left; code and ascii text stay LTR.
    if (!fam && allLines.some((l) => dirOf(l) === 'rtl')) {
      const box = el('div', 'pf-text');
      box.style.setProperty('--lnw', (String(allLines.length).length + 1) + 'ch');
      for (let i = 0; i < allLines.length; i++) {
        const row = el('div', 'pf-trow');
        row.appendChild(el('span', 'pf-ln', String(i + 1)));
        const t = el('span', 'pf-ltx', allLines[i]);
        t.dir = dirOf(allLines[i]);
        row.appendChild(t);
        box.appendChild(row);
      }
      return box;
    }
    const wrap = el('div', 'pf-code');
    const lines = el('div', 'pf-lines');
    const n = allLines.length;
    let nums = '';
    for (let i = 1; i <= n; i++) nums += i + (i < n ? '\n' : '');
    lines.textContent = nums;
    const pre = el('pre');
    const code = el('code');
    code.dir = 'ltr';
    if (window.highlightCode && fam) {
      code.innerHTML = window.highlightCode(text, fam);
    } else {
      code.textContent = text;
    }
    pre.appendChild(code);
    wrap.appendChild(lines);
    wrap.appendChild(pre);
    return wrap;
  }
  // ---------- git changes panel (read-only: changed files, per-file view / diff) ----------
  let pvGit = { file: null, mode: 'diff', text: '', diff: '', loading: false, error: '' };
  function gitOpenFile(ent) {
    pvGit = { file: ent, mode: 'diff', text: '', diff: '', loading: false, error: '' };
    loadGitFile();
  }
  function loadGitFile() {
    const f = pvGit.file;
    const d = changesData;
    if (!f || !d || !d.ok) return;
    const want = pvGit.mode;
    pvGit.loading = true;
    pvGit.error = '';
    renderGitPanel();
    if (want === 'view') {
      readTextFile(joinPath(d.root, f.path)).then((text) => {
        if (pvGit.file !== f || pvGit.mode !== want) return;
        pvGit.loading = false;
        if (text == null) pvGit.error = t('fileUnreadable'); else pvGit.text = text;
        renderGitPanel();
      });
    } else {
      ipcGitDiff(d.root, f.path, f.untracked).then((diff) => {
        if (pvGit.file !== f || pvGit.mode !== want) return;
        pvGit.loading = false;
        if (diff == null) pvGit.error = t('changesFailed'); else pvGit.diff = diff;
        renderGitPanel();
      });
    }
  }
  function renderDiff(text) {
    const pre = el('pre', 'pg-diff');
    for (const line of text.replace(/\n$/, '').split('\n')) {
      let cls = '';
      if (/^(diff |index |--- |\+\+\+ |new file|deleted file|similarity|rename )/.test(line)) cls = 'meta';
      else if (line.startsWith('@@')) cls = 'hunk';
      else if (line.startsWith('+')) cls = 'add';
      else if (line.startsWith('-')) cls = 'del';
      pre.appendChild(el('span', cls, line));
    }
    return pre;
  }
  function renderGitPanel() {
    const panel = $('#pv-git');
    if (!panel || panel.hidden) return;
    const body = $('#pg-body');
    const title = $('#pg-title');
    const f = pvGit.file;
    const d = changesData;
    const root = (d && d.root) || '';
    const pp = $('#pv-path');
    if (pp) pp.textContent = root;
    $('#pg-mode').hidden = !f;
    $('#pg-back').disabled = !f;
    $('#pg-view').classList.toggle('on', pvGit.mode === 'view');
    $('#pg-diff').classList.toggle('on', pvGit.mode !== 'view');
    title.textContent = f ? f.path : t('changesTab');
    title.title = f ? joinPath(root, f.path) : t('changesTab');
    body.textContent = '';
    if (f) {
      if (pvGit.loading) { body.appendChild(el('div', 'pf-empty', '…')); return; }
      if (pvGit.error) { body.appendChild(el('div', 'pf-empty', pvGit.error)); return; }
      if (pvGit.mode === 'view') body.appendChild(codeBlock(pvGit.text, f.path));
      else body.appendChild(renderDiff(pvGit.diff || ''));
      return;
    }
    if (!d || !d.ok) { body.appendChild(el('div', 'pf-empty', t('changesFailed'))); return; }
    if (!d.files || !d.files.length) { body.appendChild(el('div', 'pf-empty', t('changesEmpty'))); return; }
    for (const ent of d.files) {
      const row = el('div', 'pg-row');
      const p = el('span', 'pg-path', ent.path);
      p.title = ent.path;
      const stat = el('span', 'pg-stat');
      if (ent.added) stat.appendChild(el('span', 'pg-add', '+' + ent.added));
      if (ent.removed) stat.appendChild(el('span', 'pg-del', '−' + ent.removed));
      row.append(p, stat);
      row.onclick = () => gitOpenFile(ent);
      body.appendChild(row);
    }
  }
  function renderPvChrome() {
    const open = !!pvState.open;
    $('#pv-chrome').hidden = !open;
    $('#preview-resizer').hidden = !open;
    const pb = $('#preview-btn');
    if (pb) pb.classList.toggle('active', open);
    const active = (pvState.tabs || []).find((t) => t.active);
    const kind = open && active ? active.kind || 'web' : '';
    const filesMode = kind === 'files';
    const gitMode = kind === 'git';
    $('#pv-files').hidden = !filesMode;
    $('#pv-git').hidden = !gitMode;
    $('#pv-chrome').classList.toggle('flat', filesMode || gitMode);
    $('#pv-address').hidden = filesMode || gitMode;
    $('#pv-path').hidden = !filesMode && !gitMode;
    if (!open) return;
    const box = $('#pv-tabs');
    box.textContent = '';
    for (const tab of pvState.tabs || []) {
      const item = el('div', 'pv-tab' + (tab.active ? ' active' : ''));
      item.title = tab.url || '';
      const label = el('span', 'pv-tab-label', tab.kind === 'files' ? t('filesTab') : tab.kind === 'git' ? t('changesTab') : (tab.title || tab.url || 'New tab'));
      const close = el('button', 'pv-tab-close', '×');
      item.appendChild(label);
      item.appendChild(close);
      item.onclick = () => send({ cmd: 'pv_select_tab', tab: tab.id });
      close.onclick = (e) => { e.stopPropagation(); send({ cmd: 'pv_close_tab', tab: tab.id }); };
      box.appendChild(item);
    }
    const addr = $('#pv-address');
    if (document.activeElement !== addr) {
      addr.value = active && active.url && active.url !== 'about:blank' ? active.url : '';
    }
    applyPvWidth();
    if (filesMode) {
      filesFollowRoot();
      renderFilesPanel();
    } else if (gitMode) {
      if (changesFor !== currentProjectId() || !changesData) refreshChanges(true);
      renderGitPanel();
    }
  }
  window.__previewState = (state) => {
    pvState = state || pvState;
    if (pvState.width) pvW = Math.min(760, Math.max(280, Number(pvState.width) || pvW));
    renderPvChrome();
  };
  window.__previewSpace = (open, width) => {
    if (width) pvW = Math.min(760, Math.max(280, Number(width) || pvW));
    config.previewWidth = pvW;
    pvState.open = !!open;
    applyPvWidth();
    if (!open) renderPvChrome();
  };
  window.__previewSave = () => saveConfig();
  $('#preview-btn').onclick = () => send({ cmd: 'preview_toggle' });
  $('#pv-pane-close').onclick = () => send({ cmd: 'pv_close_pane' });
  $('#pv-newtab').onclick = () => {
    send({ cmd: 'pv_new_tab' });
    setTimeout(() => $('#pv-address').focus(), 60);
  };
  $('#pv-files-btn').onclick = () => send({ cmd: 'pv_files_tab' });
  $('#changes-btn').onclick = () => {
    refreshChanges(true);
    send({ cmd: 'pv_git_tab' });
  };
  $('#pg-back').onclick = () => {
    if (pvGit.file) { pvGit.file = null; renderGitPanel(); }
  };
  $('#pg-view').onclick = () => {
    if (pvGit.file && pvGit.mode !== 'view') { pvGit.mode = 'view'; loadGitFile(); }
  };
  $('#pg-diff').onclick = () => {
    if (pvGit.file && pvGit.mode !== 'diff') { pvGit.mode = 'diff'; loadGitFile(); }
  };
  $('#pf-back').onclick = () => {
    if (pvFiles.file) { pvFiles.file = null; renderFilesPanel(); }
    else if (pvFiles.parent) filesOpenDir(pvFiles.parent);
  };
  $('#pf-hidden').onclick = () => {
    pvFiles.showHidden = !pvFiles.showHidden;
    if (pvFiles.path) filesOpenDir(pvFiles.path);
  };
  $('#pv-address').addEventListener('focus', (e) => e.target.select());
  $('#pv-address').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const url = $('#pv-address').value.trim();
      if (url) send({ cmd: 'pv_navigate', url });
      $('#pv-address').blur();
    }
  });
  {
    const rz = $('#preview-resizer');
    rz.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      const startX = e.clientX, startW = pvW;
      const dir = document.documentElement.dir === 'rtl' ? 1 : -1; // the pane's inner edge faces the drag
      document.body.classList.add('pv-dragging');
      const move = (ev) => {
        pvW = Math.round(Math.min(760, Math.max(280, startW + dir * (ev.clientX - startX))));
        config.previewWidth = pvW;
        applyPvWidth();
        send({ cmd: 'pv_width', width: pvW });
      };
      const up = () => {
        window.removeEventListener('mousemove', move);
        window.removeEventListener('mouseup', up);
        document.body.classList.remove('pv-dragging');
        send({ cmd: 'pv_width_done', width: pvW });
      };
      window.addEventListener('mousemove', move);
      window.addEventListener('mouseup', up);
    });
  }
  applyPvWidth();
  // Voice command: mic button toggles recording; Rust records with arecord and transcribes
  // with the bundled tinyasr (Persian + English), then window.__voice hands back the text.
  let voiceState = 'idle';
  let voiceSend = false;
  let voiceShortcut = false;
  function setVoiceState(state, error) {
    voiceState = state;
    if (!voiceBtn) return;
    voiceBtn.classList.toggle('rec', state === 'recording');
    voiceBtn.classList.toggle('busy', state === 'transcribing');
    voiceBtn.title = state === 'recording' ? t('voiceStop') : state === 'transcribing' ? t('voiceBusy') : config.wakeWord !== false ? t('voiceWake') : t('voice');
    if (voiceWave) {
      voiceWave.hidden = !(state === 'recording' || state === 'transcribing');
      voiceWave.classList.toggle('busy', state === 'transcribing');
      $('#wave-label').textContent = t(state === 'transcribing' ? 'voiceBusy' : voiceShortcut ? 'voiceRecordingShortcut' : 'voiceRecording');
    }
    if (state === 'error') setStatus(t('voiceFailed') + (error || ''));
    else if (state === 'empty') setStatus(t('voiceEmpty'));
  }
  function stopVoice(autoSend = true) {
    voiceSend = autoSend;
    send({ cmd: 'voice_stop' });
  }
  if (voiceWave) voiceWave.onclick = () => {
    if (voiceState === 'recording') stopVoice(!voiceShortcut);
  };
  if (voiceBtn) voiceBtn.onclick = () => {
    if (acpDead) return;
    if (voiceState === 'recording') {
      stopVoice(true);
    } else if (voiceState !== 'transcribing') {
      voiceShortcut = false;
      input.focus();
      send({ cmd: 'voice_start' });
    }
  };
  window.__voice = (s) => {
    if (!s || !s.state) return;
    if (s.state !== 'done') {
      if (s.state !== 'transcribing') {
        voiceSend = false;
        voiceShortcut = false;
      }
      setVoiceState(s.state, s.error);
      return;
    }
    setVoiceState('idle');
    const wantsSend = voiceSend;
    voiceSend = false;
    voiceShortcut = false;
    const text = (s.text || '').trim();
    if (!text) return;
    const sep = input.value && !/\s$/.test(input.value) ? ' ' : '';
    insertAtCursor(sep + text);
    autosize();
    updateComposer();
    scheduleDraftSave();
    if (wantsSend) submit();
    else input.focus();
  };
  // «دستور تمام» heard while recording: Rust asks the UI to stop and send, like Space.
  window.__voiceEnd = () => {
    if (voiceState === 'recording') stopVoice(true);
  };

  // ---------- launcher (KRunner-style overlay + global shortcuts) ----------
  const launcherBackdrop = $('#launcher-backdrop');
  const launcherInput = $('#launcher-input');
  const launcherList = $('#launcher-list');
  const launcherFoot = $('#launcher-foot');
  const launcherIcons = new Map(); // icon name -> data url | null
  const launcherIconPending = new Set();
  const launchState = { req: 0, sel: 0, timer: 0, items: [], indexing: false, count: 0, lastQuery: '', iconEls: new Map() };

  function applyLauncherIcon(ic, icon) {
    if (!icon) return;
    if (launcherIcons.has(icon)) {
      const url = launcherIcons.get(icon);
      if (url) {
        ic.style.backgroundImage = `url("${url}")`;
        ic.classList.add('has-img');
      }
      return;
    }
    if (!launcherIconPending.has(icon)) {
      launcherIconPending.add(icon);
      send({ cmd: 'launcher_icon', icon });
    }
    const arr = launchState.iconEls.get(icon) || [];
    arr.push(ic);
    launchState.iconEls.set(icon, arr);
  }
  window.__launcherIcon = (icon, url) => {
    launcherIconPending.delete(icon);
    launcherIcons.set(icon, url || null);
    for (const ic of launchState.iconEls.get(icon) || []) {
      if (!url) continue;
      ic.style.backgroundImage = `url("${url}")`;
      ic.classList.add('has-img');
    }
    launchState.iconEls.delete(icon);
  };

  function openLauncher() {
    hideSettings();
    launcherBackdrop.hidden = false;
    launcherInput.value = '';
    launchState.req = 0;
    launchState.sel = 0;
    launchState.items = [];
    launchState.iconEls = new Map();
    launcherList.textContent = '';
    launcherFoot.textContent = '';
    setTimeout(() => launcherInput.focus(), 0);
    requestLauncher('');
  }
  function closeLauncher() {
    launcherBackdrop.hidden = true;
    clearTimeout(launchState.timer);
  }
  function requestLauncher(q) {
    launchState.lastQuery = q;
    const id = (launchState.req = (launchState.req || 0) + 1);
    send({ cmd: 'launcher_search', id, query: q });
  }
  window.__launcherResults = (id, payload) => {
    if (launcherBackdrop.hidden || id !== launchState.req) return;
    launchState.indexing = !!(payload && payload.indexing);
    launchState.count = (payload && payload.count) || 0;
    let items = payload && Array.isArray(payload.items) ? payload.items.slice() : [];
    const q = launchState.lastQuery.trim();
    if (q) items.push({ kind: 'hermes', name: q });
    launchState.items = items;
    if (launchState.sel >= items.length) launchState.sel = 0;
    renderLauncher();
  };
  function launcherHighlight(box, text, q) {
    const low = text.toLowerCase(), ql = q.toLowerCase();
    let i = 0, at;
    while (ql && (at = low.indexOf(ql, i)) !== -1) {
      if (at > i) box.appendChild(document.createTextNode(text.slice(i, at)));
      box.appendChild(el('mark', '', text.slice(at, at + q.length)));
      i = at + q.length;
    }
    if (i < text.length) box.appendChild(document.createTextNode(text.slice(i)));
  }
  const POWER_LABELS = { lock: 'powerLock', suspend: 'powerSuspend', logout: 'powerLogout', reboot: 'powerReboot', shutdown: 'powerShutdown' };
  const POWER_GLYPHS = { lock: 'L', suspend: 'Z', logout: '⎋', reboot: '↻', shutdown: '⏻' };
  function renderLauncher() {
    launcherList.textContent = '';
    launchState.iconEls = new Map();
    const items = launchState.items;
    const q = launchState.lastQuery.trim();
    if (!items.length) {
      launcherList.appendChild(el('div', 'l-empty', q ? t('launcherNoResults') : t('launcherEmptyHint')));
    }
    items.forEach((item, idx) => {
      const row = el('div', 'lrow' + (idx === launchState.sel ? ' on' : ''));
      row.dataset.idx = String(idx);
      const ic = el('div', 'licon');
      ic.dir = 'ltr';
      row.appendChild(ic);
      const main = el('div', 'lmain');
      if (item.kind === 'app') {
        ic.textContent = (String(item.name || '?').trim().charAt(0) || '?').toUpperCase();
        applyLauncherIcon(ic, item.icon);
        const nm = el('div', 'lname', item.name || '');
        setAutoDir(nm);
        main.appendChild(nm);
        if (item.subtitle) {
          const sb = el('div', 'lsub', item.subtitle);
          setAutoDir(sb);
          main.appendChild(sb);
        }
      } else if (item.kind === 'file') {
        const dot = String(item.name || '').lastIndexOf('.');
        ic.textContent = dot > 0 ? String(item.name).slice(dot + 1, dot + 5).toUpperCase() : '—';
        ic.style.fontSize = '9.5px';
        const nm = el('div', 'lname', item.name || '');
        nm.setAttribute('dir', 'auto');
        const sb = el('div', 'lsub', item.dir || '');
        sb.dir = 'ltr';
        main.append(nm, sb);
      } else if (item.kind === 'message') {
        ic.innerHTML = '<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"><path d="M2 3.2h12v8.2H7l-3.4 2.4v-2.4H2z"/></svg>';
        const nm = el('div', 'lname');
        const title = el('b', '', item.title || t('newChatTitle'));
        setAutoDir(title);
        nm.appendChild(title);
        nm.appendChild(el('span', 'lrole', item.role === 'user' ? t('searchYou') : t('searchAssistant')));
        if (item.archived) nm.appendChild(el('span', 'lbadge', t('searchArchived')));
        if (item.at) nm.appendChild(el('span', 'lage', ageLabel(item.at)));
        nm.dir = 'auto';
        const sb = el('div', 'lsub lmsg');
        launcherHighlight(sb, item.snippet || '', q);
        setAutoDir(sb);
        main.append(nm, sb);
      } else if (item.kind === 'calc') {
        ic.textContent = '=';
        ic.style.fontSize = '15px';
        const nm = el('div', 'lname', '= ' + item.value);
        nm.dir = 'ltr';
        const sb = el('div', 'lsub', item.expr);
        sb.dir = 'ltr';
        main.append(nm, sb);
      } else if (item.kind === 'url') {
        ic.innerHTML = '<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"><circle cx="8" cy="8" r="5.8"/><path d="M2.4 8h11.2M8 2.2c1.8 1.7 2.7 3.6 2.7 5.8s-.9 4.1-2.7 5.8c-1.8-1.7-2.7-3.6-2.7-5.8S6.2 3.9 8 2.2z"/></svg>';
        const nm = el('div', 'lname', item.url);
        nm.dir = 'ltr';
        const sb = el('div', 'lsub', t('launcherOpenUrl'));
        setAutoDir(sb);
        main.append(nm, sb);
      } else if (item.kind === 'web') {
        ic.innerHTML = '<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><circle cx="7" cy="7" r="4.2"/><path d="M10.2 10.2 13.5 13.5"/></svg>';
        const nm = el('div', 'lname', t('launcherSearchWeb', { q: item.query || '' }));
        setAutoDir(nm);
        const sb = el('div', 'lsub', 'DuckDuckGo');
        sb.dir = 'ltr';
        main.append(nm, sb);
      } else if (item.kind === 'cmd') {
        ic.textContent = '>_';
        ic.style.fontSize = '11px';
        const nm = el('div', 'lname', item.cmd);
        nm.dir = 'ltr';
        const sb = el('div', 'lsub', t('launcherRunCmd'));
        setAutoDir(sb);
        main.append(nm, sb);
      } else if (item.kind === 'power') {
        ic.textContent = POWER_GLYPHS[item.action] || '⏻';
        ic.style.fontSize = '14px';
        const nm = el('div', 'lname', t(POWER_LABELS[item.action] || 'launcherPower'));
        setAutoDir(nm);
        const sb = el('div', 'lsub', t('launcherPower'));
        setAutoDir(sb);
        main.append(nm, sb);
      } else if (item.kind === 'hermes') {
        ic.innerHTML = '<svg width="16" height="16" viewBox="0 0 16 16"><path d="M1.2 14C2.8 6.8 5.4 2 8 2s5.2 4.8 6.8 12h-2.6C11 9.6 9.5 7.2 8 7.2S5 9.6 3.8 14H1.2z" fill="currentColor"/></svg>';
        const nm = el('div', 'lname', t('launcherSendHermes', { q: item.name }));
        setAutoDir(nm);
        main.appendChild(nm);
      }
      row.appendChild(main);
      if (item.kind === 'file') {
        const acts = el('div', 'lactions');
        for (const [act, label] of [['firefox', t('launcherFirefox')], ['chrome', t('launcherChrome')], ['folder', t('launcherFolder')]]) {
          const b = el('button', 'lact', label);
          b.onclick = (e) => {
            e.stopPropagation();
            send({ cmd: 'launcher_open', path: item.path, action: act });
            closeLauncher();
          };
          acts.appendChild(b);
        }
        row.appendChild(acts);
      }
      row.onmouseenter = () => setLauncherSel(idx, false);
      row.onclick = () => activateLauncherIndex(idx);
      launcherList.appendChild(row);
    });
    launcherFoot.textContent = '';
    const left = el('span', '', launchState.indexing ? t('launcherIndexing', { n: launchState.count }) : (launchState.count ? t('launcherIndexed', { n: launchState.count }) : ''));
    const right = el('span', '', '↑↓  Enter  Esc');
    right.dir = 'ltr';
    launcherFoot.append(left, right);
    const on = launcherList.querySelector('.lrow.on');
    if (on) on.scrollIntoView({ block: 'nearest' });
  }
  function setLauncherSel(i, scroll) {
    const n = launchState.items.length;
    if (!n) return;
    launchState.sel = (i + n) % n;
    launcherList.querySelectorAll('.lrow').forEach((r) => r.classList.toggle('on', Number(r.dataset.idx) === launchState.sel));
    if (scroll !== false) {
      const on = launcherList.querySelector('.lrow.on');
      if (on) on.scrollIntoView({ block: 'nearest' });
    }
  }
  function activateLauncherIndex(idx) {
    const item = launchState.items[idx];
    if (!item) return;
    if (item.kind === 'app') {
      send({ cmd: 'launcher_run_app', id: item.id });
      closeLauncher();
    } else if (item.kind === 'file') {
      send({ cmd: 'launcher_open', path: item.path, action: 'default' });
      closeLauncher();
    } else if (item.kind === 'message') {
      closeLauncher();
      openSession(item.sid, item.id);
    } else if (item.kind === 'calc') {
      send({ cmd: 'copy', text: item.value });
      closeLauncher();
      setStatus(t('copied'));
    } else if (item.kind === 'url' || item.kind === 'web') {
      send({ cmd: 'open_url', url: item.url });
      closeLauncher();
    } else if (item.kind === 'cmd') {
      send({ cmd: 'launcher_run_cmd', command: item.cmd });
      closeLauncher();
    } else if (item.kind === 'power') {
      send({ cmd: 'launcher_power', action: item.action });
      closeLauncher();
    } else if (item.kind === 'hermes') {
      sendToHermes(item.name);
    }
  }
  // Ask Hermes with the last selected model / reasoning effort, in a new chat.
  async function sendToHermes(text) {
    const prompt = String(text || '').trim();
    if (!prompt) return;
    closeLauncher();
    const lastModel = cachedModels && cachedModels.currentModelId;
    const lastEffort = cachedEffort && cachedEffort.currentValue;
    const before = activeId;
    await newChat();
    if (!activeId || activeId === before) return;
    const v = views.get(activeId);
    if (!v) return;
    try {
      if (lastModel && (!v.models || v.models.currentModelId !== lastModel)) {
        await rpc('session/set_model', { sessionId: v.sid, modelId: lastModel });
        const cur = v.models || cachedModels || { availableModels: [] };
        cur.currentModelId = lastModel;
        cachedModels = cur;
        send({ cmd: 'save_models', models: cur });
      }
      if (lastEffort) {
        const opt = effortOption(v);
        if (opt && opt.currentValue !== lastEffort) {
          const r = await rpc('session/set_config_option', { sessionId: v.sid, configId: opt.id, value: lastEffort });
          setConfigOptions(v, r.configOptions);
        }
      }
    } catch (e) {
      setStatus(t('modelSwitchFailed') + (e.message || ''));
    }
    input.value = prompt;
    autosize();
    updateComposer();
    input.focus();
    await submit();
  }
  function shortcutVoice() {
    if (!launcherBackdrop.hidden) closeLauncher();
    if (voiceState === 'recording') {
      stopVoice(false);
      return;
    }
    if (voiceState === 'transcribing') return;
    voiceShortcut = true;
    newChat();
    input.focus();
    send({ cmd: 'voice_start' });
  }
  window.__shortcut = (name) => {
    if (name === 'launcher') {
      send({ cmd: 'win', action: 'show' });
      openLauncher();
    } else if (name === 'voice') {
      send({ cmd: 'win', action: 'show' });
      shortcutVoice();
    } else if (name === 'show') {
      send({ cmd: 'win', action: 'show' });
      input.focus();
    }
  };
  launcherInput.addEventListener('input', () => {
    launchState.sel = 0;
    clearTimeout(launchState.timer);
    launchState.timer = setTimeout(() => requestLauncher(launcherInput.value), 140);
  });
  launcherInput.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setLauncherSel(launchState.sel + 1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setLauncherSel(launchState.sel - 1);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      activateLauncherIndex(launchState.sel);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      closeLauncher();
    }
  });
  launcherBackdrop.addEventListener('mousedown', (e) => {
    if (e.target === launcherBackdrop) closeLauncher();
  });
  function renderLauncherFolders() {
    const box = $('#launcher-folders');
    if (!box) return;
    box.textContent = '';
    const folders = Array.isArray(config.launcherFolders) ? config.launcherFolders : [];
    if (!folders.length) {
      box.appendChild(el('div', 'set-hint', t('launcherNoIndex')));
      return;
    }
    folders.forEach((p, i) => {
      const row = el('div', 'lf-row');
      const span = el('span', 'lf-path', p);
      span.dir = 'ltr';
      const del = el('button', 'lf-del', '×');
      del.title = t('remove');
      del.onclick = () => {
        config.launcherFolders = (config.launcherFolders || []).filter((_, j) => j !== i);
        saveConfig();
        renderLauncherFolders();
      };
      row.append(span, del);
      box.appendChild(row);
    });
  }
  window.__pickedFolders = (paths) => {
    if (!Array.isArray(paths) || !paths.length) return;
    const list = Array.isArray(config.launcherFolders) ? config.launcherFolders.slice() : [];
    for (const path of paths) {
      const clean = String(path).replace(/\/+$/, '') || '/';
      if (!list.includes(clean)) list.push(clean);
    }
    config.launcherFolders = list;
    saveConfig();
    renderLauncherFolders();
  };
  $('#launcher-add-folder').onclick = () => send({ cmd: 'pick_folders' });

  $('#effort-btn').onclick = (e) => {
    e.stopPropagation();
    if ($('#effort-menu').hidden) openEffortMenu();
    else closeEffortMenu();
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
    if (!e.target.closest('#effort-wrap')) closeEffortMenu();
    if (!e.target.closest('#branch-wrap')) closeBranchMenu();
    if (!e.target.closest('.ctx-menu')) closeCtxMenu();
    if (!e.target.closest('#conv-menu') && !e.target.closest('#conv-head .chev')) closeConvMenu();
  });
  document.addEventListener('keydown', (e) => {
    if (voiceState === 'recording' && e.code === 'Space') {
      e.preventDefault();
      stopVoice(!voiceShortcut);
      return;
    }
    if (e.key === 'Escape') {
      if (launcherBackdrop && !launcherBackdrop.hidden) closeLauncher();
      if (voiceState === 'recording') { voiceSend = false; send({ cmd: 'voice_cancel' }); }
      closeModelMenu();
      closeEffortMenu();
      closeBranchMenu();
      closeCtxMenu();
      closeConvMenu();
      closeProjectPicker();
    } else if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (e.code === 'KeyK' || e.key.toLowerCase() === 'k')) {
      e.preventDefault();
      if (!launcherBackdrop.hidden) launcherInput.focus();
      else openLauncher();
    } else if (e.ctrlKey && !e.altKey && !e.shiftKey && (e.code === 'KeyN' || e.key.toLowerCase() === 'n')) {
      e.preventDefault();
      newChat();
    } else if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === '=' || e.key === '+' || e.code === 'NumpadAdd' || e.key === '-' || e.key === '_' || e.code === 'NumpadSubtract' || e.key === '0' || e.code === 'Numpad0')) {
      e.preventDefault();
      const z = Number(config.zoom) || 1;
      if (e.key === '0' || e.code === 'Numpad0') setZoom(1, true);
      else if (e.key === '-' || e.key === '_' || e.code === 'NumpadSubtract') setZoom(z - 0.1, true);
      else setZoom(z + 0.1, true);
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
  $('#set-zoom').oninput = (e) => setZoom(Number(e.target.value) / 100, false);
  $('#set-zoom').onchange = saveConfig;
  document.addEventListener('wheel', (e) => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    setZoom((Number(config.zoom) || 1) + (e.deltaY < 0 ? 0.1 : -0.1), true);
  }, { passive: false });
  $('#set-theme').onchange = (e) => {
    config.theme = e.target.value;
    applyConfig();
    saveConfig();
  };
  $('#set-width').onchange = (e) => {
    config.msgWidth = e.target.value;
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
  $('#set-dotring').onchange = (e) => {
    config.dotRing = e.target.checked;
    applyConfig();
    saveConfig();
  };
  $('#set-showprovider').onchange = (e) => {
    config.showProvider = e.target.checked;
    saveConfig();
    updateComposer();
  };
  $('#set-hovertimes').onchange = (e) => {
    config.hoverTimes = e.target.checked;
    applyConfig();
    saveConfig();
  };
  $('#set-dotmode').onchange = (e) => {
    config.dotMode = e.target.value;
    applyConfig();
    saveConfig();
    renderSessions();
  };
  $('#set-readaloud').onchange = (e) => {
    if (e.target.checked) {
      readAloudCheck(true);
    } else {
      config.readAloud = false;
      applyConfig();
      saveConfig();
      readAloudHint('');
    }
  };
  $('#readaloud-download').onclick = () => {
    const { dl, hint } = readAloudUi();
    const id = ++ttsSeq;
    ttsDownload = id;
    if (dl) { dl.disabled = true; dl.textContent = t('readAloudDownloading'); }
    if (hint) { hint.hidden = true; hint.textContent = ''; }
    send({ cmd: 'tts_download', id });
  };
  $('#set-turbo').onchange = (e) => {
    config.turbo = e.target.checked;
    applyConfig();
    saveConfig();
  };
  $('#set-wake').onchange = (e) => {
    config.wakeWord = e.target.checked;
    applyConfig();
    saveConfig();
  };
  $('#set-effect').onchange = (e) => {
    config.effect = e.target.value;
    saveConfig();
    startFx();
  };
  $('#set-sidetex').onchange = (e) => {
    config.sideTex = e.target.value === 'none' ? '' : e.target.value;
    saveConfig();
    applyConfig();
  };
  accentDots().forEach((b) => {
    b.onclick = () => {
      config.accent = b.dataset.color;
      applyAccent();
      $('#set-accent').value = accentInputValue();
      saveConfig();
    };
  });
  $('#set-accent').oninput = (e) => {
    config.accent = e.target.value;
    applyAccent();
  };
  $('#set-accent').onchange = saveConfig;
  $('#set-accent-reset').onclick = () => {
    delete config.accent;
    applyAccent();
    $('#set-accent').value = accentInputValue();
    saveConfig();
  };
  $('#set-water').oninput = (e) => {
    config.waterColor = e.target.value;
    const d = $('#set-water-dot');
    if (d) d.style.background = config.waterColor;
  };
  $('#set-water').onchange = saveConfig;
  $('#set-water-reset').onclick = () => {
    delete config.waterColor;
    applyConfig();
    saveConfig();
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
  $('#set-projlimit').onchange = (e) => {
    const n = Math.min(50, Math.max(1, Math.round(Number(e.target.value) || 6)));
    e.target.value = n;
    config.projectLimit = n;
    saveConfig();
    renderProjects();
  };
  $('#set-lang').onchange = (e) => {
    config.lang = e.target.value === 'fa' ? 'fa' : 'en';
    saveConfig();
    applyLang();
  };
  $('#set-name').oninput = (e) => {
    config.name = e.target.value;
    if (!input.value) updateComposer();
  };
  $('#set-name').onchange = saveConfig;
  document.querySelectorAll('.set-tab').forEach((b) => {
    b.onclick = () => showSetTab(b.dataset.setTab);
  });
  $('#set-colorize').onchange = (e) => {
    config.colorize = e.target.checked;
    saveConfig();
    renderSessions();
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
  $('#branch-btn').onclick = (e) => {
    e.stopPropagation();
    closeModelMenu();
    const menu = $('#branch-menu');
    if (!menu.hidden) {
      closeBranchMenu();
      return;
    }
    if (branchList.length) renderBranchMenu();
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
    if (isRunning(v) && !input.value.trim()) {
      sendRaw({ jsonrpc: '2.0', method: 'session/cancel', params: { sessionId: activeId, _meta: { hermesLite: { stop: true } } } });
      if (v.pending && v.pending.size) {
        v.pending.clear();
        renderSessions();
      }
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
    updateRail();
  });
  window.addEventListener('resize', updateRail);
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
