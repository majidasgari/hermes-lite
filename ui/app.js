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
  // A word counts as RTL only when it carries an actual RTL *letter*: Persian/Arabic digits
  // and punctuation are Script=Arabic too, but «۱۲۳» / «۲-» are not RTL words.
  const hasRtlLetter = (w) => {
    for (const ch of w) if (ANY_LETTER.test(ch) && RTL_LETTER.test(ch)) return true;
    return false;
  };
  const dirOf = (text) => {
    let rtl = 0, ltr = 0;
    for (const w of text.split(/\s+/)) {
      if (hasRtlLetter(w)) rtl++;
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
      appTitle: 'Hermes Lite',
      toggleSidebar: 'Toggle sidebar', floatSidebar: 'Float sidebar', minimize: 'Minimize', maximize: 'Maximize', restore: 'Restore', close: 'Close',
      newConversation: 'New Conversation', projects: 'Projects', newProject: 'New Project', conversations: 'Conversations',
      showArchived: 'Show archived', groupByProject: 'Group by project', settings: 'Settings', resizeSidebar: 'Drag to resize sidebar',
      greetingHello: 'Hello!', greetingName: 'Hi {name}, what should we build today?',
      nameLabel: 'Name in greeting', namePh: 'Empty shows a plain hello',
      closePreview: 'Close Hermes Browser', undock: 'Open browser in a new window', dockBack: 'Dock browser back into Hermes', mergeWindowBack: 'Merge window back into main window', newWindow: 'New window', detachTab: 'Move tab to new window', moveTabToWindow: 'Move tab to window', moveTabToMainWindow: 'Move to main window', moveTabToNamedWindow: 'Move to {name}', mainWindowName: 'Main window', windowNumberName: 'Window {n}', detachDropHint: 'Open in new window', newTab: 'New tab', newPrivateTab: 'New private tab', privateTab: 'Private', reloadTab: 'Reload', tabsSheet: 'Tabs', closeTab: 'Close tab', pasteGo: 'Paste and go',
      ctxUndo: 'Undo', ctxRedo: 'Redo', ctxCut: 'Cut', ctxCopy: 'Copy', ctxPaste: 'Paste', ctxDelete: 'Delete', ctxSelectAll: 'Select all',
      fillWindow: 'Fill the window', restorePane: 'Restore the side pane', fullscreen: 'Fullscreen',
      bookmark: 'Bookmark', bookmarkRemove: 'Remove bookmark', bookmarksTitle: 'Bookmarks',
      pinTab: 'Pin tab', unpinTab: 'Unpin tab', verticalTabs: 'Vertical tabs', savedPasswords: 'Saved passwords',
      tabsTitle: 'Tabs', vtabActions: 'Tab actions', vtabCollapse: 'Collapse pane', vtabExpand: 'Keep pane open',
      vtabTurnOn: 'Turn on vertical tabs', vtabTurnOff: 'Turn off vertical tabs',
      vtabAutoExpand: 'Auto-expand collapsed vertical tabs on hover', vtabResize: 'Resize vertical tabs',
      forwardTab: 'Forward', stopLoading: 'Stop loading', printPage: 'Print / Save PDF',
      downloadsTitle: 'Downloads', downloadsEmpty: 'No downloads yet.', clearDownloads: 'Clear finished',
      dlSearchPh: 'Search download history', dlClearAll: 'Clear all', dlCopyLink: 'Copy link', dlNoMatch: 'No matching downloads',
      dlActive: 'Downloading…', dlDone: 'Done', dlFailed: 'Failed', dlCancelled: 'Cancelled',
      dlOpen: 'Open', dlShowFolder: 'Open folder', dlCancel: 'Cancel', dlRemove: 'Remove',
      findPlaceholder: 'Find in page…', findPrev: 'Previous match', findNext: 'Next match', findNoMatches: 'No matches',
      findInPage: 'Find in page', browserMenu: 'Browser menu',
      browserSettings: 'Browser Settings', aboutBrowser: 'About Hermes Browser',
      aboutTagline: 'Fast, private, AI-integrated desktop browser built on Qt WebEngine (Chromium).',
      containers: 'Containers', containerNew: 'New container', containerAdd: '+ New container',
      containerNamePh: 'Container name', containerColor: 'Color',
      containerNote: 'Each container keeps its own cookies, logins and site storage — handy for staying signed in to several accounts of one site at once.',
      containerEdit: 'Rename', containerDelete: 'Delete',
      containerDeleteConfirm: 'Delete container “{name}”? Its cookies, logins and storage are removed and its open tabs close.',
      containerNone: 'No container', containerEmpty: 'No containers yet.',
      containerNewTabIn: 'New tab in “{name}”', containerMoveTo: 'Move to container',
      containerMove: 'Move to “{name}”', containerManage: 'Manage containers…',
      containerActiveLbl: 'Active container', containerMoveLbl: 'Move this tab to',
      containerTabsCount: '{n} open tabs',
      containerErr_empty: 'Enter a container name.', containerErr_duplicate: 'That name is already used.',
      containerErr_too_long: 'Name is too long (max 40 characters).', containerErr_too_many: 'Too many containers.',
      containerErr_default: 'Could not save the container.',
      sessionsTitle: 'Sessions', sessionAll: 'All', allSessionsBtn: 'All sessions', sessionDefault: 'Default', sessionAdd: 'New session',
      sessionNamePh: 'e.g. Social Media, AI, Shopping…', sessionCreate: 'Create',
      sessionEdit: 'Edit session', sessionDelete: 'Delete session',
      sessionDeleteConfirm: 'Delete “{name}” ({n} tabs)?',
      sessionDeleteWarn: '“{name}” has {n} open tab(s) besides New Tab. Move them to another session or close them?',
      sessionMoveToLabel: 'Move tabs to:', sessionMoveAndDelete: 'Move tabs & delete',
      sessionDeleteCloseTabs: 'Delete & close tabs',
      sessionSettingsNote: 'Organize open tabs into separate workspaces. The default session cannot be deleted.',
      sessionAddBtn: '+ New session', sessionActiveBadge: 'Active', sessionDefaultBadge: 'Default', sessionSwitchBtn: 'Switch',
      sessionMoveTo: 'Move to session', sessionSummary: '{s} sessions · {t} tabs',
      sessionProjectLink: 'Project', sessionCreateForProject: 'New session for “{name}”',
      autoProjectSession: 'Auto-switch browser session when changing project',
      autoProjectSessionNote: 'Automatically switches to the matching project session in Hermes Browser when you switch projects in Hermes.',
      scSessions: 'Sessions switcher', scSwitchSession: 'Previous / Next session',
      sessionErr_empty: 'Enter a session name.', sessionErr_duplicate: 'That session name is already used.',
      sessionErr_too_long: 'Name is too long (max 40 characters).', sessionErr_too_many: 'Too many sessions.',
      sessionErr_default_session: 'The default session cannot be deleted.',
      sessionErr_invalid_target: 'Choose a valid destination session.',
      sessionErr_last_session: 'Cannot delete the last session.', sessionErr_default: 'Could not save the session.',
      bsGeneral: 'General', bsReading: 'Reading & Display', bsPrivacy: 'Privacy & Security', bsScripts: 'UserScripts & Styles', bsShortcuts: 'Shortcuts',
      bsVault: 'Vault', vaultManagerTitle: 'Password manager', vaultNotesTitle: 'Notes & learning',
      vaultEnabledSetting: 'Use Secure Vault as the password manager',
      vaultEnabledNote: "When enabled, Hermes' internal login autofill is turned off and passwords are filled only from Secure Vault (click the shield icon). Off = current behaviour.",
      vaultNotesSetting: 'Save notes from selected text and chats',
      vaultNotesNote: 'Select text on a page → the "Save to Vault" pill; a shield button on every chat answer; "Save chat to Vault" in the chat context menu.',
      vaultStatusLabel: 'Status', vaultStatusOk: 'Connected — unlocked', vaultStatusLocked: 'Locked', vaultStatusDown: 'Not running',
      vaultStatusMissing: 'This version has no browser bridge', vaultStatusOff: 'Off',
      vaultPortLabel: 'Port', vaultPortAuto: 'automatic', vaultOpenApp: 'Vault app',
      vaultNoteTitle: 'Save to Vault', vaultNoteHint: 'The selected text is saved as a note in Secure Vault.',
      vaultNoteBodyLabel: 'Note text', vaultNoteTitleLabel: 'Title', vaultNoteFolderLabel: 'Folder',
      vaultNoteOtherFolder: '+ Another folder…', vaultNoteLearning: 'Add to learning',
      vaultNoteLearningHint: 'Spaced review cycle: 1, 2, 4, 8, 16 and 32 days',
      vaultNoteSave: 'Save', vaultNoteCancel: 'Cancel', vaultFolderPickTitle: 'Choose folder',
      vaultFolderSearchPh: 'Search folders…', vaultFolderPickBtn: 'Choose',
      vaultNoteSaved: 'Saved to Vault: {path}', vaultNoteSavedLearning: 'Added to the learning cycle',
      vaultNoteFailed: 'Saving to Vault failed: ', vaultErrDown: 'Secure Vault is not running.',
      vaultErrLocked: 'Vault is locked; unlock it in the app.', vaultErrMissing: 'This version of Secure Vault has no browser bridge; update the app.',
      vaultSaveChat: 'Save chat to Vault', vaultSaveMsg: 'Save to Vault',
      vaultManagerActiveHint: "Hermes' built-in password manager is off; passwords are filled from Secure Vault.",
      vaultSyncTitle: 'Auto sync', vaultSyncBrowser: 'Browser history & bookmarks', vaultSyncChats: 'Hermes chats',
      vaultSyncInterval: 'Sync interval', vaultSyncMin15: 'Every 15 minutes', vaultSyncMin30: 'Every 30 minutes',
      vaultSyncHour1: 'Every hour', vaultSyncHour3: 'Every 3 hours', vaultSyncHour6: 'Every 6 hours',
      vaultSyncHour12: 'Every 12 hours', vaultSyncDaily: 'Daily',
      vaultSyncTrigger: "Run the vault's own sync after each send",
      vaultSyncTriggerNote: 'Off = only write to the vault; it reaches other devices the next time the vault syncs.',
      vaultSyncThinking: 'Include thinking in chats',
      vaultSyncThinkingNote: "Off by default: only your messages and the assistant answers are stored. On = the model's reasoning text is stored and synced too.",
      vaultSyncLast: 'Last sync', vaultSyncNowLabel: 'Now', vaultSyncNow: 'Sync now',
      vaultSyncNever: 'Never', vaultSyncRunning: 'Syncing…',
      vaultSyncSummary: '{b} bookmarks, {h} visits, {c} chats',
      vaultSyncPulledSummary: '↓ {b} bookmarks, {h} visits, {c} chats',
      vaultSyncAgoMin: '{n} min ago', vaultSyncAgoHour: '{n} hours ago', vaultSyncAgoDay: '{n} days ago',
      vaultSyncDown: 'Secure Vault is not running', vaultSyncLocked: 'Vault is locked',
      vaultSyncMissing: 'This version of Secure Vault does not support this feature',
      webPersianFontSetting: 'Apply Persian font on websites', webPersianFontNote: 'Uses your configured Persian font while keeping code and icon fonts intact.',
      webForceDarkSetting: 'Force dark mode on light websites', webForceDarkNote: 'Smart invert filter that keeps photos and videos in normal colors.',
      openBtn: 'Open', usHint: 'Custom CSS styles and JS scripts injected on matching sites.',
      usAdd: '+ Add rule', usNamePh: 'Rule name', usMatchPh: '*.example.com or *', usEmpty: 'No custom scripts or styles yet.',
      muteTab: 'Mute tab', unmuteTab: 'Unmute tab', tabPlayingAudio: 'Playing audio — click to mute', tabMuted: 'Muted — click to unmute',
      scFocusAddr: 'Focus address bar', scHardReload: 'Hard reload', scSwitchTab: 'Switch tabs', scBackFwd: 'Back / Forward', scLauncher: 'Launcher (search tabs)',
      launcherSwitchTab: 'Switch to open tab', launcherTabBadge: 'Tab',
      aboutEngine: 'Engine', aboutToolkit: 'UI Toolkit', aboutAdblock: 'Ad Blocker', aboutVault: 'Password Vault',
      aboutDb: 'Local Database', aboutProxy: 'Local Proxy', aboutScripts: 'UserScripts & Styles', aboutFeatures: 'Built-in Features',
      aboutEncrypted: 'GPG + Keyring (Encrypted)', aboutPlain: 'Plaintext', aboutOn: 'Active', aboutOff: 'Off',
      adblockTitle: 'Ad blocker', adblockOn: 'Ad blocker: ON', adblockOff: 'Ad blocker: OFF', adblockSetting: 'Block ads & trackers in Hermes Browser',
      bmbarSetting: 'Show bookmarks bar', bookmarksBar: 'Bar', addBookmark: '+ Add', importBookmarks: 'Import', exportBookmarks: 'Export',
      statusBarSetting: 'Show status bar', statusBar: 'Status bar', hideStatusBar: 'Hide status bar',
      splitViewTitle: 'Split view', splitSeparate: 'Separate split view', splitCloseOther: 'Close other view',
      splitReverse: 'Reverse position', splitStacked: 'Change to stacked view', splitSideBySide: 'Change to side-by-side view',
      splitAddTab: 'Add tab to new split view', splitNewWithCurrent: 'New split view with current tab',
      splitNoTabs: 'No other tab available', splitPickerTitle: 'Choose a tab to split with',
      splitPickerSearch: 'Search tabs…',
      splitDragSetting: 'Allow split view drag-and-drop on left, right, or bottom edge of window',
      sbSecure: 'Secure connection (HTTPS)', sbNotSecure: 'Connection is not secure (HTTP)', sbPrivate: 'Private tab', sbInternal: 'Hermes Browser page',
      sbProxyOn: 'Proxy: On', sbProxyOff: 'Proxy: Off', sbProxyLbl: 'Proxy',
      bsIdentity: 'Identity & Location',
      idLead: 'Change the timezone, location, browser and OS that websites see. When the switch below is off, everything stays real.',
      idEnable: 'Spoof identity (fingerprint)', idEnableNote: 'Timezone, location, browser/OS and random MAC',
      idScopeOnly: 'Only sites that go through the proxy', idScopeNote: 'Unchecked applies to all sites',
      idTimeSection: 'Time & location', idTz: 'Timezone', idTzReal: 'Real system timezone',
      idLat: 'Latitude (lat)', idLon: 'Longitude (long)',
      idLocNote: 'Location that sites read from navigator.geolocation; enter lat and long manually.',
      idBrowserSection: 'Browser & OS', idBrowser: 'Browser', idOs: 'Operating system',
      idNetSection: 'Network address', idMac: 'Random MAC per site',
      idMacNote: 'Websites cannot read the real MAC via JavaScript; this is a fake random MAC shown in this panel.',
      idMacVal: 'MAC for this site (fake)',
      sbIpProxy: 'IP the site sees (via proxy)', sbIpDirect: 'IP the site sees (direct)', sbIpNone: 'IP the site sees',
      sbBlocked: 'Blocked ads & trackers', sbForceDark: 'Force dark mode on websites', sbPersianFont: 'Persian font on websites',
      sbZoomOut: 'Zoom out', sbZoomIn: 'Zoom in', sbReady: 'Ready', sbTabsCount: 'tabs',
      importHtmlFile: 'From HTML file…', searchBookmarks: 'Search bookmarks…', bmTitlePh: 'Title', bmUrlPh: 'https://…',
      bmFolderPh: 'Folder (optional)', bmShowOnBar: 'Show on bookmarks bar', bmAllFolders: 'All', bmRootFolder: 'No folder',
      importDone: 'Imported {n} items', importFailed: 'Import failed: ', importNoSources: 'No browser profiles detected',
      sitePermissions: 'Site permissions', clearRange: 'Time range', rangeHour: 'Last hour', rangeDay: 'Last 24 hours',
      rangeWeek: 'Last 7 days', rangeAll: 'All time', clrHistory: 'Browsing history', clrCookies: 'Cookies & sign-ins',
      clrCache: 'Cached files & site storage', clearDataBtn: 'Clear data', dataCleared: 'Cleared',
      clearSiteData: 'Clear cookies & storage for this site', clearSiteLabel: 'Current site: {host}', siteCleared: 'Cleared data for {host}',
      permsEmpty: 'No saved site permissions yet.', permAllow: 'Allowed', permDeny: 'Blocked',
      permAsk: 'Ask (default)', permReset: 'Reset', permsSearchPh: 'Filter sites or permissions…', permsNoMatch: 'No matching sites or permissions.',
      perm_mic: 'Microphone', perm_camera: 'Camera', perm_screen: 'Screen sharing', perm_media_av: 'Microphone & camera', perm_media: 'Media device',
      perm_geolocation: 'Location', perm_notifications: 'Notifications', perm_pointer_lock: 'Pointer lock',
      perm_clipboard: 'Clipboard', perm_local_fonts: 'Local fonts', perm_popups: 'Pop-ups & redirects',
      perm_scheme_fmt: 'External app ({scheme}:)',
      blockPopupsSetting: 'Block unrequested pop-up windows',
      blockAutoplaySetting: 'Block media autoplay',
      formAutofillSetting: 'Form autofill (addresses & contact profiles)',
      autofillProfilesTitle: 'Saved profiles',
      translateTargetSetting: 'Default translation language',
      translateTargetNote: 'Used when clicking the translate button in the address bar.',
      translateAutoUi: 'Auto (UI language)',
      saveAsPdf: 'Save as PDF…',
      installAsApp: 'Install site as app…',
      takeScreenshot: 'Take screenshot',
      mediaControlsTitle: 'Media controls',
      migrationTitle: 'Import from Chrome / Firefox',
      migrationScan: 'Find profiles',
      defaultBrowserTitle: 'Default browser',
      setDefaultBrowser: 'Set as default',
      isDefaultBrowser: 'Hermes Browser is your default browser.',
      notDefaultBrowser: 'Hermes Browser is not your default browser.',
      httpsFirstSetting: 'HTTPS-First mode (upgrade HTTP to HTTPS)',
      block3pCookiesSetting: 'Block third-party cookies',
      webrtcProtectSetting: 'Protect WebRTC local IP leaks',
      safeBrowsingSetting: 'Safe Browsing (block malware & phishing sites)',
      safeBrowsingListTitle: 'Safe Browsing threat list',
      dohModeSetting: 'DNS-over-HTTPS (requires restart)',
      dohModeNote: 'Encrypts DNS lookups via a trusted resolver.',
      dohOff: 'Off (system DNS)',
      dohCustom: 'Custom URL',
      dohCustomUrlLabel: 'Custom DoH endpoint (https://…)',
      pveHttpsFailTitle: 'HTTPS connection unavailable',
      pveHttpsFailDesc: 'Hermes tried to connect to {host} over HTTPS first, but it did not respond securely.',
      pveHttpsFailTips: ['You can continue over unencrypted HTTP if you trust this site.', 'On public Wi-Fi, avoid entering passwords over HTTP.'],
      pveContinueHttp: 'Continue to HTTP (not secure)',
      pveSbTitle: 'Dangerous site blocked',
      pveSbDesc: 'Safe Browsing flagged {host} as a potential malware or phishing site.',
      pveSbTips: ['Going back is strongly recommended.', 'Only proceed if you are completely certain this site is safe.'],
      pveSbProceed: 'Proceed anyway (unsafe)',
      downloadDirSetting: 'Download folder', downloadAskWhereSetting: 'Ask where to save each file before downloading',
      chooseBtn: 'Choose…', dlPause: 'Pause', dlResume: 'Resume', dlRetry: 'Retry', dlPaused: 'Paused',
      scSavePage: 'Save page', scViewSource: 'View page source', scDevTools: 'Developer Tools', scTabSearch: 'Search open tabs',
      spellCheckSetting: 'Check spelling in text fields', tabSearchPh: 'Search open tabs…',
      duplicateTab: 'Duplicate tab', closeTabsRight: 'Close tabs to the right', closeOtherTabs: 'Close other tabs',
      adblockListsTitle: 'Filter lists', adblockUpdateBtn: 'Update lists', adblockCustomRulesLabel: 'Custom filter rules (ABP / hosts)',
      adblockUpdating: 'Updating lists…', adblockUpdatedFmt: 'Updated {u} list(s), {f} failed',
      siAdblockSite: 'Ad blocker on this site', siAdblockPause: 'Pause', siAdblockResume: 'Resume',
      bsCertificates: 'Certificates', certManagerTitle: 'Certificates', manageBtn: 'Manage',
      siteInfoTitle: 'View site information', siNotSecureLbl: 'Not secure', siCertErrLbl: 'Not secure',
      siSecureTitle: 'Connection is secure', siSecureSub: 'Your information is private when sent to this site.',
      siInsecureTitle: 'Your connection to this site is not secure', siInsecureSub: 'Do not enter sensitive information on this site.',
      siCertErrTitle: 'Certificate is not valid', siCertOverrideTitle: 'Certificate warning bypassed',
      siInternalTitle: 'Hermes Browser page', siInternalSub: 'Built-in browser page.',
      siLocalSub: 'Local page or file.',
      siViewCert: 'View certificate', siCertValid: 'Certificate is valid', siCertInvalid: 'Certificate is invalid',
      siCertLoading: 'Checking certificate…', siRevokeException: 'Revoke exception',
      siPermissions: 'Permissions', siResetPerms: 'Reset permissions', siNoHostPerms: 'Permissions are available on web sites.',
      siSiteSettings: 'Site settings', siManageCerts: 'Manage certificates',
      cvTitle: 'Certificate Viewer', cvTabGeneral: 'General', cvTabDetails: 'Details',
      cvIssuedTo: 'Issued To', cvIssuedBy: 'Issued By', cvValidity: 'Validity Period',
      cvConnection: 'Connection & TLS', cvFingerprints: 'Fingerprints',
      cvCn: 'Common Name (CN)', cvOrg: 'Organization (O)', cvOu: 'Organizational Unit (OU)',
      cvSans: 'Subject Alternative Names', cvIssuedOn: 'Issued On', cvExpiresOn: 'Expires On',
      cvDaysLeft: '{n} days left', cvExpired: 'Expired', cvValid: 'Valid', cvNotYetValid: 'Not yet valid',
      cvProtocol: 'Protocol', cvCipher: 'Cipher Suite', cvPublicKey: 'Public Key',
      cvStatus: 'Verification Status', cvVerified: 'Trusted & valid', cvSelfSigned: 'Self-signed',
      cvSha256: 'SHA-256', cvSha1: 'SHA-1', cvCopy: 'Copy', cvCopied: 'Copied',
      cvHierarchy: 'Certificate Hierarchy', cvFields: 'Certificate Fields', cvFieldValue: 'Field Value',
      cvExport: 'Export…', cvCopyPem: 'Copy PEM', cvExported: 'Certificate exported', cvExportFailed: 'Export failed',
      cvLeafRole: 'Site certificate', cvInterRole: 'Intermediate CA', cvRootRole: 'Root CA',
      cvFieldVersion: 'Version', cvFieldSerial: 'Serial Number', cvFieldIssuer: 'Issuer',
      cvFieldValidity: 'Validity', cvFieldSubject: 'Subject', cvFieldPubKey: 'Subject Public Key Info',
      cvFieldText: 'Decoded Text', cvFieldPem: 'PEM Certificate',
      cmTabSites: 'Sites & Exceptions', cmTabAuthorities: 'Custom Authorities', cmTabSystem: 'System Root CAs',
      cmInspectPh: 'example.com or https://host:8443', cmInspectBtn: 'Inspect', cmInspecting: 'Connecting via TLS…',
      cmExceptionsHead: 'Site certificate exceptions', cmExceptionsEmpty: 'No saved certificate exceptions.',
      cmSessionHead: 'Inspected sites this session', cmSessionEmpty: 'Open an HTTPS site and view its certificate, or inspect a host above.',
      cmAuthoritiesHead: 'Trusted custom certificate authorities',
      cmAuthoritiesNote: 'Imported PEM/CRT/DER certificates are trusted across Hermes Browser for local dev servers and internal networks.',
      cmAuthoritiesEmpty: 'No custom certificate authorities imported.',
      cmImportCa: 'Import CA…', cmImportOk: 'Imported {n} certificate(s).', cmImportFail: 'Could not import certificate file.',
      cmSystemHead: 'System root certificate authorities', cmSystemSearchPh: 'Search root CAs by name, org, or fingerprint…',
      cmSystemEmpty: 'No matching system root certificates.',
      cmView: 'View', cmExport: 'Export', cmDelete: 'Delete', cmRevoke: 'Revoke', cmExpires: 'Expires',
      pveViewCert: 'View certificate', pveProceedUnsafe: 'Proceed to {host} (unsafe)',
      pwEncrypted: 'Passwords are encrypted with GPG + keyring', importCsv: 'Import CSV', pwGenerate: 'Generate', editPassword: 'Edit',
      switchToTab: 'Switch to tab', openLink: 'Open link', searchSuffix: '{engine} Search', editBookmark: 'Edit',
      zoomReset: 'Reset zoom',
      savePasswordPrompt: 'Save the password for {host}?', save: 'Save', neverSave: 'Never',
      savedPasswordsEmpty: 'No saved passwords yet — sign in to a site and Hermes Browser offers to save it.',
      passwordsTitle: 'Password manager', searchPasswords: 'Search passwords', addPassword: 'Add password',
      pwSitePh: 'example.com', pwUserPh: 'Username', pwPassPh: 'Password',
      passwordsNoResults: 'No matching passwords', copyPassword: 'Copy password', copyUsername: 'Copy username',
      showPassword: 'Show password', hidePassword: 'Hide password', openSite: 'Open site', deletePassword: 'Delete password',
      pvConnecting: 'Connecting…', pvRedirecting: 'Redirecting…', pvLoading: 'Loading…', pvFailed: 'Connection failed',
      pveRetry: 'Try again', pveBack: 'Go back', pveSearch: 'Search the web',
      pveProxyOffRetry: 'Turn proxy off & retry', pveProxyOnRetry: 'Turn proxy on & retry',
      pveProxyRetrying: 'Switching proxy & retrying…',
      pveDisableAdblockRetry: 'Disable AdBlock & retry',
      pveCopyUrl: 'Copy URL', pveCopied: 'Copied', pveDetails: 'Technical details',
      pveOfflineTitle: 'No internet connection',
      pveOfflineDesc: 'Your device appears to be offline, so this page could not be reached.',
      pveOfflineTips: ['Check your Wi-Fi or Ethernet cable.', 'Check if your VPN or local routing proxy is running.', 'Try again once you are back online.'],
      pveDnsTitle: "This site can't be found",
      pveDnsDesc: 'The server address for {host} could not be resolved.',
      pveDnsTips: ['Check the spelling of the address.', 'Try searching for the site instead.', 'If this site needs a VPN or proxy, toggle proxy routing below.'],
      pveInvalidTitle: 'Invalid web address',
      pveInvalidDesc: 'The address you entered does not look like a valid website URL.',
      pveInvalidTips: ['Check for typos, missing slashes, or extra characters.', 'Use the button below to search the web instead.'],
      pveProxyTitle: 'Proxy connection failed',
      pveProxyDesc: 'Could not reach {host} through the configured proxy.',
      pveProxyTips: ['Make sure your VPN or upstream proxy is running.', 'You can temporarily turn off Hermes proxy routing and retry.', 'If this is a local site, add it to the direct list in settings.'],
      pveTimeoutTitle: 'Connection timed out',
      pveTimeoutDesc: '{host} took too long to respond.',
      pveTimeoutTips: ['The site may be slow or temporarily unavailable.', 'Check your internet connection or VPN/proxy status.', 'Wait a moment and try again.'],
      pveRefusedTitle: "Can't connect to this site",
      pveRefusedDesc: 'The server at {host} refused or dropped the connection.',
      pveRefusedTips: ['The site may be down or blocking connections right now.', 'Check whether your VPN or proxy routing needs to be toggled.'],
      pveRefusedLocalDesc: 'Nothing is accepting connections at {host}.',
      pveRefusedLocalTips: ['Make sure your local server is running.', 'Check that the port number and protocol (http vs https) are correct.'],
      pveSslTitle: 'Connection is not secure',
      pveSslDesc: 'A secure (SSL/TLS) connection to {host} could not be established.',
      pveSslTips: ['Check that your computer clock and date are accurate.', 'A proxy, firewall, or captive portal may be intercepting the connection.', "The site's certificate may be expired or misconfigured."],
      pveHttpTitle: 'The server returned an error',
      pveHttpDesc: 'The request to {host} failed while communicating with the server.',
      pveHttpTips: ['This is usually a temporary issue on the website itself.', 'Try reloading in a moment.'],
      pveNotFoundTitle: 'Page not found (404)',
      pveNotFoundDesc: '{host} is up and answered, but this address does not exist there.',
      pveNotFoundTips: ['Check the address; it may be incomplete or mistyped.', 'The server itself is reachable — its home page or another address should open.', 'If a program or extension opened this address, it asked for a wrong path.'],
      pveBlockedTitle: 'This page was blocked',
      pveBlockedDesc: 'Loading {host} was blocked by Hermes AdBlock or a content filter.',
      pveBlockedTips: ['Disable AdBlock temporarily to open this page if you trust it.'],
      pveCrashedTitle: 'This tab crashed',
      pveCrashedDesc: 'Something went wrong while displaying this page.',
      pveCrashedTips: ['Reload the tab to restore it.', 'If it keeps happening, close other heavy tabs to free memory.'],
      pveGenericTitle: "This page couldn't be loaded",
      pveGenericDesc: 'Something prevented {host} from opening properly.',
      pveGenericTips: ['Check the address and your internet connection.', 'Try reloading the page or toggling the proxy.'],
      bookmarksEmpty: 'No bookmarks yet — open a page and press the star to save it here.',
      historyTitle: 'History', reopenClosedTab: 'Reopen closed tab',
      searchHistory: 'Search history', historyNoResults: 'No results found', today: 'Today', yesterday: 'Yesterday',
      historyRail: 'Browser history', deleteBrowsingData: 'Delete browsing data', clearHistory: 'Delete all history',
      clearHistoryConfirm: 'Delete all browsing history?', selectedCount: '{n} selected', selectPage: 'Select this page', moreOptions: 'More', removeFromHistory: 'Remove from history',
      historyEmpty: 'No history yet.',
      askAnything: 'Ask anything…', queueMessage: 'Queue a message…', steerReply: 'Steer the current reply…',
      steerQueued: '⏩ Steer queued for the active turn: {text}',
      procTitle: 'Running terminals & queue', procChatTitle: 'Running terminals in this chat', procProcs: 'Running terminals', procQueue: 'Queue',
      procNone: 'No terminals running', procQueueEmpty: 'Queue is empty', procCurrent: 'This chat',
      procTerminal: 'Terminal', procLoading: 'Loading…', procNoOutput: 'No output yet',
      attachImages: 'Attach images', project: 'Project', noProject: 'No Project', model: 'Model', searchModels: 'Search models…', recentModels: 'Recently used', allModels: 'Other models', reasoning: 'Reasoning effort', effortFailed: 'Could not change reasoning effort: ', send: 'Send', done: 'Done', branch: 'Branch', branchFailed: 'Could not switch branch: ',
      webPreview: 'Hermes Browser',
      filesTab: 'Files', filesBack: 'Back', filesUp: 'Up one folder', filesEmpty: 'This folder is empty',
      filesError: 'Could not read this folder', fileUnreadable: 'Not a text file or too large',
      filesNoPreview: 'No preview for this file type', filesAudioError: 'Could not play this audio',
      filesVideoError: 'Could not play this video in this browser', filesPreparingVideo: 'Preparing video…',
      pip: 'Picture in picture',
      pipPlaying: 'Playing in picture in picture',
      pipBackToTab: 'Back to tab',
      filesArchiveCount: '{n} entries in the archive', filesHtmlView: 'View', filesHtmlCode: 'Code',
      filesTruncated: 'Showing the first {n} entries', filesHidden: 'Show hidden files', filesBroken: 'Broken link',
      filesViewDetails: 'Details', filesViewThumbs: 'Thumbnails', filesViewColumns: 'Columns',
      filesName: 'Name', filesSize: 'Size', filesModified: 'Modified',
      changesTab: 'Changes', changesView: 'File', changesDiff: 'Changes',
      changesEmpty: 'No uncommitted changes', changesFailed: 'Could not read changes',
      changesFilterPh: 'Filter files…', changesFilesCount: '{n} files',
      changesNewFile: 'New', changesModified: 'Modified',
      changesSelectPrompt: 'Select a file to inspect its changes',
      changesRefresh: 'Refresh', changesOpenFile: 'Open in Files',
      changesCopyPath: 'Copy path', changesNoMatch: 'No matching files',
      searchChats: 'Search chats', searchPlaceholder: 'Search all messages…',
      searchHint: 'Type to search every chat, archived included', searchEmpty: 'No matches',
      searchArchived: 'Archived', searchYou: 'You', searchAssistant: 'Assistant',
      voice: 'Voice command', voiceStop: 'Stop recording (click)', voiceBusy: 'Transcribing…',
      voiceRecording: 'Recording… click or press Space to send, or say «دستور تمام» / «تمام هرمس»',
      voiceRecordingShortcut: 'Recording… press the shortcut again (or click) to stop',
      voiceFailed: 'Voice transcription failed: ', voiceEmpty: 'Could not hear anything',
      font: 'Persian font', latinFont: 'English font', codeFont: 'Code font', fontSize: 'Font size', zoom: 'Zoom', zoomOut: 'Zoom out', zoomIn: 'Zoom in', theme: 'Theme', light: 'Light', dark: 'Dark', systemTheme: 'System (auto)', toggleTheme: 'Toggle theme', themePaper: 'Book paper', themeRose: 'Rose', themeOcean: 'Ocean', themeMidnight: 'Midnight', themeForest: 'Forest', themeNord: 'Nord', themeAmethyst: 'Amethyst', themeSunset: 'Sunset', themeSolarizedLight: 'Solarized Light', themeSolarizedDark: 'Solarized Dark', themeGruvboxLight: 'Gruvbox Light', themeGruvboxDark: 'Gruvbox Dark', themeCatppuccinLatte: 'Catppuccin Latte', themeCatppuccinMocha: 'Catppuccin Mocha', themeDracula: 'Dracula', themeTokyoNight: 'Tokyo Night', themeOneDark: 'One Dark', themeEverforest: 'Everforest', language: 'Language',
      bsAppearance: 'Appearance', ntCustomize: 'Customize', ntCustomizeTitle: 'Customize New Tab', ntSearchPh: 'Search the web or enter URL…', ntMostVisited: 'Most visited',
      ntGreetingMorning: 'Good morning', ntGreetingAfternoon: 'Good afternoon', ntGreetingEvening: 'Good evening', ntGreetingNight: 'Quiet night',
      ntThemeAuto: 'Match app', ntChromeStyle: 'Tab bar style', ntChromeClassic: 'Classic', ntChromeFloating: 'Floating', ntChromeCompact: 'Compact',
      ntWallpapers: 'Wallpaper', ntWallNone: 'None', ntWallCustom: 'Custom', ntWallPick: 'Custom…', ntWallClear: 'None', ntWallBlur: 'Blur', ntWallDim: 'Dim',
      ntLayoutSection: 'Content', ntShowClock: 'Clock & date', ntShowSearch: 'Search bar', ntShowTopSites: 'Most visited', ntShowBookmarks: 'Bookmarks',
      ntCardStyle: 'Bookmark style', ntCardsPreview: 'Preview cards', ntCardsCompact: 'Compact tiles', ntAllAppearance: 'All browser appearance settings',
      ntWallDamavand: 'Damavand dusk', ntWallAurora: 'Polar aurora', ntWallDunes: 'Golden dunes', ntWallHorizon: 'Ocean horizon',
      ntWallGirih: 'Azure girih', ntWallMist: 'Morning mist', ntWallCosmos: 'Deep cosmos', ntWallArches: 'Minimal arches',
      ntWallIndigo: 'Indigo silk', ntWallEmerald: 'Emerald glass', ntWallPeach: 'Peach dusk', ntWallFrost: 'Nordic frost',
      bsDashboard: 'Dashboard', dashboardTabTitle: 'Dashboard',
      dashEnableTitle: 'Replace New Tab with Dashboard',
      dashEnableNote: 'When enabled, opening a new tab shows your AI-generated HTML dashboard instead of the default New Tab page.',
      dashPromptTitle: 'Dashboard prompt',
      dashPromptNote: 'Write whatever you want on your New Tab. Hermes automatically adds the active browser theme, wallpaper, responsive viewport rules, refresh cadence, and live CSS variable contract so you never have to repeat them.',
      dashPromptPh: 'e.g. Fetch top AI & tech news, Tehran weather, USD/EUR/gold rates, and my latest unread messages. Show a clean card layout with clickable links.',
      dashExamplesLabel: 'Examples:', dashExampleNews: 'News & Weather', dashExampleWork: 'Daily Work Hub',
      dashScheduleTitle: 'Refresh schedule', dashIntervalLabel: 'Update every', dashHoursUnit: 'hours',
      dashSaveBtn: 'Save', dashSaveGenBtn: 'Save & Generate Now', dashSaved: 'Saved',
      dashStatusTitle: 'Status', dashRefreshNow: 'Refresh now', dashCancel: 'Cancel', dashOpenNewTab: 'Open New Tab',
      dashStatusIdle: 'Idle', dashStatusReady: 'Ready', dashStatusRunning: 'Updating…', dashStatusError: 'Error',
      dashLastUpdated: 'Last updated:', dashNextUpdate: 'Next update:', dashDuration: 'Duration:', dashNever: 'Never',
      dashAutoContextTitle: 'Preview auto-injected context (theme, wallpaper, CSS rules)',
      dashEmptyTitle: 'Hermes Dashboard',
      dashEmptyNoPrompt: 'Write a dashboard prompt in settings to generate your personalized New Tab page.',
      dashEmptyReady: 'Your prompt is ready. Click Refresh now to let Hermes build your dashboard.',
      dashEmptyRunning: 'Hermes is gathering data and building your dashboard HTML…',
      dashConfigureBtn: 'Configure Dashboard', dashDrawerTitle: 'Dashboard', dashDrawerBtn: 'Configure Dashboard…',
      dashUpdatedAgo: 'Updated', dashJustNow: 'just now', dashMinAgo: 'm ago', dashHrAgo: 'h ago', dashDayAgo: 'd ago',
      widthLabel: 'Text width', widthComfortable: 'Comfortable', widthWide: 'Wide', widthFull: 'Full',
      autoCollapse: 'Auto-collapse thinking', steerSetting: 'Send immediately while replying (steer)',
      dotRingSetting: 'Ring around chat dots', showProviderSetting: 'Show provider name next to the model', hoverTimesSetting: 'Show chat times only on hover', dotModeSetting: 'Chat dots', dotModeColor: 'Coloured', dotModeMono: 'One colour', dotModeWorkColor: 'Coloured, working only', dotModeWorkMono: 'One colour, working only', dotModeOff: 'Off', resumeLastSetting: 'Reopen the last chat on launch', savedSessionSetting: 'Restore Hermes Browser tabs from the last session',
      spellCheckSetting: 'Check spelling in text fields',
      memorySaverSetting: 'Memory Saver (sleep inactive tabs)',
      memorySaverMinutes: 'Sleep tabs after inactivity',
      memorySaverExclude: 'Keep these sites active (comma-separated domains)',
      sleepTab: 'Sleep tab',
      sleepingTabTitle: 'Sleeping — click to wake',
      customSearchTitle: 'Custom search engines & shortcuts',
      customSearchHint: 'Type a shortcut + space in the address bar (e.g. gh hermes or @wiki rust).',
      cseNamePh: 'Name', cseKwPh: 'Keyword', addBtn: 'Add',
      readerModeTitle: 'Reader mode (Alt+R)',
      translatePageTitle: 'Translate page',
      readerMode: 'Reader mode',
      translatePage: 'Translate page',
      effect: 'Background effect', effectNone: 'Off', effectSnow: 'Snow', effectGalaxy: 'Galaxy', effectRain: 'Rain', effectFireflies: 'Fireflies', effectAquarium: 'Aquarium', effectMusic: 'Music waves', effectMusicWater: 'Music waves on water', effectTide: 'Tide', effectPour: 'Pouring water', effectWater: 'Full water', waterColor: 'Water colour', waterReset: 'Default', sideTex: 'Sidebar material', sideTexNone: 'Plain', sideTexMetal: 'Brushed metal', sideTexPaper: 'Paper', sideTexFabric: 'Fabric', sideTexStone: 'Marble', sideTexWood: 'Wood', sideTexLeather: 'Leather', sideTexGlass: 'Glass', sideTexVelvet: 'Velvet', titlePos: 'Header title', titlePosStart: 'Beside the icon', titlePosCenter: 'Centered', titlePosOff: 'None', titleLogo: 'Logo in the header', titleText: 'Title text', titleTextPh: 'Default', bgTitle: 'Background image', bgPick: 'Choose image…', bgClear: 'Remove', bgOpacity: 'Image opacity', bgScope: 'Image coverage', bgScopeChat: 'Chat only', bgScopeSide: 'Chat and chat list', bgScopeWindow: 'Whole window (with header)', accentColor: 'Accent color', accentReset: 'Theme default', accentCustom: 'Custom colour', secAppearance: 'Appearance', secLanguage: 'Language & greeting', secChatList: 'Chat list', secBehaviour: 'Behaviour', searchEngine: 'Default search engine', secColors: 'Colours',
      grpThemeType: 'Theme & typography', grpHeaderSide: 'Header & sidebar', grpBgEffects: 'Background & effects', grpAccents: 'Theme accents', grpChatColors: 'Chat topic colours', grpProjects: 'Projects', grpIndicators: 'Indicators & display', grpStartup: 'Startup & session', grpChatSearch: 'Chat & search', grpVoiceAudio: 'Voice & audio', grpFolders: 'Indexed folders', grpShortcuts: 'Global shortcuts', grpProxyRouting: 'Routing & proxy',
      turboSetting: 'Turbo mode (auto-approve without asking)',
      wakeSetting: 'Listen for «Hey Hermes» / «هی هرمس» (offline)',
      wakeHint: 'Fully offline: the microphone stays on and speech is transcribed on this laptop only — nothing is sent or stored. Every nearby utterance costs a brief CPU burst (battery). Anyone near the laptop can open the window and start recording by saying the phrase; say «دستور تمام» or «تمام هرمس» to end a recording and send it; turn this off to stop listening.',
      voiceWake: 'Voice command — «Hey Hermes» offline listening is on',
      voiceWakeLight: 'Voice command — light wake listening is on',
      wakeEngineSetting: 'Wake-word engine',
      wakeEngineHermes: 'Hermes — «Hey Hermes» (TinyASR)',
      wakeEngineLight: 'Light — openWakeWord (fixed English phrase)',
      wakeModelSetting: 'Light wake phrase',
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
      secProxy: 'Proxy', proxyOn: 'Proxy on', proxyUpstream: 'Upstream proxy', proxyIran: 'Iranian sites direct', proxyDirect: 'Direct sites (one per line)',
      proxyHint: 'What is neither Iranian nor in your direct list leaves through the upstream proxy; empty upstream = everything direct. One rule per line: a domain (example.com), a full:/domain:/geosite: rule, or an IP range (1.2.3.0/24). Covers the in-app browser and the model (LLM) traffic.',
      grpSsh: 'SSH servers', sshNone: 'No server (direct)', sshHint: 'Pick a server to bring up an SSH tunnel automatically and point the upstream proxy at it; Iranian sites stay direct.', sshActive: 'Active tunnel:', sshNoHosts: 'No SSH hosts found in ~/.ssh/config',
      grpHermesBrowser: 'Hermes Browser', pvAccelSetting: 'Hardware acceleration for pages',
      colorTopic: 'Topic words',
      reviewTitle: 'Self-improvement review', note: 'Note', loadingModels: 'Loading models…', queued: 'Queued · {n}',
      remove: 'Remove', removeFromQueue: 'Remove from queue', noProjectLower: 'No project', archive: 'Archive', unarchive: 'Unarchive',
      renameChat: 'Rename', moveToProject: 'Move to project…', deleteChat: 'Delete chat…', deleteTitle: 'Delete this conversation?',
      deleteBody: 'This permanently removes the chat and its messages on this machine.', cancel: 'Cancel', delete: 'Delete',
      searchProjects: 'Search projects', chooseFolder: 'Choose a folder…', projectName: 'Project name', create: 'Create',
      question: 'Question', skip: 'Skip', typeAnswer: 'Type your answer…', otherAnswer: 'Other answer…', newChatTitle: 'New chat',
      sudoTitle: 'Enter your sudo password', sudoCommand: 'Command: {cmd}', sudoPlaceholder: 'Password',
      notifyApproval: 'Approval needed', notifyQuestion: 'You have a question', notifyReady: 'Answer is ready',
      attentionApproval: 'Needs approval', attentionQuestion: 'Needs answer',
      exited: 'Hermes process exited', couldNotUpdateArchive: 'Could not update archive state', couldNotRenameChat: 'Could not rename chat',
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
      grpAddTo: 'Add to group', grpNew: 'New group', grpRemove: 'Remove from group', grpUngroupAll: 'Ungroup all',
      grpCloseGroup: 'Close group', grpNewTabIn: 'New tab in group', grpCollapse: 'Collapse group', grpExpand: 'Expand group',
      grpHibernate: 'Hibernate group', grpNamePh: 'Group name', grpUnnamed: 'Unnamed group',
      grpColorGrey: 'Grey', grpColorBlue: 'Blue', grpColorRed: 'Red', grpColorYellow: 'Yellow',
      grpColorGreen: 'Green', grpColorPink: 'Pink', grpColorPurple: 'Purple', grpColorCyan: 'Cyan',
      hibBtnTitle: 'Hibernated groups', hibGroups: 'Hibernated groups', hibSummary: '{g} groups · {t} tabs', hibEmpty: 'No hibernated groups',
      hibRestore: 'Restore', hibDelete: 'Delete hibernated group', hibHibernateAll: 'Hibernate all open groups',
      grpTabsCount: '{n} tabs', timeNow: 'just now', timeMin: '{n} min ago', timeHour: '{n} h ago', timeYesterday: 'yesterday',
    },
    fa: {
      appTitle: 'هرمس لایت',
      toggleSidebar: 'نمایش/پنهان سایدبار', floatSidebar: 'سایدبار شناور', minimize: 'کوچک کردن', maximize: 'بزرگ کردن', restore: 'بازگردانی', close: 'بستن',
      newConversation: 'گفتگوی جدید', projects: 'پروژه‌ها', newProject: 'پروژهٔ جدید', conversations: 'گفتگوها',
      showArchived: 'نمایش آرشیو‌شده‌ها', groupByProject: 'گروه‌بندی بر اساس پروژه', settings: 'تنظیمات', resizeSidebar: 'برای تغییر اندازهٔ سایدبار بکشید',
      greetingHello: 'سلام!', greetingName: 'سلام {name}، امروز چی بسازیم؟',
      nameLabel: 'نام در سلام', namePh: 'خالی بگذارید تا فقط «سلام!» باشد',
      closePreview: 'بستن مرورگر هرمس', undock: 'باز کردن مرورگر در پنجرهٔ جدا', dockBack: 'بازگرداندن مرورگر به پنجرهٔ هرمس', mergeWindowBack: 'ادغام پنجره در پنجرهٔ اصلی', newWindow: 'پنجرهٔ جدید', detachTab: 'انتقال زبانه به پنجرهٔ جدید', moveTabToWindow: 'انتقال زبانه به پنجره', moveTabToMainWindow: 'انتقال به پنجرهٔ اصلی', moveTabToNamedWindow: 'انتقال به {name}', mainWindowName: 'پنجرهٔ اصلی', windowNumberName: 'پنجرهٔ {n}', detachDropHint: 'باز کردن در پنجرهٔ جدید', newTab: 'زبانهٔ جدید', newPrivateTab: 'زبانهٔ ناشناس جدید', privateTab: 'ناشناس', reloadTab: 'بارگذاری مجدد', tabsSheet: 'زبانه‌ها', closeTab: 'بستن زبانه', pasteGo: 'چسباندن و رفتن',
      ctxUndo: 'واگرد', ctxRedo: 'از نو', ctxCut: 'برش', ctxCopy: 'کپی', ctxPaste: 'چسباندن', ctxDelete: 'حذف', ctxSelectAll: 'انتخاب همه',
      fillWindow: 'گرفتن تمام پنجره', restorePane: 'بازگشت به پنل کنار', fullscreen: 'تمام صفحه',
      bookmark: 'بوکمارک', bookmarkRemove: 'حذف بوکمارک', bookmarksTitle: 'بوکمارک‌ها',
      pinTab: 'سنجاق کردن زبانه', unpinTab: 'برداشتن سنجاق', verticalTabs: 'زبانه‌های عمودی', savedPasswords: 'رمزهای ذخیره‌شده',
      tabsTitle: 'زبانه‌ها', vtabActions: 'گزینه‌های زبانه‌ها', vtabCollapse: 'جمع کردن پنل زبانه‌ها', vtabExpand: 'ثابت نگه داشتن پنل زبانه‌ها',
      vtabTurnOn: 'فعال کردن زبانه‌های عمودی', vtabTurnOff: 'خاموش کردن زبانه‌های عمودی',
      vtabAutoExpand: 'باز شدن خودکار زبانه‌های عمودی جمع‌شده با ماوس', vtabResize: 'تغییر عرض پنل زبانه‌ها',
      forwardTab: 'جلو', stopLoading: 'توقف بارگذاری', printPage: 'چاپ / ذخیره PDF',
      downloadsTitle: 'دانلودها', downloadsEmpty: 'هنوز دانلودی ندارید.', clearDownloads: 'پاک کردن پایان‌یافته‌ها',
      dlSearchPh: 'جستجو در تاریخچهٔ دانلود', dlClearAll: 'پاک کردن همه', dlCopyLink: 'کپی پیوند', dlNoMatch: 'دانلودی با این عبارت پیدا نشد',
      dlActive: 'در حال دانلود…', dlDone: 'تکمیل شد', dlFailed: 'ناموفق', dlCancelled: 'لغو شد',
      dlOpen: 'باز کردن', dlShowFolder: 'باز کردن پوشه', dlCancel: 'لغو', dlRemove: 'حذف',
      findPlaceholder: 'جستجو در صفحه…', findPrev: 'مورد قبلی', findNext: 'مورد بعدی', findNoMatches: 'موردی نیست',
      findInPage: 'جستجو در صفحه', browserMenu: 'منوی مرورگر',
      browserSettings: 'تنظیمات مرورگر', aboutBrowser: 'دربارهٔ مرورگر هرمس',
      aboutTagline: 'مرورگر دسکتاپ سریع، خصوصی و یکپارچه با هوش مصنوعی هرمس بر پایهٔ Qt WebEngine (Chromium).',
      containers: 'کانتینرها', containerNew: 'کانتینر جدید', containerAdd: '+ کانتینر جدید',
      containerNamePh: 'نام کانتینر', containerColor: 'رنگ',
      containerNote: 'هر کانتینر کوکی‌ها، ورودها و حافظهٔ سایت‌های خودش را جدا نگه می‌دارد؛ برای چند حساب هم‌زمان در یک سایت.',
      containerEdit: 'تغییر نام', containerDelete: 'حذف',
      containerDeleteConfirm: 'کانتینر «{name}» حذف شود؟ کوکی‌ها، ورودها و داده‌هایش پاک می‌شوند و زبانه‌های بازش بسته می‌شوند.',
      containerNone: 'بدون کانتینر', containerEmpty: 'هنوز کانتینری نساخته‌اید.',
      containerNewTabIn: 'زبانهٔ جدید در «{name}»', containerMoveTo: 'انتقال به کانتینر',
      containerMove: 'انتقال به «{name}»', containerManage: 'مدیریت کانتینرها…',
      containerActiveLbl: 'کانتینر فعال', containerMoveLbl: 'انتقال این زبانه به',
      containerTabsCount: '{n} زبانهٔ باز',
      containerErr_empty: 'نام کانتینر را بنویسید.', containerErr_duplicate: 'این نام قبلاً استفاده شده.',
      containerErr_too_long: 'نام کوتاه‌تر بنویس (حداکثر ۴۰ نویسه).', containerErr_too_many: 'تعداد کانتینرها به سقف رسیده.',
      containerErr_default: 'ذخیره نشد.',
      sessionsTitle: 'سشن‌ها', sessionAll: 'همه', allSessionsBtn: 'همهٔ سشن‌ها', sessionDefault: 'پیش‌فرض', sessionAdd: 'سشن جدید',
      sessionNamePh: 'مثلاً: شبکه‌ی اجتماعی، هوش مصنوعی، خرید دوربین…', sessionCreate: 'ساختن',
      sessionEdit: 'ویرایش سشن', sessionDelete: 'حذف سشن',
      sessionDeleteConfirm: 'سشن «{name}» ({n} زبانه) حذف شود؟',
      sessionDeleteWarn: 'در سشن «{name}» تعداد {n} زبانهٔ باز (به‌جز تب جدید) وجود دارد. می‌خواهید آن‌ها را به سشن دیگری منتقل کنید؟',
      sessionMoveToLabel: 'انتقال زبانه‌ها به:', sessionMoveAndDelete: 'انتقال زبانه‌ها و حذف',
      sessionDeleteCloseTabs: 'حذف همراه با زبانه‌ها',
      sessionSettingsNote: 'زبانه‌های باز را در فضاهای کاری جداگانه دسته‌بندی کنید. سشن پیش‌فرض قابل حذف نیست.',
      sessionAddBtn: '+ سشن جدید', sessionActiveBadge: 'فعال', sessionDefaultBadge: 'پیش‌فرض', sessionSwitchBtn: 'انتخاب',
      sessionMoveTo: 'انتقال به سشن', sessionSummary: '{s} سشن · {t} زبانه',
      sessionProjectLink: 'پروژه', sessionCreateForProject: 'ساخت سشن برای پروژهٔ «{name}»',
      autoProjectSession: 'تغییر خودکار سشن مرورگر با تغییر پروژه در هرمس',
      autoProjectSessionNote: 'با تغییر پروژه در هرمس، سشن مرتبط با آن پروژه به‌طور خودکار در مرورگر فعال می‌شود.',
      scSessions: 'فهرست سشن‌ها', scSwitchSession: 'سشن قبلی / بعدی',
      sessionErr_empty: 'نام سشن را بنویسید.', sessionErr_duplicate: 'این نام سشن قبلاً استفاده شده.',
      sessionErr_too_long: 'نام کوتاه‌تر بنویس (حداکثر ۴۰ نویسه).', sessionErr_too_many: 'تعداد سشن‌ها به سقف رسیده.',
      sessionErr_default_session: 'سشن پیش‌فرض قابل حذف نیست.',
      sessionErr_invalid_target: 'سشن مقصد معتبر نیست.',
      sessionErr_last_session: 'آخرین سشن قابل حذف نیست.', sessionErr_default: 'سشن ذخیره نشد.',
      bsGeneral: 'عمومی', bsReading: 'خواندن و نمایش', bsPrivacy: 'حریم خصوصی و امنیت', bsScripts: 'اسکریپت و استایل', bsShortcuts: 'میان‌برها',
      bsVault: 'گاوصندوق', vaultManagerTitle: 'مدیر رمز عبور', vaultNotesTitle: 'یادداشت و یادگیری',
      vaultEnabledSetting: 'استفاده از گاوصندوق امن به عنوان مدیر رمز عبور',
      vaultEnabledNote: 'وقتی روشن است، پرکردن خودکار ورودهای داخلی هرمس خاموش می‌شود و رمزها فقط از گاوصندوق (کلیک روی آیکون سپر) پر می‌شوند. خاموش = همان رفتار فعلی.',
      vaultNotesSetting: 'ذخیرهٔ یادداشت از انتخاب متن و چت‌ها',
      vaultNotesNote: 'انتخاب متن در صفحه ← قرص «ذخیره در گاوصندوق»؛ روی هر جواب چت دکمهٔ سپر؛ در منوی راست‌کلیک چت «ذخیرهٔ چت در گاوصندوق».',
      vaultStatusLabel: 'وضعیت', vaultStatusOk: 'متصل — قفل باز است', vaultStatusLocked: 'قفل است', vaultStatusDown: 'در حال اجرا نیست',
      vaultStatusMissing: 'این نسخه پل مرورگر را ندارد', vaultStatusOff: 'خاموش',
      vaultPortLabel: 'پورت', vaultPortAuto: 'خودکار', vaultOpenApp: 'برنامهٔ گاوصندوق',
      vaultNoteTitle: 'ذخیره در گاوصندوق', vaultNoteHint: 'متن انتخاب‌شده به صورت یادداشت در گاوصندوق ذخیره می‌شود.',
      vaultNoteBodyLabel: 'متن یادداشت', vaultNoteTitleLabel: 'عنوان', vaultNoteFolderLabel: 'پوشه',
      vaultNoteOtherFolder: '＋ پوشهٔ دیگر…', vaultNoteLearning: 'افزودن به یادگیری',
      vaultNoteLearningHint: 'چرخهٔ مرور فاصله‌دار: ۱، ۲، ۴، ۸، ۱۶ و ۳۲ روز',
      vaultNoteSave: 'ذخیره', vaultNoteCancel: 'انصراف', vaultFolderPickTitle: 'انتخاب پوشه',
      vaultFolderSearchPh: 'جست‌وجوی پوشه…', vaultFolderPickBtn: 'انتخاب',
      vaultNoteSaved: 'در گاوصندوق ذخیره شد: {path}', vaultNoteSavedLearning: 'در چرخهٔ یادگیری ثبت شد',
      vaultNoteFailed: 'ذخیره در گاوصندوق ناموفق بود: ', vaultErrDown: 'گاوصندوق در حال اجرا نیست.',
      vaultErrLocked: 'گاوصندوق قفل است؛ در برنامه بازش کن.', vaultErrMissing: 'این نسخهٔ گاوصندوق پل مرورگر را ندارد؛ برنامه را به‌روز کن.',
      vaultSaveChat: 'ذخیرهٔ چت در گاوصندوق', vaultSaveMsg: 'ذخیره در گاوصندوق',
      vaultManagerActiveHint: 'مدیر رمز داخلی هرمس خاموش است؛ رمزها از گاوصندوق پر می‌شوند.',
      vaultSyncTitle: 'همگام‌سازی خودکار', vaultSyncBrowser: 'تاریخچه و بوک‌مارک‌های مرورگر', vaultSyncChats: 'گفتگوهای هرمس',
      vaultSyncInterval: 'بازهٔ همگام‌سازی', vaultSyncMin15: 'هر ۱۵ دقیقه', vaultSyncMin30: 'هر ۳۰ دقیقه',
      vaultSyncHour1: 'هر ساعت', vaultSyncHour3: 'هر ۳ ساعت', vaultSyncHour6: 'هر ۶ ساعت',
      vaultSyncHour12: 'هر ۱۲ ساعت', vaultSyncDaily: 'روزانه',
      vaultSyncTrigger: 'همگام‌سازی خود گاوصندوق هم بعد از هر ارسال انجام شود',
      vaultSyncTriggerNote: 'خاموش = فقط نوشتن در گاوصندوق؛ دفعهٔ بعد که گاوصندوق سینک کرد به دستگاه‌های دیگر می‌رسد.',
      vaultSyncThinking: 'ثبت thinking در گفتگوها',
      vaultSyncThinkingNote: 'پیش‌فرض خاموش است: فقط پیام‌های تو و جواب‌های دستیار نوشته می‌شود. روشن = متن استدلال مدل هم نوشته و همگام می‌شود.',
      vaultSyncLast: 'آخرین همگام‌سازی', vaultSyncNowLabel: 'همین حالا', vaultSyncNow: 'اکنون همگام‌سازی کن',
      vaultSyncNever: 'هنوز انجام نشده', vaultSyncRunning: 'در حال همگام‌سازی…',
      vaultSyncSummary: '{b} بوک‌مارک، {h} بازدید، {c} گفتگو',
      vaultSyncPulledSummary: '↓ {b} بوک‌مارک، {h} بازدید، {c} گفتگو',
      vaultSyncAgoMin: '{n} دقیقه پیش', vaultSyncAgoHour: '{n} ساعت پیش', vaultSyncAgoDay: '{n} روز پیش',
      vaultSyncDown: 'گاوصندوق در حال اجرا نیست', vaultSyncLocked: 'گاوصندوق قفل است',
      vaultSyncMissing: 'این نسخهٔ گاوصندوق این قابلیت را ندارد',
      webPersianFontSetting: 'اعمال فونت فارسی روی وب‌سایت‌ها', webPersianFontNote: 'فونت فارسی شما را روی سایت‌ها اعمال می‌کند و فونت کدها و آیکون‌ها را دست‌نخورده نگه می‌دارد.',
      webForceDarkSetting: 'حالت تیرهٔ اجباری روی سایت‌های روشن', webForceDarkNote: 'فیلتر هوشمند که رنگ عکس‌ها و ویدیوها را طبیعی نگه می‌دارد.',
      openBtn: 'باز کردن', usHint: 'استایل‌های CSS و اسکریپت‌های JS دلخواه برای تزریق روی سایت‌های مشخص.',
      usAdd: '+ افزودن قانون', usNamePh: 'نام قانون', usMatchPh: '*.example.com یا *', usEmpty: 'هنوز هیچ اسکریپت یا استایلی ثبت نشده است.',
      muteTab: 'بی‌صدا کردن تب', unmuteTab: 'پخش صدای تب', tabPlayingAudio: 'در حال پخش صدا — کلیک برای بی‌صدا کردن', tabMuted: 'بی‌صدا — کلیک برای پخش صدا',
      scFocusAddr: 'فوکوس روی نوار آدرس', scHardReload: 'بارگذاری کامل', scSwitchTab: 'جابه‌جایی بین تب‌ها', scBackFwd: 'عقب / جلو', scLauncher: 'لانچر (جستجوی تب‌ها)',
      launcherSwitchTab: 'رفتن به تب باز', launcherTabBadge: 'تب',
      aboutEngine: 'موتور رندر', aboutToolkit: 'چارچوب رابط', aboutAdblock: 'مسدودکننده تبلیغات', aboutVault: 'گاوصندوق رمزها',
      aboutDb: 'پایگاه‌داده محلی', aboutProxy: 'پروکسی محلی', aboutScripts: 'اسکریپت و استایل', aboutFeatures: 'امکانات داخلی',
      aboutEncrypted: 'GPG + Keyring (رمزنگاری‌شده)', aboutPlain: 'متن ساده', aboutOn: 'فعال', aboutOff: 'خاموش',
      adblockTitle: 'مسدودکننده تبلیغات', adblockOn: 'مسدودکننده تبلیغات: روشن', adblockOff: 'مسدودکننده تبلیغات: خاموش', adblockSetting: 'مسدود کردن تبلیغات و ردیاب‌ها در مرورگر هرمس',
      bmbarSetting: 'نمایش نوار بوکمارک', bookmarksBar: 'نوار', addBookmark: '+ افزودن', importBookmarks: 'وارد کردن', exportBookmarks: 'خروجی',
      statusBarSetting: 'نمایش نوار وضعیت', statusBar: 'نوار وضعیت', hideStatusBar: 'مخفی کردن نوار وضعیت',
      splitViewTitle: 'نمای تقسیم‌شده', splitSeparate: 'جدا کردن نمای تقسیم‌شده', splitCloseOther: 'بستن نمای دیگر',
      splitReverse: 'جابه‌جایی جای نماها', splitStacked: 'تغییر به نمای بالا و پایین', splitSideBySide: 'تغییر به نمای کنار هم',
      splitAddTab: 'افزودن زبانه به نمای تقسیم‌شدهٔ جدید', splitNewWithCurrent: 'نمای تقسیم‌شدهٔ جدید با زبانهٔ فعلی',
      splitNoTabs: 'زبانهٔ دیگری در دسترس نیست', splitPickerTitle: 'یک زبانه برای تقسیم انتخاب کنید',
      splitPickerSearch: 'جستجوی زبانه‌ها…',
      splitDragSetting: 'اجازهٔ کشیدن زبانه به لبه‌های چپ، راست یا پایین پنجره برای نمای تقسیم‌شده',
      sbSecure: 'اتصال امن (HTTPS)', sbNotSecure: 'اتصال ناامن (HTTP)', sbPrivate: 'تب ناشناس', sbInternal: 'صفحهٔ داخلی مرورگر هرمس',
      sbProxyOn: 'پروکسی: روشن', sbProxyOff: 'پروکسی: خاموش', sbProxyLbl: 'پروکسی',
      bsIdentity: 'هویت و موقعیت',
      idLead: 'موقعیت، تایم‌زون، مرورگر و سیستم‌عاملی که سایت‌ها می‌بینند را تغییر بده. با خاموش بودن کلید زیر، همه چیز واقعی می‌ماند.',
      idEnable: 'جعل هویت (Fingerprint)', idEnableNote: 'تایم‌زون، موقعیت، مرورگر/سیستم‌عامل و MAC تصادفی',
      idScopeOnly: 'فقط برای سایت‌هایی که از پراکسی رد می‌شوند', idScopeNote: 'اگر تیک برداشته شود، روی همهٔ سایت‌ها اعمال می‌شود',
      idTimeSection: 'زمان و موقعیت', idTz: 'تایم‌زون', idTzReal: 'زمان واقعی سیستم',
      idLat: 'عرض جغرافیایی (lat)', idLon: 'طول جغرافیایی (long)',
      idLocNote: 'موقعیت مکانی که سایت از navigator.geolocation می‌بیند؛ دستی lat و long را وارد کن.',
      idBrowserSection: 'مرورگر و سیستم‌عامل', idBrowser: 'مرورگر', idOs: 'سیستم‌عامل',
      idNetSection: 'آدرس شبکه', idMac: 'MAC تصادفی برای هر سایت',
      idMacNote: 'سایت‌ها با جاوااسکریپت MAC واقعی را نمی‌بینند؛ این یک MAC تصادفی ساختگی است که در همین پنل نشان داده می‌شود.',
      idMacVal: 'MAC این سایت (ساختگی)',
      sbIpProxy: 'IP دیده‌شده توسط سایت (از پراکسی)', sbIpDirect: 'IP دیده‌شده توسط سایت (مستقیم)', sbIpNone: 'IP دیده‌شده توسط سایت',
      sbBlocked: 'تبلیغات و ردیاب‌های مسدودشده', sbForceDark: 'حالت تاریک اجباری روی سایت‌ها', sbPersianFont: 'فونت فارسی روی سایت‌ها',
      sbZoomOut: 'کوچک‌نمایی', sbZoomIn: 'بزرگ‌نمایی', sbReady: 'آماده', sbTabsCount: 'تب',
      importHtmlFile: 'از فایل HTML…', searchBookmarks: 'جستجو در بوکمارک‌ها…', bmTitlePh: 'عنوان', bmUrlPh: 'https://…',
      bmFolderPh: 'پوشه (اختیاری)', bmShowOnBar: 'نمایش در نوار بوکمارک', bmAllFolders: 'همه', bmRootFolder: 'بدون پوشه',
      importDone: '{n} مورد وارد شد', importFailed: 'خطا در وارد کردن: ', importNoSources: 'پروفایل مرورگر دیگری پیدا نشد',
      sitePermissions: 'مجوزهای سایت‌ها', clearRange: 'بازهٔ زمانی', rangeHour: '۱ ساعت گذشته', rangeDay: '۲۴ ساعت گذشته',
      rangeWeek: '۷ روز گذشته', rangeAll: 'همهٔ زمان‌ها', clrHistory: 'تاریخچهٔ مرور', clrCookies: 'کوکی‌ها و ورودها',
      clrCache: 'کش و حافظهٔ سایت‌ها', clearDataBtn: 'پاک کردن داده‌ها', dataCleared: 'پاک شد',
      clearSiteData: 'پاک کردن کوکی و حافظهٔ این سایت', clearSiteLabel: 'سایت فعلی: {host}', siteCleared: 'داده‌های {host} پاک شد',
      permsEmpty: 'هنوز مجوزی برای سایت‌ها ذخیره نشده.', permAllow: 'مجاز', permDeny: 'مسدود',
      permAsk: 'پرسیدن (پیش‌فرض)', permReset: 'بازنشانی', permsSearchPh: 'فیلتر سایت یا مجوز…', permsNoMatch: 'موردی پیدا نشد.',
      perm_mic: 'میکروفون', perm_camera: 'دوربین', perm_screen: 'اشتراک صفحه', perm_media_av: 'میکروفون و دوربین', perm_media: 'دستگاه رسانه‌ای',
      perm_geolocation: 'موقعیت مکانی', perm_notifications: 'اعلان‌ها', perm_pointer_lock: 'قفل نشانگر ماوس',
      perm_clipboard: 'کلیپ‌بورد', perm_local_fonts: 'فونت‌های محلی', perm_popups: 'پنجره‌های بازشو',
      perm_scheme_fmt: 'برنامهٔ بیرونی ({scheme}:)',
      blockPopupsSetting: 'مسدودسازی پنجره‌های بازشوی ناخواسته',
      blockAutoplaySetting: 'مسدودسازی پخش خودکار صدا و ویدیو',
      formAutofillSetting: 'تکمیل خودکار فرم‌ها (نشانی و اطلاعات تماس)',
      autofillProfilesTitle: 'پروفایل‌های ذخیره‌شده',
      translateTargetSetting: 'زبان پیش‌فرض ترجمه صفحات',
      translateTargetNote: 'هنگام کلیک روی دکمه ترجمه در نوار نشانی استفاده می‌شود.',
      translateAutoUi: 'خودکار (زبان برنامه)',
      saveAsPdf: 'ذخیره به‌عنوان PDF…',
      installAsApp: 'نصب سایت به‌عنوان اپ…',
      takeScreenshot: 'گرفتن اسکرین‌شات',
      mediaControlsTitle: 'کنترل رسانه',
      migrationTitle: 'درون‌ریزی از کروم / فایرفاکس',
      migrationScan: 'یافتن پروفایل‌ها',
      defaultBrowserTitle: 'مرورگر پیش‌فرض',
      setDefaultBrowser: 'تنظیم به‌عنوان پیش‌فرض',
      isDefaultBrowser: 'مرورگر هرمس مرورگر پیش‌فرض سیستم شماست.',
      notDefaultBrowser: 'مرورگر هرمس مرورگر پیش‌فرض شما نیست.',
      httpsFirstSetting: 'حالت اولویت HTTPS (ارتقای HTTP به HTTPS)',
      block3pCookiesSetting: 'مسدودسازی کوکی‌های شخص ثالث',
      webrtcProtectSetting: 'جلوگیری از نشت IP محلی در WebRTC',
      safeBrowsingSetting: 'مرور امن (مسدودسازی بدافزار و فیشینگ)',
      safeBrowsingListTitle: 'فهرست تهدیدات مرور امن',
      dohModeSetting: 'DNS روی HTTPS (نیازمند راه‌اندازی مجدد)',
      dohModeNote: 'رمزنگاری پرس‌وجوهای DNS از طریق سرویس‌دهندهٔ امن.',
      dohOff: 'خاموش (DNS سیستم)',
      dohCustom: 'نشانی سفارشی',
      dohCustomUrlLabel: 'نشانی سفارشی DoH (https://…)',
      pveHttpsFailTitle: 'اتصال امن HTTPS در دسترس نیست',
      pveHttpsFailDesc: 'هرمس تلاش کرد ابتدا از طریق HTTPS به {host} متصل شود، اما پاسخ امنی دریافت نشد.',
      pveHttpsFailTips: ['اگر به این سایت اعتماد دارید می‌توانید با HTTP ادامه دهید.', 'در شبکه‌های عمومی از وارد کردن رمز عبور روی HTTP خودداری کنید.'],
      pveContinueHttp: 'ادامه با HTTP (غیرامن)',
      pveSbTitle: 'سایت خطرناک مسدود شد',
      pveSbDesc: 'مرور امن، {host} را به‌عنوان سایت احتمالی بدافزار یا فیشینگ شناسایی کرد.',
      pveSbTips: ['بازگشت به صفحهٔ قبل توصیه می‌شود.', 'تنها در صورت اطمینان کامل از امنیت سایت ادامه دهید.'],
      pveSbProceed: 'ادامه با ریسک (ناامن)',
      downloadDirSetting: 'پوشهٔ دانلودها', downloadAskWhereSetting: 'پیش از ذخیرهٔ هر فایل مکان آن را بپرس',
      chooseBtn: 'انتخاب…', dlPause: 'توقف موقت', dlResume: 'ادامه', dlRetry: 'تلاش دوباره', dlPaused: 'متوقف',
      scSavePage: 'ذخیرهٔ صفحه', scViewSource: 'مشاهدهٔ کد صفحه', scDevTools: 'ابزار توسعه‌دهنده', scTabSearch: 'جستجو در زبانه‌های باز',
      spellCheckSetting: 'غلط‌یابی املایی در فیلدهای متنی', tabSearchPh: 'جستجوی زبانه…',
      duplicateTab: 'کپی گرفتن از زبانه', closeTabsRight: 'بستن زبانه‌های سمت راست', closeOtherTabs: 'بستن سایر زبانه‌ها',
      adblockListsTitle: 'فهرست‌های فیلتر', adblockUpdateBtn: 'به‌روزرسانی فهرست‌ها', adblockCustomRulesLabel: 'قواعد سفارشی (ABP / hosts)',
      adblockUpdating: 'در حال به‌روزرسانی…', adblockUpdatedFmt: '{u} فهرست به‌روزرسانی شد، {f} ناموفق',
      siAdblockSite: 'مسدودساز تبلیغ در این سایت', siAdblockPause: 'توقف', siAdblockResume: 'فعال‌سازی',
      bsCertificates: 'گواهی‌ها', certManagerTitle: 'مدیریت گواهی‌ها', manageBtn: 'مدیریت',
      siteInfoTitle: 'اطلاعات و امنیت سایت', siNotSecureLbl: 'ناامن', siCertErrLbl: 'گواهی نامعتبر',
      siSecureTitle: 'اتصال امن است', siSecureSub: 'اطلاعات شما هنگام ارسال به این سایت رمزنگاری می‌شود.',
      siInsecureTitle: 'اتصال شما به این سایت امن نیست', siInsecureSub: 'اطلاعات حساس خود را در این سایت وارد نکنید.',
      siCertErrTitle: 'گواهی امنیت معتبر نیست', siCertOverrideTitle: 'هشدار گواهی نادیده گرفته شد',
      siInternalTitle: 'صفحهٔ داخلی مرورگر هرمس', siInternalSub: 'صفحهٔ داخلی مرورگر.',
      siLocalSub: 'صفحه یا فایل محلی.',
      siViewCert: 'مشاهدهٔ گواهی', siCertValid: 'گواهی معتبر است', siCertInvalid: 'گواهی نامعتبر است',
      siCertLoading: 'در حال بررسی گواهی…', siRevokeException: 'لغو استثنا',
      siPermissions: 'مجوزها', siResetPerms: 'بازنشانی مجوزها', siNoHostPerms: 'مجوزها فقط برای سایت‌های وب در دسترس هستند.',
      siSiteSettings: 'تنظیمات سایت‌ها', siManageCerts: 'مدیریت گواهی‌ها',
      cvTitle: 'نمایشگر گواهی', cvTabGeneral: 'عمومی', cvTabDetails: 'جزئیات',
      cvIssuedTo: 'صادر شده برای', cvIssuedBy: 'صادر شده توسط', cvValidity: 'دورهٔ اعتبار',
      cvConnection: 'اتصال و TLS', cvFingerprints: 'اثر انگشت (Fingerprint)',
      cvCn: 'نام مشترک (CN)', cvOrg: 'سازمان (O)', cvOu: 'واحد سازمانی (OU)',
      cvSans: 'نام‌های جایگزین (SAN)', cvIssuedOn: 'تاریخ صدور', cvExpiresOn: 'تاریخ انقضا',
      cvDaysLeft: '{n} روز باقی‌مانده', cvExpired: 'منقضی شده', cvValid: 'معتبر', cvNotYetValid: 'هنوز معتبر نشده',
      cvProtocol: 'پروتکل', cvCipher: 'رمزنگاری (Cipher)', cvPublicKey: 'کلید عمومی',
      cvStatus: 'وضعیت اعتبارسنجی', cvVerified: 'مورد اعتماد و معتبر', cvSelfSigned: 'خودامضا (Self-signed)',
      cvSha256: 'SHA-256', cvSha1: 'SHA-1', cvCopy: 'کپی', cvCopied: 'کپی شد',
      cvHierarchy: 'سلسله‌مراتب گواهی', cvFields: 'فیلدهای گواهی', cvFieldValue: 'مقدار فیلد',
      cvExport: 'خروجی گرفتن…', cvCopyPem: 'کپی PEM', cvExported: 'گواهی ذخیره شد', cvExportFailed: 'ذخیرهٔ گواهی ناموفق بود',
      cvLeafRole: 'گواهی سایت', cvInterRole: 'CA میانی', cvRootRole: 'CA ریشه',
      cvFieldVersion: 'نسخه', cvFieldSerial: 'شماره سریال', cvFieldIssuer: 'صادرکننده',
      cvFieldValidity: 'اعتبار', cvFieldSubject: 'موضوع', cvFieldPubKey: 'اطلاعات کلید عمومی',
      cvFieldText: 'متن رمزگشایی‌شده', cvFieldPem: 'گواهی PEM',
      cmTabSites: 'سایت‌ها و استثناها', cmTabAuthorities: 'مراجع دلخواه (CA)', cmTabSystem: 'مراجع ریشهٔ سیستم',
      cmInspectPh: 'example.com یا https://host:8443', cmInspectBtn: 'بررسی', cmInspecting: 'در حال اتصال TLS…',
      cmExceptionsHead: 'استثناهای گواهی سایت‌ها', cmExceptionsEmpty: 'هیچ استثنایی ذخیره نشده است.',
      cmSessionHead: 'سایت‌های بررسی‌شده در این نشست', cmSessionEmpty: 'یک سایت HTTPS باز کنید و گواهی آن را ببینید یا نشانی را بالا بررسی کنید.',
      cmAuthoritiesHead: 'مراجع صدور گواهی دلخواه (مورد اعتماد)',
      cmAuthoritiesNote: 'گواهی‌های PEM/CRT/DER واردشده برای سرورهای توسعه و شبکه‌های داخلی در مرورگر هرمس معتبر شناخته می‌شوند.',
      cmAuthoritiesEmpty: 'هنوز هیچ مرجع دلخواهی وارد نشده است.',
      cmImportCa: 'وارد کردن CA…', cmImportOk: '{n} گواهی وارد شد.', cmImportFail: 'وارد کردن فایل گواهی ناموفق بود.',
      cmSystemHead: 'مراجع صدور گواهی ریشهٔ سیستم', cmSystemSearchPh: 'جستجو بر اساس نام، سازمان یا اثر انگشت…',
      cmSystemEmpty: 'گواهی مطابق جستجو پیدا نشد.',
      cmView: 'مشاهده', cmExport: 'خروجی', cmDelete: 'حذف', cmRevoke: 'لغو', cmExpires: 'انقضا',
      pveViewCert: 'مشاهدهٔ گواهی', pveProceedUnsafe: 'ادامه به {host} (ناامن)',
      pwEncrypted: 'رمزها با GPG و keyring رمزنگاری شده‌اند', importCsv: 'وارد کردن CSV', pwGenerate: 'تولید رمز', editPassword: 'ویرایش',
      switchToTab: 'رفتن به زبانه', openLink: 'باز کردن نشانی', searchSuffix: 'جستجو با {engine}', editBookmark: 'ویرایش',
      zoomReset: 'بازنشانی زوم',
      savePasswordPrompt: 'رمز {host} ذخیره شود؟', save: 'ذخیره', neverSave: 'هرگز',
      savedPasswordsEmpty: 'هنوز رمزی ذخیره نشده — در سایتی وارد شو تا مرورگر هرمس پیشنهاد ذخیره بدهد.',
      passwordsTitle: 'مدیریت رمزها', searchPasswords: 'جستجو در رمزها', addPassword: 'افزودن رمز',
      pwSitePh: 'example.com', pwUserPh: 'نام کاربری', pwPassPh: 'رمز',
      passwordsNoResults: 'رمزی پیدا نشد', copyPassword: 'کپی رمز', copyUsername: 'کپی نام کاربری',
      showPassword: 'نمایش رمز', hidePassword: 'پنهان کردن رمز', openSite: 'باز کردن سایت', deletePassword: 'حذف رمز',
      pvConnecting: 'در حال اتصال…', pvRedirecting: 'در حال هدایت…', pvLoading: 'در حال بارگذاری…', pvFailed: 'اتصال ناموفق',
      pveRetry: 'تلاش دوباره', pveBack: 'بازگشت', pveSearch: 'جستجو در وب',
      pveProxyOffRetry: 'خاموش کردن پروکسی و تلاش دوباره', pveProxyOnRetry: 'روشن کردن پروکسی و تلاش دوباره',
      pveProxyRetrying: 'در حال تغییر پروکسی و تلاش دوباره…',
      pveDisableAdblockRetry: 'غیرفعال کردن مسدودکننده و تلاش دوباره',
      pveCopyUrl: 'کپی نشانی', pveCopied: 'کپی شد', pveDetails: 'جزئیات فنی',
      pveOfflineTitle: 'اتصال اینترنت برقرار نیست',
      pveOfflineDesc: 'به نظر می‌رسد دستگاه شما آفلاین است و دسترسی به این صفحه ممکن نیست.',
      pveOfflineTips: ['اتصال وای‌فای یا کابل شبکه را بررسی کنید.', 'مطمئن شوید VPN یا پروکسی محلی فعال است.', 'پس از برقراری اتصال دوباره تلاش کنید.'],
      pveDnsTitle: 'این سایت پیدا نشد',
      pveDnsDesc: 'نشانی سرور {host} قابل شناسایی نبود.',
      pveDnsTips: ['املای نشانی را بررسی کنید.', 'می‌توانید به‌جای آن نام سایت را در وب جستجو کنید.', 'اگر این سایت به VPN یا پروکسی نیاز دارد، وضعیت پروکسی را تغییر دهید.'],
      pveInvalidTitle: 'نشانی وب نامعتبر است',
      pveInvalidDesc: 'نشانی واردشده ساختار معتبری برای یک وب‌سایت ندارد.',
      pveInvalidTips: ['غلط املایی، اسلش جاافتاده یا کاراکتر اضافه را بررسی کنید.', 'از دکمهٔ زیر برای جستجو در وب استفاده کنید.'],
      pveProxyTitle: 'اتصال به پروکسی ناموفق بود',
      pveProxyDesc: 'دسترسی به {host} از طریق پروکسی تنظیم‌شده ممکن نشد.',
      pveProxyTips: ['مطمئن شوید VPN یا پروکسی بالادست در حال اجراست.', 'می‌توانید موقتاً پروکسی هرمس را خاموش کرده و دوباره امتحان کنید.', 'اگر این سایت داخلی یا محلی است، آن را به فهرست مستقیم اضافه کنید.'],
      pveTimeoutTitle: 'زمان اتصال به پایان رسید',
      pveTimeoutDesc: 'پاسخ‌دهی {host} بیش از حد طول کشید.',
      pveTimeoutTips: ['ممکن است سایت کند باشد یا موقتاً در دسترس نباشد.', 'اتصال اینترنت یا وضعیت VPN/پروکسی را بررسی کنید.', 'چند لحظه صبر کنید و دوباره تلاش کنید.'],
      pveRefusedTitle: 'اتصال به این سایت برقرار نشد',
      pveRefusedDesc: 'سرور {host} اتصال را رد کرد یا قطع شد.',
      pveRefusedTips: ['ممکن است سایت موقتاً از دسترس خارج شده باشد.', 'بررسی کنید آیا تغییر وضعیت VPN یا پروکسی کمک می‌کند.'],
      pveRefusedLocalDesc: 'هیچ سرویسی روی {host} به اتصال‌ها پاسخ نمی‌دهد.',
      pveRefusedLocalTips: ['مطمئن شوید سرور محلی شما در حال اجراست.', 'شمارهٔ پورت و پروتکل (http یا https) را بررسی کنید.'],
      pveSslTitle: 'اتصال امن برقرار نشد',
      pveSslDesc: 'برقراری ارتباط امن (SSL/TLS) با {host} ممکن نشد.',
      pveSslTips: ['تاریخ و ساعت سیستم را بررسی کنید.', 'ممکن است پروکسی، فایروال یا شبکهٔ داخلی در اتصال اختلال ایجاد کرده باشد.', 'گواهی امنیتی سایت ممکن است منقضی یا نادرست باشد.'],
      pveHttpTitle: 'خطا در پاسخ سرور',
      pveHttpDesc: 'در ارتباط با سرور {host} خطایی رخ داد.',
      pveHttpTips: ['این مشکل معمولاً موقتی و از سمت خود وب‌سایت است.', 'کمی بعد دوباره صفحه را بارگذاری کنید.'],
      pveNotFoundTitle: 'صفحه پیدا نشد (۴۰۴)',
      pveNotFoundDesc: 'سرور {host} بالاست و جواب داد، ولی این نشانی روی آن وجود ندارد.',
      pveNotFoundTips: ['نشانی را بررسی کن؛ ممکن است کامل نباشد یا اشتباه تایپ شده باشد.', 'خودِ سرور در دسترس است — صفحهٔ اصلی یا نشانی دیگری را باز کن.', 'اگر برنامه یا افزونه‌ای این نشانی را باز کرده، مسیر اشتباهی خواسته است.'],
      pveBlockedTitle: 'این صفحه مسدود شد',
      pveBlockedDesc: 'بارگذاری {host} توسط مسدودکنندهٔ تبلیغات (AdBlock) هرمس متوقف شد.',
      pveBlockedTips: ['اگر به این سایت اعتماد دارید، مسدودکننده را موقتاً خاموش کنید.'],
      pveCrashedTitle: 'این تب متوقف شد',
      pveCrashedDesc: 'هنگام نمایش این صفحه مشکلی پیش آمد.',
      pveCrashedTips: ['برای بازیابی صفحه، تب را دوباره بارگذاری کنید.', 'اگر تکرار شد، چند تب سنگین دیگر را ببندید.'],
      pveGenericTitle: 'بارگذاری این صفحه ناموفق بود',
      pveGenericDesc: 'مشکلی مانع از باز شدن صحیح {host} شد.',
      pveGenericTips: ['نشانی و اتصال اینترنت را بررسی کنید.', 'صفحه را دوباره بارگذاری کنید یا وضعیت پروکسی را تغییر دهید.'],
      bookmarksEmpty: 'هنوز بوکمارکی نداری — صفحه‌ای را باز کن و روی ستاره بزن تا اینجا کارتی شود.',
      historyTitle: 'تاریخچه', reopenClosedTab: 'باز کردن آخرین تب بسته‌شده',
      searchHistory: 'جستجو در تاریخچه', historyNoResults: 'نتیجه‌ای پیدا نشد', today: 'امروز', yesterday: 'دیروز',
      historyRail: 'تاریخچهٔ مرورگر', deleteBrowsingData: 'پاک کردن داده‌های مرور', clearHistory: 'پاک کردن همهٔ تاریخچه',
      clearHistoryConfirm: 'همهٔ تاریخچهٔ مرور پاک شود؟', selectedCount: '{n} مورد انتخاب شده', selectPage: 'انتخاب این صفحه', moreOptions: 'بیشتر', removeFromHistory: 'حذف از تاریخچه',
      historyEmpty: 'هنوز تاریخی نداری.',
      askAnything: 'هر چیزی بپرس…', queueMessage: 'پیامی در صف بنویس…', steerReply: 'به پاسخ فعلی راهنمایی بده…',
      steerQueued: '⏩ راهنمایی برای نوبت فعال در صف قرار گرفت: {text}',
      procTitle: 'ترمینال‌های در حال اجرا و صف', procChatTitle: 'ترمینال‌های در حال اجرای این گفتگو', procProcs: 'ترمینال‌های در حال اجرا', procQueue: 'در صف',
      procNone: 'ترمینالی در حال اجرا نیست', procQueueEmpty: 'صف خالی است', procCurrent: 'همین گفتگو',
      procTerminal: 'ترمینال', procLoading: 'در حال خواندن…', procNoOutput: 'هنوز خروجی‌ای ندارد',
      attachImages: 'پیوست تصویر', project: 'پروژه', noProject: 'بدون پروژه', model: 'مدل', searchModels: 'جستجوی مدل…', recentModels: 'اخیراً استفاده‌شده', allModels: 'سایر مدل‌ها', reasoning: 'میزان تفکر', effortFailed: 'تغییر میزان تفکر ناموفق بود: ', send: 'ارسال', done: 'تمام', branch: 'برنچ', branchFailed: 'تغییر برنچ ناموفق بود: ',
      webPreview: 'مرورگر هرمس',
      filesTab: 'فایل‌ها', filesBack: 'بازگشت', filesUp: 'رفتن به پوشهٔ بالایی', filesEmpty: 'این پوشه خالی است',
      filesError: 'این پوشه خوانده نشد', fileUnreadable: 'فایل متنی نیست یا بزرگ است',
      filesNoPreview: 'پیش‌نمایشی برای این نوع فایل نیست', filesAudioError: 'این صدا پخش نشد',
      filesVideoError: 'این ویدیو در مرورگر پخش نشد', filesPreparingVideo: 'آماده‌سازی ویدیو…',
      pip: 'تصویر در تصویر',
      pipPlaying: 'این زبانه در پنجرهٔ تصویر در تصویر پخش می‌شود',
      pipBackToTab: 'بازگشت به زبانه',
      filesArchiveCount: '{n} مورد در آرشیو', filesHtmlView: 'نمایش', filesHtmlCode: 'کد',
      filesTruncated: 'فقط {n} مورد اول نمایش داده شد', filesHidden: 'نمایش فایل‌های مخفی', filesBroken: 'پیوند شکسته',
      filesViewDetails: 'جزئیات', filesViewThumbs: 'بندانگشتی', filesViewColumns: 'ستون‌ها',
      filesName: 'نام', filesSize: 'حجم', filesModified: 'تغییر',
      changesTab: 'تغییرات', changesView: 'فایل', changesDiff: 'تغییرات',
      changesEmpty: 'تغییر ثبت‌نشده‌ای نیست', changesFailed: 'تغییرات خوانده نشد',
      changesFilterPh: 'فیلتر فایل‌ها…', changesFilesCount: '{n} فایل',
      changesNewFile: 'جدید', changesModified: 'تغییریافته',
      changesSelectPrompt: 'برای دیدن تغییرات، یک فایل را انتخاب کنید',
      changesRefresh: 'تازه‌سازی', changesOpenFile: 'باز کردن در فایل‌ها',
      changesCopyPath: 'کپی مسیر', changesNoMatch: 'فایلی مطابق فیلتر پیدا نشد',
      searchChats: 'جستجو در گفتگوها', searchPlaceholder: 'جستجو در همهٔ پیام‌ها…',
      searchHint: 'بنویسید تا در همهٔ گفتگوها، حتی آرشیوشده‌ها، بگردد', searchEmpty: 'موردی پیدا نشد',
      searchArchived: 'آرشیو', searchYou: 'شما', searchAssistant: 'دستیار',
      voice: 'دستور صوتی', voiceStop: 'توقف ضبط (کلیک)', voiceBusy: 'در حال تبدیل صدا به متن…',
      voiceRecording: 'در حال ضبط صدا… کلیک/Space برای ارسال، یا بگو «دستور تمام» یا «تمام هرمس»',
      voiceRecordingShortcut: 'در حال ضبط صدا… برای توقف دوباره میان‌بر را بزن یا کلیک کن',
      voiceFailed: 'تبدیل صدا به متن ناموفق بود: ', voiceEmpty: 'صدایی شنیده نشد',
      font: 'فونت فارسی', latinFont: 'فونت انگلیسی', codeFont: 'فونت کد', fontSize: 'اندازهٔ فونت', zoom: 'زوم', zoomOut: 'کوچک‌نمایی', zoomIn: 'بزرگ‌نمایی', theme: 'پوسته', light: 'روشن', dark: 'تیره', systemTheme: 'هماهنگ با سیستم', toggleTheme: 'تغییر پوسته', themePaper: 'کتاب / کاغذ', themeRose: 'صورتی', themeOcean: 'اقیانوس', themeMidnight: 'نیمه‌شب', themeForest: 'جنگل', themeNord: 'نورد', themeAmethyst: 'آمتیست', themeSunset: 'غروب', themeSolarizedLight: 'سولارایزد روشن', themeSolarizedDark: 'سولارایزد تیره', themeGruvboxLight: 'گرووباکس روشن', themeGruvboxDark: 'گرووباکس تیره', themeCatppuccinLatte: 'کتپوچین لاته', themeCatppuccinMocha: 'کتپوچین موکا', themeDracula: 'دراکولا', themeTokyoNight: 'شب توکیو', themeOneDark: 'وان دارک', themeEverforest: 'اورفارست', language: 'زبان',
      bsAppearance: 'ظاهر و پوسته', ntCustomize: 'سفارشی‌سازی', ntCustomizeTitle: 'سفارشی‌سازی تب جدید', ntSearchPh: 'در وب جستجو کن یا نشانی وارد کن…', ntMostVisited: 'سایت‌های پربازدید',
      ntGreetingMorning: 'صبح بخیر', ntGreetingAfternoon: 'عصر بخیر', ntGreetingEvening: 'شب بخیر', ntGreetingNight: 'شب آرام',
      ntThemeAuto: 'هماهنگ با برنامه', ntChromeStyle: 'سبک نوار تب‌ها', ntChromeClassic: 'کلاسیک', ntChromeFloating: 'شناور', ntChromeCompact: 'فشرده',
      ntWallpapers: 'تصویر پس‌زمینه', ntWallNone: 'ساده', ntWallCustom: 'دلخواه', ntWallPick: 'انتخاب تصویر…', ntWallClear: 'حذف', ntWallBlur: 'تاری', ntWallDim: 'تیرگی',
      ntLayoutSection: 'بخش‌های صفحه', ntShowClock: 'ساعت و تاریخ', ntShowSearch: 'نوار جستجو', ntShowTopSites: 'سایت‌های پربازدید', ntShowBookmarks: 'بوکمارک‌ها',
      ntCardStyle: 'نمایش بوکمارک‌ها', ntCardsPreview: 'کارت پیش‌نمایش', ntCardsCompact: 'کاشی فشرده', ntAllAppearance: 'همهٔ تنظیمات ظاهر مرورگر',
      ntWallDamavand: 'غروب دماوند', ntWallAurora: 'شفق قطبی', ntWallDunes: 'تپه‌های طلایی', ntWallHorizon: 'افق اقیانوس',
      ntWallGirih: 'گره‌چینی لاجوردی', ntWallMist: 'مه صبحگاهی', ntWallCosmos: 'کیهان عمیق', ntWallArches: 'طاق‌های مینیمال',
      ntWallIndigo: 'ابریشم نیلی', ntWallEmerald: 'شیشهٔ زمردی', ntWallPeach: 'غروب هلویی', ntWallFrost: 'یخ‌زدگی نوردیک',
      bsDashboard: 'داشبورد', dashboardTabTitle: 'داشبورد',
      dashEnableTitle: 'جایگزینی تب جدید با داشبورد',
      dashEnableNote: 'وقتی فعال باشد، با باز کردن تب جدید به‌جای صفحهٔ پیش‌فرض، داشبورد HTML ساخته‌شده توسط هرمس نمایش داده می‌شود.',
      dashPromptTitle: 'پرامپت داشبورد',
      dashPromptNote: 'هر چیزی دوست داری بنویس. هرمس به‌صورت خودکار تم فعال، تصویر پس‌زمینه، قوانین واکنش‌گرا (Responsive)، بازهٔ به‌روزرسانی و متغیرهای زندهٔ CSS را به پرامپت اضافه می‌کند تا همیشه با تم مرورگر هماهنگ باشد.',
      dashPromptPh: 'مثلاً: آخرین اخبار تکنولوژی و هوش مصنوعی، آب‌وهوای تهران، نرخ دلار/یورو/طلا و پیام‌های خوانده‌نشده‌ام را بگیر و در کارت‌های تمیز با لینک‌های قابل کلیک نمایش بده.',
      dashExamplesLabel: 'نمونه‌ها:', dashExampleNews: 'اخبار و هواشناسی', dashExampleWork: 'میز کار روزانه',
      dashScheduleTitle: 'زمان‌بندی به‌روزرسانی', dashIntervalLabel: 'هر', dashHoursUnit: 'ساعت یک بار',
      dashSaveBtn: 'ذخیره', dashSaveGenBtn: 'ذخیره و ساخت فوری', dashSaved: 'ذخیره شد',
      dashStatusTitle: 'وضعیت', dashRefreshNow: 'به‌روزرسانی الان', dashCancel: 'لغو', dashOpenNewTab: 'باز کردن تب جدید',
      dashStatusIdle: 'آماده به کار', dashStatusReady: 'آماده', dashStatusRunning: 'در حال ساخت…', dashStatusError: 'خطا',
      dashLastUpdated: 'آخرین به‌روزرسانی:', dashNextUpdate: 'به‌روزرسانی بعدی:', dashDuration: 'مدت اجرا:', dashNever: 'هنوز ساخته نشده',
      dashAutoContextTitle: 'پیش‌نمایش اطلاعات خودکار اضافه‌شده (تم، پس‌زمینه، قوانین CSS)',
      dashEmptyTitle: 'داشبورد هرمس',
      dashEmptyNoPrompt: 'برای ساخت صفحهٔ اختصاصی تب جدید، یک پرامپت در تنظیمات داشبورد بنویس.',
      dashEmptyReady: 'پرامپت آماده است. روی «به‌روزرسانی الان» بزن تا هرمس داشبورد را بسازد.',
      dashEmptyRunning: 'هرمس در حال جمع‌آوری اطلاعات و ساخت داشبورد HTML است…',
      dashConfigureBtn: 'تنظیمات داشبورد', dashDrawerTitle: 'داشبورد', dashDrawerBtn: 'تنظیمات داشبورد…',
      dashUpdatedAgo: 'به‌روزرسانی', dashJustNow: 'همین الان', dashMinAgo: ' دقیقه پیش', dashHrAgo: ' ساعت پیش', dashDayAgo: ' روز پیش',
      widthLabel: 'عرض متن', widthComfortable: 'راحت', widthWide: 'پهن', widthFull: 'تمام‌عرض',
      autoCollapse: 'جمع‌کردن خودکار تفکر', steerSetting: 'ارسال فوری حین پاسخ (راهنمایی)',
      dotRingSetting: 'حلقه دور دایره‌های گفتگو', showProviderSetting: 'نمایش نام پروایدر کنار مدل', hoverTimesSetting: 'نمایش ساعت گفتگوها فقط با هاور', dotModeSetting: 'دایره‌ی گفتگوها', dotModeColor: 'رنگی', dotModeMono: 'تک‌رنگ', dotModeWorkColor: 'رنگی، فقط برای در حال کار', dotModeWorkMono: 'تک‌رنگ، فقط برای در حال کار', dotModeOff: 'غیرفعال', resumeLastSetting: 'باز کردن آخرین گفتگو هنگام باز شدن پنجره', savedSessionSetting: 'بازگردانی تب‌های مرورگر هرمس از سشن قبل',
      spellCheckSetting: 'بررسی املا در فیلدهای متنی',
      memorySaverSetting: 'ذخیره‌ساز حافظه (خواباندن تب‌های غیرفعال)',
      memorySaverMinutes: 'زمان بیکاری برای خواباندن تب',
      memorySaverExclude: 'سایت‌هایی که همیشه بیدار بمانند (جداشده با ویرگول)',
      sleepTab: 'خواباندن تب',
      sleepingTabTitle: 'در خواب — برای بیدار کردن کلیک کنید',
      customSearchTitle: 'موتورهای جستجوی سفارشی و میان‌برها',
      customSearchHint: 'میان‌بر + فاصله را در نوار آدرس تایپ کنید (مثلاً gh hermes یا ‎@wiki rust).',
      cseNamePh: 'نام', cseKwPh: 'میان‌بر', addBtn: 'افزودن',
      readerModeTitle: 'حالت مطالعه (Alt+R)',
      translatePageTitle: 'ترجمهٔ صفحه',
      readerMode: 'حالت مطالعه',
      translatePage: 'ترجمهٔ صفحه',
      effect: 'جلوهٔ پس‌زمینه', effectNone: 'خاموش', effectSnow: 'برف', effectGalaxy: 'کهکشان', effectRain: 'باران', effectFireflies: 'شب‌تاب', effectAquarium: 'تنگ آب', effectMusic: 'موج موسیقی', effectMusicWater: 'موج موسیقی روی آب', effectTide: 'جزر و مد', effectPour: 'پارچ آب', effectWater: 'آب کامل', waterColor: 'رنگ آب', waterReset: 'پیش‌فرض', sideTex: 'جنس پس‌زمینهٔ سایدبار', sideTexNone: 'ساده', sideTexMetal: 'فلز صیقل‌خورده', sideTexPaper: 'کاغذ', sideTexFabric: 'پارچه', sideTexStone: 'سنگ مرمر', sideTexWood: 'چوب', sideTexLeather: 'چرم', sideTexGlass: 'شیشه', sideTexVelvet: 'مخمل', titlePos: 'عنوان در هدر', titlePosStart: 'کنار آیکون', titlePosCenter: 'وسط', titlePosOff: 'بدون عنوان', titleLogo: 'نمایش لوگو در هدر', titleText: 'متن عنوان', titleTextPh: 'پیش‌فرض', bgTitle: 'تصویر پس‌زمینه', bgPick: 'انتخاب تصویر…', bgClear: 'حذف', bgOpacity: 'شفافیت تصویر', bgScope: 'جاهای تصویر', bgScopeChat: 'فقط بخش چت', bgScopeSide: 'بخش چت و لیست گفتگوها', bgScopeWindow: 'کل پنجره (با هدر)', accentColor: 'رنگ اکسنت', accentReset: 'پیش‌فرض تم', accentCustom: 'رنگ دلخواه', secAppearance: 'ظاهر', secLanguage: 'زبان و نام', secChatList: 'لیست گفتگوها', secBehaviour: 'رفتار', searchEngine: 'موتور جستجوی پیش‌فرض', secColors: 'رنگ‌ها',
      grpThemeType: 'پوسته و تایپوگرافی', grpHeaderSide: 'هدر و سایدبار', grpBgEffects: 'پس‌زمینه و جلوه‌ها', grpAccents: 'رنگ‌های اصلی', grpChatColors: 'رنگ‌بندی موضوعی گفتگوها', grpProjects: 'پروژه‌ها', grpIndicators: 'نشانگرها و نمایش', grpStartup: 'شروع و نشست', grpChatSearch: 'گفتگو و جستجو', grpVoiceAudio: 'صدا و گفتار', grpFolders: 'پوشه‌های ایندکس‌شده', grpShortcuts: 'میان‌برهای سراسری', grpProxyRouting: 'مسیریابی و پروکسی',
      turboSetting: 'حالت توربو (تأیید خودکار بدون پرسش)',
      wakeSetting: 'شنیدن «هی هرمس» (آفلاین)',
      wakeHint: 'کاملاً آفلاین: میکروفون همیشه گوش می‌دهد و صدا فقط روی همین لپ‌تاپ و بدون اینترنت پردازش می‌شود؛ جایی فرستاده یا ذخیره نمی‌شود. هر بار که کسی نزدیک دستگاه صحبت کند، پردازش کوتاهی روی CPU انجام می‌شود (هزینهٔ باتری). هر کسی نزدیک دستگاه با گفتن «هی هرمس» می‌تواند پنجره را باز کند و ضبط را شروع کند؛ برای پایان ضبط بگو «دستور تمام» یا «تمام هرمس»؛ برای خاموش‌کردن این گزینه را بردارید.',
      voiceWake: 'دستور صوتی — شنیدن آفلاین «هی هرمس» روشن است',
      voiceWakeLight: 'دستور صوتی — شنیدن بیدارباش سبک روشن است',
      wakeEngineSetting: 'موتور کلمهٔ بیدارباش',
      wakeEngineHermes: 'هرمس — «هی هرمس» (TinyASR)',
      wakeEngineLight: 'سبک — openWakeWord (عبارت انگلیسی ثابت)',
      wakeModelSetting: 'عبارت بیدارباش سبک',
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
      secProxy: 'پروکسی', proxyOn: 'پروکسی روشن', proxyUpstream: 'پروکسی بالادستی', proxyIran: 'سایت‌های ایران مستقیم', proxyDirect: 'سایت‌های مستقیم (هر خط یکی)',
      proxyHint: 'هر ترافیکی که نه ایرانی باشد نه در لیست مستقیم، از پروکسی بالادستی رد می‌شود؛ بالادستی خالی = همه مستقیم. هر خط یکی: دامنه (example.com)، قاعدهٔ full:/domain:/geosite:، یا رنج IP (1.2.3.0/24). هم روی مرورگر هرمس و هم روی ترافیک مدل (LLM) اعمال می‌شود.',
      grpSsh: 'سرورهای SSH', sshNone: 'بدون سرور (مستقیم)', sshHint: 'با انتخاب سرور، تونل SSH و پروکسی خودکار بالا می‌آید و پروکسی بالادستی روی آن تنظیم می‌شود؛ سایت‌های ایرانی مستقیم می‌مانند.', sshActive: 'تونل فعال:', sshNoHosts: 'در ~/.ssh/config سرور SSH پیدا نشد',
      grpHermesBrowser: 'مرورگر هرمس', pvAccelSetting: 'شتاب سخت‌افزاری صفحه‌ها',
      colorTopic: 'کلمات موضوعی',
      reviewTitle: 'مرور خودبهبودی', note: 'یادداشت', loadingModels: 'در حال بارگذاری مدل‌ها…', queued: 'در صف · {n}',
      remove: 'حذف', removeFromQueue: 'حذف از صف', noProjectLower: 'بدون پروژه', archive: 'آرشیو', unarchive: 'خروج از آرشیو',
      renameChat: 'تغییر نام', moveToProject: 'انتقال به پروژه…', deleteChat: 'حذف گفتگو…', deleteTitle: 'این گفتگو حذف شود؟',
      deleteBody: 'این گفتگو و پیام‌هایش برای همیشه از این رایانه پاک می‌شود.', cancel: 'انصراف', delete: 'حذف',
      searchProjects: 'جستجوی پروژه‌ها', chooseFolder: 'انتخاب پوشه…', projectName: 'نام پروژه', create: 'ساخت',
      question: 'پرسش', skip: 'رد شدن', typeAnswer: 'پاسخت را بنویس…', otherAnswer: 'متن دلخواه…', newChatTitle: 'گفتگوی جدید',
      sudoTitle: 'رمز عبور sudo را وارد کنید', sudoCommand: 'فرمان: {cmd}', sudoPlaceholder: 'رمز عبور',
      notifyApproval: 'تأیید اجرا لازم است', notifyQuestion: 'سؤالی از شما پرسیده شد', notifyReady: 'پاسخ آماده است',
      attentionApproval: 'نیاز به تأیید', attentionQuestion: 'نیاز به پاسخ',
      exited: 'پروسهٔ هرمس بسته شد', couldNotUpdateArchive: 'به‌روزرسانی وضعیت آرشیو ناموفق بود', couldNotRenameChat: 'تغییر نام گفتگو ناموفق بود',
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
      grpAddTo: 'افزودن به گروه', grpNew: 'گروهٔ جدید', grpRemove: 'خارج کردن از گروه', grpUngroupAll: 'خارج کردن همه از گروه',
      grpCloseGroup: 'بستن گروه', grpNewTabIn: 'تب جدید در گروه', grpCollapse: 'جمع کردن گروه', grpExpand: 'باز کردن گروه',
      grpHibernate: 'خواباندن گروه', grpNamePh: 'نام گروه', grpUnnamed: 'گروهٔ بی‌نام',
      grpColorGrey: 'خاکستری', grpColorBlue: 'آبی', grpColorRed: 'قرمز', grpColorYellow: 'زرد',
      grpColorGreen: 'سبز', grpColorPink: 'صورتی', grpColorPurple: 'بنفش', grpColorCyan: 'فیروزه‌ای',
      hibBtnTitle: 'گروه‌های خوابیده', hibGroups: 'گروه‌های خوابیده', hibSummary: '{g} گروه · {t} تب', hibEmpty: 'گروه خوابیده‌ای ندارید',
      hibRestore: 'بازیابی', hibDelete: 'حذف گروهٔ خوابیده', hibHibernateAll: 'خواباندن همه‌ی گروه‌های باز',
      grpTabsCount: '{n} تب', timeNow: 'همین حالا', timeMin: '{n} دقیقه پیش', timeHour: '{n} ساعت پیش', timeYesterday: 'دیروز',
    },
  };
  const PV_CONTAINER_COLORS = { blue: '#3b82f6', purple: '#8b5cf6', pink: '#ec4899', red: '#ef4444', orange: '#f97316', yellow: '#eab308', green: '#22c55e', teal: '#14b8a6' };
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
    if (tbTitle) tbTitle.textContent = config.titleText || t('appTitle');
    document.title = config.titleText || t('appTitle');
    document.querySelectorAll('[data-i18n-title]').forEach((e) => { e.title = t(e.dataset.i18nTitle); });
    const gd = document.getElementById('gw-dot');
    if (gd) gd.title = gwTitle();
    document.querySelectorAll('[data-i18n-ph]').forEach((e) => { e.placeholder = t(e.dataset.i18nPh); });
    document.querySelectorAll('[data-i18n-placeholder]').forEach((e) => { e.placeholder = t(e.dataset.i18nPlaceholder); });
    document.querySelectorAll('details.thought > summary').forEach((sm) => { sm.textContent = t('thinking'); });
    renderProjects();
    renderSessions();
    renderQueue(activeId ? views.get(activeId) : null);
    updateComposer();
    renderPvChrome();
    if (idTzFilled) identityPopulateTimezones();
    if (vaultStatusData) renderVaultStatus(vaultStatusData);
    if (vaultSyncStatusData) renderVaultSyncStatus(vaultSyncStatusData);
    if (pvHistOpen || pvHistoryMode) renderHistoryPanel();
    if (pvDownloadsMode || pvDlOpen) renderDownloadsPanel();
    if (pvBookmarksMode || pvNewTabMode) renderBookmarksPanel();
    if (pvErrorMode) {
      const activeTab = (pvState.tabs || []).find((tab) => tab.active);
      if (activeTab && activeTab.error) renderPvError(activeTab);
    }
  }
  let config = { font: 'Inter', latinFont: 'Inter', mono: 'JetBrains Mono', size: 15, zoom: 1, theme: 'light' };
  let tzCoords = {};
  let osTheme = 'light'; // desktop light/dark, pushed by Rust (config.theme === 'system' follows it)
  let cachedModels = null;
  let dbRecentModels = [];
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
  function ipcFileUrl(path) {
    return new Promise((res) => {
      const id = nextIpc++;
      ipcWait.set('u' + id, res);
      send({ cmd: 'file_url', id, path });
    });
  }
  window.__fileUrl = (id, payload) => {
    const r = ipcWait.get('u' + id);
    ipcWait.delete('u' + id);
    if (r) r(payload || null);
  };
  function ipcFileArchive(path) {
    return new Promise((res) => {
      const id = nextIpc++;
      ipcWait.set('a' + id, res);
      send({ cmd: 'file_archive', id, path });
    });
  }
  window.__fileArchive = (id, payload) => {
    const r = ipcWait.get('a' + id);
    ipcWait.delete('a' + id);
    if (r) r(payload || { ok: false });
  };
  function ipcVideoPrepare(path) {
    return new Promise((res) => {
      const id = nextIpc++;
      ipcWait.set('v' + id, res);
      send({ cmd: 'video_prepare', id, path });
    });
  }
  window.__videoPrepare = (id, payload) => {
    const r = ipcWait.get('v' + id);
    ipcWait.delete('v' + id);
    if (r) r(payload || { ok: false });
  };
  window.__pipReturn = (cfg) => {
    const v = document.querySelector('#pv-files .pf-video');
    if (!v) return;
    cfg = cfg || {};
    if (cfg.src && (v.currentSrc || v.src) !== cfg.src) return;
    try { v.currentTime = Math.max(0, cfg.time || 0); } catch (e) {}
    if (cfg.play) {
      const p = v.play();
      if (p && p.catch) p.catch(() => {});
    }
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

  // Save this assistant answer as a Secure Vault note (same dialog as the page pill).
  function vaultBtn(wrap) {
    const b = el('button', 'msg-vault');
    b.title = t('vaultSaveMsg');
    b.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M12 3l7 3v5.5c0 4.2-2.9 7.6-7 8.5-4.1-.9-7-4.3-7-8.5V6l7-3z"/><path d="M12 10.2v3.1"/><circle cx="12" cy="13.9" r="1.3"/></svg>';
    b.onclick = (e) => {
      e.stopPropagation();
      openVaultNoteForAnswer(wrap);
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

  function openImageViewer(src, title) {
    const box = $('#img-viewer'), im = $('#img-viewer-img');
    if (!box || !im || !src) return;
    im.src = src;
    im.alt = title || '';
    box.hidden = false;
    imgViewerShown = true;
    syncOverlay();
  }

  function closeImageViewer() {
    const box = $('#img-viewer');
    if (!box || box.hidden) return;
    box.hidden = true;
    imgViewerShown = false;
    const im = $('#img-viewer-img');
    if (im) im.removeAttribute('src');
    syncOverlay();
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
      vaultBtn(wrap);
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
      cur.el.innerHTML = mdHtml(cur.text);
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

  // Tool name pill, then the command after «name: » as inline code.
  function toolTitle(title) {
    const s = String(title || 'tool');
    const i = s.indexOf(': ');
    const frag = document.createDocumentFragment();
    if (i < 0) frag.appendChild(el('span', 'tname', s));
    else frag.append(el('span', 'tname', s.slice(0, i)), el('code', 'tcmd', s.slice(i + 2)));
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
      md.innerHTML = mdHtml(item.text);
      applyDir(md);
      hydrateImages(md);
      wrap.appendChild(md);
      rawText.set(wrap, item.text);
      copyBtn(wrap);
      branchBtn(wrap);
      vaultBtn(wrap);
      speakBtn(wrap);
      return wrap;
    }
    if (item.type === 'thought') {
      const box = el('details', 'thought');
      box.open = !config.autoCollapseThinking;
      box.appendChild(el('summary', '', t('thinking')));
      const body = el('div', 'body md');
      body.innerHTML = mdHtml(item.text);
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
      const custom = document.createElement('input');
      custom.className = 'modal-input';
      custom.type = 'text';
      custom.setAttribute('dir', 'auto');
      custom.placeholder = t('otherAnswer');
      custom.style.marginTop = '8px';
      custom.oninput = () => {
        if (custom.value.trim()) {
          row.querySelectorAll('button').forEach((x) => x.classList.remove('picked'));
          selected = null;
        }
      };
      body.appendChild(custom);
      const skip = el('button', '', t('skip'));
      skip.onclick = () => finish({ action: 'decline' });
      const ok = el('button', 'primary', t('send'));
      ok.onclick = () => {
        const typed = custom.value.trim();
        if (selected !== null) finish({ action: 'accept', content: { answer: selected } });
        else if (typed) finish({ action: 'accept', content: { answer: typed } });
      };
      footer.append(skip, ok);
      custom.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); ok.click(); }
      });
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
      const extra = document.createElement('input');
      extra.className = 'modal-input';
      extra.type = 'text';
      extra.setAttribute('dir', 'auto');
      extra.placeholder = t('otherAnswer');
      extra.style.marginTop = '8px';
      body.appendChild(extra);
      const skip = el('button', '', t('skip'));
      skip.onclick = () => finish({ action: 'decline' });
      const ok = el('button', 'primary', t('send'));
      ok.onclick = () => {
        const picked = boxes.filter((b) => b.checked).map((b) => b.value);
        const typed = extra.value.trim();
        if (typed) picked.push(typed);
        finish({ action: 'accept', content: { answer: picked } });
      };
      footer.append(skip, ok);
      extra.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); ok.click(); }
      });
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
          openSessionMenu(s, e.clientX, e.clientY, row);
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

  // Right-click menu on a chat row: rename, archive/unarchive, move or delete.
  let ctxMenu = null;
  function closeCtxMenu() {
    if (ctxMenu) {
      ctxMenu.remove();
      ctxMenu = null;
    }
  }
  function openSessionMenu(s, x, y, row) {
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
      return b;
    };
    mk(t('renameChat'), '', () => startRenameSession(s, row));
    mk(s.archived ? t('unarchive') : t('archive'), '', () => archiveSession(s, !s.archived));
    mk(t('moveToProject'), '', () => openProjectPicker(s.id));
    const vaultChat = mk(t('vaultSaveChat'), '', () => saveWholeChat(s));
    vaultChat.hidden = !config.vaultNotes;
    mk(t('deleteChat'), 'danger', () => confirmDeleteSession(s));
    document.body.appendChild(menu);
    const r = menu.getBoundingClientRect();
    menu.style.left = Math.min(x, window.innerWidth - r.width - 8) + 'px';
    menu.style.top = Math.min(y, window.innerHeight - r.height - 8) + 'px';
    ctxMenu = menu;
  }
  function startRenameSession(s, row) {
    const nameEl = row && row.querySelector('.t');
    if (!nameEl) return;
    const old = s.title || '';
    const named = old && old !== 'New chat' && old !== 'New Conversation';
    const inp = document.createElement('input');
    inp.className = 't-rename';
    inp.value = named ? old : '';
    inp.maxLength = 100;
    inp.setAttribute('dir', 'auto');
    nameEl.replaceWith(inp);
    inp.focus();
    inp.select();
    let done = false;
    const finish = (save) => {
      if (done) return;
      done = true;
      const name = inp.value.trim();
      if (save && name && name !== old) {
        s.title = name;
        send({ cmd: 'session_rename', session: s.id, title: name });
      }
      renderSessions();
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
  window.__renamed = (sid, title, ok) => {
    if (ok) return;
    refreshSidebar();
    setStatus(t('couldNotRenameChat'));
  };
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
    if (!document.hidden && !browserWin()) pollGateway();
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
    if (!document.hidden && !browserWin()) send({ cmd: 'sessions_list' });
  }, 3000);
  // Background terminals can start/finish without a turn (another window, gateway).
  setInterval(() => {
    if (!document.hidden && !browserWin()) send({ cmd: 'bg_procs' });
  }, 3000);
  send({ cmd: 'bg_procs' });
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

  function escH(x) {
    return String(x).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  // Official provider brand marks (lobe-icons static SVG set, MIT); monochrome marks inherit currentColor.
  // Each entry: [lower-case match substrings, inner SVG of a 0 0 24 24 viewBox].
  const PROVIDER_ICONS = [
    ["anthropic claude", "<path d=\"M4.709 15.955l4.72-2.647.08-.23-.08-.128H9.2l-.79-.048-2.698-.073-2.339-.097-2.266-.122-.571-.121L0 11.784l.055-.352.48-.321.686.06 1.52.103 2.278.158 1.652.097 2.449.255h.389l.055-.157-.134-.098-.103-.097-2.358-1.596-2.552-1.688-1.336-.972-.724-.491-.364-.462-.158-1.008.656-.722.881.06.225.061.893.686 1.908 1.476 2.491 1.833.365.304.145-.103.019-.073-.164-.274-1.355-2.446-1.446-2.49-.644-1.032-.17-.619a2.97 2.97 0 01-.104-.729L6.283.134 6.696 0l.996.134.42.364.62 1.414 1.002 2.229 1.555 3.03.456.898.243.832.091.255h.158V9.01l.128-1.706.237-2.095.23-2.695.08-.76.376-.91.747-.492.584.28.48.685-.067.444-.286 1.851-.559 2.903-.364 1.942h.212l.243-.242.985-1.306 1.652-2.064.73-.82.85-.904.547-.431h1.033l.76 1.129-.34 1.166-1.064 1.347-.881 1.142-1.264 1.7-.79 1.36.073.11.188-.02 2.856-.606 1.543-.28 1.841-.315.833.388.091.395-.328.807-1.969.486-2.309.462-3.439.813-.042.03.049.061 1.549.146.662.036h1.622l3.02.225.79.522.474.638-.079.485-1.215.62-1.64-.389-3.829-.91-1.312-.329h-.182v.11l1.093 1.068 2.006 1.81 2.509 2.33.127.578-.322.455-.34-.049-2.205-1.657-.851-.747-1.926-1.62h-.128v.17l.444.649 2.345 3.521.122 1.08-.17.353-.608.213-.668-.122-1.374-1.925-1.415-2.167-1.143-1.943-.14.08-.674 7.254-.316.37-.729.28-.607-.461-.322-.747.322-1.476.389-1.924.315-1.53.286-1.9.17-.632-.012-.042-.14.018-1.434 1.967-2.18 2.945-1.726 1.845-.414.164-.717-.37.067-.662.401-.589 2.388-3.036 1.44-1.882.93-1.086-.006-.158h-.055L4.132 18.56l-1.13.146-.487-.456.061-.746.231-.243 1.908-1.312-.006.006z\" fill=\"#D97757\" fill-rule=\"nonzero\"></path>"],
    ["openai gpt codex chatgpt whisper dall-e tts-1 o1 o3 o4", "<g fill=\"currentColor\" fill-rule=\"evenodd\"><path d=\"M9.205 8.658v-2.26c0-.19.072-.333.238-.428l4.543-2.616c.619-.357 1.356-.523 2.117-.523 2.854 0 4.662 2.212 4.662 4.566 0 .167 0 .357-.024.547l-4.71-2.759a.797.797 0 00-.856 0l-5.97 3.473zm10.609 8.8V12.06c0-.333-.143-.57-.429-.737l-5.97-3.473 1.95-1.118a.433.433 0 01.476 0l4.543 2.617c1.309.76 2.189 2.378 2.189 3.948 0 1.808-1.07 3.473-2.76 4.163zM7.802 12.703l-1.95-1.142c-.167-.095-.239-.238-.239-.428V5.899c0-2.545 1.95-4.472 4.591-4.472 1 0 1.927.333 2.712.928L8.23 5.067c-.285.166-.428.404-.428.737v6.898zM12 15.128l-2.795-1.57v-3.33L12 8.658l2.795 1.57v3.33L12 15.128zm1.796 7.23c-1 0-1.927-.332-2.712-.927l4.686-2.712c.285-.166.428-.404.428-.737v-6.898l1.974 1.142c.167.095.238.238.238.428v5.233c0 2.545-1.974 4.472-4.614 4.472zm-5.637-5.303l-4.544-2.617c-1.308-.761-2.188-2.378-2.188-3.948A4.482 4.482 0 014.21 6.327v5.423c0 .333.143.571.428.738l5.947 3.449-1.95 1.118a.432.432 0 01-.476 0zm-.262 3.9c-2.688 0-4.662-2.021-4.662-4.519 0-.19.024-.38.047-.57l4.686 2.71c.286.167.571.167.856 0l5.97-3.448v2.26c0 .19-.07.333-.237.428l-4.543 2.616c-.619.357-1.356.523-2.117.523zm5.899 2.83a5.947 5.947 0 005.827-4.756C22.287 18.339 24 15.84 24 13.296c0-1.665-.713-3.282-1.998-4.448.119-.5.19-.999.19-1.498 0-3.401-2.759-5.947-5.946-5.947-.642 0-1.26.095-1.88.31A5.962 5.962 0 0010.205 0a5.947 5.947 0 00-5.827 4.757C1.713 5.447 0 7.945 0 10.49c0 1.666.713 3.283 1.998 4.448-.119.5-.19 1-.19 1.499 0 3.401 2.759 5.946 5.946 5.946.642 0 1.26-.095 1.88-.309a5.96 5.96 0 004.162 1.713z\"></path></g>"],
    ["google gemini gemma veo imagen", "<path d=\"M20.616 10.835a14.147 14.147 0 01-4.45-3.001 14.111 14.111 0 01-3.678-6.452.503.503 0 00-.975 0 14.134 14.134 0 01-3.679 6.452 14.155 14.155 0 01-4.45 3.001c-.65.28-1.318.505-2.002.678a.502.502 0 000 .975c.684.172 1.35.397 2.002.677a14.147 14.147 0 014.45 3.001 14.112 14.112 0 013.679 6.453.502.502 0 00.975 0c.172-.685.397-1.351.677-2.003a14.145 14.145 0 013.001-4.45 14.113 14.113 0 016.453-3.678.503.503 0 000-.975 13.245 13.245 0 01-2.003-.678z\" fill=\"#3186FF\"></path><path d=\"M20.616 10.835a14.147 14.147 0 01-4.45-3.001 14.111 14.111 0 01-3.678-6.452.503.503 0 00-.975 0 14.134 14.134 0 01-3.679 6.452 14.155 14.155 0 01-4.45 3.001c-.65.28-1.318.505-2.002.678a.502.502 0 000 .975c.684.172 1.35.397 2.002.677a14.147 14.147 0 014.45 3.001 14.112 14.112 0 013.679 6.453.502.502 0 00.975 0c.172-.685.397-1.351.677-2.003a14.145 14.145 0 013.001-4.45 14.113 14.113 0 016.453-3.678.503.503 0 000-.975 13.245 13.245 0 01-2.003-.678z\" fill=\"url(#lobe-icons-gemini-0-_R_0_)\"></path><path d=\"M20.616 10.835a14.147 14.147 0 01-4.45-3.001 14.111 14.111 0 01-3.678-6.452.503.503 0 00-.975 0 14.134 14.134 0 01-3.679 6.452 14.155 14.155 0 01-4.45 3.001c-.65.28-1.318.505-2.002.678a.502.502 0 000 .975c.684.172 1.35.397 2.002.677a14.147 14.147 0 014.45 3.001 14.112 14.112 0 013.679 6.453.502.502 0 00.975 0c.172-.685.397-1.351.677-2.003a14.145 14.145 0 013.001-4.45 14.113 14.113 0 016.453-3.678.503.503 0 000-.975 13.245 13.245 0 01-2.003-.678z\" fill=\"url(#lobe-icons-gemini-1-_R_0_)\"></path><path d=\"M20.616 10.835a14.147 14.147 0 01-4.45-3.001 14.111 14.111 0 01-3.678-6.452.503.503 0 00-.975 0 14.134 14.134 0 01-3.679 6.452 14.155 14.155 0 01-4.45 3.001c-.65.28-1.318.505-2.002.678a.502.502 0 000 .975c.684.172 1.35.397 2.002.677a14.147 14.147 0 014.45 3.001 14.112 14.112 0 013.679 6.453.502.502 0 00.975 0c.172-.685.397-1.351.677-2.003a14.145 14.145 0 013.001-4.45 14.113 14.113 0 016.453-3.678.503.503 0 000-.975 13.245 13.245 0 01-2.003-.678z\" fill=\"url(#lobe-icons-gemini-2-_R_0_)\"></path><defs><linearGradient gradientUnits=\"userSpaceOnUse\" id=\"lobe-icons-gemini-0-_R_0_\" x1=\"7\" x2=\"11\" y1=\"15.5\" y2=\"12\"><stop stop-color=\"#08B962\"></stop><stop offset=\"1\" stop-color=\"#08B962\" stop-opacity=\"0\"></stop></linearGradient><linearGradient gradientUnits=\"userSpaceOnUse\" id=\"lobe-icons-gemini-1-_R_0_\" x1=\"8\" x2=\"11.5\" y1=\"5.5\" y2=\"11\"><stop stop-color=\"#F94543\"></stop><stop offset=\"1\" stop-color=\"#F94543\" stop-opacity=\"0\"></stop></linearGradient><linearGradient gradientUnits=\"userSpaceOnUse\" id=\"lobe-icons-gemini-2-_R_0_\" x1=\"3.5\" x2=\"17.5\" y1=\"13.5\" y2=\"12\"><stop stop-color=\"#FABC12\"></stop><stop offset=\".46\" stop-color=\"#FABC12\" stop-opacity=\"0\"></stop></linearGradient></defs>"],
    ["deepseek", "<path d=\"M23.748 4.482c-.254-.124-.364.113-.512.234-.051.039-.094.09-.137.136-.372.397-.806.657-1.373.626-.829-.046-1.537.214-2.163.848-.133-.782-.575-1.248-1.247-1.548-.352-.156-.708-.311-.955-.65-.172-.241-.219-.51-.305-.774-.055-.16-.11-.323-.293-.35-.2-.031-.278.136-.356.276-.313.572-.434 1.202-.422 1.84.027 1.436.633 2.58 1.838 3.393.137.093.172.187.129.323-.082.28-.18.552-.266.833-.055.179-.137.217-.329.14a5.526 5.526 0 01-1.736-1.18c-.857-.828-1.631-1.742-2.597-2.458a11.365 11.365 0 00-.689-.471c-.985-.957.13-1.743.388-1.836.27-.098.093-.432-.779-.428-.872.004-1.67.295-2.687.684a3.055 3.055 0 01-.465.137 9.597 9.597 0 00-2.883-.102c-1.885.21-3.39 1.102-4.497 2.623C.082 8.606-.231 10.684.152 12.85c.403 2.284 1.569 4.175 3.36 5.653 1.858 1.533 3.997 2.284 6.438 2.14 1.482-.085 3.133-.284 4.994-1.86.47.234.962.327 1.78.397.63.059 1.236-.03 1.705-.128.735-.156.684-.837.419-.961-2.155-1.004-1.682-.595-2.113-.926 1.096-1.296 2.746-2.642 3.392-7.003.05-.347.007-.565 0-.845-.004-.17.035-.237.23-.256a4.173 4.173 0 001.545-.475c1.396-.763 1.96-2.015 2.093-3.517.02-.23-.004-.467-.247-.588zM11.581 18c-2.089-1.642-3.102-2.183-3.52-2.16-.392.024-.321.471-.235.763.09.288.207.486.371.739.114.167.192.416-.113.603-.673.416-1.842-.14-1.897-.167-1.361-.802-2.5-1.86-3.301-3.307-.774-1.393-1.224-2.887-1.298-4.482-.02-.386.093-.522.477-.592a4.696 4.696 0 011.529-.039c2.132.312 3.946 1.265 5.468 2.774.868.86 1.525 1.887 2.202 2.891.72 1.066 1.494 2.082 2.48 2.914.348.292.625.514.891.677-.802.09-2.14.11-3.054-.614zm1-6.44a.306.306 0 01.415-.287.302.302 0 01.2.288.306.306 0 01-.31.307.303.303 0 01-.304-.308zm3.11 1.596c-.2.081-.399.151-.59.16a1.245 1.245 0 01-.798-.254c-.274-.23-.47-.358-.552-.758a1.73 1.73 0 01.016-.588c.07-.327-.008-.537-.239-.727-.187-.156-.426-.199-.688-.199a.559.559 0 01-.254-.078c-.11-.054-.2-.19-.114-.358.028-.054.16-.186.192-.21.356-.202.767-.136 1.146.016.352.144.618.408 1.001.782.391.451.462.576.685.914.176.265.336.537.445.848.067.195-.019.354-.25.452z\" fill=\"#4D6BFE\"></path>"],
    ["xai grok", "<g fill=\"currentColor\" fill-rule=\"evenodd\"><path d=\"M6.469 8.776L16.512 23h-4.464L2.005 8.776H6.47zm-.004 7.9l2.233 3.164L6.467 23H2l4.465-6.324zM22 2.582V23h-3.659V7.764L22 2.582zM22 1l-9.952 14.095-2.233-3.163L17.533 1H22z\"></path></g>"],
    ["groq", "<g fill=\"currentColor\" fill-rule=\"evenodd\"><path d=\"M12.036 2c-3.853-.035-7 3-7.036 6.781-.035 3.782 3.055 6.872 6.908 6.907h2.42v-2.566h-2.292c-2.407.028-4.38-1.866-4.408-4.23-.029-2.362 1.901-4.298 4.308-4.326h.1c2.407 0 4.358 1.915 4.365 4.278v6.305c0 2.342-1.944 4.25-4.323 4.279a4.375 4.375 0 01-3.033-1.252l-1.851 1.818A7 7 0 0012.029 22h.092c3.803-.056 6.858-3.083 6.879-6.816v-6.5C18.907 4.963 15.817 2 12.036 2z\"></path></g>"],
    ["mistral", "<path d=\"M3.428 3.4h3.429v3.428H3.428V3.4zm13.714 0h3.43v3.428h-3.43V3.4z\" fill=\"gold\"></path><path d=\"M3.428 6.828h6.857v3.429H3.429V6.828zm10.286 0h6.857v3.429h-6.857V6.828z\" fill=\"#FFAF00\"></path><path d=\"M3.428 10.258h17.144v3.428H3.428v-3.428z\" fill=\"#FF8205\"></path><path d=\"M3.428 13.686h3.429v3.428H3.428v-3.428zm6.858 0h3.429v3.428h-3.429v-3.428zm6.856 0h3.43v3.428h-3.43v-3.428z\" fill=\"#FA500F\"></path><path d=\"M0 17.114h10.286v3.429H0v-3.429zm13.714 0H24v3.429H13.714v-3.429z\" fill=\"#E10500\"></path>"],
    ["qwen tongyi", "<path d=\"M19.713 2.825h-5.907c0-.251-.066-.503-.196-.728L12.819.728A1.46 1.46 0 0 0 11.559 0h-1.58c-.52 0-1 .275-1.26.728l-2.42 4.19a1.45 1.45 0 0 0 0 1.453l.791 1.37c.26.448.74.727 1.26.727h11.36c.52 0 1-.275 1.26-.728l.79-1.37a1.45 1.45 0 0 0 0-1.451l-.79-1.37a1.46 1.46 0 0 0-1.26-.728zM.195 9.905l2.951 5.115a1.46 1.46 0 0 0-.531.531l-.791 1.37a1.45 1.45 0 0 0 0 1.452l.79 1.37c.26.448.74.727 1.26.727h4.84c.52 0 1-.275 1.26-.728l.79-1.37a1.45 1.45 0 0 0 0-1.451L5.086 7.083a1.46 1.46 0 0 0-1.26-.728h-1.58c-.52 0-1 .276-1.26.728l-.79 1.37a1.45 1.45 0 0 0 0 1.452m15.888 13.367 2.951-5.115c.217.125.469.196.728.196h1.582c.52 0 1-.275 1.26-.728l.79-1.37a1.45 1.45 0 0 0 0-1.451l-2.42-4.191a1.46 1.46 0 0 0-1.259-.728h-1.582c-.52 0-1 .276-1.259.728l-5.678 9.838a1.45 1.45 0 0 0 0 1.452l.79 1.37c.26.448.74.727 1.26.727h1.582c.52 0 1-.275 1.26-.728z\" fill=\"#082dff\"></path>"],
    ["kimi moonshot", "<path d=\"M21.846 0a1.923 1.923 0 110 3.846H20.15a.226.226 0 01-.227-.226V1.923C19.923.861 20.784 0 21.846 0z\" fill=\"#1783FF\"></path><path d=\"M11.065 11.199l7.257-7.2c.137-.136.06-.41-.116-.41H14.3a.164.164 0 00-.117.051l-7.82 7.756c-.122.12-.302.013-.302-.179V3.82c0-.127-.083-.23-.185-.23H3.186c-.103 0-.186.103-.186.23V19.77c0 .128.083.23.186.23h2.69c.103 0 .186-.102.186-.23v-3.25c0-.069.025-.135.069-.178l2.424-2.406a.158.158 0 01.205-.023l6.484 4.772a7.677 7.677 0 003.453 1.283c.108.012.2-.095.2-.23v-3.06c0-.117-.07-.212-.164-.227a5.028 5.028 0 01-2.027-.807l-5.613-4.064c-.117-.078-.132-.279-.028-.381z\" fill=\"currentColor\"></path>"],
    ["zhipu glm", "<path d=\"M11.991 23.503a.24.24 0 00-.244.248.24.24 0 00.244.249.24.24 0 00.245-.249.24.24 0 00-.22-.247l-.025-.001zM9.671 5.365a1.697 1.697 0 011.099 2.132l-.071.172-.016.04-.018.054c-.07.16-.104.32-.104.498-.035.71.47 1.279 1.186 1.314h.366c1.309.053 2.338 1.173 2.286 2.523-.052 1.332-1.152 2.38-2.478 2.327h-.174c-.715.018-1.274.64-1.239 1.368 0 .124.018.23.053.337.209.373.54.658.96.8.75.23 1.517-.125 1.9-.782l.018-.035c.402-.64 1.17-.96 1.92-.711.854.284 1.378 1.226 1.099 2.167a1.661 1.661 0 01-2.077 1.102 1.711 1.711 0 01-.907-.711l-.017-.035c-.2-.323-.463-.58-.851-.711l-.056-.018a1.646 1.646 0 00-1.954.746 1.66 1.66 0 01-1.065.764 1.677 1.677 0 01-1.989-1.279c-.209-.906.332-1.83 1.257-2.043a1.51 1.51 0 01.296-.035h.018c.68-.071 1.151-.622 1.116-1.333a1.307 1.307 0 00-.227-.693 2.515 2.515 0 01-.366-1.403 2.39 2.39 0 01.366-1.208c.14-.195.21-.444.227-.693.018-.71-.506-1.261-1.186-1.332l-.07-.018a1.43 1.43 0 01-.299-.07l-.05-.019a1.7 1.7 0 01-1.047-2.114 1.68 1.68 0 012.094-1.101zm-5.575 10.11c.26-.264.639-.367.994-.27.355.096.633.379.728.74.095.362-.007.748-.267 1.013-.402.41-1.053.41-1.455 0a1.062 1.062 0 010-1.482zm14.845-.294c.359-.09.738.024.992.297.254.274.344.665.237 1.025-.107.36-.396.634-.756.718-.551.128-1.1-.22-1.23-.781a1.05 1.05 0 01.757-1.26zm-.064-4.39c.314.32.49.753.49 1.206 0 .452-.176.886-.49 1.206-.315.32-.74.5-1.185.5-.444 0-.87-.18-1.184-.5a1.727 1.727 0 010-2.412 1.654 1.654 0 012.369 0zm-11.243.163c.364.484.447 1.128.218 1.691a1.665 1.665 0 01-2.188.923c-.855-.36-1.26-1.358-.907-2.228a1.68 1.68 0 011.33-1.038c.593-.08 1.183.169 1.547.652zm11.545-4.221c.368 0 .708.2.892.524.184.324.184.724 0 1.048a1.026 1.026 0 01-.892.524c-.568 0-1.03-.47-1.03-1.048 0-.579.462-1.048 1.03-1.048zm-14.358 0c.368 0 .707.2.891.524.184.324.184.724 0 1.048a1.026 1.026 0 01-.891.524c-.569 0-1.03-.47-1.03-1.048 0-.579.461-1.048 1.03-1.048zm10.031-1.475c.925 0 1.675.764 1.675 1.706s-.75 1.705-1.675 1.705-1.674-.763-1.674-1.705c0-.942.75-1.706 1.674-1.706zm-2.626-.684c.362-.082.653-.356.761-.718a1.062 1.062 0 00-.238-1.028 1.017 1.017 0 00-.996-.294c-.547.14-.881.7-.752 1.257.13.558.675.907 1.225.783zm0 16.876c.359-.087.644-.36.75-.72a1.062 1.062 0 00-.237-1.019 1.018 1.018 0 00-.985-.301 1.037 1.037 0 00-.762.717c-.108.361-.017.754.239 1.028.245.263.606.377.953.305l.043-.01zM17.19 3.5a.631.631 0 00.628-.64c0-.355-.279-.64-.628-.64a.631.631 0 00-.628.64c0 .355.28.64.628.64zm-10.38 0a.631.631 0 00.628-.64c0-.355-.28-.64-.628-.64a.631.631 0 00-.628.64c0 .355.279.64.628.64zm-5.182 7.852a.631.631 0 00-.628.64c0 .354.28.639.628.639a.63.63 0 00.627-.606l.001-.034a.62.62 0 00-.628-.64zm5.182 9.13a.631.631 0 00-.628.64c0 .355.279.64.628.64a.631.631 0 00.628-.64c0-.355-.28-.64-.628-.64zm10.38.018a.631.631 0 00-.628.64c0 .355.28.64.628.64a.631.631 0 00.628-.64c0-.355-.279-.64-.628-.64zm5.182-9.148a.631.631 0 00-.628.64c0 .354.279.639.628.639a.631.631 0 00.628-.64c0-.355-.28-.64-.628-.64zm-.384-4.992a.24.24 0 00.244-.249.24.24 0 00-.244-.249.24.24 0 00-.244.249c0 .142.122.249.244.249zM11.991.497a.24.24 0 00.245-.248A.24.24 0 0011.99 0a.24.24 0 00-.244.249c0 .133.108.236.223.247l.021.001zM2.011 6.36a.24.24 0 00.245-.249.24.24 0 00-.244-.249.24.24 0 00-.244.249.24.24 0 00.244.249zm0 11.263a.24.24 0 00-.243.248.24.24 0 00.244.249.24.24 0 00.244-.249.252.252 0 00-.244-.248zm19.995-.018a.24.24 0 00-.245.248.24.24 0 00.245.25.24.24 0 00.244-.25.252.252 0 00-.244-.248z\" fill=\"#3859FF\" fill-rule=\"nonzero\"></path>"],
    ["minimax", "<defs><linearGradient id=\"lobe-icons-minimax-_R_0_\" x1=\"0%\" x2=\"100.182%\" y1=\"50.057%\" y2=\"50.057%\"><stop offset=\"0%\" stop-color=\"#E2167E\"></stop><stop offset=\"100%\" stop-color=\"#FE603C\"></stop></linearGradient></defs><path d=\"M16.278 2c1.156 0 2.093.927 2.093 2.07v12.501a.74.74 0 00.744.709.74.74 0 00.743-.709V9.099a2.06 2.06 0 012.071-2.049A2.06 2.06 0 0124 9.1v6.561a.649.649 0 01-.652.645.649.649 0 01-.653-.645V9.1a.762.762 0 00-.766-.758.762.762 0 00-.766.758v7.472a2.037 2.037 0 01-2.048 2.026 2.037 2.037 0 01-2.048-2.026v-12.5a.785.785 0 00-.788-.753.785.785 0 00-.789.752l-.001 15.904A2.037 2.037 0 0113.441 22a2.037 2.037 0 01-2.048-2.026V18.04c0-.356.292-.645.652-.645.36 0 .652.289.652.645v1.934c0 .263.142.506.372.638.23.131.514.131.744 0a.734.734 0 00.372-.638V4.07c0-1.143.937-2.07 2.093-2.07zm-5.674 0c1.156 0 2.093.927 2.093 2.07v11.523a.648.648 0 01-.652.645.648.648 0 01-.652-.645V4.07a.785.785 0 00-.789-.78.785.785 0 00-.789.78v14.013a2.06 2.06 0 01-2.07 2.048 2.06 2.06 0 01-2.071-2.048V9.1a.762.762 0 00-.766-.758.762.762 0 00-.766.758v3.8a2.06 2.06 0 01-2.071 2.049A2.06 2.06 0 010 12.9v-1.378c0-.357.292-.646.652-.646.36 0 .653.29.653.646V12.9c0 .418.343.757.766.757s.766-.339.766-.757V9.099a2.06 2.06 0 012.07-2.048 2.06 2.06 0 012.071 2.048v8.984c0 .419.343.758.767.758.423 0 .766-.339.766-.758V4.07c0-1.143.937-2.07 2.093-2.07z\" fill=\"url(#lobe-icons-minimax-_R_0_)\" fill-rule=\"nonzero\"></path>"],
    ["ollama", "<g fill=\"currentColor\" fill-rule=\"evenodd\"><path d=\"M7.905 1.09c.216.085.411.225.588.41.295.306.544.744.734 1.263.191.522.315 1.1.362 1.68a5.054 5.054 0 012.049-.636l.051-.004c.87-.07 1.73.087 2.48.474.101.053.2.11.297.17.05-.569.172-1.134.36-1.644.19-.52.439-.957.733-1.264a1.67 1.67 0 01.589-.41c.257-.1.53-.118.796-.042.401.114.745.368 1.016.737.248.337.434.769.561 1.287.23.934.27 2.163.115 3.645l.053.04.026.019c.757.576 1.284 1.397 1.563 2.35.435 1.487.216 3.155-.534 4.088l-.018.021.002.003c.417.762.67 1.567.724 2.4l.002.03c.064 1.065-.2 2.137-.814 3.19l-.007.01.01.024c.472 1.157.62 2.322.438 3.486l-.006.039a.651.651 0 01-.747.536.648.648 0 01-.54-.742c.167-1.033.01-2.069-.48-3.123a.643.643 0 01.04-.617l.004-.006c.604-.924.854-1.83.8-2.72-.046-.779-.325-1.544-.8-2.273a.644.644 0 01.18-.886l.009-.006c.243-.159.467-.565.58-1.12a4.229 4.229 0 00-.095-1.974c-.205-.7-.58-1.284-1.105-1.683-.595-.454-1.383-.673-2.38-.61a.653.653 0 01-.632-.371c-.314-.665-.772-1.141-1.343-1.436a3.288 3.288 0 00-1.772-.332c-1.245.099-2.343.801-2.67 1.686a.652.652 0 01-.61.425c-1.067.002-1.893.252-2.497.703-.522.39-.878.935-1.066 1.588a4.07 4.07 0 00-.068 1.886c.112.558.331 1.02.582 1.269l.008.007c.212.207.257.53.109.785-.36.622-.629 1.549-.673 2.44-.05 1.018.186 1.902.719 2.536l.016.019a.643.643 0 01.095.69c-.576 1.236-.753 2.252-.562 3.052a.652.652 0 01-1.269.298c-.243-1.018-.078-2.184.473-3.498l.014-.035-.008-.012a4.339 4.339 0 01-.598-1.309l-.005-.019a5.764 5.764 0 01-.177-1.785c.044-.91.278-1.842.622-2.59l.012-.026-.002-.002c-.293-.418-.51-.953-.63-1.545l-.005-.024a5.352 5.352 0 01.093-2.49c.262-.915.777-1.701 1.536-2.269.06-.045.123-.09.186-.132-.159-1.493-.119-2.73.112-3.67.127-.518.314-.95.562-1.287.27-.368.614-.622 1.015-.737.266-.076.54-.059.797.042zm4.116 9.09c.936 0 1.8.313 2.446.855.63.527 1.005 1.235 1.005 1.94 0 .888-.406 1.58-1.133 2.022-.62.375-1.451.557-2.403.557-1.009 0-1.871-.259-2.493-.734-.617-.47-.963-1.13-.963-1.845 0-.707.398-1.417 1.056-1.946.668-.537 1.55-.849 2.485-.849zm0 .896a3.07 3.07 0 00-1.916.65c-.461.37-.722.835-.722 1.25 0 .428.21.829.61 1.134.455.347 1.124.548 1.943.548.799 0 1.473-.147 1.932-.426.463-.28.7-.686.7-1.257 0-.423-.246-.89-.683-1.256-.484-.405-1.14-.643-1.864-.643zm.662 1.21l.004.004c.12.151.095.37-.056.49l-.292.23v.446a.375.375 0 01-.376.373.375.375 0 01-.376-.373v-.46l-.271-.218a.347.347 0 01-.052-.49.353.353 0 01.494-.051l.215.172.22-.174a.353.353 0 01.49.051zm-5.04-1.919c.478 0 .867.39.867.871a.87.87 0 01-.868.871.87.87 0 01-.867-.87.87.87 0 01.867-.872zm8.706 0c.48 0 .868.39.868.871a.87.87 0 01-.868.871.87.87 0 01-.867-.87.87.87 0 01.867-.872zM7.44 2.3l-.003.002a.659.659 0 00-.285.238l-.005.006c-.138.189-.258.467-.348.832-.17.692-.216 1.631-.124 2.782.43-.128.899-.208 1.404-.237l.01-.001.019-.034c.046-.082.095-.161.148-.239.123-.771.022-1.692-.253-2.444-.134-.364-.297-.65-.453-.813a.628.628 0 00-.107-.09L7.44 2.3zm9.174.04l-.002.001a.628.628 0 00-.107.09c-.156.163-.32.45-.453.814-.29.794-.387 1.776-.23 2.572l.058.097.008.014h.03a5.184 5.184 0 011.466.212c.086-1.124.038-2.043-.128-2.722-.09-.365-.21-.643-.349-.832l-.004-.006a.659.659 0 00-.285-.239h-.004z\"></path></g>"],
    ["meta llama", "<path d=\"M6.897 4h-.024l-.031 2.615h.022c1.715 0 3.046 1.357 5.94 6.246l.175.297.012.02 1.62-2.438-.012-.019a48.763 48.763 0 00-1.098-1.716 28.01 28.01 0 00-1.175-1.629C10.413 4.932 8.812 4 6.896 4z\" fill=\"url(#lobe-icons-meta-0-_R_0_)\"></path><path d=\"M6.873 4C4.95 4.01 3.247 5.258 2.02 7.17a4.352 4.352 0 00-.01.017l2.254 1.231.011-.017c.718-1.083 1.61-1.774 2.568-1.785h.021L6.896 4h-.023z\" fill=\"url(#lobe-icons-meta-1-_R_0_)\"></path><path d=\"M2.019 7.17l-.011.017C1.2 8.447.598 9.995.274 11.664l-.005.022 2.534.6.004-.022c.27-1.467.786-2.828 1.456-3.845l.011-.017L2.02 7.17z\" fill=\"url(#lobe-icons-meta-2-_R_0_)\"></path><path d=\"M2.807 12.264l-2.533-.6-.005.022c-.177.918-.267 1.851-.269 2.786v.023l2.598.233v-.023a12.591 12.591 0 01.21-2.44z\" fill=\"url(#lobe-icons-meta-3-_R_0_)\"></path><path d=\"M2.677 15.537a5.462 5.462 0 01-.079-.813v-.022L0 14.468v.024a8.89 8.89 0 00.146 1.652l2.535-.585a4.106 4.106 0 01-.004-.022z\" fill=\"url(#lobe-icons-meta-4-_R_0_)\"></path><path d=\"M3.27 16.89c-.284-.31-.484-.756-.589-1.328l-.004-.021-2.535.585.004.021c.192 1.01.568 1.85 1.106 2.487l.014.017 2.018-1.745a2.106 2.106 0 01-.015-.016z\" fill=\"url(#lobe-icons-meta-5-_R_0_)\"></path><path d=\"M10.78 9.654c-1.528 2.35-2.454 3.825-2.454 3.825-2.035 3.2-2.739 3.917-3.871 3.917a1.545 1.545 0 01-1.186-.508l-2.017 1.744.014.017C2.01 19.518 3.058 20 4.356 20c1.963 0 3.374-.928 5.884-5.33l1.766-3.13a41.283 41.283 0 00-1.227-1.886z\" fill=\"#0082FB\"></path><path d=\"M13.502 5.946l-.016.016c-.4.43-.786.908-1.16 1.416.378.483.768 1.024 1.175 1.63.48-.743.928-1.345 1.367-1.807l.016-.016-1.382-1.24z\" fill=\"url(#lobe-icons-meta-6-_R_0_)\"></path><path d=\"M20.918 5.713C19.853 4.633 18.583 4 17.225 4c-1.432 0-2.637.787-3.723 1.944l-.016.016 1.382 1.24.016-.017c.715-.747 1.408-1.12 2.176-1.12.826 0 1.6.39 2.27 1.075l.015.016 1.589-1.425-.016-.016z\" fill=\"#0082FB\"></path><path d=\"M23.998 14.125c-.06-3.467-1.27-6.566-3.064-8.396l-.016-.016-1.588 1.424.015.016c1.35 1.392 2.277 3.98 2.361 6.971v.023h2.292v-.022z\" fill=\"url(#lobe-icons-meta-7-_R_0_)\"></path><path d=\"M23.998 14.15v-.023h-2.292v.022c.004.14.006.282.006.424 0 .815-.121 1.474-.368 1.95l-.011.022 1.708 1.782.013-.02c.62-.96.946-2.293.946-3.91 0-.083 0-.165-.002-.247z\" fill=\"url(#lobe-icons-meta-8-_R_0_)\"></path><path d=\"M21.344 16.52l-.011.02c-.214.402-.519.67-.917.787l.778 2.462a3.493 3.493 0 00.438-.182 3.558 3.558 0 001.366-1.218l.044-.065.012-.02-1.71-1.784z\" fill=\"url(#lobe-icons-meta-9-_R_0_)\"></path><path d=\"M19.92 17.393c-.262 0-.492-.039-.718-.14l-.798 2.522c.449.153.927.222 1.46.222.492 0 .943-.073 1.352-.215l-.78-2.462c-.167.05-.341.075-.517.073z\" fill=\"url(#lobe-icons-meta-10-_R_0_)\"></path><path d=\"M18.323 16.534l-.014-.017-1.836 1.914.016.017c.637.682 1.246 1.105 1.937 1.337l.797-2.52c-.291-.125-.573-.353-.9-.731z\" fill=\"url(#lobe-icons-meta-11-_R_0_)\"></path><path d=\"M18.309 16.515c-.55-.642-1.232-1.712-2.303-3.44l-1.396-2.336-.011-.02-1.62 2.438.012.02.989 1.668c.959 1.61 1.74 2.774 2.493 3.585l.016.016 1.834-1.914a2.353 2.353 0 01-.014-.017z\" fill=\"url(#lobe-icons-meta-12-_R_0_)\"></path><defs><linearGradient id=\"lobe-icons-meta-0-_R_0_\" x1=\"75.897%\" x2=\"26.312%\" y1=\"89.199%\" y2=\"12.194%\"><stop offset=\".06%\" stop-color=\"#0867DF\"></stop><stop offset=\"45.39%\" stop-color=\"#0668E1\"></stop><stop offset=\"85.91%\" stop-color=\"#0064E0\"></stop></linearGradient><linearGradient id=\"lobe-icons-meta-1-_R_0_\" x1=\"21.67%\" x2=\"97.068%\" y1=\"75.874%\" y2=\"23.985%\"><stop offset=\"13.23%\" stop-color=\"#0064DF\"></stop><stop offset=\"99.88%\" stop-color=\"#0064E0\"></stop></linearGradient><linearGradient id=\"lobe-icons-meta-2-_R_0_\" x1=\"38.263%\" x2=\"60.895%\" y1=\"89.127%\" y2=\"16.131%\"><stop offset=\"1.47%\" stop-color=\"#0072EC\"></stop><stop offset=\"68.81%\" stop-color=\"#0064DF\"></stop></linearGradient><linearGradient id=\"lobe-icons-meta-3-_R_0_\" x1=\"47.032%\" x2=\"52.15%\" y1=\"90.19%\" y2=\"15.745%\"><stop offset=\"7.31%\" stop-color=\"#007CF6\"></stop><stop offset=\"99.43%\" stop-color=\"#0072EC\"></stop></linearGradient><linearGradient id=\"lobe-icons-meta-4-_R_0_\" x1=\"52.155%\" x2=\"47.591%\" y1=\"58.301%\" y2=\"37.004%\"><stop offset=\"7.31%\" stop-color=\"#007FF9\"></stop><stop offset=\"100%\" stop-color=\"#007CF6\"></stop></linearGradient><linearGradient id=\"lobe-icons-meta-5-_R_0_\" x1=\"37.689%\" x2=\"61.961%\" y1=\"12.502%\" y2=\"63.624%\"><stop offset=\"7.31%\" stop-color=\"#007FF9\"></stop><stop offset=\"100%\" stop-color=\"#0082FB\"></stop></linearGradient><linearGradient id=\"lobe-icons-meta-6-_R_0_\" x1=\"34.808%\" x2=\"62.313%\" y1=\"68.859%\" y2=\"23.174%\"><stop offset=\"27.99%\" stop-color=\"#007FF8\"></stop><stop offset=\"91.41%\" stop-color=\"#0082FB\"></stop></linearGradient><linearGradient id=\"lobe-icons-meta-7-_R_0_\" x1=\"43.762%\" x2=\"57.602%\" y1=\"6.235%\" y2=\"98.514%\"><stop offset=\"0%\" stop-color=\"#0082FB\"></stop><stop offset=\"99.95%\" stop-color=\"#0081FA\"></stop></linearGradient><linearGradient id=\"lobe-icons-meta-8-_R_0_\" x1=\"60.055%\" x2=\"39.88%\" y1=\"4.661%\" y2=\"69.077%\"><stop offset=\"6.19%\" stop-color=\"#0081FA\"></stop><stop offset=\"100%\" stop-color=\"#0080F9\"></stop></linearGradient><linearGradient id=\"lobe-icons-meta-9-_R_0_\" x1=\"30.282%\" x2=\"61.081%\" y1=\"59.32%\" y2=\"33.244%\"><stop offset=\"0%\" stop-color=\"#027AF3\"></stop><stop offset=\"100%\" stop-color=\"#0080F9\"></stop></linearGradient><linearGradient id=\"lobe-icons-meta-10-_R_0_\" x1=\"20.433%\" x2=\"82.112%\" y1=\"50.001%\" y2=\"50.001%\"><stop offset=\"0%\" stop-color=\"#0377EF\"></stop><stop offset=\"99.94%\" stop-color=\"#0279F1\"></stop></linearGradient><linearGradient id=\"lobe-icons-meta-11-_R_0_\" x1=\"40.303%\" x2=\"72.394%\" y1=\"35.298%\" y2=\"57.811%\"><stop offset=\".19%\" stop-color=\"#0471E9\"></stop><stop offset=\"100%\" stop-color=\"#0377EF\"></stop></linearGradient><linearGradient id=\"lobe-icons-meta-12-_R_0_\" x1=\"32.254%\" x2=\"68.003%\" y1=\"19.719%\" y2=\"84.908%\"><stop offset=\"27.65%\" stop-color=\"#0867DF\"></stop><stop offset=\"100%\" stop-color=\"#0471E9\"></stop></linearGradient></defs>"],
    ["cohere", "<path clip-rule=\"evenodd\" d=\"M8.128 14.099c.592 0 1.77-.033 3.398-.703 1.897-.781 5.672-2.2 8.395-3.656 1.905-1.018 2.74-2.366 2.74-4.18A4.56 4.56 0 0018.1 1H7.549A6.55 6.55 0 001 7.55c0 3.617 2.745 6.549 7.128 6.549z\" fill=\"#39594D\" fill-rule=\"evenodd\"></path><path clip-rule=\"evenodd\" d=\"M9.912 18.61a4.387 4.387 0 012.705-4.052l3.323-1.38c3.361-1.394 7.06 1.076 7.06 4.715a5.104 5.104 0 01-5.105 5.104l-3.597-.001a4.386 4.386 0 01-4.386-4.387z\" fill=\"#D18EE2\" fill-rule=\"evenodd\"></path><path d=\"M4.776 14.962A3.775 3.775 0 001 18.738v.489a3.776 3.776 0 007.551 0v-.49a3.775 3.775 0 00-3.775-3.775z\" fill=\"#FF7759\"></path>"],
    ["perplexity sonar", "<path d=\"M19.785 0v7.272H22.5V17.62h-2.935V24l-7.037-6.194v6.145h-1.091v-6.152L4.392 24v-6.465H1.5V7.188h2.884V0l7.053 6.494V.19h1.09v6.49L19.786 0zm-7.257 9.044v7.319l5.946 5.234V14.44l-5.946-5.397zm-1.099-.08l-5.946 5.398v7.235l5.946-5.234V8.965zm8.136 7.58h1.844V8.349H13.46l6.105 5.54v2.655zm-8.982-8.28H2.59v8.195h1.8v-2.576l6.192-5.62zM5.475 2.476v4.71h5.115l-5.115-4.71zm13.219 0l-5.115 4.71h5.115v-4.71z\" fill=\"#22B8CD\" fill-rule=\"nonzero\"></path>"],
    ["nvidia nemotron", "<path d=\"M10.212 8.976V7.62c.127-.01.256-.017.388-.021 3.596-.117 5.957 3.184 5.957 3.184s-2.548 3.647-5.282 3.647a3.227 3.227 0 01-1.063-.175v-4.109c1.4.174 1.681.812 2.523 2.258l1.873-1.627a4.905 4.905 0 00-3.67-1.846 6.594 6.594 0 00-.729.044m0-4.476v2.025c.13-.01.259-.019.388-.024 5.002-.174 8.261 4.226 8.261 4.226s-3.743 4.69-7.643 4.69c-.338 0-.675-.031-1.007-.092v1.25c.278.038.558.057.838.057 3.629 0 6.253-1.91 8.794-4.169.421.347 2.146 1.193 2.501 1.564-2.416 2.083-8.048 3.763-11.24 3.763-.308 0-.603-.02-.894-.048V19.5H24v-15H10.21zm0 9.756v1.068c-3.356-.616-4.287-4.21-4.287-4.21a7.173 7.173 0 014.287-2.138v1.172h-.005a3.182 3.182 0 00-2.502 1.178s.615 2.276 2.507 2.931m-5.961-3.3c1.436-1.935 3.604-3.148 5.961-3.336V6.523C5.81 6.887 2 10.723 2 10.723s2.158 6.427 8.21 7.015v-1.166C5.77 16 4.25 10.958 4.25 10.958h-.002z\" fill=\"#74B71B\" fill-rule=\"nonzero\"></path>"],
    ["openrouter", "<path d=\"M18.654 3.87a5.087 5.087 0 110 10.174L23.7 19.09c.64.641.187 1.737-.72 1.737H8.48a8.479 8.479 0 010-16.958h10.175zM8.479 7.26a5.087 5.087 0 100 10.176 5.087 5.087 0 000-10.175z\" fill=\"#C8FF00\"></path>"],
    ["opencode", "<g fill=\"currentColor\" fill-rule=\"evenodd\"><path d=\"M16 6H8v12h8V6zm4 16H4V2h16v20z\"></path></g>"],
    ["nous hermes", "<g fill=\"currentColor\" fill-rule=\"evenodd\"><path d=\"M5.938 12.835c.127-.039.285.02.373.143.028.038.036.092.046.14.003.014-.02.033-.04.05-.124-.098-.24-.194-.354-.291-.011-.01-.016-.027-.025-.042zM8.396 9.412c.195-.032.39-.06.588-.05a.54.54 0 01.148.026c.202.071.402.147.601.224.028.01.05.036.075.055l-.013.027a9.203 9.203 0 01-.26-.089c-.115-.038-.213-.077-.315-.098-.25-.05-.25-.046-.292-.014l.574.144c.275.139.55.276.823.417.042.022.09.057.107.098.026.06.063.076.117.072.066-.006.132-.017.213-.027l-.04.086c.051.08.142.02.216.064-.074.13-.247.09-.334.199l.061.074-.12.087c0 .106-.038.168-.306.243l.026.085-.196.042.07.124h-.25l-.007.137c-.081-.01-.161-.018-.244-.027l-.053.123c-.027-.008-.052-.011-.073-.023-.067-.038-.128-.056-.195.006-.019.017-.063.014-.093.008-.026-.006-.05-.029-.07-.042-.11.095-.11.095-.208.003-.057.046-.12.074-.186.011-.063.027-.123-.02-.178-.014-.07.007-.097-.035-.133-.07l-.13.033c-.013-.236-.194-.19-.34-.203.005-.072.05-.092.095-.094a.474.474 0 01.159.022c.164.05.32.12.496.138.203.021.405.029.601-.015.265-.059.52-.149.707-.365.049-.056.083-.127.117-.195.019-.038.02-.084-.02-.116a1.397 1.397 0 00-.382-.217c.024.12-.031.182-.115.221 0 .014-.004.025 0 .03.08.115.084.16-.007.267a1.39 1.39 0 01-.218.211.477.477 0 01-.641-.05 1.36 1.36 0 01-.133-.152c-.078-.107-.076-.108-.033-.236-.165-.08-.128-.226-.104-.364.008-.05.028-.096.049-.163-.04.014-.067.017-.087.032a.897.897 0 00-.316.357c-.007.016-.01.034-.02.047-.012.015-.034.038-.045.035-.02-.006-.037-.027-.05-.045-.008-.012-.007-.032-.012-.057h-.126l.053-.172a14.82 14.82 0 00-.039-.049l.11-.284c-.06.026-.091.044-.124.051-.03.007-.064 0-.095 0 0-.031-.01-.07.004-.092.149-.22.305-.428.593-.476z\"></path><path d=\"M8.06 10.788c-.003-.038-.004-.075.037-.062.016.006.034.048.028.067-.01.04-.038.032-.064-.005z\"></path><path clip-rule=\"evenodd\" d=\"M11.981.009c.226-.012.453-.011.679 0 .247.01.495.024.74.062.401.064.798.157 1.19.273.463.138.92.299 1.356.511a7.31 7.31 0 012.948 2.642c.292.469.536.963.739 1.479.219.556.446 1.11.623 1.683.204.654.329 1.326.458 1.997.097.504.182 1.01.29 1.511.156.722.329 1.44.494 2.16.186.812.4 1.615.63 2.415.102.355.193.713.282 1.072.11.436.202.876.254 1.323.031.278.066.557.073.837a7.56 7.56 0 01-.017.88c-.037.413-.1.818-.226 1.212a5.017 5.017 0 01-.915 1.649l-.13.156.018.023c.043-.023.088-.041.127-.068.2-.138.373-.307.531-.49.4-.46.721-.973.975-1.529a3.59 3.59 0 00.325-1.72c-.024-.424-.097-.834-.3-1.213-.013-.027-.015-.06-.03-.121.05.035.082.048.101.072.107.13.22.258.315.398.33.494.46 1.052.486 1.64a3.75 3.75 0 01-.47 1.97c-.36.655-.887 1.14-1.526 1.506-.193.111-.394.21-.595.308-.157.078-.248.211-.318.365a.522.522 0 00-.033.406.359.359 0 01.013.139c-.005.077-.077.155-.14.162-.054.006-.125-.043-.15-.116a1.206 1.206 0 01-.06-.233c-.04-.314-.155-.6-.308-.87a3.906 3.906 0 00-.73-.91 2.129 2.129 0 00-.897-.524 4.093 4.093 0 00-.692-.131c-.075-.008-.15-.04-.22.01.18.06.363.11.538.18.434.173.82.43 1.18.728.308.255.58.543.794.884.098.155.186.315.227.496.027.123.042.25.067.375.013.062-.002.109-.053.144-.047.033-.122.034-.163-.01a.455.455 0 01-.08-.14c-.03-.073-.038-.159-.078-.225a7.314 7.314 0 00-1.423-1.664c-.16-.137-.329-.26-.537-.323-.376-.114-.753-.203-1.15-.154-.213.025-.427.032-.64.053a1.6 1.6 0 00-.736.278 5.14 5.14 0 00-.834.72c-.329.342-.642.699-.955 1.055-.136.155-.264.319-.314.531a5.227 5.227 0 00-.012.051.096.096 0 01-.09.076h-.31c-.046 0-.082-.048-.072-.094.023-.108.045-.216.07-.324.075-.325.19-.635.368-.917.024-.039.04-.088.104-.08l.01.049.027.077c.28-.435.571-.834.996-1.135.283-.204.584-.378.89-.55a.196.196 0 00-.098-.002c-.162.043-.325.084-.485.134-.402.124-.764.33-1.11.566-.147.1-.298.193-.414.333a7.314 7.314 0 00-1.07 1.767.845.845 0 00-.04.12.075.075 0 01-.072.056h-.494c-.04 0-.062-.051-.036-.082.123-.14.246-.282.377-.415.275-.281.58-.532.777-.884.027-.048.063-.09.095-.135.238-.333.54-.607.818-.902.082-.086.175-.16.26-.24.029-.027.053-.057.079-.085l-.018-.025-.135.041c-.034.017-.07.031-.102.05-.248.144-.494.292-.743.433-.408.23-.825.439-1.209.711-.281.2-.591.358-.889.533-.02.012-.044.015-.08.028-.015-.135.143-.201.108-.336-.033.014-.064.02-.085.038-.111.096-.227.19-.328.296-.148.157-.284.325-.425.488-.125.143-.25.286-.373.431A.153.153 0 019.89 24H8.762a.316.316 0 00.016-.042c.028-.09.085-.172.083-.28-.091-.018-.162.001-.212.077a4.45 4.45 0 00-.136.215c-.01.016-.024.03-.042.03h-.093c-.019 0-.029-.022-.017-.037.071-.088.14-.178.209-.268.001-.002-.006-.012-.012-.024-.014.004-.03.006-.045.013-.176.09-.352.181-.527.274a.363.363 0 01-.168.042H5.202c-.026 0-.039-.036-.019-.053.21-.178.402-.374.558-.605.335-.496.538-1.047.667-1.629.004-.02-.003-.043-.006-.091-.037.048-.059.072-.076.1a1.943 1.943 0 01-.334.415c-.28.258-.59.448-.983.464-.297.012-.588 0-.865-.127-.46-.21-.722-.57-.794-1.072-.025-.17-.017-.171-.182-.219A3.513 3.513 0 011.97 20.6a2.286 2.286 0 01-.808-1.13 3.569 3.569 0 01-.16-1.245c.002-.034.016-.067.024-.1.032.023.046.043.05.066.033.153.059.308.096.46.086.355.257.664.516.92.258.256.571.419.91.532.358.118.717.138 1.07-.016a1.89 1.89 0 00.621-.452c.328-.348.533-.76.648-1.223.009-.034.005-.071.007-.11-.015.006-.026.006-.03.011-.031.05-.064.1-.093.152-.284.502-.679.887-1.196 1.135-.351.17-.718.255-1.11.159a1.607 1.607 0 01-.971-.64 2.006 2.006 0 01-.368-.924 2.903 2.903 0 01.02-.886c.05-.439.466-1.17.742-1.271-.02.063-.035.112-.053.16-.043.116-.097.227-.13.345a1.901 1.901 0 00-.05.82c.033.212.09.416.204.6.147.236.346.407.62.465.11.023.225.014.338.018a.576.576 0 00.386-.131c.164-.128.282-.292.366-.481.168-.375.24-.777.309-1.179.05-.296.093-.594.133-.893.039-.281.071-.563.104-.845.026-.232.048-.464.074-.696.024-.228.052-.455.076-.683.024-.227.047-.455.069-.683.013-.14.022-.28.034-.42l.037-.417c.022-.25.041-.5.065-.748.008-.082-.02-.132-.09-.177a2.46 2.46 0 01-.492-.418c-.1-.109-.188-.228-.282-.342-.035-.042-.056-.097-.116-.118a2.084 2.084 0 00.275.597c.06.092.131.176.196.265.063.086.182.115.234.226-.028.003-.046.01-.06.006a4.74 4.74 0 01-.22-.057 2.71 2.71 0 01-1.287-.819c-.435-.487-.656-1.076-.71-1.723a5.206 5.206 0 01.014-1.06c.072-.602.22-1.186.45-1.745.155-.376.338-.741.526-1.102.205-.393.466-.75.765-1.076.512-.559 1.104-1.024 1.726-1.448.717-.49 1.478-.898 2.277-1.233C8.244.828 8.767.632 9.31.494c.655-.166 1.31-.33 1.982-.415.229-.03.458-.058.688-.07zm-1.847 22.82c-.07.06-.147.111-.207.18-.238.27-.464.549-.668.869l-.044.108a.177.177 0 00.093-.057c.174-.19.351-.378.519-.574.104-.122.195-.255.288-.386.024-.034.03-.08.046-.12l-.027-.02zm1.65-3.695a5.51 5.51 0 00-.653.593l-.37.386a.963.963 0 01-.377.25 1.372 1.372 0 01-.467.09c-.044 0-.087.006-.151.012.028.058.043.097.064.131.15.242.301.482.45.724.136.22.276.438.399.666.068.125.105.267.156.404.077.027.14-.018.202-.048.29-.135.579-.274.867-.412.213-.101.437-.186.636-.31.347-.215.68-.455 1.018-.685.015-.01.026-.028.042-.046-.023-.019-.038-.037-.056-.044-.287-.111-.527-.3-.77-.482a5.319 5.319 0 01-.506-.42 1.757 1.757 0 01-.41-.653c-.019-.049-.045-.095-.075-.156zm-5.847.264c-.06.096-.097.194-.132.293a3.38 3.38 0 01-.555 1.01c-.2.25-.455.412-.762.493-.23.06-.464.076-.7.07-.048-.002-.097.002-.158.005.016.04.021.066.035.085.1.145.23.246.4.295.157.046.316.034.498.023.181-.037.343-.115.485-.234.238-.199.402-.454.536-.732.175-.363.264-.751.342-1.144.01-.053.008-.11.011-.164zm14.945-4.586c.008.029.016.057.027.107.024.155.051.31.072.464.03.219.067.437.078.657.017.344.027.689-.014 1.033-.037.315-.063.633-.116.946a6.153 6.153 0 01-.46 1.518c-.008.018-.01.039-.02.082.047-.03.077-.042.098-.064.085-.083.17-.167.248-.255.271-.305.458-.66.596-1.043.18-.498.228-1.011.145-1.531-.103-.65-.33-1.263-.597-1.881a9.055 9.055 0 00-.024-.055l-.033.022zM5.797 8.29a.26.26 0 00.018.153c.124.251.25.501.379.75.025.049.066.09.03.163-.284.06-.578.119-.88.255.059.038.097.06.132.087.042.032.112.058.09.12-.01.033-.075.048-.117.072.017.01.043.021.067.036.166.102.33.207.447.368.138.192.229.404.188.644-.079.469-.306.85-.69 1.132-.054.04-.106.083-.161.122a.243.243 0 00-.103.245.77.77 0 00.055.195c.083.196.22.35.375.492.083.076.159.164.222.257a.37.37 0 01.025.377c-.023.05-.05.099-.076.148-.03.06-.028.111.022.162.041.042.08.089.112.138.038.058.078.079.147.05a.486.486 0 01.333-.006c.16.046.302.126.444.21.13.077.264.149.4.219.067.035.14.05.219.026.071-.022.124.01.145.076.02.064-.003.108-.074.139-.07.03-.137.063-.209.088-.1.035-.201.073-.314.077-.013-.107.11-.088.127-.159-.206-.126-.643-.145-.801-.034.063.112.035.21-.096.313-.13-.1-.025-.202.002-.3a.209.209 0 00-.249.17c-.015.101.067.216.178.224.108.007.218-.005.326-.012.06-.005.12-.027.199 0-.103.123-.248.127-.357.19.002.05.07.086.019.131-.053.048-.095-.001-.132-.03-.08-.063-.16-.126-.231-.197a.474.474 0 01-.157-.311.52.52 0 00-.043-.172c-.032-.074-.032-.137.033-.19-.018-.03-.028-.053-.045-.072a1.222 1.222 0 01-.196-.369c-.053-.137-.046-.264.048-.381.024-.03.05-.06.064-.095a.664.664 0 00.047-.168c.017-.165-.064-.287-.182-.387-.186-.156-.36-.322-.46-.551-.005-.011-.024-.017-.037-.026-.011.017-.024.027-.025.038-.019.185-.045.37-.052.557-.014.377.058.743.162 1.104.118.41.289.798.488 1.173.267.502.537 1.002.812 1.5.055.098.13.189.208.27.198.202.452.272.724.273.202 0 .404-.006.605-.026.295-.03.59-.073.884-.113.183-.025.365-.057.548-.08.21-.026.38.073.522.21.16.156.305.327.447.5.22.265.397.56.554.867.05.098.07.1.147.03.13-.121.26-.242.394-.36.067-.059.088-.12.067-.213a3.535 3.535 0 01-.085-.796c.002-.157.006-.314.018-.471.015-.224.03-.45.06-.672a59.114 59.114 0 01.362-2.298c.087-.493.182-.984.268-1.477.06-.347.118-.694.162-1.043.034-.273.055-.55.063-.825.011-.332.003-.665.002-.998 0-.077.004-.155-.01-.23-.028-.142-.01-.155-.162-.19a5.826 5.826 0 00-.607-.107c-.146-.018-.207-.053-.221-.19-.006-.049-.025-.098-.041-.146-.009-.025-.024-.048-.046-.09l-.025.264c-.009.096-.029.116-.127.115-.055 0-.11-.008-.164-.008-.476 0-.952-.008-1.426.032-.095.008-.173-.015-.226-.103-.04-.066-.088-.126-.134-.186-.063-.084-.086-.093-.182-.06-.195.068-.388.138-.582.21a2.71 2.71 0 00-.675.394.986.986 0 01-.323.168c-.033.01-.07.008-.127.013.02-.066.024-.114.047-.15.064-.105.135-.205.205-.306.023-.033.049-.063.073-.095l-.015-.023-.201.037c-.146.04-.296.07-.437.122-.148.053-.266.023-.386-.072a3.623 3.623 0 01-.733-.786l-.093-.132zm8.592 8.963l-.147.09c-.22.134-.44.266-.659.402-.093.058-.184.12-.27.188-.085.07-.124.161-.072.272.047.1.093.2.147.294.047.08.124.138.213.147.11.01.228.012.336-.012.217-.05.372-.205.528-.357a.291.291 0 00.087-.308c-.046-.18-.079-.365-.118-.547-.011-.052-.027-.103-.045-.169zm-.257-2.409c-.12.291-.205.597-.325.91-.151.433-.294.87-.435 1.323.036-.01.054-.01.067-.018.261-.16.522-.324.785-.484.054-.033.071-.078.065-.138-.012-.13-.024-.262-.034-.393l-.068-.886c-.008-.103-.02-.206-.029-.31-.009 0-.017-.002-.026-.004zm3.081-8.13l.099.285c.08.231.159.463.24.714l.58 1.952c.187.63.372 1.262.558 1.893.114.382.235.762.343 1.146.072.257.126.519.186.799.044.206.087.413.127.64.034.106.023.226.077.325l.025-.006-.068-.362c-.038-.206-.077-.412-.113-.638-.015-.07-.029-.141-.046-.211-.095-.396-.177-.796-.29-1.187-.196-.685-.413-1.364-.618-2.046-.165-.549-.322-1.1-.488-1.648-.069-.227-.15-.45-.226-.695l-.117-.336c-.037-.107-.075-.216-.115-.322-.04-.106-.084-.21-.127-.314a7.558 7.558 0 01-.027.01zM6.225 14.304c-.063-.001-.115.014-.134.083a.35.35 0 00.41.012 4.533 4.533 0 00-.276-.095zM5.23 11.98c-.026-.027-.057-.048-.075.002-.012.032-.007.07-.01.113.082-.037.082-.037.085-.115zm.062-1.189a.135.135 0 00-.088.056.197.197 0 00-.025.11c.005.152.01.306.026.457a.751.751 0 00.066.218c.061.136.157.167.288.101.055-.027.06-.054.025-.11a4.52 4.52 0 01-.129-.211c-.015-.068-.066-.131-.033-.207.04-.09-.076-.116-.074-.19V10.874c-.003-.038-.006-.087-.056-.083zm-.017-.968a.867.867 0 00-.467.127c-.076.045-.084.07-.05.158.034.087.07.173.115.254.064.117.09.125.21.077a.657.657 0 01.336-.053c.202.022.357.136.504.264l.092.077c.007-.006.014-.013.022-.018-.019-.105-.035-.226-.149-.264-.157-.053-.324-.075-.508-.117l-.24-.005c.24-.169.452-.044.687.009-.063-.115-.153-.147-.23-.193-.082-.05-.17-.092-.25-.144-.06-.037-.12-.08-.072-.172zm10.233.325c-.23-.01-.427.08-.608.211-.034.026-.06.065-.105.117.087.026.15.046.232.065.044-.015.088-.03.13-.046.306-.114.61-.115.904.031.126.063.237.04.366-.005-.02-.031-.03-.054-.045-.071a.986.986 0 00-.448-.273c-.14-.044-.284-.024-.426-.03zM7.99 6.483a.308.308 0 00.002.133c.08.321.156.643.242.962.104.387.27.75.456 1.103.02.037.061.08.098.087a.404.404 0 00.253-.051l-.472-.84c-.23-.448-.405-.92-.579-1.394zM10.397.497c-.2-.008-.405.004-.603.034-.236.035-.47.087-.7.152-.287.08-.569.18-.852.273-.04.013-.074.038-.11.058.028.014.05.018.07.014.287-.068.58-.085.873-.09.134-.002.269.009.402.025.19.024.382.048.57.09.456.104.874.3 1.265.556.464.306.888.66 1.257 1.078.205.232.395.475.56.739.17.274.315.561.449.856.273.601.456 1.232.6 1.876.04.173.07.348.1.524.017.104.065.167.17.19.122.028.2.105.22.251-.003.102-.06.174-.129.24a1.065 1.065 0 00-.268.358.164.164 0 00.083-.039c.08-.086.162-.172.235-.265a.56.56 0 00.13-.333c.009-.05.022-.1.024-.15.007-.124-.017-.15-.143-.168-.025-.004-.049-.014-.073-.015-.082-.007-.125-.063-.137-.131-.033-.198-.004-.355.247-.408.086-.018.174-.03.26-.042.158-.023.315-.053.473-.067.14-.012.19.033.226.167.008.029.018.057.021.087.019.179-.008.225-.141.288-.027.013-.055.024-.078.042a.148.148 0 00-.051.067c-.039.144.073.382.206.445l.673.32c.023.011.05.015.075.023l.018-.026c-.015-.008-.032-.013-.044-.024a2.27 2.27 0 00-.544-.32 4.898 4.898 0 00-.173-.075.203.203 0 01-.126-.191c-.003-.085.045-.154.128-.187l.059-.025c.099-.044.118-.076.112-.187a.384.384 0 00-.008-.063c-.067-.294-.123-.59-.205-.88a9.478 9.478 0 00-.826-2.036 7.465 7.465 0 00-1.39-1.805 4.536 4.536 0 00-1.177-.824 3.656 3.656 0 00-1.016-.328 6.155 6.155 0 00-.712-.074zm6.719 5.955c.01.014.018.028.038.034l-.022-.044-.016.01zM4.103 3.917a.062.062 0 01-.03.012.455.455 0 01-.04.039c-.01.01-.02.02-.045.04l-.363.354c-.088.085-.17.178-.266.253-.284.22-.425.53-.544.855a.132.132 0 00-.007.071c.013.055.033.108.052.168l.074.026c-.017.056-.03.105-.047.152-.058.164-.118.327-.175.491-.005.015.008.036.019.077.08-.175.158-.33.225-.489.228-.544.484-1.074.819-1.561.09-.133.182-.266.283-.401.004-.006.007-.013.022-.03.001-.016.003-.032.015-.04l.008-.017zm12.976 2.408a.023.023 0 01.009.019.073.073 0 00-.006.01.188.188 0 00.007.02l.018.022c.002-.007.007-.016.005-.021-.003-.01-.012-.018-.02-.038a1.331 1.331 0 01-.013-.012zM4.199 4.48c-.003.004-.008.008-.027.014-.005.013-.011.025-.031.047a2.085 2.085 0 01-.124.167c-.048.07-.116.055-.181.041-.134-.028-.228.016-.287.143-.089.187-.187.37-.273.56-.049.108-.11.216-.118.36.081.003.154.007.228.008h.228a2.563 2.563 0 01-.079.264c-.01.052-.022.103-.033.155l.02.004c.018-.046.037-.092.067-.153.066-.142.13-.285.2-.426.02-.04.034-.1.116-.092 0 .043.004.084 0 .124-.005.045-.017.09-.028.143.141.043.086.174.115.269.102-.022.104-.195.248-.144v.205l.017.002.439-1.059c-.13 0-.246-.02-.358.033-.024.011-.058-.001-.108-.004.075-.15.139-.278.211-.417a.128.128 0 01.025-.036c0-.015-.001-.03.008-.038l.006-.02c-.005.006-.01.011-.028.017-.004.012-.009.024-.026.045a.085.085 0 01-.032.033c-.123.157-.09.164-.258.106-.079-.027-.078-.028-.047-.144.028-.046.056-.093.098-.15 0-.016-.001-.032.007-.042L4.2 4.48zm2.073-.67c-.003.006-.007.011-.027.016-.094.125-.194.246-.28.377-.155.238-.301.481-.451.723-.14.224-.345.368-.575.481-.017.008-.04.006-.079.011.012-.059.016-.109.033-.153a6.076 6.076 0 01.229-.518l-.007-.02a.138.138 0 01-.035.025c-.028.05-.055.1-.093.164-.26.424-.443.817-.442.95.024.004.048.011.073.013.177.013.188.007.26-.165.03-.07.077-.12.147-.15l.175-.07c.044-.018.085-.057.146-.032.003.05-.01.11.014.145.042.062.044.125.047.193.002.049.017.098.026.147.029-.034.039-.065.05-.097.142-.39.277-.782.428-1.17.1-.256.22-.504.33-.756.013-.03.013-.067.03-.092V3.81zm3.987-.34c0 .045.01.084.021.123.042.16.094.318.124.48.024.133.023.27.028.406 0 .033-.019.067-.032.11-.094-.058-.047-.158-.106-.215h-.125c-.015.072-.01.152-.046.2-.066.085-.155.154-.236.227-.043.038-.078.018-.103-.025l-.046-.087c-.065.035-.117.069-.172.093-.116.051-.235.095-.35.147-.085.038-.09.053-.07.147.014.075.034.148.047.223.013.072.05.109.123.124.233.05.462.115.657.265.058-.102.058-.102.168-.151.03-.014.06-.03.092-.042.08-.03.115-.017.15.06.023.048.041.098.066.158.06-.14-.042-.267.017-.416.157.18.24.39.375.567a.235.235 0 00.022-.098c.002-.124 0-.247.002-.371 0-.034.013-.067.02-.1l.032-.003c.11.155.13.354.226.52a3.036 3.036 0 00-.01-.392c-.004-.045 0-.074.05-.088.08.036.116.14.215.158-.03-.275-.423-1.137-.798-1.635-.114-.127-.2-.28-.34-.386zm-2.667.696c-.019.034-.03.05-.037.067-.061.185-.125.37-.18.556-.031.105-.087.169-.195.19-.09.019-.178.052-.268.073-.038.009-.089.015-.118-.003-.024-.016-.025-.069-.036-.106-.064.076-.082.087-.17.047-.133-.062-.262-.135-.393-.201-.048-.025-.093-.063-.17-.03-.043.12-.091.25-.137.382-.099.28-.087.242.095.453.046.048.102.03.154.023.054-.009.106-.03.16-.036.13-.013.26-.08.367-.015.204-.064.387-.122.571-.178.05-.015.089.005.114.054.022.042.034.093.082.121.038-.056-.013-.128.063-.178l.14.241-.042-1.46zm.278.358c-.096-.01-.107.01-.11.108-.002.038-.003.078.002.115.03.2.099.386.174.57.002.006.012.01.022.015l.078-.05c.052.036.081.088.153.088.205-.002.41.014.616.012.099-.001.158.042.205.12.018.03.024.077.088.066l-.08-.394c-.05-.195-.085-.395-.172-.589-.057.057-.114.068-.18.046a.72.72 0 00-.135-.028c-.22-.028-.44-.059-.66-.08zm10.254-1.727c.089.163.155.316.139.491-.016.168.026.342-.044.516-.047-.033-.088-.082-.112-.075-.117.035-.164-.057-.227-.115a4.772 4.772 0 01-.286-.29l-.104-.113a4.856 4.856 0 01-.023.019c.035.046.07.093.11.156.04.064.084.127.122.193.034.058.065.118.031.205-.082-.01-.164-.019-.246-.032-.06-.01-.101 0-.124.07-.031.098-.037.096-.15.09.02.042.036.08.057.116.041.074.03.138-.03.196-.06.06-.118.122-.178.181a.175.175 0 01-.185.046c-.222-.061-.447-.113-.67-.174-.032-.009-.063-.04-.086-.068-.03-.04-.052-.087-.08-.13-.044-.07-.09-.138-.136-.207a.18.18 0 00-.014.105c.012.127.03.253.035.38.005.1-.024.12-.121.104-.104-.017-.206-.04-.31-.058-.064-.012-.131-.028-.202.03l.081.208c.09 0 .166-.01.237.002a.819.819 0 01.458.251c.078.083.154.168.241.26l.018-.005c-.004-.006-.008-.013-.01-.04.014-.056-.062-.118.018-.178.031.03.064.057.088.09.058.078.111.159.169.257l.089.141.024-.013a2093.819 2093.819 0 01-.427-.934c.055.007.083.007.108.016.193.07.385.142.577.216.074.028.147.06.219.094.062.028.112.018.157-.033.05-.056.102-.112.154-.167.05-.051.095-.046.132.014.016.025.026.053.04.08.071.138.143.277.217.433l.159.308.025-.011c-.044-.106-.07-.218-.138-.334-.057-.182-.168-.346-.206-.545.136.034.362.326.567.732l.057.074.018-.011a1.563 1.563 0 01-.052-.127c-.046-.145-.097-.29-.136-.436-.022-.083-.036-.173.022-.26l.109.058-.026-.207.027-.016c.022.02.05.036.065.06.073.108.143.22.215.33.01.016.029.029.043.043-.036-.217-.2-.38-.229-.626l.155.112c.014-.166.012-.319.042-.465.032-.158-.023-.297-.063-.445.024.004.036.006.055.025.092.124.183.249.277.371.02.027.05.047.069.087l.04.063.019-.015a.293.293 0 01-.053-.082 27.922 27.922 0 01-.332-.49c-.221-.311-.363-.467-.485-.521zm-6.57.327c-.003.161.092.275.069.415l-.368.087c.09.139.032.237-.052.331-.05.057-.092.122-.143.178-.037.04-.046.078-.018.126l.16.275c.029.048.072.066.128.064.076-.003.152 0 .228-.001.116-.003.216.022.275.137.006.014.02.024.044.052.004-.059-.003-.098.01-.13.016-.04.04-.099.072-.108.084-.023.173-.024.26-.03.013-.001.027.018.04.029l.071.065c.019-.11-.082-.198-.024-.31l.126.04c-.026-.123-.07-.245-.071-.366 0-.123.051-.243.115-.36.107.062.16.156.234.253.183.265.36.533.494.834.165-.078.27.068.407.088-.003-.106-.133-.441-.197-.492a.142.142 0 00-.102-.028c-.06.011-.119.039-.191.063-.025-.039-.056-.078-.077-.122a3.936 3.936 0 00-.473-.783c-.076-.094-.16-.182-.228-.26l-.391.285c-.049.035-.094.03-.132-.017l-.169-.207c-.025-.03-.053-.059-.097-.108z\"></path></g>"],
    ["hugging", "<path d=\"M2.25 11.535c0-3.407 1.847-6.554 4.844-8.258a9.822 9.822 0 019.687 0c2.997 1.704 4.844 4.851 4.844 8.258 0 5.266-4.337 9.535-9.687 9.535S2.25 16.8 2.25 11.535z\" fill=\"#FF9D0B\"></path><path d=\"M11.938 20.086c4.797 0 8.687-3.829 8.687-8.551 0-4.722-3.89-8.55-8.687-8.55-4.798 0-8.688 3.828-8.688 8.55 0 4.722 3.89 8.55 8.688 8.55z\" fill=\"#FFD21E\"></path><path d=\"M11.875 15.113c2.457 0 3.25-2.156 3.25-3.263 0-.576-.393-.394-1.023-.089-.582.283-1.365.675-2.224.675-1.798 0-3.25-1.693-3.25-.586 0 1.107.79 3.263 3.25 3.263h-.003z\" fill=\"#FF323D\"></path><path d=\"M14.76 9.21c.32.108.445.753.767.585.447-.233.707-.708.659-1.204a1.235 1.235 0 00-.879-1.059 1.262 1.262 0 00-1.33.394c-.322.384-.377.92-.14 1.36.153.283.638-.177.925-.079l-.002.003zm-5.887 0c-.32.108-.448.753-.768.585a1.226 1.226 0 01-.658-1.204c.048-.495.395-.913.878-1.059a1.262 1.262 0 011.33.394c.322.384.377.92.14 1.36-.152.283-.64-.177-.925-.079l.003.003zm1.12 5.34a2.166 2.166 0 011.325-1.106c.07-.02.144.06.219.171l.192.306c.069.1.139.175.209.175.074 0 .15-.074.223-.172l.205-.302c.08-.11.157-.188.234-.165.537.168.986.536 1.25 1.026.932-.724 1.275-1.905 1.275-2.633 0-.508-.306-.426-.81-.19l-.616.296c-.52.24-1.148.48-1.824.48-.676 0-1.302-.24-1.823-.48l-.589-.283c-.52-.248-.838-.342-.838.177 0 .703.32 1.831 1.187 2.56l.18.14z\" fill=\"#3A3B45\"></path><path d=\"M17.812 10.366a.806.806 0 00.813-.8c0-.441-.364-.8-.813-.8a.806.806 0 00-.812.8c0 .442.364.8.812.8zm-11.624 0a.806.806 0 00.812-.8c0-.441-.364-.8-.812-.8a.806.806 0 00-.813.8c0 .442.364.8.813.8zM4.515 13.073c-.405 0-.765.162-1.017.46a1.455 1.455 0 00-.333.925 1.801 1.801 0 00-.485-.074c-.387 0-.737.146-.985.409a1.41 1.41 0 00-.2 1.722 1.302 1.302 0 00-.447.694c-.06.222-.12.69.2 1.166a1.267 1.267 0 00-.093 1.236c.238.533.81.958 1.89 1.405l.24.096c.768.3 1.473.492 1.478.494.89.243 1.808.375 2.732.394 1.465 0 2.513-.443 3.115-1.314.93-1.342.842-2.575-.274-3.763l-.151-.154c-.692-.684-1.155-1.69-1.25-1.912-.195-.655-.71-1.383-1.562-1.383-.46.007-.889.233-1.15.605-.25-.31-.495-.553-.715-.694a1.87 1.87 0 00-.993-.312zm14.97 0c.405 0 .767.162 1.017.46.216.262.333.588.333.925.158-.047.322-.071.487-.074.388 0 .738.146.985.409a1.41 1.41 0 01.2 1.722c.22.178.377.422.445.694.06.222.12.69-.2 1.166.244.37.279.836.093 1.236-.238.533-.81.958-1.889 1.405l-.239.096c-.77.3-1.475.492-1.48.494-.89.243-1.808.375-2.732.394-1.465 0-2.513-.443-3.115-1.314-.93-1.342-.842-2.575.274-3.763l.151-.154c.695-.684 1.157-1.69 1.252-1.912.195-.655.708-1.383 1.56-1.383.46.007.889.233 1.15.605.25-.31.495-.553.718-.694.244-.162.523-.265.814-.3l.176-.012z\" fill=\"#FF9D0B\"></path><path d=\"M9.785 20.132c.688-.994.638-1.74-.305-2.667-.945-.928-1.495-2.288-1.495-2.288s-.205-.788-.672-.714c-.468.074-.81 1.25.17 1.971.977.721-.195 1.21-.573.534-.375-.677-1.405-2.416-1.94-2.751-.532-.332-.907-.148-.782.541.125.687 2.357 2.35 2.14 2.707-.218.362-.983-.42-.983-.42S2.953 14.9 2.43 15.46c-.52.558.398 1.026 1.7 1.803 1.308.778 1.41.985 1.225 1.28-.187.295-3.07-2.1-3.34-1.083-.27 1.011 2.943 1.304 2.745 2.006-.2.7-2.265-1.324-2.685-.537-.425.79 2.913 1.718 2.94 1.725 1.075.276 3.813.859 4.77-.522zm4.432 0c-.687-.994-.64-1.74.305-2.667.943-.928 1.493-2.288 1.493-2.288s.205-.788.675-.714c.465.074.807 1.25-.17 1.971-.98.721.195 1.21.57.534.377-.677 1.407-2.416 1.94-2.751.532-.332.91-.148.782.541-.125.687-2.355 2.35-2.137 2.707.215.362.98-.42.98-.42S21.05 14.9 21.57 15.46c.52.558-.395 1.026-1.7 1.803-1.308.778-1.408.985-1.225 1.28.187.295 3.07-2.1 3.34-1.083.27 1.011-2.94 1.304-2.743 2.006.2.7 2.263-1.324 2.685-.537.423.79-2.912 1.718-2.94 1.725-1.077.276-3.815.859-4.77-.522z\" fill=\"#FFD21E\"></path>"],
  ];
  function providerIcon(provider) {
    const p = String(provider || '').toLowerCase();
    for (const [keys, inner] of PROVIDER_ICONS) {
      if (keys.split(' ').some((k) => p.includes(k))) {
        return '<svg viewBox="0 0 24 24" aria-hidden="true">' + inner + '</svg>';
      }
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

  const MAX_RECENT_MODELS = 10;
  const MAX_RECENT_MODELS_STORED = 30;
  function rememberModel(modelId) {
    if (!modelId) return;
    const prev = Array.isArray(config.recentModels) ? config.recentModels : [];
    if (prev[0] === modelId && prev.length <= MAX_RECENT_MODELS_STORED) return;
    config.recentModels = [modelId, ...prev.filter((id) => id !== modelId)].slice(0, MAX_RECENT_MODELS_STORED);
    saveConfig();
  }

  function resolveRecentModels(models, configRecent, dbRecent, limit = MAX_RECENT_MODELS) {
    const byId = new Map(models.map((m) => [m.modelId, m]));
    const bySuffix = new Map();
    for (const m of models) {
      const id = m.modelId || '';
      const sep = id.lastIndexOf(':');
      if (sep < 0) continue;
      const tail = id.slice(sep + 1);
      bySuffix.set(tail, bySuffix.has(tail) ? null : m);
    }
    const seen = new Set();
    const recents = [];
    const pushModel = (m) => {
      if (!m || seen.has(m.modelId)) return recents.length >= limit;
      seen.add(m.modelId);
      recents.push(m);
      return recents.length >= limit;
    };
    for (const id of (Array.isArray(configRecent) ? configRecent : [])) {
      if (pushModel(byId.get(id))) return recents;
    }
    for (const entry of (Array.isArray(dbRecent) ? dbRecent : [])) {
      const model = entry && entry.model;
      const provider = entry && entry.provider;
      if (!model || (model === 'default' && !provider)) continue;
      let match = null;
      if (provider) {
        match = byId.get(provider + ':' + model) || null;
        if (!match && !provider.startsWith('custom:')) {
          match = byId.get('custom:' + provider + ':' + model) || null;
        }
      }
      if (!match) match = byId.get(model) || null;
      if (!match && !provider) match = bySuffix.get(model) || null;
      if (pushModel(match)) return recents;
    }
    return recents;
  }

  function openModelMenu() {
    const v = activeId ? views.get(activeId) : null;
    const menu = $('#model-menu');
    menu.textContent = '';
    const mm = (v && v.models) || cachedModels;
    const models = (mm && mm.availableModels) || [];
    let search = null;
    const items = [];
    const sections = [];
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
        for (const sec of sections) {
          if (sec.head) sec.head.hidden = !!q || !sec.items.some(({ item }) => !item.hidden);
        }
      };
      menu.appendChild(search);
    }
    const renderSection = (key, list, cls) => {
      if (!list.length) return;
      const head = key ? el('div', 'model-section' + (cls ? ' ' + cls : ''), t(key)) : null;
      if (head) menu.appendChild(head);
      const sec = { head, items: [] };
      sections.push(sec);
      for (const m of list) {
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
        const prov = sep > 0 ? raw.slice(0, sep) : raw;
        const mhead = el('div', 'mhead');
        const ico = el('span', 'mico');
        ico.innerHTML = providerIcon(prov);
        mhead.append(ico, mn);
        info.appendChild(mhead);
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
        const entry = { item, hay: (raw + ' ' + (m.modelId || '')).toLowerCase() };
        items.push(entry);
        sec.items.push(entry);
        menu.appendChild(item);
      }
    };
    const recents = resolveRecentModels(models, config.recentModels, dbRecentModels, MAX_RECENT_MODELS);
    const recentIds = new Set(recents.map((m) => m.modelId));
    const rest = models.filter((m) => !recentIds.has(m.modelId));
    if (recents.length) {
      renderSection('recentModels', recents, 'recent');
      renderSection('allModels', rest, 'all');
    } else {
      renderSection(null, models, '');
    }
    menu.hidden = false;
    menu.scrollTop = 0;
    if (search) search.focus();
  }

  async function pickModel(modelId, pickedModel) {
    const v = activeId ? views.get(activeId) : null;
    closeModelMenu();
    if (!v) return;
    const mm = v.models || cachedModels;
    if (mm && mm.currentModelId === modelId) {
      rememberModel(modelId);
      return;
    }
    try {
      await attachSession(v); // needed before session/set_model on a DB-only view
      await rpc('session/set_model', { sessionId: v.sid, modelId });
      const cur = v.models || cachedModels || { availableModels: [] };
      cur.currentModelId = modelId;
      if (!cur.availableModels.length && pickedModel) cur.availableModels = [pickedModel];
      cachedModels = cur;
      send({ cmd: 'save_models', models: cur });
      rememberModel(modelId);
      updateComposer();
    } catch (e) {
      setStatus(t('modelSwitchFailed') + (e.message || ''));
    }
  }

  // ---------- composer undo ----------
  // WebKitGTK never fires the textarea's native undo for Ctrl+Z, so the composer keeps its own
  // snapshot stack: a typing burst is one step, pauses / pastes / attachments start a new one.
  const undoStack = [];
  let undoIndex = -1;
  let undoBurst = 0;

  function snapshotComposer() {
    const len = input.value.length;
    const snap = { v: input.value, s: input.selectionStart ?? len, e: input.selectionEnd ?? len };
    const cur = undoStack[undoIndex];
    if (cur && cur.v === snap.v) {
      cur.s = snap.s;
      cur.e = snap.e;
      return;
    }
    const now = Date.now();
    const merge = undoIndex > 0 && undoIndex === undoStack.length - 1 && cur && now - undoBurst < 600
      && Math.abs(snap.v.length - cur.v.length) === 1;
    undoBurst = now;
    undoStack.length = undoIndex + 1;
    if (merge) {
      undoStack[undoIndex] = snap;
      return;
    }
    undoStack.push(snap);
    if (undoStack.length > 200) undoStack.shift();
    undoIndex = undoStack.length - 1;
  }

  function resetComposerUndo() {
    const len = input.value.length;
    undoStack.length = 0;
    undoStack.push({ v: input.value, s: input.selectionStart ?? len, e: input.selectionEnd ?? len });
    undoIndex = 0;
    undoBurst = 0;
  }

  function applyComposerUndo(step) {
    const next = undoIndex + step;
    if (next < 0 || next >= undoStack.length) return;
    undoIndex = next;
    const snap = undoStack[undoIndex];
    input.value = snap.v;
    input.selectionStart = snap.s;
    input.selectionEnd = snap.e;
    undoBurst = 0;
    updateComposer();
    autosize();
    scheduleDraftSave();
  }

  // ---------- attachments ----------
  function insertAtCursor(text) {
    const s = input.selectionStart ?? input.value.length;
    const e = input.selectionEnd ?? s;
    input.value = input.value.slice(0, s) + text + input.value.slice(e);
    input.selectionStart = input.selectionEnd = s + text.length;
    snapshotComposer();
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
        snapshotComposer();
        renderAttachments();
        updateComposer();
        autosize();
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
    updateComposer();
    autosize();
    resetComposerUndo();
  }

  function addAttachment(path, name) {
    if (attachments.some((a) => a.path === path)) return;
    attachments.push({ name: name || path.split('/').pop(), path });
    insertAtCursor('@' + (name || path.split('/').pop()) + ' ');
    renderAttachments();
    updateComposer();
    autosize();
    scheduleDraftSave();
    input.focus();
  }

  window.__picked = (paths) => {
    if (bgPickPending) {
      bgPickPending = false;
      if (paths && paths[0]) {
        config.bgImage = paths[0];
        saveConfig();
        applyConfig();
      }
      return;
    }
    for (const p of paths || []) addAttachment(p);
  };
  let bgPickPending = false;

  // ---------- actions ----------
  const narrowMq = window.matchMedia('(max-width: 760px)');
  const syncFloating = () => {
    document.body.classList.toggle('sidebar-floating', !!config.sidebarFloat || narrowMq.matches);
  };
  narrowMq.addEventListener('change', syncFloating);

  let sidePeek = false;
  function closeSidebar() {
    sidePeek = false;
    document.body.classList.remove('sidebar-open');
  }
  $('#sidebar').addEventListener('mouseenter', () => {
    if (!document.body.classList.contains('sidebar-floating') || document.body.classList.contains('sidebar-open')) return;
    sidePeek = true;
    document.body.classList.add('sidebar-open');
  });
  $('#sidebar').addEventListener('mouseleave', () => { if (sidePeek) closeSidebar(); });

  $('#theme-btn').onclick = () => {
    config.theme = document.body.dataset.theme === 'dark' ? 'light' : 'dark';
    applyConfig();
    saveConfig();
  };
  $('#search-btn').onclick = (e) => {
    e.stopPropagation();
    openLauncher();
  };

  $('#float-btn').onclick = (e) => {
    e.stopPropagation();
    config.sidebarFloat = !config.sidebarFloat;
    if (config.sidebarFloat) {
      document.body.classList.remove('sidebar-collapsed');
      document.body.classList.add('sidebar-open');
    } else {
      document.body.classList.remove('sidebar-open');
    }
    applyConfig();
    saveConfig();
  };
  $('#tb-menu').onclick = (e) => {
    e.stopPropagation();
    if (document.body.classList.contains('sidebar-floating')) {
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
    if (config.lastSession !== sid) {
      config.lastSession = sid;
      saveConfig();
    }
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
      if (config.lastSession !== sid) {
        config.lastSession = sid;
        saveConfig();
      }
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

  // Clicking a MEDIA: output-file chip in a message opens that file in the preview pane.
  document.addEventListener('click', (e) => {
    const chip = e.target.closest && e.target.closest('.md-file[data-media]');
    if (!chip || !chip.dataset.media) return;
    send({ cmd: 'pv_open_file', path: chip.dataset.media });
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const chip = e.target.closest && e.target.closest('.md-file[data-media]');
    if (!chip || !chip.dataset.media) return;
    e.preventDefault();
    send({ cmd: 'pv_open_file', path: chip.dataset.media });
  });
  window.__filesOpenPath = (path, isDir) => {
    if (!path) return;
    const clean = path.length > 1 ? path.replace(/\/+$/, '') : path;
    pvFiles.root = filesRoot();
    if (isDir === true) {
      filesOpenDir(clean);
      return;
    }
    const dir = clean.lastIndexOf('/') > 0 ? clean.slice(0, clean.lastIndexOf('/')) : '/';
    const name = clean.slice(clean.lastIndexOf('/') + 1);
    pvFiles.want = dir;
    pvFiles.path = dir;
    pvFiles.file = null;
    pvFiles.error = '';
    pvFiles.cols = [];
    filesFetch(dir).then((r) => {
      if (pvFiles.want !== dir) return;
      if (r.ok) pvFiles.path = r.path;
      filesApply(pvFiles, r);
      if (filesView() === 'columns') pvFiles.cols = [filesCol(pvFiles.path, pvFiles.parent, pvFiles.entries, pvFiles.truncated, pvFiles.error)];
      renderFilesPanel();
      filesOpenFile(name, dir);
    });
  };
  function mdHtml(text) {
    const s = String(text || '');
    return window.renderMarkdown(s.replace(/^⏩ Steer queued for the active turn: ([\s\S]*)$/, (_, rest) => t('steerQueued').replace('{text}', rest)));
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
    renderProcMenu();
  }

  // Running background terminals (Hermes process registry) + queued prompts, in one popover
  // on the composer (the terminal button).
  let bgProcs = [];
  let procMenuScope = 'all';
  let procMenuAnchor = null;
  function chatBgProcs() {
    return activeId ? bgProcs.filter((p) => p.session && p.session === activeId) : [];
  }
  function updateChatProcBtn() {
    const btn = $('#chat-proc-btn');
    if (!btn) return;
    const n = chatBgProcs().length;
    btn.hidden = !n;
    $('#chat-proc-count').textContent = n ? String(n) : '';
  }
  function fmtUptime(sec) {
    sec = Math.max(0, Math.floor(sec));
    if (sec < 60) return sec + 's';
    const m = Math.floor(sec / 60);
    if (m < 60) return m + 'm';
    return Math.floor(m / 60) + 'h ' + (m % 60) + 'm';
  }
  function closeProcMenu() {
    const m = $('#proc-menu');
    if (m) m.hidden = true;
  }
  function renderProcMenu() {
    const menu = $('#proc-menu');
    if (!menu || menu.hidden) return;
    menu.textContent = '';
    const v = activeId ? views.get(activeId) : null;
    const q = (v && v.sid === activeId && v.queued) || [];
    menu.appendChild(el('div', 'proc-head', t('procQueue') + (q.length ? ` (${q.length})` : '')));
    if (!q.length) menu.appendChild(el('div', 'proc-empty', t('procQueueEmpty')));
    q.forEach((item, i) => {
      const row = el('div', 'proc-row');
      const qt = el('span', 'qt', item.text + (item.files && item.files.length ? ' ' + queueLabels(item.files) : ''));
      applyDir(qt);
      const x = el('button', 'qx', '×');
      x.title = t('removeFromQueue');
      x.onclick = (e) => {
        e.stopPropagation();
        v.queued.splice(i, 1);
        renderQueue(v);
        renderProcMenu();
      };
      row.append(qt, x);
      menu.appendChild(row);
    });
    const list = procMenuScope === 'chat' ? chatBgProcs() : bgProcs;
    menu.appendChild(el('div', 'proc-head', t('procProcs') + (list.length ? ` (${list.length})` : '')));
    if (!list.length) menu.appendChild(el('div', 'proc-empty', t('procNone')));
    const now = Date.now() / 1000;
    for (const p of list) {
      const row = el('div', 'proc-row');
      row.appendChild(el('span', 'proc-dot'));
      const info = el('div', 'proc-info');
      const cmd = el('div', 'proc-cmd', p.cmd || '');
      cmd.title = p.cmd || '';
      const dir = (p.cwd || '').split('/').filter(Boolean).pop() || '';
      const bits = [dir, p.started ? fmtUptime(now - p.started) : ''].filter(Boolean);
      const cur = !!p.session && p.session === activeId;
      if (cur) row.classList.add('proc-cur');
      const meta = el('div', 'proc-meta');
      if (cur) meta.appendChild(el('span', 'proc-cur-tag', t('procCurrent')));
      if (bits.length) meta.appendChild(document.createTextNode((cur ? ' · ' : '') + bits.join(' · ')));
      info.append(cmd, meta);
      row.appendChild(info);
      if (p.session) {
        row.classList.add('proc-click');
        row.onclick = () => openProcView(p);
      }
      menu.appendChild(row);
    }
  }
  window.__bgProcs = (items) => {
    bgProcs = items || [];
    updateChatProcBtn();
    renderProcMenu();
  };
  function placeProcMenu(anchor) {
    const m = $('#proc-menu');
    if (!m) return;
    m.style.cssText = '';
    if (anchor !== 'chat') return;
    const btn = $('#chat-proc-btn');
    if (!btn || btn.hidden) return;
    const r = btn.getBoundingClientRect();
    const left = Math.max(8, Math.min(r.left, window.innerWidth - 380 - 8));
    m.style.insetInlineEnd = 'auto';
    m.style.left = left + 'px';
    m.style.right = 'auto';
    m.style.top = 'auto';
    m.style.bottom = Math.max(8, window.innerHeight - r.top + 8) + 'px';
  }
  function toggleProcMenu(anchor = 'title') {
    const m = $('#proc-menu');
    if (!m) return;
    if (!m.hidden && procMenuAnchor === anchor) {
      closeProcMenu();
      return;
    }
    closeProcMenu();
    closeModelMenu();
    procMenuAnchor = anchor;
    procMenuScope = anchor === 'chat' ? 'chat' : 'all';
    m.hidden = false;
    placeProcMenu(anchor);
    renderProcMenu();
    send({ cmd: 'bg_procs' });
  }

  // Live output of one running background terminal: the gateway's process.list tail
  // (ACP bridge, _hermes_lite/process_output), refreshed every second while open.
  let procView = null;
  function closeProcView() {
    if (procView) clearInterval(procView.timer);
    procView = null;
    const view = $('#proc-view');
    if (view && !view.hidden) {
      view.hidden = true;
      $('#chat').hidden = false;
    }
  }
  async function refreshProcOutput() {
    if (!procView) return;
    const p = procView.p;
    try {
      const r = await rpc('_hermes_lite/process_output', { sessionId: p.session, processId: p.id });
      if (!procView || procView.p !== p) return;
      const out = $('#proc-out');
      if (!r.ok) {
        $('#proc-view-meta').textContent = [p.cmd, r.error || ''].filter(Boolean).join('  ·  ');
        return;
      }
      $('#proc-view-meta').textContent = [r.command || p.cmd, r.status || '', r.exit_code != null ? 'exit ' + r.exit_code : '']
        .filter(Boolean).join('  ·  ');
      const stick = !procView.loaded || out.scrollTop + out.clientHeight >= out.scrollHeight - 40;
      const text = r.output_tail || t('procNoOutput');
      if (out.textContent !== text) {
        out.textContent = text;
        if (stick) out.scrollTop = out.scrollHeight;
      }
      procView.loaded = true;
    } catch (e) {
      $('#proc-view-meta').textContent = [p.cmd, (e && e.message) || e].filter(Boolean).join('  ·  ');
    }
  }
  function openProcView(p) {
    closeProcMenu();
    closeProcView();
    $('#chat').hidden = true;
    $('#settings').hidden = true;
    $('#proc-view').hidden = false;
    procView = { p, timer: 0, loaded: false };
    $('#proc-view-meta').textContent = p.cmd || '';
    $('#proc-out').textContent = t('procLoading');
    refreshProcOutput();
    procView.timer = setInterval(refreshProcOutput, 1000);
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
    vaultBtn(wrap);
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
      md.innerHTML = mdHtml(ans);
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
    updateComposer();
    autosize();
    resetComposerUndo();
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
          updateComposer();
          autosize();
          resetComposerUndo();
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
      const usedModel = (v.models && v.models.currentModelId) || (cachedModels && cachedModels.currentModelId);
      if (usedModel) rememberModel(usedModel);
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
      const usedModel = (v.models && v.models.currentModelId) || (cachedModels && cachedModels.currentModelId);
      if (usedModel) rememberModel(usedModel);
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
    // WebKitGTK moves the caret to the end of the text when `dir` is assigned while typing, so
    // only touch the attribute on a real change and put the caret back where it was.
    const dir = input.value ? dirOf(input.value) : (document.documentElement.dir === 'rtl' ? 'rtl' : 'ltr');
    if (input.dir !== dir) {
      const focused = document.activeElement === input;
      const s = input.selectionStart;
      const e = input.selectionEnd;
      input.dir = dir;
      if (focused && s != null) input.setSelectionRange(s, e);
    }
    // WebKitGTK draws the caret of an RTL textarea at the line's left edge when the offset is
    // right before a hard newline (end of a paragraph); unicode-bidi: plaintext avoids that.
    // plaintext takes each paragraph's direction from its first strong char, so only use it
    // when every paragraph's first strong char agrees with its own word-majority direction.
    // Otherwise (or with no letters at all) keep isolate + the dir attribute above, unchanged.
    let plain = true, allRtl = true, anyPara = false;
    for (const p of input.value ? input.value.split('\n') : []) {
      let r = 0, l = 0;
      for (const w of p.split(/\s+/)) {
        if (!w) continue;
        if (hasRtlLetter(w)) r++;
        else if (ANY_LETTER.test(w)) l++;
      }
      if (r === 0 && l === 0) {
        if (p.trim()) plain = false; // digits/punctuation-only paragraph resolves LTR under plaintext
        continue;
      }
      const maj = r > l ? 'rtl' : 'ltr';
      const m = p.match(ANY_LETTER);
      const first = RTL_LETTER.test(m[0]) ? 'rtl' : 'ltr';
      if (maj !== first) plain = false;
      if (maj !== 'rtl') allRtl = false;
      anyPara = true;
    }
    if (!anyPara) { plain = false; allRtl = false; } // letterless value: keep today's isolate/UI-dir
    input.classList.toggle('bidi-plain', plain);
    input.classList.toggle('bidi-right', plain && allRtl);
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
      const ph = busy
        ? (config.steerWhileBusy ? t('steerReply') : t('queueMessage'))
        : (hero.hidden ? t('askAnything') : greetingText());
      if (input.placeholder !== ph) input.placeholder = ph;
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
    syncPanelCtx();
    updateChatProcBtn();
    $('#model-btn').style.opacity = v && (v.models || cachedModels) ? '1' : '0.7';
  }

  function currentProjectId() {
    if (browserWin()) return (pvState && pvState.panelProject) || '';
    if (activeId) {
      const s = sessionsList.find((x) => x.id === activeId);
      return (s && s.project) || '';
    }
    return pendingProject || '';
  }
  let panelCtxSent = '';
  function syncPanelCtx() {
    if (browserWin()) return;
    const project = currentProjectId();
    const proj = projectsList.find((x) => x.id === project);
    const projectName = proj ? (proj.name || '') : '';
    const projectColor = proj ? (proj.color || '') : '';
    const root = filesRoot();
    const key = project + '\u0000' + root + '\u0000' + projectName + '\u0000' + projectColor;
    if (key === panelCtxSent) return;
    panelCtxSent = key;
    send({ cmd: 'pv_panel_ctx', project, root, projectName, projectColor });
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
  function waterDots() {
    return [...document.querySelectorAll('#water-swatches .accent-dot[data-color]')];
  }
  function syncWaterDots() {
    const cur = waterColor().toLowerCase();
    let matched = false;
    for (const b of waterDots()) {
      const on = b.dataset.color.toLowerCase() === cur;
      b.classList.toggle('on', on);
      matched = matched || on;
    }
    const custom = $('#set-water-dot');
    if (!custom) return;
    custom.classList.toggle('on', !matched);
    custom.style.background = cur;
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(cur.slice(i, i + 2), 16));
    custom.style.color = 0.2126 * r + 0.7152 * g + 0.0722 * b > 140 ? '#141414' : '#ffffff';
    const wi = $('#set-water');
    if (wi) wi.value = cur;
  }
  function waterRgba(a) {
    const h = waterColor();
    return `rgba(${parseInt(h.slice(1, 3), 16)},${parseInt(h.slice(3, 5), 16)},${parseInt(h.slice(5, 7), 16)},${a})`;
  }
  function applyConfig() {
    const faFont = String(config.font || 'Noto Sans Arabic').replace(/["\\]/g, '');
    const latFont = String(config.latinFont || 'Inter').replace(/["\\]/g, '');
    const fontStack = latFont && !faFontSet.has(latFont)
      ? `"${latFont}", "${faFont}", "Noto Sans Arabic", "Inter", "Noto Sans", sans-serif`
      : `"${faFont}", "${latFont}", "Noto Sans Arabic", "Inter", "Noto Sans", sans-serif`;
    document.documentElement.style.setProperty('--font', fontStack);
    document.documentElement.style.setProperty(
      '--mono',
      `"${String(config.mono || 'JetBrains Mono').replace(/["\\]/g, '')}", "DejaVu Sans Mono", ui-monospace, monospace`
    );
    document.documentElement.style.setProperty('--fs', (Number(config.size) || 15) + 'px');
    const effTheme = config.theme === 'system' ? osTheme : (THEMES.includes(config.theme) ? config.theme : 'light');
    document.body.dataset.theme = DARK_THEMES.includes(effTheme) ? 'dark' : 'light';
    document.body.dataset.palette = effTheme;
    applyAccent();
    syncWaterDots();
    const themeSel = $('#set-theme');
    if (themeSel) themeSel.value = config.theme === 'system' || THEMES.includes(config.theme) ? config.theme : 'light';
    document.body.dataset.msgWidth = MSG_WIDTHS.includes(config.msgWidth) ? config.msgWidth : 'comfortable';
    document.body.classList.toggle('no-dot-ring', config.dotRing === false);
    document.body.classList.toggle('turbo', !!config.turbo);
    document.body.classList.toggle('read-aloud', !!config.readAloud);
    document.body.classList.toggle('vault-notes-on', !!config.vaultNotes);
    document.body.classList.toggle('hover-times', config.hoverTimes === true);
    document.body.dataset.dotMode = dotMode();
    document.body.dataset.sideTex = SIDETEXES.includes(config.sideTex) ? config.sideTex : '';
    const stSel = $('#set-sidetex');
    if (stSel) stSel.value = SIDETEXES.includes(config.sideTex) ? config.sideTex : 'none';
    document.body.classList.toggle('hide-logo', config.titleLogo === false);
    document.body.dataset.titlePos = TITLE_POS.includes(config.titlePos) ? config.titlePos : 'start';
    const tpSel = $('#set-titlepos');
    if (tpSel) tpSel.value = TITLE_POS.includes(config.titlePos) ? config.titlePos : 'start';
    applyBg();
    applyBrowserAppearance();
    if (voiceBtn) voiceBtn.classList.toggle('wake', config.wakeWord !== false);
    applySidebarWidth();
    syncFloating();
    const fbtn = $('#float-btn');
    if (fbtn) {
      fbtn.classList.toggle('on', !!config.sidebarFloat);
      fbtn.setAttribute('aria-pressed', String(!!config.sidebarFloat));
    }
    applyZoom();
    fitSessions();
  }
  const ZOOM_MIN = 0.5, ZOOM_MAX = 2;
  // config.dotMode: 'color' | 'mono' | 'work-color' | 'work-mono' | 'off' (the work-* modes
  // show a dot only for working / needs-attention / unread chats); old boolean monoDots -> 'mono'.
  const DOT_MODES = ['color', 'mono', 'work-color', 'work-mono', 'off'];
  const SIDETEXES = ['metal', 'paper', 'fabric', 'stone', 'wood', 'leather', 'glass', 'velvet'];
  const TITLE_POS = ['start', 'center', 'off'];
  const BG_SCOPES = ['chat', 'chat+side', 'window'];
  function bgOpacity() {
    return Math.min(100, Math.max(1, Number(config.bgOpacity) || 30));
  }
  let bgCachePath = '', bgCacheUrl = '', bgLoadGen = 0;
  function applyBg() {
    const bg = config.bgImage || '';
    const el = document.getElementById('bg-img');
    document.documentElement.style.setProperty('--bg-op', String(bgOpacity() / 100));
    if (!bg) {
      bgLoadGen++;
      bgCachePath = '';
      bgCacheUrl = '';
      if (el) el.style.backgroundImage = '';
      document.body.dataset.bgScope = '';
      return;
    }
    const scope = BG_SCOPES.includes(config.bgScope) ? config.bgScope : 'chat';
    document.body.dataset.bgScope = scope;
    if (/^(data:|https?:)/i.test(bg)) {
      if (el) el.style.backgroundImage = `url("${bg.replace(/["\\]/g, '\\$&')}")`;
      return;
    }
    if (bg === bgCachePath && bgCacheUrl) {
      if (el) el.style.backgroundImage = `url("${bgCacheUrl}")`;
      return;
    }
    const gen = ++bgLoadGen;
    readImageFile(bg).then((img) => {
      if (gen !== bgLoadGen) return;
      if (img && img.data) {
        bgCachePath = bg;
        bgCacheUrl = `data:${img.mime || 'image/png'};base64,${img.data}`;
        if (el) el.style.backgroundImage = `url("${bgCacheUrl}")`;
      } else {
        if (el) el.style.backgroundImage = '';
        document.body.dataset.bgScope = '';
      }
    });
  }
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
  function syncZoomSelect(pct) {
    const sel = $('#set-zoom');
    if (sel) {
      const key = String(pct);
      const existingCustom = sel.querySelector('option[data-custom]');
      const presetMatch = Array.from(sel.options).find((o) => !o.dataset.custom && o.value === key);
      if (presetMatch) {
        if (existingCustom) existingCustom.remove();
      } else {
        const opt = existingCustom || el('option');
        opt.dataset.custom = '1';
        opt.value = key;
        opt.textContent = pct + '%';
        if (!existingCustom) {
          const after = Array.from(sel.options).find((o) => Number(o.value) > pct);
          sel.insertBefore(opt, after || null);
        }
      }
      sel.value = key;
    }
    const dec = $('#set-zoom-dec'), inc = $('#set-zoom-inc');
    if (dec) dec.disabled = pct <= Math.round(ZOOM_MIN * 100);
    if (inc) inc.disabled = pct >= Math.round(ZOOM_MAX * 100);
  }
  function applyZoom() {
    const z = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round((Number(config.zoom) || 1) * 100) / 100));
    config.zoom = z;
    send({ cmd: 'zoom', zoom: z });
    const pct = Math.round(z * 100);
    syncZoomSelect(pct);
    applyPvWidth();
  }
  function setZoom(level, persist) {
    config.zoom = level;
    applyZoom();
    if (persist) saveConfig();
  }
  const MSG_WIDTHS = ['comfortable', 'wide', 'full'];
  const DARK_THEMES = ['dark', 'midnight', 'forest', 'nord', 'amethyst', 'solarized-dark', 'gruvbox-dark', 'catppuccin-mocha', 'dracula', 'tokyo-night', 'one-dark', 'everforest'];
  const THEMES = ['light', 'dark', 'paper', 'rose', 'ocean', 'sunset', 'solarized-light', 'gruvbox-light', 'catppuccin-latte', 'midnight', 'forest', 'nord', 'amethyst', 'solarized-dark', 'gruvbox-dark', 'catppuccin-mocha', 'dracula', 'tokyo-night', 'one-dark', 'everforest'];

  const SIDEBAR_MIN = 200, SIDEBAR_MAX = 560;
  function sidebarWidth() {
    const n = Number(config.sidebarWidth);
    return Number.isFinite(n) && n > 0 ? Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, n)) : 272;
  }
  function applySidebarWidth() {
    document.documentElement.style.setProperty('--sidebar-w', sidebarWidth() + 'px');
  }

  const PV_EGRESS_PROXY_KEYS = ['proxyOn', 'proxyUpstream', 'proxyIran', 'proxyDirect'];
  let pvConfigProxySnap = null;
  function invalidatePvEgress() {
    pvEgressCache = {};
    pvEgressPending = {};
    pvEgressSeqByHost = {};
  }
  function saveConfig() {
    const snap = PV_EGRESS_PROXY_KEYS.map((k) => config[k]);
    if (pvConfigProxySnap && snap.some((v, i) => v !== pvConfigProxySnap[i])) {
      invalidatePvEgress();
      renderStatusBar();
    }
    pvConfigProxySnap = snap;
    send({ cmd: 'config', config });
  }

  let faFontSet = new Set();
  function fillFonts(fonts) {
    faFontSet = new Set(fonts);
    const popular = ['Google Sans 18pt', 'Vazirmatn', 'Noto Sans Arabic', 'Sahel', 'IBM Plex Sans Arabic', 'DejaVu Sans'];
    const rest = [...new Set([...popular.filter((f) => fonts.includes(f)), ...fonts])];
    const sel = $('#set-font');
    sel.textContent = '';
    for (const f of rest) sel.appendChild(el('option', '', f));
    if (!rest.includes(config.font)) sel.appendChild(el('option', '', config.font));
    sel.value = config.font;
  }

  function fillLatinFonts(fonts, hasSavedLatin) {
    const popular = ['Inter', 'Noto Sans', 'IBM Plex Sans', 'Ubuntu Sans', 'Roboto', 'Cantarell', 'Google Sans Flex', 'Liberation Sans', 'DejaVu Sans'];
    const rest = [...new Set([...popular.filter((f) => fonts.includes(f)), ...fonts])];
    if (!hasSavedLatin && fonts.length && !fonts.includes(config.latinFont)) {
      config.latinFont = popular.find((f) => fonts.includes(f)) || fonts[0];
    }
    const sel = $('#set-latin-font');
    if (!sel) return;
    sel.textContent = '';
    for (const f of rest) sel.appendChild(el('option', '', f));
    if (config.latinFont && !rest.includes(config.latinFont)) sel.appendChild(el('option', '', config.latinFont));
    sel.value = config.latinFont || 'Inter';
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
    closeProcView();
    $('#chat').hidden = true;
    $('#settings').hidden = false;
    $('#set-size-val').textContent = config.size + 'px';
    $('#set-size').value = config.size;
    syncZoomSelect(Math.round((Number(config.zoom) || 1) * 100));
    if ($('#set-latin-font')) $('#set-latin-font').value = config.latinFont || 'Inter';
    $('#set-theme').value = config.theme || 'light';
    $('#set-width').value = document.body.dataset.msgWidth;
    $('#set-autocollapse').checked = !!config.autoCollapseThinking;
    $('#set-steer').checked = !!config.steerWhileBusy;
    $('#set-dotring').checked = config.dotRing !== false;
    $('#set-showprovider').checked = config.showProvider !== false;
    $('#set-hovertimes').checked = config.hoverTimes === true;
    $('#set-resume').checked = config.resumeLast !== false;
    $('#set-saved-tabs').checked = config.savedSession !== false;
    $('#set-pv-accel').checked = config.pvAccel !== false;
    $('#set-dotmode').value = dotMode();
    $('#set-readaloud').checked = !!config.readAloud;
    $('#readaloud-hint').hidden = true;
    $('#readaloud-download').hidden = true;
    $('#readaloud-download').disabled = false;
    $('#set-turbo').checked = !!config.turbo;
    const abSet = $('#set-adblock');
    if (abSet) abSet.checked = config.adBlock !== false;
    const bmSet = $('#set-bmbar');
    if (bmSet) bmSet.checked = !!config.showBookmarksBar;
    const sbSet = $('#set-statusbar');
    if (sbSet) sbSet.checked = config.showStatusBar !== false;
    $('#set-wake').checked = config.wakeWord !== false;
    $('#set-wake-engine').value = config.wakeEngine === 'light' ? 'light' : 'hermes';
    $('#set-wake-model').value = ['hey_jarvis', 'alexa', 'hey_mycroft'].includes(config.wakeModel) ? config.wakeModel : 'hey_jarvis';
    $('#set-wake-model-row').hidden = config.wakeEngine !== 'light';
    $('#set-effect').value = $('#set-effect').querySelector(`option[value="${config.effect}"]`) ? config.effect : 'snow';
    $('#set-sidetex').value = SIDETEXES.includes(config.sideTex) ? config.sideTex : 'none';
    $('#set-titlepos').value = TITLE_POS.includes(config.titlePos) ? config.titlePos : 'start';
    $('#set-titlelogo').checked = config.titleLogo !== false;
    $('#set-titletext').value = config.titleText || '';
    $('#set-bgop').value = bgOpacity();
    $('#set-bgop-val').textContent = bgOpacity() + '%';
    $('#set-bgscope').value = BG_SCOPES.includes(config.bgScope) ? config.bgScope : 'chat';
    $('#set-showprojects').checked = config.showProjects !== false;
    $('#set-projlimit').value = Number(config.projectLimit) || 6;
    $('#set-lang').value = config.lang === 'fa' ? 'fa' : 'en';
    $('#set-name').value = config.name || '';
    $('#set-proxy-upstream').value = config.proxyUpstream || '';
    $('#set-proxy-on').checked = config.proxyOn !== false;
    $('#set-search').value = [...$('#set-search').options].some((o) => o.value === config.searchEngine) ? config.searchEngine : 'google';
    $('#set-proxy-iran').checked = config.proxyIran !== false;
    $('#set-proxy-direct').value = config.proxyDirect || '';
    $('#proxy-error').hidden = true;
    loadSshHosts();
    $('#ssh-status').hidden = !config.sshProxyHost;
    $('#set-accent').value = accentInputValue();
    syncWaterDots();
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
    if (e.button === 0 && !e.target.closest('button')) {
      e.preventDefault();
      if (window.getSelection) window.getSelection().removeAllRanges();
      send({ cmd: 'drag' });
    }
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
    const icon = max ? RESTORE_SVG : MAX_SVG;
    for (const id of ['wc-max', 'pv-wc-max']) {
      const b = document.getElementById(id);
      if (!b) continue;
      b.innerHTML = icon;
      b.title = max ? t('restore') : t('maximize');
    }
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
    if (browserWin()) { stopFx(); return; }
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
    cv.dataset.kind = kind;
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
    config = Object.assign({ font: 'Noto Sans Arabic', latinFont: 'Inter', mono: 'JetBrains Mono', size: 15, zoom: 1, theme: 'light', showArchived: false, autoCollapseThinking: false, steerWhileBusy: false, turbo: false, groupByProject: false, snow: true, showProjects: true, dotRing: true, showProvider: true, readAloud: false, lang: 'en', msgWidth: 'comfortable', wakeWord: true, wakeEngine: 'hermes', wakeModel: 'hey_jarvis', proxyOn: true, proxyUpstream: '', proxyIran: true, proxyDirect: '', sshProxyHost: '', searchEngine: 'google', adBlock: true, showBookmarksBar: false, showStatusBar: true, pvAccel: true, pvVertical: false, pvVtabCollapsed: false, pvVtabWidth: 240, pvVtabAutoExpand: true, pvSplitDrag: true, pvDashEnabled: false, pvDashPrompt: '', pvDashIntervalHours: 6, idEnabled: false, idScope: 'proxy', idTz: '', idLat: '', idLon: '', idBrowser: 'chrome', idOs: 'linux', idMacEnabled: true, idMacSeed: '', vaultEnabled: false, vaultNotes: false, vaultRecentFolders: [], vaultLearnLast: false, vaultSyncBrowser: false, vaultSyncChats: false, vaultSyncInterval: 30, vaultSyncTrigger: true, vaultSyncThinking: false }, data.config || {});
    tzCoords = (data.tzCoords && typeof data.tzCoords === 'object' && !Array.isArray(data.tzCoords)) ? data.tzCoords : {};
    window.__tzCoords = tzCoords;
    if (config.effect == null) config.effect = config.snow === false ? 'none' : 'snow'; // old configs only had boolean snow
    send({ cmd: 'pv_dash_status' });
    if (data.browserWindow) {
      // The detached browser window is only the preview chrome over the native page.
      pvWindowId = Number(data.windowId) || 0;
      pvIsDetachedWin = !!data.isDetachedWindow;
      if (pvIsDetachedWin) document.body.dataset.detachedWin = '1';
      else delete document.body.dataset.detachedWin;
      applyConfig();
      applyLang();
      const wc = document.getElementById('pv-winctl');
      if (wc) wc.hidden = false;
      return;
    }
    cachedModels = data.models && data.models.availableModels ? data.models : null;
    dbRecentModels = Array.isArray(data.dbRecentModels) ? data.dbRecentModels : [];
    cachedEffort = config.effortCache && Array.isArray(config.effortCache.options) ? config.effortCache : null;
    drafts = data.drafts && typeof data.drafts === 'object' ? data.drafts : {};
    projectsList = data.projects || [];
    sessionsList = data.sessions || [];
    home = data.home || '';
    fillFonts(data.fonts || []);
    fillLatinFonts(data.latinfonts || data.fonts || [], !!(data.config && data.config.latinFont));
    fillMonoFonts(data.monofonts || data.fonts || []);
    applyConfig();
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
      if (config.resumeLast !== false) {
        const last = sessionsList.find((s) => s.id === config.lastSession) || sessionsList[0];
        if (last) openSession(last.id);
      }
    }
  };

  // ---------- Secure Vault notes (chat + page selection dialog) ----------
  const VAULT_FOLDER_SVG = '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><path d="M1.8 4.4c0-.7.5-1.2 1.2-1.2h3l1.3 1.4h5.7c.7 0 1.2.5 1.2 1.2v5.4c0 .7-.5 1.2-1.2 1.2H3c-.7 0-1.2-.5-1.2-1.2z"/></svg>';
  const VAULT_OK_SVG = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
  const vaultChatPending = new Map();
  let vaultNoteDlg = null;
  let vaultReqSeq = 0;
  function vaultBaseName(path) {
    const text = String(path || '');
    if (!text || text === '/') return '/';
    const parts = text.split('/').filter(Boolean);
    return parts.length ? parts[parts.length - 1] : '/';
  }
  function vaultDeriveTitle(text) {
    for (const raw of String(text || '').split(/\r?\n/)) {
      const line = String(raw || '').trim().replace(/^[#>*\s]+/, '').trim();
      if (line) return Array.from(line).slice(0, 60).join('').trim();
    }
    return '';
  }
  function vaultChatTitle(sid) {
    const s = sessionsList.find((x) => x.id === sid);
    return (s && s.title) || t('newChatTitle');
  }
  function vaultNoteTitleDefault(payload) {
    const payloadTitle = String((payload && (payload.title || payload.sourceTitle)) || '').trim();
    if (payloadTitle) return payloadTitle;
    return vaultDeriveTitle(payload && payload.text);
  }
  function closeVaultFolderCard(dlg) {
    if (!dlg || !dlg.folderCard) return;
    dlg.folderCard.remove();
    dlg.folderCard = null;
    dlg.folderState = null;
    dlg.folderReqId = 0;
    dlg.card.hidden = false;
  }
  function closeVaultNoteDialog() {
    const dlg = vaultNoteDlg;
    if (!dlg) return;
    if (dlg.onKey) document.removeEventListener('keydown', dlg.onKey, true);
    if (dlg.overlay && dlg.overlay.parentNode) dlg.overlay.parentNode.removeChild(dlg.overlay);
    if (vaultNoteDlg === dlg) vaultNoteDlg = null;
  }
  function renderVaultNoteChips(dlg) {
    const recent = [];
    const source = Array.isArray(config.vaultRecentFolders) ? config.vaultRecentFolders : [];
    for (const item of source) {
      if (typeof item !== 'string' || !item || recent.includes(item)) continue;
      recent.push(item);
      if (recent.length >= 5) break;
    }
    if (!dlg.selectedFolder && recent.length) dlg.selectedFolder = recent[0];
    const chips = [dlg.selectedFolder, ...recent.filter((p) => p !== dlg.selectedFolder)]
      .filter(Boolean)
      .slice(0, 5);
    dlg.chipsBox.textContent = '';
    for (const path of chips) {
      const chip = el('button', 'vm-chip' + (path === dlg.selectedFolder ? ' on' : ''));
      chip.type = 'button';
      chip.title = path;
      chip.innerHTML = VAULT_FOLDER_SVG;
      chip.appendChild(el('span', '', vaultBaseName(path)));
      chip.onclick = () => {
        dlg.selectedFolder = path;
        renderVaultNoteChips(dlg);
      };
      dlg.chipsBox.appendChild(chip);
    }
    const more = el('button', 'vm-chip more', recent.length ? t('vaultNoteOtherFolder') : t('vaultNoteFolderLabel'));
    more.type = 'button';
    more.onclick = () => openVaultFolderPicker(dlg);
    dlg.chipsBox.appendChild(more);
  }
  function renderVaultFolderList(dlg) {
    const st = dlg.folderState;
    if (!st) return;
    st.list.textContent = '';
    if (st.error && !st.error.hidden) return;
    if (st.loading) {
      st.list.appendChild(el('div', 'pbs-note', '…'));
      return;
    }
    const q = String(st.search.value || '').trim().toLowerCase();
    const shown = st.folders.filter((f) => !q || String(f.path || '').toLowerCase().includes(q));
    if (!shown.length) {
      st.list.appendChild(el('div', 'pbs-note', t('searchEmpty')));
      return;
    }
    for (const folder of shown) {
      const row = el('div', 'vm-frow' + (folder.path === st.selected ? ' on' : ''));
      row.innerHTML = VAULT_FOLDER_SVG;
      row.appendChild(el('span', '', folder.name || vaultBaseName(folder.path)));
      const full = el('span', 'path', folder.path || '');
      full.dir = 'ltr';
      row.appendChild(full);
      row.onclick = () => {
        st.selected = folder.path;
        renderVaultFolderList(dlg);
      };
      st.list.appendChild(row);
    }
  }
  function showVaultFolderCard(dlg) {
    if (dlg.folderCard) return;
    dlg.card.hidden = true;
    const card = el('div', 'modal vm-modal');
    card.appendChild(el('div', 'modal-title', t('vaultFolderPickTitle')));
    const body = el('div', 'modal-body');
    const search = document.createElement('input');
    search.className = 'modal-input';
    search.type = 'text';
    search.placeholder = t('vaultFolderSearchPh');
    search.setAttribute('dir', 'auto');
    body.appendChild(search);
    const err = el('div', 'vm-error');
    err.hidden = true;
    body.appendChild(err);
    const list = el('div', 'vm-flist');
    body.appendChild(list);
    card.appendChild(body);
    const actions = el('div', 'modal-actions');
    const choose = el('button', 'primary', t('vaultFolderPickBtn'));
    choose.type = 'button';
    const cancel = el('button', '', t('vaultNoteCancel'));
    cancel.type = 'button';
    actions.append(choose, cancel);
    card.appendChild(actions);
    dlg.overlay.appendChild(card);
    dlg.folderCard = card;
    dlg.folderState = { search, err, list, folders: [], selected: dlg.selectedFolder || '', loading: true, error: err };
    search.oninput = () => renderVaultFolderList(dlg);
    choose.onclick = () => {
      const st = dlg.folderState;
      if (!st || !st.selected) return;
      dlg.selectedFolder = st.selected;
      closeVaultFolderCard(dlg);
      renderVaultNoteChips(dlg);
    };
    cancel.onclick = () => closeVaultFolderCard(dlg);
    renderVaultFolderList(dlg);
  }
  function openVaultFolderPicker(dlg) {
    if (!dlg || dlg.folderCard) return;
    showVaultFolderCard(dlg);
    dlg.folderReqId = ++vaultReqSeq;
    send({ cmd: 'vault_folders', id: dlg.folderReqId });
  }
  window.__vaultFolders = (res) => {
    const dlg = vaultNoteDlg;
    if (!dlg) return;
    const hasId = res && res.id != null;
    if (hasId && (!dlg.folderReqId || res.id !== dlg.folderReqId)) return;
    if (!dlg.folderCard) {
      if (hasId) return;
      showVaultFolderCard(dlg);
    }
    const st = dlg.folderState;
    if (!st) return;
    st.loading = false;
    if (!res || !res.ok) {
      st.folders = [];
      st.error.hidden = false;
      st.error.textContent = vaultErrText(res && res.error) || t('searchEmpty');
      renderVaultFolderList(dlg);
      return;
    }
    const raw = Array.isArray(res.folders) ? res.folders : [];
    st.folders = raw.filter((f) => f && typeof f.path === 'string' && f.path.trim())
      .map((f) => ({ path: f.path.trim(), name: f.name || vaultBaseName(f.path) }));
    st.error.hidden = true;
    if (!st.selected || !st.folders.some((f) => f.path === st.selected)) {
      st.selected = st.folders.length ? st.folders[0].path : '';
    }
    renderVaultFolderList(dlg);
  };
  function showVaultNoteToast(path, learning) {
    const toast = el('div', 'vm-toast');
    toast.style.cssText = 'position:fixed;z-index:120;left:50%;bottom:20px;transform:translateX(-50%);max-width:min(720px,calc(100vw - 32px));background:var(--card);border:1px solid var(--border);border-radius:10px;padding:9px 12px;box-shadow:0 12px 30px rgba(0,0,0,.25);color:var(--text);';
    const ok = el('span', 'ok');
    ok.innerHTML = VAULT_OK_SVG;
    toast.appendChild(ok);
    const text = el('span', '');
    let label = t('vaultNoteSaved').replace('{path}', path || '');
    if (learning) label += ' · ' + t('vaultNoteSavedLearning');
    text.textContent = label;
    toast.appendChild(text);
    const open = el('a', '', t('openBtn'));
    open.href = '#';
    open.onclick = (e) => { e.preventDefault(); send({ cmd: 'vault_open_app' }); toast.remove(); };
    toast.appendChild(open);
    document.body.appendChild(toast);
    setTimeout(() => { if (toast.isConnected) toast.remove(); }, 6000);
  }
  function openVaultNoteDialog(opts) {
    closeVaultNoteDialog();
    const data = opts || {};
    const content = String(data.content != null ? data.content : '');
    const titleDefault = String(data.title != null ? data.title : '') || vaultDeriveTitle(content);
    const overlay = el('div', 'modal-backdrop');
    const card = el('div', 'modal vm-modal');
    card.appendChild(el('div', 'modal-title', t('vaultNoteTitle')));
    card.appendChild(el('div', 'modal-hint', t('vaultNoteHint')));
    const body = el('div', 'modal-body');
    body.appendChild(el('div', 'vm-label', t('vaultNoteBodyLabel')));
    const quote = el('div', 'vm-quote', content);
    quote.setAttribute('dir', 'auto');
    body.appendChild(quote);
    body.appendChild(el('div', 'vm-label', t('vaultNoteTitleLabel')));
    const titleInput = document.createElement('input');
    titleInput.className = 'modal-input';
    titleInput.type = 'text';
    titleInput.setAttribute('dir', 'auto');
    titleInput.value = titleDefault;
    body.appendChild(titleInput);
    body.appendChild(el('div', 'vm-label', t('vaultNoteFolderLabel')));
    const chipsBox = el('div', 'vm-chips');
    body.appendChild(chipsBox);
    const check = el('label', 'vm-check');
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.checked = !!config.vaultLearnLast;
    check.appendChild(checkbox);
    check.appendChild(el('span', '', t('vaultNoteLearning')));
    check.appendChild(el('span', 'vm-hint', t('vaultNoteLearningHint')));
    body.appendChild(check);
    card.appendChild(body);
    const actions = el('div', 'modal-actions');
    const saveBtn = el('button', 'primary', t('vaultNoteSave'));
    saveBtn.type = 'button';
    const cancelBtn = el('button', '', t('vaultNoteCancel'));
    cancelBtn.type = 'button';
    actions.append(saveBtn, cancelBtn);
    card.appendChild(actions);
    const errorBox = el('div', 'vm-error');
    errorBox.hidden = true;
    card.appendChild(errorBox);
    overlay.appendChild(card);
    document.body.appendChild(overlay);
    const dlg = {
      overlay, card, content, titleInput, chipsBox, checkbox, errorBox, saveBtn, cancelBtn,
      selectedFolder: '', folderCard: null, folderState: null, pending: false, lastLearning: false,
      folderReqId: 0, saveReqId: 0, onKey: null,
    };
    vaultNoteDlg = dlg;
    renderVaultNoteChips(dlg);
    cancelBtn.onclick = () => closeVaultNoteDialog();
    saveBtn.onclick = () => {
      if (!vaultNoteDlg || dlg.pending) return;
      const folder = dlg.selectedFolder || '';
      const title = String(dlg.titleInput.value || '').trim();
      const learning = !!dlg.checkbox.checked;
      dlg.pending = true;
      dlg.lastLearning = learning;
      dlg.saveReqId = ++vaultReqSeq;
      dlg.saveBtn.disabled = true;
      dlg.errorBox.hidden = true;
      send({ cmd: 'vault_note_save', id: dlg.saveReqId, folder, title, content: dlg.content, learning });
    };
    overlay.addEventListener('mousedown', (e) => {
      if (e.target !== overlay) return;
      if (dlg.folderCard) closeVaultFolderCard(dlg);
      else closeVaultNoteDialog();
    });
    dlg.onKey = (e) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      if (dlg.folderCard) closeVaultFolderCard(dlg);
      else closeVaultNoteDialog();
    };
    document.addEventListener('keydown', dlg.onKey, true);
    titleInput.focus();
  }
  function openVaultNoteForAnswer(wrap) {
    const answer = rawText.get(wrap) || '';
    const chatTitle = vaultChatTitle(activeId);
    const content = answer + '\n\n---\nمنبع: چت «' + chatTitle + '» — هرمس';
    const title = vaultDeriveTitle(answer) || chatTitle || t('newChatTitle');
    openVaultNoteDialog({ content, title });
  }
  function saveWholeChat(s) {
    if (!s || !s.id) return;
    vaultChatPending.set(s.id, s);
    send({ cmd: 'session_chat_rows', session: s.id, sid: s.id });
  }
  window.__chatRows = (sid, rows) => {
    const s = vaultChatPending.get(sid);
    if (!s) return;
    vaultChatPending.delete(sid);
    if (activeId !== sid) return;
    const title = String(s.title || '') || t('newChatTitle');
    const list = Array.isArray(rows) ? rows : [];
    const blocks = list
      .filter((r) => r && (r.role === 'user' || r.role === 'assistant') && r.content != null && String(r.content).trim() !== '')
      .map((r) => '**' + (r.role === 'user' ? 'کاربر' : 'دستیار') + ':**\n' + String(r.content));
    let content = '# ' + title;
    if (blocks.length) content += '\n\n' + blocks.join('\n\n');
    const now = new Date();
    const date = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0') + '-' + String(now.getDate()).padStart(2, '0');
    content += '\n\n---\nمنبع: چت هرمس — ' + title + ' · ' + date;
    openVaultNoteDialog({ content, title });
  };
  window.__vaultNoteOpen = (payload) => {
    const p = payload && typeof payload === 'object' ? payload : {};
    if (p.kind && p.kind !== 'page') {
      openVaultNoteDialog({ content: String(p.text || p.content || ''), title: vaultNoteTitleDefault(p) });
      return;
    }
    const text = String(p.text || '');
    const title = String(p.sourceTitle || p.title || '').trim();
    const url = String(p.url || '');
    let content = text;
    if (title || url) {
      const label = title || url;
      content += '\n\n---\nمنبع: ' + (url ? '[' + label + '](' + url + ')' : label);
    }
    openVaultNoteDialog({ content, title: title || vaultDeriveTitle(text) });
  };
  window.__vaultNoteSaved = (res) => {
    const dlg = vaultNoteDlg;
    if (!dlg) return;
    const hasId = res && res.id != null;
    if (hasId && res.id !== dlg.saveReqId) return;
    dlg.saveReqId = 0;
    dlg.pending = false;
    dlg.saveBtn.disabled = false;
    if (!res || !res.ok) {
      dlg.errorBox.hidden = false;
      dlg.errorBox.textContent = t('vaultNoteFailed') + (vaultErrText(res && res.error) || t('unknownError'));
      return;
    }
    const folder = dlg.selectedFolder || '';
    const learning = res.learning != null ? !!res.learning : !!dlg.lastLearning;
    if (folder) {
      const old = Array.isArray(config.vaultRecentFolders) ? config.vaultRecentFolders : [];
      config.vaultRecentFolders = [folder, ...old.filter((x) => typeof x === 'string' && x && x !== folder)].slice(0, 5);
    }
    config.vaultLearnLast = learning;
    saveConfig();
    closeVaultNoteDialog();
    showVaultNoteToast(res.path || '', learning);
  };
  window.__vaultOpenUrl = (url) => {
    if (url) send({ cmd: 'pv_navigate', url, new_tab: true });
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
  $('#proc-view-close').onclick = closeProcView;
  $('#attach').onclick = () => {
    bgPickPending = false;
    if (!acpDead) send({ cmd: 'pick_images' });
  };
  $('#proc-btn').onclick = (e) => {
    e.stopPropagation();
    toggleProcMenu('title');
  };
  $('#chat-proc-btn').onclick = (e) => {
    e.stopPropagation();
    toggleProcMenu('chat');
  };
  // ---------- preview browser chrome (HTML; pages are GTK WebKit behind it) ----------
  // No upper cap: the pane may grow up to the window width, keeping 240 CSS px of chat visible.
  const pvMaxW = () => Math.max(280, Math.round((window.innerWidth - 240) * (Number(config.zoom) || 1)));
  const rawPvW = (v) => Math.max(280, Number(v) || 360);
  const clampPvW = (v) => Math.min(pvMaxW(), rawPvW(v));
  // Rust owns the pane width (native host geometry); JS copies it as-is. Clamping here (or in
  // __previewState/__previewSpace) desyncs the HTML chrome from the WebKit host until a later
  // state push, so the page paints past the pane. Only the viewport-driven paths that also
  // send pv_width to Rust (resize, drag) clamp.
  let pvW = rawPvW(config.previewWidth);
  let pvState = { open: false, width: pvW, active: 0, tabs: [] };
  let idLastWebHost = '';
  function pvContainers() { return pvState.containers || []; }
  function pvContainer(id) { return pvContainers().find((c) => c.id === id) || null; }
  function pvCtxColor(c) { return PV_CONTAINER_COLORS[c && c.color] || PV_CONTAINER_COLORS.blue; }
  function pvCtxBg(hex) { return hex + '1f'; }
  const PV_SESSION_COLORS = Object.keys(PV_CONTAINER_COLORS);
  function pvSessions() {
    const list = pvState.sessions;
    if (Array.isArray(list) && list.length) return list;
    return [{
      id: pvState.activeSession || 1,
      name: '',
      color: 'blue',
      active: true,
      tabCount: (pvState.tabs || []).length,
      pinnedCount: (pvState.tabs || []).filter((x) => x.pinned).length,
      playingAudio: (pvState.tabs || []).some((x) => x.playingAudio),
      projectId: '',
    }];
  }
  function pvActiveSession() {
    const list = pvSessions();
    return list.find((s) => s.active) || list.find((s) => s.id === pvState.activeSession) || list[0];
  }
  function pvSessionLabel(s) { return s && s.name ? s.name : t('sessionDefault'); }
  function pvSessionIsDefault(s, list) {
    if (!s) return false;
    if ('isDefault' in s) return !!s.isDefault;
    const arr = list || pvSessions();
    if (arr.some((x) => x.id === 1)) return s.id === 1;
    return arr.length > 0 && arr[0].id === s.id;
  }
  function pvSessionContentCount(s) {
    if (!s) return 0;
    if (s.contentTabCount != null) return Math.max(0, Number(s.contentTabCount) || 0);
    return Math.max(0, Number(s.tabCount) || 0);
  }
  function pvSessionMoveTargets(excludeId, list) {
    const arr = (list || pvSessions()).filter((x) => x.id !== excludeId);
    arr.sort((a, b) => (pvSessionIsDefault(b, list) ? 1 : 0) - (pvSessionIsDefault(a, list) ? 1 : 0));
    return arr;
  }
  function pvSessionHex(s) { return PV_CONTAINER_COLORS[s && s.color] || PV_CONTAINER_COLORS.blue; }
  function pvSessionNextColor() {
    const used = new Set(pvSessions().map((s) => s.color));
    return PV_SESSION_COLORS.find((c) => !used.has(c)) || PV_SESSION_COLORS[pvSessions().length % PV_SESSION_COLORS.length];
  }
  let pvSessionsOpen = false, pvSessionNewOpen = false, pvSessionNewColor = 'blue';
  let pvSessionEditId = 0, pvSessionEditColor = 'blue', pvSessionConfirmId = 0, pvSessionError = '';
  function activeSessionAnchor() {
    if (config.pvVertical) {
      if (config.pvVtabCollapsed && !pvVtabsHover) return $('#pv-vtabs-sess-mini') || $('#pv-vtabs-dock');
      return $('#pv-vtabs-session') || $('#pv-vtabs-sess-mini');
    }
    return $('#pv-session-btn');
  }
  function pvSessionSwatches(activeColor, onPick) {
    const wrap = el('div', 'pv-sp-swatches');
    for (const cname of PV_SESSION_COLORS) {
      const sw = el('button', 'pv-sp-sw' + (activeColor === cname ? ' on' : ''));
      sw.type = 'button';
      sw.style.setProperty('--sw', PV_CONTAINER_COLORS[cname]);
      sw.title = cname;
      sw.onclick = (ev) => {
        ev.stopPropagation();
        wrap.querySelectorAll('.pv-sp-sw').forEach((x) => x.classList.remove('on'));
        sw.classList.add('on');
        onPick(cname);
      };
      wrap.appendChild(sw);
    }
    return wrap;
  }
  function renderSessionsPopover() {
    const pop = $('#pv-sessions-pop');
    if (!pop) return;
    const list = pvSessions();
    const totalTabs = list.reduce((a, s) => a + (Number(s.tabCount) || 0), 0);
    const sum = $('#pv-sp-sum');
    if (sum) sum.textContent = t('sessionSummary').replace('{s}', String(list.length)).replace('{t}', String(totalTabs));
    const projHint = $('#pv-sp-proj-hint');
    if (projHint) {
      projHint.textContent = '';
      const pid = pvState.panelProject || '';
      const pname = pvState.panelProjectName || '';
      const pcol = pvState.panelProjectColor || '';
      const hasProjSess = pid && list.some((s) => s.projectId === pid);
      if (pid && pname && !hasProjSess) {
        projHint.hidden = false;
        const btn = el('button', 'pv-sp-proj-btn');
        btn.type = 'button';
        if (pcol) btn.style.setProperty('--pc', pcol);
        btn.textContent = '+ ' + t('sessionCreateForProject').replace('{name}', pname);
        btn.onclick = (ev) => {
          ev.stopPropagation();
          send({ cmd: 'pv_session_create', name: pname, color: pcol || pvSessionNextColor(), projectId: pid, switch: true, focus: false });
          closeSessionsPopover();
        };
        projHint.appendChild(btn);
      } else {
        projHint.hidden = true;
      }
    }
    const listBox = $('#pv-sp-list');
    if (listBox) {
      listBox.textContent = '';
      const allRow = el('div', 'pv-sess-row pv-sess-all');
      allRow.style.setProperty('--rc', 'var(--muted)');
      allRow.appendChild(el('span', 'pv-sess-row-dot'));
      const allMeta = el('div', 'pv-sess-row-meta');
      allMeta.appendChild(el('div', 'pv-sess-row-name', t('sessionAll')));
      allMeta.appendChild(el('div', 'pv-sess-row-sub', t('grpTabsCount').replace('{n}', String(totalTabs))));
      allRow.appendChild(allMeta);
      allRow.classList.toggle('active', !!pvState.allView);
      if (pvState.allView) allRow.appendChild(el('span', 'pv-sess-check', '✓'));
      allRow.onclick = () => {
        if (!pvState.allView) send({ cmd: 'pv_all_view', on: true });
        closeSessionsPopover();
      };
      listBox.appendChild(allRow);
      listBox.appendChild(el('div', 'pv-sp-sep'));
      for (const s of list) {
        const hex = pvSessionHex(s);
        const sLabel = pvSessionLabel(s);
        if (pvSessionConfirmId === s.id && !pvSessionIsDefault(s, list)) {
          const contentCount = pvSessionContentCount(s);
          const targets = pvSessionMoveTargets(s.id, list);
          const box = el('div', 'pv-sess-confirm');
          box.appendChild(el('div', '', t('sessionDeleteWarn').replace('{name}', () => sLabel).replace('{n}', String(contentCount))));
          let sel = null;
          if (targets.length) {
            sel = el('select', 'pbs-sess-move-sel');
            for (const tg of targets) {
              const opt = document.createElement('option');
              opt.value = String(tg.id);
              opt.textContent = pvSessionLabel(tg);
              sel.appendChild(opt);
            }
            sel.onclick = (ev) => ev.stopPropagation();
            box.appendChild(sel);
          }
          const btns = el('div', 'pv-sp-form-btns');
          const no = el('button', '', t('cancel'));
          no.type = 'button';
          no.onclick = (ev) => { ev.stopPropagation(); pvSessionConfirmId = 0; renderSessionsPopover(); };
          const yes = el('button', 'pv-sp-danger', t('sessionDeleteCloseTabs'));
          yes.type = 'button';
          yes.onclick = (ev) => { ev.stopPropagation(); pvSessionConfirmId = 0; send({ cmd: 'pv_session_delete', session: s.id }); };
          btns.append(no, yes);
          if (sel) {
            const mv = el('button', 'pv-sp-primary', t('sessionMoveAndDelete'));
            mv.type = 'button';
            mv.onclick = (ev) => {
              ev.stopPropagation();
              const moveTo = Number(sel.value) || 0;
              pvSessionConfirmId = 0;
              send({ cmd: 'pv_session_delete', session: s.id, moveTo });
            };
            btns.appendChild(mv);
          }
          box.appendChild(btns);
          listBox.appendChild(box);
          continue;
        }
        if (pvSessionEditId === s.id) {
          const box = el('div', 'pv-sess-edit');
          const inp = document.createElement('input');
          inp.type = 'text';
          inp.maxLength = 40;
          inp.value = s.name || '';
          inp.placeholder = t('sessionNamePh');
          inp.onkeydown = (ev) => {
            if (ev.key === 'Enter') {
              ev.preventDefault();
              send({ cmd: 'pv_session_update', session: s.id, name: inp.value.trim(), color: pvSessionEditColor });
            } else if (ev.key === 'Escape') {
              ev.preventDefault();
              ev.stopPropagation();
              pvSessionEditId = 0; pvSessionError = '';
              renderSessionsPopover();
            }
          };
          box.appendChild(inp);
          box.appendChild(pvSessionSwatches(pvSessionEditColor, (c) => { pvSessionEditColor = c; }));
          if (pvSessionError) box.appendChild(el('div', 'pv-sp-err', pvSessionError));
          const btns = el('div', 'pv-sp-form-btns');
          const save = el('button', 'pv-sp-primary', t('save'));
          save.type = 'button';
          save.onclick = (ev) => {
            ev.stopPropagation();
            send({ cmd: 'pv_session_update', session: s.id, name: inp.value.trim(), color: pvSessionEditColor });
          };
          const cancel = el('button', '', t('cancel'));
          cancel.type = 'button';
          cancel.onclick = (ev) => { ev.stopPropagation(); pvSessionEditId = 0; pvSessionError = ''; renderSessionsPopover(); };
          btns.append(cancel, save);
          box.appendChild(btns);
          listBox.appendChild(box);
          setTimeout(() => { try { inp.focus(); inp.select(); } catch (_) {} }, 10);
          continue;
        }
        const row = el('div', 'pv-sess-row' + (s.active ? ' active' : ''));
        row.style.setProperty('--rc', hex);
        row.dataset.sessionId = String(s.id);
        row.appendChild(el('span', 'pv-sess-row-dot'));
        const meta = el('div', 'pv-sess-row-meta');
        meta.appendChild(el('div', 'pv-sess-row-name', sLabel));
        const sub = el('div', 'pv-sess-row-sub');
        sub.appendChild(el('span', '', t('grpTabsCount').replace('{n}', String(s.tabCount || 0))));
        if (s.projectId) sub.appendChild(el('span', 'pv-sess-pbadge', t('sessionProjectLink')));
        if (s.playingAudio) sub.appendChild(el('span', '', '♪'));
        meta.appendChild(sub);
        row.appendChild(meta);
        const acts = el('div', 'pv-sess-row-acts');
        const edit = el('button', 'pv-sess-act');
        edit.type = 'button';
        edit.title = t('sessionEdit');
        edit.innerHTML = '<svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"><path d="M11.2 2.4 13.6 4.8 5.2 13.2 2 14l.8-3.2z"/></svg>';
        edit.onclick = (ev) => {
          ev.stopPropagation();
          pvSessionConfirmId = 0;
          pvSessionNewOpen = false;
          pvSessionError = '';
          pvSessionEditId = s.id;
          pvSessionEditColor = s.color || 'blue';
          renderSessionsPopover();
        };
        acts.appendChild(edit);
        if (list.length > 1 && !pvSessionIsDefault(s, list)) {
          const del = el('button', 'pv-sess-act del');
          del.type = 'button';
          del.title = t('sessionDelete');
          del.innerHTML = '<svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><path d="M3 4.5h10M6.5 2.5h3M4.5 4.5l.7 9h5.6l.7-9"/></svg>';
          del.onclick = (ev) => {
            ev.stopPropagation();
            if (pvSessionContentCount(s) === 0) {
              pvSessionConfirmId = 0;
              send({ cmd: 'pv_session_delete', session: s.id });
              return;
            }
            pvSessionEditId = 0;
            pvSessionNewOpen = false;
            pvSessionError = '';
            pvSessionConfirmId = s.id;
            renderSessionsPopover();
          };
          acts.appendChild(del);
        }
        row.appendChild(acts);
        if (s.active) row.appendChild(el('span', 'pv-sess-check', '✓'));
        row.onclick = () => {
          if (!s.active) send({ cmd: 'pv_session_switch', session: s.id });
          closeSessionsPopover();
        };
        listBox.appendChild(row);
      }
    }
    const newBtn = $('#pv-sp-new-btn');
    const form = $('#pv-sp-form');
    const errEl = $('#pv-sp-err');
    if (newBtn) newBtn.hidden = pvSessionNewOpen;
    if (form) form.hidden = !pvSessionNewOpen;
    if (pvSessionNewOpen) {
      const swBox = $('#pv-sp-colors');
      if (swBox) {
        swBox.textContent = '';
        swBox.appendChild(pvSessionSwatches(pvSessionNewColor, (c) => { pvSessionNewColor = c; }));
      }
      if (errEl) {
        errEl.hidden = !pvSessionError;
        errEl.textContent = pvSessionError;
      }
    }
  }
  function positionSessionsPopover(anchor) {
    const pop = $('#pv-sessions-pop');
    if (!pop) return;
    const vw = window.innerWidth, vh = window.innerHeight;
    const pw = pop.offsetWidth || 308;
    const ph = pop.offsetHeight || 260;
    const r = (anchor && anchor.getBoundingClientRect && anchor.getBoundingClientRect().width > 0)
      ? anchor.getBoundingClientRect()
      : { left: 16, right: 100, top: 46, bottom: 72 };
    let left = r.left, top = r.bottom + 6;
    if (config.pvVertical && config.pvVtabCollapsed && !pvVtabsHover) {
      left = r.right + 8;
      top = r.top;
    }
    left = Math.max(6, Math.min(left, vw - pw - 6));
    top = Math.max(6, Math.min(top, vh - ph - 6));
    pop.style.left = Math.round(left) + 'px';
    pop.style.top = Math.round(top) + 'px';
    pop.style.right = 'auto';
  }
  function openSessionsPopover(anchor, startNew) {
    const pop = $('#pv-sessions-pop');
    if (!pop) return;
    closePvCtx();
    closeSplitPicker();
    closeHibPopover();
    pvSessionEditId = 0;
    pvSessionConfirmId = 0;
    pvSessionError = '';
    pvSessionNewOpen = !!startNew;
    if (startNew) pvSessionNewColor = pvSessionNextColor();
    pvSessionsOpen = true;
    pop.hidden = false;
    renderSessionsPopover();
    syncSessionExpandedState();
    positionSessionsPopover(anchor || activeSessionAnchor());
    syncOverlay();
    if (startNew) {
      const inp = $('#pv-sp-input');
      if (inp) { inp.value = ''; setTimeout(() => { try { inp.focus(); } catch (_) {} }, 15); }
    }
  }
  function closeSessionsPopover() {
    if (!pvSessionsOpen) return;
    pvSessionsOpen = false;
    pvSessionNewOpen = false;
    pvSessionEditId = 0;
    pvSessionConfirmId = 0;
    pvSessionError = '';
    const pop = $('#pv-sessions-pop');
    if (pop) pop.hidden = true;
    syncSessionExpandedState();
    syncOverlay();
  }
  function syncSessionExpandedState() {
    for (const id of ['pv-session-btn', 'pv-vtabs-session', 'pv-vtabs-sess-mini']) {
      const b = document.getElementById(id);
      if (!b) continue;
      b.classList.toggle('on', pvSessionsOpen);
      b.setAttribute('aria-expanded', String(pvSessionsOpen));
    }
  }
  window.__pvToggleSessions = () => {
    if (pvSessionsOpen) closeSessionsPopover();
    else openSessionsPopover(activeSessionAnchor(), false);
  };
  window.__pvSessionResult = (res) => {
    if (!res) return;
    if (res.ok) {
      pvSessionError = '';
      pbsSessEditId = 0;
      pbsSessConfirmId = 0;
      const sf = $('#pbs-sess-form'), se = $('#pbs-sess-f-err');
      if (sf) sf.hidden = true;
      if (se) se.hidden = true;
      if (res.op === 'create') {
        pvSessionNewOpen = false;
        const inp = $('#pv-sp-input');
        if (inp) inp.value = '';
        if (pvSessionsOpen) closeSessionsPopover();
      } else if (res.op === 'update') {
        pvSessionEditId = 0;
        if (pvSessionsOpen) renderSessionsPopover();
      } else if (res.op === 'delete') {
        pvSessionConfirmId = 0;
        if (pvSessionsOpen) renderSessionsPopover();
      }
      renderSessionsSettingsPane();
      return;
    }
    const known = ['empty', 'duplicate', 'too_long', 'too_many', 'last_session', 'default_session', 'invalid_target'];
    pvSessionError = known.includes(res.error) ? t('sessionErr_' + res.error) : t('sessionErr_default');
    const sf = $('#pbs-sess-form'), se = $('#pbs-sess-f-err');
    if (sf && !sf.hidden && se) {
      se.textContent = pvSessionError;
      se.hidden = false;
    }
    if (pvSessionsOpen) renderSessionsPopover();
  };
  function renderPvSessionUI() {
    const list = pvSessions();
    const cur = pvActiveSession();
    const allView = !!pvState.allView;
    const hex = allView ? '#8b8f96' : pvSessionHex(cur);
    const lbl = allView ? t('sessionAll') : pvSessionLabel(cur);
    const chrome = $('#pv-chrome');
    if (chrome) chrome.style.setProperty('--sess-color', hex);
    const nameEl = $('#pv-session-name');
    if (nameEl) nameEl.textContent = lbl;
    const btn = $('#pv-session-btn');
    if (btn) btn.title = t('sessionsTitle') + ': ' + lbl;
    const vtabs = $('#pv-vtabs');
    if (vtabs) vtabs.style.setProperty('--sess-color', hex);
    const vTitle = $('#pv-vtabs-title');
    if (vTitle) vTitle.textContent = lbl;
    const vCount = $('#pv-vtabs-scount');
    if (vCount) vCount.textContent = String((pvState.tabs || []).length);
    const vBtn = $('#pv-vtabs-session');
    if (vBtn) vBtn.title = t('sessionsTitle') + ': ' + lbl;
    const mini = $('#pv-vtabs-sess-mini');
    if (mini) mini.title = t('sessionsTitle') + ': ' + lbl;
    const miniLetter = $('#pv-vtabs-sess-letter');
    if (miniLetter) {
      const ch = Array.from(String(lbl).trim())[0] || '•';
      miniLetter.textContent = ch.toUpperCase();
    }
    const dock = $('#pv-vtabs-dock');
    if (dock) {
      dock.textContent = '';
      for (const s of list) {
        const shex = pvSessionHex(s);
        const slbl = pvSessionLabel(s);
        const dbtn = el('button', 'pv-vdock-item' + (s.active ? ' active' : '') + (s.playingAudio ? ' audio' : ''));
        dbtn.type = 'button';
        dbtn.setAttribute('role', 'tab');
        dbtn.setAttribute('aria-selected', String(!!s.active));
        dbtn.style.setProperty('--dc', shex);
        dbtn.dataset.sessionId = String(s.id);
        dbtn.title = slbl + ' (' + (s.tabCount || 0) + ')';
        dbtn.appendChild(el('span', 'pv-vdock-dot'));
        if (s.active) dbtn.appendChild(el('span', 'pv-vdock-lbl', slbl));
        dbtn.onclick = (ev) => {
          ev.stopPropagation();
          if (!s.active) send({ cmd: 'pv_session_switch', session: s.id });
          else openSessionsPopover(dbtn, false);
        };
        dock.appendChild(dbtn);
      }
      const add = el('button', 'pv-vdock-add');
      add.type = 'button';
      add.title = t('sessionAdd');
      add.innerHTML = '<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M8 2.5v11M2.5 8h11"/></svg>';
      add.onclick = (ev) => {
        ev.stopPropagation();
        openSessionsPopover(add, true);
      };
      dock.appendChild(add);
    }
    syncSessionExpandedState();
    renderSessionsSettingsPane();
    if (pvSessionsOpen) renderSessionsPopover();
  }
  const PV_GROUP_COLORS = [['grey','#5f6368'],['blue','#1a73e8'],['red','#d93025'],['yellow','#f0a800'],
    ['green','#188038'],['pink','#d01884'],['purple','#9334e6'],['cyan','#007b83']];
  const pvGrpColor = (name) => (PV_GROUP_COLORS.find((c) => c[0] === name) || PV_GROUP_COLORS[1])[1];
  const pvGroup = (id) => (pvState.groups || []).find((g) => g.id === id) || null;
  const pvDefaultGroupColor = () => { const used = new Set((pvState.groups || []).map((g) => g.color));
    return (PV_GROUP_COLORS.find((c) => !used.has(c[0])) || PV_GROUP_COLORS[1])[0]; };
  // Flatten tabs into strip runs: free tabs, or a colour group at its first tab's place.
  // Collapsed groups (withCollapsed=false) contribute no tabs; the tab sheet passes true.
  function pvGroupRuns(tabs, withCollapsed) {
    const byId = new Map((pvState.groups || []).map((g) => [g.id, g]));
    const members = new Map();
    for (const tab of tabs) {
      if (tab.group && byId.has(tab.group)) {
        if (!members.has(tab.group)) members.set(tab.group, []);
        members.get(tab.group).push(tab);
      }
    }
    const out = [];
    const seen = new Set();
    for (const tab of tabs) {
      const g = tab.group ? byId.get(tab.group) : null;
      if (!g) { out.push({ tab }); continue; }
      if (seen.has(g.id)) continue;
      seen.add(g.id);
      out.push({ group: g, tabs: (g.collapsed && !withCollapsed) ? [] : (members.get(g.id) || []) });
    }
    return out;
  }
  // Adjacent split partners render as one framed unit; groups still own all their tabs.
  function pvPairItems(tabs) {
    const out = [];
    const used = new Set();
    for (let i = 0; i < tabs.length; i++) {
      const tab = tabs[i];
      if (!tab || used.has(tab.id)) continue;
      const next = tabs[i + 1];
      if (tab.split && next && !used.has(next.id) && next.id === tab.split) {
        used.add(tab.id); used.add(next.id);
        out.push({ split: [tab, next] });
        i++;
      } else {
        out.push({ tab });
      }
    }
    return out;
  }
  function pvSplitRuns(runs) {
    const out = [];
    for (let i = 0; i < runs.length; i++) {
      const run = runs[i];
      if (run.tab) {
        const next = runs[i + 1];
        if (run.tab.split && next && next.tab && next.tab.id === run.tab.split) {
          out.push({ split: [run.tab, next.tab] });
          i++;
        } else {
          out.push(run);
        }
      } else {
        out.push(run);
      }
    }
    return out;
  }
  function hibAge(savedAt) {
    const s = Math.max(0, Math.floor(Date.now() / 1000) - (Number(savedAt) || 0));
    if (s < 60) return t('timeNow');
    if (s < 3600) return t('timeMin').replace('{n}', String(Math.floor(s / 60)));
    if (s < 86400) return t('timeHour').replace('{n}', String(Math.floor(s / 3600)));
    if (s < 172800) return t('timeYesterday');
    const d = new Date((Number(savedAt) || 0) * 1000);
    return d.toLocaleDateString(lang === 'fa' ? 'fa-IR' : 'en-GB');
  }
  function pvHibRow(h, opts) {
    opts = opts || {};
    const row = el('div', opts.sheet ? 'pv-sheet-hib' : 'pv-hib-row');
    const dot = el('span', 'pv-hib-dot');
    dot.style.background = pvGrpColor(h.color);
    const meta = el('div', 'pv-hib-meta');
    meta.appendChild(el('div', 'pv-hib-name', h.name || t('grpUnnamed')));
    meta.appendChild(el('div', 'pv-hib-sub',
      t('grpTabsCount').replace('{n}', String(Number(h.tabs) || 0)) + ' · ' + hibAge(h.savedAt)));
    const restore = el('button', 'pv-hib-btn', t('hibRestore'));
    const doRestore = () => {
      send({ cmd: 'pv_group_restore', id: h.id });
      if (opts.closeSheet) closeTabSheet();
      else if (opts.closePopover) closeHibPopover();
    };
    restore.onclick = (e) => { e.stopPropagation(); doRestore(); };
    const del = el('button', 'pv-hib-x', '×');
    del.title = t('hibDelete');
    del.onclick = (e) => { e.stopPropagation(); send({ cmd: 'pv_group_delete_h', id: h.id }); };
    row.onclick = () => doRestore();
    row.append(dot, meta, restore, del);
    return row;
  }
  function renderHibPopover() {
    const hib = pvState.hibernated || [];
    const sum = $('#pv-hib-sum');
    const total = pvState.hibTabs != null
      ? Number(pvState.hibTabs) || 0
      : hib.reduce((a, h) => a + (Number(h.tabs) || 0), 0);
    if (sum) sum.textContent = t('hibSummary').replace('{g}', String(hib.length)).replace('{t}', String(total));
    const list = $('#pv-hib-list');
    if (list) {
      list.textContent = '';
      if (hib.length === 0) list.appendChild(el('div', 'pv-hib-empty', t('hibEmpty')));
      for (const h of hib) list.appendChild(pvHibRow(h, { closePopover: true }));
    }
    const all = $('#pv-hib-all');
    if (all) all.hidden = (pvState.groups || []).length === 0;
  }
  function openHibPopover() {
    const btn = $('#pv-hib-btn'), m = $('#pv-hib');
    if (!btn || !m) return;
    closeSplitPicker();
    renderHibPopover();
    m.hidden = false;
    pvHibOpen = true;
    btn.classList.add('on');
    const r = btn.getBoundingClientRect();
    m.style.top = Math.min(window.innerHeight - m.offsetHeight - 4, r.bottom + 6) + 'px';
    m.style.left = Math.max(4, Math.min(r.left, window.innerWidth - m.offsetWidth - 4)) + 'px';
    syncOverlay();
  }
  function closeHibPopover() {
    if (!pvHibOpen) return;
    pvHibOpen = false;
    const m = $('#pv-hib');
    if (m) m.hidden = true;
    const btn = $('#pv-hib-btn');
    if (btn) btn.classList.remove('on');
    syncOverlay();
  }
  let pvNewTabMode = false, pvDetachedFull = false, pvPanelMode = false, pvErrorMode = false;
  let pvErrorProxyTimer = 0, pvErrorActiveTabId = 0, pvErrorCopyTimer = 0;
  let pvHibOpen = false, pvTabDrag = null;
  let pvDragDirty = false;
  let pvActiveSeen = 0, pvOverlaySent = false;
  let pvSiteInfoOpen = false, pvSiteInfoReqSeq = 0, pvSiteInfoData = null, pvSiteInfoAnchor = null;
  let pvCertViewerOpen = false, pvCertReqSeq = 0, pvCertData = null, pvCertTab = 'general', pvCertChainIdx = 0, pvCertFieldIdx = 0;
  let cmActiveTab = 'sites', cmSystemCasLoaded = false, cmManagerData = { exceptions: [], customCas: [], sessionSites: [] }, cmSystemCas = [];
  const PV_VTAB_COLLAPSED = 48, PV_VTAB_DEFAULT = 240, PV_VTAB_MIN = 180, PV_VTAB_MAX = 380;
  function rawVtabW() {
    const w = Number(config.pvVtabWidth) || PV_VTAB_DEFAULT;
    return Math.max(PV_VTAB_MIN, Math.min(PV_VTAB_MAX, Math.round(w)));
  }
  function effectiveVtabW() {
    if (!config.pvVertical) return 0;
    const z = browserWin() ? 1 : (Number(config.zoom) || 1);
    const fill = !!pvState.open && !!pvState.fill;
    const wide = fill || browserWin();
    const avail = wide ? window.innerWidth : (pvW / z - 14);
    const want = (config.pvVtabCollapsed && !pvVtabsHover) ? PV_VTAB_COLLAPSED : rawVtabW();
    return avail > 0 ? Math.min(want, Math.max(PV_VTAB_COLLAPSED, Math.round(avail - 180))) : want;
  }
  const SPLIT_ICON_SVG = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="2.5" width="12" height="11" rx="2"/><path d="M8 2.5v11"/></svg>';
  let pvDividerDrag = null;
  function browserZoom() { return browserWin() ? 1 : (Number(config.zoom) || 1); }
  function pvDividerMetrics() {
    if (!pvState || !pvState.splitWide) return null;
    const A = pvState.areaRect;
    if (!A || !(Number(A.w) > 0) || !(Number(A.h) > 0)) return null;
    const active = (pvState.tabs || []).find((tab) => tab.active);
    if (!active) return null;
    const z = browserZoom();
    const gap = 6 / z;
    const axis = active.splitAxis === 'v' ? 'v' : 'h';
    const ratio = Math.max(0.25, Math.min(0.75, Number(active.splitRatio != null ? active.splitRatio : 0.5)));
    return {
      z, gap, axis, ratio,
      ax: Number(A.x) / z, ay: Number(A.y) / z,
      aw: Number(A.w) / z, ah: Number(A.h) / z,
      rawX: Number(A.x), rawY: Number(A.y),
      rawW: Number(A.w), rawH: Number(A.h),
    };
  }
  function positionPvDivider(div, m, ratio) {
    const r = Math.max(0.25, Math.min(0.75, Number(ratio)));
    if (m.axis === 'h') {
      div.style.left = (m.rawX + (m.rawW - 6) * r) + 'px';
      div.style.top = m.rawY + 'px';
      div.style.width = '6px';
      div.style.height = m.rawH + 'px';
    } else {
      div.style.left = m.rawX + 'px';
      div.style.top = (m.rawY + (m.rawH - 6) * r) + 'px';
      div.style.width = m.rawW + 'px';
      div.style.height = '6px';
    }
  }
  function renderPvDivider() {
    const div = $('#pv-divider');
    if (!div) return;
    const m = pvDividerMetrics();
    if (!m) {
      div.hidden = true;
      div.classList.remove('h', 'v', 'dragging');
      return;
    }
    div.classList.toggle('h', m.axis === 'h');
    div.classList.toggle('v', m.axis === 'v');
    if (!(pvDividerDrag && pvDividerDrag.pointer === div)) positionPvDivider(div, m, m.ratio);
    div.hidden = false;
  }
  function pvDividerRatioAt(clientPos, m) {
    const usable = (m.axis === 'h' ? m.aw : m.ah) - m.gap;
    if (usable <= 0) return m.ratio;
    const raw = m.axis === 'h' ? (clientPos - m.ax) / usable : (clientPos - m.ay) / usable;
    return Math.max(0.25, Math.min(0.75, raw));
  }
  function renderPvSplitBar(tabs) {
    const bar = $('#pv-split-bar');
    const on = !!(pvState.open && pvState.splitNarrow);
    document.body.classList.toggle('pv-split-narrow', on);
    if (!bar) return;
    bar.hidden = !on;
    bar.textContent = '';
    if (!on) return;
    const list = Array.isArray(tabs) && tabs.length ? tabs : (pvState.tabs || []);
    const active = list.find((tab) => tab.active) || (pvState.tabs || []).find((tab) => tab.active);
    if (!active || !active.split) return;
    let pair = list.filter((tab) => tab.id === active.id || tab.id === active.split);
    if (pair.length < 2) pair = (pvState.tabs || []).filter((tab) => tab.id === active.id || tab.id === active.split);
    for (const tab of pair) {
      const seg = el('div', 'pv-split-seg' + (tab.active ? ' on' : ''));
      seg.setAttribute('role', 'button');
      seg.tabIndex = 0;
      seg.title = pvTabLabel(tab);
      seg.appendChild(pvTabIcon(tab));
      seg.appendChild(el('span', 'pv-split-seg-label', pvTabLabel(tab)));
      const close = el('button', 'pv-split-seg-close', '×');
      close.type = 'button';
      close.title = t('closeTab');
      close.onclick = (e) => { e.stopPropagation(); closePvTab(tab); };
      seg.appendChild(close);
      seg.onclick = () => send({ cmd: 'pv_select_tab', tab: tab.id });
      seg.onkeydown = (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          send({ cmd: 'pv_select_tab', tab: tab.id });
        }
      };
      bar.appendChild(seg);
    }
  }
  {
    const div = $('#pv-divider');
    if (div) {
      div.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        const m = pvDividerMetrics();
        if (!m) return;
        e.preventDefault();
        try { div.setPointerCapture(e.pointerId); } catch (_) {}
        div.classList.add('dragging');
        pvDividerDrag = { pointer: div, id: e.pointerId, m, lastRatio: m.ratio, lastSent: 0 };
      });
      div.addEventListener('pointermove', (e) => {
        const d = pvDividerDrag;
        if (!d || d.id !== e.pointerId) return;
        const r = pvDividerRatioAt(d.m.axis === 'h' ? e.clientX : e.clientY, d.m);
        d.lastRatio = r;
        positionPvDivider(div, d.m, r);
        const now = Date.now();
        if (now - d.lastSent >= 40) {
          d.lastSent = now;
          send({ cmd: 'pv_split_ratio', ratio: r });
        }
      });
      const finish = (e) => {
        const d = pvDividerDrag;
        if (!d || d.id !== e.pointerId) return;
        pvDividerDrag = null;
        div.classList.remove('dragging');
        try { if (div.hasPointerCapture(e.pointerId)) div.releasePointerCapture(e.pointerId); } catch (_) {}
        send({ cmd: 'pv_split_ratio', ratio: d.lastRatio });
      };
      div.addEventListener('pointerup', finish);
      div.addEventListener('pointercancel', finish);
    }
  }
  const PV_TAB_MOBILE_ENTER_W = 110;
  const PV_TAB_MOBILE_EXIT_W = 120;
  const PV_TAB_PINNED_SLOT_W = 36;
  const PV_TAB_GRP_SLOT_W = 70;
  const PV_TAB_GAP_W = 2;
  function computeTabsAvailWidth(paneW, wide) {
    const row = document.getElementById('pv-tabs-row');
    const rowW = (row && row.clientWidth > 0) ? row.clientWidth : Math.max(0, paneW - (wide ? 0 : 14));
    let controlsW = 0;
    let visibleSiblings = 0;
    if (row) {
      for (const ch of row.children) {
        if (ch.id === 'pv-tabs' || ch.id === 'pv-tab-active' || ch.id === 'pv-tabcount') continue;
        if (ch.hidden) continue;
        const st = getComputedStyle(ch);
        if (st.display === 'none') continue;
        let w = ch.offsetWidth || 0;
        if (ch.id === 'pv-session-btn') w = Math.min(148, w > 0 ? w : 86);
        else if (w === 0) {
          if (ch.id === 'pv-winctl') w = browserWin() ? 132 : 0;
          else if (ch.id === 'pv-fill') w = browserWin() ? 0 : 26;
          else if (ch.id === 'pv-hib-btn') w = 42;
          else w = 26;
        }
        controlsW += w;
        visibleSiblings += 1;
      }
    } else {
      controlsW = browserWin() ? 290 : 190;
      visibleSiblings = 5;
    }
    const gapsW = 4 * (visibleSiblings + 1);
    return Math.max(0, rowW - 18 - controlsW - gapsW);
  }
  function shouldUseMobileTabs(paneW, tabsAvailW, tabs, groups, vertical, wasNarrow) {
    if (vertical) return false;
    if (paneW < 420) return true;
    const list = Array.isArray(tabs) ? tabs : [];
    const gList = Array.isArray(groups) ? groups : [];
    let pinnedCount = 0;
    const collapsedIds = new Set();
    const validGroupIds = new Set();
    for (const g of gList) {
      if (!g) continue;
      validGroupIds.add(g.id);
      if (g.collapsed) collapsedIds.add(g.id);
    }
    const usedGroupIds = new Set();
    let normalCount = 0;
    for (const tab of list) {
      if (tab.pinned) { pinnedCount += 1; continue; }
      const gid = tab.group && validGroupIds.has(tab.group) ? tab.group : 0;
      if (gid) usedGroupIds.add(gid);
      if (gid && collapsedIds.has(gid)) continue;
      normalCount += 1;
    }
    const remaining = tabsAvailW - pinnedCount * PV_TAB_PINNED_SLOT_W - usedGroupIds.size * PV_TAB_GRP_SLOT_W;
    if (normalCount === 0) return remaining < 0;
    const avgTabW = (remaining - Math.max(0, normalCount - 1) * PV_TAB_GAP_W) / normalCount;
    return avgTabW < (wasNarrow ? PV_TAB_MOBILE_EXIT_W : PV_TAB_MOBILE_ENTER_W);
  }
  function applyPvWidth() {
    // The detached browser window's chrome webview is NOT zoomed like the chat webview, so
    // its HTML must stay at 1x (a 1/zoom inverse would shrink the chrome and leave a
    // transparent gap above the page host).
    const z = browserWin() ? 1 : (Number(config.zoom) || 1);
    document.documentElement.style.setProperty('--pv-inv', String(1 / z));
    // Dot, gap and ring border are all whole device px and the same parity, so the ring centres.
    const dotPx = Math.round(5 * z), edgePx = Math.max(1, Math.round(z));
    document.documentElement.style.setProperty('--dot-sz', (dotPx / z) + 'px');
    document.documentElement.style.setProperty('--dot-ring-in', (2 * edgePx / z) + 'px');
    document.documentElement.style.setProperty('--dot-ring-bw', (edgePx / z) + 'px');
    document.documentElement.style.setProperty('--pv-w', pvW + 'px');
    const vstrip = effectiveVtabW();
    document.documentElement.style.setProperty('--pv-vstrip', vstrip + 'px');
    document.body.classList.toggle('pv-open', !!pvState.open);
    document.body.classList.toggle('pv-vertical', !!config.pvVertical);
    const vtabs = document.getElementById('pv-vtabs');
    if (vtabs) {
      vtabs.classList.toggle('collapsed', !!config.pvVtabCollapsed);
      vtabs.classList.toggle('hover-open', !!(config.pvVtabCollapsed && pvVtabsHover));
    }
    const fill = !!pvState.open && !!pvState.fill;
    document.body.classList.toggle('pv-fill', fill);
    // Collapse the pill strip into mobile-type tab holding (active tab pill + count button
    // opening #pv-tabsheet) whenever the pane is narrow OR average tab width gets too small.
    const wide = fill || browserWin();
    const paneW = wide ? window.innerWidth : pvW / z;
    const chrome = document.getElementById('pv-chrome');
    const wasNarrow = !!(chrome && chrome.classList.contains('narrow'));
    const tabsAvailW = computeTabsAvailWidth(paneW, wide);
    const narrow = shouldUseMobileTabs(paneW, tabsAvailW, pvState.tabs, pvState.groups, !!config.pvVertical, wasNarrow);
    if (chrome) chrome.classList.toggle('narrow', narrow);
    if (!pvState.open || (!narrow && !pvSheetAll)) closeTabSheet();
    // #pv-w is device px (the GTK overlay isn't zoomed); CSS px here are z times smaller.
    // The pane sits on the inline-end edge (left in RTL, right in LTR), so reserve the same edge.
    document.getElementById('app').style.marginInlineEnd = pvState.open && !fill ? (pvW / z) + 'px' : '';
    renderStatusBar();
    renderPvDivider();
  }
  // ---------- preview file browser (the files tab; its DOM lives here, not in WebKit) ----------
  const FOLDER_SVG = '<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"><path d="M1.5 4.2c0-.7.6-1.2 1.2-1.2h3.1l1.4 1.5h6.1c.7 0 1.2.6 1.2 1.2v6.1c0 .7-.6 1.2-1.2 1.2H2.7c-.7 0-1.2-.6-1.2-1.2V4.2z"/></svg>';
  // Incognito mask shown instead of a favicon on private tabs.
  const PRIVATE_SVG = '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"><path d="M2.2 7.3 3.6 3.7h8.8l1.4 3.6"/><circle cx="5.2" cy="10.3" r="2"/><circle cx="10.8" cy="10.3" r="2"/><path d="M7.2 10.3h1.6"/></svg>';
  // Pure icon subset (assets/pure, inlined into ui/pure-icons.js) — same extension map as max-file-manager.
  const PURE_KIND = {
    png: 'image', jpg: 'image', jpeg: 'image', gif: 'image', webp: 'image', svg: 'image',
    bmp: 'image', avif: 'image', ico: 'image',
    mp4: 'video', m4v: 'video', mkv: 'video', mov: 'video', webm: 'video', avi: 'video',
    wmv: 'video', flv: 'video', ogv: 'video', m2ts: 'video', mpg: 'video', mpeg: 'video', '3gp': 'video',
    mp3: 'audio', flac: 'audio', wav: 'audio', ogg: 'audio', m4a: 'audio', opus: 'audio',
    zip: 'archive', tar: 'archive', gz: 'archive', xz: 'archive', '7z': 'archive',
    rar: 'archive', bz2: 'archive', zst: 'archive',
    txt: 'text', md: 'text', log: 'text', ttl: 'text', rtf: 'text',
    doc: 'doc', docx: 'doc', odt: 'doc', pdf: 'pdf',
    xls: 'sheet', xlsx: 'sheet', csv: 'sheet', ods: 'sheet',
    ppt: 'slides', pptx: 'slides', odp: 'slides',
    ts: 'code', tsx: 'code', js: 'code', jsx: 'code', py: 'code', rs: 'code', c: 'code', h: 'code',
    cpp: 'code', hpp: 'code', java: 'code', go: 'code', rb: 'code', sh: 'code', css: 'code',
    html: 'code', json: 'code', yml: 'code', yaml: 'code', toml: 'code', sql: 'code',
  };
  function fileIcon(ent) {
    const ext = ent.name.includes('.') ? ent.name.split('.').pop().toLowerCase() : '';
    const img = el('img', 'pf-ipic');
    img.alt = '';
    img.src = window.PURE_ICONS[ent.dir ? 'dir' : (PURE_KIND[ext] || 'file')];
    return img;
  }
  let pvFiles = { path: '', parent: null, entries: [], truncated: false, error: '', file: null, want: '', root: '', showHidden: false, cols: [] };
  let pvFilesOpenSeq = 0;
  const joinPath = (a, b) => a.replace(/\/+$/, '') + '/' + b;
  const fmtSize = (n) => n < 1024 ? n + ' B' : n < 1048576 ? Math.round(n / 102.4) / 10 + ' KB' : Math.round(n / 104857.6) / 10 + ' MB';
  const FILES_VIEWS = ['details', 'thumbs', 'columns'];
  const filesView = () => (FILES_VIEWS.includes(config.filesView) ? config.filesView : 'details');
  const FILE_IMG_RE = /\.(png|jpe?g|gif|webp|bmp|svg|avif)$/i;
  const FILE_PDF_RE = /\.pdf$/i;
  const FILE_DOCX_RE = /\.docx$/i;
  const FILE_PPTX_RE = /\.pptx$/i;
  const FILE_XLSX_RE = /\.xlsx$/i;
  const FILE_EPUB_RE = /\.epub$/i;
  const FILE_MD_RE = /\.(md|markdown|mdx)$/i;
  const FILE_HTML_RE = /\.(html?|xhtml)$/i;
  const FILE_AUDIO_RE = /\.(mp3|flac|wav|ogg|m4a|opus)$/i;
  const FILE_VIDEO_RE = /\.(mp4|m4v|mkv|webm|mov|avi|ogv|wmv|flv|m2ts|mpg|mpeg|3gp)$/i;
  const FILE_ARCHIVE_RE = /\.(zip|tar|gz|tgz|bz2|tbz2|xz|txz|zst|7z|rar|iso|cbz|cbr|cb7)$/i;
  const THUMB_MAX = 4 * 1024 * 1024;
  function fmtDate(secs) {
    if (!secs) return '';
    const d = new Date(secs * 1000);
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  }
  function filesRoot() {
    if (browserWin() && pvState && pvState.panelRoot) return pvState.panelRoot;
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
    pvFiles.cols = [];
    filesOpenDir(root);
  }
  function filesFetch(path) {
    return ipcFilesList(path, pvFiles.showHidden).then((r) => {
      if (r && r.ok) {
        return { ok: true, path: r.path, parent: r.parent || null, entries: r.entries || [], truncated: !!r.truncated };
      }
      return { ok: false, error: t('filesError') };
    });
  }
  function filesApply(dir, r) {
    dir.entries = r.ok ? r.entries : [];
    dir.truncated = r.ok ? r.truncated : false;
    dir.error = r.ok ? '' : r.error;
    if (r.ok) dir.parent = r.parent;
  }
  function filesCol(path, parent, entries, truncated, error) {
    return { path, parent, entries: entries || [], truncated: !!truncated, error: error || '', sel: '' };
  }
  function filesOpenDir(path) {
    if (!path) return;
    pvFiles.want = path;
    pvFiles.path = path;
    pvFiles.file = null;
    pvFiles.error = '';
    pvFiles.cols = [];
    renderFilesPanel();
    filesFetch(path).then((r) => {
      if (pvFiles.want !== path) return;
      if (r.ok) pvFiles.path = r.path;
      filesApply(pvFiles, r);
      if (filesView() === 'columns') pvFiles.cols = [filesCol(pvFiles.path, pvFiles.parent, pvFiles.entries, pvFiles.truncated, pvFiles.error)];
      renderFilesPanel();
    });
  }
  // Miller columns: a folder click extends the column strip to its right.
  function filesOpenCol(col, ent) {
    const dirPath = joinPath(col.path, ent.name);
    pvFiles.want = dirPath;
    pvFiles.cols = pvFiles.cols.slice(0, pvFiles.cols.indexOf(col) + 1);
    col.sel = ent.name;
    renderFilesPanel();
    filesFetch(dirPath).then((r) => {
      if (pvFiles.want !== dirPath) return;
      const next = filesCol(r.ok ? r.path : dirPath, col.path, [], false, '');
      if (r.ok) next.parent = r.parent;
      filesApply(next, r);
      pvFiles.cols.push(next);
      pvFiles.path = next.path;
      pvFiles.parent = next.parent;
      pvFiles.entries = next.entries;
      pvFiles.truncated = next.truncated;
      pvFiles.error = next.error;
      renderFilesPanel();
    });
  }
  function filesOpenFile(name, dirPath) {
    const path = joinPath(dirPath || pvFiles.path, name);
    const dir = dirPath || pvFiles.path;
    if (FILE_IMG_RE.test(name)) {
      pvFiles.file = { name, path, dir, img: true };
      renderFilesPanel();
      return;
    }
    if (FILE_PDF_RE.test(name) || FILE_EPUB_RE.test(name) || FILE_MD_RE.test(name)) {
      const kind = FILE_PDF_RE.test(name) ? 'pdf' : FILE_EPUB_RE.test(name) ? 'epub' : 'md';
      pvFiles.file = { kind, name, path, dir };
      renderFilesPanel();
      return;
    }
    if (FILE_DOCX_RE.test(name) || FILE_PPTX_RE.test(name) || FILE_XLSX_RE.test(name)) {
      const kind = FILE_DOCX_RE.test(name) ? 'docx' : FILE_PPTX_RE.test(name) ? 'pptx' : 'xlsx';
      pvFiles.file = { kind, name, path, dir };
      renderFilesPanel();
      return;
    }
    if (FILE_AUDIO_RE.test(name) || FILE_VIDEO_RE.test(name)) {
      pvFiles.file = { kind: FILE_AUDIO_RE.test(name) ? 'audio' : 'video', name, path, dir };
      renderFilesPanel();
      return;
    }
    if (FILE_ARCHIVE_RE.test(name)) {
      pvFiles.file = { kind: 'archive', name, path, dir, entries: [], count: 0, format: '', capped: false, error: '', loading: true };
      renderFilesPanel();
      ipcFileArchive(path).then((r) => {
        const f = pvFiles.file;
        if (!f || f.path !== path) return;
        f.loading = false;
        f.ok = !!(r && r.ok);
        if (r) {
          f.entries = r.entries || [];
          f.count = r.count || 0;
          f.format = r.format || '';
          f.capped = !!r.capped;
          f.error = r.error || '';
        }
        renderFilesPanel();
      });
      return;
    }
    pvFiles.file = { name, path, dir, text: '', error: '', loading: true };
    renderFilesPanel();
    readTextFile(path).then((text) => {
      const f = pvFiles.file;
      if (!f || f.path !== path) return;
      f.loading = false;
      f.text = text;
      renderFilesPanel();
    });
  }
  function filesPick(ent, col) {
    if (col) {
      if (ent.dir) { filesOpenCol(col, ent); return; }
      if (col.sel === ent.name) { filesOpenFile(ent.name, col.path); return; }
      col.sel = ent.name;
      pvFiles.cols = pvFiles.cols.slice(0, pvFiles.cols.indexOf(col) + 1);
      renderFilesPanel();
      return;
    }
    if (ent.dir) filesOpenDir(joinPath(pvFiles.path, ent.name));
    else filesOpenFile(ent.name);
  }
  function filesRow(ent, col) {
    const row = el('div', 'pf-row' + (ent.dir ? ' dir' : '') + (ent.symlink ? ' link' : '') + (ent.broken ? ' broken' : '')
      + (col && col.sel === ent.name ? ' sel' : ''));
    const ico = el('span', 'pf-ico');
    ico.appendChild(fileIcon(ent));
    const name = el('span', 'pf-name', ent.name);
    name.setAttribute('dir', 'auto');
    row.append(ico, name);
    if (ent.symlink && !col) {
      const target = el('span', 'pf-target', '→ ' + (ent.link || ''));
      target.title = ent.broken ? t('filesBroken') + ': ' + (ent.link || '') : (ent.link || '');
      row.append(target);
    }
    if (!ent.dir && !col) {
      row.append(el('span', 'pf-size', fmtSize(ent.size)));
      row.append(el('span', 'pf-date', fmtDate(ent.mtime)));
    }
    row.onclick = () => filesPick(ent, col);
    return row;
  }
  function renderFilesPanel() {
    const panel = $('#pv-files');
    if (!panel || panel.hidden) return;
    const f = pvFiles.file;
    const body = $('#pf-body');
    const pp = $('#pv-path');
    if (pp && document.activeElement !== pp) pp.value = (f ? f.path : pvFiles.path) || '';
    const view = filesView();
    $('#pf-hidden').classList.toggle('on', pvFiles.showHidden);
    $('#pf-back').disabled = !f && !pvFiles.parent && !(view === 'columns' && pvFiles.cols.length > 1);
    $('#pf-up').disabled = !(f ? f.dir : pvFiles.parent);
    for (const v of FILES_VIEWS) $('#pf-v-' + v).classList.toggle('on', view === v);
    body.textContent = '';
    body.className = '';
    if (f) {
      if (f.img) { renderFilesImage(body, f); return; }
      if (f.loading) { body.appendChild(el('div', 'pf-empty', '…')); return; }
      if (f.error) { body.appendChild(el('div', 'pf-empty', f.error)); return; }
      if (f.kind === 'pdf' || f.kind === 'epub' || f.kind === 'md' || f.kind === 'docx' || f.kind === 'pptx' || f.kind === 'xlsx') { renderFilesFrame(body, f); return; }
      if (f.kind === 'audio' || f.kind === 'video') { renderFilesMedia(body, f); return; }
      if (f.kind === 'archive') { renderFilesArchive(body, f); return; }
      if (f.text == null) { body.appendChild(el('div', 'pf-empty', t('filesNoPreview'))); return; }
      if (FILE_HTML_RE.test(f.name)) { renderFilesHtml(body, f); return; }
      body.appendChild(codeBlock(f.text, f.name));
      return;
    }
    if (view === 'columns') { renderFilesColumns(body); return; }
    if (pvFiles.error) { body.appendChild(el('div', 'pf-empty', pvFiles.error)); return; }
    if (!pvFiles.entries.length) { body.appendChild(el('div', 'pf-empty', t('filesEmpty'))); return; }
    if (view === 'thumbs') renderFilesThumbs(body); else renderFilesDetails(body);
  }
  function cleanHtml(html) {
    // same rule as max-file-manager: preview, never execute
    return String(html)
      .replace(/<script\b[\s\S]*?<\/script>/gi, '')
      .replace(/<script\b[^>]*>/gi, '')
      .replace(/<(iframe|object|embed|frame|frameset)\b[^>]*>/gi, '')
      .replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
      .replace(/(href|src)\s*=\s*(["'])\s*javascript:[^"']*\2/gi, '$1="#"')
      .replace(/javascript:/gi, '');
  }
  // URL + base of the loopback preview file server; cached per open file.
  function fileUrlFor(f, then) {
    if (f.urlPayload) { then(f.urlPayload); return; }
    ipcFileUrl(f.path).then((p) => {
      if (!pvFiles.file || pvFiles.file.path !== f.path) return;
      f.urlPayload = p;
      then(p);
    });
  }
  function renderFilesFrame(body, f) {
    body.className = 'pf-frame-mode';
    const wrap = el('div', 'pf-frame-wrap');
    body.appendChild(wrap);
    fileUrlFor(f, (p) => {
      if (!p || !p.url) { wrap.appendChild(el('div', 'pf-empty', t('fileUnreadable'))); return; }
      wrap.textContent = '';
      const theme = document.body.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
      const frame = el('iframe', 'pf-frame');
      frame.src = p.base + '/v/viewer.html?k=' + f.kind + '&u=' + encodeURIComponent(p.url)
        + '&theme=' + theme + '&lang=' + (config.lang === 'en' ? 'en' : 'fa')
        + '&z=1';
      wrap.appendChild(frame);
    });
  }
  function renderFilesMedia(body, f) {
    body.className = 'pf-media-mode';
    const wrap = el('div', 'pf-mediawrap');
    body.appendChild(wrap);
    const isVideo = f.kind === 'video';
    const showError = () => {
      wrap.textContent = '';
      wrap.appendChild(el('div', 'pf-empty', t(isVideo ? 'filesVideoError' : 'filesAudioError')));
    };
    const mount = (url) => {
      if (!pvFiles.file || pvFiles.file.path !== f.path) return;
      wrap.textContent = '';
      const media = el(isVideo ? 'video' : 'audio', isVideo ? 'pf-video' : 'pf-audio');
      media.controls = true;
      media.preload = 'metadata';
      media.src = url;
      media.addEventListener('error', () => {
        if (!pvFiles.file || pvFiles.file.path !== f.path) return;
        if (!isVideo || f.prepareTried) { showError(); return; }
        // WebKit/GStreamer cannot demux or decode this file: let ffmpeg remux/transcode it once.
        f.prepareTried = true;
        wrap.textContent = '';
        wrap.appendChild(el('div', 'pf-empty', t('filesPreparingVideo')));
        ipcVideoPrepare(f.path).then((r) => {
          if (!pvFiles.file || pvFiles.file.path !== f.path) return;
          if (r && r.ok && r.url) {
            f.urlPayload = Object.assign({}, f.urlPayload || {}, { url: r.url });
            mount(r.url);
          } else showError();
        });
      });
      wrap.appendChild(media);
      if (isVideo) {
        const pip = el('button', 'pf-pip');
        pip.type = 'button';
        pip.title = t('pip');
        pip.setAttribute('aria-label', t('pip'));
        pip.innerHTML = '<svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" aria-hidden="true"><rect x="1.2" y="2.4" width="11.6" height="9.2" rx="1.5"/><rect x="7.2" y="7.4" width="4.2" height="3" rx="0.8" fill="currentColor" stroke="none"/></svg>';
        pip.onclick = () => {
          const v = wrap.querySelector('video');
          if (!v) return;
          const wasPaused = v.paused;
          v.pause();
          send({
            cmd: 'pip_open', src: v.currentSrc || v.src || '',
            time: v.currentTime || 0, paused: wasPaused, duration: v.duration || 0,
            rate: v.playbackRate || 1, volume: v.volume, muted: !!v.muted,
            vw: v.videoWidth || 0, vh: v.videoHeight || 0, title: f.name || '',
          });
        };
        wrap.appendChild(pip);
      }
    };
    fileUrlFor(f, (p) => {
      if (!p || !p.url) { wrap.appendChild(el('div', 'pf-empty', t('fileUnreadable'))); return; }
      mount(p.url);
    });
  }
  function renderFilesArchive(body, f) {
    const head = el('div', 'pf-arch-head',
      t('filesArchiveCount', { n: f.count }) + (f.format ? ' · ' + f.format : ''));
    body.appendChild(head);
    if (!f.ok) { body.appendChild(el('div', 'pf-empty', f.error || t('fileUnreadable'))); return; }
    for (const x of f.entries) {
      const row = el('div', 'pf-row pf-arch-row' + (x.dir ? ' dir' : ''));
      const ico = el('span', 'pf-ico');
      ico.appendChild(fileIcon(x));
      const name = el('span', 'pf-name', x.name);
      name.setAttribute('dir', 'auto');
      row.append(ico, name);
      if (!x.dir) row.appendChild(el('span', 'pf-size', fmtSize(x.size)));
      body.appendChild(row);
    }
    if (f.capped) body.appendChild(el('div', 'pf-empty', t('filesTruncated', { n: f.entries.length })));
  }
  function renderFilesHtml(body, f) {
    const bar = el('div', 'pf-toggle');
    const viewB = el('button', f.htmlCode ? '' : 'on', t('filesHtmlView'));
    const codeB = el('button', f.htmlCode ? 'on' : '', t('filesHtmlCode'));
    viewB.onclick = () => { f.htmlCode = false; renderFilesPanel(); };
    codeB.onclick = () => { f.htmlCode = true; renderFilesPanel(); };
    bar.append(viewB, codeB);
    body.appendChild(bar);
    if (f.htmlCode) { body.appendChild(codeBlock(f.text || '', f.name)); return; }
    body.className = 'pf-frame-mode';
    const wrap = el('div', 'pf-frame-wrap');
    const frame = el('iframe', 'pf-frame');
    frame.setAttribute('sandbox', '');
    frame.setAttribute('referrerpolicy', 'no-referrer');
    frame.srcdoc = cleanHtml(f.text || '');
    wrap.appendChild(frame);
    body.appendChild(wrap);
  }
  function renderFilesDetails(body) {
    const head = el('div', 'pf-row pf-dhead');
    head.append(el('span', 'pf-ico'), el('span', 'pf-name', t('filesName')),
      el('span', 'pf-size', t('filesSize')), el('span', 'pf-date', t('filesModified')));
    body.appendChild(head);
    for (const ent of pvFiles.entries) body.appendChild(filesRow(ent));
    if (pvFiles.truncated) body.appendChild(el('div', 'pf-empty', t('filesTruncated', { n: pvFiles.entries.length })));
  }
  function renderFilesThumbs(body) {
    const grid = el('div', 'pf-grid');
    for (const ent of pvFiles.entries) {
      const card = el('div', 'pf-card' + (ent.dir ? ' dir' : ''));
      const thumb = el('div', 'pf-thumb');
      thumb.appendChild(fileIcon(ent));
      if (!ent.dir && FILE_IMG_RE.test(ent.name) && ent.size <= THUMB_MAX) {
        const img = el('img', 'pf-timg');
        img.dataset.local = joinPath(pvFiles.path, ent.name);
        thumb.appendChild(img);
        loadLocalImage(img);
      }
      const label = el('div', 'pf-card-name', ent.name);
      label.setAttribute('dir', 'auto');
      label.title = ent.name;
      card.append(thumb, label);
      if (!ent.dir) card.appendChild(el('div', 'pf-card-sub', fmtSize(ent.size)));
      card.onclick = () => filesPick(ent);
      grid.appendChild(card);
    }
    body.appendChild(grid);
    if (pvFiles.truncated) body.appendChild(el('div', 'pf-empty', t('filesTruncated', { n: pvFiles.entries.length })));
  }
  // Gallery: the other images of this folder (same 4 MB cap as the thumbnails view, shared imgCache).
  function filesImageList(f) {
    const ents = f.dir === pvFiles.path ? pvFiles.entries
      : ((pvFiles.cols.find((c) => c.path === f.dir) || {}).entries || []);
    return ents.filter((e) => !e.dir && FILE_IMG_RE.test(e.name) && e.size <= THUMB_MAX);
  }
  // Prev/next through the gallery list, wrapping at the ends; shared by the arrows and arrow keys.
  function filesImageStep(d) {
    const f = pvFiles.file;
    if (!f || !f.img || $('#pv-files').hidden) return false;
    const list = filesImageList(f);
    const i = list.findIndex((e) => e.name === f.name);
    if (list.length < 2 || i < 0) return false;
    filesOpenFile(list[(i + d + list.length) % list.length].name, f.dir);
    return true;
  }
  function renderFilesImage(body, f) {
    body.className = 'pf-img-mode';
    const wrap = el('div', 'pf-imgwrap');
    const img = el('img', 'pf-img');
    img.alt = img.title = f.name;
    img.dataset.local = f.path;
    wrap.appendChild(img);
    loadLocalImage(img);
    body.appendChild(wrap);
    const list = filesImageList(f);
    if (list.length < 2) return;
    for (const [cls, d, path] of [['prev', -1, 'M10 3 5 8l5 5'], ['next', 1, 'M6 3l5 5-5 5']]) {
      const b = el('button', 'pf-nav ' + cls);
      b.innerHTML = `<svg width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg>`;
      b.onclick = () => filesImageStep(d);
      wrap.appendChild(b);
    }
    const strip = el('div', 'pf-gallery');
    for (const ent of list) {
      const t = el('img', 'pf-gitem' + (ent.name === f.name ? ' sel' : ''));
      t.alt = t.title = ent.name;
      t.dataset.local = joinPath(f.dir, ent.name);
      t.onclick = () => filesOpenFile(ent.name, f.dir);
      strip.appendChild(t);
      loadLocalImage(t);
    }
    body.appendChild(strip);
  }
  function renderFilesColumns(body) {
    if (!pvFiles.cols.length) {
      pvFiles.cols = [filesCol(pvFiles.path, pvFiles.parent, pvFiles.entries, pvFiles.truncated, pvFiles.error)];
    }
    body.className = 'pf-cols-mode';
    const wrap = el('div', 'pf-cols');
    for (const col of pvFiles.cols) {
      const c = el('div', 'pf-col');
      if (col.error) c.appendChild(el('div', 'pf-empty', col.error));
      else if (!col.entries.length) c.appendChild(el('div', 'pf-empty', t('filesEmpty')));
      for (const ent of col.entries) c.appendChild(filesRow(ent, col));
      wrap.appendChild(c);
    }
    body.appendChild(wrap);
  }
  function codeBlock(text, name) {
    const allLines = text.split('\n');
    const ext = name.includes('.') ? name.split('.').pop() : '';
    const fam = window.codeFamily ? (window.codeFamily(ext) || window.codeFamily(name)) : null;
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
  let pvGit = { file: null, mode: 'diff', text: '', diff: '', loading: false, error: '', filter: '', autoPickedFor: '' };
  let pvGitResizeObs = null;
  let pvGitLastWide = false;
  function gitPanelIsWide() {
    const panel = $('#pv-git');
    if (!panel) return false;
    const w = panel.clientWidth || 0;
    return w >= 780;
  }
  function ensureGitResizeObserver() {
    const panel = $('#pv-git');
    if (!panel || pvGitResizeObs || typeof ResizeObserver === 'undefined') return;
    pvGitResizeObs = new ResizeObserver(() => {
      const wide = (panel.clientWidth || 0) >= 780;
      panel.classList.toggle('wide', wide);
      if (wide !== pvGitLastWide) {
        pvGitLastWide = wide;
        if (!panel.hidden) renderGitPanel();
      }
    });
    pvGitResizeObs.observe(panel);
  }
  function gitSplitPath(p) {
    const s = String(p || '');
    const i = s.lastIndexOf('/');
    if (i < 0) return { name: s, dir: '' };
    return { name: s.slice(i + 1), dir: s.slice(0, i + 1) };
  }
  function gitMiniBar(added, removed) {
    const bar = el('span', 'pg-bar');
    const a = Number(added) || 0;
    const d = Number(removed) || 0;
    const total = a + d;
    const pips = 5;
    if (total <= 0) {
      for (let i = 0; i < pips; i++) bar.appendChild(el('i', 'pg-pip'));
      return bar;
    }
    let addN = a > 0 ? Math.max(1, Math.round((a / total) * pips)) : 0;
    let delN = d > 0 ? Math.max(1, Math.round((d / total) * pips)) : 0;
    if (addN + delN > pips) {
      if (a >= d) addN = pips - delN; else delN = pips - addN;
    }
    const neutralN = Math.max(0, pips - addN - delN);
    for (let i = 0; i < addN; i++) bar.appendChild(el('i', 'pg-pip add'));
    for (let i = 0; i < delN; i++) bar.appendChild(el('i', 'pg-pip del'));
    for (let i = 0; i < neutralN; i++) bar.appendChild(el('i', 'pg-pip'));
    return bar;
  }
  function gitOpenFile(ent, keepMode) {
    const mode = keepMode && pvGit.mode ? pvGit.mode : 'diff';
    pvGit.file = ent;
    pvGit.mode = mode;
    pvGit.text = '';
    pvGit.diff = '';
    pvGit.loading = false;
    pvGit.error = '';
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
    const wrap = el('div', 'pg-diff');
    const clean = String(text || '').replace(/\n$/, '');
    if (!clean) {
      wrap.appendChild(el('div', 'pg-diff-empty', t('changesEmpty')));
      return wrap;
    }
    const table = el('div', 'pg-diff-lines');
    let oldLn = null, newLn = null;
    for (const line of clean.split('\n')) {
      if (/^(diff |index |--- |\+\+\+ |new file|deleted file|similarity|rename |Binary files)/.test(line)) {
        const row = el('div', 'pg-drow pg-dmeta');
        row.appendChild(el('span', 'pg-meta-txt', line));
        table.appendChild(row);
        continue;
      }
      if (line.startsWith('@@')) {
        const m = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
        if (m) { oldLn = parseInt(m[1], 10); newLn = parseInt(m[2], 10); }
        const row = el('div', 'pg-drow pg-dhunk');
        row.append(
          el('span', 'pg-ln', '⋯'),
          el('span', 'pg-ln', '⋯'),
          el('span', 'pg-sign', ''),
          el('span', 'pg-code', line)
        );
        table.appendChild(row);
        continue;
      }
      let cls = 'ctx', oTxt = '', nTxt = '', sign = ' ', content = line;
      if (line.startsWith('+')) {
        cls = 'add';
        sign = '+';
        content = line.slice(1);
        if (newLn != null) nTxt = String(newLn++);
      } else if (line.startsWith('-')) {
        cls = 'del';
        sign = '−';
        content = line.slice(1);
        if (oldLn != null) oTxt = String(oldLn++);
      } else if (line.startsWith('\\')) {
        cls = 'meta';
        sign = '';
      } else {
        if (line.startsWith(' ')) content = line.slice(1);
        if (oldLn != null) oTxt = String(oldLn++);
        if (newLn != null) nTxt = String(newLn++);
      }
      const row = el('div', 'pg-drow ' + cls);
      row.append(
        el('span', 'pg-ln old', oTxt),
        el('span', 'pg-ln new', nTxt),
        el('span', 'pg-sign', sign),
        el('span', 'pg-code', content)
      );
      table.appendChild(row);
    }
    wrap.appendChild(table);
    return wrap;
  }
  function gitRenderFileList(listEl, files) {
    listEl.textContent = '';
    const q = (pvGit.filter || '').trim().toLowerCase();
    const filtered = q ? files.filter((ent) => String(ent.path || '').toLowerCase().includes(q)) : files;
    if (!filtered.length) {
      listEl.appendChild(el('div', 'pg-no-match', t('changesNoMatch')));
      return;
    }
    const activePath = pvGit.file ? pvGit.file.path : '';
    for (const ent of filtered) {
      const row = el('button', 'pg-row');
      row.type = 'button';
      if (activePath && ent.path === activePath) row.classList.add('on');
      row.title = ent.path;
      const badge = el('span', 'pg-badge ' + (ent.untracked ? 'u' : 'm'), ent.untracked ? 'U' : 'M');
      badge.title = ent.untracked ? t('changesNewFile') : t('changesModified');
      const sp = gitSplitPath(ent.path);
      const meta = el('span', 'pg-fmeta');
      meta.appendChild(el('span', 'pg-fname', sp.name));
      if (sp.dir) meta.appendChild(el('span', 'pg-fdir', sp.dir.replace(/\/$/, '')));
      const right = el('span', 'pg-right');
      const stat = el('span', 'pg-stat');
      if (ent.added) stat.appendChild(el('span', 'pg-add', '+' + ent.added));
      if (ent.removed) stat.appendChild(el('span', 'pg-del', '−' + ent.removed));
      right.append(stat, gitMiniBar(ent.added, ent.removed));
      row.append(badge, meta, right);
      row.onclick = () => gitOpenFile(ent, true);
      listEl.appendChild(row);
    }
  }
  function renderGitPanel() {
    const panel = $('#pv-git');
    if (!panel || panel.hidden) return;
    ensureGitResizeObserver();
    const wide = gitPanelIsWide();
    panel.classList.toggle('wide', wide);
    pvGitLastWide = wide;
    const body = $('#pg-body');
    const d = changesData;
    const root = (d && d.root) || '';
    const pp = $('#pv-path');
    if (pp) pp.value = root;

    // Auto-select the first file once per root load in wide master-detail mode
    if (wide && d && d.ok && d.files && d.files.length) {
      const stillExists = pvGit.file && d.files.some((x) => x.path === pvGit.file.path);
      if (pvGit.file && !stillExists) pvGit.file = null;
      if (!pvGit.file && pvGit.autoPickedFor !== root) {
        pvGit.autoPickedFor = root;
        gitOpenFile(d.files[0], false);
        return;
      }
    } else if (!d || !d.ok || !d.files || !d.files.length) {
      pvGit.file = null;
      pvGit.autoPickedFor = '';
    }

    const f = pvGit.file;
    const pgMode = $('#pg-mode');
    const pgBack = $('#pg-back');
    if (pgMode) pgMode.hidden = true;
    if (pgBack) pgBack.disabled = !f;
    const pgView = $('#pg-view');
    const pgDiff = $('#pg-diff');
    if (pgView) pgView.classList.toggle('on', pvGit.mode === 'view');
    if (pgDiff) pgDiff.classList.toggle('on', pvGit.mode !== 'view');

    // Preserve filter input focus/caret if the shell is only refreshing file list
    const prevFocusFilter = document.activeElement && document.activeElement.id === 'pg-filter-input';
    const prevSelStart = prevFocusFilter ? document.activeElement.selectionStart : 0;

    body.textContent = '';
    if (!d || !d.ok) {
      const empty = el('div', 'pg-empty-card');
      empty.appendChild(el('div', 'pg-empty-title', t('changesFailed')));
      body.appendChild(empty);
      return;
    }
    const files = d.files || [];
    if (!files.length) {
      const empty = el('div', 'pg-empty-card');
      empty.appendChild(el('div', 'pg-empty-title', t('changesEmpty')));
      body.appendChild(empty);
      return;
    }

    const shell = el('div', 'pg-shell');
    const listPane = el('aside', 'pg-list-pane');
    if (!wide && f) listPane.hidden = true;

    // Header: repo name, branch pill, file count, totals, refresh
    const head = el('div', 'pg-head');
    const headTop = el('div', 'pg-head-top');
    const repoName = (root.replace(/\/+$/, '').split('/').pop()) || t('changesTab');
    const titleWrap = el('div', 'pg-title-wrap');
    titleWrap.appendChild(el('div', 'pg-repo', repoName));
    if (d.branch) {
      const br = el('span', 'pg-branch');
      br.innerHTML = '<svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="4" cy="3.5" r="1.8"/><circle cx="4" cy="12.5" r="1.8"/><circle cx="12" cy="5.5" r="1.8"/><path d="M4 5.3v5.4M12 7.3c0 2.7-2 3.2-8 3.2"/></svg>';
      br.appendChild(el('span', '', d.branch));
      titleWrap.appendChild(br);
    }
    const refBtn = el('button', 'pg-icon-btn');
    refBtn.type = 'button';
    refBtn.title = t('changesRefresh');
    refBtn.innerHTML = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9L13.5 5.5"/><path d="M13.5 2.5v3h-3"/></svg>';
    refBtn.onclick = () => refreshChanges(true);
    headTop.append(titleWrap, refBtn);

    const summary = el('div', 'pg-summary');
    summary.appendChild(el('span', 'pg-count', t('changesFilesCount').replace('{n}', files.length)));
    const totStat = el('span', 'pg-totals');
    if (d.added) totStat.appendChild(el('span', 'pg-add', '+' + d.added));
    if (d.removed) totStat.appendChild(el('span', 'pg-del', '−' + d.removed));
    summary.appendChild(totStat);
    head.append(headTop, summary);

    // Filter input (only rebuilds .pg-files on typing to keep focus)
    const filterWrap = el('div', 'pg-filter-wrap');
    const filterSvg = el('span', 'pg-filter-ico');
    filterSvg.innerHTML = '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5L13.8 13.8"/></svg>';
    const filterInput = el('input', 'pg-filter');
    filterInput.id = 'pg-filter-input';
    filterInput.type = 'text';
    filterInput.dir = 'ltr';
    filterInput.placeholder = t('changesFilterPh');
    filterInput.value = pvGit.filter || '';
    filterWrap.append(filterSvg, filterInput);

    const listEl = el('div', 'pg-files');
    gitRenderFileList(listEl, files);
    filterInput.oninput = () => {
      pvGit.filter = filterInput.value;
      gitRenderFileList(listEl, files);
    };

    listPane.append(head, filterWrap, listEl);
    shell.appendChild(listPane);

    // Right detail pane (shown always in wide mode, or when a file is selected in narrow mode)
    if (wide || f) {
      const detail = el('section', 'pg-detail-pane');
      if (!f) {
        const empty = el('div', 'pg-detail-empty');
        empty.appendChild(el('div', 'pg-empty-title', t('changesSelectPrompt')));
        detail.appendChild(empty);
      } else {
        const dHead = el('div', 'pg-detail-head');
        const dLeft = el('div', 'pg-detail-left');
        if (!wide) {
          const backBtn = el('button', 'pg-icon-btn pg-detail-back');
          backBtn.type = 'button';
          backBtn.title = t('changesTab');
          backBtn.innerHTML = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M10 3.5L5.5 8l4.5 4.5"/></svg>';
          backBtn.onclick = () => { pvGit.file = null; renderGitPanel(); };
          dLeft.appendChild(backBtn);
        }
        const badge = el('span', 'pg-badge ' + (f.untracked ? 'u' : 'm'), f.untracked ? 'U' : 'M');
        badge.title = f.untracked ? t('changesNewFile') : t('changesModified');
        const pathEl = el('span', 'pg-detail-path', f.path);
        pathEl.title = f.path;
        const copyBtn = el('button', 'pg-icon-btn');
        copyBtn.type = 'button';
        copyBtn.title = t('changesCopyPath');
        copyBtn.innerHTML = '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><rect x="5.5" y="5.5" width="7.5" height="7.5" rx="1.5"/><path d="M10.5 5.5V4A1.5 1.5 0 0 0 9 2.5H4A1.5 1.5 0 0 0 2.5 4v5A1.5 1.5 0 0 0 4 10.5h1.5"/></svg>';
        copyBtn.onclick = () => send({ cmd: 'copy', text: f.path });
        dLeft.append(badge, pathEl, copyBtn);

        const dRight = el('div', 'pg-detail-right');
        const fStat = el('span', 'pg-stat');
        if (f.added) fStat.appendChild(el('span', 'pg-add', '+' + f.added));
        if (f.removed) fStat.appendChild(el('span', 'pg-del', '−' + f.removed));
        const seg = el('div', 'pg-seg');
        const diffBtn = el('button', pvGit.mode !== 'view' ? 'on' : '', t('changesDiff'));
        diffBtn.type = 'button';
        diffBtn.onclick = () => { if (pvGit.mode !== 'diff') { pvGit.mode = 'diff'; loadGitFile(); } };
        const viewBtn = el('button', pvGit.mode === 'view' ? 'on' : '', t('changesView'));
        viewBtn.type = 'button';
        viewBtn.onclick = () => { if (pvGit.mode !== 'view') { pvGit.mode = 'view'; loadGitFile(); } };
        seg.append(diffBtn, viewBtn);
        const openBtn = el('button', 'pg-icon-btn');
        openBtn.type = 'button';
        openBtn.title = t('changesOpenFile');
        openBtn.innerHTML = '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M9.5 2.5h4v4"/><path d="M13.5 2.5L7.5 8.5"/><path d="M12.5 9.5V12a1.5 1.5 0 0 1-1.5 1.5H4A1.5 1.5 0 0 1 2.5 12V5A1.5 1.5 0 0 1 4 3.5h2.5"/></svg>';
        openBtn.onclick = () => send({ cmd: 'pv_open_file', path: joinPath(root, f.path) });
        dRight.append(fStat, seg, openBtn);
        dHead.append(dLeft, dRight);

        const dBody = el('div', 'pg-detail-body');
        if (pvGit.loading) dBody.appendChild(el('div', 'pg-detail-empty', '…'));
        else if (pvGit.error) dBody.appendChild(el('div', 'pg-detail-empty', pvGit.error));
        else if (pvGit.mode === 'view') dBody.appendChild(codeBlock(pvGit.text, f.path));
        else dBody.appendChild(renderDiff(pvGit.diff || ''));
        detail.append(dHead, dBody);
      }
      shell.appendChild(detail);
    }

    body.appendChild(shell);
    if (prevFocusFilter) {
      filterInput.focus();
      try { filterInput.setSelectionRange(prevSelStart, prevSelStart); } catch (_) {}
    }
  }
  // Firefox-style two-tone address: host in strong ink, scheme + path muted (shown while
  // not editing; focus swaps in the plain input for editing).
  function setAddressView(url) {
    const wrap = $('#pv-urlwrap');
    const view = $('#pv-urlview');
    const addr = $('#pv-address');
    if (!wrap || !view) return;
    const show = !!url && document.activeElement !== addr;
    wrap.classList.toggle('viewing', show);
    view.textContent = '';
    if (!show) return;
    let scheme = '', rest = url;
    const m = /^([a-z][a-z0-9+.-]*:\/\/)(.*)$/i.exec(rest);
    if (m) { scheme = m[1]; rest = m[2]; }
    const slash = rest.indexOf('/');
    const host = slash >= 0 ? rest.slice(0, slash) : rest;
    const tail = slash >= 0 ? rest.slice(slash) : '';
    const add = (cls, text) => {
      if (!text) return;
      view.appendChild(el('span', cls, text));
    };
    if (scheme) add('pv-url-scheme', scheme);
    // Chrome-style: scheme + subdomain muted, the registrable domain (eTLD+1) in full ink.
    const hostNoPort = host.replace(/:\d+$/, '');
    const labels = hostNoPort.split('.');
    const TWO_PART_TLD = /^(co|ac|org|gov|com|net|edu|sch|id|nom)\.(uk|ir|jp|au|br|tr|cn|in|sa|ae|pk|eg|il)$/;
    let main = host;
    if (labels.length >= 2 && !/^\d+(\.\d+)+$/.test(hostNoPort)) {
      const take = labels.length >= 3 && TWO_PART_TLD.test(labels.slice(-2).join('.')) ? 3 : 2;
      main = labels.slice(-take).join('.') + host.slice(hostNoPort.length);
    }
    if (main && main !== host) add('pv-url-scheme', host.slice(0, host.length - main.length));
    add('pv-url-host', main || host);
    add('pv-url-path', tail);
  }
  // Internal browser pages with canonical hermes:// URLs (always opened in a new tab).
  const PV_INTERNAL_URLS = {
    settings: 'hermes://settings',
    downloads: 'hermes://downloads',
    bookmarks: 'hermes://bookmarks',
    history: 'hermes://history',
  };
  const PV_SETTINGS_SECTIONS = new Set(['appearance', 'dashboard', 'reading', 'privacy', 'certificates', 'vault', 'identity', 'sessions', 'containers', 'scripts', 'shortcuts']);
  function pvParseInternalUrl(raw) {
    const trimmed = String(raw || '').trim().replace(/\/+$/, '');
    if (trimmed.length < 9 || trimmed.slice(0, 9).toLowerCase() !== 'hermes://') return null;
    const rest = trimmed.slice(9);
    const slash = rest.indexOf('/');
    const host = (slash >= 0 ? rest.slice(0, slash) : rest).toLowerCase();
    const sub = (slash >= 0 ? rest.slice(slash + 1) : '').replace(/\/+$/, '').toLowerCase();
    if (host === 'settings') {
      if (sub === 'certs' || sub === 'certificates') return { kind: 'settings', url: 'hermes://settings/certificates', sub: 'certificates' };
      if (PV_SETTINGS_SECTIONS.has(sub)) return { kind: 'settings', url: 'hermes://settings/' + sub, sub };
      return { kind: 'settings', url: 'hermes://settings', sub: 'general' };
    }
    if (host === 'certificates' || host === 'certs') return { kind: 'settings', url: 'hermes://settings/certificates', sub: 'certificates' };
    if (host === 'downloads') return { kind: 'downloads', url: 'hermes://downloads', sub: '' };
    if (host === 'bookmarks') return { kind: 'bookmarks', url: 'hermes://bookmarks', sub: '' };
    if (host === 'history') {
      if (sub === 'clear') return { kind: 'history', url: 'hermes://history/clear', sub: 'clear' };
      if (sub === 'permissions' || sub === 'perms') return { kind: 'history', url: 'hermes://history/permissions', sub: 'perms' };
      return { kind: 'history', url: 'hermes://history', sub: 'history' };
    }
    return null;
  }
  function pvInternalTabUrl(tab) {
    if (!tab) return '';
    const def = PV_INTERNAL_URLS[tab.kind];
    if (!def) return '';
    const parsed = pvParseInternalUrl(tab.url);
    return parsed && parsed.kind === tab.kind ? parsed.url : def;
  }
  // Favicon tile for a tab: the page icon, a glyph for the built-in panels, or a letter.
  function pvTabIcon(tab) {
    const box = el('span', 'pv-tab-fav');
    if (tab.private) {
      box.classList.add('priv');
      box.innerHTML = PRIVATE_SVG;
      return box;
    }
    if (tab.kind === 'downloads') {
      box.innerHTML = '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M8 2.4v7.2M5 7l3 3 3-3M2.8 12.6h10.4"/></svg>';
      return box;
    }
    if (tab.kind === 'settings') {
      box.innerHTML = '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="8" r="2.2"/><path d="M8 2.1v1.4M8 12.5v1.4M2.1 8h1.4M12.5 8h1.4M3.8 3.8l1 1M11.2 11.2l1 1M12.2 3.8l-1 1M4.8 11.2l-1 1"/></svg>';
      return box;
    }
    if (tab.kind === 'bookmarks') {
      box.innerHTML = '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"><path d="M8 1.9l1.85 3.75 4.15.6-3 2.93.7 4.12L8 11.35 4.3 13.3l.7-4.12-3-2.93 4.15-.6z"/></svg>';
      return box;
    }
    if (tab.kind === 'history') {
      box.innerHTML = '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="8" r="5.5"/><path d="M8 4.8v3.4l2.2 1.4"/></svg>';
      return box;
    }
    if (tab.kind === 'files' || tab.kind === 'git') {
      box.innerHTML = tab.kind === 'files' ? FOLDER_SVG : '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"><path d="M5 4h7M5 8h7M5 12h7"/><circle cx="2.6" cy="4" r=".7" fill="currentColor" stroke="none"/><circle cx="2.6" cy="8" r=".7" fill="currentColor" stroke="none"/><circle cx="2.6" cy="12" r=".7" fill="currentColor" stroke="none"/></svg>';
      return box;
    }
    if (tab.kind === 'web' && (!tab.url || tab.url === 'about:blank')) {
      box.innerHTML = '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round"><circle cx="8" cy="8" r="5.6"/><path d="m10.4 5.6-1.4 3.4-3.4 1.4 1.4-3.4z"/></svg>';
      return box;
    }
    if (tab.favicon) {
      const img = document.createElement('img');
      img.alt = '';
      img.onerror = () => {
        box.classList.add('letter');
        box.textContent = pvTabLabel(tab).replace(/^https?:\/\/(www\.)?/, '').trim().charAt(0).toUpperCase() || '?';
      };
      img.src = tab.favicon;
      box.appendChild(img);
    } else {
      box.classList.add('letter');
      box.textContent = pvTabLabel(tab).replace(/^https?:\/\/(www\.)?/, '').trim().charAt(0).toUpperCase() || '?';
    }
    return box;
  }
  function pvTabLabel(tab) {
    if (tab.kind === 'settings') return t('browserSettings');
    if (tab.kind === 'downloads') return t('downloadsTitle');
    if (tab.kind === 'bookmarks') return t('bookmarksTitle');
    if (tab.kind === 'history') return t('historyTitle');
    if (tab.kind === 'files') return t('filesTab');
    if (tab.kind === 'git') return t('changesTab');
    if (tab.kind === 'web' && (!tab.url || tab.url === 'about:blank')) {
      if (tab.private) return t('privateTab');
      return t(config.pvDashEnabled ? 'dashboardTabTitle' : 'newTab');
    }
    return tab.title || tab.url || t(tab.private ? 'privateTab' : 'newTab');
  }
  function splitEligibleLocal(tab) {
    return !!tab && tab.kind === 'web' && !tab.private && !tab.pinned
      && typeof tab.url === 'string' && /^https?:\/\//.test(tab.url);
  }
  function splitPartnerOf(tab) {
    return tab && tab.split ? (pvState.tabs || []).find((t) => t.id === tab.split) || null : null;
  }
  const SPEAKER_ON_SVG = '<svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 6.2H5l3.5-3v9.6L5 9.8H2.5z"/><path d="M11.2 5.4a3.6 3.6 0 0 1 0 5.2"/></svg>';
  const SPEAKER_OFF_SVG = '<svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 6.2H5l3.5-3v9.6L5 9.8H2.5z"/><path d="M11 6l3.5 4M14.5 6 11 10"/></svg>';
  function makeTabAudioBtn(tab) {
    if (tab.kind !== 'web' || (!tab.playingAudio && !tab.muted)) return null;
    const b = el('button', 'pv-tab-audio' + (tab.muted ? ' muted' : ''));
    b.innerHTML = tab.muted ? SPEAKER_OFF_SVG : SPEAKER_ON_SVG;
    b.title = t(tab.muted ? 'tabMuted' : 'tabPlayingAudio');
    b.onclick = (e) => {
      e.stopPropagation();
      send({ cmd: 'pv_mute_tab', tab: tab.id, muted: !tab.muted });
    };
    return b;
  }
  function pvSplitManageItems(tab) {
    return [
      { label: t('splitSeparate'), onClick: () => send({ cmd: 'pv_split_separate', tab: tab.id }) },
      { label: t('splitCloseOther'), onClick: () => send({ cmd: 'pv_split_close_other', tab: tab.id }) },
      { label: t('splitReverse'), onClick: () => send({ cmd: 'pv_split_reverse' }) },
      { label: t(tab.splitAxis === 'v' ? 'splitSideBySide' : 'splitStacked'), onClick: () => send({ cmd: 'pv_split_axis', axis: tab.splitAxis === 'v' ? 'h' : 'v' }) },
    ];
  }
  function pvSplitPickerAnchor(leftId) {
    const btn = $('#pv-split-btn');
    if (btn && !btn.hidden) return btn.getBoundingClientRect();
    const row = document.querySelector(`#pv-tabs .pv-tab[data-tab-id="${leftId}"]`);
    if (row) return row.getBoundingClientRect();
    return { left: window.innerWidth / 2 - 1, top: 90, width: 1, height: 1 };
  }
  // Split picker popover: an in-page tab card chooser (thumbnails + favicons) instead of the
  // native GTK menu, which cannot show images.
  let pvSplitPickerOpen = false, pvSplitPickerLeft = 0;
  let pvSplitPickerSig = null, pvSplitPickerSelId = 0;
  let pvSplitPickerThumbUrls = new Set(), pvSplitPickerOpenSeq = 0, pvSplitPickerIgnorePointer = false;
  function pvSplitPickerRtl() { return document.documentElement.dir === 'rtl' || lang === 'fa'; }
  function pvSplitPickerCandidates() {
    return (pvState.tabs || []).filter((tab) => tab.id !== pvSplitPickerLeft && splitEligibleLocal(tab));
  }
  function pvSplitPickerVisibleCards() {
    const grid = $('#pv-sp-grid');
    if (!grid) return [];
    return Array.from(grid.querySelectorAll('.pv-sp-card')).filter((c) => !c.hidden);
  }
  function pvSplitPickerSelect(id) {
    pvSplitPickerSelId = Number(id) || 0;
    const grid = $('#pv-sp-grid');
    if (!grid) return;
    grid.querySelectorAll('.pv-sp-card').forEach((c) => {
      const on = Number(c.dataset.tabId) === pvSplitPickerSelId && !c.hidden;
      c.classList.toggle('sel', on);
      c.setAttribute('aria-selected', on ? 'true' : 'false');
    });
  }
  function pvSplitPickerApplyFilter() {
    const grid = $('#pv-sp-grid'), empty = $('#pv-sp-empty'), filter = $('#pv-sp-filter');
    if (!grid) return;
    const q = filter ? String(filter.value || '').trim().toLowerCase() : '';
    let visible = 0, selVisible = false;
    grid.querySelectorAll('.pv-sp-card').forEach((c) => {
      const hit = !q || (c.dataset.search || '').includes(q);
      c.hidden = !hit;
      if (hit) {
        visible++;
        if (Number(c.dataset.tabId) === pvSplitPickerSelId) selVisible = true;
      }
    });
    if (pvSplitPickerSelId && !selVisible) pvSplitPickerSelect(0);
    if (empty) empty.hidden = visible > 0;
  }
  function pvSplitPickerCard(tab) {
    const card = el('button', 'pv-sp-card pv-thumb-card');
    card.type = 'button';
    card.setAttribute('role', 'option');
    card.setAttribute('aria-selected', 'false');
    card.dataset.tabId = String(tab.id);
    const url = tab.url || '';
    card.dataset.bmUrl = url;
    const label = pvTabLabel(tab);
    card.dataset.search = (label + ' ' + url).toLowerCase();
    card.title = url;
    const tc = tab.container > 0 ? pvContainer(tab.container) : null;
    if (tc) {
      card.classList.add('has-ctx');
      card.style.setProperty('--ctx-color', pvCtxColor(tc));
    }
    const thumb = el('div', 'pv-bm-thumb');
    if (url && pvThumbs[url]) {
      thumb.style.backgroundImage = `url("${pvThumbs[url]}")`;
      thumb.classList.add('has-img');
    } else if (url && !pvSplitPickerThumbUrls.has(url)) {
      pvSplitPickerThumbUrls.add(url);
      send({ cmd: 'pv_thumb', url });
    }
    const host = url.replace(/^https?:\/\//, '').replace(/\/$/, '');
    const fbChar = ((host || label || '?').replace(/^www\./, '').trim()[0] || '?').toUpperCase();
    thumb.appendChild(el('div', 'pv-sc-fallback', fbChar));
    const meta = el('div', 'pv-sp-meta');
    const fav = el('span', 'pv-sp-fav');
    fav.appendChild(pvTabIcon(tab));
    const name = el('span', 'pv-sp-name', label);
    name.dir = 'auto';
    meta.append(fav, name, el('span', 'pv-sp-ctx', tc ? tc.name : ''));
    card.append(thumb, meta);
    card.onclick = () => {
      const leftId = pvSplitPickerLeft;
      closeSplitPicker();
      send({ cmd: 'pv_split_with', left: leftId, right: tab.id, axis: 'h' });
    };
    return card;
  }
  function renderSplitPicker() {
    if (!pvSplitPickerOpen) return;
    const panel = $('#pv-split-picker');
    if (!panel || panel.hidden) return;
    const left = (pvState.tabs || []).find((tab) => tab.id === pvSplitPickerLeft);
    if (!pvState.open || !left || !splitEligibleLocal(left) || left.split) { closeSplitPicker(); return; }
    const candidates = pvSplitPickerCandidates();
    const sig = candidates.map((tab) => {
      const tc = tab.container > 0 ? pvContainer(tab.container) : null;
      return [tab.id, pvTabLabel(tab), tab.url || '', tab.container || 0, tc ? tc.name : '', tab.favicon || ''].join('\u0001');
    }).join('\u0002');
    if (sig !== pvSplitPickerSig) {
      pvSplitPickerSig = sig;
      const grid = $('#pv-sp-grid');
      if (grid) {
        const scrollTop = grid.scrollTop;
        grid.textContent = '';
        for (const tab of candidates) grid.appendChild(pvSplitPickerCard(tab));
        grid.scrollTop = scrollTop;
      }
      pvSplitPickerApplyFilter();
      if (pvSplitPickerSelId) pvSplitPickerSelect(pvSplitPickerSelId);
      positionSplitPicker(pvSplitPickerLeft);
    }
  }
  function pvSplitPickerRows(cards) {
    const rows = [];
    for (const card of cards) {
      let row = rows.find((r) => Math.abs(r.top - card.offsetTop) < 2);
      if (!row) { row = { top: card.offsetTop, cards: [] }; rows.push(row); }
      row.cards.push(card);
    }
    rows.sort((a, b) => a.top - b.top);
    return rows;
  }
  function pvSplitPickerMove(key, focusCard) {
    const cards = pvSplitPickerVisibleCards();
    if (!cards.length) return;
    const rtl = pvSplitPickerRtl();
    let cur = cards.find((c) => Number(c.dataset.tabId) === pvSplitPickerSelId);
    if (!cur) {
      const pickLast = key === 'ArrowUp' || (!rtl && key === 'ArrowLeft') || (rtl && key === 'ArrowRight');
      cur = pickLast ? cards[cards.length - 1] : cards[0];
      pvSplitPickerSelect(Number(cur.dataset.tabId));
      cur.scrollIntoView({ block: 'nearest' });
      if (focusCard) { try { cur.focus({ preventScroll: true }); } catch (_) {} }
      return;
    }
    const rows = pvSplitPickerRows(cards);
    const rowIdx = rows.findIndex((r) => r.cards.includes(cur));
    if (rowIdx < 0) return;
    const colIdx = rows[rowIdx].cards.indexOf(cur);
    let next = cur;
    if (key === 'ArrowDown' || key === 'ArrowUp') {
      const targetRow = rowIdx + (key === 'ArrowDown' ? 1 : -1);
      if (targetRow >= 0 && targetRow < rows.length) {
        next = rows[targetRow].cards[Math.min(colIdx, rows[targetRow].cards.length - 1)] || cur;
      }
    } else if (key === 'ArrowRight' || key === 'ArrowLeft') {
      const step = key === 'ArrowRight' ? (rtl ? -1 : 1) : (rtl ? 1 : -1);
      const nextCol = colIdx + step;
      if (nextCol >= 0 && nextCol < rows[rowIdx].cards.length) next = rows[rowIdx].cards[nextCol];
    }
    pvSplitPickerSelect(Number(next.dataset.tabId));
    next.scrollIntoView({ block: 'nearest' });
    if (focusCard) { try { next.focus({ preventScroll: true }); } catch (_) {} }
  }
  function pvSplitPickerKeydown(e) {
    if (!pvSplitPickerOpen) return;
    const target = e.target;
    const filter = $('#pv-sp-filter');
    const inFilter = target === filter;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeSplitPicker();
      return;
    }
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      if (inFilter) return;
      if (!target || !target.closest || !target.closest('#pv-split-picker')) return;
      e.preventDefault();
      pvSplitPickerMove(e.key, !!(target.closest && target.closest('.pv-sp-card')));
      return;
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!target || !target.closest || !target.closest('#pv-split-picker')) return;
      e.preventDefault();
      pvSplitPickerMove(e.key, !!(target.closest && target.closest('.pv-sp-card')));
      return;
    }
    if (e.key === 'Enter' && inFilter) {
      e.preventDefault();
      const cards = pvSplitPickerVisibleCards();
      const selected = cards.find((c) => Number(c.dataset.tabId) === pvSplitPickerSelId);
      const pick = selected || cards[0];
      if (pick) pick.click();
    }
  }
  function positionSplitPicker(leftId) {
    const panel = $('#pv-split-picker');
    if (!panel) return;
    const a = pvSplitPickerAnchor(leftId);
    const aw = Number(a.width) || 0, ah = Number(a.height) || 0;
    const aLeft = Number.isFinite(a.left) ? a.left : 8;
    const aRight = a.right != null ? a.right : aLeft + aw;
    const aTop = Number.isFinite(a.top) ? a.top : 90;
    const aBottom = a.bottom != null ? a.bottom : aTop + ah;
    const vw = window.innerWidth, vh = window.innerHeight, m = 8;
    const pw = panel.offsetWidth || Math.min(560, vw - 16);
    const ph = panel.offsetHeight || 0;
    let left = pvSplitPickerRtl() ? aRight - pw : aLeft;
    left = Math.max(m, Math.min(left, vw - pw - m));
    let top = aBottom + 6;
    if (top + ph > vh - m) {
      const above = aTop - ph - 6;
      top = above >= m ? above : Math.max(m, Math.min(top, vh - ph - m));
    }
    panel.style.left = Math.round(left) + 'px';
    panel.style.top = Math.round(top) + 'px';
  }
  function openSplitPicker(leftId) {
    const left = (pvState.tabs || []).find((tab) => tab.id === leftId);
    if (!left || !splitEligibleLocal(left) || left.split) return;
    const panel = $('#pv-split-picker');
    if (!panel) return;
    closePvCtx();
    closeTabSheet();
    closeSuggest();
    closeAllPvPanels();
    closeHibPopover();
    closeSessionsPopover();
    pvSplitPickerOpen = true;
    pvSplitPickerLeft = leftId;
    pvSplitPickerSig = null;
    pvSplitPickerSelId = 0;
    pvSplitPickerThumbUrls = new Set();
    const filter = $('#pv-sp-filter');
    if (filter) filter.value = '';
    panel.hidden = false;
    renderSplitPicker();
    if (!pvSplitPickerOpen) return;
    positionSplitPicker(leftId);
    pvSplitPickerIgnorePointer = true;
    const seq = ++pvSplitPickerOpenSeq;
    setTimeout(() => {
      if (seq === pvSplitPickerOpenSeq) pvSplitPickerIgnorePointer = false;
    }, 0);
    if (filter) { try { filter.focus(); } catch (_) {} }
    syncOverlay();
  }
  function closeSplitPicker() {
    if (!pvSplitPickerOpen) return;
    pvSplitPickerOpenSeq++;
    pvSplitPickerOpen = false;
    pvSplitPickerLeft = 0;
    pvSplitPickerSig = null;
    pvSplitPickerSelId = 0;
    pvSplitPickerIgnorePointer = false;
    pvSplitPickerThumbUrls.clear();
    const panel = $('#pv-split-picker');
    if (panel) {
      panel.hidden = true;
      const grid = $('#pv-sp-grid');
      if (grid) grid.textContent = '';
      const empty = $('#pv-sp-empty');
      if (empty) empty.hidden = true;
      const filter = $('#pv-sp-filter');
      if (filter) filter.value = '';
    }
    syncOverlay();
  }
  window.__pvSplitPicker = () => {
    const a = (pvState.tabs || []).find((tab) => tab.active);
    if (a && splitEligibleLocal(a) && !a.split) openSplitPicker(a.id);
  };
  {
    const sp = $('#pv-split-picker');
    if (sp) sp.addEventListener('keydown', pvSplitPickerKeydown);
    const spf = $('#pv-sp-filter');
    if (spf) spf.addEventListener('input', pvSplitPickerApplyFilter);
  }
  let pvWindowId = 0;
  let pvIsDetachedWin = false;
  function pvCanDetachTab() {
    if (!browserWin()) return (pvState.tabs || []).length >= 1;
    if (!pvIsDetachedWin && Number(pvState.winTabCount || 0) > 1) return true;
    return (pvState.tabs || []).length > 1;
  }
  function pvWinLabel(w) {
    if (!w || w.id === 0 || w.main) return t('mainWindowName');
    const base = t('windowNumberName').replace('{n}', String(w.id));
    const ti = String(w.title || '').trim();
    if (!ti || ti === 'New tab') return base;
    return base + ' — ' + (ti.length > 26 ? ti.slice(0, 25) + '…' : ti);
  }
  /// Right-click menu on a tab: native GTK popup so the live page stays visible.
  function pvTabMenu(e, tab) {
    e.preventDefault();
    e.stopPropagation();
    const items = [];
    const active = (pvState.tabs || []).find((t) => t.active);
    if (tab.split) {
      items.push(...pvSplitManageItems(tab));
      items.push({ sep: true });
    } else if (splitEligibleLocal(tab) && active && tab.id === active.id) {
      items.push({ label: t('splitAddTab'), onClick: () => openSplitPicker(tab.id) });
      items.push({ sep: true });
    } else if (splitEligibleLocal(tab) && active && splitEligibleLocal(active) && tab.id !== active.id) {
      items.push({ label: t('splitNewWithCurrent'), onClick: () => send({ cmd: 'pv_split_with', left: active.id, right: tab.id, axis: 'h' }) });
      items.push({ sep: true });
    }
    items.push({ label: t(tab.pinned ? 'unpinTab' : 'pinTab'), onClick: () => send({ cmd: 'pv_pin_tab', tab: tab.id, pinned: !tab.pinned }) });
    items.push({ label: t('duplicateTab') || 'Duplicate tab', onClick: () => send({ cmd: 'pv_duplicate_tab', tab: tab.id }) });
    items.push({ label: t('closeOtherTabs') || 'Close other tabs', onClick: () => send({ cmd: 'pv_close_other_tabs', tab: tab.id }) });
    items.push({ label: t('closeTabsRight') || 'Close tabs to the right', onClick: () => send({ cmd: 'pv_close_tabs_right', tab: tab.id }) });
    if (tab.kind === 'web') {
      items.push({ label: t(tab.muted ? 'unmuteTab' : 'muteTab'), onClick: () => send({ cmd: 'pv_mute_tab', tab: tab.id, muted: !tab.muted }) });
      if (!tab.active && !tab.discarded && !tab.unloaded) {
        items.push({ label: t('sleepTab') || 'Sleep tab', onClick: () => send({ cmd: 'pv_discard_tab', tab: tab.id }) });
      }
    }
    const otherWins = (pvState.windows || []).filter((w) => w.id !== pvWindowId && (w.open || w.main));
    const canDetach = pvCanDetachTab();
    if (canDetach || otherWins.length > 0) {
      items.push({ sep: true });
      if (canDetach) {
        items.push({ label: t('detachTab'), onClick: () => send({ cmd: 'pv_detach_tab', tab: tab.id }) });
      }
      if (otherWins.length === 1) {
        const w = otherWins[0];
        const lbl = w.id === 0
          ? t('moveTabToMainWindow')
          : t('moveTabToNamedWindow').replace('{name}', () => pvWinLabel(w));
        items.push({ label: lbl, onClick: () => send({ cmd: 'pv_move_tab_window', tab: tab.id, window: w.id }) });
      } else if (otherWins.length > 1) {
        items.push({ header: true, label: t('moveTabToWindow') });
        for (const w of otherWins) {
          items.push({ label: pvWinLabel(w), onClick: () => send({ cmd: 'pv_move_tab_window', tab: tab.id, window: w.id }) });
        }
      }
    }
    if (!pvIsDetachedWin && !tab.private && !tab.pinned) {
      items.push({ sep: true });
      items.push({ header: true, label: t('grpAddTo') });
      items.push({ label: t('grpNew'), onClick: () => send({ cmd: 'pv_group_new', tabs: [tab.id], color: pvDefaultGroupColor() }) });
      for (const g of (pvState.groups || [])) {
        if (g.id === tab.group) continue;
        items.push({ label: g.name || t('grpUnnamed'), dot: pvGrpColor(g.color), onClick: () => send({ cmd: 'pv_tab_group', tab: tab.id, group: g.id }) });
      }
      if (tab.group > 0) {
        items.push({ label: t('grpRemove'), onClick: () => send({ cmd: 'pv_tab_group', tab: tab.id, group: 0 }) });
      }
    }
    if (!pvIsDetachedWin && pvSessions().length > 1) {
      items.push({ sep: true });
      items.push({ header: true, label: t('sessionMoveTo') });
      const curSid = pvActiveSession().id;
      for (const s of pvSessions()) {
        if (s.id === curSid) continue;
        items.push({ label: pvSessionLabel(s), dot: pvSessionHex(s), onClick: () => send({ cmd: 'pv_tab_to_session', tab: tab.id, session: s.id }) });
      }
    }
    if (tab.kind === 'web' && !tab.private && pvContainers().length) {
      items.push({ sep: true });
      items.push({ header: true, label: t('containerMoveTo') });
      for (const o of pvContainers()) {
        if (o.id === (tab.container || 0)) continue;
        items.push({ label: t('containerMove').replace('{name}', () => o.name), dot: pvCtxColor(o), onClick: () => send({ cmd: 'pv_move_tab', tab: tab.id, container: o.id }) });
      }
      if (tab.container > 0) {
        items.push({ label: t('containerNone'), onClick: () => send({ cmd: 'pv_move_tab', tab: tab.id, container: 0 }) });
      }
    }
    items.push({ sep: true });
    items.push({ label: t('closeTab'), kbd: 'Ctrl+W', onClick: () => closePvTab(tab) });
    items.push(...pvCtxCommonItems());
    openPvNativeMenu({ left: e.clientX, top: e.clientY, width: 1, height: 1 }, items, { ev: e });
  }
  {
    const splitBtn = $('#pv-split-btn');
    if (splitBtn) {
      splitBtn.onclick = (e) => {
        e.stopPropagation();
        const active = (pvState.tabs || []).find((tab) => tab.active);
        if (!active || !active.split) return;
        openPvNativeMenu(splitBtn.getBoundingClientRect(), pvSplitManageItems(active));
      };
    }
  }
  /// Group pill menu: rename, colour swatches, new tab, hibernate, collapse, ungroup, close.
  function pvGroupMenu(e, group) {
    e.preventDefault();
    e.stopPropagation();
    closePvCtx();
    closeSplitPicker();
    const m = $('#pv-ctx');
    m.textContent = '';
    m.classList.add('grp');
    const g = pvGroup(group.id) || group;
    const field = el('div', 'pv-grp-field');
    const inp = document.createElement('input');
    inp.type = 'text';
    inp.maxLength = 40;
    inp.placeholder = t('grpNamePh');
    inp.value = g.name || '';
    inp.addEventListener('change', () => {
      send({ cmd: 'pv_group_update', group: g.id, name: inp.value.trim().slice(0, 40) });
    });
    inp.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        inp.blur();
        closePvCtx();
      } else if (ev.key === 'Escape') {
        ev.preventDefault();
        closePvCtx();
      }
    });
    field.appendChild(inp);
    m.appendChild(field);
    const swatches = el('div', 'pv-grp-swatches');
    for (const [cname, hex] of PV_GROUP_COLORS) {
      const sw = el('button', 'pv-grp-sw' + (g.color === cname ? ' on' : ''));
      sw.style.setProperty('--sw', hex);
      sw.title = t('grpColor' + cname.charAt(0).toUpperCase() + cname.slice(1));
      sw.onclick = (ev) => {
        ev.stopPropagation();
        send({ cmd: 'pv_group_update', group: g.id, color: cname });
        swatches.querySelectorAll('.pv-grp-sw').forEach((x) => x.classList.remove('on'));
        sw.classList.add('on');
      };
      swatches.appendChild(sw);
    }
    m.appendChild(swatches);
    pvMenuSep(m);
    pvMenuAdd(m, t('grpNewTabIn'), '', () => send({ cmd: 'pv_group_new_tab', group: g.id }));
    const hib = el('button', 'pv-ctx-item');
    hib.append(el('span', '', t('grpHibernate')), el('span', 'pv-ctx-kbd', '❄'));
    hib.onclick = () => { closePvCtx(); send({ cmd: 'pv_group_hibernate', group: g.id }); };
    m.appendChild(hib);
    pvMenuAdd(m, t(g.collapsed ? 'grpExpand' : 'grpCollapse'), '', () =>
      send({ cmd: 'pv_group_collapse', group: g.id, collapsed: !g.collapsed }));
    pvMenuSep(m);
    pvMenuAdd(m, t('grpUngroupAll'), '', () => send({ cmd: 'pv_group_ungroup', group: g.id }));
    pvMenuAdd(m, t('grpCloseGroup'), '', () => send({ cmd: 'pv_group_close', group: g.id }));
    m.hidden = false;
    pvCtxOpen = true;
    const r = m.getBoundingClientRect();
    m.style.left = Math.max(4, Math.min(e.clientX, window.innerWidth - r.width - 4)) + 'px';
    m.style.top = Math.max(4, Math.min(e.clientY, window.innerHeight - r.height - 4)) + 'px';
    syncOverlay();
    inp.focus();
  }
  window.__pvGroupCreated = (id) => {
    const g = pvGroup(id);
    if (!g) return;
    let pill = document.querySelector(`#pv-tabs .pv-grp[data-group="${id}"] .pv-grp-pill`);
    if (pill) {
      const pr = pill.getBoundingClientRect();
      if (!pr.width && !pr.height) pill = null;
    }
    if (!pill) pill = document.querySelector(`.pv-vgrp[data-group="${id}"] .pv-vgrp-head`);
    if (!pill) return;
    const r = pill.getBoundingClientRect();
    pvGroupMenu({ preventDefault() {}, stopPropagation() {}, clientX: r.left + 6, clientY: r.bottom + 4 }, g);
  };
  /// Container chip menu: native GTK popup so the live page stays visible.
  function openPvContainerMenu(anchor, c) {
    const items = [
      { header: true, label: t('containerActiveLbl') },
      { label: c.name, dot: pvCtxColor(c), disabled: true },
      { label: t('containerNewTabIn').replace('{name}', () => c.name), kbd: 'Ctrl+T', onClick: () => send({ cmd: 'pv_new_tab_in', container: c.id }) },
      { sep: true },
      { header: true, label: t('containerMoveLbl') },
    ];
    const active = (pvState.tabs || []).find((tab) => tab.active);
    for (const o of pvContainers()) {
      if (o.id === c.id) continue;
      items.push({ label: o.name, dot: pvCtxColor(o), onClick: () => send({ cmd: 'pv_move_tab', tab: active && active.id, container: o.id }) });
    }
    items.push({ label: t('containerNone'), onClick: () => send({ cmd: 'pv_move_tab', tab: active && active.id, container: 0 }) });
    items.push({ sep: true });
    items.push({ label: t('containerManage'), onClick: () => openBrowserSettings('containers') });
    if (anchor && anchor.blur) anchor.blur();
    openPvNativeMenu(anchor.getBoundingClientRect(), items);
  }
  const PV_VTAB_COLLAPSE_SVG = '<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 3v10"/><path d="M12.5 8H6"/><path d="M8.5 5 5.5 8l3 3"/></svg>';
  const PV_VTAB_EXPAND_SVG = '<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 3v10"/><path d="M6 8h6.5"/><path d="M9.5 5l3 3-3 3"/></svg>';
  let vtabEnterTimer = 0, vtabLeaveTimer = 0;
  function clearVtabHoverTimers() {
    if (vtabEnterTimer) { clearTimeout(vtabEnterTimer); vtabEnterTimer = 0; }
    if (vtabLeaveTimer) { clearTimeout(vtabLeaveTimer); vtabLeaveTimer = 0; }
  }
  /// Edge-style hover expand for collapsed vertical tabs: resizes native host margin smoothly
  /// without ever hiding the live page behind pv_overlay.
  function setPvVtabsHover(on) {
    const want = !!(on && config.pvVertical && config.pvVtabCollapsed && config.pvVtabAutoExpand !== false);
    if (want === pvVtabsHover) return;
    pvVtabsHover = want;
    applyPvWidth();
    send({ cmd: 'pv_vtab_hover', hover: want });
  }
  /// In vertical-tab mode the tab row holds no tabs, so its buttons (and detached window
  /// controls) move into #pv-head-row while the tab row hides.
  const PV_VERT_BTNS = ['pv-session-btn', 'pv-vertical-btn', 'pv-all-btn', 'pv-fill', 'pv-undock', 'pv-hib-btn', 'pv-winctl'];
  function layoutPvVertical(vertical) {
    $('#pv-chrome').classList.toggle('vertical', !!vertical);
    const vbtn = $('#pv-vertical-btn');
    if (vbtn) vbtn.classList.toggle('on', !!vertical);
    const row = $('#pv-tabs-row'), head = $('#pv-head-row');
    for (const id of PV_VERT_BTNS) {
      const b = document.getElementById(id);
      if (!b) continue;
      if (vertical) head.appendChild(b);
      else if (id === 'pv-winctl') row.appendChild(b);
      else if (id === 'pv-session-btn') row.insertBefore(b, row.firstChild);
      else row.insertBefore(b, $('#pv-tabcount'));
    }
  }
  function pvGrpChevron(collapsed) {
    return '<svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="' +
      (collapsed ? 'M3.6 2 6.4 5 3.6 8' : 'M2 3.6 5 6.4 8 3.6') + '"/></svg>';
  }
  function pvVtabItem(tab, inSplit) {
    const item = el('div', 'pv-vtab' + (tab.active ? ' active' : '') + (tab.pinned ? ' pinned' : '') + (tab.private ? ' private' : '') + (tab.unloaded ? ' unloaded' : '') + (tab.discarded ? ' discarded' : '') + (inSplit ? ' in-split' : ''));
    item.setAttribute('role', 'button');
    item.tabIndex = 0;
    item.dataset.tabId = String(tab.id);
    const lblText = pvTabLabel(tab);
    item.title = lblText;
    const tc = !tab.private && tab.kind === 'web' && tab.container > 0 ? pvContainer(tab.container) : null;
    if (tc) {
      item.classList.add('has-ctx');
      item.style.setProperty('--ctx-color', pvCtxColor(tc));
      item.title = tc.name + ' — ' + lblText;
    }
    item.appendChild(pvTabIcon(tab));
    const ab = makeTabAudioBtn(tab);
    if (!tab.pinned) {
      const label = el('span', 'pv-vtab-title', lblText);
      label.dir = 'auto';
      item.appendChild(label);
      if (ab) item.appendChild(ab);
      const close = el('button', 'pv-vtab-close');
      close.type = 'button';
      close.title = t('closeTab');
      close.innerHTML = '<svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round"><path d="M2 2l6 6M8 2 2 8"/></svg>';
      close.onclick = (e) => { e.stopPropagation(); closePvTab(tab); };
      item.appendChild(close);
    } else if (ab) {
      item.appendChild(ab);
    }
    item.onclick = () => send({ cmd: 'pv_select_tab', tab: tab.id });
    item.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); send({ cmd: 'pv_select_tab', tab: tab.id }); } };
    item.onmousedown = (e) => { if (e.button === 1) e.preventDefault(); };
    item.onauxclick = (e) => { if (e.button === 1) { e.preventDefault(); e.stopPropagation(); closePvTab(tab); } };
    item.oncontextmenu = (e) => pvTabMenu(e, tab);
    return item;
  }
  function renderPvVertical(tabs) {
    const strip = $('#pv-vtabs');
    const on = !!config.pvVertical && !!pvState.open;
    layoutPvVertical(!!config.pvVertical);
    strip.hidden = !on;
    if (!on) { clearVtabHoverTimers(); setPvVtabsHover(false); return; }
    const collapsed = !!config.pvVtabCollapsed;
    const pinBtn = $('#pv-vtabs-pin');
    if (pinBtn) {
      pinBtn.innerHTML = collapsed ? PV_VTAB_EXPAND_SVG : PV_VTAB_COLLAPSE_SVG;
      pinBtn.title = t(collapsed ? 'vtabExpand' : 'vtabCollapse');
    }
    const pinnedBox = $('#pv-vtabs-pinned');
    const listBox = $('#pv-vtabs-list');
    const hibBox = $('#pv-vtabs-hib');
    const pinnedTabs = tabs.filter((tb) => tb.pinned);
    const regularTabs = tabs.filter((tb) => !tb.pinned);
    if (pinnedBox) {
      pinnedBox.textContent = '';
      pinnedBox.hidden = pinnedTabs.length === 0;
      for (const tb of pinnedTabs) pinnedBox.appendChild(pvVtabItem(tb));
    }
    if (listBox) {
      listBox.textContent = '';
      for (const run of pvSplitRuns(pvGroupRuns(regularTabs, false))) {
        if (run.split) {
          const wrap = el('div', 'pv-vsplit');
          for (const tb of run.split) wrap.appendChild(pvVtabItem(tb, true));
          listBox.appendChild(wrap);
          continue;
        }
        if (run.tab) { listBox.appendChild(pvVtabItem(run.tab)); continue; }
        const g = run.group;
        const wrap = el('div', 'pv-vgrp');
        wrap.style.setProperty('--grp', pvGrpColor(g.color));
        wrap.dataset.group = String(g.id);
        const head = el('button', 'pv-vgrp-head');
        head.type = 'button';
        head.innerHTML = pvGrpChevron(g.collapsed);
        if (g.name) head.appendChild(el('span', 'pv-grp-name', g.name));
        const count = (pvState.tabs || []).filter((tb) => tb.group === g.id).length;
        head.appendChild(el('span', 'pv-grp-count', String(count)));
        head.onclick = () => send({ cmd: 'pv_group_collapse', group: g.id, collapsed: !g.collapsed });
        head.oncontextmenu = (e) => pvGroupMenu(e, g);
        wrap.appendChild(head);
        if (!g.collapsed) {
          const body = el('div', 'pv-vgrp-body');
          for (const it of pvPairItems(run.tabs)) {
            if (it.split) {
              const pair = el('div', 'pv-vsplit');
              for (const tb of it.split) pair.appendChild(pvVtabItem(tb, true));
              body.appendChild(pair);
            } else {
              body.appendChild(pvVtabItem(it.tab));
            }
          }
          wrap.appendChild(body);
        }
        listBox.appendChild(wrap);
      }
    }
    if (hibBox) {
      hibBox.textContent = '';
      const hib = pvState.hibernated || [];
      hibBox.hidden = hib.length === 0;
      if (hib.length) {
        const vhead = el('div', 'pv-hib-head');
        const total = pvState.hibTabs != null ? Number(pvState.hibTabs) || 0
          : hib.reduce((a, h) => a + (Number(h.tabs) || 0), 0);
        vhead.append(document.createTextNode(t('hibGroups')),
          el('span', '', t('hibSummary').replace('{g}', String(hib.length)).replace('{t}', String(total))));
        hibBox.appendChild(vhead);
        for (const h of hib) hibBox.appendChild(pvHibRow(h, {}));
      }
    }
  }
  const RELOAD_SVG = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M13 8a5 5 0 1 1-1.6-3.7"/><path d="M13.2 2.6v2.8h-2.8"/></svg>';
  const STOP_LOAD_SVG = '<svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M2.5 2.5l7 7M9.5 2.5l-7 7"/></svg>';
  function pvTabItem(tab, inSplit) {
    const item = el('div', 'pv-tab' + (tab.active ? ' active' : '') + (tab.pinned ? ' pinned' : '') + (tab.private ? ' private' : '') + (tab.unloaded ? ' unloaded' : '') + (tab.discarded ? ' discarded' : '') + (inSplit ? ' in-split' : ''));
    item.dataset.tabId = String(tab.id);
    item.title = pvTabLabel(tab);
    const tc = !tab.private && tab.kind === 'web' && tab.container > 0 ? pvContainer(tab.container) : null;
    if (tc) {
      item.classList.add('has-ctx');
      item.style.setProperty('--ctx-color', pvCtxColor(tc));
      item.title = tc.name + ' — ' + pvTabLabel(tab);
    }
    item.appendChild(pvTabIcon(tab));
    const ab = makeTabAudioBtn(tab);
    if (!tab.pinned) {
      item.appendChild(el('span', 'pv-tab-label', pvTabLabel(tab)));
      if (ab) item.appendChild(ab);
      const close = el('button', 'pv-tab-close');
      close.innerHTML = '<svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"><path d="M2 2l6 6M8 2 2 8"/></svg>';
      close.onclick = (e) => { e.stopPropagation(); closePvTab(tab); };
      item.appendChild(close);
    } else if (ab) {
      item.appendChild(ab);
    }
    item.onclick = () => send({ cmd: 'pv_select_tab', tab: tab.id });
    item.onauxclick = (e) => { if (e.button === 1) { e.preventDefault(); e.stopPropagation(); closePvTab(tab); } };
    item.onmousedown = (e) => { if (e.button === 1) e.preventDefault(); };
    item.oncontextmenu = (e) => pvTabMenu(e, tab);
    return item;
  }
  let pvMetaRendered = false;
  let pvLastBmBar = null;
  let pvLastContainersLen = -1;
  let pvWasNewTabMode = false;
  let pvWasBookmarksMode = false;
  let pvInternalUrlSeen = '';
  function renderPvChrome(metaChanged = true) {
    rememberIdWebHost();
    const open = !!pvState.open;
    $('#pv-chrome').hidden = !open;
    $('#preview-resizer').hidden = !open || !!pvState.fill;
    if (!open) {
      closeTabSheet(); closeSuggest(); closePvCtx(); closeAllPvPanels(); closeHibPopover(); closeSessionsPopover();
      renderPvSplitBar([]);
      renderPvDivider();
    }
    const pb = $('#preview-btn');
    if (pb) pb.classList.toggle('active', open);
    const active = (pvState.tabs || []).find((t) => t.active);
    const kind = open && active ? active.kind || 'web' : '';
    const filesMode = kind === 'files';
    const gitMode = kind === 'git';
    const settingsMode = kind === 'settings';
    const downloadsMode = kind === 'downloads';
    const bookmarksMode = kind === 'bookmarks';
    const historyMode = kind === 'history';
    const internalPageMode = downloadsMode || settingsMode || bookmarksMode || historyMode;
    const newTabMode = kind === 'web' && !!active && (!active.url || active.url === 'about:blank');
    const errorMode = open && kind === 'web' && !!active && !!active.error;
    pvNewTabMode = newTabMode;
    pvErrorMode = errorMode;
    pvSettingsMode = settingsMode;
    pvDownloadsMode = downloadsMode;
    pvBookmarksMode = bookmarksMode;
    pvHistoryMode = historyMode;
    pvPanelMode = filesMode || gitMode || internalPageMode;
    $('#pv-files').hidden = !filesMode;
    $('#pv-git').hidden = !gitMode;
    const errPanel = $('#pv-error');
    if (errPanel) errPanel.hidden = !errorMode;
    if (errorMode) {
      if (pvErrorActiveTabId !== active.id) {
        if (pvErrorProxyTimer) { clearTimeout(pvErrorProxyTimer); pvErrorProxyTimer = 0; }
        pvErrorActiveTabId = active.id;
      }
      renderPvError(active);
    } else {
      if (pvErrorProxyTimer) { clearTimeout(pvErrorProxyTimer); pvErrorProxyTimer = 0; }
      pvErrorActiveTabId = 0;
    }
    const bmPanel = $('#pv-bookmarks');
    bmPanel.hidden = !(newTabMode || bookmarksMode);
    if (bookmarksMode) bmPanel.dataset.page = 'bookmarks';
    else bmPanel.removeAttribute('data-page');
    const dashMode = newTabMode && !bookmarksMode && !!config.pvDashEnabled;
    if (dashMode) bmPanel.dataset.dash = '1';
    else bmPanel.removeAttribute('data-dash');
    const ntScroll = $('#nt-scroll');
    if (ntScroll) ntScroll.hidden = dashMode;
    const ntDash = $('#nt-dashboard');
    if (ntDash) ntDash.hidden = !dashMode;
    const ntDashBar = $('#nt-dash-bar');
    if (ntDashBar) ntDashBar.hidden = !dashMode;
    const bmSec = $('#nt-bm-sec');
    if (bmSec) bmSec.hidden = !bookmarksMode && config.pvNtShowBookmarks === false;
    $('#pv-downloads').hidden = !(downloadsMode || pvDlOpen);
    $('#pv-bsettings').hidden = !(settingsMode || pvBsetOpen);
    $('#pv-history').hidden = !(historyMode || pvHistOpen);
    $('#pv-dl-btn').classList.toggle('on', downloadsMode || pvDlOpen);
    const pvFb = $('#pv-files-btn');
    if (pvFb) pvFb.classList.toggle('on', filesMode);
    if (!newTabMode) closeNtDrawer();
    if (filesMode || gitMode || internalPageMode) { closeTabSheet(); closeSuggest(); closeCredsPanel(); }
    $('#pv-chrome').classList.toggle('flat', filesMode || gitMode || newTabMode || internalPageMode);
    $('#pv-urlwrap').hidden = filesMode || gitMode;
    $('#pv-urlwrap').classList.toggle('private', !!(active && active.private));
    const splitBtn = $('#pv-split-btn');
    if (splitBtn) {
      const hasSplit = !!(active && active.split);
      splitBtn.hidden = !hasSplit;
      splitBtn.classList.toggle('on', hasSplit);
      splitBtn.title = t('splitViewTitle');
    }
    renderSiteInfoButton(active);
    $('#pv-path').hidden = !filesMode && !gitMode;
    $('#pv-path').readOnly = !filesMode;
    $('#pf-views').hidden = !filesMode;
    $('#pf-hidden').hidden = !filesMode;
    $('#pf-back').hidden = !filesMode;
    $('#pf-up').hidden = !filesMode;
    $('#pg-back').hidden = !gitMode;
    $('#pg-mode').hidden = true;
    $('#pv-back').hidden = filesMode || gitMode || newTabMode || internalPageMode;
    $('#pv-forward').hidden = filesMode || gitMode || newTabMode || internalPageMode;
    $('#pv-reload').hidden = filesMode || gitMode || newTabMode || internalPageMode;
    $('#pv-dl-btn').hidden = filesMode || gitMode;
    $('#pv-star').hidden = filesMode || gitMode || newTabMode || internalPageMode;
    $('#pv-adblock-btn').hidden = filesMode || gitMode;
    $('#pv-fill').classList.toggle('on', !!pvState.fill);
    $('#pv-fill').title = t(pvState.fill ? 'restorePane' : 'fillWindow');
    $('#pv-undock').title = t(pvIsDetachedWin ? 'mergeWindowBack' : (browserWin() ? 'dockBack' : 'undock'));
    $('#pv-star').classList.toggle('on', !!(active && active.bookmarked));
    $('#pv-back').disabled = !active || active.kind !== 'web' || active.can_back === false;
    $('#pv-forward').disabled = !active || active.kind !== 'web' || !active.can_forward;
    const isLoading = !!(active && active.kind === 'web' && active.loading);
    const rbtn = $('#pv-reload');
    if (rbtn) {
      rbtn.innerHTML = isLoading ? STOP_LOAD_SVG : RELOAD_SVG;
      rbtn.title = t(isLoading ? 'stopLoading' : 'reloadTab');
      rbtn.dataset.loading = isLoading ? '1' : '';
    }
    const dlDot = $('#pv-dl-dot');
    if (dlDot) dlDot.hidden = !(pvState.activeDownloads > 0);
    const abBtn = $('#pv-adblock-btn');
    if (abBtn) {
      const abOn = pvState.adblock !== false;
      abBtn.classList.toggle('on', abOn);
      abBtn.title = t(abOn ? 'adblockOn' : 'adblockOff');
    }
    document.body.style.setProperty('--pv-extra', (Number(pvState.chromeExtra) || 0) + 'px');
    const bmBarOn = !!pvState.showBookmarksBar;
    if (metaChanged || pvLastBmBar !== bmBarOn) {
      pvLastBmBar = bmBarOn;
      renderBookmarksBar();
    }
    renderStatusBar();
    const encBadge = $('#pc-enc-badge');
    if (encBadge) encBadge.hidden = !pvState.passwordsEncrypted;
    const hibList = pvState.hibernated || [];
    if (!hibList.length && !(pvState.groups || []).length) closeHibPopover();
    const hibBtn = $('#pv-hib-btn');
    if (hibBtn) {
      hibBtn.hidden = !(hibList.length || (pvState.groups || []).length);
      hibBtn.classList.toggle('on', pvHibOpen);
      const hn = $('#pv-hib-n');
      if (hn) hn.textContent = String(hibList.length);
      hibBtn.title = t('hibBtnTitle');
    }
    if (!open) return;
    const box = $('#pv-tabs');
    // Pinned tabs come first, like Chrome; the vertical strip shares the same order.
    const tabs = [...(pvState.tabs || [])].sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0));
    if (pvTabDrag && pvTabDrag.active) {
      // Rebuilding the strip under a live drag would replace the captured item; defer it.
      pvDragDirty = true;
    } else {
      box.textContent = '';
      for (const run of pvSplitRuns(pvGroupRuns(tabs, false))) {
        if (run.split) {
          const wrap = el('div', 'pv-split');
          for (const tb of run.split) wrap.appendChild(pvTabItem(tb, true));
          box.appendChild(wrap);
          continue;
        }
        if (run.tab) { box.appendChild(pvTabItem(run.tab)); continue; }
        const g = run.group;
        const grp = el('div', 'pv-grp' + (g.collapsed ? ' collapsed' : ''));
        grp.style.setProperty('--grp', pvGrpColor(g.color));
        grp.dataset.group = String(g.id);
        const pill = el('button', 'pv-grp-pill');
        pill.setAttribute('aria-expanded', String(!g.collapsed));
        pill.title = g.name || t('grpUnnamed');
        pill.innerHTML = pvGrpChevron(g.collapsed);
        if (g.name) pill.appendChild(el('span', 'pv-grp-name', g.name));
        const total = (pvState.tabs || []).filter((t) => t.group === g.id).length;
        pill.appendChild(el('span', 'pv-grp-count', String(total)));
        pill.onclick = (e) => {
          e.stopPropagation();
          send({ cmd: 'pv_group_collapse', group: g.id, collapsed: !g.collapsed });
        };
        pill.oncontextmenu = (e) => pvGroupMenu(e, g);
        grp.appendChild(pill);
        for (const it of pvPairItems(run.tabs)) {
          if (it.split) {
            const pair = el('div', 'pv-split');
            for (const t of it.split) pair.appendChild(pvTabItem(t, true));
            grp.appendChild(pair);
          } else {
            grp.appendChild(pvTabItem(it.tab));
          }
        }
        box.appendChild(grp);
      }
    }
    renderPvVertical(tabs);
    renderPvSessionUI();
    const ac = active && !active.private && active.kind === 'web' && active.container > 0 ? pvContainer(active.container) : null;
    const chip = $('#pv-ctx-chip'), wrap = $('#pv-urlwrap');
    if (ac) {
      const hex = pvCtxColor(ac);
      $('#pv-ctx-chip-name').textContent = ac.name;
      chip.style.setProperty('--ctx-color', hex);
      chip.style.setProperty('--ctx-bg', pvCtxBg(hex));
      chip.hidden = false;
      chip.title = t('containerManage');
      wrap.classList.add('has-ctx');
      wrap.style.setProperty('--ctx-color', hex);
      wrap.style.setProperty('--ctx-bg', pvCtxBg(hex));
      const cw = chip.offsetWidth;
      if (cw > 0) wrap.style.setProperty('--ctx-chip-w', cw + 'px');
      else requestAnimationFrame(() => {
        const w = chip.offsetWidth;
        if (w > 0) wrap.style.setProperty('--ctx-chip-w', w + 'px');
      });
    } else {
      chip.hidden = true;
      wrap.classList.remove('has-ctx');
      wrap.style.removeProperty('--ctx-color');
      wrap.style.removeProperty('--ctx-bg');
      wrap.style.removeProperty('--ctx-chip-w');
    }
    syncUrlLeadPad();
    // Save-password prompt row inside the chrome (Rust grows the WebKit host by the same 30px).
    const pend = pvState.pendingCred;
    $('#pv-credsave').hidden = !pend;
    $('#pv-chrome').classList.toggle('prompt', !!pend);
    document.body.classList.toggle('pv-prompt', !!pend);
    if (pend) $('#pv-credsave-text').textContent = t('savePasswordPrompt').replace('{host}', pend.host || '');
    if (metaChanged) renderCredsPanel();
    $('#pv-tabcount-n').textContent = String((pvState.tabs || []).length);
    renderPvActiveTabPill(active);
    renderPvSplitBar(tabs);
    if (pvSheetOpen) renderTabSheet();
    if (pvHibOpen) renderHibPopover();
    const activeKey = active ? active.id : 0;
    const activeChanged = activeKey !== pvActiveSeen;
    pvActiveSeen = activeKey;
    if (activeChanged) { closePvCtx(); closeAllPvPanels(); }
    const internalUrl = internalPageMode ? pvInternalTabUrl(active) : '';
    const vaultTabShown = settingsMode && ((pvParseInternalUrl(internalUrl) || {}).sub || 'general') === 'vault';
    if (!vaultTabShown) stopVaultStatusPolling();
    else if (!vaultPollTimer) startVaultStatusPolling();
    const addr = $('#pv-address');
    if (document.activeElement !== addr || activeChanged) {
      addr.value = internalPageMode
        ? internalUrl
        : (active && active.url && active.url !== 'about:blank' ? active.url : '');
    }
    setAddressView(addr.value);
    renderZoomBadge();
    applyPvWidth();
    renderPvDivider();
    syncDetachedHeight();
    if (filesMode) {
      const fo = pvState.filesOpen;
      if (fo && fo.path && Number(fo.seq) > pvFilesOpenSeq) {
        pvFilesOpenSeq = Number(fo.seq);
        window.__filesOpenPath(fo.path, !!fo.isDir);
      } else {
        filesFollowRoot();
        renderFilesPanel();
      }
    } else if (gitMode) {
      if (changesFor !== currentProjectId() || !changesData) refreshChanges(true);
      renderGitPanel();
    } else if (downloadsMode) {
      if (activeChanged) send({ cmd: 'pv_downloads_list' });
      renderDownloadsPanel();
    } else if (settingsMode) {
      const sp = $('#pv-bsettings');
      if (sp) sp.classList.toggle('wide', sp.clientWidth >= 620);
      syncBrowserSettingsControls();
      const sec = (pvParseInternalUrl(internalUrl) || {}).sub || 'general';
      if (activeChanged || internalUrl !== pvInternalUrlSeen) setBrowserSettingsTab(sec, false);
    } else if (historyMode) {
      const hp = $('#pv-history');
      if (hp) hp.classList.toggle('wide', hp.clientWidth >= 620);
      const view = (pvParseInternalUrl(internalUrl) || {}).sub || 'history';
      if (activeChanged || internalUrl !== pvInternalUrlSeen) {
        pvHistQuery = ''; pvHistItems = []; pvHistSel.clear(); pvHistData = null; pvHistBar = '';
        const q = $('#ph-search');
        if (q) q.value = '';
        setHistoryView(view, false);
        updateHistoryBar();
        $('#ph-list').textContent = '';
        if (view === 'history') loadHistoryPage(0);
      }
    } else if (bookmarksMode) {
      if (metaChanged || activeChanged || !pvWasBookmarksMode) renderBookmarksPanel();
    } else if (newTabMode) {
      if (dashMode) {
        renderDashboardView();
        if (!pvDashFetched) send({ cmd: 'pv_dash_status' });
      } else if (metaChanged || !pvWasNewTabMode) {
        renderBookmarksPanel();
      }
    }
    pvWasNewTabMode = newTabMode;
    pvWasBookmarksMode = bookmarksMode;
    pvInternalUrlSeen = internalUrl;
    const cLen = (pvState.containers || []).length;
    if (metaChanged || pvLastContainersLen !== cLen) {
      pvLastContainersLen = cLen;
      renderContainersPane();
    }
  }
  // Chrome-style address bar suggestions: action row, live engine suggestions, local matches.
  let pvSuggests = [], pvSuggestIdx = -1, pvHistSeq = 0, pvHistTimer = 0, pvSuggestShown = false;
  let pvClipSeq = 0;
  let pvSuggestQuery = '', pvSuggestLocal = [], pvSuggestRemote = [];
  const PV_ICO_SEARCH = '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><circle cx="7" cy="7" r="4.2" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M10.2 10.2 14 14" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>';
  const PV_ICO_GLOBE = '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><circle cx="8" cy="8" r="5.6" fill="none" stroke="currentColor" stroke-width="1.2"/><path d="M2.6 8h10.8M8 2.4c3.4 3.2 3.4 8 0 11.2M8 2.4c-3.4 3.2-3.4 8 0 11.2" fill="none" stroke="currentColor" stroke-width="1.1"/></svg>';
  const PV_ENGINE_NAMES = { google: 'Google', duckduckgo: 'DuckDuckGo', bing: 'Bing', brave: 'Brave', yandex: 'Yandex' };
  const PV_SEARCH_BASES = {
    google: 'https://www.google.com/search?q=',
    duckduckgo: 'https://duckduckgo.com/?q=',
    bing: 'https://www.bing.com/search?q=',
    brave: 'https://search.brave.com/search?q=',
    yandex: 'https://yandex.com/search/?text=',
  };
  function pvEngineName() {
    const key = String(config.searchEngine || 'google').toLowerCase();
    return PV_ENGINE_NAMES[key] || PV_ENGINE_NAMES.google;
  }
  function pvSearchUrl(text) {
    const key = String(config.searchEngine || 'google').toLowerCase();
    const base = PV_SEARCH_BASES[key] || PV_SEARCH_BASES.google;
    return base + encodeURIComponent(text || '');
  }
  const PV_URL_TLDS = new Set('aaa aarp abb abbott abbvie abc able abogado abudhabi ac academy accenture accountant accountants aco actor ad ads adult ae aeg aero aetna af afl africa ag agakhan agency ai aig airbus airforce airtel akdn al alibaba alipay allfinanz allstate ally alsace alstom am amazon americanexpress americanfamily amex amfam amica amsterdam analytics android anquan anz ao aol apartments app apple aq aquarelle ar arab aramco archi army arpa art arte as asda asia associates at athleta attorney au auction audi audible audio auspost author auto autos aw aws ax axa az azure ba baby baidu banamex band bank bar barcelona barclaycard barclays barefoot bargains baseball basketball bauhaus bayern bb bbc bbt bbva bcg bcn bd be beats beauty beer berlin best bestbuy bet bf bg bh bharti bi bible bid bike bing bingo bio biz bj black blackfriday blockbuster blog bloomberg blue bm bms bmw bn bnpparibas bo boats boehringer bofa bom bond boo book booking bosch bostik boston bot boutique box br bradesco bridgestone broadway broker brother brussels bs bt build builders business buy buzz bv bw by bz bzh ca cab cafe cal call calvinklein cam camera camp canon capetown capital capitalone car caravan cards care career careers cars casa case cash casino cat catering catholic cba cbn cbre cc cd center ceo cern cf cfa cfd cg ch chanel channel charity chase chat cheap chintai christmas chrome church ci cipriani circle cisco citadel citi citic city ck cl claims cleaning click clinic clinique clothing cloud club clubmed cm cn co coach codes coffee college cologne com commbank community company compare computer comsec condos construction consulting contact contractors cooking cool coop corsica country coupon coupons courses cpa cr credit creditcard creditunion cricket crown crs cruise cruises cu cuisinella cv cw cx cy cymru cyou cz dad dance data date dating datsun day dclk dds de deal dealer deals degree delivery dell deloitte delta democrat dental dentist desi design dev dhl diamonds diet digital direct directory discount discover dish diy dj dk dm dnp do docs doctor dog domains dot download drive dtv dubai dupont durban dvag dvr dz earth eat ec eco edeka edu education ee eg email emerck energy engineer engineering enterprises epson equipment er ericsson erni es esq estate et eu eurovision eus events exchange expert exposed express extraspace fage fail fairwinds faith family fan fans farm farmers fashion fast fedex feedback ferrari ferrero fi fidelity fido film final finance financial fire firestone firmdale fish fishing fit fitness fj fk flickr flights flir florist flowers fly fm fo foo food football ford forex forsale forum foundation fox fr free fresenius frl frogans frontier ftr fujitsu fun fund furniture futbol fyi ga gal gallery gallo gallup game games gap garden gay gb gbiz gd gdn ge gea gent genting george gf gg ggee gh gi gift gifts gives giving gl glass gle global globo gm gmail gmbh gmo gmx gn godaddy gold goldpoint golf goo goodyear goog google gop got gov gp gq gr grainger graphics gratis green gripe grocery group gs gt gu gucci guge guide guitars guru gw gy hair hamburg hangout haus hbo hdfc hdfcbank health healthcare help helsinki here hermes hiphop hisamitsu hitachi hiv hk hkt hm hn hockey holdings holiday homedepot homegoods homes homesense honda horse hospital host hosting hot hotel hotels hotmail house how hr hsbc ht hu hughes hyatt hyundai ibm icbc ice icu id ie ieee ifm ikano il im imamat imdb immo immobilien in inc industries infiniti info ing ink institute insurance insure int internal international intuit investments io ipiranga iq ir irish is ismaili ist istanbul it itau itv jaguar java jcb je jeep jetzt jewelry jio jll jm jmp jnj jo jobs joburg jot joy jp jpmorgan jprs juegos juniper kaufen kddi ke kerryhotels kerryproperties kfh kg kh ki kia kids kim kindle kitchen kiwi km kn koeln komatsu kosher kp kpmg kpn kr krd kred kuokgroup kw ky kyoto kz la lacaixa lamborghini lamer lan land landrover lanxess lasalle lat latino latrobe law lawyer lb lc lds lease leclerc lefrak legal lego lexus lgbt li lidl life lifeinsurance lifestyle lighting like lilly limited limo lincoln link live living lk llc llp loan loans local locker locus lol london lotte lotto love lpl lplfinancial lr ls lt ltd ltda lu lundbeck luxe luxury lv ly ma madrid maif maison makeup man management mango map market marketing markets marriott marshalls mattel mba mc mckinsey md me med media meet melbourne meme memorial men menu merck merckmsd mg mh miami microsoft mil mini mint mit mitsubishi mk ml mlb mls mm mma mn mo mobi mobile moda moe moi mom monash money monster mormon mortgage moscow moto motorcycles mov movie mp mq mr ms msd mt mtn mtr mu museum music mv mw mx my mz na nab nagoya name navy nba nc ne nec net netbank netflix network neustar new news next nextdirect nexus nf nfl ng ngo nhk ni nico nike nikon ninja nissan nissay nl no nokia norton now nowruz nowtv np nr nra nrw ntt nu nyc nz obi observer office okinawa olayan olayangroup ollo om omega one ong onion onl online ooo open oracle orange org organic origins osaka otsuka ott ovh pa page panasonic paris pars partners parts party pay pccw pe pet pf pfizer pg ph pharmacy phd philips phone photo photography photos physio pics pictet pictures pid pin ping pink pioneer pizza pk pl place play playstation plumbing plus pm pn pnc pohl poker politie porn post pr praxi press prime pro prod productions prof progressive promo properties property protection pru prudential ps pt pub pw pwc py qa qpon quebec quest racing radio re read realestate realtor realty recipes red redumbrella rehab reise reisen reit reliance ren rent rentals repair report republican rest restaurant review reviews rexroth rich richardli ricoh ril rio rip ro rocks rodeo rogers room rs rsvp ru rugby ruhr run rw rwe ryukyu sa saarland safe safety sakura sale salon samsclub samsung sandvik sandvikcoromant sanofi sap sarl sas save saxo sb sbi sbs sc scb schaeffler schmidt scholarships school schule schwarz science scot sd se search seat secure security seek select sener services seven sew sex sexy sfr sg sh shangrila sharp shell shia shiksha shoes shop shopping shouji show si silk sina singles site sj sk ski skin sky skype sl sling sm smart smile sn sncf so soccer social softbank software sohu solar solutions song sony soy spa space sport spot sr srl ss st stada staples star statebank statefarm stc stcgroup stockholm storage store stream studio study style su sucks supplies supply support surf surgery suzuki sv swatch swiss sx sy sydney systems sz tab taipei talk taobao target tatamotors tatar tattoo tax taxi tc tci td tdk team tech technology tel temasek tennis teva tf tg th thd theater theatre tiaa tickets tienda tips tires tirol tj tjmaxx tjx tk tkmaxx tl tm tmall tn to today tokyo tools top toray toshiba total tours town toyota toys tr trade trading training travel travelers travelersinsurance trust trv tt tube tui tunes tushu tv tvs tw tz ua ubank ubs ug uk unicom university uno uol ups us uy uz va vacations vana vanguard vc ve vegas ventures verisign versicherung vet vg vi viajes video vig viking villas vin vip virgin visa vision viva vivo vlaanderen vn vodka volvo vote voting voto voyage vu wales walmart walter wang wanggou watch watches weather weatherchannel webcam weber website wed wedding weibo weir wf whoswho wien wiki williamhill win windows wine winners wme wolterskluwer woodside work works world wow ws wtc wtf xbox xerox xihuan xin xxx xyz yachts yahoo yamaxun yandex ye yodobashi yoga yokohama you youtube yt yun za zappos zara zero zip zm zone zuerich zw'.split(' '));
  function isIpv4Host(h) {
    const parts = String(h || '').split('.');
    if (parts.length !== 4) return false;
    return parts.every((p) => /^\d{1,3}$/.test(p) && Number(p) <= 255);
  }
  function isLocalOrPrivateHost(h) {
    const low = String(h || '').toLowerCase();
    if (low === 'localhost' || low === '0.0.0.0' || low === '[::1]') return true;
    if (!isIpv4Host(low)) return false;
    const [a, b] = low.split('.').map(Number);
    return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
  }
  function omniboxUrlLike(v) {
    v = String(v == null ? '' : v).trim();
    if (!v) return false;
    const low = v.toLowerCase();
    if (low.startsWith('http://') || low.startsWith('https://') || low.startsWith('file://') || low.startsWith('about:') || low.startsWith('hermes://')) return true;
    if (v === '~' || v.startsWith('/') || v.startsWith('~/')) return true;
    if (/\s/.test(v)) return false;
    const authority = v.split(/[/?#]/)[0];
    if (!authority) return false;
    if (authority.startsWith('[')) return /^\[[0-9a-fA-F:]+\](?::\d{1,5})?$/.test(authority);
    const colon = authority.indexOf(':');
    let host = authority;
    let hasPort = false;
    if (colon >= 0) {
      host = authority.slice(0, colon);
      const portStr = authority.slice(colon + 1);
      if (!/^\d{1,5}$/.test(portStr)) return false;
      const port = Number(portStr);
      if (port < 1 || port > 65535) return false;
      hasPort = true;
    }
    const hostLow = host.toLowerCase();
    if (hostLow === 'localhost' || isIpv4Host(hostLow)) return true;
    if (!hostLow || hostLow.startsWith('.') || hostLow.endsWith('.')) return false;
    const labels = hostLow.split('.');
    for (const l of labels) {
      if (!l || l.startsWith('-') || l.endsWith('-')) return false;
      if (!/^[a-z0-9-]+$/.test(l) && !/^[\p{L}\p{N}-]+$/u.test(l)) return false;
    }
    if (hasPort) return /[a-z\p{L}]/iu.test(hostLow);
    if (labels.length < 2) return false;
    const tld = labels[labels.length - 1];
    if (v.includes('/') && (/^[a-z]{2,}$/.test(tld) || tld.startsWith('xn--'))) return true;
    return tld.startsWith('xn--') || PV_URL_TLDS.has(tld);
  }
  function omniboxNormalizeUrl(v) {
    v = String(v == null ? '' : v).trim();
    if (!v) return '';
    const low = v.toLowerCase();
    if (low.startsWith('http://') || low.startsWith('https://') || low.startsWith('file://') || low.startsWith('about:') || low.startsWith('hermes://')) return v;
    if (v === '~' || v.startsWith('/') || v.startsWith('~/')) return v;
    const authority = v.split(/[/?#]/)[0];
    const host = authority.startsWith('[') ? authority.replace(/:\d+$/, '') : authority.split(':')[0];
    return (isLocalOrPrivateHost(host) ? 'http://' : 'https://') + v;
  }
  function pvHighlightParts(container, text, parts) {
    const hay = text.toLowerCase();
    let pos = 0, hits = 0;
    while (pos < text.length) {
      let best = -1, bestLen = 0;
      for (const p of parts) {
        if (!p) continue;
        const at = hay.indexOf(p, pos);
        if (at >= 0 && (best < 0 || at < best)) { best = at; bestLen = p.length; }
      }
      if (best < 0) break;
      if (best > pos) container.appendChild(document.createTextNode(text.slice(pos, best)));
      container.appendChild(el('b', 'pv-sg-hit', text.slice(best, best + bestLen)));
      pos = best + bestLen;
      hits++;
    }
    if (pos < text.length) container.appendChild(document.createTextNode(text.slice(pos)));
    return hits;
  }
  function pvHighlight(container, text, query) {
    text = text == null ? '' : String(text);
    const q = (query || '').trim();
    if (!q) { container.appendChild(document.createTextNode(text)); return; }
    const hits = pvHighlightParts(container, text, [q.toLowerCase()]);
    // Chrome also marks the matching labels of a dotted host query (chat.deep → DeepSeek).
    if (!hits && !/\s/.test(q) && q.includes('.')) {
      const parts = q.toLowerCase().split('.').map((p) => p.trim()).filter(Boolean);
      if (parts.length > 1) {
        container.textContent = '';
        pvHighlightParts(container, text, parts);
      }
    }
  }
  function closeSuggest() {
    clearTimeout(pvHistTimer);
    pvHistSeq++;
    pvSuggests = []; pvSuggestIdx = -1;
    pvSuggestQuery = ''; pvSuggestLocal = []; pvSuggestRemote = [];
    pvSuggestShown = false;
    const box = $('#pv-suggest');
    if (box) { box.hidden = true; box.textContent = ''; }
    syncOverlay();
  }
  function highlightSuggest() {
    const rows = document.querySelectorAll('#pv-suggest .pv-sg');
    rows.forEach((r, i) => r.classList.toggle('on', i === pvSuggestIdx));
    const on = rows[pvSuggestIdx];
    if (on && on.scrollIntoView) on.scrollIntoView({ block: 'nearest' });
  }
  function pvRunSpecial(url) {
    const raw = String(url || '').trim();
    const internal = pvParseInternalUrl(raw);
    if (internal) {
      if (internal.kind === 'settings') {
        send({ cmd: 'pv_settings_tab', section: internal.sub || 'general' });
      } else if (internal.kind === 'downloads') {
        send({ cmd: 'pv_downloads_tab' });
      } else if (internal.kind === 'bookmarks') {
        send({ cmd: 'pv_bookmarks_tab' });
      } else if (internal.kind === 'history') {
        send({ cmd: 'pv_history_tab', view: internal.sub || 'history' });
      }
      closeSuggest();
      $('#pv-address').blur();
      return true;
    }
    const low = raw.toLowerCase();
    if (low === 'hermes://about') {
      openBrowserAbout();
      closeSuggest();
      $('#pv-address').blur();
      return true;
    }
    if (low === 'hermes://files') {
      pvFiles.root = '';
      send({ cmd: 'pv_files_tab' });
      closeSuggest();
      $('#pv-address').blur();
      return true;
    }
    return false;
  }
  function chooseSuggest(i) {
    const s = pvSuggests[i];
    if (!s) return;
    const addr = $('#pv-address');
    if (s.kind === 'search' || s.kind === 'suggest') {
      addr.value = s.text || '';
      send({ cmd: 'pv_navigate', url: pvSearchUrl(s.text) });
      closeSuggest();
      addr.blur();
      return;
    }
    if (s.kind === 'url') {
      if (pvRunSpecial(s.text)) return;
      const target = omniboxNormalizeUrl(s.text);
      addr.value = target || addr.value;
      send({ cmd: 'pv_navigate', url: target });
      closeSuggest();
      addr.blur();
      return;
    }
    if (s.kind === 'tab' && s.tabId != null) {
      closeSuggest();
      send({ cmd: 'pv_select_tab', tab: s.tabId });
    } else {
      addr.value = s.url || '';
      closeSuggest();
      send({ cmd: 'pv_navigate', url: s.url });
    }
    addr.blur();
  }
  function positionPvSuggest() {
    const box = $('#pv-suggest');
    const wrap = $('#pv-urlwrap');
    if (!box || !wrap || wrap.hidden) return;
    const r = wrap.getBoundingClientRect();
    if (r.width > 0) {
      box.style.left = Math.round(r.left) + 'px';
      box.style.width = Math.round(r.width) + 'px';
      box.style.top = Math.round(r.bottom + 6) + 'px';
      box.style.right = 'auto';
    }
  }
  function renderSuggest() {
    if (pvSplitPickerOpen) closeSplitPicker();
    const box = $('#pv-suggest');
    if (!box) return;
    box.dir = 'ltr';
    box.textContent = '';
    pvSuggests = [];
    pvSuggestIdx = 0;
    const qt = (pvSuggestQuery || '').trim();
    if (qt) {
      const likeUrl = omniboxUrlLike(qt);
      const qLow = qt.toLowerCase();
      pvSuggests.push({ kind: likeUrl ? 'url' : 'search', text: qt, url: qt });
      let remCount = 0;
      for (const raw of (pvSuggestRemote || [])) {
        if (remCount >= 5) break;
        const t = typeof raw === 'string' ? raw.trim() : '';
        if (!t || t.toLowerCase() === qLow) continue;
        pvSuggests.push({ kind: 'suggest', text: t, url: t });
        remCount++;
      }
      for (const s of (pvSuggestLocal || [])) {
        if (s && s.url) pvSuggests.push(s);
      }
      if (pvSuggests.length > 10) pvSuggests.length = 10;
    }
    if (!pvSuggests.length || $('#pv-urlwrap').hidden) {
      box.hidden = true;
      box.textContent = '';
      pvSuggestShown = false;
      syncOverlay();
      return;
    }
    pvSuggests.forEach((s, i) => {
      const row = el('div', 'pv-sg');
      row.dir = 'ltr';
      row.dataset.kind = s.kind || '';
      if (i === pvSuggestIdx) row.classList.add('on');
      const ico = el('span', 'pv-sg-ico');
      if (s.kind === 'url') {
        ico.innerHTML = PV_ICO_GLOBE;
      } else if (s.kind === 'search' || s.kind === 'suggest') {
        ico.innerHTML = PV_ICO_SEARCH;
      } else if (s.favicon) {
        const img = document.createElement('img');
        img.className = 'pv-sg-favicon';
        img.src = s.favicon;
        img.alt = '';
        img.width = 16;
        img.height = 16;
        ico.appendChild(img);
      } else {
        ico.innerHTML = PV_ICO_GLOBE;
      }
      const textEl = el('span', 'pv-sg-text');
      textEl.dir = 'ltr';
      if (s.kind === 'url' || s.kind === 'search') {
        pvHighlight(textEl, s.text || '', qt);
        textEl.appendChild(document.createTextNode(' - '));
        const dim = el('span', 'pv-sg-dim');
        dim.textContent = s.kind === 'url' ? t('openLink') : t('searchSuffix').replace('{engine}', pvEngineName());
        textEl.appendChild(dim);
      } else if (s.kind === 'suggest') {
        pvHighlight(textEl, s.text || '', qt);
      } else {
        pvHighlight(textEl, s.title || s.url || '', qt);
        textEl.appendChild(document.createTextNode(' - '));
        if (s.kind === 'tab') {
          textEl.appendChild(el('span', 'pv-sg-dim', t('switchToTab')));
          if (s.sessionName) {
            const sb = el('span', 'pv-sg-sess', s.sessionName);
            sb.style.setProperty('--sc', PV_CONTAINER_COLORS[s.sessionColor] || PV_CONTAINER_COLORS.blue);
            textEl.appendChild(sb);
          }
        } else {
          const u = String(s.url || '').replace(/^https?:\/\//i, '').replace(/\/$/, '');
          const uel = el('span', 'pv-sg-url', u);
          uel.dir = 'ltr';
          textEl.appendChild(uel);
        }
      }
      row.append(ico, textEl);
      row.title = s.url || s.text || '';
      row.onmousedown = (e) => { e.preventDefault(); chooseSuggest(i); };
      box.appendChild(row);
    });
    positionPvSuggest();
    box.hidden = false;
    pvSuggestShown = true;
    syncOverlay();
  }
  window.__pvHistory = (id, items) => {
    if (id !== pvHistSeq) return;
    pvSuggestLocal = Array.isArray(items) ? items : [];
    renderSuggest();
  };
  let ntSuggestSeq = 0, ntSuggestItems = [], ntSuggestIdx = -1, ntSuggestTimer = 0;
  function closeNtSuggest() {
    ntSuggestItems = [];
    ntSuggestIdx = -1;
    const box = $('#nt-suggest');
    if (box) { box.hidden = true; box.textContent = ''; }
  }
  function renderNtSuggest(query) {
    const box = $('#nt-suggest');
    if (!box) return;
    box.dir = 'ltr';
    box.textContent = '';
    const qt = String(query || '').trim();
    if (!qt || !ntSuggestItems.length) {
      box.hidden = true;
      return;
    }
    ntSuggestItems.forEach((txt, i) => {
      const row = el('div', 'nt-sg' + (i === ntSuggestIdx ? ' on' : ''));
      row.dir = 'ltr';
      const ico = el('span', 'nt-sg-ico');
      ico.innerHTML = PV_ICO_SEARCH;
      const tEl = el('span', 'nt-sg-text');
      tEl.dir = 'ltr';
      pvHighlight(tEl, txt, qt);
      row.append(ico, tEl);
      row.onmousedown = (e) => {
        e.preventDefault();
        const inp = $('#nt-search');
        if (inp) inp.value = txt;
        closeNtSuggest();
        send({ cmd: 'pv_navigate', url: pvSearchUrl(txt) });
        if (inp) inp.value = '';
      };
      box.appendChild(row);
    });
    box.hidden = false;
  }
  window.__pvSuggest = (id, list) => {
    if (id === ntSuggestSeq) {
      const inp = $('#nt-search');
      const qt = inp ? inp.value.trim() : '';
      const qLow = qt.toLowerCase();
      ntSuggestItems = (Array.isArray(list) ? list : [])
        .map((x) => (typeof x === 'string' ? x.trim() : ''))
        .filter((x) => x && x.toLowerCase() !== qLow)
        .slice(0, 6);
      ntSuggestIdx = -1;
      renderNtSuggest(qt);
      return;
    }
    if (id !== pvHistSeq) return;
    pvSuggestRemote = Array.isArray(list) ? list : [];
    renderSuggest();
  };
  function requestSuggestions(q) {
    clearTimeout(pvHistTimer);
    const id = ++pvHistSeq;
    pvHistTimer = setTimeout(() => {
      send({ cmd: 'pv_history', id, query: q, limit: 8 });
      send({
        cmd: 'pv_suggest', id, query: q,
        engine: config.searchEngine || 'google',
        hl: config.lang === 'fa' ? 'fa' : 'en',
      });
    }, 110);
  }
  // Bookmarks start page + Bookmarks Bar + Folders + Import/Export
  let pvThumbs = {}, pbSearchQuery = '', pbFolderFilter = '__all__', pbEditId = 0;
  window.__pvThumb = (url, data) => {
    if (!url || !data) return;
    pvThumbs[url] = data;
    document.querySelectorAll('.pv-thumb-card').forEach((c) => {
      if (c.dataset.bmUrl !== url) return;
      const th = c.querySelector('.pv-bm-thumb');
      if (th) {
        th.style.backgroundImage = `url("${data}")`;
        th.classList.add('has-img');
      }
    });
  };
  function openBookmarkForm(bm) {
    const form = $('#pb-form');
    if (!form) return;
    pbEditId = bm && bm.id ? bm.id : 0;
    $('#pb-f-title').value = bm ? (bm.title || '') : '';
    $('#pb-f-url').value = bm ? (bm.url || '') : '';
    $('#pb-f-folder').value = bm ? (bm.folder || '') : (pbFolderFilter !== '__all__' && pbFolderFilter !== '' ? pbFolderFilter : '');
    $('#pb-f-bar').checked = bm ? bm.on_bar !== false : true;
    const dl = $('#pb-folder-list');
    if (dl) {
      dl.textContent = '';
      for (const f of (pvState.bookmarkFolders || [])) {
        const opt = document.createElement('option');
        opt.value = f;
        dl.appendChild(opt);
      }
    }
    form.hidden = false;
    $('#pb-f-title').focus();
  }
  function openBookmarkBarMenu(ev, bm) {
    ev.preventDefault();
    ev.stopPropagation();
    openPvNativeMenu({ left: ev.clientX, top: ev.clientY, width: 1, height: 1 }, [
      { label: t('newTab'), onClick: () => send({ cmd: 'pv_navigate', url: bm.url, new_tab: true }) },
      { label: t('editBookmark'), onClick: () => {
        send({ cmd: 'pv_new_tab' });
        setTimeout(() => openBookmarkForm(bm), 40);
      } },
      { label: t('bookmarkRemove'), onClick: () => send({ cmd: bm.id ? 'pv_bookmark_remove_id' : 'pv_bookmark_remove', id: bm.id, url: bm.url }) },
    ], { ev });
  }
  function openBookmarkFolderMenu(ev, folder, items) {
    ev.preventDefault();
    ev.stopPropagation();
    const menuItems = (items || []).map((bm) => ({
      label: bm.title || bm.url,
      onClick: () => send({ cmd: 'pv_navigate', url: bm.url }),
    }));
    if (!menuItems.length) return;
    openPvNativeMenu({ left: ev.clientX, top: ev.clientY, width: 1, height: 1 }, menuItems);
  }
  function renderBookmarksBar() {
    const bar = $('#pv-bmbar');
    if (!bar) return;
    const show = !!(pvState.open && pvState.showBookmarksBar);
    bar.hidden = !show;
    if (!show) return;
    bar.textContent = '';
    const bms = (pvState.bookmarks || []).filter((b) => b.on_bar !== false);
    const folders = new Map();
    for (const bm of bms) {
      const f = (bm.folder || '').trim();
      if (f) {
        if (!folders.has(f)) folders.set(f, []);
        folders.get(f).push(bm);
      } else {
        const p = el('button', 'pv-bm-pill');
        p.title = bm.url || '';
        p.appendChild(pvTabIcon({ kind: 'web', url: bm.url, title: bm.title }));
        p.appendChild(el('span', '', bm.title || bm.url));
        p.onclick = () => send({ cmd: 'pv_navigate', url: bm.url });
        p.onauxclick = (e) => { if (e.button === 1) { e.preventDefault(); send({ cmd: 'pv_navigate', url: bm.url, new_tab: true }); } };
        p.oncontextmenu = (e) => openBookmarkBarMenu(e, bm);
        bar.appendChild(p);
      }
    }
    for (const [fname, items] of folders.entries()) {
      const p = el('button', 'pv-bm-pill pv-bm-folder');
      p.textContent = '▸ ' + fname;
      p.onclick = (e) => {
        const rect = p.getBoundingClientRect();
        openBookmarkFolderMenu({ preventDefault() {}, stopPropagation() {}, clientX: rect.left, clientY: rect.bottom + 2 }, fname, items);
      };
      bar.appendChild(p);
    }
  }
  function renderBookmarksPanel() {
    const panel = $('#pv-bookmarks');
    if (!panel || panel.hidden) return;
    if (!pvBookmarksMode) {
      updateNtClock();
      renderNtTopSites();
    }
    const engName = $('#nt-engine-name');
    if (engName) engName.textContent = pvEngineName();
    const barBtn = $('#pb-bar-toggle');
    if (barBtn) barBtn.classList.toggle('on', !!pvState.showBookmarksBar);
    const bms = pvState.bookmarks || [];
    const folders = pvState.bookmarkFolders || [];
    const fbox = $('#pb-folders');
    if (fbox) {
      fbox.textContent = '';
      const addChip = (val, label) => {
        const c = el('button', 'pb-chip' + (pbFolderFilter === val ? ' on' : ''), label);
        c.onclick = () => { pbFolderFilter = val; renderBookmarksPanel(); };
        fbox.appendChild(c);
      };
      if (folders.length) {
        addChip('__all__', t('bmAllFolders'));
        addChip('', t('bmRootFolder'));
        for (const f of folders) addChip(f, f);
      }
    }
    const q = pbSearchQuery.trim().toLowerCase();
    const filtered = bms.filter((bm) => {
      if (pbFolderFilter !== '__all__' && (bm.folder || '') !== pbFolderFilter) return false;
      if (q && !((bm.title || '') + ' ' + (bm.url || '') + ' ' + (bm.folder || '')).toLowerCase().includes(q)) return false;
      return true;
    });
    const list = $('#pb-list');
    list.textContent = '';
    $('#pb-count').textContent = bms.length ? String(q || pbFolderFilter !== '__all__' ? filtered.length + '/' + bms.length : bms.length) : '';
    if (!filtered.length) {
      list.appendChild(el('div', 'pb-empty', t('bookmarksEmpty')));
      return;
    }
    for (const bm of filtered) {
      const url = bm.url || '';
      const host = url.replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '');
      const dispHost = url.replace(/^https?:\/\//, '').replace(/\/$/, '');
      const hue = ntHostHue(host || url);
      const card = el('div', 'pv-sheet-tab pv-thumb-card pv-bm-card');
      card.title = url;
      card.dataset.bmUrl = url;
      const thumb = el('div', 'pv-bm-thumb');
      const fallback = el('div', 'pv-bm-fallback');
      fallback.style.background = `linear-gradient(135deg, hsla(${hue}, 52%, 52%, 0.22), hsla(${(hue + 40) % 360}, 58%, 46%, 0.10))`;
      const badge = el('div', 'pv-bm-badge');
      badge.style.background = `linear-gradient(135deg, hsl(${hue}, 58%, 50%), hsl(${(hue + 28) % 360}, 54%, 40%))`;
      const letter = ((bm.title || host || '?').replace(/^https?:\/\/(www\.)?/, '').trim().charAt(0) || '?').toUpperCase();
      if (bm.favicon) {
        badge.classList.add('has-fav');
        badge.style.background = 'rgba(255,255,255,0.94)';
        const img = document.createElement('img');
        img.alt = '';
        img.src = bm.favicon;
        img.onerror = () => {
          badge.classList.remove('has-fav');
          badge.style.background = `linear-gradient(135deg, hsl(${hue}, 58%, 50%), hsl(${(hue + 28) % 360}, 54%, 40%))`;
          badge.textContent = letter;
        };
        badge.appendChild(img);
      } else {
        badge.textContent = letter;
      }
      fallback.appendChild(badge);
      thumb.appendChild(fallback);
      if (pvThumbs[url]) {
        thumb.style.backgroundImage = `url("${pvThumbs[url]}")`;
        thumb.classList.add('has-img');
      } else {
        send({ cmd: 'pv_thumb', url });
      }
      const meta = el('div', 'pv-bm-meta');
      const title = el('div', 'pv-sheet-title', bm.title || url);
      title.dir = 'auto';
      const sub = el('div', 'pv-sheet-url', bm.folder ? bm.folder + ' · ' + dispHost : dispHost);
      sub.dir = 'ltr';
      meta.append(title, sub);
      const ed = el('button', 'pv-bm-edit', '✎');
      ed.title = t('editBookmark');
      ed.onclick = (e) => { e.stopPropagation(); openBookmarkForm(bm); };
      const rm = el('button', 'pv-sheet-close', '×');
      rm.title = t('bookmarkRemove');
      card.append(thumb, meta, ed, rm);
      card.onclick = () => { closeTabSheet(); closeSuggest(); send({ cmd: 'pv_navigate', url }); };
      card.onauxclick = (e) => { if (e.button === 1) { e.preventDefault(); send({ cmd: 'pv_navigate', url, new_tab: true }); } };
      rm.onclick = (e) => { e.stopPropagation(); send({ cmd: bm.id ? 'pv_bookmark_remove_id' : 'pv_bookmark_remove', id: bm.id, url }); };
      list.appendChild(card);
    }
  }
  $('#pb-bar-toggle').onclick = () => send({ cmd: 'pv_bmbar_toggle' });
  $('#pb-add-btn').onclick = () => openBookmarkForm(null);
  $('#pb-f-cancel').onclick = () => { $('#pb-form').hidden = true; pbEditId = 0; };
  $('#pb-f-save').onclick = () => {
    const url = ($('#pb-f-url').value || '').trim();
    if (!url) return;
    const title = ($('#pb-f-title').value || '').trim();
    const folder = ($('#pb-f-folder').value || '').trim();
    const on_bar = $('#pb-f-bar').checked;
    if (pbEditId > 0) send({ cmd: 'pv_bookmark_update', id: pbEditId, title, url, folder, on_bar });
    else send({ cmd: 'pv_bookmark_add', title, url, folder, on_bar });
    $('#pb-form').hidden = true;
    pbEditId = 0;
  };
  $('#pb-search').addEventListener('input', (e) => { pbSearchQuery = e.target.value || ''; renderBookmarksPanel(); });
  $('#pb-export-btn').onclick = () => send({ cmd: 'pv_bookmark_export_html' });
  $('#pb-import-btn').onclick = () => send({ cmd: 'pv_bookmark_import_sources' });
  window.__pvImportSources = (sources) => {
    const btn = $('#pb-import-btn');
    if (!btn) return;
    const r = btn.getBoundingClientRect();
    closePvCtx();
    closeSplitPicker();
    const m = $('#pv-ctx');
    m.textContent = '';
    for (const s of (sources || [])) {
      const b = el('button', 'pv-ctx-item', s.label || s.browser || s.id);
      b.onclick = () => { closePvCtx(); send({ cmd: 'pv_bookmark_import', sourceId: s.id }); };
      m.appendChild(b);
    }
    const htmlBtn = el('button', 'pv-ctx-item', t('importHtmlFile'));
    htmlBtn.onclick = () => { closePvCtx(); send({ cmd: 'pv_bookmark_import_html' }); };
    m.appendChild(htmlBtn);
    m.hidden = false;
    pvCtxOpen = true;
    const mr = m.getBoundingClientRect();
    m.style.left = Math.max(4, Math.min(r.left, window.innerWidth - mr.width - 4)) + 'px';
    m.style.top = Math.max(4, Math.min(r.bottom + 4, window.innerHeight - mr.height - 4)) + 'px';
    syncOverlay();
  };
  window.__pvImportDone = (res) => {
    const st = $('#pb-import-status');
    const msg = res && res.ok
      ? t('importDone').replace('{n}', String(res.count || 0))
      : t('importFailed') + ((res && res.error) || '');
    if (st) {
      st.textContent = msg;
      st.hidden = false;
      setTimeout(() => { st.hidden = true; }, 4000);
    }
    setStatus(msg);
  };
  // Narrow-pane tab sheet (Chrome-mobile style): a page of tab cards instead of a pill row.
  let pvSheetOpen = false;
  let pvSheetAll = false;
  let pvVtabsHover = false;
  /// HTML overlays cannot paint over the native WebKit preview view; ask Rust to hide it.
  function browserWin() { return document.body.dataset.window === 'browser'; }
  function appWin() { return document.body.dataset.appMode === '1'; }
  /// Chrome-like zoom badge: shown while the active web page is not at 100%; click resets.
  function renderZoomBadge() {
    const b = $('#pv-zoom-btn');
    if (!b) return;
    const open = !!pvState.open;
    const active = (pvState.tabs || []).find((t) => t.active);
    const web = open && active && (active.kind || 'web') === 'web' && active.url && active.url !== 'about:blank';
    const pct = Math.round((Number(active && active.zoom) || 1) * 100);
    b.hidden = !(web && pct !== 100);
    b.textContent = pct + '%';
    b.title = t('zoomReset') + ' (Ctrl+0)';
  }
  const SB_LOCK_SVG = '<svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="7" width="9" height="6.8" rx="1.6"/><path d="M5.2 7V5a2.8 2.8 0 0 1 5.6 0v2"/></svg>';
  const SB_WARN_SVG = '<svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M8 2.2 14 13H2z"/><path d="M8 6.4v3.2M8 11.4v.1"/></svg>';
  const SB_HOME_SVG = '<svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="8" r="5.6"/><path d="M8 5.2V8l2 1.2"/></svg>';
  const SB_VOL_SVG = '<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6.2h2.6L9 3.4v9.2L5.6 9.8H3z"/><path d="M11.6 5.6a3.4 3.4 0 0 1 0 4.8"/></svg>';
  const SB_MUTE_SVG = '<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6.2h2.6L9 3.4v9.2L5.6 9.8H3z"/><path d="m11.2 6.2 3.2 3.6M14.4 6.2l-3.2 3.6"/></svg>';
  let pvSbLive = { status: '', text: '', hover: '', blocked: 0 };
  let pvSbZoomTimer = 0;
  let pvEgressCache = {};
  let pvEgressPending = {};
  let pvEgressSeq = 0;
  let pvEgressSeqByHost = {};
  function egressIpTitle(route, error) {
    let title = t('sbIpNone');
    if (route === 'proxy') title = t('sbIpProxy');
    else if (route === 'direct') title = t('sbIpDirect');
    if (error) title += ' — ' + error;
    return title;
  }

  function renderStatusBarMsg() {
    const msgEl = $('#pvs-msg');
    const dotEl = $('#pvs-load-dot');
    const abNum = $('#pvs-adblock-n');
    const abBtn = $('#pvs-adblock');
    if (abNum) abNum.textContent = String(pvSbLive.blocked || 0);
    if (abBtn) {
      const abOn = pvState.adblock !== false;
      abBtn.title = t(abOn ? 'adblockOn' : 'adblockOff') + (pvSbLive.blocked ? ' — ' + t('sbBlocked') + ': ' + pvSbLive.blocked : '');
    }
    if (!msgEl) return;
    const status = pvSbLive.status || '';
    const loading = status === 'connecting' || status === 'redirecting' || status === 'loading';
    if (dotEl) dotEl.hidden = !loading;
    const loadTxt = pvSbLive.text || '';
    const hover = pvSbLive.hover || '';
    msgEl.textContent = '';
    if (loading && loadTxt) {
      msgEl.dir = config.lang === 'fa' ? 'rtl' : 'ltr';
      msgEl.classList.add('active');
      msgEl.textContent = loadTxt;
      msgEl.title = loadTxt;
    } else if (hover) {
      msgEl.dir = 'ltr';
      msgEl.classList.add('active');
      msgEl.title = hover;
      const m = hover.match(/^(https?:\/\/[^/?#]+)(.*)$/i);
      if (m) {
        const h = el('span', 'pvs-url-host', m[1]);
        const r = el('span', 'pvs-url-rest', m[2]);
        msgEl.append(h, r);
      } else {
        msgEl.textContent = hover;
      }
    } else if (loadTxt) {
      msgEl.dir = config.lang === 'fa' ? 'rtl' : 'ltr';
      msgEl.classList.add('active');
      msgEl.textContent = loadTxt;
      msgEl.title = loadTxt;
    } else {
      msgEl.dir = config.lang === 'fa' ? 'rtl' : 'ltr';
      msgEl.classList.remove('active');
      msgEl.textContent = t('sbReady');
      msgEl.title = '';
    }
  }

  function renderStatusBarZoom(zoom) {
    const pct = Math.round((Number(zoom) || 1) * 100);
    const pctBtn = $('#pvs-zoom-pct');
    const range = $('#pvs-zoom-range');
    if (pctBtn) {
      pctBtn.textContent = pct + '%';
      pctBtn.classList.toggle('on', pct !== 100);
    }
    if (range) range.value = String(Math.max(50, Math.min(200, pct)));
  }

  function renderStatusBarDownloads() {
    const dlBtn = $('#pvs-dl');
    const dlN = $('#pvs-dl-n');
    const activeCount = Number(pvState.activeDownloads) || 0;
    if (dlBtn) dlBtn.classList.toggle('active', activeCount > 0);
    if (dlN) {
      dlN.hidden = !(activeCount > 0);
      dlN.textContent = String(activeCount);
    }
  }

  function renderStatusBar() {
    rememberIdWebHost();
    const bar = $('#pv-statusbar');
    if (!bar) return;
    const open = !!pvState.open;
    const sbOn = !!(open && pvState.showStatusBar);
    const sbH = Number(pvState.statusBarH) || 26;
    bar.hidden = !sbOn;
    document.body.classList.toggle('pv-sb-on', sbOn);
    document.body.style.setProperty('--pv-sb', sbOn ? (sbH + 'px') : '0px');
    const macVal = $('#id-mac-val');
    if (macVal) macVal.textContent = identityMacDisplay();
    if (!sbOn) return;

    const wide = browserWin() || !!pvState.fill;
    const z = browserWin() ? 1 : (Number(config.zoom) || 1);
    const effW = wide ? window.innerWidth : Math.max(260, (pvW / z) - 14);
    bar.classList.toggle('compact', effW < 760);
    bar.classList.toggle('narrow', effW < 520);

    const active = (pvState.tabs || []).find((tab) => tab.active);
    const kind = active ? (active.kind || 'web') : 'web';
    const url = active ? (active.url || '') : '';
    const isWeb = kind === 'web' && url && url !== 'about:blank';

    // Security indicator
    const sec = $('#pvs-sec');
    if (sec) {
      sec.className = 'pvs-sec';
      if (active && active.private) {
        sec.classList.add('private');
        sec.innerHTML = PRIVATE_SVG;
        sec.title = t('sbPrivate');
      } else if (isWeb && (active.certState === 'error' || active.certState === 'override')) {
        sec.classList.add('danger');
        sec.innerHTML = SB_WARN_SVG;
        sec.title = t(active.certState === 'override' ? 'siCertOverrideTitle' : 'siCertErrTitle');
      } else if (isWeb && /^https:\/\//i.test(url)) {
        sec.classList.add('secure');
        sec.innerHTML = SB_LOCK_SVG;
        sec.title = t('sbSecure');
      } else if (isWeb && /^http:\/\//i.test(url)) {
        sec.classList.add('warn');
        sec.innerHTML = SB_WARN_SVG;
        sec.title = t('sbNotSecure');
      } else {
        sec.innerHTML = SB_HOME_SVG;
        sec.title = t('sbInternal');
      }
    }

    // Container badge
    const ctxBtn = $('#pvs-ctx');
    const ctxName = $('#pvs-ctx-name');
    if (ctxBtn && ctxName) {
      const c = active && !active.private && kind === 'web' && active.container > 0 ? pvContainer(active.container) : null;
      if (c) {
        ctxBtn.hidden = false;
        ctxBtn.style.setProperty('--ctx-color', pvCtxColor(c));
        ctxName.textContent = c.name || '';
        ctxBtn.title = c.name || '';
      } else {
        ctxBtn.hidden = true;
      }
    }

    // Sync live message from pvState when present
    if (typeof pvState.adblockBlocked === 'number') pvSbLive.blocked = pvState.adblockBlocked;
    if (active && typeof active.status === 'string') {
      if (pvSbLive.status !== active.status && !active.status) pvSbLive.text = '';
      pvSbLive.status = active.status;
    }
    if (typeof pvState.hoverUrl === 'string' && !pvSbLive.hover && pvState.hoverUrl) {
      pvSbLive.hover = pvState.hoverUrl;
    }
    renderStatusBarMsg();

    // Session & tab count pill
    const tabsBtn = $('#pvs-tabs');
    const tabsLbl = $('#pvs-tabs-lbl');
    if (tabsBtn && tabsLbl) {
      const curSess = (pvState.sessions || []).find((s) => s.id === pvState.activeSession);
      const count = (pvState.tabs || []).length;
      const sName = curSess && curSess.name ? curSess.name : '';
      tabsBtn.style.setProperty('--sess-color', curSess ? pvCtxColor(curSess) : 'var(--accent)');
      tabsLbl.textContent = sName ? (sName + ' · ' + count) : (count + ' ' + t('sbTabsCount'));
    }

    // Active tab audio toggle
    const audBtn = $('#pvs-audio');
    if (audBtn) {
      const showAud = !!(active && active.kind === 'web' && (active.playingAudio || active.muted));
      audBtn.hidden = !showAud;
      if (showAud) {
        audBtn.innerHTML = active.muted ? SB_MUTE_SVG : SB_VOL_SVG;
        audBtn.classList.toggle('on', !!active.muted);
        audBtn.title = t(active.muted ? 'unmuteTab' : 'muteTab');
      }
    }

    // Adblock toggle
    const abBtn = $('#pvs-adblock');
    if (abBtn) abBtn.classList.toggle('on', pvState.adblock !== false);

    // Proxy toggle
    const pxBtn = $('#pvs-proxy');
    if (pxBtn) {
      const pxOn = ('proxyOn' in pvState) ? (pvState.proxyOn !== false) : (config.proxyOn !== false);
      pxBtn.classList.toggle('on', pxOn);
      pxBtn.title = t(pxOn ? 'sbProxyOn' : 'sbProxyOff');
    }

    // Force dark & Persian font toggles
    const dkBtn = $('#pvs-dark');
    if (dkBtn) dkBtn.classList.toggle('on', !!pvState.webForceDark);
    const pfBtn = $('#pvs-pfont');
    if (pfBtn) pfBtn.classList.toggle('on', !!pvState.webPersianFont);

    renderStatusBarDownloads();
    renderStatusBarZoom(active && active.kind === 'web' ? active.zoom : 1);

    // IP the active site sees (direct or via the routing proxy)
    const ipBtn = $('#pvs-ip');
    const ipLbl = $('#pvs-ip-lbl');
    if (ipBtn && ipLbl) {
      const host = pvActiveWebHost();
      if (!host) {
        ipBtn.hidden = true;
      } else {
        ipBtn.hidden = false;
        const cached = pvEgressCache[host];
        if (cached && (Date.now() - cached.at) < 60000) {
          ipLbl.textContent = cached.ip || '—';
          ipBtn.classList.toggle('direct', cached.route === 'direct');
          ipBtn.classList.toggle('proxy', cached.route === 'proxy');
          ipBtn.title = egressIpTitle(cached.route, cached.error);
        } else {
          ipLbl.textContent = '…';
          ipBtn.classList.remove('proxy');
          ipBtn.classList.remove('direct');
          ipBtn.title = t('sbIpNone');
          if (!pvEgressPending[host]) {
            pvEgressPending[host] = true;
            const seq = ++pvEgressSeq;
            pvEgressSeqByHost[host] = seq;
            send({ cmd: 'pv_egress_ip', host, seq });
          }
        }
      }
    }
  }

  window.__pvStatusBar = (info) => {
    if (!info || typeof info !== 'object') return;
    if ('status' in info) pvSbLive.status = String(info.status || '');
    if ('text' in info) pvSbLive.text = String(info.text || '');
    if ('hover' in info) pvSbLive.hover = String(info.hover || '');
    if (typeof info.blocked === 'number') pvSbLive.blocked = info.blocked;
    renderStatusBarMsg();
  };

  window.__egressIp = (res) => {
    if (!res || typeof res !== 'object') return;
    const host = pvNormHost(res.host);
    if (!host) return;
    if (res.seq !== pvEgressSeqByHost[host]) return;
    delete pvEgressPending[host];
    const entry = {
      route: res.route === 'proxy' ? 'proxy' : res.route === 'direct' ? 'direct' : 'none',
      ip: res.ip ? String(res.ip) : '',
      error: res.error ? String(res.error) : '',
      at: Date.now(),
    };
    pvEgressCache[host] = entry;
    if (pvActiveWebHost() !== host) return;
    const btn = $('#pvs-ip');
    const lbl = $('#pvs-ip-lbl');
    if (!btn || !lbl) return;
    btn.hidden = false;
    lbl.textContent = entry.ip || (entry.error ? '—' : (entry.route === 'none' ? '—' : '…'));
    btn.classList.toggle('direct', entry.route === 'direct');
    btn.classList.toggle('proxy', entry.route === 'proxy');
    btn.title = egressIpTitle(entry.route, entry.error);
    const macVal = $('#id-mac-val');
    if (macVal) macVal.textContent = identityMacDisplay();
  };

  function pvEgressTick() {
    if (!pvState.open || !pvState.showStatusBar || document.hidden) return;
    const host = pvActiveWebHost();
    if (!host) return;
    const cached = pvEgressCache[host];
    if (!cached || (Date.now() - cached.at) >= 60000) {
      delete pvEgressCache[host];
      renderStatusBar();
    }
  }
  setInterval(pvEgressTick, 60000);

  window.__pvZoom = (id, zoom) => {
    const tab = (pvState.tabs || []).find((x) => x.id === id);
    if (tab) tab.zoom = zoom;
    renderZoomBadge();
    if (!tab || tab.active) renderStatusBarZoom(zoom);
  };
  const PVE_ICONS = {
    offline: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M1 1l22 22"/><path d="M16.72 11.06A10.94 10.94 0 0 1 19 12.55"/><path d="M5 12.55a10.94 10.94 0 0 1 5.17-2.39"/><path d="M10.71 5.05A16 16 0 0 1 22.58 9"/><path d="M1.42 9a15.91 15.91 0 0 1 4.7-2.88"/><path d="M8.53 16.11a6 6 0 0 1 6.95 0"/><circle cx="12" cy="20" r="1"/></svg>',
    dns: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3a15 15 0 0 1 4 9 15 15 0 0 1-4 9 15 15 0 0 1-4-9 15 15 0 0 1 4-9z"/><path d="M9 9l6 6M15 9l-6 6"/></svg>',
    invalid_url: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>',
    proxy: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="6" rx="2"/><rect x="3" y="14" width="18" height="6" rx="2"/><path d="M7 7h.01M7 17h.01M15 7l4 4M19 7l-4 4"/></svg>',
    timeout: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 3"/></svg>',
    refused: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M5.6 5.6l12.8 12.8"/></svg>',
    ssl: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2l7 3v6c0 5-3.5 9.5-7 11-3.5-1.5-7-6-7-11V5l7-3z"/><path d="M12 8v4M12 16h.01"/></svg>',
    https_upgrade_failed: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2l7 3v6c0 5-3.5 9.5-7 11-3.5-1.5-7-6-7-11V5l7-3z"/><path d="M12 8v4M12 16h.01"/></svg>',
    safe_browsing: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2l7 3v6c0 5-3.5 9.5-7 11-3.5-1.5-7-6-7-11V5l7-3z"/><path d="M9 9l6 6M15 9l-6 6"/></svg>',
    http: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><path d="M12 9v4M12 17h.01"/></svg>',
    not_found: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/><path d="M9.5 12.5l5 5M14.5 12.5l-5 5"/></svg>',
    blocked: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2l7 3v6c0 5-3.5 9.5-7 11-3.5-1.5-7-6-7-11V5l7-3z"/><path d="M9 9l6 6M15 9l-6 6"/></svg>',
    crashed: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M8 10h.01M16 10h.01M9 16c1.5-1.2 4.5-1.2 6 0"/></svg>',
    generic: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 8v4M12 16h.01"/></svg>',
  };
  const PVE_COPY_SVG = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="5" width="8" height="9" rx="1.5"/><path d="M3 11V3.5A1.5 1.5 0 0 1 4.5 2H11"/></svg>';
  function renderPvError(tab) {
    const err = tab && tab.error;
    const panel = $('#pv-error');
    if (!panel || !err) return;
    const card = panel.querySelector('.pve-card');
    const cat = PVE_ICONS[err.category] ? err.category : 'generic';
    if (card) card.dataset.cat = cat;
    const icon = $('#pve-icon');
    if (icon) icon.innerHTML = PVE_ICONS[cat] || PVE_ICONS.generic;
    const hostLabel = err.host || err.url || '';
    const map = {
      offline: ['pveOfflineTitle', 'pveOfflineDesc', 'pveOfflineTips'],
      dns: ['pveDnsTitle', 'pveDnsDesc', 'pveDnsTips'],
      invalid_url: ['pveInvalidTitle', 'pveInvalidDesc', 'pveInvalidTips'],
      proxy: ['pveProxyTitle', 'pveProxyDesc', 'pveProxyTips'],
      timeout: ['pveTimeoutTitle', 'pveTimeoutDesc', 'pveTimeoutTips'],
      refused: ['pveRefusedTitle', err.isLocal ? 'pveRefusedLocalDesc' : 'pveRefusedDesc', err.isLocal ? 'pveRefusedLocalTips' : 'pveRefusedTips'],
      ssl: ['pveSslTitle', 'pveSslDesc', 'pveSslTips'],
      https_upgrade_failed: ['pveHttpsFailTitle', 'pveHttpsFailDesc', 'pveHttpsFailTips'],
      safe_browsing: ['pveSbTitle', 'pveSbDesc', 'pveSbTips'],
      http: ['pveHttpTitle', 'pveHttpDesc', 'pveHttpTips'],
      not_found: ['pveNotFoundTitle', 'pveNotFoundDesc', 'pveNotFoundTips'],
      blocked: ['pveBlockedTitle', 'pveBlockedDesc', 'pveBlockedTips'],
      crashed: ['pveCrashedTitle', 'pveCrashedDesc', 'pveCrashedTips'],
      generic: ['pveGenericTitle', 'pveGenericDesc', 'pveGenericTips'],
    };
    const [titleKey, descKey, tipsKey] = map[cat] || map.generic;
    const fmt = (s) => String(s || '')
      .replace(/\{host\}/g, () => hostLabel)
      .replace(/\{url\}/g, () => err.url || '')
      .replace(/\{code\}/g, () => String(err.code != null ? err.code : ''));
    const titleEl = $('#pve-title');
    if (titleEl) titleEl.textContent = t(titleKey);
    const descEl = $('#pve-desc');
    if (descEl) descEl.textContent = fmt(t(descKey));
    const hostRow = $('#pve-host-row');
    const urlEl = $('#pve-url');
    const copyBtn = $('#pve-copy');
    if (hostRow && urlEl && copyBtn) {
      hostRow.hidden = !err.url;
      urlEl.textContent = err.url || '';
      urlEl.title = err.url || '';
      copyBtn.innerHTML = PVE_COPY_SVG;
      copyBtn.title = t('pveCopyUrl');
      copyBtn.onclick = () => {
        send({ cmd: 'copy', text: err.url || '' });
        copyBtn.textContent = t('pveCopied');
        if (pvErrorCopyTimer) clearTimeout(pvErrorCopyTimer);
        pvErrorCopyTimer = setTimeout(() => {
          pvErrorCopyTimer = 0;
          if (copyBtn) copyBtn.innerHTML = PVE_COPY_SVG;
        }, 1400);
      };
    }
    const tipsEl = $('#pve-tips');
    if (tipsEl) {
      tipsEl.textContent = '';
      const tips = t(tipsKey);
      if (Array.isArray(tips) && tips.length) {
        tipsEl.hidden = false;
        for (const line of tips) {
          tipsEl.appendChild(el('li', '', line));
        }
      } else {
        tipsEl.hidden = true;
      }
    }
    const retryBtn = $('#pve-retry');
    if (retryBtn) {
      retryBtn.textContent = t('pveRetry');
      retryBtn.disabled = false;
      retryBtn.onclick = () => send({ cmd: 'pv_reload' });
    }
    const proxyBtn = $('#pve-proxy');
    const showProxy = !err.isLocal && ['proxy', 'dns', 'timeout', 'refused', 'ssl', 'generic'].includes(cat);
    if (proxyBtn) {
      proxyBtn.hidden = !showProxy;
      if (showProxy) {
        const proxyOn = pvState.proxyOn !== false;
        proxyBtn.textContent = t(proxyOn ? 'pveProxyOffRetry' : 'pveProxyOnRetry');
        proxyBtn.classList.toggle('is-emphasized', cat === 'proxy');
        proxyBtn.disabled = !!pvErrorProxyTimer;
        if (pvErrorProxyTimer) proxyBtn.textContent = t('pveProxyRetrying');
        proxyBtn.onclick = () => {
          const targetTabId = tab.id;
          proxyBtn.disabled = true;
          proxyBtn.textContent = t('pveProxyRetrying');
          send({ cmd: 'pv_proxy_toggle' });
          if (pvErrorProxyTimer) clearTimeout(pvErrorProxyTimer);
          pvErrorProxyTimer = setTimeout(() => {
            pvErrorProxyTimer = 0;
            const cur = (pvState.tabs || []).find((x) => x.active);
            if (cur && cur.id === targetTabId && cur.error) {
              send({ cmd: 'pv_reload' });
            }
          }, 900);
        };
      }
    }
    const searchBtn = $('#pve-search');
    const searchQuery = err.host || err.url || '';
    const showSearch = !!searchQuery && ['dns', 'invalid_url', 'proxy'].includes(cat) && !err.isLocal;
    if (searchBtn) {
      searchBtn.hidden = !showSearch;
      if (showSearch) {
        searchBtn.textContent = t('pveSearch');
        searchBtn.onclick = () => send({ cmd: 'pv_error_search', query: searchQuery });
      }
    }
    const adblockBtn = $('#pve-adblock');
    const showAdblock = cat === 'blocked' && pvState.adblock !== false;
    if (adblockBtn) {
      adblockBtn.hidden = !showAdblock;
      if (showAdblock) {
        adblockBtn.textContent = t('pveDisableAdblockRetry');
        adblockBtn.onclick = () => {
          send({ cmd: 'pv_adblock_toggle' });
          send({ cmd: 'pv_reload' });
        };
      }
    }
    const backBtn = $('#pve-back');
    if (backBtn) {
      backBtn.hidden = !tab.can_back;
      backBtn.textContent = t('pveBack');
      backBtn.onclick = () => send({ cmd: 'pv_back' });
    }
    const ci = tab && tab.certIssue;
    const viewCertBtn = $('#pve-view-cert');
    const showViewCert = cat === 'ssl' && (!!ci || !!err.host);
    if (viewCertBtn) {
      viewCertBtn.hidden = !showViewCert;
      if (showViewCert) {
        viewCertBtn.textContent = t('pveViewCert');
        viewCertBtn.onclick = () => {
          const target = (ci && ci.host) || err.host || err.url || '';
          if (target) send({ cmd: 'pv_cert_fetch', id: ++pvCertReqSeq, target });
        };
      }
    }
    const unsafeRow = $('#pve-unsafe-row');
    const unsafeBtn = $('#pve-proceed-unsafe');
    const showUnsafe = (cat === 'ssl' && !!(ci && ci.overridable))
      || (cat === 'https_upgrade_failed' && !!err.fallbackHttpUrl)
      || cat === 'safe_browsing';
    if (unsafeRow && unsafeBtn) {
      unsafeRow.hidden = !showUnsafe;
      if (showUnsafe) {
        if (cat === 'https_upgrade_failed') {
          unsafeBtn.textContent = t('pveContinueHttp');
          unsafeBtn.onclick = () => send({ cmd: 'pv_https_allow_http', tabId: tab.id, url: err.fallbackHttpUrl });
        } else if (cat === 'safe_browsing') {
          unsafeBtn.textContent = t('pveSbProceed');
          unsafeBtn.onclick = () => send({ cmd: 'pv_safebrowsing_proceed', tabId: tab.id, url: err.url });
        } else {
          unsafeBtn.textContent = t('pveProceedUnsafe').replace('{host}', () => err.host || (ci && ci.host) || '');
          unsafeBtn.onclick = () => send({ cmd: 'pv_cert_proceed', tabId: tab.id });
        }
      }
    }
    const detailsSum = $('#pve-details-sum');
    if (detailsSum) detailsSum.textContent = t('pveDetails');
    const techEl = $('#pve-tech');
    if (techEl) {
      const domainNames = {
        0: 'NoErrorDomain',
        1: 'InternalErrorDomain',
        2: 'ConnectionErrorDomain',
        3: 'CertificateErrorDomain',
        4: 'HttpErrorDomain',
        5: 'FtpErrorDomain',
        6: 'DnsErrorDomain',
        7: 'HttpStatusCodeDomain',
        99: 'RenderProcess',
      };
      const lines = [];
      if (err.rawError) lines.push(`Error: ${err.rawError}`);
      lines.push(`Code: ${err.code != null ? err.code : 'unknown'}`);
      lines.push(`Domain: ${domainNames[err.domain] || err.domain}`);
      if (err.url) lines.push(`URL: ${err.url}`);
      techEl.textContent = lines.join('\n');
    }
  }
  /// Page zoom is what the browser shortcuts drive when the browser chrome or detached
  /// window has focus; elsewhere Ctrl+plus/minus/wheel still zooms the Hermes UI.
  function pageZoomTarget(e) {
    if (browserWin()) return true;
    if (!pvState.open) return false;
    const t = e && e.target;
    return !!(t && t.closest && t.closest('#pv-chrome, #pv-statusbar, #pv-files, #pv-git, #pv-bookmarks, #pv-history, #pv-creds, #pv-downloads, #pv-bsettings, #pv-about, #pv-error, #pv-tabsheet, #pv-suggest, #pv-sessions-pop, #pv-siteinfo-pop, #pv-cert-modal'));
  }
  let imgViewerShown = false;
  function wantPvOverlay() {
    // pvNewTabMode, pvErrorMode, and pvPanelMode are intentionally not listed: their tabs hide the page host via the `web` condition in sync_content (kind != "web", empty URL, or active error).
    return imgViewerShown || pvSheetOpen || pvSplitPickerOpen || pvSuggestShown || pvCtxOpen || pvHistOpen || pvCredsOpen || pvDlOpen || pvBsetOpen || pvAboutOpen || pvHibOpen || pvSessionsOpen || pvSiteInfoOpen || pvCertViewerOpen || (!browserWin() && !launcherBackdrop.hidden);
  }
  /// In the detached window the chrome is its own webview stacked over the page, so an open
  /// HTML popup/panel asks Rust to grow that webview to the full window height instead.
  function syncDetachedHeight() {
    if (!browserWin()) return;
    const full = wantPvOverlay() || pvNewTabMode || pvPanelMode || pvErrorMode;
    if (full === pvDetachedFull) return;
    pvDetachedFull = full;
    send({ cmd: 'pv_chrome_h', full });
  }
  function syncOverlay() {
    const want = wantPvOverlay();
    // Both windows report open HTML overlays; while undocked only the detached chrome window
    // does (the hidden chat window must not echo `over:false` from a state push).
    if ((browserWin() || !pvState.undocked) && want !== pvOverlaySent) {
      pvOverlaySent = want;
      send({ cmd: 'pv_overlay', over: want });
    }
    syncDetachedHeight();
  }
  function renderPvActiveTabPill(active) {
    const pill = $('#pv-tab-active');
    const favBox = $('#pv-tab-active-fav');
    const lbl = $('#pv-tab-active-label');
    if (!pill || !favBox || !lbl) return;
    pill.classList.toggle('on', !!pvSheetOpen);
    if (!active) {
      favBox.textContent = '';
      lbl.textContent = '';
      pill.title = t('tabsSheet');
      pill.classList.remove('has-ctx');
      pill.style.removeProperty('--ctx-color');
      return;
    }
    const label = pvTabLabel(active);
    lbl.textContent = label;
    favBox.textContent = '';
    const icon = pvTabIcon(active);
    while (icon.firstChild) favBox.appendChild(icon.firstChild);
    favBox.className = icon.className;
    const tc = !active.private && active.kind === 'web' && active.container > 0 ? pvContainer(active.container) : null;
    if (tc) {
      pill.classList.add('has-ctx');
      pill.style.setProperty('--ctx-color', pvCtxColor(tc));
      pill.title = tc.name + ' — ' + label;
    } else {
      pill.classList.remove('has-ctx');
      pill.style.removeProperty('--ctx-color');
      pill.title = label;
    }
  }
  function closeTabSheet() {
    if (!pvSheetOpen) return;
    pvSheetOpen = false;
    pvSheetAll = false;
    syncPvAllBtn();
    const sh = $('#pv-tabsheet');
    if (sh) sh.hidden = true;
    const tc = $('#pv-tabcount');
    if (tc) tc.classList.remove('on');
    const pa = $('#pv-tab-active');
    if (pa) pa.classList.remove('on');
    syncOverlay();
  }
  function syncPvAllBtn() {
    const b = $('#pv-all-btn');
    if (b) b.classList.toggle('on', pvSheetAll && pvSheetOpen);
  }
  function pvSheetCard(tab) {
    const card = el('div', 'pv-sheet-tab pv-thumb-card' + (tab.active ? ' active' : '') + (tab.private ? ' private' : ''));
    const url = tab.kind === 'web' && tab.url && tab.url !== 'about:blank' ? tab.url : '';
    const tc = !tab.private && tab.kind === 'web' && tab.container > 0 ? pvContainer(tab.container) : null;
    if (tc) {
      card.classList.add('has-ctx');
      card.style.setProperty('--ctx-color', pvCtxColor(tc));
    }
    card.title = url;
    card.dataset.bmUrl = url;
    const label = pvTabLabel(tab);
    const head = el('div', 'pv-sc-head');
    head.appendChild(pvTabIcon(tab));
    const title = el('div', 'pv-sheet-title', label);
    title.dir = 'auto';
    head.appendChild(title);
    const ab = makeTabAudioBtn(tab);
    if (ab) head.appendChild(ab);
    const close = el('button', 'pv-sheet-close', '×');
    close.type = 'button';
    close.title = t('closeTab');
    head.appendChild(close);
    const thumb = el('div', 'pv-bm-thumb');
    if (url && pvThumbs[url]) {
      thumb.style.backgroundImage = `url("${pvThumbs[url]}")`;
      thumb.classList.add('has-img');
    } else if (url) {
      send({ cmd: 'pv_thumb', url });
    }
    const internalUrl = pvInternalTabUrl(tab);
    const host = internalUrl || (url ? url.replace(/^https?:\/\//, '').replace(/\/$/, '') : (tab.kind === 'web' ? '' : t('newTab')));
    const fbChar = ((host || label || '?').replace(/^www\./, '').trim()[0] || '?').toUpperCase();
    thumb.appendChild(el('div', 'pv-sc-fallback', fbChar));
    const foot = el('div', 'pv-sc-foot');
    const sub = el('div', 'pv-sheet-url');
    if (tab.private) { sub.textContent = host ? t('privateTab') + ' · ' + host : t('privateTab'); sub.dir = 'ltr'; }
    else if (tc) {
      sub.append(el('span', 'pv-sheet-ctxname', tc.name));
      if (host) sub.append(document.createTextNode(' · ' + host));
      sub.dir = 'auto';
    } else { sub.textContent = host; sub.dir = 'ltr'; }
    foot.appendChild(sub);
    card.append(head, thumb, foot);
    card.onclick = () => { closeTabSheet(); send({ cmd: 'pv_select_tab', tab: tab.id }); };
    card.onauxclick = (e) => { if (e.button === 1) { e.preventDefault(); e.stopPropagation(); closePvTab(tab); } };
    card.oncontextmenu = (e) => pvTabMenu(e, tab);
    close.onclick = (e) => { e.stopPropagation(); closePvTab(tab); };
    return card;
  }
  function pvSheetSplitCard(a, b) {
    const card = el('div', 'pv-sheet-tab pv-thumb-card pv-sheet-card pv-sheet-split' + ((a.active || b.active) ? ' active' : ''));
    card.title = (a.url || '') + '  |  ' + (b.url || '');
    const mark = el('span', 'pv-sheet-split-mark');
    mark.innerHTML = SPLIT_ICON_SVG;
    card.appendChild(mark);
    for (const tab of [a, b]) {
      const row = el('button', 'pv-sheet-split-row' + (tab.active ? ' on' : ''));
      row.type = 'button';
      row.appendChild(pvTabIcon(tab));
      const label = el('span', 'pv-tab-label', pvTabLabel(tab));
      label.dir = 'auto';
      row.appendChild(label);
      const close = el('span', 'pv-sheet-split-close', '×');
      close.setAttribute('role', 'button');
      close.title = t('closeTab');
      close.onclick = (e) => { e.stopPropagation(); closePvTab(tab); };
      row.appendChild(close);
      row.onclick = () => { closeTabSheet(); send({ cmd: 'pv_select_tab', tab: tab.id }); };
      row.oncontextmenu = (e) => pvTabMenu(e, tab);
      card.appendChild(row);
    }
    return card;
  }
  function renderTabSheet() {
    const sessBar = $('#pv-sheet-sessions');
    const list = $('#pv-sheet-list');
    const footBar = $('#pv-sheet-foot');
    if (!list) return;
    list.textContent = '';
    const allSessions = pvSessions();
    const totalAllTabs = allSessions.reduce((a, s) => a + (Number(s.tabCount) || 0), 0);
    const allTabs = Array.isArray(pvState.allTabs) ? pvState.allTabs : null;
    const allView = pvSheetAll && !!allTabs;
    if (sessBar) {
      sessBar.textContent = '';
      if (allSessions.length > 1) {
        sessBar.hidden = false;
        const allChipOn = (pvSheetAll && !!allTabs) || !!pvState.allView;
        const allChip = el('button', 'pv-sheet-schip pv-sheet-schip-all' + (allChipOn ? ' active' : ''));
        allChip.type = 'button';
        allChip.append(el('span', '', t('sessionAll')),
          el('span', 'pv-sheet-scount', String(totalAllTabs)));
        allChip.onclick = () => {
          pvSheetAll = true;
          renderTabSheet();
        };
        sessBar.appendChild(allChip);
        for (const s of allSessions) {
          const chip = el('button', 'pv-sheet-schip' + (s.active && !allView ? ' active' : ''));
          chip.type = 'button';
          chip.style.setProperty('--sc', pvSessionHex(s));
          chip.append(
            el('i'),
            el('span', '', pvSessionLabel(s)),
            el('span', 'pv-sheet-scount', String(s.tabCount || 0)),
          );
          chip.onclick = () => {
            pvSheetAll = false;
            if (!s.active) send({ cmd: 'pv_session_switch', session: s.id });
            const narrow = !!($('#pv-chrome') && $('#pv-chrome').classList.contains('narrow'));
            if (!narrow) closeTabSheet();
            else if (s.active) renderTabSheet();
          };
          sessBar.appendChild(chip);
        }
      } else {
        sessBar.hidden = true;
      }
    }
    const tabs = pvState.tabs || [];
    if (allView) {
      $('#pv-sheet-count').textContent = String(totalAllTabs);
      for (const s of allSessions) {
        const sTabs = allTabs.filter((t) => t.session === s.id);
        if (!sTabs.length) continue;
        const head = el('div', 'pv-sheet-grp pv-sheet-sess-sec');
        head.style.setProperty('--grp', pvSessionHex(s));
        head.appendChild(el('i'));
        head.appendChild(el('span', 'n', pvSessionLabel(s)));
        head.appendChild(el('span', 'c', t('grpTabsCount').replace('{n}', String(sTabs.length))));
        list.appendChild(head);
        for (const tab of sTabs) list.appendChild(pvSheetCard(tab));
      }
    } else {
      $('#pv-sheet-count').textContent = String(tabs.length);
      for (const run of pvSplitRuns(pvGroupRuns(tabs, true))) {
        if (run.split) { list.appendChild(pvSheetSplitCard(run.split[0], run.split[1])); continue; }
        if (run.tab) { list.appendChild(pvSheetCard(run.tab)); continue; }
        const g = run.group;
        const head = el('div', 'pv-sheet-grp');
        head.style.setProperty('--grp', pvGrpColor(g.color));
        head.appendChild(el('i'));
        if (g.name) head.appendChild(el('span', 'n', g.name));
        head.appendChild(el('span', 'c', t('grpTabsCount').replace('{n}', String(run.tabs.length))));
        list.appendChild(head);
        for (const it of pvPairItems(run.tabs)) {
          if (it.split) list.appendChild(pvSheetSplitCard(it.split[0], it.split[1]));
          else list.appendChild(pvSheetCard(it.tab));
        }
      }
      const hibernated = pvState.hibernated || [];
      if (hibernated.length) {
        const sec = el('div', 'pv-sheet-sec');
        const total = pvState.hibTabs != null ? Number(pvState.hibTabs) || 0
          : hibernated.reduce((a, h) => a + (Number(h.tabs) || 0), 0);
        sec.append(el('span', '', t('hibGroups')),
          el('span', 'c', t('hibSummary').replace('{g}', String(hibernated.length)).replace('{t}', String(total))));
        list.appendChild(sec);
        for (const h of hibernated) list.appendChild(pvHibRow(h, { sheet: true, closeSheet: true }));
      }
    }
    if (footBar) {
      footBar.textContent = '';
      if (pvContainers().length) {
        footBar.hidden = false;
        const addChip = (c, none) => {
          const chip = el('button', 'pv-sheet-chip' + (none ? ' none' : ''));
          chip.type = 'button';
          const dot = el('i');
          if (!none) dot.style.background = pvCtxColor(c);
          chip.append(dot, document.createTextNode(none ? t('containerNone') : c.name));
          chip.onclick = () => {
            closeTabSheet();
            send({ cmd: 'pv_new_tab_in', container: none ? 0 : c.id });
            setTimeout(() => $('#pv-address').focus(), 60);
          };
          footBar.appendChild(chip);
        };
        addChip(null, true);
        for (const c of pvContainers()) addChip(c, false);
      } else {
        footBar.hidden = true;
      }
    }
    syncPvAllBtn();
  }
  // Tab-strip right-click menu + unified reopen-closed-tab stack (owned in Rust).
  let pvCtxOpen = false, pvHistOpen = false, pvDlOpen = false, pvSettingsMode = false, pvDownloadsMode = false, pvBookmarksMode = false, pvHistoryMode = false, pvBsetOpen = false, pvAboutOpen = false, pvHistReq = 0, pvHistData = null;
  let pvPopupSeq = 0, pvPopupActions = null;
  function openPvNativeMenu(rect, items, opts) {
    closePvCtx();
    closeSplitPicker();
    const seq = ++pvPopupSeq;
    const map = {};
    let idx = 0;
    const wireItems = [];
    for (const it of (items || [])) {
      if (!it) continue;
      if (it.sep) { wireItems.push({ sep: true }); continue; }
      if (it.header) { wireItems.push({ header: true, label: String(it.label || '') }); continue; }
      const id = 'i' + (idx++);
      if (typeof it.onClick === 'function') map[id] = it.onClick;
      const w = { id, label: String(it.label || ''), disabled: !!it.disabled };
      if (it.kbd) w.kbd = String(it.kbd);
      if (it.dot) w.dot = String(it.dot);
      wireItems.push(w);
    }
    pvPopupActions = { seq, map };
    const r = rect || { left: 0, top: 0, width: 1, height: 1 };
    const payload = {
      cmd: 'pv_popup_menu',
      id: seq,
      x: r.left,
      y: r.top,
      w: r.width || 1,
      h: r.height || 1,
      vw: window.innerWidth,
      vh: window.innerHeight,
      rtl: config.lang === 'fa',
      alignEnd: !!(opts && opts.alignEnd),
      items: wireItems,
    };
    const ev = opts && opts.ev;
    // On GTK3, popping up a GtkMenu while the right mouse button is still held down
    // lets the following button-release dismiss it immediately. Wait for release first.
    if (ev && (ev.buttons & 2)) {
      let sent = false, timer = 0;
      const cleanup = () => {
        if (timer) { clearTimeout(timer); timer = 0; }
        window.removeEventListener('mouseup', fire, true);
        window.removeEventListener('pointerup', fire, true);
        window.removeEventListener('blur', fire, true);
      };
      const fire = () => {
        if (sent) return;
        sent = true;
        cleanup();
        if (seq === pvPopupSeq) send(payload);
      };
      window.addEventListener('mouseup', fire, true);
      window.addEventListener('pointerup', fire, true);
      window.addEventListener('blur', fire, true);
      timer = setTimeout(fire, 600);
      return;
    }
    send(payload);
  }
  window.__pvPopupPick = (seq, itemId) => {
    if (!pvPopupActions || pvPopupActions.seq !== seq) return;
    const fn = pvPopupActions.map[itemId];
    pvPopupActions = null;
    if (typeof fn === 'function') fn();
  };
  function pvCtxCommonItems() {
    const bmLabel = (pvState.showBookmarksBar ? '✓ ' : '') + t('bookmarksBar');
    const sbLabel = (pvState.showStatusBar ? '✓ ' : '') + t('statusBar');
    return [
      { sep: true },
      { label: t('newWindow'), kbd: browserWin() ? 'Ctrl+N' : '', onClick: () => send({ cmd: 'pv_new_window' }) },
      { label: t(config.pvVertical ? 'vtabTurnOff' : 'vtabTurnOn'), kbd: 'Ctrl+Shift+,', onClick: () => send({ cmd: 'pv_set_config_key', key: 'pvVertical', value: !config.pvVertical }) },
      { label: t('reopenClosedTab'), kbd: 'Ctrl+Shift+T', disabled: !pvState.canReopen, onClick: () => reopenLastTab() },
      { label: bmLabel, onClick: () => send({ cmd: 'pv_bmbar_toggle' }) },
      { label: sbLabel, kbd: 'Ctrl+Shift+S', onClick: () => send({ cmd: 'pv_statusbar_toggle' }) },
      { label: t('browserSettings'), onClick: () => openBrowserSettings() },
      { label: t('aboutBrowser'), onClick: () => openBrowserAbout() },
    ];
  }
  const PV_HIST_PAGE = 50;
  // History panel state: query, loaded page + rows (infinite scroll), selection, bar mode.
  let pvHistQuery = '', pvHistPage = 0, pvHistItems = [], pvHistSel = new Set(), pvHistLoading = false, pvHistBar = '', phSearchTimer = 0;
  const closePvTab = (tab) => {
    send({ cmd: 'pv_close_tab', tab: tab.id });
  };
  function reopenLastTab() {
    send({ cmd: 'pv_reopen_tab' });
  }
  function closePvCtx() {
    const m = $('#pv-ctx');
    if (m) m.classList.remove('grp');
    if (!pvCtxOpen) return;
    pvCtxOpen = false;
    m.hidden = true;
    m.textContent = '';
    syncOverlay();
  }
  function closeAllPvPanels() {
    closeSplitPicker();
    closeSiteInfoPopover();
    closeCertViewer();
    closeHistoryPanel();
    closeCredsPanel();
    closeDownloadsPanel();
    closeBrowserSettings();
    closeBrowserAbout();
  }
  function pvMenuAdd(m, label, kbd, onClick, disabled) {
    const b = el('button', 'pv-ctx-item');
    b.appendChild(el('span', '', label));
    if (kbd) b.appendChild(el('span', 'pv-ctx-kbd', kbd));
    b.disabled = !!disabled;
    b.onclick = () => { closePvCtx(); onClick(); };
    m.appendChild(b);
  }
  function pvMenuSep(m) { m.appendChild(el('div', 'pv-ctx-sep')); }
  function openPvMainMenu(anchor) {
    const bmLabel = (pvState.showBookmarksBar ? '✓ ' : '') + t('bookmarksBar');
    const items = [
      { label: t('newTab'), kbd: 'Ctrl+T', onClick: () => $('#pv-newtab').click() },
      { label: t('newPrivateTab'), kbd: 'Ctrl+Shift+N', onClick: () => send({ cmd: 'pv_new_private_tab' }) },
      { label: t('newWindow'), kbd: browserWin() ? 'Ctrl+N' : '', onClick: () => send({ cmd: 'pv_new_window' }) },
      { label: t('reopenClosedTab'), kbd: 'Ctrl+Shift+T', disabled: !pvState.canReopen, onClick: () => reopenLastTab() },
      { label: t(config.pvVertical ? 'vtabTurnOff' : 'vtabTurnOn'), kbd: 'Ctrl+Shift+,', onClick: () => send({ cmd: 'pv_set_config_key', key: 'pvVertical', value: !config.pvVertical }) },
      { sep: true },
      { label: bmLabel, kbd: 'Ctrl+Shift+B', onClick: () => send({ cmd: 'pv_bmbar_toggle' }) },
      { label: (pvState.showStatusBar ? '✓ ' : '') + t('statusBar'), kbd: 'Ctrl+Shift+S', onClick: () => send({ cmd: 'pv_statusbar_toggle' }) },
      { label: t('bookmarksTitle'), kbd: 'Ctrl+Shift+O', onClick: () => send({ cmd: 'pv_bookmarks_tab' }) },
      { label: t('historyTitle'), kbd: 'Ctrl+H', onClick: () => openHistoryPanel() },
      { label: t('downloadsTitle'), kbd: 'Ctrl+J', onClick: () => send({ cmd: 'pv_downloads_tab' }) },
      { label: t('passwordsTitle'), onClick: () => openCredsPanel() },
      { sep: true },
      { label: t('findInPage'), kbd: 'Ctrl+F', onClick: () => send({ cmd: 'pv_find_open' }) },
      { label: t('readerMode') || 'Reader mode', kbd: 'Alt+R', onClick: () => send({ cmd: 'pv_reader_toggle' }) },
      { label: t('translatePage') || 'Translate page', onClick: () => send({ cmd: 'pv_translate_page', lang: config.translateLang || (config.lang === 'fa' ? 'fa' : 'en') }) },
      { label: t('printPage'), kbd: 'Ctrl+P', onClick: () => send({ cmd: 'pv_print' }) },
      { label: t('saveAsPdf'), onClick: () => send({ cmd: 'pv_save_pdf' }) },
      { label: t('takeScreenshot'), kbd: 'Ctrl+Shift+X', onClick: () => send({ cmd: 'pv_screenshot' }) },
      { label: t('installAsApp'), onClick: () => send({ cmd: 'pv_install_pwa' }) },
    ];
    items.push({ label: t('filesTab'), onClick: () => { pvFiles.root = ''; send({ cmd: 'pv_files_tab' }); } });
    const active = (pvState.tabs || []).find((x) => x.active && x.kind === 'web' && x.url && x.url !== 'about:blank');
    if (active) {
      const h = histHost(active.url);
      if (h) items.push({ label: t('clearSiteData'), onClick: () => send({ cmd: 'pv_clear_site_data', host: h }) });
    }
    items.push(
      { sep: true },
      { label: t('bsAppearance'), onClick: () => openBrowserSettings('appearance') },
      { label: t('sessionsTitle'), onClick: () => openBrowserSettings('sessions') },
      { label: t('containers'), onClick: () => openBrowserSettings('containers') },
      { label: t('browserSettings'), onClick: () => openBrowserSettings() },
      { label: t('aboutBrowser'), onClick: () => openBrowserAbout() },
    );
    if (anchor && anchor.blur) anchor.blur();
    openPvNativeMenu(anchor.getBoundingClientRect(), items, { alignEnd: true });
  }
  function pvCtxCommon(m) {
    pvMenuSep(m);
    pvMenuAdd(m, t('reopenClosedTab'), 'Ctrl+Shift+T', () => reopenLastTab(), !pvState.canReopen);
    const bmLabel = (pvState.showBookmarksBar ? '✓ ' : '') + t('bookmarksBar');
    pvMenuAdd(m, bmLabel, '', () => send({ cmd: 'pv_bmbar_toggle' }));
    const sbLabel = (pvState.showStatusBar ? '✓ ' : '') + t('statusBar');
    pvMenuAdd(m, sbLabel, 'Ctrl+Shift+S', () => send({ cmd: 'pv_statusbar_toggle' }));
    pvMenuAdd(m, t('browserSettings'), '', () => openBrowserSettings());
    pvMenuAdd(m, t('aboutBrowser'), '', () => openBrowserAbout());
  }
  function openPvCtx(x, y, ev) {
    openPvNativeMenu({ left: x, top: y, width: 1, height: 1 }, pvCtxCommonItems(), { ev });
  }
  function closeHistoryPanel() {
    if (!pvHistOpen) return;
    pvHistOpen = false;
    pvHistBar = '';
    clearTimeout(phSearchTimer);
    $('#pv-history').hidden = !pvHistoryMode;
    syncOverlay();
  }
  function loadHistoryPage(page) {
    pvHistPage = Math.max(0, page);
    pvHistLoading = true;
    send({ cmd: 'pv_history_page', id: ++pvHistReq, page: pvHistPage, limit: PV_HIST_PAGE, query: pvHistQuery });
  }
  function setHistoryView(mode, syncUrl = true) {
    const view = mode === 'clear' || mode === 'perms' ? mode : 'history';
    $('#ph-hist-nav').classList.toggle('on', view === 'history');
    $('#ph-clear-nav').classList.toggle('on', view === 'clear');
    $('#ph-perms-nav').classList.toggle('on', view === 'perms');
    $('#ph-searchwrap').hidden = view !== 'history';
    $('#ph-bar').hidden = view !== 'history' || !pvHistBar;
    $('#ph-list').hidden = view !== 'history';
    $('#ph-clear-view').hidden = view !== 'clear';
    $('#ph-perms-view').hidden = view !== 'perms';
    if (view === 'clear') {
      const active = (pvState.tabs || []).find((x) => x.active && x.kind === 'web' && x.url && x.url !== 'about:blank');
      const host = active ? histHost(active.url) : '';
      const box = $('#ph-clr-site-box');
      if (box) box.hidden = !host;
      if (host) $('#ph-clr-site-lbl').textContent = t('clearSiteLabel').replace('{host}', host);
      $('#ph-clr-status').textContent = '';
    } else if (view === 'perms') {
      send({ cmd: 'pv_perms_list' });
    } else if (syncUrl && !pvHistItems.length && !pvHistLoading) {
      loadHistoryPage(0);
    }
    if (syncUrl && pvHistoryMode) {
      const u = view === 'clear' ? 'hermes://history/clear' : (view === 'perms' ? 'hermes://history/permissions' : 'hermes://history');
      pvInternalUrlSeen = u;
      const addr = $('#pv-address');
      if (addr && document.activeElement !== addr) {
        addr.value = u;
        setAddressView(u);
      }
      send({ cmd: 'pv_set_internal_url', url: u });
    }
  }
  function openHistoryPanel(initialView) {
    closeAllPvPanels();
    send({ cmd: 'pv_history_tab', view: initialView || 'history' });
  }
  window.__pvHistoryPage = (id, data) => {
    if (id !== pvHistReq || !(pvHistOpen || pvHistoryMode)) return;
    pvHistLoading = false;
    data = data || { page: 0, total: 0, items: [] };
    pvHistItems = data.page > 0 ? pvHistItems.concat(data.items || []) : (data.items || []);
    pvHistData = data;
    renderHistoryPanel();
  };
  function updateHistoryBar() {
    const bar = $('#ph-bar');
    if (pvHistBar !== 'clear') pvHistBar = pvHistSel.size ? 'sel' : '';
    if (!pvHistBar) { bar.hidden = true; return; }
    bar.hidden = false;
    if (pvHistBar === 'clear') {
      $('#ph-bar-text').textContent = t('clearHistoryConfirm');
      $('#ph-bar-ok').textContent = t('clearHistory');
    } else {
      $('#ph-bar-text').textContent = t('selectedCount').replace('{n}', String(pvHistSel.size));
      $('#ph-bar-ok').textContent = t('removeFromHistory');
    }
  }
  // Delete selected / clear all: Rust answers the refreshed first page under the same request id.
  $('#ph-bar-ok').onclick = () => {
    const extra = { query: pvHistQuery, page: 0, limit: PV_HIST_PAGE };
    if (pvHistBar === 'clear') {
      pvHistBar = '';
      pvHistSel.clear();
      send(Object.assign({ cmd: 'pv_history_clear', id: ++pvHistReq }, extra));
    } else {
      const urls = [...pvHistSel];
      pvHistBar = '';
      pvHistSel.clear();
      send(Object.assign({ cmd: 'pv_history_delete', id: ++pvHistReq, urls }, extra));
    }
    pvHistPage = 0;
    pvHistLoading = true;
    updateHistoryBar();
  };
  $('#ph-bar-cancel').onclick = () => { pvHistBar = ''; pvHistSel.clear(); renderHistoryPanel(); };
  function deleteHistoryUrl(url) {
    pvHistSel.delete(url);
    pvHistPage = 0;
    pvHistLoading = true;
    send({ cmd: 'pv_history_delete', id: ++pvHistReq, urls: [url], query: pvHistQuery, page: 0, limit: PV_HIST_PAGE });
  }
  function openHistoryRowMenu(ev, e) {
    closePvCtx();
    closeSplitPicker();
    const m = $('#pv-ctx');
    m.textContent = '';
    const rm = el('button', 'pv-ctx-item', t('removeFromHistory'));
    rm.onclick = () => { closePvCtx(); deleteHistoryUrl(e.url); };
    m.appendChild(rm);
    m.hidden = false;
    pvCtxOpen = true;
    const r = m.getBoundingClientRect();
    m.style.left = Math.max(4, Math.min(ev.clientX, window.innerWidth - r.width - 4)) + 'px';
    m.style.top = Math.max(4, Math.min(ev.clientY, window.innerHeight - r.height - 4)) + 'px';
    syncOverlay();
  }
  function histHost(url) {
    return (url || '').replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').replace(/^www\./, '').split(/[/?#]/)[0];
  }
  function histDayLabel(d, dayFmt) {
    const now = new Date();
    const yest = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
    const day = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    const text = dayFmt ? dayFmt.format(d) : d.toDateString();
    if (day.getTime() === new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) {
      return t('today') + ' - ' + text;
    }
    if (day.getTime() === yest.getTime()) return t('yesterday') + ' - ' + text;
    return text;
  }
  function renderHistoryPanel() {
    const list = $('#ph-list');
    const items = pvHistItems;
    const total = (pvHistData && pvHistData.total) || 0;
    list.textContent = '';
    $('#ph-count').textContent = total ? String(total) : '';
    updateHistoryBar();
    if (!items.length) {
      if (pvHistLoading) return;
      list.appendChild(el('div', 'pb-empty', t(pvHistQuery ? 'historyNoResults' : 'historyEmpty')));
      return;
    }
    let dayFmt = null, timeFmt = null;
    try {
      const loc = lang === 'en' ? 'en-US' : 'fa-IR';
      dayFmt = new Intl.DateTimeFormat(loc, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
      timeFmt = new Intl.DateTimeFormat(loc, { hour: '2-digit', minute: '2-digit' });
    } catch (_) { /* no Intl: fall through to plain Date strings */ }
    let card = null, lastKey = '';
    for (const e of items) {
      const d = new Date((e.ts || 0) * 1000);
      const key = d.getFullYear() + '-' + d.getMonth() + '-' + d.getDate();
      if (key !== lastKey) {
        lastKey = key;
        card = el('div', 'ph-card');
        const head = el('div', 'ph-date', histDayLabel(d, dayFmt));
        head.dir = 'auto';
        card.appendChild(head);
        list.appendChild(card);
      }
      const picked = pvHistSel.has(e.url);
      const row = el('div', 'ph-row' + (picked ? ' selected' : ''));
      const cb = el('input', 'ph-check');
      cb.type = 'checkbox';
      cb.checked = picked;
      cb.title = t('selectPage');
      cb.onchange = () => {
        if (cb.checked) pvHistSel.add(e.url); else pvHistSel.delete(e.url);
        row.classList.toggle('selected', cb.checked);
        updateHistoryBar();
      };
      const time = el('span', 'ph-time', timeFmt ? timeFmt.format(d) : d.toTimeString().slice(0, 5));
      time.dir = 'ltr';
      const info = el('span', 'ph-info');
      const title = el('span', 'ph-title', e.title || e.url || '');
      title.dir = 'auto';
      const host = el('span', 'ph-host', histHost(e.url));
      host.dir = 'ltr';
      info.append(title, host);
      const menu = el('button', 'ph-menu', '⋮');
      menu.title = t('moreOptions');
      menu.onclick = (ev) => { ev.stopPropagation(); openHistoryRowMenu(ev, e); };
      row.title = e.url || '';
      row.append(cb, time, pvTabIcon({ kind: 'web', url: e.url || '', title: e.title || '', favicon: e.favicon || '' }), info, menu);
      row.onclick = (ev) => {
        if (ev.target === cb) return;
        closeHistoryPanel();
        send({ cmd: 'pv_navigate', url: e.url });
      };
      row.onauxclick = (ev) => {
        if (ev.button === 1 && ev.target !== cb) {
          ev.preventDefault();
          send({ cmd: 'pv_navigate', url: e.url, new_tab: true });
        }
      };
      card.appendChild(row);
    }
  }
  // Infinite scroll: append the next page when the list nears the bottom.
  $('#ph-list').addEventListener('scroll', () => {
    if (!(pvHistOpen || pvHistoryMode) || pvHistLoading || pvCtxOpen) return;
    const box = $('#ph-list');
    const total = (pvHistData && pvHistData.total) || 0;
    if (pvHistItems.length >= total) return;
    if (box.scrollTop + box.clientHeight >= box.scrollHeight - 160) loadHistoryPage(pvHistPage + 1);
  });
  // Search filters title + URL (server-side); the input reloads page 0 after a short pause.
  $('#ph-search').addEventListener('input', () => {
    clearTimeout(phSearchTimer);
    phSearchTimer = setTimeout(() => {
      pvHistQuery = ($('#ph-search').value || '').trim();
      pvHistItems = []; pvHistSel.clear(); pvHistPage = 0; pvHistBar = '';
      loadHistoryPage(0);
    }, 140);
  });
  $('#ph-hist-nav').onclick = () => setHistoryView('history');
  $('#ph-clear-nav').onclick = () => setHistoryView('clear');
  $('#ph-clear-btn').onclick = () => setHistoryView('clear');
  $('#ph-perms-nav').onclick = () => setHistoryView('perms');
  $('#ph-clr-run').onclick = () => {
    const rangeSecs = Number($('#ph-clear-range').value) || 0;
    const history = $('#ph-clr-hist').checked;
    const cookies = $('#ph-clr-cookies').checked;
    const cache = $('#ph-clr-cache').checked;
    if (!history && !cookies && !cache) return;
    send({ cmd: 'pv_clear_browsing_data', rangeSecs, history, cookies, cache });
  };
  $('#ph-clr-site-btn').onclick = () => {
    const active = (pvState.tabs || []).find((x) => x.active && x.kind === 'web' && x.url && x.url !== 'about:blank');
    const host = active ? histHost(active.url) : '';
    if (host) send({ cmd: 'pv_clear_site_data', host });
  };
  window.__pvDataCleared = () => {
    const st = $('#ph-clr-status');
    if (st) st.textContent = t('dataCleared');
    if (pvHistOpen || pvHistoryMode) { pvHistItems = []; pvHistSel.clear(); loadHistoryPage(0); }
  };
  window.__pvSiteCleared = (host) => {
    const msg = t('siteCleared').replace('{host}', host || '');
    const st = $('#ph-clr-status');
    if (st) st.textContent = msg;
    setStatus(msg);
  };
  let pvPermsCache = [];
  function renderPermsPage() {
    const box = $('#ph-perms-list');
    if (!box) return;
    box.textContent = '';
    const list = pvPermsCache || [];
    if (!list.length) {
      box.appendChild(el('div', 'pb-empty', t('permsEmpty')));
      return;
    }
    const qInput = $('#ph-perms-search');
    const q = (qInput ? qInput.value : '').trim().toLowerCase();
    const groups = new Map();
    for (const p of list) {
      const host = String(p.host || '');
      const kLabel = (permLabel(p.kind) || '').toLowerCase();
      if (q && !host.toLowerCase().includes(q) && !String(p.kind || '').toLowerCase().includes(q) && !kLabel.includes(q)) continue;
      if (!groups.has(host)) groups.set(host, []);
      groups.get(host).push(p);
    }
    if (!groups.size) {
      box.appendChild(el('div', 'pb-empty', t('permsNoMatch')));
      return;
    }
    for (const [host, items] of groups.entries()) {
      const card = el('div', 'perm-host-card');
      const head = el('div', 'perm-host-head');
        const hostEl = el('div', 'perm-host', host);
        hostEl.dir = 'ltr';
        head.appendChild(hostEl);
      const resetBtn = el('button', 'pd-act', t('permReset'));
      resetBtn.onclick = () => send({ cmd: 'pv_perms_reset_host', host });
      head.appendChild(resetBtn);
      card.appendChild(head);
      for (const p of items) {
        const row = el('div', 'perm-row');
        const info = el('div', 'perm-info');
        info.appendChild(el('div', 'perm-kind', permLabel(p.kind)));
        const sel = document.createElement('select');
        sel.className = 'perm-sel';
        for (const [val, lblKey] of [['allow', 'permAllow'], ['block', 'permDeny'], ['ask', 'permAsk']]) {
          const opt = document.createElement('option');
          opt.value = val;
          opt.textContent = t(lblKey);
          if ((val === 'allow' && p.allow) || (val === 'block' && !p.allow)) opt.selected = true;
          sel.appendChild(opt);
        }
        sel.onchange = () => {
          if (sel.value === 'ask') send({ cmd: 'pv_perm_delete', host: p.host, kind: p.kind });
          else send({ cmd: 'pv_perm_set', host: p.host, kind: p.kind, allow: sel.value === 'allow' });
        };
        const del = el('button', 'pd-act', '×');
        del.title = t('permReset');
        del.onclick = () => send({ cmd: 'pv_perm_delete', host: p.host, kind: p.kind });
        row.append(info, sel, del);
        card.appendChild(row);
      }
      box.appendChild(card);
    }
  }
  window.__pvPerms = (list) => {
    pvPermsCache = Array.isArray(list) ? list : [];
    renderPermsPage();
  };
  {
    const ps = $('#ph-perms-search');
    if (ps) ps.addEventListener('input', () => renderPermsPage());
  }
  // Side rail appears only when the panel is wide enough for a full Chrome-style page.
  { const panel = $('#pv-history');
    if (panel && window.ResizeObserver) {
      new ResizeObserver(() => panel.classList.toggle('wide', panel.clientWidth >= 620)).observe(panel);
    } }
  $('#pv-tabs-row').addEventListener('contextmenu', (e) => { e.preventDefault(); openPvCtx(e.clientX, e.clientY, e); });
  // Saved passwords panel: searchable list with reveal/copy, row menu and an add form.
  // Rust keeps the password out of pushed state; reveal and copy are explicit commands.
  let pvCredsOpen = false, pcQuery = '', pcReq = 0, pcPasswords = {}, pcCopies = {}, pcReveal = null, pcEditTarget = null;
  const EYE_SVG = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"><path d="M1.5 8s2.6-4.2 6.5-4.2S14.5 8 14.5 8s-2.6 4.2-6.5 4.2S1.5 8 1.5 8z"/><circle cx="8" cy="8" r="1.9"/></svg>';
  const EYE_OFF_SVG = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"><path d="M1.5 8s2.6-4.2 6.5-4.2S14.5 8 14.5 8s-2.6 4.2-6.5 4.2S1.5 8 1.5 8z"/><circle cx="8" cy="8" r="1.9"/><path d="M2.6 2.6l10.8 10.8"/></svg>';
  const COPY_SVG = '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"><rect x="5.2" y="5.2" width="8" height="8" rx="1.6"/><path d="M10.8 3.4H4.6c-.7 0-1.2.5-1.2 1.2v6.2"/></svg>';
  function closeCredsPanel() {
    if (!pvCredsOpen) return;
    pvCredsOpen = false;
    pcQuery = ''; pcPasswords = {}; pcReveal = null;
    $('#pv-creds').hidden = true;
    $('#pc-form').hidden = true;
    $('#pc-search').value = '';
    syncOverlay();
  }
  function openCredsPanel() {
    closeAllPvPanels();
    pvCredsOpen = true;
    pcPasswords = {}; pcQuery = '';
    $('#pc-search').value = '';
    $('#pc-form').hidden = true;
    renderCredsPanel();
    syncOverlay();
  }
  function pcKey(c) { return (c.host || '') + '\u0000' + (c.username || ''); }
  function pcCopy(c, field, btn) {
    const id = ++pcReq;
    pcCopies[id] = btn || null;
    send({ cmd: 'pv_cred_copy', id, host: c.host || '', username: c.username || '', field });
  }
  window.__pvCredCopied = (id, field) => {
    const btn = pcCopies[id];
    delete pcCopies[id];
    if (!btn) return;
    btn.classList.add('done');
    setTimeout(() => { if (btn.isConnected) btn.classList.remove('done'); }, 1200);
  };
  window.__pvCredPass = (id, password) => {
    if (!pcReveal || pcReveal.id !== id) return;
    pcPasswords[pcReveal.key] = password || '—';
    pcReveal = null;
    renderCredsPanel();
  };
  window.__pvCredAdded = (ok) => {
    if (!ok) return;
    $('#pc-form').hidden = true;
    $('#pc-f-host').value = ''; $('#pc-f-user').value = ''; $('#pc-f-pass').value = '';
    pcPasswords = {};
  };
  function openCredRowMenu(ev, c, copyBtn) {
    closePvCtx();
    closeSplitPicker();
    const m = $('#pv-ctx');
    m.textContent = '';
    const add = (label, fn, disabled) => {
      const b = el('button', 'pv-ctx-item', label);
      b.disabled = !!disabled;
      b.onclick = () => { closePvCtx(); fn(); };
      m.appendChild(b);
    };
    add(t('copyUsername'), () => pcCopy(c, 'username', copyBtn), !c.username);
    add(t('copyPassword'), () => pcCopy(c, 'password', copyBtn));
    add(t('editPassword'), () => {
      pcEditTarget = { host: c.host || '', username: c.username || '' };
      $('#pc-f-host').value = c.host || '';
      $('#pc-f-user').value = c.username || '';
      $('#pc-f-pass').value = '';
      $('#pc-form').hidden = false;
      $('#pc-f-pass').focus();
    });
    add(t('openSite'), () => {
      closeCredsPanel();
      send({ cmd: 'pv_navigate', url: 'https://' + (c.host || ''), new_tab: true });
    });
    add(t('deletePassword'), () => send({ cmd: 'pv_cred_delete', host: c.host || '', username: c.username || '' }));
    m.hidden = false;
    pvCtxOpen = true;
    const r = m.getBoundingClientRect();
    m.style.left = Math.max(4, Math.min(ev.clientX, window.innerWidth - r.width - 4)) + 'px';
    m.style.top = Math.max(4, Math.min(ev.clientY, window.innerHeight - r.height - 4)) + 'px';
    syncOverlay();
  }
  function renderCredsPanel() {
    const panel = $('#pv-creds');
    if (!panel) return;
    if (!pvCredsOpen) { panel.hidden = true; return; }
    panel.hidden = false;
    const vaultHint = $('#pc-vault-hint');
    if (vaultHint) vaultHint.hidden = !config.vaultEnabled;
    const list = $('#pc-list');
    list.textContent = '';
    const creds = pvState.creds || [];
    const q = pcQuery.trim().toLowerCase();
    const shown = q ? creds.filter((c) => ((c.host || '') + ' ' + (c.username || '')).toLowerCase().includes(q)) : creds;
    $('#pc-count').textContent = creds.length ? String(q ? shown.length + '/' + creds.length : creds.length) : '';
    if (!shown.length) {
      list.appendChild(el('div', 'pb-empty', t(creds.length ? 'passwordsNoResults' : 'savedPasswordsEmpty')));
      return;
    }
    const card = el('div', 'pc-card');
    for (const c of shown) {
      const key = pcKey(c);
      const row = el('div', 'pc-row');
      row.appendChild(pvTabIcon({ kind: 'web', url: 'https://' + (c.host || ''), title: c.host || '', favicon: c.favicon || '' }));
      const info = el('span', 'pc-info');
      const host = el('span', 'pc-host', c.host || '');
      host.dir = 'ltr';
      const user = el('span', 'pc-user', c.username || '—');
      user.dir = 'auto';
      info.append(host, user);
      const revealed = pcPasswords[key] != null;
      const pass = el('span', 'pc-pass' + (revealed ? ' shown' : ''), revealed ? pcPasswords[key] : '••••••••');
      pass.dir = 'ltr';
      const eye = el('button', 'pc-act' + (revealed ? ' on' : ''));
      eye.innerHTML = revealed ? EYE_OFF_SVG : EYE_SVG;
      eye.title = t(revealed ? 'hidePassword' : 'showPassword');
      eye.onclick = (e) => {
        e.stopPropagation();
        if (revealed) { delete pcPasswords[key]; renderCredsPanel(); return; }
        const id = ++pcReq;
        pcReveal = { id, key };
        send({ cmd: 'pv_cred_reveal', id, host: c.host || '', username: c.username || '' });
      };
      const copy = el('button', 'pc-act');
      copy.innerHTML = COPY_SVG;
      copy.title = t('copyPassword');
      copy.onclick = (e) => { e.stopPropagation(); pcCopy(c, 'password', copy); };
      const menu = el('button', 'pc-act');
      menu.textContent = '⋮';
      menu.title = t('moreOptions');
      menu.onclick = (e) => { e.stopPropagation(); openCredRowMenu(e, c, copy); };
      row.append(info, pass, eye, copy, menu);
      card.appendChild(row);
    }
    list.appendChild(card);
  }
  const menuBtn = $('#pv-menu-btn');
  if (menuBtn) menuBtn.onclick = () => openPvMainMenu(menuBtn);
  const readerBtn = $('#pv-reader-btn');
  if (readerBtn) readerBtn.onclick = () => send({ cmd: 'pv_reader_toggle' });
  const transBtn = $('#pv-translate-btn');
  if (transBtn) transBtn.onclick = () => send({ cmd: 'pv_translate_page', lang: config.translateLang || (config.lang === 'fa' ? 'fa' : 'en') });
  $('#pc-close').onclick = () => closeCredsPanel();
  $('#pc-search').oninput = () => { pcQuery = $('#pc-search').value || ''; renderCredsPanel(); };
  $('#pc-add-btn').onclick = () => {
    const f = $('#pc-form');
    pcEditTarget = null;
    $('#pc-f-host').value = ''; $('#pc-f-user').value = ''; $('#pc-f-pass').value = '';
    f.hidden = !f.hidden;
    if (!f.hidden) $('#pc-f-host').focus();
  };
  $('#pc-import-btn').onclick = () => send({ cmd: 'pv_cred_import_csv' });
  $('#pc-gen-btn').onclick = () => {
    const chars = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789!@#$%&*-_';
    const arr = new Uint32Array(18);
    crypto.getRandomValues(arr);
    let pw = '';
    for (let i = 0; i < arr.length; i++) pw += chars[arr[i] % chars.length];
    const inp = $('#pc-f-pass');
    inp.value = pw;
    inp.type = 'text';
  };
  $('#pc-f-cancel').onclick = () => { $('#pc-form').hidden = true; pcEditTarget = null; $('#pc-f-pass').type = 'password'; };
  $('#pc-f-save').onclick = () => {
    const host = ($('#pc-f-host').value || '').trim();
    const user = ($('#pc-f-user').value || '').trim();
    const password = $('#pc-f-pass').value || '';
    if (!host) return;
    if (pcEditTarget) {
      send({ cmd: 'pv_cred_edit', oldHost: pcEditTarget.host, oldUsername: pcEditTarget.username, host, username: user, password });
      $('#pc-form').hidden = true;
      pcEditTarget = null;
      pcPasswords = {};
      $('#pc-f-pass').type = 'password';
    } else {
      if (!password) return;
      send({ cmd: 'pv_cred_add', host, username: user, password });
      $('#pc-f-pass').type = 'password';
    }
  };
  $('#pc-form').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $('#pc-f-save').click(); } });
  // Wide mode: show the Chrome-style side rail (same breakpoint as the history page).
  { const panel = $('#pv-creds');
    if (panel && window.ResizeObserver) {
      new ResizeObserver(() => panel.classList.toggle('wide', panel.clientWidth >= 620)).observe(panel);
    } }
  $('#pv-credsave-yes').onclick = () => send({ cmd: 'pv_cred_save' });
  $('#pv-credsave-no').onclick = () => send({ cmd: 'pv_cred_dismiss' });
  $('#pv-vertical-btn').onclick = () => {
    send({ cmd: 'pv_set_config_key', key: 'pvVertical', value: !config.pvVertical });
  };
  {
    const strip = $('#pv-vtabs');
    if (strip) {
      strip.addEventListener('mouseenter', () => {
        if (vtabLeaveTimer) { clearTimeout(vtabLeaveTimer); vtabLeaveTimer = 0; }
        if (!config.pvVertical || !config.pvVtabCollapsed || config.pvVtabAutoExpand === false || pvVtabsHover) return;
        if (vtabEnterTimer) clearTimeout(vtabEnterTimer);
        vtabEnterTimer = setTimeout(() => { vtabEnterTimer = 0; setPvVtabsHover(true); }, 150);
      });
      strip.addEventListener('mouseleave', () => {
        if (vtabEnterTimer) { clearTimeout(vtabEnterTimer); vtabEnterTimer = 0; }
        if (!pvVtabsHover) return;
        if (vtabLeaveTimer) clearTimeout(vtabLeaveTimer);
        vtabLeaveTimer = setTimeout(() => {
          vtabLeaveTimer = 0;
          if (pvCtxOpen || pvSessionsOpen || (pvTabDrag && pvTabDrag.active)) return;
          setPvVtabsHover(false);
        }, 200);
      });
    }
    const pinBtn = $('#pv-vtabs-pin');
    if (pinBtn) pinBtn.onclick = () => {
      clearVtabHoverTimers();
      pvVtabsHover = false;
      send({ cmd: 'pv_set_config_key', key: 'pvVtabCollapsed', value: !config.pvVtabCollapsed });
    };
    const menuBtnV = $('#pv-vtabs-menu');
    if (menuBtnV) menuBtnV.onclick = () => {
      const autoOn = config.pvVtabAutoExpand !== false;
      const items = [
        { label: t('vtabTurnOff'), kbd: 'Ctrl+Shift+,', onClick: () => send({ cmd: 'pv_set_config_key', key: 'pvVertical', value: false }) },
        { label: t(config.pvVtabCollapsed ? 'vtabExpand' : 'vtabCollapse'), onClick: () => { clearVtabHoverTimers(); pvVtabsHover = false; send({ cmd: 'pv_set_config_key', key: 'pvVtabCollapsed', value: !config.pvVtabCollapsed }); } },
        { label: (autoOn ? '✓ ' : '') + t('vtabAutoExpand'), onClick: () => send({ cmd: 'pv_set_config_key', key: 'pvVtabAutoExpand', value: !autoOn }) },
        { sep: true },
        { label: t('newTab'), kbd: 'Ctrl+T', onClick: () => $('#pv-newtab').click() },
        { label: t('newPrivateTab'), kbd: 'Ctrl+Shift+N', onClick: () => send({ cmd: 'pv_new_private_tab' }) },
        { label: t('newWindow'), kbd: browserWin() ? 'Ctrl+N' : '', onClick: () => send({ cmd: 'pv_new_window' }) },
        { label: t('reopenClosedTab'), kbd: 'Ctrl+Shift+T', disabled: !pvState.canReopen, onClick: () => reopenLastTab() },
        { sep: true },
        { label: t('browserSettings'), onClick: () => openBrowserSettings() },
      ];
      if (menuBtnV.blur) menuBtnV.blur();
      openPvNativeMenu(menuBtnV.getBoundingClientRect(), items);
    };
    const vNewTab = $('#pv-vtabs-newtab');
    if (vNewTab) {
      vNewTab.onclick = () => $('#pv-newtab').click();
      vNewTab.oncontextmenu = (e) => {
        if ($('#pv-newtab').oncontextmenu) $('#pv-newtab').oncontextmenu(e);
      };
    }
    const vScroll = $('#pv-vtabs-scroll');
    if (vScroll) vScroll.addEventListener('dblclick', (e) => {
      if (e.target.closest('.pv-vtab, .pv-vgrp-head, button, .pv-hib-row')) return;
      $('#pv-newtab').click();
    });
    const vHead = $('#pv-vtabs-head');
    if (vHead) {
      vHead.addEventListener('mousedown', (e) => {
        if (!browserWin() || e.button !== 0 || e.target.closest('button')) return;
        e.preventDefault();
        if (window.getSelection) window.getSelection().removeAllRanges();
        send({ cmd: 'drag' });
      });
      vHead.addEventListener('dblclick', (e) => {
        if (!browserWin() || e.target.closest('button')) return;
        send({ cmd: 'win', action: 'max' });
      });
    }
    const vResizer = $('#pv-vtabs-resizer');
    if (vResizer) {
      let rz = null;
      vResizer.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 || !config.pvVertical || config.pvVtabCollapsed) return;
        e.preventDefault();
        e.stopPropagation();
        try { vResizer.setPointerCapture(e.pointerId); } catch (_) {}
        rz = { pointerId: e.pointerId, startX: e.clientX, startW: rawVtabW() };
        document.body.classList.add('pv-vtab-resizing');
      });
      vResizer.addEventListener('pointermove', (e) => {
        if (!rz || rz.pointerId !== e.pointerId) return;
        const z = browserWin() ? 1 : (Number(config.zoom) || 1);
        const fill = !!pvState.open && !!pvState.fill;
        const avail = (fill || browserWin()) ? window.innerWidth : (pvW / z - 14);
        const maxW = Math.max(PV_VTAB_MIN, Math.min(PV_VTAB_MAX, Math.round(avail - 180)));
        const nextW = Math.max(PV_VTAB_MIN, Math.min(maxW, Math.round(rz.startW + (e.clientX - rz.startX) * z)));
        if (nextW !== config.pvVtabWidth) {
          config.pvVtabWidth = nextW;
          applyPvWidth();
          send({ cmd: 'pv_vtab_width', width: nextW });
        }
      });
      const finishRz = (e) => {
        if (!rz || (e && rz.pointerId !== e.pointerId)) return;
        rz = null;
        document.body.classList.remove('pv-vtab-resizing');
        send({ cmd: 'pv_set_config_key', key: 'pvVtabWidth', value: rawVtabW() });
      };
      vResizer.addEventListener('pointerup', finishRz);
      vResizer.addEventListener('pointercancel', finishRz);
      vResizer.addEventListener('dblclick', (e) => {
        e.preventDefault();
        e.stopPropagation();
        config.pvVtabWidth = PV_VTAB_DEFAULT;
        applyPvWidth();
        send({ cmd: 'pv_set_config_key', key: 'pvVtabWidth', value: PV_VTAB_DEFAULT });
      });
    }
  }
  $('#pv-hib-btn').onclick = (e) => {
    e.stopPropagation();
    if (pvHibOpen) closeHibPopover(); else openHibPopover();
  };
  $('#pv-hib-all').onclick = () => {
    closeHibPopover();
    send({ cmd: 'pv_hibernate_all_groups' });
  };
  for (const sid of ['pv-session-btn', 'pv-vtabs-session', 'pv-vtabs-sess-mini']) {
    const sb = document.getElementById(sid);
    if (sb) sb.onclick = (e) => {
      e.stopPropagation();
      if (pvSessionsOpen) closeSessionsPopover();
      else openSessionsPopover(sb, false);
    };
  }
  const spNewBtn = $('#pv-sp-new-btn');
  if (spNewBtn) spNewBtn.onclick = (e) => {
    e.stopPropagation();
    pvSessionEditId = 0;
    pvSessionConfirmId = 0;
    pvSessionError = '';
    pvSessionNewOpen = true;
    pvSessionNewColor = pvSessionNextColor();
    renderSessionsPopover();
    const inp = $('#pv-sp-input');
    if (inp) { inp.value = ''; setTimeout(() => { try { inp.focus(); } catch (_) {} }, 10); }
    positionSessionsPopover(activeSessionAnchor());
  };
  const spCancel = $('#pv-sp-cancel');
  if (spCancel) spCancel.onclick = (e) => {
    e.stopPropagation();
    pvSessionNewOpen = false;
    pvSessionError = '';
    renderSessionsPopover();
  };
  const spSubmitCreate = () => {
    const inp = $('#pv-sp-input');
    const name = inp ? inp.value.trim() : '';
    send({ cmd: 'pv_session_create', name, color: pvSessionNewColor, switch: true, focus: true });
  };
  const spCreate = $('#pv-sp-create');
  if (spCreate) spCreate.onclick = (e) => { e.stopPropagation(); spSubmitCreate(); };
  const spInput = $('#pv-sp-input');
  if (spInput) spInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); spSubmitCreate(); }
    else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      pvSessionNewOpen = false;
      pvSessionError = '';
      renderSessionsPopover();
    }
  });
  document.addEventListener('pointerdown', (e) => {
    if (pvSplitPickerOpen && !pvSplitPickerIgnorePointer && !(e.target && e.target.closest && e.target.closest('#pv-split-picker'))) closeSplitPicker();
    if (pvCtxOpen && !e.target.closest('#pv-ctx, #pv-menu-btn')) closePvCtx();
    if (pvHibOpen && !e.target.closest('#pv-hib, #pv-hib-btn')) closeHibPopover();
    if (pvSessionsOpen && !e.target.closest('#pv-sessions-pop, #pv-session-btn, #pv-vtabs-session, #pv-vtabs-sess-mini, .pv-vdock-add, #pvs-tabs')) closeSessionsPopover();
    if (pvSiteInfoOpen && !e.target.closest('#pv-siteinfo-pop, #pv-siteinfo-btn, #pvs-sec')) closeSiteInfoPopover();
  }, true);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (pvCertViewerOpen) {
        e.preventDefault();
        closeCertViewer();
        return;
      }
      if (pvSiteInfoOpen) {
        e.preventDefault();
        closeSiteInfoPopover();
        return;
      }
      pvDragCancel();
      closeSplitPicker();
      closePvCtx();
      closeNtDrawer();
      closeAllPvPanels();
      closeHibPopover();
      closeSessionsPopover();
    }
  });
  $('#ph-close').onclick = () => {
    if (pvHistoryMode) {
      const active = (pvState.tabs || []).find((t) => t.active && t.kind === 'history');
      if (active) closePvTab(active);
    } else {
      closeHistoryPanel();
    }
  };
  const pbCloseBtn = $('#pb-close');
  if (pbCloseBtn) {
    pbCloseBtn.onclick = () => {
      if (pvBookmarksMode) {
        const active = (pvState.tabs || []).find((t) => t.active && t.kind === 'bookmarks');
        if (active) closePvTab(active);
      }
    };
  }
  // Browser Settings & UserScripts page
  let pvUserscripts = [], usEditId = '';
  let pbcEditId = 0, pbcConfirmId = 0, pbcColor = 'blue';
  let pbsSessEditId = 0, pbsSessConfirmId = 0, pbsSessColor = 'blue', pbsSessMoveTarget = 0;
  const PBS_TITLES = { general: 'bsGeneral', appearance: 'bsAppearance', dashboard: 'bsDashboard', reading: 'bsReading', privacy: 'bsPrivacy', certificates: 'bsCertificates', vault: 'bsVault', identity: 'bsIdentity', sessions: 'sessionsTitle', containers: 'containers', scripts: 'bsScripts', shortcuts: 'bsShortcuts' };
  // ---------- Identity & Location (browser settings pane) ----------
  const ID_UA_OS = {
    win11: { token: 'Windows NT 10.0; Win64; x64' },
    win10: { token: 'Windows NT 10.0; Win64; x64' },
    macos: { token: 'Macintosh; Intel Mac OS X 10_15_7' },
    linux: { token: 'X11; Linux x86_64' },
    android: { token: 'Linux; Android 14; Pixel 8' },
    ios: { token: 'iPhone; CPU iPhone OS 18_0 like Mac OS X' },
  };
  function identityUaFor(browser, os) {
    const osKey = ID_UA_OS[os] ? os : 'linux';
    const token = ID_UA_OS[osKey].token;
    const b = ['chrome', 'edge', 'firefox', 'safari'].includes(browser) ? browser : 'chrome';
    if (b === 'firefox') {
      if (osKey === 'android') return 'Mozilla/5.0 (Android 14; Mobile; rv:133.0) Gecko/133.0 Firefox/133.0';
      if (osKey === 'ios') return `Mozilla/5.0 (${token}) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/133.0 Mobile/15E148 Safari/605.1.15`;
      return `Mozilla/5.0 (${token}; rv:133.0) Gecko/20100101 Firefox/133.0`;
    }
    if (b === 'safari') {
      if (osKey === 'ios') return `Mozilla/5.0 (${token}) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1`;
      return `Mozilla/5.0 (${token}) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15`;
    }
    let ua;
    if (osKey === 'android') {
      ua = `Mozilla/5.0 (${token}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Mobile Safari/537.36`;
    } else if (osKey === 'ios') {
      ua = `Mozilla/5.0 (${token}) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/134.0.0.0 Mobile/15E148 Safari/604.1`;
    } else {
      ua = `Mozilla/5.0 (${token}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36`;
    }
    if (b === 'edge') ua += osKey === 'android' ? ' EdgA/134.0.0.0' : osKey === 'ios' ? ' EdgiOS/134.0.0.0' : ' Edg/134.0.0.0';
    return ua;
  }
  function identityFnv1a32(str) {
    let h = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h >>> 0;
  }
  function identityMacFor(seed, host) {
    const s = String(seed || '');
    const h = String(host || '').toLowerCase();
    const h1 = identityFnv1a32(s + ':' + h);
    const h2 = identityFnv1a32(s + ':2:' + h);
    const b = [
      (h1 >>> 24) & 0xff, (h1 >>> 16) & 0xff, (h1 >>> 8) & 0xff, h1 & 0xff,
      (h2 >>> 8) & 0xff, h2 & 0xff,
    ];
    b[0] = (b[0] & 0xfc) | 0x02;
    return b.map((x) => x.toString(16).toUpperCase().padStart(2, '0')).join(':');
  }
  function pvNormHost(host) {
    let s = String(host == null ? '' : host).trim().toLowerCase();
    if (s.startsWith('[')) {
      const end = s.indexOf(']');
      if (end > 0) s = s.slice(1, end);
    } else {
      const first = s.indexOf(':');
      if (first >= 0 && first === s.lastIndexOf(':')) {
        const port = s.slice(first + 1);
        if (port && /^\d+$/.test(port)) s = s.slice(0, first);
      }
    }
    while (s.length > 1 && s.endsWith('.')) s = s.slice(0, -1);
    return s;
  }
  function pvUrlHost(url) {
    try {
      return pvNormHost(new URL(String(url || '')).hostname);
    } catch (e) {
      return '';
    }
  }
  function rememberIdWebHost() {
    const tab = (pvState.tabs || []).find((t) => t.active);
    if (!tab || (tab.kind || 'web') !== 'web') return;
    const url = String(tab.url || '');
    if (!/^https?:/i.test(url)) return;
    const h = pvUrlHost(url);
    if (h) idLastWebHost = h;
  }
  function pvActiveWebHost() {
    const tab = (pvState.tabs || []).find((t) => t.active);
    if (!tab || (tab.kind || 'web') !== 'web') return '';
    const url = String(tab.url || '');
    if (!/^https?:/i.test(url)) return '';
    return pvUrlHost(url);
  }
  let idTzFilled = false;
  function identityPopulateTimezones() {
    const sel = $('#id-tz');
    if (!sel) return;
    if (!idTzFilled) {
      let zones = [];
      try {
        if (typeof Intl.supportedValuesOf === 'function') zones = Intl.supportedValuesOf('timeZone');
      } catch (e) {}
      if (!Array.isArray(zones) || !zones.length) {
        zones = ['UTC', 'Asia/Tehran', 'America/New_York', 'Europe/London', 'Asia/Tokyo', 'Asia/Dubai'];
      }
      zones = Array.from(new Set(zones)).sort((a, b) => String(a).localeCompare(String(b)));
      sel.textContent = '';
      const real = el('option', '', t('idTzReal'));
      real.value = '';
      sel.appendChild(real);
      for (const z of zones) {
        const o = el('option', '', z);
        o.value = z;
        sel.appendChild(o);
      }
      idTzFilled = true;
    }
    if (sel.options[0]) sel.options[0].textContent = t('idTzReal');
    const cur = config.idTz || '';
    if (cur && !Array.from(sel.options).some((o) => o.value === cur)) {
      const o = el('option', '', cur);
      o.value = cur;
      sel.appendChild(o);
    }
    sel.value = cur;
  }
  function identityMacDisplay() {
    if (!config.idEnabled || config.idMacEnabled === false) return '—';
    let host = pvActiveWebHost() || idLastWebHost;
    if (!host) {
      const tab = (pvState.tabs || []).find((t) => (t.kind || 'web') === 'web'
        && /^https?:/i.test(String(t.url || '')));
      if (tab) host = pvUrlHost(tab.url);
    }
    if (!host) return '—';
    if (!config.idMacSeed) {
      try {
        const bytes = new Uint8Array(8);
        crypto.getRandomValues(bytes);
        config.idMacSeed = Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
        saveConfig();
      } catch (e) {
        return '—';
      }
    }
    return identityMacFor(config.idMacSeed, host);
  }
  let vaultStatusData = null;
  let vaultSyncStatusData = null;
  let vaultPollTimer = 0;
  function vaultErrText(err) {
    if (!err) return '';
    if (typeof err === 'string') return err;
    if (err.code === 'VAULT_NOT_RUNNING') return t('vaultErrDown');
    if (err.code === 'VAULT_LOCKED') return t('vaultErrLocked');
    if (err.code === 'BRIDGE_MISSING') return t('vaultErrMissing');
    if (err.code === 'NOTE_UNAVAILABLE') return lang === 'fa' ? 'این نسخهٔ گاوصندوق این قابلیت را ندارد.' : 'This version of Secure Vault does not support this feature.';
    if (err.text) return err.text;
    if (err.message) return err.message;
    if (err.code) return err.code;
    return String(err);
  }
  function renderVaultStatus(st) {
    vaultStatusData = st && typeof st === 'object' ? st : { state: 'off' };
    const box = $('#pbs-vault-status');
    if (box) {
      const state = String(vaultStatusData.state || 'off');
      const map = {
        ok: ['vaultStatusOk', '--dot-on'],
        locked: ['vaultStatusLocked', '--dot-ask'],
        down: ['vaultStatusDown', '--dot-err'],
        bridge_missing: ['vaultStatusMissing', '--dot-err'],
        off: ['vaultStatusOff', '--dot-idle'],
      };
      const info = map[state] || map.down;
      const txt = box.querySelector('.vault-status-text');
      const dot = box.querySelector('.statdot');
      if (txt) txt.textContent = t(info[0]);
      if (dot) dot.style.background = 'var(' + info[1] + ')';
    }
    const portEl = $('#pbs-vault-port');
    if (portEl) {
      const port = Number(vaultStatusData.port);
      portEl.textContent = port > 0 ? '127.0.0.1:' + port + ' (' + t('vaultPortAuto') + ')' : '—';
    }
    if (typeof vaultStatusData.notesAvailable === 'boolean') {
      window.__vaultNotesAvailable = !!vaultStatusData.notesAvailable;
    }
  }
  function vaultPaneActive() {
    const pane = $('#pbs-pane-vault');
    return !!(pane && !pane.hidden);
  }
  function renderVaultSyncStatus(st) {
    vaultSyncStatusData = st && typeof st === 'object' ? st : { state: 'off' };
    const node = $('#pbs-sync-last');
    if (!node) return;
    const state = String(vaultSyncStatusData.state || 'off');
    if (state === 'off') { node.textContent = '—'; return; }
    if (vaultSyncStatusData.running) { node.textContent = t('vaultSyncRunning'); return; }
    if (state === 'locked') { node.textContent = t('vaultSyncLocked'); return; }
    if (state === 'down') { node.textContent = t('vaultSyncDown'); return; }
    if (state === 'bridge_missing') { node.textContent = t('vaultSyncMissing'); return; }
    const last = Number(vaultSyncStatusData.last) || 0;
    if (last > 0) {
      const sent = vaultSyncStatusData.sent && typeof vaultSyncStatusData.sent === 'object' ? vaultSyncStatusData.sent : {};
      const mins = Math.max(0, Math.floor((Date.now() - last) / 60000));
      let ago;
      if (mins < 60) ago = t('vaultSyncAgoMin', { n: mins });
      else if (mins < 1440) ago = t('vaultSyncAgoHour', { n: Math.floor(mins / 60) });
      else ago = t('vaultSyncAgoDay', { n: Math.floor(mins / 1440) });
      const summary = t('vaultSyncSummary', {
        b: Number(sent.bookmarks) || 0,
        h: Number(sent.history) || 0,
        c: Number(sent.chats) || 0,
      });
      const pulled = vaultSyncStatusData.pulled && typeof vaultSyncStatusData.pulled === 'object' ? vaultSyncStatusData.pulled : {};
      const pb = Number(pulled.bookmarks) || 0;
      const ph = Number(pulled.history) || 0;
      const pc = Number(pulled.chats) || 0;
      const parts = [ago, summary];
      if (pb > 0 || ph > 0 || pc > 0) {
        parts.push(t('vaultSyncPulledSummary', { b: pb, h: ph, c: pc }));
      }
      node.textContent = parts.join(' · ');
    } else {
      node.textContent = t('vaultSyncNever');
    }
  }
  function refreshVaultStatusNow() {
    if (!vaultPaneActive()) return;
    if (!config.vaultEnabled && !config.vaultNotes) {
      renderVaultStatus({ state: 'off', port: null, notesAvailable: false });
    } else {
      send({ cmd: 'vault_status' });
    }
    if (!config.vaultSyncBrowser && !config.vaultSyncChats) {
      renderVaultSyncStatus({
        state: 'off', running: false, last: 0,
        sent: { bookmarks: 0, history: 0, chats: 0 }, error: '',
      });
    } else {
      send({ cmd: 'vault_sync_status' });
    }
  }
  function stopVaultStatusPolling() {
    if (vaultPollTimer) { clearInterval(vaultPollTimer); vaultPollTimer = 0; }
  }
  function startVaultStatusPolling() {
    if (vaultPollTimer) return;
    vaultPollTimer = setInterval(() => {
      if (!vaultPaneActive()) { stopVaultStatusPolling(); return; }
      refreshVaultStatusNow();
    }, 5000);
  }
  window.__vaultStatus = (st) => {
    renderVaultStatus(st);
  };
  window.__vaultSyncStatus = (st) => {
    renderVaultSyncStatus(st);
  };
  const DEFAULT_CUSTOM_SEARCH_ENGINES = [
    { name: 'GitHub', keyword: 'gh', url: 'https://github.com/search?q=%s' },
    { name: 'YouTube', keyword: 'yt', url: 'https://www.youtube.com/results?search_query=%s' },
    { name: 'Wikipedia', keyword: 'wiki', url: 'https://en.wikipedia.org/wiki/Special:Search?search=%s' },
  ];
  function getCustomSearchEngines() {
    return Array.isArray(config.customSearchEngines) ? config.customSearchEngines : DEFAULT_CUSTOM_SEARCH_ENGINES.slice();
  }
  function renderCustomSearchEngines() {
    const list = $('#pbs-cse-list');
    const sel = $('#pbs-search');
    const engines = getCustomSearchEngines();
    if (sel) {
      [...sel.querySelectorAll('option[data-custom]')].forEach((o) => o.remove());
      for (const eng of engines) {
        if (!eng || !eng.keyword || !eng.url) continue;
        const opt = document.createElement('option');
        opt.value = 'custom:' + eng.keyword;
        opt.textContent = (eng.name || eng.keyword) + ' (' + eng.keyword + ')';
        opt.dataset.custom = '1';
        sel.appendChild(opt);
      }
      sel.value = config.searchEngine || 'google';
    }
    if (!list) return;
    list.innerHTML = '';
    engines.forEach((eng, idx) => {
      const row = el('div', 'pbs-cse-row');
      const nameEl = el('span', '', eng.name || eng.keyword);
      const kwEl = el('span', 'pbs-cse-kw', eng.keyword);
      const urlEl = el('span', 'pbs-cse-url', eng.url);
      const del = el('button', 'pb-btn', '×');
      del.type = 'button';
      del.onclick = () => {
        const next = getCustomSearchEngines().filter((_, i) => i !== idx);
        config.customSearchEngines = next;
        send({ cmd: 'pv_set_config_key', key: 'customSearchEngines', value: next });
        renderCustomSearchEngines();
      };
      row.appendChild(nameEl);
      row.appendChild(kwEl);
      row.appendChild(urlEl);
      row.appendChild(del);
      list.appendChild(row);
    });
  }
  function syncBrowserSettingsControls() {
    const s = $('#pbs-search');
    if (s) s.value = config.searchEngine || 'google';
    const ms = $('#pbs-mem-saver');
    if (ms) ms.checked = config.memorySaver !== false;
    const mm = $('#pbs-mem-minutes');
    if (mm) mm.value = String(config.memorySaverMinutes || 30);
    const me = $('#pbs-mem-exclude');
    if (me) me.value = config.memorySaverExclude || '';
    renderCustomSearchEngines();
    const ss = $('#pbs-session');
    if (ss) ss.checked = config.savedSession !== false;
    const bm = $('#pbs-bmbar');
    if (bm) bm.checked = !!pvState.showBookmarksBar;
    const sb = $('#pbs-statusbar');
    if (sb) sb.checked = !!pvState.showStatusBar;
    const spd = $('#pbs-splitdrag');
    if (spd) spd.checked = config.pvSplitDrag !== false;
    const vt = $('#pbs-vertical');
    if (vt) vt.checked = !!config.pvVertical;
    const vae = $('#pbs-vtab-autoexpand');
    if (vae) vae.checked = config.pvVtabAutoExpand !== false;
    const aps = $('#pbs-auto-proj-session');
    if (aps) aps.checked = config.pvAutoProjectSession !== false;
    const pf = $('#pbs-persian-font');
    if (pf) pf.checked = !!pvState.webPersianFont;
    const fd = $('#pbs-force-dark');
    if (fd) fd.checked = !!pvState.webForceDark;
    const afChk = $('#pbs-form-autofill');
    if (afChk) afChk.checked = config.formAutofill !== false;
    send({ cmd: 'pv_autofill_list' });
    const tl = $('#pbs-translate-lang');
    if (tl) tl.value = config.translateLang || '';
    const ab = $('#pbs-adblock');
    if (ab) ab.checked = pvState.adblock !== false;
    const bp = $('#pbs-block-popups');
    if (bp) bp.checked = config.blockPopups !== false;
    const ba = $('#pbs-block-autoplay');
    if (ba) ba.checked = config.blockAutoplay !== false;
    send({ cmd: 'pv_default_browser_status' });
    const hf = $('#pbs-https-first');
    if (hf) hf.checked = config.httpsFirst !== false;
    const b3p = $('#pbs-block-3p-cookies');
    if (b3p) b3p.checked = config.blockThirdPartyCookies !== false;
    const wr = $('#pbs-webrtc-protect');
    if (wr) wr.checked = config.webrtcProtect !== false;
    const sbChk = $('#pbs-safebrowsing');
    if (sbChk) sbChk.checked = config.safeBrowsing !== false;
    const doh = $('#pbs-doh-mode');
    if (doh) doh.value = config.dohMode || 'off';
    const dohRow = $('#pbs-doh-custom-row');
    if (dohRow) dohRow.hidden = (config.dohMode || 'off') !== 'custom';
    const dohCustom = $('#pbs-doh-custom');
    if (dohCustom) dohCustom.value = config.dohCustomUrl || '';
    const dla = $('#pbs-dl-ask');
    if (dla) dla.checked = !!config.downloadAskWhere;
    const spc = $('#pbs-spellcheck');
    if (spc) spc.checked = config.spellCheck !== false;
    const dld = $('#pbs-dl-dir');
    if (dld) dld.textContent = config.downloadDir || '~/Downloads';
    const abc = $('#pbs-ab-custom');
    if (abc) abc.value = config.adblockCustomRules || '';
    const ve = $('#pbs-vault-enabled');
    if (ve) ve.checked = !!config.vaultEnabled;
    const vn = $('#pbs-vault-notes');
    if (vn) vn.checked = !!config.vaultNotes;
    const vsb = $('#pbs-sync-browser');
    if (vsb) vsb.checked = !!config.vaultSyncBrowser;
    const vsc = $('#pbs-sync-chats');
    if (vsc) vsc.checked = !!config.vaultSyncChats;
    const vsi = $('#pbs-sync-interval');
    if (vsi) {
      const iv = Number(config.vaultSyncInterval);
      vsi.value = [15, 30, 60, 180, 360, 720, 1440].includes(iv) ? String(iv) : '30';
    }
    const vst = $('#pbs-sync-trigger');
    if (vst) vst.checked = config.vaultSyncTrigger !== false;
    const vsth = $('#pbs-sync-thinking');
    if (vsth) vsth.checked = !!config.vaultSyncThinking;
    const pcVaultHint = $('#pc-vault-hint');
    if (pcVaultHint) pcVaultHint.hidden = !config.vaultEnabled;
    identityPopulateTimezones();
    const idEn = $('#id-enabled');
    if (idEn) idEn.checked = !!config.idEnabled;
    const idScope = $('#id-scope-only');
    if (idScope) idScope.checked = config.idScope !== 'all';
    const idLat = $('#id-lat');
    if (idLat) idLat.value = config.idLat || '';
    const idLon = $('#id-lon');
    if (idLon) idLon.value = config.idLon || '';
    const idBr = $('#id-browser');
    if (idBr) idBr.value = config.idBrowser || 'chrome';
    const idOs = $('#id-os');
    if (idOs) idOs.value = config.idOs || 'linux';
    const idMacEn = $('#id-mac-enabled');
    if (idMacEn) idMacEn.checked = config.idMacEnabled !== false;
    const idUa = $('#id-ua-preview');
    if (idUa) idUa.textContent = identityUaFor(config.idBrowser || 'chrome', config.idOs || 'linux');
    const idMac = $('#id-mac-val');
    if (idMac) idMac.textContent = identityMacDisplay();
  }
  function setBrowserSettingsTab(name, syncUrl = true) {
    const sec = PV_SETTINGS_SECTIONS.has(name) ? name : 'general';
    document.querySelectorAll('#pbs-rail [data-pbs]').forEach((b) => b.classList.toggle('on', b.dataset.pbs === sec));
    document.querySelectorAll('.pbs-pane').forEach((p) => { p.hidden = p.id !== 'pbs-pane-' + sec; });
    const h = $('#pbs-heading');
    if (h) h.textContent = t(PBS_TITLES[sec] || 'bsGeneral');
    syncBrowserSettingsControls();
    if (sec === 'scripts') send({ cmd: 'pv_userscripts_list' });
    if (sec === 'certificates') {
      send({ cmd: 'pv_cert_manager_list' });
      if (cmActiveTab === 'system' && !cmSystemCasLoaded) send({ cmd: 'pv_cert_system_cas' });
    }
    if (sec === 'sessions') renderSessionsSettingsPane();
    if (sec === 'containers') renderContainersPane();
    if (sec === 'appearance') renderBrowserAppearanceControls();
    if (sec === 'dashboard') {
      syncDashboardSettingsPane();
      send({ cmd: 'pv_dash_status' });
    }
    if (sec === 'vault') {
      startVaultStatusPolling();
      refreshVaultStatusNow();
    } else {
      stopVaultStatusPolling();
    }
    if (syncUrl && pvSettingsMode) {
      const u = sec === 'general' ? 'hermes://settings' : 'hermes://settings/' + sec;
      pvInternalUrlSeen = u;
      const addr = $('#pv-address');
      if (addr && document.activeElement !== addr) {
        addr.value = u;
        setAddressView(u);
      }
      send({ cmd: 'pv_set_internal_url', url: u });
    }
  }
  function closeBrowserSettings() {
    if (!pvBsetOpen) return;
    pvBsetOpen = false;
    stopVaultStatusPolling();
    $('#pv-bsettings').hidden = !pvSettingsMode;
    $('#us-form').hidden = true;
    const pcf = $('#pbc-form'), pce = $('#pbc-f-err');
    if (pcf) pcf.hidden = true;
    if (pce) pce.hidden = true;
    pbcEditId = 0;
    pbcConfirmId = 0;
    const sf = $('#pbs-sess-form'), se = $('#pbs-sess-f-err');
    if (sf) sf.hidden = true;
    if (se) se.hidden = true;
    pbsSessEditId = 0;
    pbsSessConfirmId = 0;
    syncOverlay();
  }
  function syncPbsSessSwatches() {
    document.querySelectorAll('#pbs-sess-f-colors .pbc-sw').forEach((sw) => {
      sw.classList.toggle('on', sw.dataset.color === pbsSessColor);
    });
  }
  function renderSessionsSettingsPane() {
    const listBox = $('#pbs-sess-list');
    if (!listBox) return;
    listBox.textContent = '';
    const list = pvSessions();
    for (const s of list) {
      const isDef = pvSessionIsDefault(s, list);
      const sLabel = pvSessionLabel(s);
      const contentCount = pvSessionContentCount(s);
      const row = el('div', 'pbc-row');
      const dot = el('div', 'pbc-dot');
      dot.style.background = pvSessionHex(s);
      if (pbsSessConfirmId === s.id && !isDef) {
        const targets = pvSessionMoveTargets(s.id, list);
        const delBox = el('div', 'pbc-confirm pbs-sess-delbox');
        delBox.appendChild(el('div', 'pbs-sess-warn', t('sessionDeleteWarn').replace('{name}', () => sLabel).replace('{n}', String(contentCount))));
        let sel = null;
        if (targets.length) {
          const mvRow = el('div', 'pbs-sess-move-row');
          mvRow.appendChild(el('span', '', t('sessionMoveToLabel')));
          sel = el('select', 'pbs-sess-move-sel');
          const pickedTarget = targets.some((tg) => tg.id === pbsSessMoveTarget) ? pbsSessMoveTarget : targets[0].id;
          for (const tg of targets) {
            const opt = document.createElement('option');
            opt.value = String(tg.id);
            opt.textContent = pvSessionLabel(tg);
            if (tg.id === pickedTarget) opt.selected = true;
            sel.appendChild(opt);
          }
          sel.onchange = () => { pbsSessMoveTarget = Number(sel.value) || 0; };
          mvRow.appendChild(sel);
          delBox.appendChild(mvRow);
        }
        const acts = el('div', 'pbs-sess-del-acts');
        if (sel) {
          const mvBtn = el('button', 'pb-btn pb-btn-accent', t('sessionMoveAndDelete'));
          mvBtn.type = 'button';
          mvBtn.dataset.act = 'move-delete';
          mvBtn.onclick = () => {
            const moveTo = Number(sel.value) || 0;
            pbsSessConfirmId = 0;
            send({ cmd: 'pv_session_delete', session: s.id, moveTo });
            renderSessionsSettingsPane();
          };
          acts.appendChild(mvBtn);
        }
        const forceBtn = el('button', 'pb-btn pbc-del', t('sessionDeleteCloseTabs'));
        forceBtn.type = 'button';
        forceBtn.dataset.act = 'force-delete';
        forceBtn.onclick = () => {
          pbsSessConfirmId = 0;
          send({ cmd: 'pv_session_delete', session: s.id });
          renderSessionsSettingsPane();
        };
        const cancelBtn = el('button', 'pb-btn', t('cancel'));
        cancelBtn.type = 'button';
        cancelBtn.onclick = () => { pbsSessConfirmId = 0; renderSessionsSettingsPane(); };
        acts.append(forceBtn, cancelBtn);
        delBox.appendChild(acts);
        row.append(dot, delBox);
        listBox.appendChild(row);
        continue;
      }
      const meta = el('div', 'pbc-meta');
      const titleRow = el('div', 'pbs-sess-title');
      titleRow.appendChild(el('span', 'pbc-name', sLabel));
      if (isDef) titleRow.appendChild(el('span', 'pbs-sess-badge', t('sessionDefaultBadge')));
      if (s.active) titleRow.appendChild(el('span', 'pbs-sess-badge active', t('sessionActiveBadge')));
      if (s.projectId) titleRow.appendChild(el('span', 'pbs-sess-badge', t('sessionProjectLink')));
      meta.appendChild(titleRow);
      meta.appendChild(el('div', 'pbc-sub', t('grpTabsCount').replace('{n}', String(s.tabCount || 0))));
      row.append(dot, meta);
      if (!s.active) {
        const sw = el('button', 'pb-btn', t('sessionSwitchBtn'));
        sw.type = 'button';
        sw.onclick = () => send({ cmd: 'pv_session_switch', session: s.id });
        row.appendChild(sw);
      }
      const editBtn = el('button', 'pb-btn', t('containerEdit'));
      editBtn.type = 'button';
      editBtn.dataset.act = 'edit';
      editBtn.onclick = () => {
        pbsSessEditId = s.id;
        pbsSessColor = s.color || 'blue';
        pbsSessConfirmId = 0;
        renderSessionsSettingsPane();
        const input = $('#pbs-sess-f-name');
        if (input) input.value = s.name || '';
        const title = $('#pbs-sess-form-title');
        if (title) title.textContent = t('sessionEdit');
        const err = $('#pbs-sess-f-err');
        if (err) err.hidden = true;
        const form = $('#pbs-sess-form');
        if (form) form.hidden = false;
        syncPbsSessSwatches();
        if (input) input.focus();
      };
      row.appendChild(editBtn);
      if (!isDef) {
        const delBtn = el('button', 'pb-btn pbc-del', t('containerDelete'));
        delBtn.type = 'button';
        delBtn.dataset.act = 'delete';
        delBtn.onclick = () => {
          if (contentCount === 0) {
            pbsSessConfirmId = 0;
            send({ cmd: 'pv_session_delete', session: s.id });
            return;
          }
          const targets = pvSessionMoveTargets(s.id, list);
          pbsSessConfirmId = s.id;
          pbsSessMoveTarget = (targets[0] && targets[0].id) || 0;
          renderSessionsSettingsPane();
        };
        row.appendChild(delBtn);
      }
      listBox.appendChild(row);
    }
    syncPbsSessSwatches();
  }
  function syncPbcSwatches() {
    document.querySelectorAll('#pbc-f-colors .pbc-sw').forEach((sw) => {
      sw.classList.toggle('on', sw.dataset.color === pbcColor);
    });
  }
  function renderContainersPane() {
    const list = $('#pbc-list');
    if (!list) return;
    list.textContent = '';
    const cs = pvContainers();
    if (!cs.length) {
      list.appendChild(el('div', 'pb-empty', t('containerEmpty')));
    } else {
      for (const c of cs) {
        const row = el('div', 'pbc-row');
        const dot = el('div', 'pbc-dot');
        dot.style.background = pvCtxColor(c);
        const meta = el('div', 'pbc-meta');
        meta.appendChild(el('div', 'pbc-name', c.name));
        const n = (pvState.tabs || []).filter((tab) => tab.kind === 'web' && !tab.private && tab.container === c.id).length;
        if (n > 0) meta.appendChild(el('div', 'pbc-sub', t('containerTabsCount').replace('{n}', n)));
        row.append(dot, meta);
        if (pbcConfirmId === c.id) {
          const cf = el('div', 'pbc-confirm');
          cf.appendChild(el('span', '', t('containerDeleteConfirm').replace('{name}', () => c.name)));
          const del = el('button', 'pb-btn pbc-del', t('containerDelete'));
          del.onclick = () => { send({ cmd: 'pv_container_delete', id: c.id }); pbcConfirmId = 0; };
          const cancel = el('button', 'pb-btn', t('cancel'));
          cancel.onclick = () => { pbcConfirmId = 0; renderContainersPane(); };
          cf.append(del, cancel);
          row.appendChild(cf);
        } else {
          const ren = el('button', 'pb-btn', t('containerEdit'));
          ren.onclick = () => {
            pbcEditId = c.id;
            pbcColor = c.color;
            pbcConfirmId = 0;
            renderContainersPane();
            const input = $('#pbc-f-name');
            input.value = c.name;
            const title = $('#pbc-form-title');
            if (title) title.textContent = t(pbcEditId ? 'containerEdit' : 'containerNew');
            const err = $('#pbc-f-err');
            if (err) err.hidden = true;
            $('#pbc-form').hidden = false;
            syncPbcSwatches();
            input.focus();
          };
          const del = el('button', 'pb-btn pbc-del', t('containerDelete'));
          del.onclick = () => { pbcConfirmId = c.id; renderContainersPane(); };
          row.append(ren, del);
        }
        list.appendChild(row);
      }
    }
    syncPbcSwatches();
  }
  function openBrowserSettings(tab) {
    closeAllPvPanels();
    send({ cmd: 'pv_settings_tab', section: tab || 'general' });
  }
  function renderUserscripts() {
    const box = $('#us-list');
    if (!box) return;
    box.textContent = '';
    if (!pvUserscripts.length) {
      box.appendChild(el('div', 'pbs-note', t('usEmpty')));
      return;
    }
    for (const item of pvUserscripts) {
      const row = el('div', 'us-item');
      const chk = document.createElement('input');
      chk.type = 'checkbox';
      chk.checked = item.enabled !== false;
      chk.onchange = () => send({ cmd: 'pv_userscript_toggle', id: item.id, enabled: chk.checked });
      const meta = el('div', 'us-meta');
      const ttl = el('div', 'us-title');
      ttl.appendChild(el('span', 'us-kind', item.kind === 'js' ? 'JS' : 'CSS'));
      ttl.appendChild(el('span', '', item.name || ''));
      meta.append(ttl, el('div', 'us-match', item.match || '*'));
      const edit = el('button', 'pb-btn', t('editBookmark') || 'Edit');
      edit.onclick = () => {
        usEditId = item.id || '';
        $('#us-f-name').value = item.name || '';
        $('#us-f-kind').value = item.kind === 'js' ? 'js' : 'css';
        $('#us-f-match').value = item.match || '*';
        $('#us-f-code').value = item.code || '';
        $('#us-form').hidden = false;
        $('#us-f-name').focus();
      };
      const del = el('button', 'pb-btn', '×');
      del.onclick = () => send({ cmd: 'pv_userscript_delete', id: item.id });
      row.append(chk, meta, edit, del);
      box.appendChild(row);
    }
  }
  window.__pvUserscriptsData = (list) => {
    pvUserscripts = Array.isArray(list) ? list : [];
    renderUserscripts();
  };
  document.querySelectorAll('#pbs-rail [data-pbs]').forEach((b) => {
    b.onclick = () => setBrowserSettingsTab(b.dataset.pbs);
  });
  $('#pbs-close').onclick = () => {
    if (pvSettingsMode) {
      const active = (pvState.tabs || []).find((t) => t.active && t.kind === 'settings');
      if (active) closePvTab(active);
    } else {
      closeBrowserSettings();
    }
  };
  {
    const colors = $('#pbc-f-colors');
    if (colors) {
      for (const name of Object.keys(PV_CONTAINER_COLORS)) {
        const sw = el('span', 'pbc-sw');
        sw.style.setProperty('--sw', PV_CONTAINER_COLORS[name]);
        sw.dataset.color = name;
        sw.onclick = () => { pbcColor = name; syncPbcSwatches(); };
        colors.appendChild(sw);
      }
    }
    syncPbcSwatches();
  }
  {
    const colors = $('#pbs-sess-f-colors');
    if (colors) {
      for (const name of PV_SESSION_COLORS) {
        const sw = el('span', 'pbc-sw');
        sw.style.setProperty('--sw', PV_CONTAINER_COLORS[name]);
        sw.dataset.color = name;
        sw.onclick = () => { pbsSessColor = name; syncPbsSessSwatches(); };
        colors.appendChild(sw);
      }
    }
    syncPbsSessSwatches();
  }
  const pbsSessNew = $('#pbs-sess-new');
  if (pbsSessNew) pbsSessNew.onclick = () => {
    pbsSessEditId = 0;
    pbsSessColor = pvSessionNextColor();
    const inp = $('#pbs-sess-f-name');
    if (inp) inp.value = '';
    const title = $('#pbs-sess-form-title');
    if (title) title.textContent = t('sessionAdd');
    const err = $('#pbs-sess-f-err');
    if (err) err.hidden = true;
    const form = $('#pbs-sess-form');
    if (form) form.hidden = false;
    syncPbsSessSwatches();
    if (inp) inp.focus();
  };
  const pbsSessSave = () => {
    const inp = $('#pbs-sess-f-name');
    const name = inp ? inp.value.trim() : '';
    if (pbsSessEditId > 0) {
      send({ cmd: 'pv_session_update', session: pbsSessEditId, name, color: pbsSessColor });
    } else {
      send({ cmd: 'pv_session_create', name, color: pbsSessColor, switch: false, focus: false });
    }
  };
  const pbsSessSaveBtn = $('#pbs-sess-f-save');
  if (pbsSessSaveBtn) pbsSessSaveBtn.onclick = pbsSessSave;
  const pbsSessCancelBtn = $('#pbs-sess-f-cancel');
  if (pbsSessCancelBtn) pbsSessCancelBtn.onclick = () => {
    const form = $('#pbs-sess-form'), err = $('#pbs-sess-f-err');
    if (form) form.hidden = true;
    if (err) err.hidden = true;
    pbsSessEditId = 0;
  };
  const pbsSessNameInp = $('#pbs-sess-f-name');
  if (pbsSessNameInp) pbsSessNameInp.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); pbsSessSave(); }
    else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      const form = $('#pbs-sess-form'), err = $('#pbs-sess-f-err');
      if (form) form.hidden = true;
      if (err) err.hidden = true;
      pbsSessEditId = 0;
    }
  });
  $('#pbc-new').onclick = () => {
    pbcEditId = 0;
    pbcColor = 'blue';
    $('#pbc-f-name').value = '';
    const title = $('#pbc-form-title');
    if (title) title.textContent = t(pbcEditId ? 'containerEdit' : 'containerNew');
    const err = $('#pbc-f-err');
    if (err) err.hidden = true;
    $('#pbc-form').hidden = false;
    syncPbcSwatches();
    $('#pbc-f-name').focus();
  };
  $('#pbc-f-save').onclick = () => {
    send({ cmd: 'pv_container_save', id: pbcEditId, name: $('#pbc-f-name').value, color: pbcColor });
  };
  $('#pbc-f-cancel').onclick = () => {
    $('#pbc-form').hidden = true;
    $('#pbc-f-err').hidden = true;
  };
  window.__pvContainerSaved = (res) => {
    if (!res) return;
    const form = $('#pbc-form'), err = $('#pbc-f-err');
    if (res.ok) {
      form.hidden = true;
      err.hidden = true;
    } else {
      const known = ['empty', 'duplicate', 'too_long', 'too_many'];
      err.textContent = known.includes(res.error) ? t('containerErr_' + res.error) : t('containerErr_default');
      err.hidden = false;
    }
  };
  $('#pbs-search').onchange = (e) => send({ cmd: 'pv_set_config_key', key: 'searchEngine', value: e.target.value });
  $('#pbs-session').onchange = (e) => send({ cmd: 'pv_set_config_key', key: 'savedSession', value: e.target.checked });
  $('#pbs-bmbar').onchange = (e) => send({ cmd: 'pv_set_config_key', key: 'showBookmarksBar', value: e.target.checked });
  const pbsSb = $('#pbs-statusbar');
  if (pbsSb) pbsSb.onchange = (e) => send({ cmd: 'pv_set_config_key', key: 'showStatusBar', value: e.target.checked });
  const pbsSplitDrag = $('#pbs-splitdrag');
  if (pbsSplitDrag) pbsSplitDrag.onchange = (e) => send({ cmd: 'pv_set_config_key', key: 'pvSplitDrag', value: e.target.checked });
  $('#pbs-vertical').onchange = (e) => send({ cmd: 'pv_set_config_key', key: 'pvVertical', value: e.target.checked });
  $('#pbs-vtab-autoexpand').onchange = (e) => send({ cmd: 'pv_set_config_key', key: 'pvVtabAutoExpand', value: e.target.checked });
  const apsEl = $('#pbs-auto-proj-session');
  if (apsEl) apsEl.onchange = (e) => send({ cmd: 'pv_set_config_key', key: 'pvAutoProjectSession', value: e.target.checked });
  $('#pbs-persian-font').onchange = (e) => send({ cmd: 'pv_set_config_key', key: 'webPersianFont', value: e.target.checked });
  $('#pbs-force-dark').onchange = (e) => send({ cmd: 'pv_set_config_key', key: 'webForceDark', value: e.target.checked });
  const tlEl = $('#pbs-translate-lang');
  if (tlEl) tlEl.onchange = (e) => send({ cmd: 'pv_set_config_key', key: 'translateLang', value: e.target.value });
  const afChkEl = $('#pbs-form-autofill');
  if (afChkEl) afChkEl.onchange = (e) => send({ cmd: 'pv_set_config_key', key: 'formAutofill', value: e.target.checked });
  let afEditId = 0;
  const renderAutofillProfiles = (items) => {
    const box = $('#pbs-af-list');
    if (!box) return;
    box.innerHTML = '';
    for (const p of (items || [])) {
      const row = el('div', 'pbs-row');
      row.style.cssText = 'padding:4px 0;gap:8px;';
      const lbl = el('span', 'pbs-note', `${p.label || p.fullName || p.email || 'Profile'} — ${[p.fullName, p.email, p.city].filter(Boolean).join(' · ')}`);
      const acts = el('div', '');
      acts.style.cssText = 'display:flex;gap:4px;';
      const ed = el('button', 'pb-btn', t('edit') || 'Edit');
      ed.type = 'button';
      ed.onclick = () => {
        afEditId = p.id || 0;
        const f = $('#pbs-af-form'); if (f) f.hidden = false;
        const set = (s, v) => { const x = $(s); if (x) x.value = v || ''; };
        set('#pbs-af-label', p.label); set('#pbs-af-name', p.fullName); set('#pbs-af-email', p.email);
        set('#pbs-af-phone', p.phone); set('#pbs-af-org', p.organization); set('#pbs-af-street', p.street);
        set('#pbs-af-city', p.city); set('#pbs-af-postal', p.postalCode); set('#pbs-af-country', p.country);
      };
      const del = el('button', 'pb-btn', '×');
      del.type = 'button';
      del.onclick = () => send({ cmd: 'pv_autofill_delete', id: p.id });
      acts.appendChild(ed); acts.appendChild(del);
      row.appendChild(lbl); row.appendChild(acts);
      box.appendChild(row);
    }
  };
  window.__pvAutofillData = renderAutofillProfiles;
  const afAddBtn = $('#pbs-af-add');
  if (afAddBtn) afAddBtn.onclick = () => {
    afEditId = 0;
    ['#pbs-af-label','#pbs-af-name','#pbs-af-email','#pbs-af-phone','#pbs-af-org','#pbs-af-street','#pbs-af-city','#pbs-af-postal','#pbs-af-country'].forEach((s) => { const x = $(s); if (x) x.value = ''; });
    const f = $('#pbs-af-form'); if (f) f.hidden = false;
  };
  const afCancelBtn = $('#pbs-af-cancel');
  if (afCancelBtn) afCancelBtn.onclick = () => { const f = $('#pbs-af-form'); if (f) f.hidden = true; };
  const afSaveBtn = $('#pbs-af-save');
  if (afSaveBtn) afSaveBtn.onclick = () => {
    const val = (s) => (($(s) && $(s).value) || '').trim();
    send({
      cmd: 'pv_autofill_save',
      profile: {
        id: afEditId,
        label: val('#pbs-af-label'),
        fullName: val('#pbs-af-name'),
        email: val('#pbs-af-email'),
        phone: val('#pbs-af-phone'),
        organization: val('#pbs-af-org'),
        street: val('#pbs-af-street'),
        city: val('#pbs-af-city'),
        postalCode: val('#pbs-af-postal'),
        country: val('#pbs-af-country'),
      },
    });
    const f = $('#pbs-af-form'); if (f) f.hidden = true;
  };
  $('#pbs-adblock').onchange = (e) => send({ cmd: 'pv_set_config_key', key: 'adBlock', value: e.target.checked });
  const bpEl = $('#pbs-block-popups');
  if (bpEl) bpEl.onchange = (e) => send({ cmd: 'pv_set_config_key', key: 'blockPopups', value: e.target.checked });
  const baEl = $('#pbs-block-autoplay');
  if (baEl) baEl.onchange = (e) => send({ cmd: 'pv_set_config_key', key: 'blockAutoplay', value: e.target.checked });
  const hfEl = $('#pbs-https-first');
  if (hfEl) hfEl.onchange = (e) => send({ cmd: 'pv_set_config_key', key: 'httpsFirst', value: e.target.checked });
  const b3pEl = $('#pbs-block-3p-cookies');
  if (b3pEl) b3pEl.onchange = (e) => send({ cmd: 'pv_set_config_key', key: 'blockThirdPartyCookies', value: e.target.checked });
  const wrEl = $('#pbs-webrtc-protect');
  if (wrEl) wrEl.onchange = (e) => send({ cmd: 'pv_set_config_key', key: 'webrtcProtect', value: e.target.checked });
  const sbEl = $('#pbs-safebrowsing');
  if (sbEl) sbEl.onchange = (e) => send({ cmd: 'pv_set_config_key', key: 'safeBrowsing', value: e.target.checked });
  const sbUpdEl = $('#pbs-sb-update');
  if (sbUpdEl) sbUpdEl.onclick = () => {
    const st = $('#pbs-sb-status');
    if (st) st.textContent = t('adblockUpdating') || 'Updating…';
    send({ cmd: 'pv_safebrowsing_update' });
  };
  window.__pvSafeBrowsingUpdated = (res) => {
    const st = $('#pbs-sb-status');
    if (st && res) {
      st.textContent = res.ok
        ? `Updated: ${res.count || 0} threat hosts`
        : `Update failed (${res.count || 0} cached)`;
    }
  };
  const dohEl = $('#pbs-doh-mode');
  if (dohEl) dohEl.onchange = (e) => {
    const v = e.target.value || 'off';
    const row = $('#pbs-doh-custom-row');
    if (row) row.hidden = v !== 'custom';
    send({ cmd: 'pv_set_config_key', key: 'dohMode', value: v });
  };
  const dohCustomEl = $('#pbs-doh-custom');
  if (dohCustomEl) dohCustomEl.onchange = (e) => send({ cmd: 'pv_set_config_key', key: 'dohCustomUrl', value: e.target.value.trim() });
  const dlaEl = $('#pbs-dl-ask');
  if (dlaEl) dlaEl.onchange = (e) => send({ cmd: 'pv_set_config_key', key: 'downloadAskWhere', value: e.target.checked });
  const spcEl = $('#pbs-spellcheck');
  if (spcEl) spcEl.onchange = (e) => send({ cmd: 'pv_set_config_key', key: 'spellCheck', value: e.target.checked });
  const msEl = $('#pbs-mem-saver');
  if (msEl) msEl.onchange = (e) => send({ cmd: 'pv_set_config_key', key: 'memorySaver', value: e.target.checked });
  const mmEl = $('#pbs-mem-minutes');
  if (mmEl) mmEl.onchange = (e) => send({ cmd: 'pv_set_config_key', key: 'memorySaverMinutes', value: Number(e.target.value) || 30 });
  const meEl = $('#pbs-mem-exclude');
  if (meEl) meEl.onchange = (e) => send({ cmd: 'pv_set_config_key', key: 'memorySaverExclude', value: e.target.value });
  const cseAddEl = $('#pbs-cse-add');
  if (cseAddEl) cseAddEl.onclick = () => {
    const name = ($('#pbs-cse-name')?.value || '').trim();
    const kw = ($('#pbs-cse-kw')?.value || '').trim().toLowerCase().replace(/^@+/, '');
    const url = ($('#pbs-cse-url')?.value || '').trim();
    if (!kw || !url || !/^https?:\/\//i.test(url)) return;
    const next = getCustomSearchEngines().filter((x) => (x.keyword || '').toLowerCase() !== kw);
    next.push({ name: name || kw, keyword: kw, url });
    config.customSearchEngines = next;
    send({ cmd: 'pv_set_config_key', key: 'customSearchEngines', value: next });
    if ($('#pbs-cse-name')) $('#pbs-cse-name').value = '';
    if ($('#pbs-cse-kw')) $('#pbs-cse-kw').value = '';
    if ($('#pbs-cse-url')) $('#pbs-cse-url').value = '';
    renderCustomSearchEngines();
  };
  const dlPickEl = $('#pbs-dl-pick');
  if (dlPickEl) dlPickEl.onclick = () => send({ cmd: 'pv_download_pick_dir' });
  const defBrBtn = $('#pbs-default-browser-btn');
  if (defBrBtn) defBrBtn.onclick = () => send({ cmd: 'pv_set_default_browser' });
  const migLoadBtn = $('#pbs-mig-load');
  if (migLoadBtn) migLoadBtn.onclick = () => send({ cmd: 'pv_bookmark_import_sources' });
  const migRunBtn = $('#pbs-mig-run');
  if (migRunBtn) migRunBtn.onclick = () => {
    const sel = $('#pbs-mig-source');
    if (!sel || !sel.value) return;
    const st = $('#pbs-mig-status');
    if (st) st.textContent = t('adblockUpdating') || 'Importing…';
    send({
      cmd: 'pv_migration_import',
      sourceId: sel.value,
      bookmarks: !!($('#pbs-mig-bm') && $('#pbs-mig-bm').checked),
      history: !!($('#pbs-mig-hist') && $('#pbs-mig-hist').checked),
    });
  };
  window.__pvMigrationDone = (res) => {
    const st = $('#pbs-mig-status');
    if (st && res) st.textContent = res.message || '';
  };
  const origImportSources = window.__pvBookmarkImportSources;
  window.__pvBookmarkImportSources = (sources) => {
    if (typeof origImportSources === 'function') origImportSources(sources);
    const box = $('#pbs-mig-box');
    const sel = $('#pbs-mig-source');
    const list = Array.isArray(sources) ? sources : [];
    if (sel) {
      sel.innerHTML = '';
      for (const s of list) {
        const opt = document.createElement('option');
        opt.value = s.id || '';
        opt.textContent = s.label || s.id || '';
        sel.appendChild(opt);
      }
    }
    if (box) box.hidden = list.length === 0;
    const st = $('#pbs-mig-status');
    if (st && list.length === 0) st.textContent = 'No Chrome/Firefox profiles found.';
  };
  const mediaBtn = $('#pv-media-btn');
  const mediaPop = $('#pv-media-pop');
  function syncMediaHub() {
    if (!mediaBtn) return;
    const tabs = (pvState.tabs || []).filter((t) => t.kind === 'web' && (t.audio || t.muted));
    mediaBtn.hidden = tabs.length === 0;
    if (mediaPop && !mediaPop.hidden) {
      mediaPop.innerHTML = '';
      if (!tabs.length) { mediaPop.hidden = true; return; }
      for (const tab of tabs) {
        const row = el('div', 'pv-media-row');
        const title = el('span', 'pv-media-title', tab.title || tab.url || 'Tab');
        title.onclick = () => { send({ cmd: 'pv_select_tab', tab: tab.id }); mediaPop.hidden = true; };
        const playBtn = el('button', 'pb-btn', '⏯');
        playBtn.type = 'button';
        playBtn.title = 'Play / Pause';
        playBtn.onclick = () => send({ cmd: 'pv_media_toggle', tab: tab.id });
        const muteBtn = el('button', 'pb-btn', tab.muted ? '🔇' : '🔊');
        muteBtn.type = 'button';
        muteBtn.title = tab.muted ? 'Unmute' : 'Mute';
        muteBtn.onclick = () => send({ cmd: 'pv_mute_tab', tab: tab.id, muted: !tab.muted });
        row.appendChild(title);
        row.appendChild(playBtn);
        row.appendChild(muteBtn);
        mediaPop.appendChild(row);
      }
    }
  }
  if (mediaBtn && mediaPop) {
    mediaBtn.onclick = (e) => {
      e.stopPropagation();
      mediaPop.hidden = !mediaPop.hidden;
      syncMediaHub();
    };
    document.addEventListener('click', (e) => {
      if (!mediaPop.hidden && !mediaPop.contains(e.target) && e.target !== mediaBtn) {
        mediaPop.hidden = true;
      }
    });
  }
  setInterval(syncMediaHub, 600);
  window.__pvDefaultBrowser = (res) => {
    const st = $('#pbs-default-browser-status');
    const btn = $('#pbs-default-browser-btn');
    if (!st || !res) return;
    if (res.isDefault) {
      st.textContent = t('isDefaultBrowser');
      if (btn) btn.hidden = true;
    } else {
      st.textContent = t('notDefaultBrowser') + (res.current ? ` (${res.current})` : '');
      if (btn) btn.hidden = false;
    }
  };
  const abUpdEl = $('#pbs-ab-update');
  if (abUpdEl) abUpdEl.onclick = () => {
    const st = $('#pbs-ab-status');
    if (st) st.textContent = t('adblockUpdating') || 'Updating lists…';
    send({ cmd: 'pv_adblock_update_lists' });
  };
  const abSaveEl = $('#pbs-ab-save');
  if (abSaveEl) abSaveEl.onclick = () => {
    const txt = ($('#pbs-ab-custom') && $('#pbs-ab-custom').value) || '';
    send({ cmd: 'pv_set_config_key', key: 'adblockCustomRules', value: txt });
  };
  window.__pvAdblockUpdated = (res) => {
    const st = $('#pbs-ab-status');
    if (st && res) {
      st.textContent = (t('adblockUpdatedFmt') || 'Updated {u} list(s), {f} failed')
        .replace('{u}', String(res.updated || 0))
        .replace('{f}', String(res.failed || 0));
    }
    send({ cmd: 'pv_adblock_reload' });
  };
  window.__pvAdblockSite = (host, paused) => {
    if (pvSiteInfoData && pvSiteInfoData.host === host) {
      pvSiteInfoData.adblockSitePaused = !!paused;
      renderSiteInfoPopover();
    }
  };
  {
    const ve = $('#pbs-vault-enabled');
    if (ve) ve.onchange = (e) => {
      config.vaultEnabled = !!e.target.checked;
      send({ cmd: 'pv_set_config_key', key: 'vaultEnabled', value: !!e.target.checked });
      refreshVaultStatusNow();
    };
    const vn = $('#pbs-vault-notes');
    if (vn) vn.onchange = (e) => {
      config.vaultNotes = !!e.target.checked;
      document.body.classList.toggle('vault-notes-on', !!config.vaultNotes);
      send({ cmd: 'pv_set_config_key', key: 'vaultNotes', value: !!e.target.checked });
      refreshVaultStatusNow();
    };
    const vo = $('#pbs-vault-open');
    if (vo) vo.onclick = () => send({ cmd: 'vault_open_app' });
  }
  {
    const vsb = $('#pbs-sync-browser');
    if (vsb) vsb.onchange = (e) => {
      config.vaultSyncBrowser = !!e.target.checked;
      send({ cmd: 'pv_set_config_key', key: 'vaultSyncBrowser', value: !!config.vaultSyncBrowser });
      refreshVaultStatusNow();
    };
    const vsc = $('#pbs-sync-chats');
    if (vsc) vsc.onchange = (e) => {
      config.vaultSyncChats = !!e.target.checked;
      send({ cmd: 'pv_set_config_key', key: 'vaultSyncChats', value: !!config.vaultSyncChats });
      refreshVaultStatusNow();
    };
    const vsi = $('#pbs-sync-interval');
    if (vsi) vsi.onchange = (e) => {
      const interval = Number(e.target.value);
      config.vaultSyncInterval = interval;
      send({ cmd: 'pv_set_config_key', key: 'vaultSyncInterval', value: interval });
    };
    const vst = $('#pbs-sync-trigger');
    if (vst) vst.onchange = (e) => {
      config.vaultSyncTrigger = !!e.target.checked;
      send({ cmd: 'pv_set_config_key', key: 'vaultSyncTrigger', value: !!config.vaultSyncTrigger });
    };
    const vsth = $('#pbs-sync-thinking');
    if (vsth) vsth.onchange = (e) => {
      config.vaultSyncThinking = !!e.target.checked;
      send({ cmd: 'pv_set_config_key', key: 'vaultSyncThinking', value: !!config.vaultSyncThinking });
    };
    const vsn = $('#pbs-sync-now');
    if (vsn) vsn.onclick = () => send({ cmd: 'vault_sync_now' });
  }
  {
    const idSave = () => { syncBrowserSettingsControls(); saveConfig(); };
    const idEnable = $('#id-enabled');
    if (idEnable) idEnable.onchange = (e) => { config.idEnabled = !!e.target.checked; idSave(); };
    const idScopeOnly = $('#id-scope-only');
    if (idScopeOnly) idScopeOnly.onchange = (e) => { config.idScope = e.target.checked ? 'proxy' : 'all'; idSave(); };
    const idTz = $('#id-tz');
    if (idTz) idTz.onchange = (e) => {
      const sel = e.target;
      config.idTz = sel.value;
      const co = sel.value && tzCoords && tzCoords[sel.value];
      if (co) {
        config.idLat = String(Math.round(co[0] * 10000) / 10000);
        config.idLon = String(Math.round(co[1] * 10000) / 10000);
        const latEl = $('#id-lat');
        if (latEl) latEl.value = config.idLat;
        const lonEl = $('#id-lon');
        if (lonEl) lonEl.value = config.idLon;
      }
      idSave();
    };
    const idBrowser = $('#id-browser');
    if (idBrowser) idBrowser.onchange = (e) => { config.idBrowser = e.target.value; idSave(); };
    const idOs = $('#id-os');
    if (idOs) idOs.onchange = (e) => { config.idOs = e.target.value; idSave(); };
    const idMacEnabled = $('#id-mac-enabled');
    if (idMacEnabled) idMacEnabled.onchange = (e) => { config.idMacEnabled = !!e.target.checked; idSave(); };
    const idLat = $('#id-lat');
    if (idLat) idLat.onchange = (e) => { config.idLat = e.target.value; idSave(); };
    const idLon = $('#id-lon');
    if (idLon) idLon.onchange = (e) => { config.idLon = e.target.value; idSave(); };
  }
  $('#pbs-open-clear').onclick = () => openHistoryPanel('clear');
  $('#pbs-open-perms').onclick = () => openHistoryPanel('perms');
  {
    const oc = $('#pbs-open-certs');
    if (oc) oc.onclick = () => openBrowserSettings('certificates');
  }
  $('#pbs-open-creds').onclick = () => openCredsPanel();
  $('#pbs-open-bm').onclick = () => { closeBrowserSettings(); send({ cmd: 'pv_bookmarks_tab' }); };
  $('#us-add-btn').onclick = () => {
    usEditId = '';
    $('#us-f-name').value = '';
    $('#us-f-kind').value = 'css';
    $('#us-f-match').value = '*';
    $('#us-f-code').value = '';
    $('#us-form').hidden = false;
    $('#us-f-name').focus();
  };
  $('#us-f-cancel').onclick = () => { $('#us-form').hidden = true; usEditId = ''; };
  $('#us-f-save').onclick = () => {
    const name = ($('#us-f-name').value || '').trim();
    const kind = $('#us-f-kind').value === 'js' ? 'js' : 'css';
    const match = ($('#us-f-match').value || '*').trim() || '*';
    const code = $('#us-f-code').value || '';
    if (!name || !code.trim()) return;
    send({ cmd: 'pv_userscript_save', id: usEditId, name, kind, match, code, enabled: true });
    $('#us-form').hidden = true;
    usEditId = '';
  };
  { const panel = $('#pv-bsettings');
    if (panel && window.ResizeObserver) {
      new ResizeObserver(() => panel.classList.toggle('wide', panel.clientWidth >= 620)).observe(panel);
    } }
  // Browser About page
  function closeBrowserAbout() {
    if (!pvAboutOpen) return;
    pvAboutOpen = false;
    $('#pv-about').hidden = true;
    syncOverlay();
  }
  function openBrowserAbout() {
    closeAllPvPanels();
    pvAboutOpen = true;
    $('#pv-about').hidden = false;
    send({ cmd: 'pv_about_info' });
    syncOverlay();
  }
  window.__pvAboutInfo = (info) => {
    if (!info) return;
    const ver = $('#pba-ver');
    if (ver) ver.textContent = 'v' + (info.version || '0.1.0');
    const grid = $('#pba-grid');
    if (!grid) return;
    grid.textContent = '';
    const db = info.db || {};
    const rows = [
      [t('aboutEngine'), info.webkit || '—'],
      [t('aboutToolkit'), info.gtk || '—'],
      ['Widevine DRM', info.widevine ? t('aboutOn') : t('aboutOff')],
      [t('aboutAdblock'), (info.adblock ? t('aboutOn') : t('aboutOff')) + ' (' + (info.adblockRules || 0) + ')'],
      [t('aboutVault'), t(info.passwordsEncrypted ? 'aboutEncrypted' : 'aboutPlain')],
      [t('aboutDb'), (db.bookmarks || 0) + ' · ' + (db.history || 0) + ' · ' + (db.permissions || 0)],
      [t('aboutProxy'), '127.0.0.1:' + (info.proxyPort || '—')],
      [t('aboutScripts'), String(info.userscriptsCount || 0)],
      [t('aboutFeatures'), 'PDF Viewer · Hermes AI · UserScripts'],
    ];
    for (const [k, v] of rows) {
      const r = el('div', 'pba-row');
      r.append(el('span', 'pba-k', k), el('span', 'pba-v', v));
      grid.appendChild(r);
    }
  };
  $('#pba-close').onclick = () => closeBrowserAbout();
  $('#pba-open-settings').onclick = () => openBrowserSettings('general');
  $('#pba-open-repo').onclick = () => { closeBrowserAbout(); send({ cmd: 'pv_navigate', url: 'https://github.com/majidasgari/hermes-lite', new_tab: true }); };
  // Downloads panel (Ctrl+J)
  let pvDlItems = [];
  let pvDlQuery = '';
  function dlFolder(p) {
    const s = String(p || '');
    const i = s.lastIndexOf('/');
    if (i < 0) return '';
    return i === 0 ? '/' : s.slice(0, i);
  }
  function fmtBytes(n) {
    n = Number(n) || 0;
    if (n < 1024) return n + ' B';
    if (n < 1048576) return (n / 1024).toFixed(1) + ' KB';
    if (n < 1073741824) return (n / 1048576).toFixed(1) + ' MB';
    return (n / 1073741824).toFixed(2) + ' GB';
  }
  function dlTile(name) {
    const low = String(name || '').toLowerCase();
    const dot = low.lastIndexOf('.');
    const ext = dot > 0 ? low.slice(dot + 1) : '';
    const map = {
      pdf: ['PDF', '#d93025'],
      zip: ['ZIP', '#f9ab00'], rar: ['RAR', '#f9ab00'], '7z': ['7Z', '#f9ab00'], tar: ['TAR', '#f9ab00'], gz: ['GZ', '#f9ab00'], tgz: ['TGZ', '#f9ab00'], bz2: ['BZ2', '#f9ab00'],
      xls: ['XLS', '#188038'], xlsx: ['XLS', '#188038'], csv: ['CSV', '#188038'],
      doc: ['DOC', '#1a73e8'], docx: ['DOC', '#1a73e8'], rtf: ['DOC', '#1a73e8'],
      ppt: ['PPT', '#e37400'], pptx: ['PPT', '#e37400'],
      png: ['IMG', '#9334e6'], jpg: ['IMG', '#9334e6'], jpeg: ['IMG', '#9334e6'], gif: ['IMG', '#9334e6'], webp: ['IMG', '#9334e6'], svg: ['IMG', '#9334e6'],
      mp3: ['AUD', '#12b5cb'], wav: ['AUD', '#12b5cb'], flac: ['AUD', '#12b5cb'], ogg: ['AUD', '#12b5cb'],
      mp4: ['VID', '#a142f4'], mkv: ['VID', '#a142f4'], webm: ['VID', '#a142f4'], mov: ['VID', '#a142f4'],
      txt: ['TXT', '#5f6368'], md: ['MD', '#5f6368'], json: ['JSON', '#5f6368'],
    };
    return map[ext] || ['FILE', 'var(--muted)'];
  }
  function dlDayKey(ts) {
    const dt = new Date((Number(ts) || 0) * 1000);
    return dt.getFullYear() + '-' + (dt.getMonth() + 1) + '-' + dt.getDate();
  }
  function dlDayLabel(ts) {
    const dt = new Date((Number(ts) || 0) * 1000);
    const loc = lang === 'fa' ? 'fa-IR-u-ca-persian' : 'en-US';
    try {
      return new Intl.DateTimeFormat(loc, { day: 'numeric', month: 'long', year: 'numeric' }).format(dt);
    } catch (e) {
      return dt.toLocaleDateString();
    }
  }
  function dlIconBtn(act, title, svg) {
    const b = el('button', 'pd-iconbtn');
    b.dataset.act = act;
    b.title = title;
    b.setAttribute('aria-label', title);
    b.innerHTML = svg;
    return b;
  }
  function dlNum(txt) {
    const s = el('span', '', txt);
    s.dir = 'ltr';
    return s;
  }
  function closeDownloadsPanel() {
    if (!pvDlOpen) return;
    pvDlOpen = false;
    $('#pv-downloads').hidden = !pvDownloadsMode;
    $('#pv-dl-btn').classList.toggle('on', pvDownloadsMode);
    syncOverlay();
  }
  function openDownloadsPanel() {
    closeAllPvPanels();
    pvDlOpen = true;
    $('#pv-downloads').hidden = false;
    $('#pv-dl-btn').classList.add('on');
    renderDownloadsPanel();
    send({ cmd: 'pv_downloads_list' });
    syncOverlay();
  }
  function renderDownloadsPanel() {
    const list = $('#pd-list');
    if (!list) return;
    list.textContent = '';
    if (!pvDlItems.length) {
      list.appendChild(el('div', 'pb-empty', t('downloadsEmpty')));
      return;
    }
    const q = pvDlQuery.trim().toLowerCase();
    const items = q
      ? pvDlItems.filter((d) => [d.filename || '', d.url || '', dlFolder(d.path)].join('\n').toLowerCase().includes(q))
      : pvDlItems;
    if (!items.length) {
      list.appendChild(el('div', 'pb-empty', t('dlNoMatch')));
      return;
    }
    const LINK_SVG = '<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M6.4 9.6l3.2-3.2"/><path d="M8.7 4.8l1.5-1.5a2.1 2.1 0 0 1 3 3l-1.5 1.5"/><path d="M7.3 11.2l-1.5 1.5a2.1 2.1 0 0 1-3-3l1.5-1.5"/></svg>';
    const CHECK_SVG = '<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M3.2 8.4 6.5 11.7 12.8 4.8"/></svg>';
    const FOLDER_SVG = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"><path d="M1.5 4.2c0-.7.6-1.2 1.2-1.2h3.1l1.4 1.5h6.1c.7 0 1.2.6 1.2 1.2v6.1c0 .7-.6 1.2-1.2 1.2H2.7c-.7 0-1.2-.6-1.2-1.2V4.2z"/></svg>';
    const X_SVG = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M4 4l8 8M12 4l-8 8"/></svg>';
    let lastDay = '';
    for (const d of items) {
      const dayKey = dlDayKey(d.ts);
      if (dayKey !== lastDay) {
        list.appendChild(el('div', 'pd-date', dlDayLabel(d.ts)));
        lastDay = dayKey;
      }
      const card = el('div', 'pd-card');
      const [tileLabel, tileColor] = dlTile(d.filename || d.url || '');
      const tile = el('div', 'pd-tile', tileLabel);
      tile.style.background = tileColor;
      const info = el('div', 'pd-info');
      const st = d.state || 'active';
      const nameText = d.filename || d.url || 'download';
      let nm;
      if (st === 'done' && d.path) {
        nm = el('button', 'pd-name', nameText);
        nm.onclick = () => send({ cmd: 'pv_download_open', path: d.path });
      } else {
        nm = el('div', 'pd-name', nameText);
      }
      nm.dir = 'auto';
      const meta = el('div', 'pd-meta');
      if (st === 'active') {
        const parts = [];
        if (d.total > 0) parts.push(fmtBytes(d.received) + ' / ' + fmtBytes(d.total));
        else parts.push(fmtBytes(d.received));
        if (d.speed > 0) parts.push(fmtBytes(d.speed) + '/s');
        if (d.eta > 0) parts.push(d.eta + 's');
        meta.append(dlNum(parts.join(' · ')));
      } else if (st === 'paused') {
        if (d.total > 0) meta.append(dlNum(fmtBytes(d.received) + ' / ' + fmtBytes(d.total)), ' · ' + (t('dlPaused') || 'Paused'));
        else meta.append(dlNum(fmtBytes(d.received)), ' · ' + (t('dlPaused') || 'Paused'));
      } else if (st === 'done') {
        if (d.total > 0) meta.append(dlNum(fmtBytes(d.total)), ' · ' + t('dlDone'));
        else meta.textContent = t('dlDone');
      } else if (st === 'cancelled') {
        meta.textContent = t('dlCancelled');
      } else {
        meta.textContent = t('dlFailed') + (d.error ? ': ' + d.error : '');
      }
      const folder = dlFolder(d.path);
      info.append(nm, meta);
      if (folder) {
        const dirEl = el('div', 'pd-dir', folder);
        dirEl.dir = 'ltr';
        dirEl.title = folder;
        info.appendChild(dirEl);
      }
      if (st === 'active' || st === 'paused') {
        const bar = el('div', 'pd-bar');
        const fill = el('div', 'pd-fill');
        const pct = Math.max(4, Math.min(100, Math.round((Number(d.progress) || 0) * 100)));
        fill.style.width = pct + '%';
        bar.appendChild(fill);
        info.appendChild(bar);
      }
      const acts = el('div', 'pd-acts');
      if (d.url) {
        const link = dlIconBtn('link', t('dlCopyLink'), LINK_SVG);
        link.onclick = () => {
          send({ cmd: 'copy', text: d.url });
          link.innerHTML = CHECK_SVG;
          link.classList.add('done');
          clearTimeout(link._t);
          link._t = setTimeout(() => {
            if (link.isConnected) {
              link.innerHTML = LINK_SVG;
              link.classList.remove('done');
            }
          }, 1200);
        };
        acts.appendChild(link);
      }
      if (folder) {
        const fb = dlIconBtn('folder', t('dlShowFolder'), FOLDER_SVG);
        fb.onclick = () => send({ cmd: 'pv_download_folder', path: d.path });
        acts.appendChild(fb);
      }
      if (st === 'active') {
        const pb = dlIconBtn('pause', t('dlPause') || 'Pause', '⏸');
        pb.onclick = () => send({ cmd: 'pv_download_pause', id: d.id });
        acts.appendChild(pb);
        const c = dlIconBtn('cancel', t('dlCancel'), X_SVG);
        c.onclick = () => send({ cmd: 'pv_download_cancel', id: d.id });
        acts.appendChild(c);
      } else if (st === 'paused') {
        const rb = dlIconBtn('resume', t('dlResume') || 'Resume', '▶');
        rb.onclick = () => send({ cmd: 'pv_download_resume', id: d.id });
        acts.appendChild(rb);
        const c = dlIconBtn('cancel', t('dlCancel'), X_SVG);
        c.onclick = () => send({ cmd: 'pv_download_cancel', id: d.id });
        acts.appendChild(c);
      } else {
        if ((st === 'failed' || st === 'cancelled') && d.url) {
          const rt = dlIconBtn('retry', t('dlRetry') || 'Retry', '↻');
          rt.onclick = () => send({ cmd: 'pv_download_retry', url: d.url });
          acts.appendChild(rt);
        }
        const rm = dlIconBtn('remove', t('dlRemove'), X_SVG);
        rm.onclick = () => send({ cmd: 'pv_download_remove', id: d.id });
        acts.appendChild(rm);
      }
      card.append(tile, info, acts);
      list.appendChild(card);
    }
  }
  window.__pvDownloads = (data) => {
    pvDlItems = (data && Array.isArray(data.items)) ? data.items : [];
    const activeCount = (data && data.activeCount) || 0;
    pvState.activeDownloads = activeCount;
    const dlDot = $('#pv-dl-dot');
    if (dlDot) dlDot.hidden = !(activeCount > 0);
    renderStatusBarDownloads();
    if (pvDlOpen || pvDownloadsMode) renderDownloadsPanel();
  };
  $('#pv-dl-btn').onclick = () => {
    send({ cmd: 'pv_downloads_tab' });
  };
  const pvFilesBtn = $('#pv-files-btn');
  if (pvFilesBtn) {
    pvFilesBtn.onclick = () => {
      pvFiles.root = '';
      if (!$('#pv-files').hidden) {
        filesFollowRoot();
      } else {
        send({ cmd: 'pv_files_tab' });
      }
    };
  }
  $('#pd-close').onclick = () => {
    if (pvDownloadsMode) {
      const active = (pvState.tabs || []).find((t) => t.active && t.kind === 'downloads');
      if (active) closePvTab(active);
    } else {
      closeDownloadsPanel();
    }
  };
  const dlSearch = $('#pd-search');
  if (dlSearch) dlSearch.addEventListener('input', () => { pvDlQuery = dlSearch.value; renderDownloadsPanel(); });
  $('#pd-clear-btn').onclick = () => send({ cmd: 'pv_download_clear' });
  $('#pv-adblock-btn').onclick = () => send({ cmd: 'pv_adblock_toggle' });
  // Status bar interactive bindings
  {
    const sbEl = $('#pv-statusbar');
    if (sbEl) {
      sbEl.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const pxOn = ('proxyOn' in pvState) ? (pvState.proxyOn !== false) : (config.proxyOn !== false);
        const items = [
          { label: t('hideStatusBar'), kbd: 'Ctrl+Shift+S', onClick: () => send({ cmd: 'pv_statusbar_toggle' }) },
          { sep: true },
          { label: (pvState.showBookmarksBar ? '✓ ' : '') + t('bookmarksBar'), kbd: 'Ctrl+Shift+B', onClick: () => send({ cmd: 'pv_bmbar_toggle' }) },
          { label: t('newWindow'), kbd: browserWin() ? 'Ctrl+N' : '', onClick: () => send({ cmd: 'pv_new_window' }) },
      { label: t(config.pvVertical ? 'vtabTurnOff' : 'vtabTurnOn'), kbd: 'Ctrl+Shift+,', onClick: () => send({ cmd: 'pv_set_config_key', key: 'pvVertical', value: !config.pvVertical }) },
          { sep: true },
          { label: (pvState.adblock !== false ? '✓ ' : '') + t('adblockTitle'), onClick: () => send({ cmd: 'pv_adblock_toggle' }) },
          { label: (pxOn ? '✓ ' : '') + t('sbProxyLbl'), onClick: () => send({ cmd: 'pv_proxy_toggle' }) },
          { label: (pvState.webForceDark ? '✓ ' : '') + t('sbForceDark'), onClick: () => send({ cmd: 'pv_set_config_key', key: 'webForceDark', value: !pvState.webForceDark }) },
          { label: (pvState.webPersianFont ? '✓ ' : '') + t('sbPersianFont'), onClick: () => send({ cmd: 'pv_set_config_key', key: 'webPersianFont', value: !pvState.webPersianFont }) },
          { sep: true },
          { label: t('browserSettings'), onClick: () => openBrowserSettings() },
        ];
        openPvNativeMenu({ left: e.clientX, top: e.clientY, width: 1, height: 1 }, items, { ev: e });
      });
    }
    const pvsTabs = $('#pvs-tabs');
    if (pvsTabs) pvsTabs.onclick = (e) => {
      e.stopPropagation();
      if (pvSessionsOpen) closeSessionsPopover();
      else openSessionsPopover(pvsTabs, false);
    };
    const pvsCtx = $('#pvs-ctx');
    if (pvsCtx) pvsCtx.onclick = (e) => {
      e.stopPropagation();
      const active = (pvState.tabs || []).find((tab) => tab.active);
      const c = active && !active.private && active.kind === 'web' && active.container > 0 ? pvContainer(active.container) : null;
      if (c) openPvContainerMenu(pvsCtx, c);
    };
    const pvsAud = $('#pvs-audio');
    if (pvsAud) pvsAud.onclick = () => {
      const active = (pvState.tabs || []).find((tab) => tab.active);
      if (active) send({ cmd: 'pv_mute_tab', tab: active.id, muted: !active.muted });
    };
    const pvsAb = $('#pvs-adblock');
    if (pvsAb) pvsAb.onclick = () => send({ cmd: 'pv_adblock_toggle' });
    const pvsPx = $('#pvs-proxy');
    if (pvsPx) pvsPx.onclick = () => send({ cmd: 'pv_proxy_toggle' });
    const pvsIp = $('#pvs-ip');
    if (pvsIp) pvsIp.onclick = () => openBrowserSettings('identity');
    const pvsDk = $('#pvs-dark');
    if (pvsDk) pvsDk.onclick = () => send({ cmd: 'pv_set_config_key', key: 'webForceDark', value: !pvState.webForceDark });
    const pvsPf = $('#pvs-pfont');
    if (pvsPf) pvsPf.onclick = () => send({ cmd: 'pv_set_config_key', key: 'webPersianFont', value: !pvState.webPersianFont });
    const pvsFind = $('#pvs-find');
    if (pvsFind) pvsFind.onclick = () => send({ cmd: 'pv_find_open' });
    const pvsDl = $('#pvs-dl');
    if (pvsDl) pvsDl.onclick = () => send({ cmd: 'pv_downloads_tab' });
    const pvsZOut = $('#pvs-zoom-out');
    if (pvsZOut) pvsZOut.onclick = () => send({ cmd: 'pv_zoom', dir: -1 });
    const pvsZIn = $('#pvs-zoom-in');
    if (pvsZIn) pvsZIn.onclick = () => send({ cmd: 'pv_zoom', dir: 1 });
    const pvsZPct = $('#pvs-zoom-pct');
    if (pvsZPct) pvsZPct.onclick = () => send({ cmd: 'pv_zoom', dir: 0 });
    const pvsZRange = $('#pvs-zoom-range');
    if (pvsZRange) {
      pvsZRange.addEventListener('input', () => {
        const pct = Number(pvsZRange.value) || 100;
        const pctBtn = $('#pvs-zoom-pct');
        if (pctBtn) {
          pctBtn.textContent = pct + '%';
          pctBtn.classList.toggle('on', pct !== 100);
        }
        clearTimeout(pvSbZoomTimer);
        pvSbZoomTimer = setTimeout(() => send({ cmd: 'pv_zoom_set', zoom: pct / 100 }), 25);
      });
    }
  }
  window.__pvConfigSync = (patch) => {
    if (!patch || typeof patch !== 'object') return;
    Object.assign(config, patch);
    if ('downloadDir' in patch) {
      const dld = $('#pbs-dl-dir');
      if (dld) dld.textContent = patch.downloadDir || '~/Downloads';
    }
    const idPatchKeys = ['idEnabled', 'idScope', 'idTz', 'idLat', 'idLon', 'idBrowser', 'idOs', 'idMacEnabled', 'idMacSeed'];
    if (idPatchKeys.some((k) => k in patch)) {
      for (const k of idPatchKeys) if (k in patch) config[k] = patch[k];
    }
    const pvEgressPatch = PV_EGRESS_PROXY_KEYS.some((k) => k in patch) || idPatchKeys.some((k) => k in patch);
    if (pvEgressPatch) {
      invalidatePvEgress();
      if (PV_EGRESS_PROXY_KEYS.some((k) => k in patch)) {
        pvConfigProxySnap = PV_EGRESS_PROXY_KEYS.map((k) => config[k]);
      }
    }
    const abSet = $('#set-adblock');
    if (abSet && 'adBlock' in patch) abSet.checked = patch.adBlock !== false;
    const bmSet = $('#set-bmbar');
    if (bmSet && 'showBookmarksBar' in patch) bmSet.checked = !!patch.showBookmarksBar;
    const sbSet = $('#set-statusbar');
    if (sbSet && 'showStatusBar' in patch) sbSet.checked = patch.showStatusBar !== false;
    const pbsSbSet = $('#pbs-statusbar');
    if (pbsSbSet && 'showStatusBar' in patch) pbsSbSet.checked = patch.showStatusBar !== false;
    const pbsSplitSet = $('#pbs-splitdrag');
    if (pbsSplitSet && 'pvSplitDrag' in patch) pbsSplitSet.checked = patch.pvSplitDrag !== false;
    if ('pvSplitDrag' in patch) config.pvSplitDrag = patch.pvSplitDrag !== false;
    const pxSet = $('#set-proxy-on');
    if (pxSet && 'proxyOn' in patch) pxSet.checked = patch.proxyOn !== false;
    if ('showStatusBar' in patch || 'proxyOn' in patch || 'adBlock' in patch || 'webForceDark' in patch || 'webPersianFont' in patch) {
      if ('showStatusBar' in patch) pvState.showStatusBar = patch.showStatusBar !== false;
      if ('proxyOn' in patch) pvState.proxyOn = patch.proxyOn !== false;
      if ('adBlock' in patch) pvState.adblock = patch.adBlock !== false;
      if ('webForceDark' in patch) pvState.webForceDark = !!patch.webForceDark;
      if ('webPersianFont' in patch) pvState.webPersianFont = !!patch.webPersianFont;
      renderStatusBar();
    }
    if (pvEgressPatch && pvState.open) renderStatusBar();
    if ('lang' in patch && browserWin()) applyLang();
    if ('theme' in patch || 'accent' in patch || 'font' in patch || 'latinFont' in patch || 'mono' in patch) {
      if (browserWin()) applyConfig();
    }
    const appKeys = ['pvTheme', 'pvAccent', 'pvChromeStyle', 'pvBgPreset', 'pvBgCustom', 'pvBgBlur', 'pvBgDim', 'pvNtShowClock', 'pvNtShowSearch', 'pvNtShowTopSites', 'pvNtShowBookmarks', 'pvNtCardStyle', 'theme', 'accent', 'lang'];
    if (appKeys.some((k) => k in patch)) {
      applyBrowserAppearance();
      renderBrowserAppearanceControls();
    }
    if ('pvDashEnabled' in patch || 'pvDashPrompt' in patch || 'pvDashIntervalHours' in patch) {
      const td = $('#nt-tog-dash'); if (td) td.checked = !!config.pvDashEnabled;
      syncDashboardSettingsPane();
      renderPvChrome(false);
    }
    if ('searchEngine' in patch) {
      const engName = $('#nt-engine-name');
      if (engName) engName.textContent = pvEngineName();
    }
    if (pvBsetOpen || pvSettingsMode) syncBrowserSettingsControls();
    if ('pvVertical' in patch || 'pvVtabCollapsed' in patch || 'pvVtabWidth' in patch || 'pvVtabAutoExpand' in patch) {
      if ('pvVertical' in patch || 'pvVtabCollapsed' in patch) { clearVtabHoverTimers(); pvVtabsHover = false; }
      applyPvWidth();
      renderPvChrome();
    }
    if ('vaultEnabled' in patch || 'vaultNotes' in patch) {
      document.body.classList.toggle('vault-notes-on', !!config.vaultNotes);
      const vh = $('#pc-vault-hint');
      if (vh) vh.hidden = !config.vaultEnabled;
      const ve = $('#pbs-vault-enabled');
      if (ve) ve.checked = !!config.vaultEnabled;
      const vn = $('#pbs-vault-notes');
      if (vn) vn.checked = !!config.vaultNotes;
      refreshVaultStatusNow();
    }
    if ('vaultSyncBrowser' in patch || 'vaultSyncChats' in patch) {
      if (vaultPaneActive()) refreshVaultStatusNow();
    }
  };

  // ============================================================================
  // Browser Appearance System & Modern about:blank New Tab
  // ============================================================================
  function svgBg(svg) {
    return `url("data:image/svg+xml,${encodeURIComponent(svg.trim())}")`;
  }
  const PV_WALLPAPERS = [
    {
      id: 'damavand-dusk', labelKey: 'ntWallDamavand', tone: 'dark', defaultDim: 16,
      css: svgBg(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid slice"><defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#0f172a"/><stop offset="45%" stop-color="#312e59"/><stop offset="72%" stop-color="#9a4b5c"/><stop offset="100%" stop-color="#e89a6a"/></linearGradient><radialGradient id="glow" cx="52%" cy="62%" r="38%"><stop offset="0%" stop-color="#ffd2a6" stop-opacity=".55"/><stop offset="100%" stop-color="#ffd2a6" stop-opacity="0"/></radialGradient></defs><rect width="1600" height="900" fill="url(#sky)"/><rect width="1600" height="900" fill="url(#glow)"/><g fill="#fff" fill-opacity=".65"><circle cx="210" cy="140" r="1.4"/><circle cx="430" cy="95" r="1.1"/><circle cx="690" cy="160" r="1.6"/><circle cx="980" cy="110" r="1.3"/><circle cx="1220" cy="180" r="1.2"/><circle cx="1410" cy="120" r="1.5"/><circle cx="1120" cy="70" r="1"/></g><path d="M0 640 L260 510 L510 580 L800 320 L1080 570 L1320 490 L1600 620 V900 H0Z" fill="#231c35" fill-opacity=".86"/><path d="M760 355 L800 320 L842 358 L818 378 L800 362 L782 380Z" fill="#f3e8e2" fill-opacity=".7"/><path d="M0 720 Q360 610 740 690 T1600 660 V900 H0Z" fill="#171326" fill-opacity=".92"/><path d="M0 790 Q460 720 920 795 T1600 760 V900 H0Z" fill="#0d0b16"/></svg>`),
    },
    {
      id: 'aurora-fjord', labelKey: 'ntWallAurora', tone: 'dark', defaultDim: 14,
      css: svgBg(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid slice"><defs><linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#050b16"/><stop offset="60%" stop-color="#0c2233"/><stop offset="100%" stop-color="#13384a"/></linearGradient><linearGradient id="a1" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#2dd4bf" stop-opacity="0"/><stop offset="35%" stop-color="#2dd4bf" stop-opacity=".55"/><stop offset="65%" stop-color="#60a5fa" stop-opacity=".42"/><stop offset="100%" stop-color="#a78bfa" stop-opacity="0"/></linearGradient><linearGradient id="a2" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#34d399" stop-opacity="0"/><stop offset="50%" stop-color="#34d399" stop-opacity=".4"/><stop offset="100%" stop-color="#22d3ee" stop-opacity="0"/></linearGradient></defs><rect width="1600" height="900" fill="url(#s)"/><path d="M-80 280 Q380 80 840 240 T1700 180 L1700 420 Q1180 340 760 440 T-80 460Z" fill="url(#a1)"/><path d="M-40 360 Q460 220 960 320 T1680 250 L1680 490 Q1120 430 700 500 T-40 520Z" fill="url(#a2)"/><path d="M0 640 L280 510 L540 600 L780 540 L1060 630 L1380 490 L1600 610 V900 H0Z" fill="#08131d"/><path d="M0 730 L420 670 L820 740 L1240 660 L1600 720 V900 H0Z" fill="#040a11"/></svg>`),
    },
    {
      id: 'golden-dunes', labelKey: 'ntWallDunes', tone: 'light', defaultDim: 8,
      css: svgBg(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid slice"><defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#f7efe3"/><stop offset="55%" stop-color="#f2d6b6"/><stop offset="100%" stop-color="#e5b384"/></linearGradient><linearGradient id="d1" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#e6b07e"/><stop offset="100%" stop-color="#c98657"/></linearGradient><linearGradient id="d2" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#d89462"/><stop offset="100%" stop-color="#a8643f"/></linearGradient></defs><rect width="1600" height="900" fill="url(#sky)"/><circle cx="1140" cy="280" r="88" fill="#fff4e0" fill-opacity=".82"/><path d="M0 540 Q320 420 690 520 T1600 470 V900 H0Z" fill="#eab98c" fill-opacity=".75"/><path d="M0 620 Q460 490 920 610 T1600 540 V900 H0Z" fill="url(#d1)"/><path d="M0 730 Q390 610 820 710 T1600 660 V900 H0Z" fill="url(#d2)"/></svg>`),
    },
    {
      id: 'ocean-horizon', labelKey: 'ntWallHorizon', tone: 'dark', defaultDim: 14,
      css: svgBg(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid slice"><defs><linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#0d2538"/><stop offset="50%" stop-color="#1e4e68"/><stop offset="100%" stop-color="#6fa8b8"/></linearGradient><linearGradient id="w" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#163c52"/><stop offset="100%" stop-color="#071926"/></linearGradient></defs><rect width="1600" height="540" fill="url(#s)"/><circle cx="800" cy="510" r="140" fill="#d9f0f5" fill-opacity=".22"/><rect y="540" width="1600" height="360" fill="url(#w)"/><path d="M0 570 Q400 555 800 572 T1600 562" fill="none" stroke="#8ad2de" stroke-opacity=".28" stroke-width="2"/><path d="M0 620 Q360 600 760 625 T1600 610" fill="none" stroke="#8ad2de" stroke-opacity=".18" stroke-width="2"/><path d="M0 690 Q460 672 900 698 T1600 680" fill="none" stroke="#8ad2de" stroke-opacity=".14" stroke-width="2"/></svg>`),
    },
    {
      id: 'azure-girih', labelKey: 'ntWallGirih', tone: 'dark', defaultDim: 18,
      css: svgBg(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid slice"><defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#0b1f3a"/><stop offset="55%" stop-color="#123a63"/><stop offset="100%" stop-color="#0f4c5c"/></linearGradient><pattern id="g" width="120" height="120" patternUnits="userSpaceOnUse"><path d="M60 0 L120 60 L60 120 L0 60Z M60 18 L102 60 L60 102 L18 60Z M0 0 L120 120 M120 0 L0 120" fill="none" stroke="#7dd3fc" stroke-opacity=".14" stroke-width="1.2"/><circle cx="60" cy="60" r="14" fill="none" stroke="#fbbf24" stroke-opacity=".16" stroke-width="1.2"/></pattern></defs><rect width="1600" height="900" fill="url(#bg)"/><rect width="1600" height="900" fill="url(#g)"/><radialGradient id="v" cx="50%" cy="45%" r="60%"><stop offset="0%" stop-color="#38bdf8" stop-opacity=".18"/><stop offset="100%" stop-color="#020617" stop-opacity=".45"/></radialGradient><rect width="1600" height="900" fill="url(#v)"/></svg>`),
    },
    {
      id: 'morning-mist', labelKey: 'ntWallMist', tone: 'light', defaultDim: 6,
      css: svgBg(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid slice"><defs><linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#edf3f6"/><stop offset="100%" stop-color="#d5e2e8"/></linearGradient></defs><rect width="1600" height="900" fill="url(#s)"/><path d="M0 520 Q300 410 640 480 T1320 430 L1600 490 V900 H0Z" fill="#b7cad3" fill-opacity=".55"/><path d="M0 610 Q420 510 860 580 T1600 540 V900 H0Z" fill="#94aeb9" fill-opacity=".6"/><path d="M0 710 Q380 640 820 695 T1600 660 V900 H0Z" fill="#6f8d9b" fill-opacity=".68"/></svg>`),
    },
    {
      id: 'deep-cosmos', labelKey: 'ntWallCosmos', tone: 'dark', defaultDim: 16,
      css: svgBg(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid slice"><defs><radialGradient id="n1" cx="28%" cy="32%" r="42%"><stop offset="0%" stop-color="#4c1d95" stop-opacity=".55"/><stop offset="100%" stop-color="#090915" stop-opacity="0"/></radialGradient><radialGradient id="n2" cx="76%" cy="68%" r="46%"><stop offset="0%" stop-color="#0e7490" stop-opacity=".42"/><stop offset="100%" stop-color="#090915" stop-opacity="0"/></radialGradient></defs><rect width="1600" height="900" fill="#090915"/><rect width="1600" height="900" fill="url(#n1)"/><rect width="1600" height="900" fill="url(#n2)"/><g fill="#fff"><circle cx="140" cy="180" r="1.4" opacity=".8"/><circle cx="310" cy="420" r="1" opacity=".5"/><circle cx="480" cy="110" r="1.8" opacity=".9"/><circle cx="620" cy="290" r="1.1" opacity=".6"/><circle cx="890" cy="150" r="1.5" opacity=".75"/><circle cx="1040" cy="370" r="1.2" opacity=".65"/><circle cx="1210" cy="140" r="1.7" opacity=".85"/><circle cx="1390" cy="280" r="1.1" opacity=".55"/><circle cx="1490" cy="520" r="1.5" opacity=".7"/><circle cx="740" cy="690" r="1.3" opacity=".6"/><circle cx="390" cy="730" r="1.6" opacity=".75"/><circle cx="1150" cy="740" r="1.2" opacity=".5"/></g></svg>`),
    },
    {
      id: 'minimal-arch', labelKey: 'ntWallArches', tone: 'light', defaultDim: 4,
      css: svgBg(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid slice"><defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#f6f3ee"/><stop offset="100%" stop-color="#e8e1d7"/></linearGradient></defs><rect width="1600" height="900" fill="url(#bg)"/><path d="M180 900 V460 A210 210 0 0 1 600 460 V900Z" fill="#dfd5c6" fill-opacity=".75"/><path d="M1020 900 V520 A240 240 0 0 1 1500 520 V900Z" fill="#d5cab9" fill-opacity=".65"/><circle cx="800" cy="220" r="140" fill="#efe9df" fill-opacity=".9"/></svg>`),
    },
    {
      id: 'indigo-silk', labelKey: 'ntWallIndigo', tone: 'dark', defaultDim: 12,
      css: 'radial-gradient(circle at 18% 22%, #4f46e5 0%, transparent 48%), radial-gradient(circle at 82% 76%, #0ea5e9 0%, transparent 50%), linear-gradient(135deg, #111827 0%, #1e1b4b 52%, #0f172a 100%)',
    },
    {
      id: 'emerald-glass', labelKey: 'ntWallEmerald', tone: 'dark', defaultDim: 14,
      css: 'radial-gradient(circle at 20% 78%, #10b981 0%, transparent 46%), radial-gradient(circle at 80% 18%, #14b8a6 0%, transparent 44%), linear-gradient(135deg, #052e2b 0%, #064e3b 52%, #0b1f1c 100%)',
    },
    {
      id: 'peach-dusk', labelKey: 'ntWallPeach', tone: 'light', defaultDim: 4,
      css: 'radial-gradient(circle at 22% 24%, #fde68a 0%, transparent 45%), radial-gradient(circle at 82% 72%, #fbcfe8 0%, transparent 48%), linear-gradient(135deg, #fff7ed 0%, #ffedd5 50%, #fce7f3 100%)',
    },
    {
      id: 'nordic-frost', labelKey: 'ntWallFrost', tone: 'light', defaultDim: 4,
      css: 'radial-gradient(circle at 16% 20%, #dbeafe 0%, transparent 48%), radial-gradient(circle at 84% 78%, #e0e7ff 0%, transparent 46%), linear-gradient(135deg, #f8fafc 0%, #eef2f7 52%, #e2e8f0 100%)',
    },
  ];
  const PV_THEME_META = [
    { id: 'auto', labelKey: 'ntThemeAuto', frame: '#cbd5e1', body: '#f8fafc' },
    { id: 'light', labelKey: 'light', frame: '#d8e5f8', body: '#ffffff' },
    { id: 'dark', labelKey: 'dark', frame: '#1c1d20', body: '#2b2c30' },
    { id: 'paper', labelKey: 'themePaper', frame: '#e3dac3', body: '#f7f1e3' },
    { id: 'rose', labelKey: 'themeRose', frame: '#f0dde2', body: '#fbf5f6' },
    { id: 'ocean', labelKey: 'themeOcean', frame: '#d6e6ec', body: '#f2f8fa' },
    { id: 'sunset', labelKey: 'themeSunset', frame: '#f0decb', body: '#fffaf5' },
    { id: 'solarized-light', labelKey: 'themeSolarizedLight', frame: '#e5dec9', body: '#fdf6e3' },
    { id: 'gruvbox-light', labelKey: 'themeGruvboxLight', frame: '#e2d2a8', body: '#fbf1c7' },
    { id: 'catppuccin-latte', labelKey: 'themeCatppuccinLatte', frame: '#dce0e8', body: '#eff1f5' },
    { id: 'midnight', labelKey: 'themeMidnight', frame: '#0b111e', body: '#151e31' },
    { id: 'forest', labelKey: 'themeForest', frame: '#0b140f', body: '#14211a' },
    { id: 'nord', labelKey: 'themeNord', frame: '#242933', body: '#333a47' },
    { id: 'amethyst', labelKey: 'themeAmethyst', frame: '#120f1a', body: '#211d30' },
    { id: 'solarized-dark', labelKey: 'themeSolarizedDark', frame: '#00232c', body: '#073642' },
    { id: 'gruvbox-dark', labelKey: 'themeGruvboxDark', frame: '#1d2021', body: '#32302f' },
    { id: 'catppuccin-mocha', labelKey: 'themeCatppuccinMocha', frame: '#11111b', body: '#1e1e2e' },
    { id: 'dracula', labelKey: 'themeDracula', frame: '#1e1f29', body: '#282a36' },
    { id: 'tokyo-night', labelKey: 'themeTokyoNight', frame: '#16161e', body: '#1f2335' },
    { id: 'one-dark', labelKey: 'themeOneDark', frame: '#21252b', body: '#2c313c' },
    { id: 'everforest', labelKey: 'themeEverforest', frame: '#232a2e', body: '#343f44' },
  ];
  const PV_ACCENTS = ['#1a73e8', '#7c3aed', '#0d9488', '#e11d48', '#d97706', '#2563eb', '#16a34a', '#64748b'];
  const PV_CHROME_STYLES = [
    { id: 'classic', labelKey: 'ntChromeClassic' },
    { id: 'floating', labelKey: 'ntChromeFloating' },
    { id: 'compact', labelKey: 'ntChromeCompact' },
  ];
  let ntBgCachePath = '', ntBgCacheUrl = '', ntBgLoadGen = 0, ntClockTimer = 0;

  function ntHostHue(host) {
    let h = 0;
    const s = String(host || 'x');
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 360;
    return h;
  }
  function pvSetKey(key, value) {
    config[key] = value;
    applyBrowserAppearance();
    renderBrowserAppearanceControls();
    send({ cmd: 'pv_set_config_key', key, value });
  }
  function pvReadImage(path) {
    return new Promise((res) => {
      const id = nextRead++;
      reads.set('i' + id, res);
      send({ cmd: 'pv_read_image', id, path });
    });
  }
  function applyBrowserAppearance() {
    const rawTheme = String(config.pvTheme || 'auto');
    const appEff = config.theme === 'system' ? osTheme : (THEMES.includes(config.theme) ? config.theme : 'light');
    const eff = rawTheme === 'auto' ? appEff : (THEMES.includes(rawTheme) ? rawTheme : appEff);
    const isDark = DARK_THEMES.includes(eff);
    if (browserWin()) {
      document.body.dataset.theme = isDark ? 'dark' : 'light';
      document.body.dataset.palette = eff;
      document.body.removeAttribute('data-pv-palette');
    } else if (rawTheme === 'auto') {
      document.body.removeAttribute('data-pv-palette');
      document.body.removeAttribute('data-pv-theme');
    } else {
      document.body.dataset.pvPalette = eff;
      document.body.dataset.pvTheme = isDark ? 'dark' : 'light';
    }

    const acc = /^#[0-9a-fA-F]{6}$/.test(config.pvAccent || '') ? config.pvAccent : '';
    if (acc) {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(acc.slice(i, i + 2), 16));
      const fg = 0.2126 * r + 0.7152 * g + 0.0722 * b > 145 ? '#141414' : '#ffffff';
      document.body.style.setProperty('--pv-accent', acc);
      document.body.style.setProperty('--pv-accent-fg', fg);
    } else {
      document.body.style.removeProperty('--pv-accent');
      document.body.style.removeProperty('--pv-accent-fg');
    }

    const chrome = $('#pv-chrome');
    if (chrome) {
      const cs = ['classic', 'floating', 'compact'].includes(config.pvChromeStyle) ? config.pvChromeStyle : 'classic';
      chrome.dataset.chromeStyle = cs;
    }

    const panel = $('#pv-bookmarks');
    if (!panel) return;
    const presetId = config.pvBgPreset == null ? 'damavand-dusk' : String(config.pvBgPreset);
    const preset = PV_WALLPAPERS.find((w) => w.id === presetId);
    const bgEl = $('#nt-bg');
    const blur = Math.min(24, Math.max(0, Number(config.pvBgBlur) || 0));
    const dim = config.pvBgDim == null
      ? (preset ? preset.defaultDim : 16)
      : Math.min(70, Math.max(0, Number(config.pvBgDim) || 0));
    panel.style.setProperty('--nt-dim', String(dim / 100));
    if (bgEl) {
      bgEl.style.filter = blur > 0 ? `blur(${blur}px)` : '';
      bgEl.style.transform = blur > 0 ? 'scale(1.05)' : '';
    }
    if (presetId === 'custom' && config.pvBgCustom) {
      panel.dataset.hasBg = '1';
      panel.dataset.ntTone = 'dark';
      const path = String(config.pvBgCustom);
      if (/^(data:|https?:)/i.test(path)) {
        if (bgEl) bgEl.style.backgroundImage = `url("${path.replace(/["\\]/g, '\\$&')}")`;
      } else if (path === ntBgCachePath && ntBgCacheUrl) {
        if (bgEl) bgEl.style.backgroundImage = `url("${ntBgCacheUrl}")`;
      } else {
        const gen = ++ntBgLoadGen;
        pvReadImage(path).then((img) => {
          if (gen !== ntBgLoadGen) return;
          if (img && img.data) {
            ntBgCachePath = path;
            ntBgCacheUrl = `data:${img.mime || 'image/png'};base64,${img.data}`;
            if (bgEl) bgEl.style.backgroundImage = `url("${ntBgCacheUrl}")`;
          }
        });
      }
    } else if (preset) {
      ntBgLoadGen++;
      panel.dataset.hasBg = '1';
      panel.dataset.ntTone = preset.tone;
      if (bgEl) bgEl.style.backgroundImage = preset.css;
    } else {
      ntBgLoadGen++;
      panel.removeAttribute('data-has-bg');
      panel.dataset.ntTone = isDark ? 'dark' : 'light';
      if (bgEl) bgEl.style.backgroundImage = '';
    }

    const showClock = config.pvNtShowClock !== false;
    const showSearch = config.pvNtShowSearch !== false;
    const showTop = config.pvNtShowTopSites !== false;
    const showBm = config.pvNtShowBookmarks !== false;
    const cardStyle = config.pvNtCardStyle === 'compact' ? 'compact' : 'cards';
    const hero = $('#nt-hero'); if (hero) hero.hidden = !showClock;
    const sw = $('#nt-search-wrap'); if (sw) sw.hidden = !showSearch;
    const ts = $('#nt-topsites-sec');
    if (ts) ts.hidden = !showTop || !(pvState.topSites && pvState.topSites.length);
    const bm = $('#nt-bm-sec'); if (bm) bm.hidden = !showBm && !pvBookmarksMode;
    panel.dataset.cardStyle = cardStyle;
    syncDashboardTheme();
  }

  function updateNtClock() {
    const clock = $('#nt-clock');
    const date = $('#nt-date');
    const greet = $('#nt-greeting');
    if (!clock) return;
    const now = new Date();
    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    clock.textContent = `${hh}:${mm}`;
    if (date) {
      try {
        const isFa = (config.lang || 'en') === 'fa';
        const fmt = new Intl.DateTimeFormat(isFa ? 'fa-IR-u-ca-persian' : 'en-US', {
          weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
        });
        date.textContent = fmt.format(now);
      } catch (_) {
        date.textContent = now.toDateString();
      }
    }
    if (greet) {
      const h = now.getHours();
      const key = h >= 5 && h < 12 ? 'ntGreetingMorning'
        : h >= 12 && h < 17 ? 'ntGreetingAfternoon'
          : h >= 17 && h < 22 ? 'ntGreetingEvening'
            : 'ntGreetingNight';
      greet.textContent = t(key);
    }
  }
  function renderNtTopSites() {
    const sec = $('#nt-topsites-sec');
    const box = $('#nt-topsites');
    if (!sec || !box) return;
    const items = (pvState.topSites || []).slice(0, 8);
    const show = config.pvNtShowTopSites !== false && items.length > 0;
    sec.hidden = !show;
    box.textContent = '';
    if (!show) return;
    for (const s of items) {
      const url = s.url || '';
      const host = s.host || url.replace(/^https?:\/\//, '').replace(/^www\./, '').split(/[/?#]/)[0];
      const tile = el('button', 'nt-ts-tile');
      tile.type = 'button';
      tile.title = url;
      const ico = el('div', 'nt-ts-icon');
      const hue = ntHostHue(host);
      const letter = (s.title || host.replace(/^(www|web|panel|app|m)\./i, '') || '?').trim().charAt(0).toUpperCase() || '?';
      if (s.favicon) {
        ico.classList.add('has-fav');
        const img = document.createElement('img');
        img.alt = '';
        img.src = s.favicon;
        img.onerror = () => {
          ico.classList.remove('has-fav');
          ico.style.background = `linear-gradient(135deg, hsl(${hue}, 58%, 50%), hsl(${(hue + 28) % 360}, 52%, 40%))`;
          ico.textContent = letter;
        };
        ico.appendChild(img);
      } else {
        ico.style.background = `linear-gradient(135deg, hsl(${hue}, 58%, 50%), hsl(${(hue + 28) % 360}, 52%, 40%))`;
        ico.textContent = letter;
      }
      const label = el('span', 'nt-ts-label', s.title || host);
      tile.append(ico, label);
      tile.onclick = () => send({ cmd: 'pv_navigate', url });
      tile.onauxclick = (e) => { if (e.button === 1) { e.preventDefault(); send({ cmd: 'pv_navigate', url, new_tab: true }); } };
      box.appendChild(tile);
    }
  }
  function submitNtSearch() {
    const inp = $('#nt-search');
    if (!inp) return;
    const raw = (inp.value || '').trim();
    if (!raw) return;
    const target = omniboxUrlLike(raw) ? omniboxNormalizeUrl(raw) : pvSearchUrl(raw);
    inp.value = '';
    send({ cmd: 'pv_navigate', url: target });
  }
  {
    const inp = $('#nt-search');
    if (inp) {
      inp.addEventListener('input', () => {
        clearTimeout(ntSuggestTimer);
        const q = (inp.value || '').trim();
        if (!q || omniboxUrlLike(q)) {
          closeNtSuggest();
          return;
        }
        const id = ++pvHistSeq;
        ntSuggestSeq = id;
        ntSuggestTimer = setTimeout(() => {
          send({
            cmd: 'pv_suggest', id, query: q,
            engine: config.searchEngine || 'google',
            hl: config.lang === 'fa' ? 'fa' : 'en',
          });
        }, 110);
      });
      inp.addEventListener('blur', () => setTimeout(closeNtSuggest, 120));
      inp.addEventListener('keydown', (e) => {
        const box = $('#nt-suggest');
        const open = box && !box.hidden && ntSuggestItems.length > 0;
        if (e.key === 'ArrowDown' && open) {
          e.preventDefault();
          ntSuggestIdx = (ntSuggestIdx + 1) % ntSuggestItems.length;
          renderNtSuggest(inp.value);
          return;
        }
        if (e.key === 'ArrowUp' && open) {
          e.preventDefault();
          ntSuggestIdx = ntSuggestIdx <= 0 ? ntSuggestItems.length - 1 : ntSuggestIdx - 1;
          renderNtSuggest(inp.value);
          return;
        }
        if (e.key === 'Escape' && open) {
          e.preventDefault();
          closeNtSuggest();
          return;
        }
        if (e.key === 'Enter') {
          e.preventDefault();
          if (open && ntSuggestIdx >= 0 && ntSuggestItems[ntSuggestIdx]) {
            inp.value = ntSuggestItems[ntSuggestIdx];
          }
          closeNtSuggest();
          submitNtSearch();
        }
      });
    }
    const go = $('#nt-search-go');
    if (go) go.onclick = () => { closeNtSuggest(); submitNtSearch(); };
    const engBtn = $('#nt-engine-btn');
    if (engBtn) {
      engBtn.onclick = (e) => {
        e.stopPropagation();
        const r = engBtn.getBoundingClientRect();
        closePvCtx();
        closeSplitPicker();
        const m = $('#pv-ctx');
        m.textContent = '';
        for (const [k, label] of Object.entries(PV_ENGINE_NAMES)) {
          const active = (config.searchEngine || 'google') === k;
          const b = el('button', 'pv-ctx-item', (active ? '✓ ' : '') + label);
          b.onclick = () => {
            closePvCtx();
            pvSetKey('searchEngine', k);
            const en = $('#nt-engine-name');
            if (en) en.textContent = label;
          };
          m.appendChild(b);
        }
        m.hidden = false;
        pvCtxOpen = true;
        const mr = m.getBoundingClientRect();
        m.style.left = Math.max(4, Math.min(r.left, window.innerWidth - mr.width - 4)) + 'px';
        m.style.top = Math.max(4, Math.min(r.bottom + 4, window.innerHeight - mr.height - 4)) + 'px';
        syncOverlay();
      };
    }
  }

  function renderThemeGridInto(containerId) {
    const box = document.getElementById(containerId);
    if (!box) return;
    const cur = String(config.pvTheme || 'auto');
    box.textContent = '';
    for (const item of PV_THEME_META) {
      const b = el('button', 'nt-theme-card' + (cur === item.id ? ' on' : ''));
      b.type = 'button';
      const sw = el('span', 'nt-theme-swatch');
      const top = document.createElement('i'); top.style.background = item.frame;
      const bot = document.createElement('i'); bot.style.background = item.body;
      sw.append(top, bot);
      b.append(sw, el('span', '', t(item.labelKey)));
      b.onclick = () => pvSetKey('pvTheme', item.id);
      box.appendChild(b);
    }
  }
  function renderAccentRowInto(containerId) {
    const box = document.getElementById(containerId);
    if (!box) return;
    const cur = String(config.pvAccent || '').toLowerCase();
    box.textContent = '';
    for (const hex of PV_ACCENTS) {
      const d = el('button', 'nt-acc-dot' + (cur === hex ? ' on' : ''));
      d.type = 'button';
      d.style.background = hex;
      d.title = hex;
      d.onclick = () => pvSetKey('pvAccent', hex);
      box.appendChild(d);
    }
    const picker = document.createElement('input');
    picker.type = 'color';
    picker.className = 'nt-acc-picker';
    picker.value = /^#[0-9a-f]{6}$/.test(cur) ? cur : '#1a73e8';
    picker.title = t('accentCustom');
    picker.oninput = (e) => {
      config.pvAccent = e.target.value;
      applyBrowserAppearance();
    };
    picker.onchange = (e) => pvSetKey('pvAccent', e.target.value);
    box.appendChild(picker);
    const rst = el('button', 'pb-btn', t('accentReset'));
    rst.type = 'button';
    rst.onclick = () => pvSetKey('pvAccent', '');
    box.appendChild(rst);
  }
  function renderChromeSegInto(containerId) {
    const box = document.getElementById(containerId);
    if (!box) return;
    const cur = ['classic', 'floating', 'compact'].includes(config.pvChromeStyle) ? config.pvChromeStyle : 'classic';
    box.textContent = '';
    for (const item of PV_CHROME_STYLES) {
      const b = el('button', cur === item.id ? 'on' : '', t(item.labelKey));
      b.type = 'button';
      b.onclick = () => pvSetKey('pvChromeStyle', item.id);
      box.appendChild(b);
    }
  }
  function renderWallGridInto(containerId) {
    const box = document.getElementById(containerId);
    if (!box) return;
    const cur = config.pvBgPreset == null ? 'damavand-dusk' : String(config.pvBgPreset);
    box.textContent = '';
    for (const w of PV_WALLPAPERS) {
      const b = el('button', 'nt-wall-item' + (cur === w.id ? ' on' : ''));
      b.type = 'button';
      b.style.backgroundImage = w.css;
      b.title = t(w.labelKey);
      b.appendChild(el('span', 'nt-wall-lbl', t(w.labelKey)));
      b.onclick = () => {
        config.pvBgPreset = w.id;
        config.pvBgDim = w.defaultDim;
        applyBrowserAppearance();
        renderBrowserAppearanceControls();
        send({ cmd: 'pv_set_config_key', key: 'pvBgPreset', value: w.id });
        send({ cmd: 'pv_set_config_key', key: 'pvBgDim', value: w.defaultDim });
      };
      box.appendChild(b);
    }
  }
  function renderBrowserAppearanceControls() {
    renderThemeGridInto('nt-theme-grid');
    renderThemeGridInto('pbs-theme-grid');
    renderAccentRowInto('nt-accent-row');
    renderAccentRowInto('pbs-accent-row');
    renderChromeSegInto('nt-chrome-style');
    renderChromeSegInto('pbs-chrome-style');
    renderWallGridInto('nt-wall-grid');
    renderWallGridInto('pbs-wall-grid');
    const blur = Math.min(24, Math.max(0, Number(config.pvBgBlur) || 0));
    const preset = PV_WALLPAPERS.find((w) => w.id === (config.pvBgPreset == null ? 'damavand-dusk' : String(config.pvBgPreset)));
    const dim = config.pvBgDim == null ? (preset ? preset.defaultDim : 16) : Math.min(70, Math.max(0, Number(config.pvBgDim) || 0));
    for (const id of ['nt-blur', 'pbs-blur']) { const s = document.getElementById(id); if (s) s.value = String(blur); }
    for (const id of ['nt-blur-val', 'pbs-blur-val']) { const s = document.getElementById(id); if (s) s.textContent = blur + 'px'; }
    for (const id of ['nt-dim', 'pbs-dim']) { const s = document.getElementById(id); if (s) s.value = String(dim); }
    for (const id of ['nt-dim-val', 'pbs-dim-val']) { const s = document.getElementById(id); if (s) s.textContent = dim + '%'; }
    const pairs = [
      [['nt-tog-clock', 'pbs-tog-clock'], config.pvNtShowClock !== false],
      [['nt-tog-search', 'pbs-tog-search'], config.pvNtShowSearch !== false],
      [['nt-tog-topsites', 'pbs-tog-topsites'], config.pvNtShowTopSites !== false],
      [['nt-tog-bookmarks', 'pbs-tog-bookmarks'], config.pvNtShowBookmarks !== false],
    ];
    for (const [ids, val] of pairs) {
      for (const id of ids) { const c = document.getElementById(id); if (c) c.checked = val; }
    }
    const cs = config.pvNtCardStyle === 'compact' ? 'compact' : 'cards';
    for (const id of ['nt-card-style', 'pbs-card-style']) { const s = document.getElementById(id); if (s) s.value = cs; }
    const td = $('#nt-tog-dash'); if (td) td.checked = !!config.pvDashEnabled;
  }
  function openNtDrawer() {
    renderBrowserAppearanceControls();
    const d = $('#nt-drawer'), sc = $('#nt-drawer-scrim');
    if (d) d.hidden = false;
    if (sc) sc.hidden = false;
  }
  function closeNtDrawer() {
    const d = $('#nt-drawer'), sc = $('#nt-drawer-scrim');
    if (d) d.hidden = true;
    if (sc) sc.hidden = true;
  }
  {
    const btn = $('#nt-customize-btn');
    if (btn) btn.onclick = () => { const d = $('#nt-drawer'); if (d && !d.hidden) closeNtDrawer(); else openNtDrawer(); };
    const cls = $('#nt-drawer-close'); if (cls) cls.onclick = closeNtDrawer;
    const sc = $('#nt-drawer-scrim'); if (sc) sc.onclick = closeNtDrawer;
    const obs = $('#nt-open-bsettings'); if (obs) obs.onclick = () => { closeNtDrawer(); openBrowserSettings('appearance'); };
    const vt = $('#nt-view-toggle');
    if (vt) vt.onclick = () => pvSetKey('pvNtCardStyle', config.pvNtCardStyle === 'compact' ? 'cards' : 'compact');
    for (const id of ['nt-wall-pick', 'pbs-wall-pick']) {
      const b = document.getElementById(id);
      if (b) b.onclick = () => send({ cmd: 'pv_pick_bg' });
    }
    for (const id of ['nt-wall-clear', 'pbs-wall-clear']) {
      const b = document.getElementById(id);
      if (b) b.onclick = () => pvSetKey('pvBgPreset', 'none');
    }
    for (const id of ['nt-blur', 'pbs-blur']) {
      const s = document.getElementById(id);
      if (!s) continue;
      s.oninput = (e) => {
        config.pvBgBlur = Number(e.target.value);
        for (const vid of ['nt-blur-val', 'pbs-blur-val']) { const elv = document.getElementById(vid); if (elv) elv.textContent = config.pvBgBlur + 'px'; }
        applyBrowserAppearance();
      };
      s.onchange = (e) => pvSetKey('pvBgBlur', Number(e.target.value));
    }
    for (const id of ['nt-dim', 'pbs-dim']) {
      const s = document.getElementById(id);
      if (!s) continue;
      s.oninput = (e) => {
        config.pvBgDim = Number(e.target.value);
        for (const vid of ['nt-dim-val', 'pbs-dim-val']) { const elv = document.getElementById(vid); if (elv) elv.textContent = config.pvBgDim + '%'; }
        applyBrowserAppearance();
      };
      s.onchange = (e) => pvSetKey('pvBgDim', Number(e.target.value));
    }
    const toggleMap = [
      ['nt-tog-clock', 'pvNtShowClock'], ['pbs-tog-clock', 'pvNtShowClock'],
      ['nt-tog-search', 'pvNtShowSearch'], ['pbs-tog-search', 'pvNtShowSearch'],
      ['nt-tog-topsites', 'pvNtShowTopSites'], ['pbs-tog-topsites', 'pvNtShowTopSites'],
      ['nt-tog-bookmarks', 'pvNtShowBookmarks'], ['pbs-tog-bookmarks', 'pvNtShowBookmarks'],
    ];
    for (const [id, key] of toggleMap) {
      const c = document.getElementById(id);
      if (c) c.onchange = (e) => pvSetKey(key, e.target.checked);
    }
    for (const id of ['nt-card-style', 'pbs-card-style']) {
      const s = document.getElementById(id);
      if (s) s.onchange = (e) => pvSetKey('pvNtCardStyle', e.target.value);
    }
    const bmPanel = $('#pv-bookmarks');
    if (bmPanel && window.ResizeObserver) {
      new ResizeObserver(() => bmPanel.classList.toggle('narrow', bmPanel.clientWidth > 0 && bmPanel.clientWidth < 560)).observe(bmPanel);
    }
    ntClockTimer = setInterval(() => {
      const p = $('#pv-bookmarks');
      if (p && !p.hidden) {
        updateNtClock();
        if (config.pvDashEnabled) renderDashboardStatusTexts();
      }
    }, 15000);
  }

  // ============================================================================
  // Hermes Browser Dashboard (scheduled AI HTML New Tab with live theme CSS sync)
  // ============================================================================
  let pvDashState = {
    hasHtml: false, url: '', running: false, startedAt: 0,
    lastGeneratedAt: 0, nextRefreshAt: 0, lastDurationMs: 0, lastError: '', version: 0,
  };
  let pvDashFetched = false;
  let pvDashLoadedUrl = '';
  let pvDashDirtyPrompt = false;

  const DASH_EXAMPLES = {
    news: {
      en: 'Fetch the top 6 AI & technology stories, Tehran weather, and USD/EUR/Gold rates. Display them in clean, scannable frosted glass cards with clickable source links.',
      fa: '۶ خبر مهم هوش مصنوعی و تکنولوژی روز، وضعیت آب‌وهوای تهران و نرخ دلار/یورو/طلا را بگیر و در کارت‌های شیشه‌ای مرتب با لینک‌های قابل کلیک نمایش بده.',
    },
    work: {
      en: 'Build a daily work hub with a clean greeting, key today focus notes, quick links to GitHub, Hacker News, and Calendar, plus latest top dev headlines.',
      fa: 'یک میز کار روزانه شامل خوش‌آمدگویی، مهم‌ترین تیترهای دنیای برنامه‌نویسی، لینک‌های سریع به گیت‌هاب و تقویم و بخش یادداشت سریع بساز.',
    },
  };

  function dashFmtRelTime(unixSec) {
    const s = Number(unixSec) || 0;
    if (!s) return t('dashNever');
    const diff = Math.max(0, Math.floor(Date.now() / 1000) - s);
    if (diff < 60) return t('dashJustNow');
    if (diff < 3600) return Math.floor(diff / 60) + t('dashMinAgo');
    if (diff < 86400) return Math.floor(diff / 3600) + t('dashHrAgo');
    return Math.floor(diff / 86400) + t('dashDayAgo');
  }
  function dashFmtAbsTime(unixSec) {
    const s = Number(unixSec) || 0;
    if (!s) return t('dashNever');
    try {
      const dt = new Date(s * 1000);
      const loc = (config.lang || 'en') === 'fa' ? 'fa-IR-u-ca-persian' : 'en-US';
      return new Intl.DateTimeFormat(loc, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(dt);
    } catch (_) {
      return new Date(s * 1000).toLocaleString();
    }
  }
  function dashEffectiveThemePayload() {
    const rawTheme = String(config.pvTheme || 'auto');
    const appEff = config.theme === 'system' ? osTheme : (THEMES.includes(config.theme) ? config.theme : 'light');
    const eff = rawTheme === 'auto' ? appEff : (THEMES.includes(rawTheme) ? rawTheme : appEff);
    const isDark = DARK_THEMES.includes(eff);
    const panel = $('#pv-bookmarks');
    const cs = panel ? getComputedStyle(panel) : getComputedStyle(document.body);
    const rootCs = getComputedStyle(document.documentElement);
    const g = (name, fb = '') => (cs.getPropertyValue(name) || '').trim() || fb;
    const presetId = config.pvBgPreset == null ? 'damavand-dusk' : String(config.pvBgPreset);
    const preset = PV_WALLPAPERS.find((w) => w.id === presetId);
    const bgEl = $('#nt-bg');
    const hasBg = !!(panel && panel.dataset.hasBg === '1');
    const bgTone = (panel && panel.dataset.ntTone) || (isDark ? 'dark' : 'light');
    const blur = Math.min(24, Math.max(0, Number(config.pvBgBlur) || 0));
    const dim = config.pvBgDim == null ? (preset ? preset.defaultDim : 16) : Math.min(70, Math.max(0, Number(config.pvBgDim) || 0));
    let wpImg = 'none';
    if (hasBg) {
      if (bgEl && bgEl.style.backgroundImage) wpImg = bgEl.style.backgroundImage;
      else if (preset) wpImg = preset.css;
    }
    const accentRaw = /^#[0-9a-fA-F]{6}$/.test(config.pvAccent || '') ? config.pvAccent : '';
    const accent = accentRaw || g('--accent', isDark ? '#8ab4f8' : '#1a73e8');
    let accentFg = '#ffffff';
    if (/^#[0-9a-fA-F]{6}$/.test(accent)) {
      const [r, gr, b] = [1, 3, 5].map((i) => parseInt(accent.slice(i, i + 2), 16));
      accentFg = 0.2126 * r + 0.7152 * gr + 0.0722 * b > 145 ? '#141414' : '#ffffff';
    }
    const isFa = (config.lang || 'en') === 'fa';
    const font = (rootCs.getPropertyValue('--font') || '').trim();
    const mono = (rootCs.getPropertyValue('--mono') || '').trim();
    const ok = (isDark || (hasBg && bgTone === 'dark')) ? '#4ade80' : '#16a34a';
    const warn = (isDark || (hasBg && bgTone === 'dark')) ? '#fbbf24' : '#d97706';
    const err = (isDark || (hasBg && bgTone === 'dark')) ? '#f87171' : '#dc2626';
    const info = (isDark || (hasBg && bgTone === 'dark')) ? '#60a5fa' : '#2563eb';
    const bg = g('--bg', isDark ? '#181818' : '#f0f0f0');
    const side = g('--side', bg);
    const card = g('--card', isDark ? '#1e1e1e' : '#f5f5f5');
    const border = g('--border', isDark ? '#2e2e2e' : '#e0e0e0');
    const border2 = g('--border2', border);
    const text = g('--text', isDark ? '#f0f0f0' : '#111111');
    const muted = g('--muted', isDark ? '#a6a6a6' : '#5f6368');
    const hover = g('--hover', isDark ? '#292929' : '#e7e7e7');
    const active = g('--active', hover);
    const inputBg = g('--input-bg', card);
    const rim = g('--rim', border);
    const hbFg = g('--nt-fg', text);
    const hbMuted = g('--nt-muted', muted);
    const hbGlass = g('--nt-glass', card);
    const hbGlassStrong = g('--nt-glass-strong', inputBg);
    const hbGlassHover = g('--nt-glass-hover', hover);
    const hbLine = g('--nt-line', border);
    const hbShadow = g('--nt-shadow', '0 8px 28px rgba(0, 0, 0, 0.08)');
    return {
      type: 'hermes-dash-theme',
      attrs: {
        'data-theme': isDark ? 'dark' : 'light',
        'data-palette': eff,
        'data-has-bg': hasBg ? '1' : '0',
        'data-bg-tone': bgTone,
        lang: isFa ? 'fa' : 'en',
        dir: isFa ? 'rtl' : 'ltr',
      },
      vars: {
        'color-scheme': isDark ? 'dark' : 'light',
        '--hb-bg': bg, '--hb-side': side, '--hb-surface': card, '--hb-card': card,
        '--hb-surface-alt': side, '--hb-input-bg': inputBg, '--hb-hover': hover, '--hb-active': active,
        '--hb-border': border, '--hb-border-subtle': border2, '--hb-rim': rim,
        '--hb-text': text, '--hb-muted': muted,
        '--hb-accent': accent, '--hb-accent-fg': accentFg,
        '--hb-accent-soft': `color-mix(in srgb, ${accent} 18%, transparent)`,
        '--hb-fg': hbFg, '--hb-fg-muted': hbMuted,
        '--hb-glass': hbGlass, '--hb-glass-strong': hbGlassStrong, '--hb-glass-hover': hbGlassHover,
        '--hb-line': hbLine, '--hb-shadow': hbShadow,
        '--hb-wallpaper-image': wpImg,
        '--hb-wallpaper-blur': blur + 'px',
        '--hb-wallpaper-scale': blur > 0 ? '1.05' : '1',
        '--hb-wallpaper-dim': String(dim / 100),
        '--hb-font': font, '--hb-mono': mono,
        '--hb-ok': ok, '--hb-warn': warn, '--hb-err': err, '--hb-info': info,
        '--bg': bg, '--side': side, '--card': card, '--border': border, '--border2': border2,
        '--text': text, '--muted': muted, '--hover': hover, '--active': active,
        '--input-bg': inputBg, '--rim': rim, '--accent': accent,
        '--nt-fg': hbFg, '--nt-muted': hbMuted, '--nt-glass': hbGlass,
        '--nt-glass-strong': hbGlassStrong, '--nt-glass-hover': hbGlassHover,
        '--nt-line': hbLine, '--nt-shadow': hbShadow,
        '--font': font, '--mono': mono,
      },
    };
  }
  function syncDashboardTheme() {
    const frame = $('#nt-dash-frame');
    if (!frame || !frame.contentWindow) return;
    try { frame.contentWindow.postMessage(dashEffectiveThemePayload(), '*'); } catch (_) {}
  }
  function renderDashboardStatusTexts() {
    const dot = $('#nt-dash-status-dot');
    const txt = $('#nt-dash-status-text');
    const rbtn = $('#nt-dash-refresh-btn');
    const st = pvDashState || {};
    if (dot) {
      dot.classList.toggle('busy', !!st.running);
      dot.classList.toggle('err', !st.running && !!st.lastError);
      dot.classList.toggle('ok', !st.running && !st.lastError && !!st.hasHtml);
    }
    if (rbtn) {
      rbtn.classList.toggle('spinning', !!st.running);
      rbtn.title = t(st.running ? 'dashCancel' : 'dashRefreshNow');
    }
    if (txt) {
      if (st.running) txt.textContent = t('dashStatusRunning');
      else if (st.lastError) txt.textContent = t('dashStatusError');
      else if (st.lastGeneratedAt) txt.textContent = t('dashUpdatedAgo') + ' ' + dashFmtRelTime(st.lastGeneratedAt);
      else txt.textContent = t('dashStatusIdle');
    }
  }
  function renderDashboardView() {
    const frame = $('#nt-dash-frame');
    const empty = $('#nt-dash-empty');
    if (!frame || !empty) return;
    const st = pvDashState || {};
    const hasPrompt = !!(config.pvDashPrompt && String(config.pvDashPrompt).trim());
    if (st.hasHtml && st.url) {
      empty.hidden = true;
      frame.hidden = false;
      if (st.url !== pvDashLoadedUrl) {
        pvDashLoadedUrl = st.url;
        frame.src = st.url;
      }
    } else {
      frame.hidden = true;
      empty.hidden = false;
      const desc = $('#nt-dash-empty-desc');
      const spin = $('#nt-dash-spinner');
      const errBox = $('#nt-dash-empty-err');
      const genBtn = $('#nt-dash-empty-gen');
      const cancelBtn = $('#nt-dash-empty-cancel');
      if (spin) spin.hidden = !st.running;
      if (errBox) {
        errBox.hidden = !st.lastError;
        errBox.textContent = st.lastError || '';
      }
      if (desc) {
        desc.textContent = st.running
          ? t('dashEmptyRunning')
          : (hasPrompt ? t('dashEmptyReady') : t('dashEmptyNoPrompt'));
      }
      if (genBtn) { genBtn.hidden = !!st.running || !hasPrompt; }
      if (cancelBtn) { cancelBtn.hidden = !st.running; }
    }
    renderDashboardStatusTexts();
  }
  function syncDashboardSettingsPane() {
    const en = $('#pbs-dash-enabled');
    if (en) en.checked = !!config.pvDashEnabled;
    const pr = $('#pbs-dash-prompt');
    if (pr && !pvDashDirtyPrompt && document.activeElement !== pr) {
      pr.value = config.pvDashPrompt || '';
    }
    const hrs = Number(config.pvDashIntervalHours) || 6;
    const inv = $('#pbs-dash-interval');
    if (inv && document.activeElement !== inv) inv.value = String(hrs);
    document.querySelectorAll('.pbs-dash-hr').forEach((b) => {
      b.classList.toggle('on', Number(b.dataset.hours) === hrs);
    });
    const st = pvDashState || {};
    const badge = $('#pbs-dash-badge');
    if (badge) {
      badge.classList.remove('ok', 'busy', 'err');
      if (st.running) { badge.classList.add('busy'); badge.textContent = t('dashStatusRunning'); }
      else if (st.lastError) { badge.classList.add('err'); badge.textContent = t('dashStatusError'); }
      else if (st.hasHtml) { badge.classList.add('ok'); badge.textContent = t('dashStatusReady'); }
      else { badge.textContent = t('dashStatusIdle'); }
    }
    const last = $('#pbs-dash-last');
    if (last) last.textContent = st.lastGeneratedAt ? `${dashFmtAbsTime(st.lastGeneratedAt)} (${dashFmtRelTime(st.lastGeneratedAt)})` : t('dashNever');
    const durWrap = $('#pbs-dash-dur-wrap');
    const dur = $('#pbs-dash-dur');
    if (durWrap && dur) {
      const ms = Number(st.lastDurationMs) || 0;
      durWrap.hidden = ms <= 0;
      dur.textContent = ms < 1000 ? `${ms}ms` : `${(ms / 1000).toFixed(1)}s`;
    }
    const next = $('#pbs-dash-next');
    if (next) {
      if (config.pvDashEnabled && (config.pvDashPrompt || '').trim() && st.nextRefreshAt) {
        next.textContent = `${t('dashNextUpdate')} ${dashFmtAbsTime(st.nextRefreshAt)}`;
      } else {
        next.textContent = '';
      }
    }
    const err = $('#pbs-dash-err');
    if (err) { err.hidden = !st.lastError; err.textContent = st.lastError || ''; }
    const rb = $('#pbs-dash-refresh'); if (rb) rb.disabled = !!st.running || !(config.pvDashPrompt || '').trim();
    const cb = $('#pbs-dash-cancel'); if (cb) cb.hidden = !st.running;
  }
  window.__pvDashboardState = (st) => {
    if (!st || typeof st !== 'object') return;
    pvDashFetched = true;
    pvDashState = st;
    if (typeof st.hasPrompt === 'boolean' && !st.hasPrompt && !(config.pvDashPrompt || '').trim()) {
      // keep config as-is
    }
    const bmPanel = $('#pv-bookmarks');
    if (bmPanel && !bmPanel.hidden && bmPanel.dataset.dash === '1') {
      renderDashboardView();
    } else {
      renderDashboardStatusTexts();
    }
    const pane = $('#pbs-pane-dashboard');
    if (pane && !pane.hidden) syncDashboardSettingsPane();
  };
  window.__pvDashboardPromptPreview = (text) => {
    const pre = $('#pbs-dash-ctx-pre');
    if (pre) pre.textContent = String(text || '');
  };
  window.addEventListener('message', (e) => {
    const frame = $('#nt-dash-frame');
    if (!frame || e.source !== frame.contentWindow) return;
    const d = e.data;
    if (!d || typeof d !== 'object') return;
    if (d.type === 'hermes-dash-ready') {
      syncDashboardTheme();
    } else if (d.type === 'hermes-dash-nav') {
      const url = String(d.url || '').trim();
      if (/^(https?|hermes):/i.test(url)) {
        send({ cmd: 'pv_navigate', url, new_tab: !!d.newTab });
      }
    } else if (d.type === 'hermes-dash-refresh') {
      send({ cmd: 'pv_dash_refresh' });
    } else if (d.type === 'hermes-dash-settings') {
      openBrowserSettings('dashboard');
    }
  });
  {
    const frame = $('#nt-dash-frame');
    if (frame) frame.addEventListener('load', () => syncDashboardTheme());
    const togDrawer = $('#nt-tog-dash');
    if (togDrawer) togDrawer.onchange = (e) => pvSetKey('pvDashEnabled', e.target.checked);
    const cfgDrawer = $('#nt-dash-drawer-cfg');
    if (cfgDrawer) cfgDrawer.onclick = () => { closeNtDrawer(); openBrowserSettings('dashboard'); };
    const barRef = $('#nt-dash-refresh-btn');
    if (barRef) barRef.onclick = () => send({ cmd: pvDashState.running ? 'pv_dash_cancel' : 'pv_dash_refresh' });
    const barSet = $('#nt-dash-settings-btn');
    if (barSet) barSet.onclick = () => openBrowserSettings('dashboard');
    const empGen = $('#nt-dash-empty-gen');
    if (empGen) empGen.onclick = () => send({ cmd: 'pv_dash_refresh' });
    const empCancel = $('#nt-dash-empty-cancel');
    if (empCancel) empCancel.onclick = () => send({ cmd: 'pv_dash_cancel' });
    const empCfg = $('#nt-dash-empty-cfg');
    if (empCfg) empCfg.onclick = () => openBrowserSettings('dashboard');

    const pbsEn = $('#pbs-dash-enabled');
    if (pbsEn) pbsEn.onchange = (e) => pvSetKey('pvDashEnabled', e.target.checked);
    const pbsPr = $('#pbs-dash-prompt');
    if (pbsPr) pbsPr.addEventListener('input', () => { pvDashDirtyPrompt = true; });
    const pbsInv = $('#pbs-dash-interval');
    if (pbsInv) {
      pbsInv.addEventListener('change', () => {
        const hrs = Math.min(168, Math.max(1, Number(pbsInv.value) || 6));
        pbsInv.value = String(hrs);
        document.querySelectorAll('.pbs-dash-hr').forEach((b) => b.classList.toggle('on', Number(b.dataset.hours) === hrs));
        pvSetKey('pvDashIntervalHours', hrs);
      });
    }
    document.querySelectorAll('.pbs-dash-hr').forEach((b) => {
      b.onclick = () => {
        const hrs = Number(b.dataset.hours) || 6;
        if (pbsInv) pbsInv.value = String(hrs);
        document.querySelectorAll('.pbs-dash-hr').forEach((x) => x.classList.toggle('on', x === b));
        pvSetKey('pvDashIntervalHours', hrs);
      };
    });
    document.querySelectorAll('[data-dash-example]').forEach((b) => {
      b.onclick = () => {
        const key = b.dataset.dashExample;
        const ex = DASH_EXAMPLES[key];
        if (!ex || !pbsPr) return;
        pbsPr.value = (config.lang || 'en') === 'fa' ? ex.fa : ex.en;
        pvDashDirtyPrompt = true;
        pbsPr.focus();
      };
    });
    const flashSaved = () => {
      const sv = $('#pbs-dash-saved');
      if (!sv) return;
      sv.hidden = false;
      setTimeout(() => { sv.hidden = true; }, 1800);
    };
    const saveDash = (refresh) => {
      const prompt = pbsPr ? pbsPr.value : (config.pvDashPrompt || '');
      const intervalHours = Math.min(168, Math.max(1, Number(pbsInv && pbsInv.value) || Number(config.pvDashIntervalHours) || 6));
      const enabled = pbsEn ? pbsEn.checked : !!config.pvDashEnabled;
      pvDashDirtyPrompt = false;
      config.pvDashEnabled = enabled;
      config.pvDashPrompt = prompt;
      config.pvDashIntervalHours = intervalHours;
      send({ cmd: 'pv_dash_save', enabled, prompt, intervalHours, refresh: !!refresh });
      syncDashboardSettingsPane();
      flashSaved();
    };
    const pbsSave = $('#pbs-dash-save');
    if (pbsSave) pbsSave.onclick = () => saveDash(false);
    const pbsSaveGen = $('#pbs-dash-save-gen');
    if (pbsSaveGen) pbsSaveGen.onclick = () => saveDash(true);
    const pbsRef = $('#pbs-dash-refresh');
    if (pbsRef) pbsRef.onclick = () => send({ cmd: 'pv_dash_refresh' });
    const pbsCancel = $('#pbs-dash-cancel');
    if (pbsCancel) pbsCancel.onclick = () => send({ cmd: 'pv_dash_cancel' });
    const pbsOpenNt = $('#pbs-dash-open-nt');
    if (pbsOpenNt) pbsOpenNt.onclick = () => send({ cmd: 'pv_new_tab' });
    const details = $('#pbs-dash-ctx-details');
    if (details) {
      details.addEventListener('toggle', () => {
        if (!details.open) return;
        const prompt = pbsPr ? pbsPr.value : (config.pvDashPrompt || '');
        const intervalHours = Math.min(168, Math.max(1, Number(pbsInv && pbsInv.value) || Number(config.pvDashIntervalHours) || 6));
        send({ cmd: 'pv_dash_preview_prompt', prompt, intervalHours });
      });
    }
  }
  if (!browserWin()) {
    window.__askHermesFromBrowser = (prompt) => {
      if (pvState.open && pvState.fill) send({ cmd: 'pv_fill' });
      hideSettings();
      sendToHermes(prompt);
    };
  }
  window.__pvTogglePanel = (name) => {
    if (name === 'history') {
      if (pvHistOpen) closeHistoryPanel(); else openHistoryPanel();
    } else if (name === 'downloads') {
      if (pvDlOpen) closeDownloadsPanel(); else openDownloadsPanel();
    }
  };
  window.__pvFullscreen = (on) => document.body.classList.toggle('pv-htmlfs', !!on);
  // When the live web page is moved into the floating PiP window, the main browser pane is
  // empty; draw a themed card (same rect as the hidden native page host) instead of a bare
  // white rectangle. Coordinates come from Rust in device px and `zoom` compensates for the
  // chat webview zoom, exactly like the HTML browser chrome/panels.
  let pvHostRect = null;
  let pvPipCard = null;
  function ensurePipCard() {
    if (pvPipCard) return pvPipCard;
    const card = document.createElement('div');
    card.id = 'pv-pip-card';
    card.hidden = true;
    const box = document.createElement('div');
    box.className = 'pv-pip-card-box';
    const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    icon.setAttribute('width', '30');
    icon.setAttribute('height', '30');
    icon.setAttribute('viewBox', '0 0 24 24');
    icon.setAttribute('fill', 'none');
    icon.setAttribute('stroke', 'currentColor');
    icon.setAttribute('stroke-width', '1.4');
    icon.setAttribute('stroke-linejoin', 'round');
    icon.setAttribute('aria-hidden', 'true');
    const r1 = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    r1.setAttribute('x', '2'); r1.setAttribute('y', '4'); r1.setAttribute('width', '20'); r1.setAttribute('height', '14'); r1.setAttribute('rx', '2.5');
    const r2 = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    r2.setAttribute('x', '12'); r2.setAttribute('y', '11'); r2.setAttribute('width', '8'); r2.setAttribute('height', '5.5'); r2.setAttribute('rx', '1.3');
    r2.setAttribute('fill', 'currentColor'); r2.setAttribute('stroke', 'none');
    icon.append(r1, r2);
    const title = document.createElement('div');
    title.className = 'pv-pip-card-title';
    title.dataset.i18n = 'pipPlaying';
    title.textContent = t('pipPlaying');
    const back = document.createElement('button');
    back.type = 'button';
    back.id = 'pv-pip-card-back';
    back.dataset.i18n = 'pipBackToTab';
    back.textContent = t('pipBackToTab');
    back.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const pip = pvState && pvState.pip;
      if (pip && pip.tab != null) send({ cmd: 'pv_select_tab', tab: pip.tab });
    });
    box.append(icon, title, back);
    card.appendChild(box);
    document.body.appendChild(card);
    pvPipCard = card;
    return card;
  }
  function renderPipCard() {
    const card = ensurePipCard();
    const pip = pvState && pvState.pip;
    const open = browserWin() || (pvState && pvState.open);
    const show = !!(pip && pip.web && pip.active && open && pvHostRect);
    card.hidden = !show;
    if (!show) return;
    card.style.left = pvHostRect.x + 'px';
    card.style.top = pvHostRect.y + 'px';
    card.style.width = pvHostRect.w + 'px';
    card.style.height = pvHostRect.h + 'px';
  }
  window.__previewHostRect = (x, y, w, h) => {
    pvHostRect = { x: x, y: y, w: w, h: h };
    renderPipCard();
  };
  window.__previewState = (state) => {
    const metaSkipped = !!(state && state.metaSkipped && pvMetaRendered);
    if (state && state.metaSkipped && pvState) {
      for (const k of ['bookmarks', 'bookmarkFolders', 'topSites', 'creds']) {
        if (!(k in state) && k in pvState) state[k] = pvState[k];
      }
    }
    pvState = state || pvState;
    if (state && typeof state.windowId === 'number') pvWindowId = state.windowId;
    if (state && 'isDetachedWindow' in state) {
      pvIsDetachedWin = !!state.isDetachedWindow;
      if (pvIsDetachedWin) document.body.dataset.detachedWin = '1';
      else delete document.body.dataset.detachedWin;
    }
    if (state && state.hostRect) pvHostRect = state.hostRect;
    if ('overlay' in pvState) pvOverlaySent = !!pvState.overlay;
    if (pvState.width) pvW = rawPvW(pvState.width);
    renderPvChrome(!metaSkipped);
    renderSplitPicker();
    renderPipCard();
    if (!metaSkipped) pvMetaRendered = true;
    syncOverlay();
  };
  window.__previewSpace = (open, width) => {
    if (width) pvW = rawPvW(width);
    config.previewWidth = pvW;
    pvState.open = !!open;
    applyPvWidth();
    if (!open) renderPvChrome();
  };
  window.__previewSave = () => saveConfig();
  window.__focusAddress = () => {
    const path = $('#pv-path');
    if (path && !path.hidden && !path.readOnly) { path.focus(); path.select(); return; }
    const addr = $('#pv-address');
    if (!addr || $('#pv-urlwrap').hidden) return;
    addr.focus();
    addr.select();
  };
  $('#preview-btn').onclick = () => send({ cmd: 'preview_toggle' });
  $('#wc-full').onclick = () => send({ cmd: 'win', action: 'full' });
  $('#pv-pane-close').onclick = () => send({ cmd: 'pv_close_pane' });
  $('#pv-ctx-chip').onclick = (e) => {
    e.stopPropagation();
    const active = (pvState.tabs || []).find((tab) => tab.active);
    const c = active && !active.private && active.kind === 'web' && active.container > 0 ? pvContainer(active.container) : null;
    if (c) openPvContainerMenu($('#pv-ctx-chip'), c);
  };
  $('#pv-newtab').onclick = () => {
    const addr = $('#pv-address');
    addr.value = '';
    setAddressView('');
    send({ cmd: 'pv_new_tab' });
    setTimeout(() => addr.focus(), 60);
  };
  $('#pv-newtab').oncontextmenu = (e) => {
    if (!pvContainers().length) return;
    e.preventDefault();
    e.stopPropagation();
    closePvCtx();
    closeSplitPicker();
    const m = $('#pv-ctx');
    m.textContent = '';
    const add = (c, none) => {
      const b = el('button', 'pv-ctx-item');
      const dl = el('span', 'dotlbl');
      const dot = el('span', 'pv-ctx-dot' + (none ? ' none' : ''));
      if (!none) dot.style.background = pvCtxColor(c);
      dl.append(dot, document.createTextNode(none ? t('containerNone') : c.name));
      b.appendChild(dl);
      b.onclick = () => { closePvCtx(); send({ cmd: 'pv_new_tab_in', container: none ? 0 : c.id }); };
      m.appendChild(b);
    };
    add(null, true);
    for (const c of pvContainers()) add(c, false);
    m.hidden = false;
    pvCtxOpen = true;
    const r = m.getBoundingClientRect();
    m.style.left = Math.max(4, Math.min(e.clientX, window.innerWidth - r.width - 4)) + 'px';
    m.style.top = Math.max(4, Math.min(e.clientY, window.innerHeight - r.height - 4)) + 'px';
    syncOverlay();
  };
  // Double-click on empty tab-bar space = new tab (maximize is only the max button).
  $('#pv-tabs-row').addEventListener('dblclick', (e) => {
    if (e.target.closest('.pv-tab, button')) return;
    $('#pv-newtab').click();
  });
  // The detached window is frameless: dragging empty tab-strip / vertical-toolbar space moves it.
  $('#pv-tabs-row').addEventListener('mousedown', (e) => {
    if (!browserWin() || e.button !== 0) return;
    if (e.target.closest('.pv-tab, button')) return;
    e.preventDefault();
    if (window.getSelection) window.getSelection().removeAllRanges();
    send({ cmd: 'drag' });
  });
  $('#pv-chrome').addEventListener('mousedown', (e) => {
    if (!browserWin() || (!config.pvVertical && !appWin()) || e.button !== 0) return;
    if (e.target.closest('button, input, a, .pv-tab, #pv-urlwrap, #pv-path, #pv-bmbar, #pv-credsave')) return;
    e.preventDefault();
    if (window.getSelection) window.getSelection().removeAllRanges();
    send({ cmd: 'drag' });
  });
  $('#pv-chrome').addEventListener('dblclick', (e) => {
    if (!browserWin() || (!config.pvVertical && !appWin())) return;
    if (e.target.closest('button, input, a, .pv-tab, #pv-urlwrap, #pv-path, #pv-bmbar, #pv-credsave')) return;
    send({ cmd: 'win', action: 'max' });
  });
  $('#pv-wc-min').onclick = () => send({ cmd: 'win', action: 'min' });
  $('#pv-wc-max').onclick = () => send({ cmd: 'win', action: 'max' });
  $('#pv-wc-close').onclick = () => send({ cmd: 'win', action: 'close' });

  $('#pv-fill').onclick = () => send({ cmd: 'pv_fill' });
  $('#pv-undock').onclick = () => send({ cmd: 'pv_undock' });
  $('#pv-zoom-btn').onclick = () => send({ cmd: 'pv_zoom', dir: 0 });
  $('#pv-all-btn').onclick = () => {
    if (pvSheetAll && pvSheetOpen) closeTabSheet();
    else openAllTabsSheet();
  };
  window.addEventListener('resize', () => {
    closeSplitPicker();
    if (!pvState.open || pvState.fill) { applyPvWidth(); return; }
    const c = clampPvW(pvW);
    if (c !== pvW) { pvW = c; send({ cmd: 'pv_width', width: pvW }); }
    applyPvWidth();
  });
  $('#pv-star').onclick = () => send({ cmd: 'pv_bookmark_toggle' });
  $('#pv-back').onclick = () => send({ cmd: 'pv_back' });
  $('#pv-forward').onclick = () => send({ cmd: 'pv_forward' });
  function bindHistMenu(btn, forward) {
    if (!btn) return;
    const show = (e) => {
      const r = btn.getBoundingClientRect();
      send({ cmd: 'pv_history_menu', forward, x: Math.round(e ? e.clientX : r.left), y: Math.round(r.bottom + 2) });
    };
    btn.oncontextmenu = (e) => { e.preventDefault(); e.stopPropagation(); show(e); };
    let holdT = null;
    btn.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      holdT = setTimeout(() => { holdT = null; show(null); }, 420);
    });
    const clr = () => { if (holdT) { clearTimeout(holdT); holdT = null; } };
    btn.addEventListener('pointerup', clr);
    btn.addEventListener('pointerleave', clr);
  }
  bindHistMenu($('#pv-back'), false);
  bindHistMenu($('#pv-forward'), true);

  function closeTabSearch() {
    const pop = $('#pv-tabsearch');
    if (pop && !pop.hidden) { pop.hidden = true; syncOverlay(); }
  }
  function renderTabSearch() {
    const pop = $('#pv-tabsearch');
    const list = $('#pv-ts-list');
    const inp = $('#pv-ts-filter');
    if (!pop || !list || pop.hidden) return;
    const q = ((inp && inp.value) || '').trim().toLowerCase();
    const tabs = (pvState.tabs || []).filter((tab) => {
      if (!q) return true;
      return String(tab.title || '').toLowerCase().includes(q) || String(tab.url || '').toLowerCase().includes(q);
    });
    list.textContent = '';
    for (const tab of tabs) {
      const row = el('button', 'pv-ctx-item');
      row.type = 'button';
      row.style.cssText = 'display:flex;justify-content:space-between;gap:8px;width:100%;text-align:start;';
      row.append(
        el('span', '', tab.title || tab.url || 'New tab'),
        el('span', 'muted', (tab.url || '').replace(/^https?:\/\//, '').slice(0, 40)),
      );
      row.onclick = () => {
        closeTabSearch();
        send({ cmd: 'pv_select_tab', tab: tab.id });
      };
      list.appendChild(row);
    }
  }
  window.__pvOpenTabSearch = () => {
    const pop = $('#pv-tabsearch');
    const inp = $('#pv-ts-filter');
    if (!pop) return;
    pop.hidden = false;
    if (inp) { inp.value = ''; setTimeout(() => inp.focus(), 10); }
    renderTabSearch();
    syncOverlay();
  };
  {
    const inp = $('#pv-ts-filter');
    if (inp) {
      inp.oninput = renderTabSearch;
      inp.onkeydown = (e) => {
        if (e.key === 'Escape') { e.preventDefault(); closeTabSearch(); }
        else if (e.key === 'Enter') {
          const first = $('#pv-ts-list .pv-ctx-item');
          if (first) { e.preventDefault(); first.click(); }
        }
      };
    }
  }
  $('#pv-reload').onclick = (e) => {
    if ($('#pv-reload').dataset.loading) send({ cmd: 'pv_stop' });
    else if (e && e.shiftKey) send({ cmd: 'pv_reload_hard' });
    else send({ cmd: 'pv_reload' });
  };
  function openAllTabsSheet() {
    closeSplitPicker();
    pvSheetAll = true;
    pvSheetOpen = true;
    $('#pv-tabsheet').hidden = false;
    $('#pv-tabcount').classList.add('on');
    const pa = $('#pv-tab-active'); if (pa) pa.classList.add('on');
    renderTabSheet();
    syncOverlay();
  }
  function toggleTabSheet() {
    if (pvSheetOpen) { closeTabSheet(); return; }
    closeSplitPicker();
    pvSheetAll = false;
    pvSheetOpen = true;
    $('#pv-tabsheet').hidden = false;
    $('#pv-tabcount').classList.add('on');
    const pa = $('#pv-tab-active');
    if (pa) pa.classList.add('on');
    renderTabSheet();
    syncOverlay();
  }
  $('#pv-tabcount').onclick = toggleTabSheet;
  const pvTabActiveBtn = $('#pv-tab-active');
  if (pvTabActiveBtn) {
    pvTabActiveBtn.onclick = toggleTabSheet;
    pvTabActiveBtn.oncontextmenu = (e) => {
      const active = (pvState.tabs || []).find((t) => t.active);
      if (active) pvTabMenu(e, active);
    };
  }
  const pvSheetNewBtn = $('#pv-sheet-new-btn');
  if (pvSheetNewBtn) pvSheetNewBtn.onclick = () => {
    closeTabSheet();
    const addr = $('#pv-address');
    addr.value = '';
    setAddressView('');
    send({ cmd: 'pv_new_tab' });
    setTimeout(() => addr.focus(), 60);
  };
  const pvSheetPrivBtn = $('#pv-sheet-priv-btn');
  if (pvSheetPrivBtn) pvSheetPrivBtn.onclick = () => {
    closeTabSheet();
    const addr = $('#pv-address');
    addr.value = '';
    setAddressView('');
    send({ cmd: 'pv_new_private_tab' });
    setTimeout(() => addr.focus(), 60);
  };
  const pvSheetCloseBtn = $('#pv-sheet-close-btn');
  if (pvSheetCloseBtn) pvSheetCloseBtn.onclick = closeTabSheet;
  // ---------- tab strip drag & drop (pointer events: horizontal & vertical) ----------
  function pvDragClear() {
    const d = pvTabDrag;
    pvTabDrag = null;
    document.body.classList.remove('pv-tab-drag');
    if (d) {
      if (d.el) d.el.classList.remove('dragging');
      for (const root of [$('#pv-tabs'), $('#pv-vtabs')]) {
        if (!root) continue;
        root.querySelectorAll('.drop-into').forEach((x) => x.classList.remove('drop-into'));
        root.querySelectorAll('.pv-drop-line, .pv-vdrop-line').forEach((x) => x.remove());
      }
    }
    if (pvDragDirty) { pvDragDirty = false; renderPvChrome(); }
    if (d && d.splitEdge) send({ cmd: 'pv_split_hint', edge: '' });
    if (d && d.detach) send({ cmd: 'pv_detach_hint', show: false });
  }
  function pvDragCancel() { pvDragClear(); }
  document.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    const hbox = $('#pv-tabs'), vbox = $('#pv-vtabs');
    let axis = null, item = null;
    if (hbox && hbox.contains(e.target)) {
      if (e.target.closest('.pv-tab-close, .pv-tab-audio, .pv-grp-pill')) return;
      item = e.target.closest('.pv-tab');
      if (!item || !hbox.contains(item)) return;
      axis = 'x';
    } else if (vbox && !vbox.hidden && vbox.contains(e.target)) {
      if (e.target.closest('.pv-vtab-close, .pv-tab-audio, .pv-vgrp-head, #pv-vtabs-resizer, #pv-vtabs-head, #pv-vtabs-newtab')) return;
      item = e.target.closest('.pv-vtab');
      if (!item || !vbox.contains(item)) return;
      axis = 'y';
    } else {
      return;
    }
    try { item.setPointerCapture(e.pointerId); } catch (_) {}
    item.addEventListener('lostpointercapture', () => { if (pvTabDrag) pvDragCancel(); }, { once: true });
    const id = Number(item.dataset.tabId);
    const tab = (pvState.tabs || []).find((x) => x.id === id);
    if (!tab) return;
    pvTabDrag = {
      axis, tab, el: item, pointerId: e.pointerId, startX: e.clientX, startY: e.clientY,
      active: false, tabs: [], pills: [], mode: null, targetEl: null,
      intoGid: 0, before: null, insertIndex: 0, splitEdge: '', detach: false,
    };
  });
  document.addEventListener('pointermove', (e) => {
    const d = pvTabDrag;
    if (!d || d.pointerId !== e.pointerId) return;
    const isVert = d.axis === 'y';
    const box = isVert ? $('#pv-vtabs') : $('#pv-tabs');
    if (!box) return;
    if (!d.active) {
      if (Math.hypot(e.clientX - d.startX, e.clientY - d.startY) <= 5) return;
      d.active = true;
      document.body.classList.add('pv-tab-drag');
      if (d.el) d.el.classList.add('dragging');
      const tabSel = isVert ? '.pv-vtab' : '.pv-tab';
      const pillSel = isVert ? '.pv-vgrp-head' : '.pv-grp-pill';
      box.querySelectorAll(tabSel).forEach((item) => {
        if (item === d.el) return;
        const id = Number(item.dataset.tabId);
        const tab = (pvState.tabs || []).find((x) => x.id === id);
        if (!tab) return;
        const r = item.getBoundingClientRect();
        d.tabs.push({ el: item, tab, rect: r, cx: r.left + r.width / 2, cy: r.top + r.height / 2 });
      });
      box.querySelectorAll(pillSel).forEach((el2) => {
        const host = el2.closest(isVert ? '.pv-vgrp' : '.pv-grp');
        const gid = host ? Number(host.dataset.group) : 0;
        const r = el2.getBoundingClientRect();
        d.pills.push({ el: el2, gid, rect: r });
      });
    }
    if (d.targetEl) { d.targetEl.classList.remove('drop-into'); d.targetEl = null; }
    box.querySelectorAll('.drop-into').forEach((x) => x.classList.remove('drop-into'));
    box.querySelectorAll('.pv-drop-line, .pv-vdrop-line').forEach((x) => x.remove());
    d.mode = null; d.before = null; d.intoGid = 0;
    const br = box.getBoundingClientRect();
    const outsideBox = e.clientX < br.left - 4 || e.clientX > br.right + 4
        || e.clientY < br.top - 4 || e.clientY > br.bottom + 6;
    if (outsideBox) {
      let edge = '';
      if (config.pvSplitDrag !== false) {
        const active = (pvState.tabs || []).find((tab) => tab.active);
        const A = pvState.areaRect;
        if (active && d.tab.id !== active.id && active.kind === 'web' && splitEligibleLocal(active)
            && A && Number(A.w) > 0 && Number(A.h) > 0
            && pvState.hostRect && Number(pvState.hostRect.w) > 0) {
          const z = browserZoom();
          const ax = Number(A.x) / z, ay = Number(A.y) / z;
          const aw = Number(A.w) / z, ah = Number(A.h) / z;
          if (e.clientY >= ay && e.clientX < ax + 0.18 * aw) edge = 'left';
          else if (e.clientY >= ay && e.clientX > ax + 0.82 * aw) edge = 'right';
          else if (e.clientY > ay + 0.88 * ah && e.clientX >= ax + 0.18 * aw && e.clientX <= ax + 0.82 * aw) edge = 'bottom';
        }
      }
      if (edge !== (d.splitEdge || '')) {
        d.splitEdge = edge;
        send({ cmd: 'pv_split_hint', edge });
      }
      let wantDetach = false;
      if (!edge && pvCanDetachTab()) {
        const outsideWin = e.clientX < 0 || e.clientY < 0
          || e.clientX > window.innerWidth || e.clientY > window.innerHeight;
        const pullDist = isVert
          ? Math.max(br.left - e.clientX, e.clientX - br.right, 0)
          : Math.max(br.top - e.clientY, e.clientY - br.bottom, 0);
        wantDetach = outsideWin || pullDist >= 48;
      }
      if (wantDetach !== !!d.detach) {
        d.detach = wantDetach;
        send({ cmd: 'pv_detach_hint', show: wantDetach });
      }
      d.mode = null; d.before = null; d.intoGid = 0;
      return;
    }
    if (d.splitEdge) {
      d.splitEdge = '';
      send({ cmd: 'pv_split_hint', edge: '' });
    }
    if (d.detach) {
      d.detach = false;
      send({ cmd: 'pv_detach_hint', show: false });
    }
    const dragTab = d.tab;
    const x = e.clientX, y = e.clientY;
    if (dragTab.pinned) {
      const overFree = d.tabs.some((it) => !it.tab.pinned
        && x >= it.rect.left && x <= it.rect.right && y >= it.rect.top && y <= it.rect.bottom);
      if (overFree) return;
    }
    const canInto = !dragTab.pinned && !dragTab.private;
    if (canInto) {
      for (const it of d.pills) {
        const r = it.rect;
        if (it.gid && it.gid !== (dragTab.group || 0)
            && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) {
          d.mode = 'join';
          d.targetEl = it.el;
          d.intoGid = it.gid;
          it.el.classList.add('drop-into');
          return;
        }
      }
    }
    const candidates = dragTab.pinned ? d.tabs.filter((it) => it.tab.pinned) : d.tabs.filter((it) => !it.tab.pinned);
    let idx;
    if (isVert && dragTab.pinned) {
      idx = candidates.findIndex((it) => y < it.rect.top || (y <= it.rect.bottom && x < it.cx));
    } else if (isVert) {
      idx = candidates.findIndex((it) => it.cy > y);
    } else {
      idx = candidates.findIndex((it) => it.cx > x);
    }
    if (idx < 0) idx = candidates.length;
    const line = el('div', isVert ? 'pv-vdrop-line' : 'pv-drop-line');
    const target = candidates[idx];
    const fallbackBox = isVert ? (dragTab.pinned ? $('#pv-vtabs-pinned') : $('#pv-vtabs-list')) : box;
    if (target) {
      d.before = target.tab.id;
      target.el.parentNode.insertBefore(line, target.el);
    } else if (candidates.length) {
      const last = candidates[candidates.length - 1];
      d.before = null;
      if (last.el.parentNode) last.el.parentNode.insertBefore(line, last.el.nextSibling);
    } else {
      d.before = null;
      if (fallbackBox) fallbackBox.appendChild(line);
    }
    d.mode = 'insert';
    d.insertIndex = idx;
  });
  function pvDragSuppressClick() {
    const suppress = (ev) => {
      ev.stopPropagation();
      ev.preventDefault();
      document.removeEventListener('click', suppress, true);
    };
    document.addEventListener('click', suppress, true);
    setTimeout(() => document.removeEventListener('click', suppress, true), 0);
  }
  document.addEventListener('pointerup', (e) => {
    const d = pvTabDrag;
    if (!d || d.pointerId !== e.pointerId) return;
    if (!d.active) { pvTabDrag = null; return; }
    const mode = d.mode;
    const dragTab = d.tab;
    const splitEdge = d.splitEdge || '';
    const doDetach = !!d.detach;
    if (splitEdge) {
      pvDragSuppressClick();
      pvDragClear();
      send({ cmd: 'pv_split_drop', tab: dragTab.id, edge: splitEdge });
      return;
    }
    if (doDetach) {
      pvDragSuppressClick();
      pvDragClear();
      send({ cmd: 'pv_detach_tab', tab: dragTab.id });
      return;
    }
    let payload = null;
    if (mode === 'join' && d.intoGid > 0) {
      payload = { cmd: 'pv_tab_group', tab: dragTab.id, group: d.intoGid };
    } else if (mode === 'insert') {
      let group = 0;
      if (!dragTab.pinned && !dragTab.private && dragTab.group > 0) {
        const prev = d.insertIndex > 0 ? d.tabs[d.insertIndex - 1] : null;
        const next = d.insertIndex < d.tabs.length ? d.tabs[d.insertIndex] : null;
        const adj = (prev && prev.tab.group === dragTab.group) || (next && next.tab.group === dragTab.group);
        group = adj ? dragTab.group : 0;
      }
      payload = { cmd: 'pv_tab_drop', tab: dragTab.id, before: d.before, group };
    }
    pvDragClear();
    if (payload) {
      pvDragSuppressClick();
      send(payload);
    }
  });
  document.addEventListener('pointercancel', (e) => {
    const d = pvTabDrag;
    if (!d || d.pointerId !== e.pointerId) return;
    pvDragClear();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && pvTabDrag) pvDragCancel();
  });
  window.addEventListener('blur', () => {
    if (pvTabDrag) pvDragCancel();
    closeSplitPicker();
  });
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
    if (pvFiles.file) { pvFiles.file = null; renderFilesPanel(); return; }
    if (filesView() === 'columns' && pvFiles.cols.length > 1) {
      pvFiles.cols.pop();
      const last = pvFiles.cols[pvFiles.cols.length - 1];
      last.sel = '';
      pvFiles.path = last.path; pvFiles.parent = last.parent;
      pvFiles.entries = last.entries; pvFiles.truncated = last.truncated; pvFiles.error = last.error;
      pvFiles.want = last.path;
      renderFilesPanel();
      return;
    }
    if (pvFiles.parent) filesOpenDir(pvFiles.parent);
  };
  $('#pf-up').onclick = () => {
    // while a file is open "up" means its containing folder, not the grandparent
    const up = pvFiles.file ? pvFiles.file.dir : pvFiles.parent;
    if (up) filesOpenDir(up);
  };
  $('#pf-hidden').onclick = () => {
    pvFiles.showHidden = !pvFiles.showHidden;
    if (pvFiles.path) filesOpenDir(pvFiles.path);
  };
  $('#pv-path').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      let val = e.target.value.trim();
      if (val && (val === '~' || val.startsWith('~/') || val.startsWith('/') || /^file:\/\//i.test(val))) {
        send({ cmd: 'pv_open_file', path: val });
      } else if (val && !(pvFiles.file && val === pvFiles.file.path)) {
        filesOpenDir(val);
      }
      e.target.blur();
    } else if (e.key === 'Escape') {
      e.target.value = (pvFiles.file ? pvFiles.file.path : pvFiles.path) || '';
      e.target.blur();
    }
  });
  for (const v of FILES_VIEWS) {
    $('#pf-v-' + v).onclick = () => {
      if (filesView() === v) return;
      config.filesView = v;
      saveConfig();
      pvFiles.cols = v === 'columns' && pvFiles.path
        ? [filesCol(pvFiles.path, pvFiles.parent, pvFiles.entries, pvFiles.truncated, pvFiles.error)] : [];
      renderFilesPanel();
    };
  }
  $('#pv-urlwrap').addEventListener('mousedown', (e) => {
    if (e.target.closest && e.target.closest('#pv-url-actions, #pv-reader-btn, #pv-translate-btn, #pv-pastego, #pv-siteinfo-btn, #pv-split-btn, #pv-ctx-chip')) return;
    const addr = $('#pv-address');
    if (e.target === addr) return;
    e.preventDefault();
    $('#pv-urlwrap').classList.remove('viewing');
    addr.focus();
  });
  $('#pv-address').addEventListener('focus', (e) => {
    e.target.select();
    closeSuggest();
    setAddressView(e.target.value);
  });
  $('#pv-address').addEventListener('input', (e) => {
    const q = e.target.value.trim();
    if (!q) { closeSuggest(); return; }
    pvSuggestQuery = q;
    pvSuggestLocal = [];
    pvSuggestRemote = [];
    renderSuggest();
    requestSuggestions(q);
  });
  $('#pv-address').addEventListener('blur', () => {
    setTimeout(() => {
      if (document.activeElement !== $('#pv-address')) {
        closeSuggest();
        setAddressView($('#pv-address').value);
      }
    }, 150);
  });
  $('#pv-address').addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' && pvSuggests.length) {
      e.preventDefault();
      pvSuggestIdx = Math.min(pvSuggests.length - 1, pvSuggestIdx + 1);
      highlightSuggest();
      return;
    }
    if (e.key === 'ArrowUp' && pvSuggests.length) {
      e.preventDefault();
      pvSuggestIdx = Math.max(-1, pvSuggestIdx - 1);
      highlightSuggest();
      return;
    }
    if (e.key === 'Escape') { closeSuggest(); return; }
    if (e.key === 'Enter') {
      e.preventDefault();
      const ctrl = e.ctrlKey || e.metaKey;
      if (!ctrl && pvSuggestIdx >= 0 && pvSuggests[pvSuggestIdx]) { chooseSuggest(pvSuggestIdx); return; }
      let url = $('#pv-address').value.trim();
      if (pvRunSpecial(url)) return;
      // Ctrl+Enter completes a bare name with .com (like browsers do).
      if (ctrl && url && !/\.com$/i.test(url)) url += '.com';
      if (url) send({ cmd: 'pv_navigate', url: omniboxUrlLike(url) ? omniboxNormalizeUrl(url) : pvSearchUrl(url) });
      closeSuggest();
      $('#pv-address').blur();
    }
  });
  $('#pv-pastego').addEventListener('click', () => {
    send({ cmd: 'clipboard_text', id: ++pvClipSeq });
  });
  let addrCtxSel = { s: 0, e: 0 }, pvClipMode = 'go';
  function addrCtxRange() {
    const a = $('#pv-address');
    return { s: a.selectionStart || 0, e: a.selectionEnd || 0 };
  }
  // فوکوس روی ورودی، بدون قربانی‌کردن بازهٔ انتخاب: هندلر focus موجود کل متن را select می‌کند.
  function addrCtxFocus() {
    const a = $('#pv-address');
    if (document.activeElement !== a) a.focus();
    a.setSelectionRange(addrCtxSel.s, addrCtxSel.e);
    return a;
  }
  function addrCtxSync() {
    $('#pv-address').dispatchEvent(new Event('input', { bubbles: true }));
  }
  function openAddrCtxMenu(ev) {
    const a = $('#pv-address');
    addrCtxSel = addrCtxRange();
    const hasSel = addrCtxSel.s !== addrCtxSel.e;
    const items = [
      { label: t('ctxUndo'), kbd: 'Ctrl+Z', onClick: () => { addrCtxFocus(); document.execCommand('undo'); addrCtxSync(); } },
      { label: t('ctxRedo'), kbd: 'Ctrl+Shift+Z', onClick: () => { addrCtxFocus(); document.execCommand('redo'); addrCtxSync(); } },
      { sep: true },
      { label: t('ctxCut'), kbd: 'Ctrl+X', disabled: !hasSel, onClick: () => {
          const s = a.value.slice(addrCtxSel.s, addrCtxSel.e);
          if (!s) return;
          send({ cmd: 'copy', text: s });
          addrCtxFocus(); document.execCommand('delete'); addrCtxSync();
        } },
      { label: t('ctxCopy'), kbd: 'Ctrl+C', disabled: !hasSel, onClick: () => {
          const s = a.value.slice(addrCtxSel.s, addrCtxSel.e);
          if (s) send({ cmd: 'copy', text: s });
        } },
      { label: t('ctxPaste'), kbd: 'Ctrl+V', onClick: () => { pvClipMode = 'insert'; addrCtxFocus(); send({ cmd: 'clipboard_text', id: ++pvClipSeq }); } },
      { label: t('pasteGo'), onClick: () => { pvClipMode = 'go'; addrCtxFocus(); send({ cmd: 'clipboard_text', id: ++pvClipSeq }); } },
      { label: t('ctxDelete'), disabled: !hasSel, onClick: () => { addrCtxFocus(); document.execCommand('delete'); addrCtxSync(); } },
      { sep: true },
      { label: t('ctxSelectAll'), kbd: 'Ctrl+A', disabled: !a.value, onClick: () => { const x = addrCtxFocus(); x.setSelectionRange(0, x.value.length); } },
    ];
    openPvNativeMenu({ left: ev.clientX, top: ev.clientY, width: 1, height: 1 }, items, { ev });
  }
  $('#pv-urlwrap').addEventListener('contextmenu', (e) => {
    e.preventDefault();
    openAddrCtxMenu(e);
  });
  window.__clipboardText = (id, text) => {
    if (id !== pvClipSeq) return;
    const addr = $('#pv-address');
    if (pvClipMode === 'insert') {
      pvClipMode = 'go';
      const raw = String(text || '');
      if (!raw) return;
      addrCtxFocus();
      document.execCommand('insertText', false, raw);
      addrCtxSync();
      return;
    }
    pvClipMode = 'go';
    const raw = String(text || '').trim();
    if (!raw) { addr.focus(); return; }
    addr.value = raw;
    setAddressView(raw);
    if (pvRunSpecial(raw)) return;            // خودش closeSuggest + blur می‌کند
    const url = omniboxUrlLike(raw) ? omniboxNormalizeUrl(raw) : pvSearchUrl(raw);
    send({ cmd: 'pv_navigate', url });
    closeSuggest();
    addr.blur();
  };
  {
    const rz = $('#preview-resizer');
    rz.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      const startX = e.clientX, startW = pvW;
      const dir = document.documentElement.dir === 'rtl' ? 1 : -1; // the pane's inner edge faces the drag
      document.body.classList.add('pv-dragging');
      const move = (ev) => {
        pvW = Math.round(clampPvW(startW + dir * (ev.clientX - startX)));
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
    voiceBtn.title = state === 'recording' ? t('voiceStop') : state === 'transcribing' ? t('voiceBusy') : config.wakeWord !== false ? t(config.wakeEngine === 'light' ? 'voiceWakeLight' : 'voiceWake') : t('voice');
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
    updateComposer();
    autosize();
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
    syncOverlay();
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
    syncOverlay();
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
    if (q) {
      const ql = q.toLowerCase();
      const tabMatches = (pvState.tabs || [])
        .filter((tab) => (tab.kind || 'web') === 'web')
        .map((tab) => ({
          kind: 'btab',
          tabId: tab.id,
          title: pvTabLabel(tab),
          url: tab.url || '',
          favicon: tab.favicon || '',
          private: !!tab.private,
          playingAudio: !!tab.playingAudio,
        }))
        .filter((tb) => {
          const hay = (tb.title + ' ' + tb.url).toLowerCase();
          return hay.includes(ql);
        })
        .slice(0, 5);
      if (tabMatches.length) {
        const insertAt = items[0] && items[0].kind === 'calc' ? 1 : 0;
        items.splice(insertAt, 0, ...tabMatches);
      }
      items.push({ kind: 'hermes', name: q });
    }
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
      } else if (item.kind === 'btab') {
        if (item.favicon) {
          const img = document.createElement('img');
          img.src = item.favicon;
          img.width = 16; img.height = 16;
          img.style.borderRadius = '3px';
          ic.appendChild(img);
        } else {
          ic.innerHTML = '<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"><circle cx="8" cy="8" r="5.8"/><path d="M2.4 8h11.2M8 2.2c1.8 1.7 2.7 3.6 2.7 5.8s-.9 4.1-2.7 5.8c-1.8-1.7-2.7-3.6-2.7-5.8S6.2 3.9 8 2.2z"/></svg>';
        }
        const nm = el('div', 'lname');
        launcherHighlight(nm, item.title || '', q);
        nm.appendChild(el('span', 'lbadge', t('launcherTabBadge')));
        setAutoDir(nm);
        const sb = el('div', 'lsub', item.url || t('launcherSwitchTab'));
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
    } else if (item.kind === 'btab') {
      send({ cmd: 'pv_select_tab', tab: item.tabId });
      closeLauncher();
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
        rememberModel(lastModel);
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
    updateComposer();
    autosize();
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
  let sshHostsCache = null;
  function loadSshHosts() {
    send({ cmd: 'ssh_hosts' });
  }
  function renderSshHosts() {
    const box = $('#ssh-list');
    if (!box) return;
    box.textContent = '';
    const hosts = Array.isArray(sshHostsCache) ? sshHostsCache : [];
    if (!hosts.length) {
      box.appendChild(el('p', 'set-row-note top', t('sshNoHosts')));
    }
    const none = el('button', 'ssh-row' + (!config.sshProxyHost ? ' selected' : ''));
    none.type = 'button';
    const noneId = el('span', 'ssh-id');
    noneId.appendChild(el('span', 'ssh-name', t('sshNone')));
    none.append(noneId, el('span', 'ssh-check'));
    none.onclick = () => pickSshHost('');
    box.appendChild(none);
    for (const h of hosts) {
      const name = h && h.name != null ? String(h.name) : '';
      const host = h && h.host != null ? String(h.host) : '';
      const port = h && h.port != null ? String(h.port) : '';
      const user = h && h.user != null ? String(h.user) : '';
      const row = el('button', 'ssh-row' + (config.sshProxyHost === name ? ' selected' : ''));
      row.type = 'button';
      row.dataset.host = name;
      const id = el('span', 'ssh-id');
      id.appendChild(el('span', 'ssh-name', name));
      id.appendChild(el('span', 'ssh-meta', user ? user + '@' + host + ':' + port : host + ':' + port));
      row.append(id, el('span', 'ssh-check'));
      row.onclick = () => pickSshHost(name);
      box.appendChild(row);
    }
    $('#ssh-status').hidden = !config.sshProxyHost;
  }
  window.__sshHosts = (hosts) => {
    sshHostsCache = Array.isArray(hosts) ? hosts : [];
    renderSshHosts();
  };
  function pickSshHost(name) {
    if (!name) {
      config.sshProxyHost = '';
      config.proxyUpstream = '';
    } else {
      config.sshProxyHost = name;
      config.proxyUpstream = 'socks5://127.0.0.1:10800';
      config.proxyOn = true;
    }
    $('#set-proxy-upstream').value = config.proxyUpstream;
    $('#set-proxy-on').checked = config.proxyOn !== false;
    renderSshHosts();
    saveConfig();
  }
  window.__proxyError = (msg) => {
    const box = $('#proxy-error');
    if (!box) return;
    box.textContent = '⚠️ ' + msg;
    box.hidden = false;
  };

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
    if (!e.target.closest('#proc-wrap') && !e.target.closest('#chat-proc-btn')) closeProcMenu();
    if (!e.target.closest('.ctx-menu')) closeCtxMenu();
    if (!e.target.closest('#conv-menu') && !e.target.closest('#conv-head .chev')) closeConvMenu();
  });
  document.addEventListener('keydown', (e) => {
    if (voiceState === 'recording' && e.code === 'Space') {
      e.preventDefault();
      stopVoice(!voiceShortcut);
      return;
    }
    // Arrow keys walk the open image gallery, unless the focus is in a text field.
    if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !e.ctrlKey && !e.metaKey && !e.altKey
        && !(e.target && e.target.closest && e.target.closest('input, textarea, select, [contenteditable="true"]'))
        && filesImageStep(e.key === 'ArrowRight' ? 1 : -1)) {
      e.preventDefault();
      return;
    }
    if (e.key === 'Escape') {
      if (imgViewerShown) { closeImageViewer(); }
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
    } else if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === '=' || e.key === '+' || e.code === 'Equal' || e.code === 'NumpadAdd' || e.key === '-' || e.key === '_' || e.code === 'Minus' || e.code === 'NumpadSubtract' || e.key === '0' || e.code === 'Digit0' || e.code === 'Numpad0')) {
      e.preventDefault();
      const minus = e.key === '-' || e.key === '_' || e.code === 'Minus' || e.code === 'NumpadSubtract';
      const zero = e.key === '0' || e.code === 'Digit0' || e.code === 'Numpad0';
      if (pageZoomTarget(e)) {
        send({ cmd: 'pv_zoom', dir: zero ? 0 : minus ? -1 : 1 });
      } else {
        const z = Number(config.zoom) || 1;
        if (zero) setZoom(1, true);
        else if (minus) setZoom(z - 0.1, true);
        else setZoom(z + 0.1, true);
      }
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
  $('#set-latin-font').onchange = (e) => {
    config.latinFont = e.target.value;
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
  $('#set-zoom').onchange = (e) => setZoom(Number(e.target.value) / 100, true);
  $('#set-zoom-dec').onclick = () => setZoom((Number(config.zoom) || 1) - 0.1, true);
  $('#set-zoom-inc').onclick = () => setZoom((Number(config.zoom) || 1) + 0.1, true);
  document.addEventListener('wheel', (e) => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    if (pageZoomTarget(e)) {
      if (e.deltaY) send({ cmd: 'pv_zoom', dir: e.deltaY < 0 ? 1 : -1 });
      return;
    }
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
  $('#set-resume').onchange = (e) => {
    config.resumeLast = e.target.checked;
    saveConfig();
  };
  $('#set-saved-tabs').onchange = (e) => {
    config.savedSession = e.target.checked;
    saveConfig();
  };
  $('#set-pv-accel').onchange = (e) => {
    config.pvAccel = e.target.checked;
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
  $('#set-adblock').onchange = (e) => {
    config.adBlock = e.target.checked;
    saveConfig();
  };
  $('#set-bmbar').onchange = (e) => {
    config.showBookmarksBar = e.target.checked;
    saveConfig();
  };
  const setSb = $('#set-statusbar');
  if (setSb) setSb.onchange = (e) => {
    config.showStatusBar = e.target.checked;
    saveConfig();
  };
  $('#set-search').onchange = (e) => {
    config.searchEngine = e.target.value;
    saveConfig();
  };
  $('#set-wake').onchange = (e) => {
    config.wakeWord = e.target.checked;
    applyConfig();
    saveConfig();
  };
  $('#set-wake-engine').onchange = (e) => {
    config.wakeEngine = e.target.value;
    $('#set-wake-model-row').hidden = config.wakeEngine !== 'light';
    applyConfig();
    saveConfig();
  };
  $('#set-wake-model').onchange = (e) => {
    config.wakeModel = e.target.value;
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
  $('#set-titlepos').onchange = (e) => {
    config.titlePos = e.target.value;
    saveConfig();
    applyConfig();
  };
  $('#set-titlelogo').onchange = (e) => {
    config.titleLogo = e.target.checked;
    saveConfig();
    applyConfig();
  };
  $('#set-titletext').onchange = (e) => {
    config.titleText = e.target.value.trim();
    saveConfig();
    applyLang();
  };
  $('#set-bgpick').onclick = () => {
    bgPickPending = true;
    send({ cmd: 'pick_images' });
  };
  $('#set-bgclear').onclick = () => {
    delete config.bgImage;
    saveConfig();
    applyConfig();
  };
  $('#set-bgop').oninput = (e) => {
    config.bgOpacity = Number(e.target.value);
    $('#set-bgop-val').textContent = bgOpacity() + '%';
    applyBg();
  };
  $('#set-bgop').onchange = saveConfig;
  $('#set-bgscope').onchange = (e) => {
    config.bgScope = e.target.value;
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
  waterDots().forEach((b) => {
    b.onclick = () => {
      config.waterColor = b.dataset.color;
      applyConfig();
      saveConfig();
    };
  });
  $('#set-water').oninput = (e) => {
    config.waterColor = e.target.value;
    syncWaterDots();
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
  $('#set-proxy-on').onchange = (e) => {
    config.proxyOn = e.target.checked;
    saveConfig();
  };
  $('#set-proxy-upstream').onchange = (e) => {
    config.proxyUpstream = e.target.value.trim();
    if (config.proxyUpstream !== 'socks5://127.0.0.1:10800' && config.sshProxyHost) {
      config.sshProxyHost = '';
      renderSshHosts();
    }
    saveConfig();
  };
  $('#set-proxy-iran').onchange = (e) => {
    config.proxyIran = e.target.checked;
    saveConfig();
  };
  $('#set-proxy-direct').onchange = (e) => {
    config.proxyDirect = e.target.value;
    saveConfig();
  };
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
    snapshotComposer();
    updateComposer();
    autosize();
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
        updateComposer();
        autosize();
      }
    });
  });
  input.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.isComposing
        && (e.key === 'z' || e.key === 'Z' || e.key === 'y' || e.key === 'Y')) {
      e.preventDefault();
      applyComposerUndo(e.key === 'y' || e.key === 'Y' || e.shiftKey ? 1 : -1);
      return;
    }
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
  document.addEventListener('click', (e) => {
    const t = e.target;
    if (!t || !t.closest) return;
    if (t.closest('#img-viewer')) { closeImageViewer(); return; }
    const im = t.closest('.msg-img, .md-img');
    if (!im) return;
    const src = im.currentSrc || im.src || '';
    if (!/^(data:image\/|https?:)/i.test(src)) return;
    e.preventDefault();
    openImageViewer(src, im.alt || im.title || '');
  });
  // ---------- Site Info Popover, Certificate Viewer & Certificate Manager ----------
  const SI_LOCK_SVG = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><rect x="3.2" y="7" width="9.6" height="6.8" rx="1.6"/><path d="M5.2 7V5a2.8 2.8 0 0 1 5.6 0v2"/></svg>';
  const SI_TUNE_SVG = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><path d="M2.5 5h11M2.5 11h11"/><circle cx="5.5" cy="5" r="1.6" fill="var(--bg, #fff)"/><circle cx="10.5" cy="11" r="1.6" fill="var(--bg, #fff)"/></svg>';
  const SI_WARN_SVG = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M8 2.2 14 13H2L8 2.2z"/><path d="M8 6.4v3.2M8 11.4h.01"/></svg>';
  const SI_INFO_SVG = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="8" r="5.6"/><path d="M8 7.2v3.6M8 5.2h.01"/></svg>';
  const SI_PERM_ORDER = ['camera', 'mic', 'geolocation', 'notifications', 'screen', 'clipboard', 'pointer_lock', 'local_fonts', 'popups'];
  function permLabel(kind) {
    const k = String(kind || '');
    if (k.startsWith('scheme:')) {
      return (t('perm_scheme_fmt') || 'External app ({scheme}:)').replace('{scheme}', k.slice(7));
    }
    return t('perm_' + k) || k;
  }

  function pvActiveWebTab() {
    return (pvState.tabs || []).find((x) => x.active) || null;
  }
  function pvHostFromUrl(u) {
    const s = String(u || '').trim();
    if (!s || s === 'about:blank') return '';
    try {
      const parsed = new URL(s);
      return (parsed.hostname || '').toLowerCase();
    } catch (_) {
      return histHost(s) || '';
    }
  }
  function syncUrlLeadPad() {
    const wrap = $('#pv-urlwrap');
    if (!wrap) return;
    let lead = 0;
    for (const id of ['pv-split-btn', 'pv-siteinfo-btn', 'pv-ctx-chip']) {
      const node = document.getElementById(id);
      if (node && !node.hidden) {
        lead += (node.offsetWidth || 24) + 4;
      }
    }
    wrap.style.setProperty('--url-lead-w', lead + 'px');
  }
  function renderSiteInfoButton(active) {
    const btn = $('#pv-siteinfo-btn');
    const ico = $('#pv-siteinfo-ico');
    const lbl = $('#pv-siteinfo-lbl');
    const dot = $('#pv-siteinfo-dot');
    if (!btn || !ico) return;
    const kind = active ? (active.kind || 'web') : 'web';
    const url = active ? (active.url || '') : '';
    const isWeb = kind === 'web' && url && url !== 'about:blank';
    const cState = active && active.certState ? active.certState : (isWeb ? (/^https:\/\//i.test(url) ? 'secure' : /^http:\/\//i.test(url) ? 'insecure' : 'internal') : 'internal');
    btn.className = cState + (pvSiteInfoOpen ? ' on' : '');
    if (cState === 'error' || cState === 'override') {
      ico.innerHTML = SI_WARN_SVG;
      if (lbl) { lbl.textContent = t('siCertErrLbl'); lbl.hidden = false; }
      btn.title = t(cState === 'override' ? 'siCertOverrideTitle' : 'siCertErrTitle');
    } else if (cState === 'insecure') {
      ico.innerHTML = SI_WARN_SVG;
      if (lbl) { lbl.textContent = t('siNotSecureLbl'); lbl.hidden = false; }
      btn.title = t('sbNotSecure');
    } else if (cState === 'secure') {
      ico.innerHTML = SI_TUNE_SVG;
      if (lbl) { lbl.textContent = ''; lbl.hidden = true; }
      btn.title = t('siteInfoTitle');
    } else {
      ico.innerHTML = SI_INFO_SVG;
      if (lbl) { lbl.textContent = ''; lbl.hidden = true; }
      btn.title = t('sbInternal');
    }
    btn.setAttribute('aria-expanded', String(pvSiteInfoOpen));
    if (dot) {
      const hasPerms = !!(pvSiteInfoData && pvSiteInfoData.host && pvSiteInfoData.host === pvHostFromUrl(url) && pvSiteInfoData.perms && pvSiteInfoData.perms.length);
      dot.hidden = !hasPerms;
    }
  }
  function positionSiteInfoPopover(anchor) {
    const pop = $('#pv-siteinfo-pop');
    if (!pop) return;
    const vw = window.innerWidth, vh = window.innerHeight;
    const pw = pop.offsetWidth || 336;
    const ph = pop.offsetHeight || 360;
    const r = (anchor && anchor.getBoundingClientRect && anchor.getBoundingClientRect().width > 0)
      ? anchor.getBoundingClientRect()
      : { left: 16, right: 44, top: 44, bottom: 72 };
    let left = document.documentElement.dir === 'rtl' ? (r.right - pw) : r.left;
    let top = r.bottom + 6;
    if (top + ph > vh - 8 && r.top > ph + 12) {
      top = r.top - ph - 6;
    }
    left = Math.max(8, Math.min(left, vw - pw - 8));
    top = Math.max(8, Math.min(top, vh - ph - 8));
    pop.style.left = Math.round(left) + 'px';
    pop.style.top = Math.round(top) + 'px';
    pop.style.right = 'auto';
  }
  function closeSiteInfoPopover() {
    if (!pvSiteInfoOpen) return;
    pvSiteInfoOpen = false;
    const pop = $('#pv-siteinfo-pop');
    if (pop) pop.hidden = true;
    const btn = $('#pv-siteinfo-btn');
    if (btn) {
      btn.classList.remove('on');
      btn.setAttribute('aria-expanded', 'false');
    }
    const sec = $('#pvs-sec');
    if (sec) sec.setAttribute('aria-expanded', 'false');
    syncOverlay();
  }
  function openSiteInfoPopover(anchor) {
    const pop = $('#pv-siteinfo-pop');
    if (!pop) return;
    closePvCtx();
    closeSplitPicker();
    closeHibPopover();
    closeSessionsPopover();
    pvSiteInfoAnchor = anchor || $('#pv-siteinfo-btn');
    pvSiteInfoOpen = true;
    pop.hidden = false;
    const active = pvActiveWebTab();
    const url = active ? (active.url || '') : '';
    const host = (active && active.kind === 'web' && url && url !== 'about:blank') ? pvHostFromUrl(url) : '';
    pvSiteInfoData = {
      host,
      url,
      tabId: active ? active.id : 0,
      certState: active ? (active.certState || '') : 'internal',
      perms: [],
      exception: null,
      certIssue: active ? (active.certIssue || null) : null,
      certInfo: null,
      loadingCert: /^https:\/\//i.test(url),
    };
    renderSiteInfoPopover();
    renderSiteInfoButton(active);
    const sec = $('#pvs-sec');
    if (sec) sec.setAttribute('aria-expanded', 'true');
    positionSiteInfoPopover(pvSiteInfoAnchor);
    syncOverlay();
    const reqId = ++pvSiteInfoReqSeq;
    pvSiteInfoData.reqId = reqId;
    send({ cmd: 'pv_site_info', id: reqId, host, url, tabId: active ? active.id : 0 });
  }
  function renderSiteInfoPopover() {
    const d = pvSiteInfoData || {};
    const hostEl = $('#pv-si-host');
    if (hostEl) hostEl.textContent = d.host || d.url || t('siInternalTitle');
    const conn = $('#pv-si-conn');
    const cIco = $('#pv-si-conn-ico');
    const cTitle = $('#pv-si-conn-title');
    const cSub = $('#pv-si-conn-sub');
    const certBtn = $('#pv-si-view-cert');
    const certLbl = $('#pv-si-cert-lbl');
    const revokeBtn = $('#pv-si-revoke-exc');
    const isHttps = /^https:\/\//i.test(d.url || '');
    const isHttp = /^http:\/\//i.test(d.url || '');
    const isFile = /^file:\/\//i.test(d.url || '');
    const hasIssue = !!d.certIssue;
    const isOverride = !!(d.certIssue && d.certIssue.overridden) || !!d.exception;
    const state = d.certState || (isHttps ? 'secure' : isHttp ? 'insecure' : 'internal');
    if (conn) conn.className = 'pv-si-section pv-si-conn ' + state;
    if (cIco) cIco.innerHTML = (state === 'error' || state === 'override' || state === 'insecure') ? SI_WARN_SVG : (state === 'secure' ? SI_LOCK_SVG : SI_INFO_SVG);
    if (cTitle && cSub) {
      if (state === 'error') {
        cTitle.textContent = t('siCertErrTitle');
        cSub.textContent = (d.certIssue && d.certIssue.description) || t('siInsecureSub');
      } else if (state === 'override' || isOverride) {
        cTitle.textContent = t('siCertOverrideTitle');
        cSub.textContent = (d.exception && d.exception.errorDesc) || (d.certIssue && d.certIssue.description) || '';
      } else if (isHttps) {
        cTitle.textContent = t('siSecureTitle');
        if (d.certInfo && d.certInfo.ok) {
          const proto = d.certInfo.protocol || 'TLS';
          const cn = d.certInfo.cipher && d.certInfo.cipher.name ? ' · ' + d.certInfo.cipher.name : '';
          cSub.textContent = proto + cn;
        } else if (d.loadingCert) {
          cSub.textContent = t('siCertLoading');
        } else {
          cSub.textContent = t('siSecureSub');
        }
      } else if (isHttp) {
        cTitle.textContent = t('siInsecureTitle');
        cSub.textContent = t('siInsecureSub');
      } else if (isFile) {
        cTitle.textContent = t('siInternalTitle');
        cSub.textContent = t('siLocalSub');
      } else {
        cTitle.textContent = t('siInternalTitle');
        cSub.textContent = t('siInternalSub');
      }
    }
    const canShowCert = isHttps || hasIssue || !!(d.certInfo && d.certInfo.ok) || !!(d.exception && d.exception.pem);
    if (certBtn && certLbl) {
      certBtn.hidden = !canShowCert;
      if (canShowCert) {
        if (state === 'error' || isOverride || (d.certInfo && d.certInfo.ok && d.certInfo.verified === false)) {
          certLbl.textContent = t('siCertInvalid') + ' — ' + t('siViewCert');
        } else if (d.certInfo && d.certInfo.ok && d.certInfo.verified) {
          certLbl.textContent = t('siCertValid') + ' — ' + t('siViewCert');
        } else {
          certLbl.textContent = t('siViewCert');
        }
        certBtn.onclick = () => {
          closeSiteInfoPopover();
          if (d.certInfo && d.certInfo.ok && Array.isArray(d.certInfo.chain) && d.certInfo.chain.length) {
            openCertViewer(d.certInfo);
          } else if (d.certIssue && Array.isArray(d.certIssue.chain) && d.certIssue.chain.length) {
            openCertViewer({
              ok: true,
              host: d.certIssue.host || d.host,
              verified: false,
              errors: d.certIssue.description ? [{ code: d.certIssue.errType, message: d.certIssue.description }] : [],
              chain: d.certIssue.chain,
            });
          } else if (d.host) {
            send({ cmd: 'pv_cert_fetch', id: ++pvCertReqSeq, target: d.host });
          }
        };
      }
    }
    if (revokeBtn) {
      revokeBtn.hidden = !isOverride || !d.host;
      revokeBtn.onclick = () => {
        send({ cmd: 'pv_cert_exception_remove', host: d.host });
        d.exception = null;
        if (d.certIssue) d.certIssue.overridden = false;
        d.certState = 'secure';
        renderSiteInfoPopover();
      };
    }
    const permsBox = $('#pv-si-perms');
    const resetBtn = $('#pv-si-reset-perms');
    const abRow = $('#pv-si-adblock-row');
    const abBtn = $('#pv-si-adblock-btn');
    const abLbl = $('#pv-si-adblock-lbl');
    if (abRow && abBtn && abLbl) {
      if (!d.host || (!isHttps && !isHttp)) {
        abRow.hidden = true;
      } else {
        abRow.hidden = false;
        const paused = !!d.adblockSitePaused;
        const n = Number(d.adblockSiteBlocked || 0);
        abLbl.textContent = (t('siAdblockSite') || 'Ad blocker on this site') + (n > 0 ? ' (' + n + ')' : '');
        abBtn.textContent = paused ? (t('siAdblockResume') || 'Resume') : (t('siAdblockPause') || 'Pause');
        abBtn.onclick = () => send({ cmd: 'pv_adblock_toggle_site', host: d.host });
      }
    }
    if (permsBox) {
      permsBox.textContent = '';
      if (!d.host || (!isHttps && !isHttp)) {
        permsBox.appendChild(el('div', 'pv-si-empty', t('siNoHostPerms')));
        if (resetBtn) resetBtn.hidden = true;
      } else {
        const map = new Map();
        for (const p of (d.perms || [])) map.set(p.kind, !!p.allow);
        const kinds = SI_PERM_ORDER.slice();
        if (map.has('media_av')) kinds.unshift('media_av');
        if (resetBtn) {
          resetBtn.hidden = map.size === 0;
          resetBtn.onclick = () => send({ cmd: 'pv_perms_reset_host', host: d.host });
        }
        for (const k of kinds) {
          const row = el('div', 'pv-si-perm-row');
          row.appendChild(el('span', 'pv-si-perm-lbl', permLabel(k)));
          const sel = document.createElement('select');
          sel.className = 'pv-si-perm-sel';
          sel.dataset.permKind = k;
          const cur = map.has(k) ? (map.get(k) ? 'allow' : 'block') : 'ask';
          for (const [val, lblKey] of [['ask', 'permAsk'], ['allow', 'permAllow'], ['block', 'permDeny']]) {
            const opt = document.createElement('option');
            opt.value = val;
            opt.textContent = t(lblKey);
            if (val === cur) opt.selected = true;
            sel.appendChild(opt);
          }
          sel.onchange = () => {
            if (sel.value === 'ask') send({ cmd: 'pv_perm_delete', host: d.host, kind: k });
            else send({ cmd: 'pv_perm_set', host: d.host, kind: k, allow: sel.value === 'allow' });
          };
          row.appendChild(sel);
          permsBox.appendChild(row);
        }
      }
    }
    const clrBtn = $('#pv-si-clear-site');
    if (clrBtn) {
      clrBtn.hidden = !d.host || (!isHttps && !isHttp);
      clrBtn.onclick = () => {
        if (d.host) send({ cmd: 'pv_clear_site_data', host: d.host });
        closeSiteInfoPopover();
      };
    }
    if (pvSiteInfoOpen) positionSiteInfoPopover(pvSiteInfoAnchor);
  }
  window.__pvSiteInfo = (reqId, payload) => {
    if (!pvSiteInfoOpen || !pvSiteInfoData || pvSiteInfoData.reqId !== reqId) return;
    pvSiteInfoData = Object.assign({}, pvSiteInfoData, payload || {});
    if (payload && payload.certInfo && payload.certInfo.ok) pvSiteInfoData.loadingCert = false;
    renderSiteInfoPopover();
    renderSiteInfoButton(pvActiveWebTab());
  };
  window.__pvSiteCert = (reqId, data) => {
    if (!pvSiteInfoOpen || !pvSiteInfoData || pvSiteInfoData.reqId !== reqId) return;
    pvSiteInfoData.loadingCert = false;
    pvSiteInfoData.certInfo = data || null;
    renderSiteInfoPopover();
  };
  window.__pvSitePerms = (host, perms) => {
    if (pvSiteInfoData && pvSiteInfoData.host === host) {
      pvSiteInfoData.perms = Array.isArray(perms) ? perms : [];
      if (pvSiteInfoOpen) renderSiteInfoPopover();
      renderSiteInfoButton(pvActiveWebTab());
    }
  };
  {
    const siBtn = $('#pv-siteinfo-btn');
    if (siBtn) siBtn.onclick = (e) => {
      e.stopPropagation();
      if (pvSiteInfoOpen) closeSiteInfoPopover();
      else openSiteInfoPopover(siBtn);
    };
    const pvsSec = $('#pvs-sec');
    if (pvsSec) pvsSec.onclick = (e) => {
      e.stopPropagation();
      if (pvSiteInfoOpen) closeSiteInfoPopover();
      else openSiteInfoPopover(pvsSec);
    };
    const siClose = $('#pv-si-close');
    if (siClose) siClose.onclick = () => closeSiteInfoPopover();
    const siSettings = $('#pv-si-site-settings');
    if (siSettings) siSettings.onclick = () => {
      closeSiteInfoPopover();
      send({ cmd: 'pv_history_tab', view: 'perms' });
    };
    const siCerts = $('#pv-si-manage-certs');
    if (siCerts) siCerts.onclick = () => {
      closeSiteInfoPopover();
      openBrowserSettings('certificates');
    };
  }

  // ---------- Certificate Viewer Modal ----------
  function formatCertDate(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  }
  function certValidityStatus(cert) {
    const now = Date.now();
    const nb = cert.notBefore ? Date.parse(cert.notBefore) : 0;
    const na = cert.notAfter ? Date.parse(cert.notAfter) : 0;
    if (nb && now < nb) return { cls: 'warn', text: t('cvNotYetValid') };
    if (na && now > na) return { cls: 'err', text: t('cvExpired') };
    if (na) {
      const days = Math.max(0, Math.ceil((na - now) / 86400000));
      return { cls: 'ok', text: t('cvValid') + ' · ' + t('cvDaysLeft').replace('{n}', String(days)) };
    }
    return { cls: 'ok', text: t('cvValid') };
  }
  function certFieldsFor(cert) {
    const fields = [];
    if (!cert) return fields;
    fields.push({ name: t('cvFieldVersion'), value: cert.version ? 'v' + cert.version : '—' });
    fields.push({ name: t('cvFieldSerial'), value: cert.serialNumber || '—' });
    fields.push({ name: t('cvFieldIssuer'), value: (cert.issuer && cert.issuer.dn) || '—' });
    fields.push({ name: t('cvFieldValidity'), value: formatCertDate(cert.notBefore) + '\n→ ' + formatCertDate(cert.notAfter) });
    fields.push({ name: t('cvFieldSubject'), value: (cert.subject && cert.subject.dn) || '—' });
    const pk = cert.publicKey || {};
    fields.push({
      name: t('cvFieldPubKey'),
      value: ((pk.algorithm || '') + (pk.bits ? ' (' + pk.bits + ' bits)' : '') + (pk.pem ? '\n\n' + pk.pem : '')).trim() || '—',
    });
    if (Array.isArray(cert.san) && cert.san.length) {
      fields.push({ name: t('cvSans'), value: cert.san.map((s) => s.type + ': ' + s.value).join('\n') });
    }
    for (const ext of (cert.extensions || [])) {
      fields.push({
        name: (ext.name || ext.oid || 'Extension') + (ext.critical ? ' *' : ''),
        value: 'OID: ' + (ext.oid || '—') + '\nCritical: ' + (ext.critical ? 'yes' : 'no') + (ext.value ? '\n\n' + ext.value : ''),
      });
    }
    fields.push({ name: t('cvSha256'), value: cert.sha256 || '—' });
    fields.push({ name: t('cvSha1'), value: cert.sha1 || '—' });
    if (cert.text) fields.push({ name: t('cvFieldText'), value: cert.text });
    if (cert.pem) fields.push({ name: t('cvFieldPem'), value: cert.pem });
    return fields;
  }
  function makeKvSection(titleText, rows) {
    const sec = el('div', 'pvc-sec');
    sec.appendChild(el('div', 'pvc-sec-title', titleText));
    const grid = el('div', 'pvc-kv-grid');
    for (const r of rows) {
      if (!r || !r.value) continue;
      grid.appendChild(el('div', 'pvc-k', r.label));
      const v = el('div', 'pvc-v' + (r.mono ? ' mono' : ''), r.value);
      if (r.ltr !== false) v.dir = 'ltr';
      if (r.copy) {
        const wrap = el('div', 'pvc-copy-row');
        wrap.appendChild(v);
        const cp = el('button', 'pb-btn pvc-copy-btn', t('cvCopy'));
        cp.type = 'button';
        cp.onclick = () => {
          send({ cmd: 'copy', text: r.value });
          cp.textContent = t('cvCopied');
          setTimeout(() => { if (cp.isConnected) cp.textContent = t('cvCopy'); }, 1200);
        };
        wrap.appendChild(cp);
        grid.appendChild(wrap);
      } else {
        grid.appendChild(v);
      }
    }
    sec.appendChild(grid);
    return sec;
  }
  function openCertViewer(data) {
    if (!data || !Array.isArray(data.chain) || !data.chain.length) return;
    pvCertData = data;
    pvCertTab = 'general';
    pvCertChainIdx = 0;
    pvCertFieldIdx = 0;
    pvCertViewerOpen = true;
    const modal = $('#pv-cert-modal');
    if (modal) modal.hidden = false;
    renderCertViewer();
    syncOverlay();
  }
  function closeCertViewer() {
    if (!pvCertViewerOpen) return;
    pvCertViewerOpen = false;
    const modal = $('#pv-cert-modal');
    if (modal) modal.hidden = true;
    syncOverlay();
  }
  function renderCertViewer() {
    if (!pvCertData || !Array.isArray(pvCertData.chain) || !pvCertData.chain.length) return;
    const chain = pvCertData.chain;
    const leaf = chain[0] || {};
    const activeCert = chain[pvCertChainIdx] || leaf;
    const titleEl = $('#pvc-title');
    const cn = (leaf.subject && (leaf.subject.cn || leaf.subject.displayName)) || pvCertData.host || '';
    if (titleEl) titleEl.textContent = t('cvTitle') + (cn ? ': ' + cn : '');
    const badge = $('#pvc-badge');
    if (badge) {
      const ok = pvCertData.verified !== false;
      badge.hidden = false;
      badge.className = 'pvc-badge ' + (ok ? 'ok' : 'err');
      badge.textContent = ok ? t('cvValid') : t('siCertInvalid');
    }
    document.querySelectorAll('#pvc-tabs .pvc-tab').forEach((b) => {
      const on = b.dataset.pvcTab === pvCertTab;
      b.classList.toggle('on', on);
      b.setAttribute('aria-selected', String(on));
    });
    const gen = $('#pvc-tab-general');
    const det = $('#pvc-tab-details');
    if (gen) gen.hidden = pvCertTab !== 'general';
    if (det) det.hidden = pvCertTab !== 'details';

    if (gen && pvCertTab === 'general') {
      gen.textContent = '';
      const subj = leaf.subject || {};
      const iss = leaf.issuer || {};
      const sanStr = Array.isArray(leaf.san) && leaf.san.length ? leaf.san.map((s) => s.value).join(', ') : '';
      gen.appendChild(makeKvSection(t('cvIssuedTo'), [
        { label: t('cvCn'), value: subj.cn || subj.displayName || '—', mono: true },
        { label: t('cvOrg'), value: subj.o || '' },
        { label: t('cvOu'), value: subj.ou || '' },
        { label: t('cvSans'), value: sanStr, mono: true },
      ]));
      gen.appendChild(makeKvSection(t('cvIssuedBy'), [
        { label: t('cvCn'), value: iss.cn || iss.displayName || '—', mono: true },
        { label: t('cvOrg'), value: iss.o || '' },
        { label: t('cvOu'), value: iss.ou || '' },
      ]));
      const vs = certValidityStatus(leaf);
      gen.appendChild(makeKvSection(t('cvValidity'), [
        { label: t('cvIssuedOn'), value: formatCertDate(leaf.notBefore) },
        { label: t('cvExpiresOn'), value: formatCertDate(leaf.notAfter) + ' (' + vs.text + ')' },
      ]));
      const cipher = pvCertData.cipher || {};
      const pk = leaf.publicKey || {};
      const errs = Array.isArray(pvCertData.errors) ? pvCertData.errors : [];
      gen.appendChild(makeKvSection(t('cvConnection'), [
        { label: t('cvProtocol'), value: pvCertData.protocol || '' },
        { label: t('cvCipher'), value: cipher.name ? cipher.name + (cipher.usedBits ? ' (' + cipher.usedBits + '-bit)' : '') : '', mono: true },
        { label: t('cvPublicKey'), value: pk.algorithm ? pk.algorithm + (pk.bits ? ' · ' + pk.bits + ' bits' : '') : '' },
        {
          label: t('cvStatus'),
          value: errs.length
            ? errs.map((e) => e.message || e.code).join('; ')
            : (leaf.isSelfSigned ? t('cvSelfSigned') : t('cvVerified')),
        },
      ]));
      gen.appendChild(makeKvSection(t('cvFingerprints'), [
        { label: t('cvSha256'), value: leaf.sha256 || '—', mono: true, copy: true },
        { label: t('cvSha1'), value: leaf.sha1 || '—', mono: true, copy: true },
      ]));
    }
    if (det && pvCertTab === 'details') {
      const chainBox = $('#pvc-chain');
      if (chainBox) {
        chainBox.textContent = '';
        // Display root -> intermediate -> leaf (reversed from TLS peer order)
        for (let d = 0; d < chain.length; d++) {
          const idx = chain.length - 1 - d;
          const c = chain[idx];
          const role = idx === 0 ? t('cvLeafRole') : (idx === chain.length - 1 ? t('cvRootRole') : t('cvInterRole'));
          const node = el('button', 'pvc-chain-node' + (idx === pvCertChainIdx ? ' on' : ''));
          node.type = 'button';
          node.style.paddingInlineStart = (10 + d * 18) + 'px';
          const name = (c.subject && (c.subject.cn || c.subject.displayName)) || role;
          node.append(el('span', 'pvc-chain-name', name), el('span', 'pvc-chain-role', role));
          node.onclick = () => {
            pvCertChainIdx = idx;
            pvCertFieldIdx = 0;
            renderCertViewer();
          };
          chainBox.appendChild(node);
        }
      }
      const fields = certFieldsFor(activeCert);
      const fieldsBox = $('#pvc-fields');
      const valBox = $('#pvc-field-val');
      if (fieldsBox) {
        fieldsBox.textContent = '';
        fields.forEach((f, i) => {
          const item = el('button', 'pvc-field-item' + (i === pvCertFieldIdx ? ' on' : ''), f.name);
          item.type = 'button';
          item.onclick = () => {
            pvCertFieldIdx = i;
            renderCertViewer();
          };
          fieldsBox.appendChild(item);
        });
      }
      if (valBox) {
        const cur = fields[pvCertFieldIdx] || fields[0];
        valBox.textContent = cur ? cur.value : '';
      }
    }
    const expBtn = $('#pvc-export');
    if (expBtn) expBtn.onclick = () => {
      const safeName = ((activeCert.subject && activeCert.subject.cn) || pvCertData.host || 'certificate').replace(/[^a-zA-Z0-9._-]/g, '_') + '.pem';
      send({ cmd: 'pv_cert_export', pem: activeCert.pem || '', filename: safeName });
    };
    const cpPemBtn = $('#pvc-copy-pem');
    if (cpPemBtn) cpPemBtn.onclick = () => {
      send({ cmd: 'copy', text: activeCert.pem || '' });
      cpPemBtn.textContent = t('cvCopied');
      setTimeout(() => { if (cpPemBtn.isConnected) cpPemBtn.textContent = t('cvCopyPem'); }, 1200);
    };
  }
  window.__pvCertViewerOpen = (data) => {
    if (data && data.ok) openCertViewer(data);
  };
  window.__pvCertFetched = (reqId, data) => {
    const st = $('#cm-inspect-status');
    if (st && (!data || !data.ok)) {
      st.hidden = false;
      st.textContent = (data && data.error) || 'Connection failed';
    } else if (st) {
      st.hidden = true;
    }
    if (data && data.ok) {
      openCertViewer(data);
      if (pvSettingsMode || pvBsetOpen) send({ cmd: 'pv_cert_manager_list' });
    }
  };
  window.__pvCertExported = (ok) => {
    setStatus(t(ok ? 'cvExported' : 'cvExportFailed'));
  };
  {
    document.querySelectorAll('#pvc-tabs .pvc-tab').forEach((b) => {
      b.onclick = () => {
        pvCertTab = b.dataset.pvcTab || 'general';
        renderCertViewer();
      };
    });
    const c1 = $('#pvc-close'), c2 = $('#pvc-done');
    if (c1) c1.onclick = () => closeCertViewer();
    if (c2) c2.onclick = () => closeCertViewer();
    const modal = $('#pv-cert-modal');
    if (modal) modal.addEventListener('mousedown', (e) => {
      if (e.target === modal) closeCertViewer();
    });
  }

  // ---------- Certificate Manager (hermes://settings/certificates) ----------
  function setCertManagerTab(tab) {
    cmActiveTab = (tab === 'authorities' || tab === 'system') ? tab : 'sites';
    document.querySelectorAll('.cm-tab').forEach((b) => {
      const on = b.dataset.cmTab === cmActiveTab;
      b.classList.toggle('on', on);
      b.setAttribute('aria-selected', String(on));
    });
    const ps = $('#cm-pane-sites'), pa = $('#cm-pane-authorities'), py = $('#cm-pane-system');
    if (ps) ps.hidden = cmActiveTab !== 'sites';
    if (pa) pa.hidden = cmActiveTab !== 'authorities';
    if (py) py.hidden = cmActiveTab !== 'system';
    if (cmActiveTab === 'system' && !cmSystemCasLoaded) {
      send({ cmd: 'pv_cert_system_cas' });
    }
    renderCertManager();
  }
  function renderCertManager() {
    // 1) Exceptions
    const excBox = $('#cm-exceptions-list');
    if (excBox) {
      excBox.textContent = '';
      const excs = cmManagerData.exceptions || [];
      if (!excs.length) {
        excBox.appendChild(el('div', 'pbs-note cm-empty', t('cmExceptionsEmpty')));
      } else {
        for (const ex of excs) {
          const row = el('div', 'cm-row');
          const meta = el('div', 'cm-meta');
          const ttl = el('div', 'cm-title');
          const hSpan = el('span', 'cm-host', ex.host || '');
          hSpan.dir = 'ltr';
          ttl.append(hSpan, el('span', 'cm-badge warn', ex.errorDesc || 'Override'));
          const sub = el('div', 'cm-sub', (ex.subjectCn || '') + (ex.notAfter ? ' · ' + t('cmExpires') + ': ' + formatCertDate(ex.notAfter) : ''));
          sub.dir = 'ltr';
          const fp = el('div', 'cm-fp', ex.sha256 || '');
          fp.dir = 'ltr';
          meta.append(ttl, sub, fp);
          const acts = el('div', 'cm-acts');
          const viewBtn = el('button', 'pb-btn', t('cmView'));
          viewBtn.onclick = () => send({ cmd: 'pv_cert_fetch', id: ++pvCertReqSeq, target: ex.host });
          const revBtn = el('button', 'pb-btn', t('cmRevoke'));
          revBtn.onclick = () => send({ cmd: 'pv_cert_exception_remove', host: ex.host });
          acts.append(viewBtn, revBtn);
          row.append(meta, acts);
          excBox.appendChild(row);
        }
      }
    }
    // 2) Session inspected sites
    const sesBox = $('#cm-session-list');
    if (sesBox) {
      sesBox.textContent = '';
      const sites = cmManagerData.sessionSites || [];
      if (!sites.length) {
        sesBox.appendChild(el('div', 'pbs-note cm-empty', t('cmSessionEmpty')));
      } else {
        for (const s of sites) {
          const row = el('div', 'cm-row');
          const meta = el('div', 'cm-meta');
          const ttl = el('div', 'cm-title');
          const hSpan = el('span', 'cm-host', s.host + (s.port && s.port !== 443 ? ':' + s.port : ''));
          hSpan.dir = 'ltr';
          ttl.append(
            hSpan,
            el('span', 'cm-badge ' + (s.verified ? 'ok' : 'err'), s.verified ? t('cvValid') : t('siCertInvalid')),
          );
          if (s.protocol) ttl.appendChild(el('span', 'cm-badge neutral', s.protocol));
          const sub = el('div', 'cm-sub', (s.issuerCn || '') + (s.notAfter ? ' · ' + t('cmExpires') + ': ' + formatCertDate(s.notAfter) : ''));
          sub.dir = 'ltr';
          meta.append(ttl, sub);
          const acts = el('div', 'cm-acts');
          const viewBtn = el('button', 'pb-btn', t('cmView'));
          viewBtn.onclick = () => { if (s.data) openCertViewer(s.data); };
          acts.appendChild(viewBtn);
          row.append(meta, acts);
          sesBox.appendChild(row);
        }
      }
    }
    // 3) Custom CAs
    const caBox = $('#cm-authorities-list');
    if (caBox) {
      caBox.textContent = '';
      const cas = cmManagerData.customCas || [];
      if (!cas.length) {
        caBox.appendChild(el('div', 'pbs-note cm-empty', t('cmAuthoritiesEmpty')));
      } else {
        for (const ca of cas) {
          const row = el('div', 'cm-row');
          const meta = el('div', 'cm-meta');
          const ttl = el('div', 'cm-title', ca.subjectCn || ca.subjectOrg || 'Custom CA');
          const sub = el('div', 'cm-sub', (ca.subjectOrg || ca.issuerCn || '') + (ca.notAfter ? ' · ' + t('cmExpires') + ': ' + formatCertDate(ca.notAfter) : ''));
          sub.dir = 'ltr';
          const fp = el('div', 'cm-fp', ca.sha256 || '');
          fp.dir = 'ltr';
          meta.append(ttl, sub, fp);
          const acts = el('div', 'cm-acts');
          const expBtn = el('button', 'pb-btn', t('cmExport'));
          expBtn.onclick = () => {
            const safe = (ca.subjectCn || 'custom-ca').replace(/[^a-zA-Z0-9._-]/g, '_') + '.pem';
            send({ cmd: 'pv_cert_export', pem: ca.pem || '', filename: safe });
          };
          const delBtn = el('button', 'pb-btn', t('cmDelete'));
          delBtn.onclick = () => send({ cmd: 'pv_cert_delete_ca', sha256: ca.sha256 });
          acts.append(expBtn, delBtn);
          row.append(meta, acts);
          caBox.appendChild(row);
        }
      }
    }
    // 4) System Root CAs
    const sysBox = $('#cm-system-list');
    const sysCount = $('#cm-system-count');
    if (sysBox) {
      sysBox.textContent = '';
      const q = (($('#cm-system-search') && $('#cm-system-search').value) || '').trim().toLowerCase();
      const filtered = (cmSystemCas || []).filter((c) => {
        if (!q) return true;
        return String(c.subjectCn || '').toLowerCase().includes(q)
          || String(c.subjectOrg || '').toLowerCase().includes(q)
          || String(c.sha256 || '').toLowerCase().includes(q);
      });
      if (sysCount) sysCount.textContent = filtered.length + ' / ' + (cmSystemCas || []).length;
      if (!filtered.length) {
        sysBox.appendChild(el('div', 'pbs-note cm-empty', t('cmSystemEmpty')));
      } else {
        for (const c of filtered.slice(0, 200)) {
          const row = el('div', 'cm-row');
          const meta = el('div', 'cm-meta');
          meta.appendChild(el('div', 'cm-title', c.subjectCn || c.subjectOrg || 'Root CA'));
          const sub = el('div', 'cm-sub', (c.subjectOrg || '') + (c.notAfter ? ' · ' + t('cmExpires') + ': ' + formatCertDate(c.notAfter) : ''));
          sub.dir = 'ltr';
          const fp = el('div', 'cm-fp', c.sha256 || '');
          fp.dir = 'ltr';
          meta.append(sub, fp);
          const acts = el('div', 'cm-acts');
          const viewBtn = el('button', 'pb-btn', t('cmView'));
          viewBtn.onclick = () => send({ cmd: 'pv_cert_system_ca_detail', sha256: c.sha256 });
          acts.appendChild(viewBtn);
          row.append(meta, acts);
          sysBox.appendChild(row);
        }
      }
    }
  }
  window.__pvCertManagerData = (data) => {
    cmManagerData = data || { exceptions: [], customCas: [], sessionSites: [] };
    renderCertManager();
  };
  window.__pvSystemCas = (list) => {
    cmSystemCasLoaded = true;
    cmSystemCas = Array.isArray(list) ? list : [];
    renderCertManager();
  };
  window.__pvCertImportResult = (res) => {
    const msg = $('#cm-import-msg');
    if (!msg) return;
    msg.hidden = false;
    if (res && res.ok) msg.textContent = t('cmImportOk').replace('{n}', String(res.count || 1));
    else msg.textContent = t('cmImportFail');
  };
  {
    document.querySelectorAll('.cm-tab').forEach((b) => {
      b.onclick = () => setCertManagerTab(b.dataset.cmTab);
    });
    const impBtn = $('#cm-import-ca');
    if (impBtn) impBtn.onclick = () => send({ cmd: 'pv_cert_import_ca' });
    const inspBtn = $('#cm-inspect-btn');
    const inspInp = $('#cm-inspect-input');
    const doInspect = () => {
      const target = inspInp ? inspInp.value.trim() : '';
      if (!target) return;
      const st = $('#cm-inspect-status');
      if (st) { st.hidden = false; st.textContent = t('cmInspecting'); }
      send({ cmd: 'pv_cert_fetch', id: ++pvCertReqSeq, target });
    };
    if (inspBtn) inspBtn.onclick = doInspect;
    if (inspInp) inspInp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); doInspect(); }
    });
    const sysSearch = $('#cm-system-search');
    if (sysSearch) sysSearch.addEventListener('input', () => renderCertManager());
  }

  resetComposerUndo();
  input.focus();
  send({ cmd: 'boot' });
})();
