/* =====================================================================
   Offline EPUB Reader — single-file app (v3, Google voices, no freezes)
   Spec: Offline_EPUB_Reader_App_Requirements.md v3 FINAL
   v3 changes (user feedback 2026-11-27):
   - Telugu voice is GOOGLE Telugu (translate_tts web endpoint), NOT Meta MMS.
     MMS is deleted entirely. Google audio plays through <audio> (no CORS
     needed for playback); a Service Worker caches it (opaque) for offline.
   - Language/voice download starts AUTOMATICALLY the moment a book is
     selected, with a progress bar at the TOP of the screen. No waiting for
     Play, no silent failure, retry with backoff, status always visible.
   - Pause works INSTANTLY at all times — controls are decoupled from
     synthesis/loading; Pause stops audio and cancels pending work at once.
   - Slow-connection design: small incremental per-sentence audio, never one
     huge model for Telugu; UI never blocks on a network fetch.
   - Telugu text is NEVER split into per-letter spans (that broke conjuncts
     into achulu/hallulu errors). Highlight is whole-word only.
   - No language list anywhere: book language is auto-detected only; the
     app UI language follows the browser. A "Languages" section manages
     offline voice downloads only (never a reading picker).
   - Real 3D page-curl turn (a leaf that lifts, curls and settles like paper).
   - Loading never hangs: visible progress, timeout + clean retry.
   - Reading text is not selectable (no native OS selection menu while
     reading); tap-a-word speaks that word.
   Kept from v2.1: Kokoro en/hi; no device voice, no speechSynthesis, no
   install dialog; stable page counter/Go; fresh upload starts at sentence 0;
   premium minimal UI with pinned header; stall fix (times/numbers as Telugu
   words, skip-on-failure); sentence prefetch; stable time-left.
   ===================================================================== */
'use strict';

/* v3.1 — the running build's version. version.json in the repo root carries
   the same number; on load the app fetches it (no-store) and, if it differs,
   shows a "New version available — Reload" banner. That is the stale-cache
   fix: a hard reload can never silently keep serving an old build. */
const APP_VERSION = '3.14.9';

/* ---------------- utilities ---------------- */
const $ = s => document.querySelector(s);
const $$ = s => Array.from(document.querySelectorAll(s));
const el = (tag, cls, txt) => { const n = document.createElement(tag); if (cls) n.className = cls; if (txt != null) n.textContent = txt; return n; };
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const sleep = ms => new Promise(r => setTimeout(r, ms));
function toast(msg, ms) { const t = $('#toast'); t.textContent = msg; t.classList.remove('hidden'); clearTimeout(t._h); t._h = setTimeout(() => t.classList.add('hidden'), ms || 2600); }
function fmtTime(sec) { sec = Math.max(0, Math.round(sec)); const m = Math.floor(sec / 60), s = sec % 60; return m + ':' + String(s).padStart(2, '0'); }
function fmtDur(sec) { const h = Math.floor(sec / 3600), m = Math.round((sec % 3600) / 60); return h > 0 ? h + 'h ' + m + 'm' : m + ' min'; }

/* ---------------- i18n (app chrome: English / Telugu / Hindi) ---------------- */
/* The app UI language follows the BROWSER language automatically (no picker).
   Book language is auto-detected from the book content only. */
const I18N = {
  en: { appTitle: 'Offline EPUB Reader', appSub: 'Read or listen to any book — fully offline, free, private.', openBook: '📖 Open a book', openHint: 'EPUB or PDF — the file never leaves your device.', continueListening: 'Continue listening', continue: '▶ Continue', recentBooks: 'Recent books', noBooksYet: 'No books yet. Open an EPUB or PDF to begin.', backup: '⬇ Backup library', restore: '⬆ Restore library', storage: '🗄 Storage', voices: '🔊 Voices', languages: '🌐 Languages', chapters: 'Chapters', bookmarks: 'Bookmarks', highlights: 'Highlights', searchPh: 'Search in book…', gotoPagePh: 'Page #', go: 'Go', playBelow: '▶ Read aloud', settings: 'Settings', theme: 'Theme', themeBook: 'Book page', themeWhite: 'White', themeDark: 'Dark', direction: 'Page direction', dirVertical: 'Vertical pages', dirHorizontal: 'Horizontal flip', font: 'Font', fontSerif: 'Serif (book)', fontSans: 'Sans (clean)', fontTelugu: 'Telugu', fontSize: 'Font size', lineSpacing: 'Line spacing', voice: 'Voice', genre: 'Genre', moodFollow: 'Follow mood', sleepDefault: 'Sleep timer default', off: 'Off', largeText: 'Large text', highContrast: 'High contrast', voiceNote: 'Your phone\u2019s own voice reads — fully offline, no servers, no downloads. Indian voices are preferred automatically. The book\u2019s language is detected automatically.', exportHighlights: 'Export highlights', edgeVoice: 'Telugu/Hindi voice', voiceFemale: 'Female voice', voiceMale: 'Male voice', nowMood: 'Now:', mood: 'Mood', define: 'Define', hear: '🔊 Hear', highlight: '✎ Highlight', copy: 'Copy', ariaBack: 'Back', ariaFocusMode: 'Focus mode', ariaBookmark: 'Bookmark', ariaAddNote: 'Add a note', ariaMenu: 'Menu', ariaExitFocus: 'Exit focus mode', ariaPrevPage: 'Previous page', ariaNextPage: 'Next page', ariaPage: 'Page', ariaPlayPause: 'Play or pause', ariaPrevSentence: 'Previous sentence', ariaNextSentence: 'Next sentence', ariaBack15: 'Back 15 seconds', ariaFwd15: 'Forward 15 seconds', ariaSmallerText: 'Smaller text', ariaLargerText: 'Larger text', ariaLessLineSpacing: 'Less line spacing', ariaMoreLineSpacing: 'More line spacing', ariaWhiteTheme: 'White theme', ariaCreamTheme: 'Cream theme', ariaBlackTheme: 'Black theme', ariaSpeed: 'Speed', ariaCarMode: 'Car mode', ariaNowPlaying: 'Now playing — tap to open the book', ariaStopListening: 'Stop listening' },
  te: { appTitle: 'ఆఫ్‌లైన్ EPUB రీడర్', appSub: 'ఏ పుస్తకాన్నైనా చదవండి లేదా వినండి — పూర్తిగా ఆఫ్‌లైన్, ఉచితం, ప్రైవేట్.', openBook: '📖 పుస్తకం తెరవండి', openHint: 'EPUB లేదా PDF — ఫైల్ మీ పరికరాన్ని వదలదు.', continueListening: 'వినడం కొనసాగించండి', continue: '▶ కొనసాగించు', recentBooks: 'ఇటీవలి పుస్తకాలు', noBooksYet: 'ఇంకా పుస్తకాలు లేవు. ప్రారంభించడానికి EPUB లేదా PDF తెరవండి.', backup: '⬇ లైబ్రరీ బ్యాకప్', restore: '⬆ లైబ్రరీ పునరుద్ధరణ', storage: '🗄 నిల్వ', voices: '🔊 గొంతులు', languages: '🌐 భాషలు', chapters: 'అధ్యాయాలు', bookmarks: 'బుక్‌మార్కులు', highlights: 'హైలైట్లు', searchPh: 'పుస్తకంలో వెతకండి…', gotoPagePh: 'పేజీ #', go: 'వెళ్ళు', playBelow: '▶ బిగ్గరగా చదవండి', settings: 'సెట్టింగులు', theme: 'థీమ్', themeBook: 'పుస్తక పేజీ', themeWhite: 'తెలుపు', themeDark: 'చీకటి', direction: 'పేజీ దిశ', dirVertical: 'నిలువు పేజీలు', dirHorizontal: 'అడ్డంగా తిప్పండి', font: 'ఫాంట్', fontSerif: 'సెరిఫ్ (పుస్తకం)', fontSans: 'సాన్స్ (స్పష్టం)', fontTelugu: 'తెలుగు', fontSize: 'అక్షర పరిమాణం', lineSpacing: 'లైన్ అంతరం', voice: 'గొంతు', genre: 'శైలి', moodFollow: 'మూడ్ అనుసరించు', sleepDefault: 'స్లీప్ టైమర్', off: 'ఆపివేయి', largeText: 'పెద్ద అక్షరాలు', highContrast: 'అధిక కాంట్రాస్ట్', voiceNote: 'మీ ఫోన్ గొంతే చదువుతుంది — పూర్తిగా ఆఫ్‌లైన్, సర్వర్లు లేవు, డౌన్‌లోడ్లు లేవు. భారతీయ గొంతులకే ప్రాధాన్యత. పుస్తక భాష ఆటోమేటిక్‌గా గుర్తించబడుతుంది.', exportHighlights: 'హైలైట్లు ఎగుమతి', edgeVoice: 'తెలుగు/హిందీ గొంతు', voiceFemale: 'స్త్రీ గొంతు', voiceMale: 'పురుష గొంతు', nowMood: 'ఇప్పుడు:', mood: 'మూడ్', define: 'అర్థం', hear: '🔊 వినండి', highlight: '✎ హైలైట్', copy: 'కాపీ', ariaBack: 'వెనుకకు', ariaFocusMode: 'ఫోకస్ మోడ్', ariaBookmark: 'బుక్‌మార్క్', ariaAddNote: 'గమనిక జోడించండి', ariaMenu: 'మెనూ', ariaExitFocus: 'ఫోకస్ మోడ్ నుండి బయటకు', ariaPrevPage: 'మునుపటి పేజీ', ariaNextPage: 'తదుపరి పేజీ', ariaPage: 'పేజీ', ariaPlayPause: 'ప్లే లేదా పాజ్', ariaPrevSentence: 'మునుపటి వాక్యం', ariaNextSentence: 'తదుపరి వాక్యం', ariaBack15: '15 సెకన్లు వెనుకకు', ariaFwd15: '15 సెకన్లు ముందుకు', ariaSmallerText: 'చిన్న అక్షరాలు', ariaLargerText: 'పెద్ద అక్షరాలు', ariaLessLineSpacing: 'తక్కువ లైన్ అంతరం', ariaMoreLineSpacing: 'ఎక్కువ లైన్ అంతరం', ariaWhiteTheme: 'తెలుపు థీమ్', ariaCreamTheme: 'క్రీమ్ థీమ్', ariaBlackTheme: 'నలుపు థీమ్', ariaSpeed: 'వేగం', ariaCarMode: 'కార్ మోడ్', ariaNowPlaying: 'ఇప్పుడు ప్లే అవుతోంది, పుస్తకం తెరవడానికి నొక్కండి', ariaStopListening: 'వినడం ఆపండి' },
  hi: { appTitle: 'ऑफ़लाइन EPUB रीडर', appSub: 'कोई भी किताब पढ़ें या सुनें — पूरी तरह ऑफ़लाइन, मुफ़्त, निजी।', openBook: '📖 किताब खोलें', openHint: 'EPUB या PDF — फ़ाइल आपके डिवाइस से बाहर नहीं जाती।', continueListening: 'सुनना जारी रखें', continue: '▶ जारी रखें', recentBooks: 'हाल की किताबें', noBooksYet: 'अभी कोई किताब नहीं। शुरू करने के लिए EPUB या PDF खोलें।', backup: '⬇ लाइब्रेरी बैकअप', restore: '⬆ लाइब्रेरी पुनर्स्थापित करें', storage: '🗄 भंडारण', voices: '🔊 आवाज़ें', languages: '🌐 भाषाएँ', chapters: 'अध्याय', bookmarks: 'बुकमार्क', highlights: 'हाइलाइट', searchPh: 'किताब में खोजें…', gotoPagePh: 'पृष्ठ #', go: 'जाएँ', playBelow: '▶ ज़ोर से पढ़ें', settings: 'सेटिंग्स', theme: 'थीम', themeBook: 'किताब का पन्ना', themeWhite: 'सफ़ेद', themeDark: 'अंधेरा', direction: 'पन्ने की दिशा', dirVertical: 'ऊर्ध्व पृष्ठ', dirHorizontal: 'क्षैतिज पलटें', font: 'फ़ॉन्ट', fontSerif: 'सेरिफ़ (किताब)', fontSans: 'सैन्स (साफ़)', fontTelugu: 'तेलुगु', fontSize: 'अक्षर आकार', lineSpacing: 'पंक्ति अंतर', voice: 'आवाज़', genre: 'शैली', moodFollow: 'मूड का पालन करें', sleepDefault: 'स्लीप टाइमर', off: 'बंद', largeText: 'बड़े अक्षर', highContrast: 'उच्च कंट्रास्ट', voiceNote: 'आपके फ़ोन की अपनी आवाज़ पढ़ती है — पूरी तरह ऑफ़लाइन, कोई सर्वर नहीं, कोई डाउनलोड नहीं। भारतीय आवाज़ों को प्राथमिकता मिलती है। किताब की भाषा अपने आप पहचानी जाती है।', exportHighlights: 'हाइलाइट निर्यात करें', edgeVoice: 'तेलुगु/हिंदी आवाज़', voiceFemale: 'महिला आवाज़', voiceMale: 'पुरुष आवाज़', nowMood: 'अभी:', mood: 'मूड', define: 'अर्थ', hear: '🔊 सुनें', highlight: '✎ हाइलाइट', copy: 'कॉपी', ariaBack: 'पीछे', ariaFocusMode: 'फ़ोकस मोड', ariaBookmark: 'बुकमार्क', ariaAddNote: 'नोट जोड़ें', ariaMenu: 'मेनू', ariaExitFocus: 'फ़ोकस मोड से बाहर निकलें', ariaPrevPage: 'पिछला पृष्ठ', ariaNextPage: 'अगला पृष्ठ', ariaPage: 'पृष्ठ', ariaPlayPause: 'चलाएँ या रोकें', ariaPrevSentence: 'पिछला वाक्य', ariaNextSentence: 'अगला वाक्य', ariaBack15: '15 सेकंड पीछे', ariaFwd15: '15 सेकंड आगे', ariaSmallerText: 'छोटे अक्षर', ariaLargerText: 'बड़े अक्षर', ariaLessLineSpacing: 'कम पंक्ति अंतर', ariaMoreLineSpacing: 'अधिक पंक्ति अंतर', ariaWhiteTheme: 'सफ़ेद थीम', ariaCreamTheme: 'क्रीम थीम', ariaBlackTheme: 'काली थीम', ariaSpeed: 'गति', ariaCarMode: 'कार मोड', ariaNowPlaying: 'अभी चल रहा है, किताब खोलने के लिए टैप करें', ariaStopListening: 'सुनना बंद करें' }
};
function browserUiLang() {
  const l = (navigator.language || 'en').toLowerCase();
  if (l.indexOf('te') === 0) return 'te';
  if (l.indexOf('hi') === 0) return 'hi';
  return 'en';
}
function t(key) { const lang = settings.uiLang || 'en'; return (I18N[lang] && I18N[lang][key]) || I18N.en[key] || key; }
function applyI18n() {
  $$('[data-i18n]').forEach(n => { n.textContent = t(n.dataset.i18n); });
  $$('[data-i18n-ph]').forEach(n => { n.placeholder = t(n.dataset.i18nPh); });
  $$('[data-i18n-aria]').forEach(n => { n.setAttribute('aria-label', t(n.dataset.i18nAria)); });
  document.documentElement.lang = settings.uiLang || 'en';
}

/* ---------------- settings (localStorage) ---------------- */
const SETTINGS_KEY = 'epubreader.settings.v1';
/* v3.1 additions: align (default/left/justify), page3d (3D curl on/off),
   volumeKeys (volume keys turn pages), autoReadAloud (start narration on
   chapter open), defPreview (auto-show definition on selection),
   offlineDict (offline dictionary on/off), brightness (30–100),
   brightnessOn, nightLight. */
const defaults = { theme: 'book', direction: 'horizontal', font: 'serif', fontSize: 3, lineSpacing: 2, uiLang: 'en', moodFollow: true, sleepDefault: 0, largeText: false, highContrast: false, align: 'default', page3d: true, volumeKeys: false, autoReadAloud: false, defPreview: true, offlineDict: true, brightness: 100, brightnessOn: false, nightLight: false, twoPage: true, emotion: true, edgeVoice: 'female', enVoice: 'device', tehiVoice: 'device' };
let settings = Object.assign({}, defaults);
try { const s = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}'); settings = Object.assign({}, defaults, s); } catch (e) {}
function saveSettings() { try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch (e) {} }

/* ---------------- IndexedDB (book bytes + chapter cache + audio cache) ---------------- */
const DB_NAME = 'epubreader', DB_VER = 2;
let dbPromise = null;
function openDB() {
  if (dbPromise) return dbPromise;
  // v3.2 (F24): IndexedDB can be missing or blocked in some browsers. A
  // rejected promise used to be cached forever, so one failed open poisoned
  // every later storage call for the whole session. Reset on failure so a
  // later attempt can retry, and fail fast with a clear error when IDB
  // does not exist at all.
  if (typeof indexedDB === 'undefined') {
    dbPromise = Promise.reject(new Error('IndexedDB is not available in this browser'));
    return dbPromise;
  }
  dbPromise = new Promise((resolve, reject) => {
    let req;
    try { req = indexedDB.open(DB_NAME, DB_VER); } catch (e) { dbPromise = null; reject(e); return; }
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('books')) db.createObjectStore('books', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('chapters')) db.createObjectStore('chapters', { keyPath: 'key' });
      if (!db.objectStoreNames.contains('audio')) db.createObjectStore('audio', { keyPath: 'key' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => { dbPromise = null; reject(req.error); };
    req.onblocked = () => { dbPromise = null; reject(new Error('IndexedDB open was blocked')); };
  });
  return dbPromise;
}
function idbPut(store, value) { return openDB().then(db => new Promise((res, rej) => { const tx = db.transaction(store, 'readwrite'); tx.objectStore(store).put(value); tx.oncomplete = res; tx.onerror = () => rej(tx.error); })); }
function idbGet(store, key) { return openDB().then(db => new Promise((res, rej) => { const req = db.transaction(store).objectStore(store).get(key); req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); })); }
function idbDelete(store, key) { return openDB().then(db => new Promise((res, rej) => { const tx = db.transaction(store, 'readwrite'); tx.objectStore(store).delete(key); tx.oncomplete = res; tx.onerror = () => rej(tx.error); })); }
function idbAll(store) { return openDB().then(db => new Promise((res, rej) => { const req = db.transaction(store).objectStore(store).getAll(); req.onsuccess = () => res(req.result || []); req.onerror = () => rej(req.error); })); }
function idbCountChapters(bookId) { return idbAll('chapters').then(all => all.filter(c => c.key.indexOf(bookId + '::') === 0).length); }
function idbClearAudioForBook(bookId) { return idbAll('audio').then(async all => { for (const r of all.filter(r => r.key.indexOf(bookId + '::') === 0)) await idbDelete('audio', r.key).catch(() => {}); }); }

/* v3.2 (F24) — book-file fallback via the Cache API. If IndexedDB cannot
   store the book (blocked / denied storage in some browsers — the v3.1 live
   test hit exactly this: the app warned "could not be saved" and Continue
   found no file), the EPUB/PDF bytes go into the Cache API instead. It is
   the same store the voice cache already uses, so it works wherever the
   voice download persists. Type/title ride in localStorage; the bytes are
   verified by reading them back, same as the IndexedDB path. */
const BOOK_CACHE = 'epubreader-books-v1';
function bookCacheKey(id) { return '/__book__/' + id; }
async function bookCachePut(id, buf) {
  const cache = await caches.open(BOOK_CACHE);
  await cache.put(new Request(bookCacheKey(id)), new Response(buf));
  const check = await cache.match(new Request(bookCacheKey(id)));
  if (!check) throw new Error('cache save did not stick');
}
async function bookCacheGet(id) {
  const cache = await caches.open(BOOK_CACHE);
  const res = await cache.match(new Request(bookCacheKey(id)));
  if (!res) return null;
  const buf = await res.arrayBuffer();
  if (!buf || !buf.byteLength) return null;
  return buf;
}
/* v3.3 (F35 — root cause): a saved book must survive a single store failing.
   v3/v3.1/v3.2 wrote the file to ONE store only (IndexedDB, else Cache API
   as a fallback) — when that one store lost the record, the book was gone
   and "Continue" broke, with no copy anywhere to recover from. Now the file
   is written to BOTH stores and each copy is verified by reading it back.
   A book is reported saved only when at least one verified copy exists. */
async function saveBookFile(meta, isPdf, buf) {
  let idbOk = false, cacheOk = false, idbErr = null, cacheErr = null;
  try {
    await idbPut('books', { id: meta.id, type: isPdf ? 'pdf' : 'epub', data: buf, title: meta.title });
    const check = await idbGet('books', meta.id);
    if (!check || !check.data) throw new Error('save did not stick');
    idbOk = true;
  } catch (e) { idbErr = e; }
  try {
    try { localStorage.setItem('epubreader.bookmeta.' + meta.id, JSON.stringify({ type: isPdf ? 'pdf' : 'epub', title: meta.title })); } catch (e2) {}
    await bookCachePut(meta.id, buf);
    const check = await bookCacheGet(meta.id);
    if (!check) throw new Error('cache save did not stick');
    cacheOk = true;
  } catch (e2) { cacheErr = e2; }
  if (idbOk || cacheOk) return { ok: true, via: idbOk && cacheOk ? 'idb+cache' : (idbOk ? 'idb' : 'cache'), idbError: idbErr, cacheError: cacheErr };
  return { ok: false, via: null, error: idbErr, cacheError: cacheErr };
}
async function loadBookFile(id) {
  const rec = await idbGet('books', id).catch(() => null);
  const buf = await bookCacheGet(id).catch(() => null);
  // v3.3 (F35): self-heal — if one store lost the file but the other still
  // has it, restore the missing copy at once so the loss never repeats.
  if (rec && rec.data && !buf) {
    bookCachePut(id, rec.data).catch(() => {});
    try { localStorage.setItem('epubreader.bookmeta.' + id, JSON.stringify({ type: rec.type || 'epub', title: rec.title || '' })); } catch (e) {}
    return rec;
  }
  if (buf) {
    let bm = null;
    try { bm = JSON.parse(localStorage.getItem('epubreader.bookmeta.' + id) || 'null'); } catch (e) {}
    if (!rec || !rec.data) {
      idbPut('books', { id, type: (bm && bm.type) || 'epub', data: buf, title: (bm && bm.title) || '' }).catch(() => {});
    }
    return { id, type: (bm && bm.type) || 'epub', data: buf, title: (bm && bm.title) || '' };
  }
  if (rec && rec.data) return rec;
  return null;
}

/* ---------------- library index (localStorage) ---------------- */
const LIB_KEY = 'epubreader.library.v1';
let library = [];
try { library = JSON.parse(localStorage.getItem(LIB_KEY) || '[]'); } catch (e) { library = []; }
function saveLibrary() { try { localStorage.setItem(LIB_KEY, JSON.stringify(library)); } catch (e) {} }
function bookIdFor(title, author, type) {
  // v3.6.5 (d): the id MUST distinguish a PDF from an EPUB with the same
  // title+author. The old hash (title+author only) gave both the same id,
  // so uploading test-english.pdf REPLACED the test-english.epub library
  // entry, overwrote its IndexedDB bytes, and the PDF reader even showed
  // the EPUB's cached chapter sentences. EPUBs keep the legacy id (no
  // type) so existing EPUB library entries and positions are untouched;
  // PDFs pass 'pdf', so a PDF never collides with an EPUB again.
  const key = title + '|' + author + (type ? '|' + type : '');
  return 'b' + Math.abs([...key].reduce((a, c) => ((a << 5) - a + c.charCodeAt(0)) | 0, 0)).toString(36);
}

/* ---------------- global state ---------------- */
const state = {
  book: null,
  bookType: null,
  meta: null,
  chapters: [],
  currentChapter: 0,
  paragraphs: [],
  sentences: [],
  sentenceIndex: 0,
  playing: false,
  speaking: false,
  speed: 1,
  mood: 'neutral',
  pages: [],
  currentPage: 0,
  totalPages: 0,
  pageTotal: 0,
  pageTotalKey: '',
  pageNodes: [],      // v3.2: the chapter's display nodes in order (re-attached on every paginate)
  measureH1: null,    // v3.2: the chapter-title h1 used only for measuring page 0
  followNarration: true, // v3.2: view follows the sentence being read; a manual page turn detaches it (narration keeps going)
  cacheCount: 0,
  preloadIdx: -1,
  preloadBusy: false,
  bookmarks: [],
  highlights: [],
  completedChapters: {},
  voice: null,
  voices: [],
  sleepTimerId: null,
  sleepEndsAt: 0,
  lastSpokenAt: 0,
  avgSentenceSec: 4,
  perBook: {},
  resumeRecap: null,
  pdfDoc: null, pdfPageText: null, // v3.8.1: PDF pages extract chapter-by-chapter on demand
  searchIndex: [],
};
let pauseTimer = null;
let suppressClick = false; // v3.2: a drag-curl release must not fire tap-to-hear
/* v3.2: the page height is NOT fixed — the download bar shows/hides (37px),
   the keyboard/orientation/split-screen change the viewport. Pagination is
   computed from the live page height, so a height change after paginate()
   leaves pages packed for the wrong height (v3.2 test: pages packed while
   the bar was hidden overflowed by 3px once it showed — and up to 37px).
   A ResizeObserver on the flip-wrap re-paginates whenever its size changes.
   No loop: paginate() moves text between pages, it never changes the wrap's
   own size (its content is absolutely positioned). Debounced, horizontal
   mode only — same guard as the window-resize handler. */
let flipRO = null, flipROTimer = null, flipLastW = 0, flipLastH = 0;
function onFlipResize(entries) {
  if (!state.meta || settings.direction !== 'horizontal') return;
  // v3.6.5 (c): the download bar showing/hiding changes the wrap height by
  // ~37px, and re-paginating on that flips the page count (5 -> 4) with no
  // navigation at all (v3.6.4 live: "1 / 2, 50%" vs "1 / 3, 33%"). Ignore
  // height-only changes smaller than a bar height — the pages stay as
  // computed at the settled (bar-hidden) height, so the count never flips
  // on a bar toggle. A real resize (orientation, window size) changes the
  // width or the height by far more, so it still re-paginates. (While the
  // bar is up, the bottom line or two of a page can sit under the shorter
  // wrap — transient, and it resolves the moment the bar hides, with the
  // count unchanged.)
  let w = 0, h = 0;
  if (entries && entries[0] && entries[0].contentRect) { w = entries[0].contentRect.width; h = entries[0].contentRect.height; }
  else { const fw = document.querySelector('#flipWrap'); if (!fw) return; w = fw.clientWidth; h = fw.clientHeight; }
  if (flipLastW && flipLastH) {
    const dw = Math.abs(w - flipLastW), dh = Math.abs(h - flipLastH);
    if (dw < 2 && dh < 60) return; // bar toggle (or jitter) — keep the settled pagination
  }
  flipLastW = w; flipLastH = h;
  clearTimeout(flipROTimer);
  flipROTimer = setTimeout(() => { if (state.meta && settings.direction === 'horizontal') paginate(); }, 60);
}

/* ---------------- moods & genres (spec §7) ---------------- */
const MOODS = {
  // v3.4 (fix g): pauses are natural speech gaps now (200–450ms), not the
  // long dead air (450–1200ms) that made 1x feel sluggish. Each mood keeps
  // its character (scary pauses longest, dialogue shortest) but none of
  // them stalls the flow.
  tense:   { label: 'Tense',    speed: 0.85, pitch: -1, pause: 300, reveal: 600, color: '#8a5a2b' },
  sad:     { label: 'Sad',      speed: 0.80, pitch: -1, pause: 400, reveal: 600, color: '#5b6b8c' },
  warm:    { label: 'Warm',     speed: 0.95, pitch: 0,  pause: 300, reveal: 400, color: '#b3541e' },
  light:   { label: 'Light',    speed: 1.10, pitch: 1,  pause: 200, reveal: 250, color: '#2e7d4f' },
  scary:   { label: 'Scary',    speed: 0.75, pitch: -2, pause: 450, reveal: 800, color: '#6b2d5b' },
  neutral: { label: 'Neutral',  speed: 1.00, pitch: 0,  pause: 300, reveal: 350, color: '#666666' },
  dialogue:{ label: 'Dialogue', speed: 1.05, pitch: 0,  pause: 150, reveal: 0,   color: '#666666' },
};
const GENRES = {
  thriller:   { mood: 'tense',  base: 0.90, label: 'Thriller / Mystery' },
  romance:    { mood: 'warm',   base: 0.95, label: 'Romance' },
  comedy:     { mood: 'light',  base: 1.10, label: 'Comedy' },
  horror:     { mood: 'scary',  base: 0.80, label: 'Horror' },
  devotional: { mood: 'warm',   base: 0.90, label: 'Devotional' },
  biography:  { mood: 'neutral',base: 1.00, label: 'Biography' },
  selfhelp:   { mood: 'neutral',base: 1.05, label: 'Self-help' },
  children:   { mood: 'light',  base: 1.05, label: "Children's story" },
};
function moodOfChapter(ch) {
  if (!settings.moodFollow) return 'neutral';
  if (ch && ch.mood) return ch.mood;
  return (GENRES[currentGenre()] || GENRES.thriller).mood;
}
// v3.4 (fix f): GENRE AUTO-DETECTION. The narration mode is never
// user-selected — the app detects the book's genre from the book itself
// (title, subtitle/description, chapter titles, and a sample of the text)
// and sets the voice + narration (mood, pace) to fit. Keywords cover
// English and Telugu script (the books are in either); the title weighs
// most, then the description, then the text sample. The manual Genre
// dropdown is gone; the detected genre is shown read-only in Settings.
const GENRE_KEYWORDS = {
  thriller: ['murder', 'mystery', 'killer', 'detective', 'crime', 'secret', 'dead', 'death', 'midnight', 'suspense', 'investigat', 'police', 'blood', 'danger', 'hidden', 'clue', 'chase', 'escape', 'weapon', 'thriller', 'suspect', 'victim', 'రహస్య', 'హత్య', 'చావు', 'దెయ్యం', 'భయం', 'నేరం', 'పోలీసు', 'చీకటి', 'మిస్టరీ', 'సందేశ'],
  romance: ['love', 'romance', 'romantic', 'heart', 'kiss', 'wedding', 'marriage', 'beloved', 'lover', 'passion', 'embrace', 'darling', 'sweetheart', 'soulmate', 'ప్రేమ', 'పెళ్లి', 'గుండె', 'ప్రియు'],
  comedy: ['funny', 'laugh', 'comedy', 'humor', 'humour', 'joke', 'hilarious', 'fun', 'smile', 'witty', 'నవ్వు', 'హాస్య', 'జోక్', 'సరదా'],
  horror: ['horror', 'demon', 'haunted', 'scary', 'scream', 'monster', 'devil', 'witch', 'curse', 'possess', 'eerie', 'nightmare', 'భూతం', 'శాపం', 'రక్తం', 'దుష్ట', 'పీడకల'],
  devotional: ['god', 'goddess', 'temple', 'prayer', 'devotion', 'divine', 'bhakti', 'spiritual', 'mantra', 'deity', 'puja', 'sacred', 'hymn', 'భక్తి', 'దేవుడు', 'గుడి', 'పూజ', 'మంత్రం', 'దేవత', 'ఆధ్యాత్మిక'],
  biography: ['biography', 'autobiography', 'memoir', 'life story', 'life of', 'biograph', 'జీవిత', 'ఆత్మకథ', 'చరిత్ర'],
  selfhelp: ['self-help', 'self help', 'success', 'habit', 'motivation', 'motivational', 'goal', 'productivity', 'mindset', 'improve', 'growth', 'discipline', 'విజయం', 'అలవాటు', 'లక్ష్యం', 'ప్రేరణ'],
  children: ['children', 'kids', 'fairy', 'bedtime', 'moral story', 'childrens', 'tale', 'పిల్లలు', 'కథ', 'జంతువు', 'నీతి'],
};
function scoreGenreText(text, weight, scores) {
  const t = (text || '').toLowerCase();
  if (!t) return;
  for (const g in GENRE_KEYWORDS) {
    for (const kw of GENRE_KEYWORDS[g]) {
      let idx = t.indexOf(kw), n = 0;
      while (idx >= 0 && n < 5) { n++; idx = t.indexOf(kw, idx + kw.length); }
      if (n) scores[g] = (scores[g] || 0) + weight * n;
    }
  }
}
function detectGenreFromParts(title, subtitle, description, chapterTitles, sampleText) {
  const scores = {};
  scoreGenreText(title, 6, scores); // the title is the strongest signal
  scoreGenreText(subtitle, 3, scores);
  scoreGenreText(description, 3, scores);
  scoreGenreText(chapterTitles, 2, scores);
  scoreGenreText(sampleText, 1, scores);
  let best = 'thriller', bestScore = 0;
  for (const g in scores) {
    if (scores[g] > bestScore) { best = g; bestScore = scores[g]; }
  }
  // no keyword hit at all — fall back to thriller (the long-standing
  // default), so the narration still has a defined mode.
  return best;
}
// The book's detected genre (per book, stored on its metadata). Falls back
// to thriller when nothing is detected yet (or no book is open).
function currentGenre() {
  return (state.meta && state.meta.genre && GENRES[state.meta.genre]) ? state.meta.genre : 'thriller';
}
function refreshGenreDisplay() {
  const g = $('#genreDetected');
  if (g) g.textContent = GENRES[currentGenre()].label + ' (auto-detected)';
}
async function detectGenreForBook() {
  if (!state.meta) return;
  const meta = state.meta;
  const chTitles = (state.chapters || []).map(c => c.title).join(' ');
  // metadata-only guess first (instant, shown right away)
  meta.genre = detectGenreFromParts(meta.title, meta.subtitle, meta.description, chTitles, '');
  refreshGenreDisplay();
  // refine with a sample of the first narratable chapter's text
  try {
    const first = nextNarratableChapter(0);
    if (first != null) {
      const rec = await loadChapterText(first).catch(() => null);
      if (rec && state.meta === meta) {
        const sample = rec.paras.map(p => p.text || '').join(' ').slice(0, 6000);
        const refined = detectGenreFromParts(meta.title, meta.subtitle, meta.description, chTitles, sample);
        if (refined !== meta.genre) {
          meta.genre = refined;
          refreshGenreDisplay();
          // the mood follows the genre — re-apply it for the current chapter
          if (state.meta === meta) {
            setMood(moodOfChapter(state.chapters[state.currentChapter]));
            // v3.6.3 (F70): do NOT reload the chapter here. The old code
            // called loadChapter(currentChapter) when the user had not
            // started listening — but loadChapter resets currentPage AND
            // sentenceIndex to 0, so a late async refine silently threw a
            // reader on page 3/4 back to page 1/4 (the live focus-exit
            // report). The new mood already shows in the mood strip via
            // setMood above, and it applies to the sentences from the next
            // chapter on (loadChapter picks it up via moodOfChapter).
          }
        }
      }
    }
  } catch (e) { /* detection is best-effort; the metadata guess stands */ }
}
function setMood(name, announce) {
  state.mood = MOODS[name] ? name : 'neutral';
  const m = MOODS[state.mood];
  const n = $('#moodName'); if (n) n.textContent = m.label;
  const d = $('#moodDot'); if (d) d.style.background = m.color;
  const strip = $('#moodStrip'); if (strip) strip.classList.toggle('hidden', !settings.moodFollow);
  if (announce) toast('Mood: ' + m.label);
}

/* ---------------- TTS engine (v3) ---------------- */
// English/Hindi: Kokoro-82M via kokoro-js. Synthesis runs in a Web Worker
// when possible (the UI never freezes); falls back to the main thread.
// Telugu: GOOGLE Telugu voice (translate_tts web endpoint) — clear, natural,
// no device install, no huge model. Audio plays through <audio> elements
// (media playback needs no CORS); a Service Worker caches the audio so
// repeat listens work offline. MMS is gone entirely — no Meta voice anywhere.
// NO device speechSynthesis voice is used anywhere, and no "install a voice
// on your device" dialog exists.
// PAUSE IS DECOUPLED: Play/Pause handlers are synchronous and never await
// synthesis or a download. Pause stops the audio element at once, bumps the
// tokens (cancelling every in-flight fetch/synthesis), and returns
// immediately — it works even while a voice is still loading.

const NEURAL = {
  kokoro: null, kokoroLoading: null,
  kokoroWorker: null, kokoroWorkerFailed: false, kokoroWorkerReady: null,
  kokoroWorkerSeq: 0, kokoroWorkerPending: new Map(),
  kokoroWarmed: false,          // v3.5 (F57): first-inference warm-up done this session
  kokoroWarmupAttempts: 0,      // v3.5 (F57): warm-up runs started (observable for tests)
  audioEl: null,                 // single <audio> for Kokoro (PCM) playback
  wordTimer: null,
  playToken: 0,                  // bump to cancel in-flight playback
  prefetch: new Map(),           // Kokoro "chapter:sentence" -> clip | Promise
  prefetchToken: 0,              // bump to cancel in-flight prefetch
  narrationToken: 0,             // bump to invalidate a stale narration loop
  consecFail: 0,
  status: '',
  statusLang: null,              // v3.3 (F36): the language a status belongs to — a Kokoro (en) error must never show on a Telugu/Hindi book
  abortCtl: null,                // aborts the in-flight Google fetch
};
const SYNTH_TIMEOUT_MS = 45000;
// v3.9.2: synthesis time scales with text length and device speed.
// The flat 45s cap killed slow-but-working synthesis on weak CPUs,
// triggering a main-thread re-download storm and 60s gaps (live
// Ikigai test). Budget by length instead.
function synthTimeoutFor(text) {
  return Math.max(45000, Math.min(240000, 30000 + String(text || '').length * 400));
}
const KOKORO_LOAD_TIMEOUT_MS = 900000; // v3.6.2 (F58): the Kokoro model is ~92 MB — on a slow phone connection the first download can exceed 5 min. With a now-visible progress bar (fix below) a 15-min budget is honest; the old 5-min budget killed the download and left the user with "English download eh avuthaledhu". Only synthesis keeps the 45 s budget.
// v3.4 (fix g): prefetch 4 sentences ahead (was 2). On first play the
// chapter audio is still downloading, so a 2-sentence buffer runs dry and
// the narration stalls on on-demand downloads (bursts with long gaps).
// Four ahead keeps the next sentences ready while the current one plays,
// so 1x flows instead of stalling.
const PREFETCH_AHEAD = 4; // v3.9.0: effective depth comes from netParams().prefetch
const MAX_CHUNK_CHARS = 180;
const MAX_CONSEC_FAIL = 3;
const KOKORO_MODEL = 'onnx-community/Kokoro-82M-v1.0-ONNX';
const KOKORO_VOICES = {
  // v3.3 (F32): Kokoro is English-only. kokoro-js 1.2.1's voice list has no
  // Hindi voices (hf_alpha/hf_beta are not in it) and its phonemizer is
  // English-only, so Hindi uses Google TTS instead. Do not re-add Hindi
  // voices here — they cannot play through kokoro-js.
  en: ['af_bella', 'af_heart', 'af_sky', 'am_adam', 'am_michael'],
};
const KOKORO_SAMPLE_RATE = 24000;
/* Google Telugu: per-sentence audio, small and incremental. One sentence is
   ~10–30 KB — it downloads in seconds even on a slow connection, unlike a
   115 MB model that never finishes. */
const GT_CHUNK_CHARS = 150;
const GT_MIN_GAP_MS = 300;        // throttle between Google requests (no 403)
const GT_FETCH_TIMEOUT_MS = 20000; // v3.1: fail a hung sentence in 20s (was 60s). On a slow-but-working link canplaythrough fires well before this; only a dead/hung link waits it out, and the bar must not sit at 0% for minutes.
const GT_CHARS_PER_SEC = 10.5;    // measured: ~130 chars -> ~11.4s of audio
/* v3.13.7: Google baseline pace per language (user approved Telugu 1.3x
   sample 2026-12-26). Measured raw Google pace: te 10.6 cps, hi 10.2 cps
   (slow -> 1.30 lift = ~13.5 cps natural), en-IN 12.8 cps (already
   natural ~143 wpm -> 1.10 only, 1.30 would rush ~186 wpm).
   Baseline multiplies the user's speed setting; pitch preserved. */
const GOOGLE_BASE_LIFT = { te: 1.25, hi: 1.25, en: 1.08 }; // v3.14.5 true-normal 1x: te 10.6*1.25=~13.3cps, en ~154wpm (user: 1.12 felt 0.8x slow)
function googleBaseLift(lang) { return GOOGLE_BASE_LIFT[langCode(lang)] || 1.08; }
let gtLastFetchAt = 0;

function langCode(lang) { return (lang || 'en').toLowerCase().slice(0, 2); }
function neuralVoiceFor(lang) {
  // v3.3 (F32): Kokoro is English-only now — Hindi uses Google TTS (see
  // synthesizeNeural). kokoro-js 1.2.1 has no Hindi voice in its list.
  return 'af_bella';
}
function hasVoiceFor(lang) { return ['en', 'hi', 'te'].indexOf(langCode(lang)) >= 0; }
function neuralAudioEl() {
  if (!NEURAL.audioEl) {
    const a = document.createElement('audio');
    a.preload = 'auto';
    a.setAttribute('playsinline', '');
    document.body.appendChild(a);
    NEURAL.audioEl = a;
  }
  return NEURAL.audioEl;
}
function floatToWavBlob(samples, sampleRate) {
  const n = samples.length;
  const buf = new ArrayBuffer(44 + n * 2);
  const v = new DataView(buf);
  const wstr = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  wstr(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); wstr(8, 'WAVE');
  wstr(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true);
  v.setUint16(22, 1, true); v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  wstr(36, 'data'); v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) {
    const s = Math.max(-1, Math.min(1, samples[i] || 0));
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7FFF, true);
  }
  return new Blob([buf], { type: 'audio/wav' });
}

/* ---------------- top download bar (v3) ---------------- */
/* One slim bar pinned to the very TOP of the screen. It shows what is
   downloading (voice / chapter audio) and its progress, so the user never
   has to hunt in Settings — and never wonders whether anything is happening. */
const DL = { active: false, label: '', done: 0, total: 0, lastPaint: 0, pct: 0 };
function setDlProgress(label, done, total, reset) {
  const bar = $('#dlBar'); if (!bar) return;
  // v3.6.3 (F66): a LABEL CHANGE always paints immediately — the user must
  // see the new state (e.g. "Downloading…" -> "Preparing…"). Only
  // same-label progress updates are throttled. The old throttle ate a label
  // change when Play followed a download paint within 150 ms, so the top
  // bar kept showing the stale download label while the audio bar already
  // said "Preparing…" (caught by the C1 probe).
  const labelChanged = (label || '') !== DL.label;
  const pct = total > 0 ? Math.round((done / total) * 100) : 0;
  // v3.6.5 (monotonic bar): the bar must never move BACKWARD on the same
  // label. The v3.6.4 live test saw 98 → 0 → gone: a precache callback
  // (1/4 = 25%), a model reload restarting at 0, or a re-prepare all
  // repaint the same label lower. A genuine new download passes
  // reset=true (or hides the bar first, which resets the baseline) —
  // anything else that goes backward is stale and is dropped. Compare PCT,
  // not raw done: the precache reports file counts (total 4) while the
  // worker reports 100.
  if (reset) DL.pct = 0;
  if (!labelChanged && DL.active && pct < DL.pct) return;
  DL.active = true; DL.label = label || ''; DL.done = done || 0; DL.total = total || 0;
  bar.classList.remove('hidden');
  const now = performance.now();
  if (!labelChanged && now - DL.lastPaint < 150 && done < total) return; // throttle DOM writes
  DL.lastPaint = now;
  DL.pct = pct;
  // v3.6.6 (secondary b): a Preparing label is a state, not a download —
  // "Preparing English voice… — 0/100" reads as a stuck 0% download while
  // Kokoro warms up (silent cache load + first inference, no progress
  // events). Show the label without the fraction.
  const showFrac = total > 0 && (label || '').indexOf('Preparing') !== 0;
  $('#dlLabel').textContent = label + (showFrac ? ' — ' + done + '/' + total : '');
  $('#dlFill').style.width = pct + '%';
  $('#dlPct').textContent = pct + '%';
}
function setDlMessage(label, pct) {
  const bar = $('#dlBar'); if (!bar) return;
  DL.active = true; DL.label = label || '';
  DL.pct = pct != null ? Math.round(clamp(pct, 0, 100)) : 100; // v3.6.5: keep the monotonic baseline consistent with the painted message
  $('#dlLabel').textContent = label;
  // pct is the HONEST progress (a failure message must not show a full bar)
  $('#dlFill').style.width = (pct != null ? clamp(pct, 0, 100) : 100) + '%';
  $('#dlPct').textContent = pct != null ? Math.round(pct) + '%' : '';
  bar.classList.remove('hidden');
}
function hideDlBar() {
  const bar = $('#dlBar'); if (!bar) return;
  DL.active = false;
  DL.pct = 0; // v3.6.5: a hidden bar is a finished generation — the next download starts at 0
  bar.classList.add('hidden');
}
// v3.3 (F36): a voice error belongs to ONE language. setNeuralStatus takes
// the language it is about; updateAudioBar only shows it for a book in that
// language, so a Kokoro (English) failure never haunts a Telugu/Hindi book.
function setNeuralStatus(msg, lang) {
  NEURAL.status = msg || '';
  NEURAL.statusLang = msg ? (langCode(lang || '') || null) : null;
  const n = $('#kokoroNote');
  if (n) n.textContent = msg || 'Your phone\u2019s own voice reads — fully offline, no servers, no downloads. Indian voices are preferred automatically. The book\u2019s language is detected automatically.';
  updateVoicePanel();
  updateAudioBar();
}

// v3.6.2 (F58 — "English download eh avuthaledhu"): one normalizer for
// Kokoro download progress, shared by the worker onmessage handler and the
// main-thread ensureKokoro progress callback. transformers.js reports
// {file, progress (0-100), loaded, total}; the worker used to forward ONLY
// {loaded,total} while the handler read d.progress/d.file, so the bar sat
// at 0% for the whole 92 MB download. Accept progress when present (0-1 or
// 0-100), else loaded/total — never a stuck 0% while bytes are flowing.
// The model file dominates the download, so its progress IS the bar; a tiny
// file finishing only nudges the bar to 2% (never 0%, never backwards).
function kokoroProgressPct(d) {
  if (!d) return null;
  if (typeof d.progress === 'number') return Math.round(Math.max(0, Math.min(1, d.progress > 1 ? d.progress / 100 : d.progress)) * 100);
  if (d.total > 0) return Math.round(Math.max(0, Math.min(1, (d.loaded || 0) / d.total)) * 100);
  return null;
}
let kokoroMbShownAt = 0;
function kokoroProgressToBar(d) {
  // v3.9.0: show real megabytes on the big model file, not only %.
  try {
    if (!kokoroSilentLoad && d && d.total > 5000000 && d.loaded >= 0) {
      if (d.loaded >= d.total) {
        // v3.9.1: download finished, engine still loading — say so
        // instead of sitting at 100/100 (live test: stuck 2+ min).
        setDlMessage('Preparing English voice…');
        return;
      }
      if (Date.now() - kokoroMbShownAt > 600) {
        kokoroMbShownAt = Date.now();
        const mb = (d.loaded / 1048576).toFixed(0), tot = (d.total / 1048576).toFixed(0);
        setDlProgress('Downloading English voice — ' + mb + ' MB of ' + tot + ' MB', d.loaded, d.total);
      }
      return; // the MB label IS the progress for the big file
    }
  } catch (e) {}
  // v3.6.3 (F66): ONE bar, ONE label. The worker progress used to say
  // "Downloading Kokoro voice" while prepareVoiceForBook / downloadLanguage
  // said "Downloading English voice" — the same bar flipped labels
  // mid-load, and the English one froze at 0/100 because nothing ever
  // updated it. The bar now always names the VOICE (English), never the
  // engine. (F67) A cache-hit load is silent: kokoroSilentLoad is set while
  // a load known to come from cache runs, so a cached model never shows a
  // download bar.
  if (kokoroSilentLoad) return;
  const pct = kokoroProgressPct(d);
  if (pct == null) return;
  const file = String((d && d.file) || '');
  if (file.indexOf('model') >= 0 || !file) setDlProgress('Downloading English voice', pct, 100);
  // v3.6.4 (F78): the old `else if (pct >= 100)` branch dragged the bar
  // back to 2/100 whenever a small file (config/tokenizer) finished after
  // the 92 MB model had already reached 100/100 — a backwards jump right
  // at completion. Small files need no representation: the model file's
  // progress IS the bar, and it is monotonic now.
}

/* ---------------- Kokoro in a Web Worker (v3) ---------------- */
/* Synthesis runs off the main thread so the UI never freezes while Kokoro
   thinks. If the worker cannot start or fails, the main thread takes over
   (v2.1 behaviour) — the app keeps working either way. */
const KOKORO_WORKER_SRC = `
let model = null;
var synthQueue = [];
var synthBusy = false;
async function pumpSynth() {
  if (synthBusy) return;
  var job = synthQueue.shift();
  if (!job) return;
  synthBusy = true;
  var d = job.d;
  try {
    if (!model) throw new Error('kokoro not loaded');
    var audio = await model.generate(d.text, { voice: d.voice, speed: d.speed || 1 });
    var arr = audio.audio;
    self.postMessage({ type: 'audio', id: d.id, audio: arr, sampling_rate: audio.sampling_rate }, [arr.buffer]);
  } catch (err) {
    self.postMessage({ type: 'error', id: d.id, error: String((err && err.message) || err) });
  }
  synthBusy = false;
  pumpSynth();
}
self.onmessage = async function (e) {
  var d = e.data || {};
  try {
    if (d.type === 'load') {
      var mod = await import('https://cdn.jsdelivr.net/npm/kokoro-js@1.2.1/+esm');
      try { if (mod.env) mod.env.useBrowserCache = true; } catch (e) {}
      // v3.9.0: WebGPU first (much faster synthesis on phones that
      // support it), WASM fallback. v3.9.1: the main thread picks the
      // device and kills a stalled attempt (live test: WebGPU load
      // hung forever in a desktop Chromium with no progress events).
      var dev = d.device || 'auto';
      if (dev === 'auto') {
        dev = 'wasm';
        if (typeof navigator !== 'undefined' && navigator.gpu) {
          try {
            var adapter = await Promise.race([navigator.gpu.requestAdapter(), new Promise(function (r) { setTimeout(function () { r(null); }, 5000); })]);
            if (adapter) dev = 'webgpu';
          } catch (eA) {}
        }
      }
      var loadOpts = {
        dtype: d.dtype || 'q4', device: dev,
        // v3.6.2 (F58): forward file + normalized progress (0-1) AND
        // loaded/total. The old code posted only {loaded,total} while the
        // main thread read d.progress/d.file — the bar never moved from 0%
        // for the whole 92 MB download, so the user saw "English download
        // eh avuthaledhu". transformers.js progress is 0-100; normalize.
        progress_callback: function (p) { try { var prog = 0; if (typeof p.progress === 'number') prog = p.progress > 1 ? p.progress / 100 : p.progress; else if (p.total) prog = (p.loaded || 0) / p.total; self.postMessage({ type: 'progress', file: p.file || '', progress: prog, loaded: p.loaded || 0, total: p.total || 0 }); } catch (err) {} }
      };
      try { model = await mod.KokoroTTS.from_pretrained('onnx-community/Kokoro-82M-v1.0-ONNX', loadOpts); }
      catch (e1) {
        if (dev !== 'wasm') { loadOpts.device = 'wasm'; dev = 'wasm'; model = await mod.KokoroTTS.from_pretrained('onnx-community/Kokoro-82M-v1.0-ONNX', loadOpts); }
        else if (loadOpts.dtype !== 'q8') { loadOpts.dtype = 'q8'; model = await mod.KokoroTTS.from_pretrained('onnx-community/Kokoro-82M-v1.0-ONNX', loadOpts); }
        else throw e1;
      }
      try { if (mod.env && mod.env.backends && mod.env.backends.onnx && mod.env.backends.onnx.wasm) mod.env.backends.onnx.wasm.numThreads = Math.min(d.threads || 4, (navigator.hardwareConcurrency || 1)); } catch (eT) {}
      self.postMessage({ type: 'loaded', id: d.id, device: dev });
    } else if (d.type === 'synth') {
      // v3.9.2: priority queue — the sentence being played jumps
      // ahead of background prefetch jobs.
      var job = { d: d };
      if (d.priority === 'high') synthQueue.unshift(job); else synthQueue.push(job);
      pumpSynth();
      return;
    }
  } catch (err) {
    self.postMessage({ type: 'error', id: d.id, error: String((err && err.message) || err) });
  }
};
`;
function kokoroWorkerStart() {
  if (NEURAL.kokoroWorkerFailed) return null;
  if (NEURAL.kokoroWorker) return NEURAL.kokoroWorker;
  try {
    const blob = new Blob([KOKORO_WORKER_SRC], { type: 'text/javascript' });
    const url = URL.createObjectURL(blob);
    const w = new Worker(url, { type: 'module' });
    w.onerror = () => { try { w.terminate(); } catch (e2) {} if (NEURAL.kokoroWorker === w) NEURAL.kokoroWorker = null; kokoroWorkerReady = null; }; // v3.9.9: rebuild after a worker crash instead of hanging
    w.onmessage = (e) => {
      const d = e.data || {};
      if (d.type === 'progress') {
        if (NEURAL.kokoroStallReset) { try { NEURAL.kokoroStallReset(); } catch (e) {} }
        // v3.6.2 (F58): the worker now posts {file, progress, loaded,
        // total} and the handler accepts progress when present, falling
        // back to loaded/total — see kokoroProgressToBar. The old handler
        // read d.progress/d.file while the worker sent only loaded/total,
        // so the bar sat at 0% for the whole 92 MB download.
        kokoroProgressToBar(d);
        return;
      }
      const p = NEURAL.kokoroWorkerPending.get(d.id);
      if (!p) return;
      NEURAL.kokoroWorkerPending.delete(d.id);
      if (d.type === 'error') p.reject(new Error(d.error || 'worker error'));
      else if (d.type === 'loaded') { if (d.device) { NEURAL.kokoroDevice = d.device; updateKokoroDiag(); } p.resolve(true); }
      else if (d.type === 'audio') p.resolve({ samples: d.audio, sampleRate: d.sampling_rate || KOKORO_SAMPLE_RATE });
    };
    w.onerror = () => kokoroWorkerFail(new Error('Kokoro worker error'));
    NEURAL.kokoroWorker = w;
    return w;
  } catch (e) {
    NEURAL.kokoroWorkerFailed = true;
    return null;
  }
}
// v3.4 (fix a): a LOAD failure must not permanently poison the worker.
// kokoroWorkerFail is now only for a genuine worker crash (w.onerror).
// A load failure just resets the worker so the next attempt starts fresh —
// a transient network hiccup must not kill English for the session.
function kokoroWorkerReset(clearReady) {
  NEURAL.kokoroWorkerPending.forEach(p => p.reject(new Error('Kokoro worker reset')));
  NEURAL.kokoroWorkerPending.clear();
  if (NEURAL.kokoroWorker) { try { NEURAL.kokoroWorker.terminate(); } catch (e) {} NEURAL.kokoroWorker = null; }
  // v3.6.3 (F65): a reset MUST also drop the cached ready-promise.
  // removeKokoroModel() terminated the worker but left
  // NEURAL.kokoroWorkerReady holding the old RESOLVED promise, so the next
  // ensureKokoroWorker() returned it instantly — no fresh load, no progress
  // events (bar stuck 0%), and the first synth failed on a model-less
  // worker until a reload reset all state. The retry inside
  // ensureKokoroWorker passes false: its own IIFE is still the in-flight
  // load, and concurrent callers must keep sharing it instead of starting
  // a duplicate load (the catch below re-nulls it on final failure).
  if (clearReady !== false) NEURAL.kokoroWorkerReady = null;
}
function kokoroWorkerFail(err) {
  // Genuine worker crash (w.onerror) — the worker is dead for the session.
  NEURAL.kokoroWorkerFailed = true;
  NEURAL.kokoroWorkerReady = null;
  NEURAL.kokoroWorkerPending.forEach(p => p.reject(err || new Error('Kokoro worker failed')));
  NEURAL.kokoroWorkerPending.clear();
  if (NEURAL.kokoroWorker) { try { NEURAL.kokoroWorker.terminate(); } catch (e) {} NEURAL.kokoroWorker = null; }
}
function kokoroWorkerCall(msg, timeoutMs, stallMs) {
  const w = kokoroWorkerStart();
  if (!w) return Promise.reject(new Error('worker unavailable'));
  const id = ++NEURAL.kokoroWorkerSeq;
  return new Promise((resolve, reject) => {
    // v3.9.1: stall detection for loads — progress events reset the
    // stall timer, so a legit slow download keeps going while a hung
    // engine load (no events at all) fails fast and can retry.
    let stallTimer = null;
    const armStall = () => {
      if (!stallMs) return;
      if (stallTimer) clearTimeout(stallTimer);
      stallTimer = setTimeout(() => {
        NEURAL.kokoroWorkerPending.delete(id);
        if (NEURAL.kokoroStallReset === armStall) NEURAL.kokoroStallReset = null;
        reject(new Error('Kokoro load stalled'));
      }, stallMs);
    };
    if (stallMs) { NEURAL.kokoroStallReset = armStall; armStall(); }
    const timer = setTimeout(() => {
      NEURAL.kokoroWorkerPending.delete(id);
      if (stallTimer) clearTimeout(stallTimer);
      reject(new Error('Kokoro worker timed out'));
    }, timeoutMs || 60000);
    NEURAL.kokoroWorkerPending.set(id, {
      resolve: (v) => { clearTimeout(timer); if (stallTimer) clearTimeout(stallTimer); if (NEURAL.kokoroStallReset === armStall) NEURAL.kokoroStallReset = null; resolve(v); },
      reject: (e) => { clearTimeout(timer); if (stallTimer) clearTimeout(stallTimer); if (NEURAL.kokoroStallReset === armStall) NEURAL.kokoroStallReset = null; reject(e); },
    });
    try { w.postMessage(Object.assign({ id }, msg)); }
    catch (e) { NEURAL.kokoroWorkerPending.delete(id); clearTimeout(timer); reject(e); }
  });
}
async function ensureKokoroWorker() {
  if (NEURAL.kokoroWorkerReady) return NEURAL.kokoroWorkerReady;
  NEURAL.kokoroWorkerReady = (async () => {
    // v3.4 (fix a): one retry with a fresh worker. A transient load failure
    // (network hiccup, slow link) must not kill English for the session —
    // the old code poisoned the worker on the first load failure and every
    // later Play fell to the main thread, which then failed the same way.
    let lastErr = null;
    const attempts = [{ device: 'auto', stall: 45000 }, { device: 'wasm', stall: 60000 }];
    for (let attempt = 0; attempt < attempts.length; attempt++) {
      try {
        await kokoroWorkerCall({ type: 'load', device: attempts[attempt].device, dtype: await kokoroPreferredDtype(), threads: deviceClass() === 'phone' ? 2 : 4 }, KOKORO_LOAD_TIMEOUT_MS, attempts[attempt].stall);
        return true;
      } catch (e) {
        lastErr = e;
        if (attempt < attempts.length - 1) { kokoroWorkerReset(false); await sleep(1000); }
      }
    }
    throw lastErr || new Error('Kokoro worker load failed');
  })().catch(err => {
    kokoroWorkerReset();
    NEURAL.kokoroWorkerReady = null;
    throw err;
  });
  return NEURAL.kokoroWorkerReady;
}
async function ensureKokoro(progressCb) {
  if (NEURAL.kokoro) return NEURAL.kokoro;
  if (NEURAL.kokoroLoading) return NEURAL.kokoroLoading;
  // v3.6.3 (F66): do not clobber a live "Preparing…" status. speakCurrent
  // sets it so the user sees an honest wait, and the prefetch's own synth
  // reaches this fallback first — without this guard the preparing message
  // lived only milliseconds before this status overwrote it. The download
  // bar still shows the moving %, and the status clears on load (below).
  if (!NEURAL.status || NEURAL.status.indexOf('Preparing') !== 0) setNeuralStatus('Downloading Kokoro voice… (one-time, about 90 MB)', 'en');
  NEURAL.kokoroLoading = (async () => {
    const mod = await import('https://cdn.jsdelivr.net/npm/kokoro-js@1.2.1/+esm');
    try { if (mod.env) mod.env.useBrowserCache = true; } catch (e) {}
    const KokoroTTS = mod.KokoroTTS;
    let device = (typeof navigator !== 'undefined' && navigator.gpu) ? 'webgpu' : 'wasm';
    let tts;
    try {
      // v3.9.1: a WebGPU load that stalls (no progress for 45s) falls
      // back to WASM instead of hanging the voice forever.
      let stallReject = null;
      const stall = new Promise((_, rej) => { stallReject = rej; });
      let stallTimer = setTimeout(() => stallReject(new Error('webgpu load stalled')), 45000);
      const cb = (p) => { clearTimeout(stallTimer); stallTimer = setTimeout(() => stallReject(new Error('webgpu load stalled')), 45000); if (progressCb) progressCb(p); };
      tts = await Promise.race([KokoroTTS.from_pretrained(KOKORO_MODEL, { dtype: await kokoroPreferredDtype(), device, progress_callback: cb }), stall]);
      clearTimeout(stallTimer);
    } catch (e1) {
      if (device !== 'wasm') { device = 'wasm'; tts = await KokoroTTS.from_pretrained(KOKORO_MODEL, { dtype: await kokoroPreferredDtype(), device, progress_callback: progressCb || null }); }
      else throw e1;
    }
    NEURAL.kokoroDevice = device; updateKokoroDiag();
    NEURAL.kokoro = tts;
    setNeuralStatus('');
    return tts;
  })().catch(err => {
    NEURAL.kokoroLoading = null;
    setNeuralStatus('Kokoro voice could not load — connect to the internet once to download it.', 'en');
    throw err;
  });
  return NEURAL.kokoroLoading;
}
// v3.3 (F33): a voice that PLAYS is a voice that is DOWNLOADED — mark it, so
// the Languages panel and the one-time-loading rule see the truth after a
// reload and after opening a different book in the same language.
function markKokoroDownloaded(voice) {
  const code = voice === 'af_bella' ? 'en' : null;
  if (!code) return;
  try {
    const st = langDlState(); st[code] = { downloaded: true, at: Date.now() }; saveLangDlState(st);
  } catch (e) {}
}
// v3.3 (F33 / one-time loading): a sentence that ACTUALLY PLAYS proves its
// voice is downloaded — mark it here, in the narration loop, not only inside
// the synth function. The synth path varies (worker, main thread, or a
// stubbed synth in tests), but a played sentence is the one signal that is
// true on every path. Without this, a voice that played fine still showed
// "Not downloaded" after a reload and re-downloaded on the next book.
function markLanguageDownloaded(lang) {
  const code = langCode(lang);
  if (!code) return;
  try {
    const st = langDlState(); st[code] = { downloaded: true, at: Date.now() }; saveLangDlState(st);
  } catch (e) {}
}
/* v3.9.0: a second Kokoro worker synthesizes in parallel on capable
   devices (prefetch + foreground no longer queue on one worker). */
let kokoroWorker2 = null, kokoroWorker2Ready = null;
const kokoroWorker2Pending = new Map();
let kokoroWorker2Seq = 0;
function kokoroWorker2Wanted() {
  try {
    if (deviceClass() === 'phone') return false; // v3.9.9: phones lag/crash under 2 synth workers
    if ((navigator.hardwareConcurrency || 0) < 6) return false;
    if (navigator.deviceMemory && navigator.deviceMemory < 4) return false;
    return true;
  } catch (e) { return false; }
}
function kokoroWorker2Start() {
  if (kokoroWorker2) return kokoroWorker2;
  try {
    const blob = new Blob([KOKORO_WORKER_SRC], { type: 'text/javascript' });
    const w = new Worker(URL.createObjectURL(blob), { type: 'module' });
    w.onmessage = (e) => {
      const d = e.data || {};
      if (d.type === 'progress') return; // main worker owns the bar
      const p = kokoroWorker2Pending.get(d.id);
      if (!p) return;
      kokoroWorker2Pending.delete(d.id);
      if (d.type === 'error') p.reject(new Error(d.error || 'worker error'));
      else if (d.type === 'loaded') p.resolve(true);
      else if (d.type === 'audio') p.resolve({ samples: d.audio, sampleRate: d.sampling_rate || KOKORO_SAMPLE_RATE });
    };
    w.onerror = () => { kokoroWorker2Pending.forEach(p => p.reject(new Error('Kokoro worker 2 error'))); kokoroWorker2Pending.clear(); try { w.terminate(); } catch (e) {} kokoroWorker2 = null; kokoroWorker2Ready = null; };
    kokoroWorker2 = w;
    return w;
  } catch (e) { return null; }
}
function kokoroWorker2Call(msg, timeoutMs) {
  const w = kokoroWorker2Start();
  if (!w) return Promise.reject(new Error('worker 2 unavailable'));
  const id = ++kokoroWorker2Seq;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { kokoroWorker2Pending.delete(id); reject(new Error('Kokoro worker 2 timed out')); }, timeoutMs || 60000);
    kokoroWorker2Pending.set(id, { resolve: v => { clearTimeout(timer); resolve(v); }, reject: e => { clearTimeout(timer); reject(e); } });
    try { w.postMessage(Object.assign({ id }, msg)); } catch (e) { kokoroWorker2Pending.delete(id); clearTimeout(timer); reject(e); }
  });
}
async function ensureKokoroWorker2() {
  if (!kokoroWorker2Wanted()) return false;
  if (!kokoroWorker2Ready) {
    kokoroWorker2Ready = kokoroPreferredDtype().then(dt => kokoroWorker2Call({ type: 'load', device: NEURAL.kokoroDevice || 'wasm', dtype: dt }, 240000))
      .then(() => { updateKokoroDiag(); return true; })
      .catch(() => { kokoroWorker2Ready = null; return false; });
  }
  return kokoroWorker2Ready;
}
function updateKokoroDiag() {
  const elx = $('#kokoroDiag');
  if (!elx) return;
  const dev = NEURAL.kokoroDevice ? (NEURAL.kokoroDevice === 'webgpu' ? 'WebGPU (fast)' : 'WASM') : '—';
  elx.textContent = 'English voice engine: ' + dev + ' · synthesis workers: ' + (kokoroWorker2 ? 2 : 1) + ' · network: ' + netTier() + (NEURAL.synthCps ? ' · synth ~' + NEURAL.synthCps.toFixed(0) + ' chars/s' : '');
}
/* v3.9.3: synthesized English audio is cached (WAV in Cache API), so
   replays, chapter revisits and background warming make playback
   instant. Synthesis on weak CPUs is slower than speech — the cache
   plus buffer-first playback is what keeps narration gap-free. */
const KOKORO_AUDIO_CACHE = 'kokoro-audio-v1';
async function kokoroAudioKey(text, voice, rate) {
  const data = new TextEncoder().encode(voice + '|' + rate.toFixed(2) + '|' + text);
  const hash = await crypto.subtle.digest('SHA-256', data);
  return 'https://kokoro-audio.local/' + [...new Uint8Array(hash)].map(b => b.toString(16).padStart(2, '0')).join('');
}
function wavEncode(samples, sampleRate) {
  const buf = new ArrayBuffer(44 + samples.length * 2);
  const v = new DataView(buf);
  const wstr = (o, t) => { for (let i = 0; i < t.length; i++) v.setUint8(o + i, t.charCodeAt(i)); };
  wstr(0, 'RIFF'); v.setUint32(4, 36 + samples.length * 2, true); wstr(8, 'WAVEfmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * 2, true);
  v.setUint16(32, 2, true); v.setUint16(34, 16, true); wstr(36, 'data');
  v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const x = Math.max(-1, Math.min(1, samples[i]));
    v.setInt16(44 + i * 2, x < 0 ? x * 32768 : x * 32767, true);
  }
  return new Blob([buf], { type: 'audio/wav' });
}
function wavDecode(ab) {
  const v = new DataView(ab);
  const sampleRate = v.getUint32(24, true);
  const n = (ab.byteLength - 44) / 2;
  const samples = new Float32Array(n);
  for (let i = 0; i < n; i++) samples[i] = v.getInt16(44 + i * 2, true) / 32768;
  return { samples, sampleRate };
}
async function kokoroAudioCached(text, voice, rate) {
  try {
    if (!window.caches) return null;
    const cache = await caches.open(KOKORO_AUDIO_CACHE);
    const hit = await cache.match(await kokoroAudioKey(text, voice, rate));
    if (!hit) return null;
    return wavDecode(await hit.arrayBuffer());
  } catch (e) { return null; }
}
const KOKORO_AUDIO_MAX = 120; // v3.9.9: WAV cache trimmed harder — heavy entries pressured phone memory // ~2 chapters of sentences; WAV is bulky
async function kokoroAudioStore(text, voice, rate, res) {
  try {
    if (!window.caches || !res || !res.samples) return;
    const cache = await caches.open(KOKORO_AUDIO_CACHE);
    await cache.put(await kokoroAudioKey(text, voice, rate), new Response(wavEncode(res.samples, res.sampleRate || KOKORO_SAMPLE_RATE)));
    // v3.9.6: trim oldest entries so audio can never crowd out the
    // voice model itself (storage eviction caused per-book downloads).
    const keys = await cache.keys();
    if (keys.length > KOKORO_AUDIO_MAX) {
      for (let i = 0; i < keys.length - KOKORO_AUDIO_MAX; i++) await cache.delete(keys[i]);
    }
  } catch (e) {}
}
function kokoroChunks(clean) {
  // One chunking for playback, buffering and warming — cache keys
  // must match or the warm cache never hits.
  let chunks = chunkForSpeech(clean, 120);
  if (chunks.length > 1 && chunks[0].length > 70) chunks = chunkForSpeech(chunks[0], 70).concat(chunks.slice(1));
  return chunks;
}
function noteSynthRate(chars, ms) {
  if (!(chars > 0 && ms > 0)) return;
  const cps = chars / (ms / 1000);
  NEURAL.synthCps = NEURAL.synthCps ? NEURAL.synthCps * 0.7 + cps * 0.3 : cps;
  updateKokoroDiag();
}
async function synthesizeKokoro(text, voice, rate, cancelled, background) {
  const cachedAudio = await kokoroAudioCached(text, voice, rate);
  if (cachedAudio) return cachedAudio;
  const tSynth0 = performance.now();
  const finishSynth = (res) => { noteSynthRate(text.length, performance.now() - tSynth0); kokoroAudioStore(text, voice, rate, res); return res; };
  if (!NEURAL.kokoroWorkerFailed) {
    let workerLoadOk = false;
    try {
      await withTimeout(ensureKokoroWorker(), KOKORO_LOAD_TIMEOUT_MS, 'load Kokoro voice');
      workerLoadOk = true;
      ensureKokoroWorker2().catch(() => {}); // warm the parallel worker in background
      const timeout = synthTimeoutFor(text);
      const priority = background ? 'low' : 'high';
      // v3.9.2: background prefetch keeps the queue short so the
      // playing sentence never waits behind a flood of prefetches.
      if (background) {
        let waited = 0;
        while (NEURAL.kokoroWorkerPending.size + kokoroWorker2Pending.size >= 3 && waited < 15000 && !(cancelled && cancelled())) { await sleep(300); waited += 300; }
      }
      const tryWorker = async (second) => second
        ? kokoroWorker2Call({ type: 'synth', text, voice, speed: rate, priority }, timeout)
        : kokoroWorkerCall({ type: 'synth', text, voice, speed: rate, priority }, timeout);
      const firstSecond = !!(kokoroWorker2 && NEURAL.kokoroWorkerPending.size > kokoroWorker2Pending.size);
      let res;
      try { res = await tryWorker(firstSecond); }
      catch (e1) {
        if (cancelled && cancelled()) throw e1;
        // v3.9.2: retry on the OTHER worker — a slow synth must not
        // fall into a main-thread re-download storm.
        res = await tryWorker(!firstSecond && !!kokoroWorker2 ? true : false);
      }
      if (cancelled && cancelled()) throw new Error('cancelled');
      if (NEURAL.status && NEURAL.status.indexOf('could not load') >= 0) setNeuralStatus('');
      markKokoroDownloaded(voice);
      // v3.6.2 (F59): a successful synth proves the inference path is warm —
      // the first synth IS the warm-up. Without this, speakCurrent would
      // flash "Preparing English voice…" before every sentence (NEURAL.kokoro
      // is only set on the main-thread path, so the worker path needs this).
      NEURAL.kokoroWarmed = true;
      return finishSynth(res);
    } catch (e) {
      if (cancelled && cancelled()) throw e;
      // v3.9.2: if the worker LOADED fine, a synth failure is a synth
      // problem — surface it (narration moves on) instead of loading
      // the whole model again on the main thread mid-playback, which
      // froze playback and left a false "could not load" message.
      if (workerLoadOk) throw e;
      console.warn('Kokoro worker load failed, trying main thread:', e);
    }
  }
  let tts;
  // v3.3 (F33): the model is ~92 MB — a 45 s budget can never cover a first
  // download on a slow connection. The load gets the long budget; only the
  // synthesis itself keeps the 45 s budget.
  // v3.6.2 (F58): pass the progress callback — the main-thread fallback
  // path used to load with no progress at all (ensureKokoro() with no
  // callback), so a worker failure meant another silent 92 MB download.
  // kokoroProgressToBar normalizes the transformers.js progress object.
  try { tts = await withTimeout(ensureKokoro(kokoroProgressToBar), KOKORO_LOAD_TIMEOUT_MS, 'load Kokoro voice'); }
  catch (e) { const err = new Error('Voice needs one download — connect to the internet once, then it works offline.'); err.voiceLoadFailed = true; throw err; }
  if (cancelled && cancelled()) throw new Error('cancelled');
  const audio = await withTimeout(tts.generate(text, { voice, speed: rate }), synthTimeoutFor(text), 'synthesize Kokoro');
  if (NEURAL.status && NEURAL.status.indexOf('could not load') >= 0) setNeuralStatus('');
  markKokoroDownloaded(voice);
  NEURAL.kokoroWarmed = true; // v3.6.2 (F59): see the worker path above — a successful synth warms the inference path.
  return finishSynth({ samples: audio.audio, sampleRate: audio.sampling_rate || KOKORO_SAMPLE_RATE });
}
// v3.5 (F57 — English first audio after reload): the first English sentence
// after a reload waited >30 s in silence. The worker + 92 MB model + first
// ONNX inference all load LAZILY on the first Play, so the user waits for
// the whole load. Warm them up in the background as soon as English is
// known to be wanted, so the first real Play is just a fast synth. The
// model loads from the transformers cache — never re-downloaded. The
// warm-up synth only warms the inference path; its audio is discarded and
// it never marks the voice "downloaded" (only a sentence that actually
// PLAYS does that). A failed warm-up is silent — Play loads the voice on
// demand as before. Runs at most once per session.
let kokoroWarmupPromise = null;
// v3.6.3 (F67): while true, a Kokoro load is known to come from cache, so
// its progress must NOT paint the download bar (a cached model loads
// WITHOUT a download bar). Set by warmUpKokoro and by prepareVoiceForBook
// for the already-cached path; always cleared in a finally.
let kokoroSilentLoad = false;
async function warmUpKokoro() {
  return false; // v3.10.6: device voice only — the heavy engine never loads
  // v3.10.3: the heavy AI voice loads ONLY when the user chose it.
  // Auto-warming it at app open crashed the phone renderer
  // ("Aw, Snap!") even though the device voice was the default.
  if (settings.enVoice !== 'natural') return false;
  if (NEURAL.kokoroWarmed) return true;
  if (kokoroWarmupPromise) return kokoroWarmupPromise;
  NEURAL.kokoroWarmupAttempts++;
  kokoroWarmupPromise = (async () => {
    // v3.6.3 (F67): the warm-up load comes from cache (it only runs when
    // kokoroModelCached() is true), so its progress must stay off the
    // download bar — the user must never see a "download" for a voice that
    // is already on the device.
    kokoroSilentLoad = true;
    try {
      await withTimeout(ensureKokoroWorker(), KOKORO_LOAD_TIMEOUT_MS, 'warm up Kokoro voice');
      // First inference is the slow one (ONNX kernel warm-up). Synthesize
      // one short word now, in the background, and throw the audio away —
      // so the first sentence the user actually hears starts promptly.
      await kokoroWorkerCall({ type: 'synth', text: 'Hello', voice: neuralVoiceFor('en'), speed: 1 }, SYNTH_TIMEOUT_MS);
      NEURAL.kokoroWarmed = true;
      return true;
    } catch (e) {
      // Never break the app and never show an error for a background
      // warm-up. Reset so a later book-open can try again.
      kokoroWarmupPromise = null;
      console.warn('Kokoro warm-up failed (Play will load the voice on demand):', e);
      return false;
    } finally {
      kokoroSilentLoad = false;
    }
  })();
  return kokoroWarmupPromise;
}

/* v3.9.3: English voice warm — synthesize the chapter's sentences
   into the audio cache in the background (page first, then the rest
   of the chapter, then following chapters), so playback never waits
   on a slow CPU mid-chapter. */
async function warmEnglishChapter(chIdx, token) {
  if (!state.meta || langCode(state.meta.language) !== 'en') return false;
  const sentences = await chapterSentencesForWarm(chIdx).catch(() => null);
  if (!sentences || !sentences.length) return false;
  const voice = neuralVoiceFor('en');
  const startAt = chIdx === state.currentChapter ? state.sentenceIndex : 0;
  const order = [];
  for (let i = startAt; i < sentences.length; i++) order.push(i);
  for (let i = 0; i < startAt; i++) order.push(i);
  let allOk = true;
  for (const i of order) {
    if (token !== VOICE_PREP.token || !state.meta) return false;
    while (state.playing && token === VOICE_PREP.token) await sleep(2000); // v3.9.9: never compete with live playback
    const sn = sentences[i];
    if (!sn || sn.image) continue;
    const clean = sanitizeForSpeech(sn.text || '', 'en');
    if (!hasSpeakable(clean)) continue;
    const rate = rateFor(sn);
    if (await kokoroAudioCached(clean, voice, rate)) continue;
    try {
      const chunks = kokoroChunks(clean);
      for (const c of chunks) {
        if (token !== VOICE_PREP.token) return false;
        await synthesizeKokoro(c, voice, rate, () => token !== VOICE_PREP.token, true);
      }
    } catch (e) { allOk = false; }
  }
  if (allOk && token === VOICE_PREP.token) { VOICE_PREP.warmedChapters.add(chIdx); updateCacheInfo(); }
  return allOk;
}
async function warmEnglishBook(token) {
  if (!state.meta) return;
  await warmEnglishChapter(state.currentChapter, token).catch(() => {});
  // v3.9.6: English audio is WAV (bulky) — warm current + next chapter
  // only, whatever the network tier. Whole-book WAV warming filled the
  // storage quota and the browser evicted the voice model.
  const order = [];
  for (let c = state.currentChapter + 1; c < Math.min(state.chapters.length, state.currentChapter + 2); c++) order.push(c);
  for (const c of order) {
    if (token !== VOICE_PREP.token || !state.meta) return;
    await warmEnglishChapter(c, token).catch(() => {});
    await sleep(50);
  }
}

/* ---------------- Google Telugu voice (v3) ---------------- */
/* Clear, natural Google Telugu via the translate_tts web endpoint.
   Playback uses <audio> elements (media playback needs no CORS), and a
   pool of audio elements pre-buffers the next sentences so playback is
   smooth. A Service Worker (sw.js) caches the audio so repeat listens work
   offline; if the worker is not active the audio still plays direct. */
function googleTtsUrl(text, lang) {
  const lc = langCode(lang);
  const params = new URLSearchParams({ ie: 'UTF-8', tl: googleLangTag(lc), client: 'tw-ob', total: '1', idx: '0', textlen: String(text.length), q: text });
  return 'https://translate.google.com/translate_tts?' + params.toString();
}
function gtEstimateSec(text) {
  const n = String(text || '').length;
  return Math.max(0.6, n / GT_CHARS_PER_SEC);
}
// v3.4 (fix A): is this Google TTS audio already in the Service Worker
// cache? The SW stores it under the exact translate_tts URL, so a cache
// hit here means the audio is already downloaded — it must not show the
// download bar or be re-fetched. This is the check that makes a library
// re-open load instantly instead of replaying "Downloading … 1/98".
async function gtAudioInSwCache(text, lang) {
  try {
    if (!window.caches) return false;
    const cache = await caches.open('gtts-v3');
    const hit = await cache.match(googleTtsUrl(text, lang));
    return !!hit;
  } catch (e) { return false; }
}
/* Pool of <audio> elements for Google playback + pre-buffering. The element
   that pre-buffered a sentence is the one that plays it, so the buffered
   data is actually reused (the browser does not HTTP-cache this endpoint). */
const GT_POOL = [];
function gtPoolEl() {
  let slot = GT_POOL.find(s => !s.busy);
  if (!slot) {
    const a = document.createElement('audio');
    a.preload = 'auto';
    a.setAttribute('playsinline', '');
    /* v3.1 ROOT CAUSE FIX: Google Translate TTS returns HTTP 404 when the
       request carries a non-Google Referer (verified: no Referer -> 200,
       Referer: <our github.io origin> -> 404). A plain <audio> element
       sends the page origin as Referer, so EVERY Google voice load failed
       and the download sat at 0% forever. Sending no Referer fixes it.
       (The Service Worker also strips Referer, but it only controls the
       page after install — the first load goes direct, so this is the fix
       that actually matters.) */
    a.referrerPolicy = 'no-referrer';
    a.setAttribute('referrerpolicy', 'no-referrer');
    document.body.appendChild(a);
    slot = { el: a, key: '', busy: false };
    GT_POOL.push(slot);
  }
  return slot;
}
function gtAudioFor(key, url) {
  let slot = GT_POOL.find(s => s.key === key);
  if (slot) {
    // v3.2: a RELEASED slot has no src (gtRelease removes it) — reusing it
    // without re-setting src leaves an element that can never load, so
    // gtPrepare waits the whole 20s timeout for events that never fire
    // (and the narration looks frozen). Re-attach the URL whenever the
    // element has nothing to load, or a different URL than it last had.
    if (!slot.el.currentSrc || slot.url !== url) {
      slot.url = url;
      slot.justLoaded = true; // a fresh load just started — any error on the
      slot.el.src = url;      // element is stale, from the previous URL
      try { slot.el.load(); } catch (e) {}
    }
    return slot;
  }
  slot = gtPoolEl();
  slot.key = key;
  slot.url = url;
  slot.justLoaded = true;
  slot.busy = true;
  slot.el.src = url;
  try { slot.el.load(); } catch (e) {}
  return slot;
}
function gtRelease(slot) {
  if (!slot) return;
  slot.busy = false;
  slot.key = '';
  slot.url = '';
  slot.justLoaded = false;
  try { slot.el.removeAttribute('src'); slot.el.load(); } catch (e) {}
}
function gtReleaseAll() {
  GT_POOL.forEach(s => { try { s.el.pause(); } catch (e) {} gtRelease(s); });
}
function gtSentenceKey(chapter, idx) { return (state.meta ? state.meta.id : 'x') + '::' + chapter + '::' + idx; }
/* Prepare (buffer) one Google sentence in the background. Resolves true
   when the audio is buffered enough to play, false on failure. Never throws
   for a single sentence — the caller decides what a failure means. */
/* v3.1: resolves true (buffered), false (fast error — worth one retry), or
   'timeout' (the load HUNG — no data at all; retrying a hung link just burns
   time, so the caller does NOT retry a timeout). GT_FETCH_TIMEOUT_MS is
   12s: on a slow-but-working link canplaythrough fires well before that
   (the browser only needs a few KB buffered); only a dead/hung link waits
   the whole timeout. */
/* v3.2: resolves a STRICT boolean — true (buffered) or false (failed).
   v3.1 resolved the string 'timeout' when a load hung with no data, and
   'timeout' is truthy: the download bar counted hung sentences as buffered
   (0→13/26 with possibly zero audio bytes) AND playClip tried to play an
   element with no audio, hanging on play() forever. A hung load is a
   failure, never a success. GT_LAST_FAIL tells the caller WHY it failed:
   'error' (fast failure — worth one retry) or 'timeout' (hung link — do
   not retry, it just burns ~20s per sentence). */
let GT_LAST_FAIL = '';
function gtPrepare(key, text, lang) {
  const url = googleTtsUrl(text, lang);
  const slot = gtAudioFor(key, url);
  const a = slot.el;
  const justLoaded = slot.justLoaded; // a fresh load just started on this element
  slot.justLoaded = false;
  if (a.readyState >= 3) return Promise.resolve(true); // already buffered
  // v3.2: an element that ALREADY failed for THIS url (error set, or
  // NETWORK_NO_SOURCE) will never fire canplaythrough/error again — resolve
  // false at once instead of waiting the whole timeout for events that
  // cannot come. But when a fresh load just started, any error on the
  // element is stale from the PREVIOUS url — wait for the new load's own
  // outcome instead of failing fast on the old error.
  if (!justLoaded && (a.error || a.networkState === 3)) { GT_LAST_FAIL = 'error'; return Promise.resolve(false); }
  return new Promise(resolve => {
    let done = false;
    let timer = null;
    const finish = v => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      a.removeEventListener('canplay', onOk);
      a.removeEventListener('canplaythrough', onOk);
      a.removeEventListener('error', onErr);
      resolve(v);
    };
    const onOk = () => finish(true);
    const onErr = () => { GT_LAST_FAIL = 'error'; finish(false); };
    // v3.8.2: canplay is enough to start (the SW caches the full stream
    // as it flows); waiting for canplaythrough added a fixed gap before
    // every sentence, which is why 1.5x did not finish proportionally
    // sooner than 1x.
    a.addEventListener('canplay', onOk);
    a.addEventListener('canplaythrough', onOk);
    a.addEventListener('error', onErr);
    timer = setTimeout(() => { GT_LAST_FAIL = 'timeout'; finish(false); }, GT_FETCH_TIMEOUT_MS);
  });
}
/* Play one prepared Google sentence through its pooled audio element.
   Resolves true when it ends, false if cancelled. Never hangs: a watchdog
   resolves it from the real duration (or the estimate) if 'ended' never fires. */
async function gtPlay(slot, text, rate, token, lang) {
  const a = slot.el;
  const est = gtEstimateSec(text);
  const dur = (a.duration && isFinite(a.duration) && a.duration > 0) ? a.duration : est;
  // v3.13.7: per-language Google baseline (te/hi 1.30, en 1.10) x user
  // speed. Highlight timing derives from this actual playback rate, and
  // sentence advance waits for the real 'ended' event below.
  const lift = googleBaseLift(lang);
  const playDur = dur / clamp(rate * lift, 0.5, 2.6);
  const words = String(text || '').split(/\s+/).filter(Boolean);
  const perWord = words.length ? playDur / words.length : playDur;
  clearTimeout(NEURAL.wordTimer);
  let wi = -1;
  const startAt = performance.now();
  const tick = () => {
    if (token !== NEURAL.playToken) return;
    const elapsed = (performance.now() - startAt) / 1000;
    const idx = Math.min(words.length - 1, Math.floor(elapsed / Math.max(0.05, perWord)));
    if (idx !== wi && idx >= 0) { wi = idx; markWordByIndex(idx); }
    if (elapsed < playDur + 0.2) NEURAL.wordTimer = setTimeout(tick, 60);
  };
  NEURAL.wordTimer = setTimeout(tick, 30);
  a.playbackRate = clamp(rate * lift, 0.5, 2.6);
  try { a.preservesPitch = true; } catch (e) {}
  // v3.8.3: record the rate ACTUALLY applied + native duration, so the
  // timing report can prove whether speed settings reach the audio.
  NARR_TIMING.lastRate = a.playbackRate;
  NARR_TIMING.nativeMs += dur * 1000;
  try {
    // v3.2: play() can pend FOREVER on an element with no data (or reject
    // under autoplay policy). v3.1 awaited it with no timeout, so the whole
    // narration hung at sentence 0 — Pause icon stuck, counter frozen at
    // 0/26, no error anywhere. Race it: 8s is far past any healthy start.
    const p = a.play();
    if (p && p.catch) p.catch(() => {}); // never an unhandled rejection
    await Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('play() timed out')), 8000))]);
  } catch (e) {
    clearTimeout(NEURAL.wordTimer);
    try { a.pause(); } catch (e2) {} // a late-resolving play() must not blip audio later
    console.warn('gtPlay: play() failed —', e && e.name ? e.name + ': ' + e.message : e);
    return false;
  }
  const finished = await new Promise(res => {
    let done = false;
    let watchdog = null;
    const finish = v => {
      if (done) return;
      done = true;
      clearTimeout(watchdog);
      a.removeEventListener('ended', onEnd);
      a.removeEventListener('error', onErr);
      res(v);
    };
    const onEnd = () => finish(true);
    const onErr = () => finish(false);
    watchdog = setTimeout(() => finish(true), Math.max(4000, (playDur + 10) * 1000));
    a.addEventListener('ended', onEnd);
    a.addEventListener('error', onErr);
  });
  clearTimeout(NEURAL.wordTimer);
  if (token !== NEURAL.playToken) return false;
  return finished;
}


/* ---------------- Microsoft Edge neural voice (v3.7) ---------------- */
/* Telugu/Hindi read-aloud now prefers Microsoft Edge's neural voices
   (te-IN Shruti/Mohan, hi-IN Swara/Madhur) — markedly more natural than
   the Google Translate voice. The browser speaks Edge's read-aloud
   WebSocket protocol directly (the same surface Edge itself uses; no
   account or API key). Every failure — offline, a blocked handshake, a
   protocol change — falls back to the proven Google pipeline below, so
   narration never depends on this endpoint. Synthesized MP3s are kept
   in Cache Storage, so repeat listens work offline exactly like the
   Google audio the service worker caches. Word-boundary metadata from
   the service drives the word highlight, replacing the even-split
   estimate whenever it is present. */
const EDGE_TOKEN = '6A5AA1D4EAFF4E9FB37E23D68491D6F4';
const EDGE_WSS = 'wss://api.msedgeservices.com/tts/cognitiveservices/websocket/v1';
const EDGE_FALLBACK_VERSION = '143.0.3650.75';
const EDGE_TIMEOUT_MS = 20000;
const EDGE_CHUNK_CHARS = 350;
/* v3.7.1 pace calibration: the engines' default tempo measures ~105
   words/min (Google: ~10.5 chars/s), and the genre base multiplies it
   further down (thriller 0.90), so user 1x landed near 95 wpm — slow.
   A 1.30 base lift puts user 1x at a natural ~125-140 wpm, and because
   Edge tempo is set in SSML (server-side prosody, not playbackRate
   time-stretch), 1.25x/1.5x stay natural instead of robotic. */
const EDGE_BASE_LIFT = 1.25; // v3.14.5 fallback; per-language lift below matches Google
function edgeBaseLift(lang) { return langCode(lang) === 'en' ? 1.0 : googleBaseLift(lang); } // v3.14.7 Neerja natural pace: true-normal 1x, no lift
let edgeToastShown = false;
let edgeFallbackToastShown = false;
/* v3.8: Edge circuit breaker. The 2026-12-20 live test showed every
   sentence re-attempting a failing Edge handshake before falling back,
   which put synthesis gaps between sentences and broke speed scaling.
   After a failure, skip Edge network attempts for 5 minutes (cached
   Edge audio still plays); the next attempt after that re-tests it. */
let edgeDownUntil = 0;
function edgeDiag(msg) {
  window.__edgeTtsDiag = msg;
  const el = document.getElementById('edgeDiag');
  if (el) el.textContent = msg;
}
const EDGE_CACHE = 'edge-tts-v1';
const EDGE_VOICES = {
  te: { lang: 'te-IN', female: 'te-IN-ShrutiNeural', male: 'te-IN-MohanNeural' },
  hi: { lang: 'hi-IN', female: 'hi-IN-SwaraNeural', male: 'hi-IN-MadhurNeural' },
  en: { lang: 'en-IN', female: 'en-IN-NeerjaNeural', male: 'en-IN-PrabhatNeural' }, // v3.14.7 user pick: Neerja default, Prabhat option
};
let edgeClockSkewMs = null;
function edgeVoiceFor(lang) {
  const code = langCode(lang);
  const v = EDGE_VOICES[code] || EDGE_VOICES.te;
  if (code === 'en') return voiceChoiceFor('en') === 'prabhat' ? v.male : v.female; // Neerja pinned unless Prabhat picked
  return settings.edgeVoice === 'male' ? v.male : v.female;
}
function edgeGecVersion() {
  // The service rejects handshakes whose Sec-MS-GEC-Version disagrees
  // with the browser's Chrome/Edge version, so report the real one.
  try {
    const ua = navigator.userAgent || '';
    const m = ua.match(/Edg\/(\d+\.\d+\.\d+\.\d+)/) || ua.match(/Chrome\/(\d+\.\d+\.\d+\.\d+)/);
    // Headless Chromium reports e.g. 143.0.0.0 — not a real build number,
    // and the service rejects versions that disagree with the browser.
    if (m && !/\.0\.0\.0$/.test(m[1])) return m[1];
  } catch (e) {}
  return EDGE_FALLBACK_VERSION;
}
function edgeDateString(d) {
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const p = n => String(n).padStart(2, '0');
  return days[d.getUTCDay()] + ' ' + mon[d.getUTCMonth()] + ' ' + p(d.getUTCDate()) + ' ' + d.getUTCFullYear() + ' ' + p(d.getUTCHours()) + ':' + p(d.getUTCMinutes()) + ':' + p(d.getUTCSeconds()) + ' GMT+0000 (Coordinated Universal Time)';
}
async function edgeNowMs() {
  // Sec-MS-GEC is a 5-minute-window token; a skewed device clock 403s.
  // Correct once per session from this origin's own Date header.
  if (edgeClockSkewMs === null) {
    edgeClockSkewMs = 0;
    try {
      const t0 = Date.now();
      const res = await fetch(location.href, { method: 'HEAD', cache: 'no-store' });
      const dh = res && res.headers && res.headers.get('date');
      const serverMs = dh ? Date.parse(dh) : NaN;
      if (isFinite(serverMs)) edgeClockSkewMs = serverMs - (t0 + (Date.now() - t0) / 2);
    } catch (e) { /* keep 0 — most clocks are close enough */ }
  }
  return Date.now() + edgeClockSkewMs;
}
async function edgeSecMsGec() {
  const nowSec = Math.floor((await edgeNowMs()) / 1000);
  // Windows FILETIME ticks (100 ns) rounded down to a 5-minute window.
  // BigInt: the tick count (~1.3e17) exceeds Number's exact range.
  let ticks = BigInt(nowSec) + 11644473600n;
  ticks -= ticks % 300n;
  ticks *= 10000000n;
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(ticks.toString() + EDGE_TOKEN));
  return Array.from(new Uint8Array(hash)).map(b => b.toString(16).padStart(2, '0')).join('').toUpperCase();
}
function edgeEscapeXml(s) {
  return String(s || '').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, ' ')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}
async function edgeCacheUrl(text, voice, ratePct) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(voice + '|' + ratePct + '|' + text));
  const hex = Array.from(new Uint8Array(hash)).map(b => b.toString(16).padStart(2, '0')).join('');
  return 'https://edge-tts.cache/' + hex + '.mp3';
}
async function edgeCacheGet(text, voice, ratePct) {
  try {
    if (!window.caches) return null;
    const cache = await caches.open(EDGE_CACHE);
    const hit = await cache.match(await edgeCacheUrl(text, voice, ratePct));
    if (!hit) return null;
    const wordsHeader = hit.headers.get('x-edge-words');
    return { blob: await hit.blob(), words: wordsHeader ? JSON.parse(wordsHeader) : [] };
  } catch (e) { return null; }
}
async function edgeCachePut(text, voice, ratePct, blob, words) {
  try {
    if (!window.caches) return;
    const cache = await caches.open(EDGE_CACHE);
    const headers = { 'Content-Type': 'audio/mpeg' };
    if (words && words.length) headers['x-edge-words'] = JSON.stringify(words);
    await cache.put(await edgeCacheUrl(text, voice, ratePct), new Response(blob, { headers }));
  } catch (e) { /* caching is a bonus, never a dependency */ }
}
/* Synthesize one chunk through Edge's read-aloud WebSocket. Resolves
   {blob, words:[{text, offsetMs, durationMs}]}; rejects on any failure
   so the caller can fall back to the Google pipeline. */
async function edgeSynthesizeChunk(text, lang, cancelled, synthRate) {
  const voice = edgeVoiceFor(lang);
  const ratePct = Math.max(-50, Math.min(100, Math.round(((synthRate || 1) - 1) * 100)));
  const cached = await edgeCacheGet(text, voice, ratePct);
  if (cached) return cached;
  if (Date.now() < edgeDownUntil) throw new Error('Edge TTS paused after a failure (circuit breaker)');
  try {
    return await edgeSynthesizeChunkOnce(text, lang, cancelled, synthRate, voice, ratePct, edgeGecVersion());
  } catch (e) {
    // One retry with the known-good fallback version: a version-mismatch
    // rejection closes before open, and the retry distinguishes that
    // from a hard refusal. Cancelled is never retried.
    const msg = (e && e.message) || '';
    if (msg !== 'cancelled' && edgeGecVersion() !== EDGE_FALLBACK_VERSION && /closed|failed|timed out/.test(msg)) {
      return await edgeSynthesizeChunkOnce(text, lang, cancelled, synthRate, voice, ratePct, EDGE_FALLBACK_VERSION);
    }
    throw e;
  }
}
async function edgeSynthesizeChunkOnce(text, lang, cancelled, synthRate, voice, ratePct, gecVersion) {
  const v = EDGE_VOICES[langCode(lang)] || EDGE_VOICES.te;
  const connId = (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2)).replace(/-/g, '');
  const url = EDGE_WSS + '?Ocp-Apim-Subscription-Key=' + EDGE_TOKEN
    + '&ConnectionId=' + connId
    + '&Sec-MS-GEC=' + (await edgeSecMsGec())
    + '&Sec-MS-GEC-Version=1-' + gecVersion;
  const result = await new Promise((resolve, reject) => {
    let ws;
    try { ws = new WebSocket(url); } catch (e) { reject(e); return; }
    ws.binaryType = 'arraybuffer';
    const chunks = [];
    const words = [];
    let settled = false;
    const timer = setTimeout(() => finish(new Error('Edge TTS timed out')), EDGE_TIMEOUT_MS);
    const openTimer = setTimeout(() => { if (!opened) finish(new Error('Edge TTS connection failed (no open in 8s)')); }, 8000);
    let opened = false;
    let stage = 'connecting';
    const cancelTimer = setInterval(() => { if (cancelled && cancelled()) finish(new Error('cancelled')); }, 250);
    function finish(err, val) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(openTimer);
      clearInterval(cancelTimer);
      if (err) edgeDiag('Edge status: failed at ' + stage + ' — ' + (err.message || err) + ' (version 1-' + gecVersion + ')');
      else edgeDiag('Edge status: active (version 1-' + gecVersion + ')');
      try { ws.close(); } catch (e) {}
      if (err) reject(err); else resolve(val);
    }
    ws.onopen = () => {
      opened = true;
      stage = 'open, awaiting audio';
      const ts = edgeDateString(new Date(Date.now() + (edgeClockSkewMs || 0)));
      ws.send('X-Timestamp:' + ts + '\r\nContent-Type:application/json; charset=utf-8\r\nPath:speech.config\r\n\r\n'
        + '{"context":{"synthesis":{"audio":{"metadataoptions":{"sentenceBoundaryEnabled":false,"wordBoundaryEnabled":true},"outputFormat":"audio-24khz-48kbitrate-mono-mp3"}}}}');
      const reqId = (crypto.randomUUID ? crypto.randomUUID() : connId).replace(/-/g, '');
      const rateStr = (ratePct >= 0 ? '+' : '') + ratePct + '%';
      const ssml = "<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xmlns:mstts='https://www.w3.org/2001/mstts' xml:lang='" + v.lang + "'>"
        + "<voice name='" + voice + "'><prosody pitch='+0Hz' rate='" + rateStr + "' volume='+0%'>"
        + edgeEscapeXml(text) + '</prosody></voice></speak>';
      ws.send('X-RequestId:' + reqId + '\r\nContent-Type:application/ssml+xml\r\nX-Timestamp:' + ts + 'Z\r\nPath:ssml\r\n\r\n' + ssml);
    };
    ws.onmessage = ev => {
      if (typeof ev.data === 'string') {
        const sep = ev.data.indexOf('\r\n\r\n');
        const head = sep >= 0 ? ev.data.slice(0, sep) : ev.data;
        if (head.indexOf('Path:audio.metadata') >= 0 && sep >= 0) {
          try {
            const j = JSON.parse(ev.data.slice(sep + 4));
            (j.Metadata || []).forEach(m => {
              if (m.Type === 'WordBoundary' && m.Data) {
                words.push({ text: (m.Data.text && m.Data.text.Text) || '', offsetMs: Math.round((m.Data.Offset || 0) / 10000), durationMs: Math.round((m.Data.Duration || 0) / 10000) });
              }
            });
          } catch (e) { /* boundaries are an enhancement, not a requirement */ }
        } else if (head.indexOf('Path:turn.start') >= 0) {
          stage = 'turn started';
        } else if (head.indexOf('Path:turn.end') >= 0) {
          if (!chunks.length) { finish(new Error('Edge TTS sent no audio')); return; }
          finish(null, { blob: new Blob(chunks, { type: 'audio/mpeg' }), words });
        }
      } else if (ev.data && ev.data.byteLength > 2) {
        const buf = new Uint8Array(ev.data);
        const headerLen = (buf[0] << 8) + buf[1];
        if (buf.length > 2 + headerLen) {
          const header = new TextDecoder().decode(buf.slice(2, 2 + headerLen));
          if (header.indexOf('Path:audio') >= 0) chunks.push(buf.slice(2 + headerLen));
        }
      }
    };
    ws.onerror = () => finish(new Error('Edge TTS connection failed'));
    ws.onclose = ev => {
      stage += ', close ' + (ev && ev.code ? ev.code : '?') + (ev && ev.reason ? ' ' + ev.reason : '');
      if (chunks.length) finish(null, { blob: new Blob(chunks, { type: 'audio/mpeg' }), words });
      else finish(new Error('Edge TTS closed without audio'));
    };
  });
  edgeCachePut(text, voice, ratePct, result.blob, result.words);
  return result;
}
async function synthesizeEdgeSentence(clean, lang, opts) {
  const chunks = chunkForSpeech(clean, EDGE_CHUNK_CHARS);
  const lift = edgeBaseLift(lang);
  const synthRate = clamp((opts.rate || 1) * lift, 0.5, 2.4);
  const parts = [];
  for (const chunk of chunks) {
    if (opts.cancelled && opts.cancelled()) throw new Error('cancelled');
    const res = await edgeSynthesizeChunk(chunk, lang, opts.cancelled, synthRate);
    let duration = gtEstimateSec(chunk);
    if (res.words && res.words.length) {
      const last = res.words[res.words.length - 1];
      duration = Math.max(0.6, (last.offsetMs + last.durationMs) / 1000);
    }
    parts.push({ blob: res.blob, text: chunk, words: res.words || [], duration, synthRate, lift });
  }
  return { format: 'edge', parts, duration: parts.reduce((a, p) => a + p.duration, 0) };
}
/* Play one Edge MP3 part. Word highlighting uses the service's real
   word boundaries when their count matches the sentence's words;
   otherwise it falls back to the even-split estimate (the Google
   path's method). Never hangs: same watchdog discipline as gtPlay. */
async function edgePlayPart(part, rate, token) {
  const a = neuralAudioEl();
  const url = URL.createObjectURL(part.blob);
  const words = String(part.text || '').split(/\s+/).filter(Boolean);
  const bounds = (part.words && part.words.length === words.length && words.length) ? part.words : null;
  clearTimeout(NEURAL.wordTimer);
  let wi = -1;
  const tick = () => {
    if (token !== NEURAL.playToken) return;
    const tMs = (a.currentTime || 0) * 1000;
    let idx;
    if (bounds) {
      idx = 0;
      for (let i = 0; i < bounds.length; i++) { if (tMs >= bounds[i].offsetMs) idx = i; else break; }
    } else {
      const dur = (a.duration && isFinite(a.duration) && a.duration > 0) ? a.duration : part.duration;
      idx = Math.min(words.length - 1, Math.floor((tMs / 1000) / Math.max(0.05, dur / Math.max(1, words.length))));
    }
    if (idx !== wi && idx >= 0) { wi = idx; markWordByIndex(idx); }
    if (!a.ended) NEURAL.wordTimer = setTimeout(tick, 60);
  };
  try {
    // Tempo was baked in at synthesis (SSML prosody); playbackRate only
    // covers a speed change made after this clip was prefetched.
    a.playbackRate = clamp((rate * (part.lift || EDGE_BASE_LIFT)) / (part.synthRate || part.lift || EDGE_BASE_LIFT), 0.5, 2);
    try { a.preservesPitch = true; } catch (e) {}
    a.src = url;
    const p = a.play();
    if (p && p.catch) p.catch(() => {});
    await Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('play() timed out')), 8000))]);
  } catch (e) {
    clearTimeout(NEURAL.wordTimer);
    try { a.pause(); } catch (e2) {}
    console.warn('edgePlayPart: play() failed —', e && e.name ? e.name + ': ' + e.message : e);
    URL.revokeObjectURL(url);
    return false;
  }
  NEURAL.wordTimer = setTimeout(tick, 30);
  const dur = (a.duration && isFinite(a.duration) && a.duration > 0) ? a.duration : part.duration;
  const finished = await new Promise(res => {
    let done = false;
    let watchdog = null;
    const finish = v => {
      if (done) return;
      done = true;
      clearTimeout(watchdog);
      a.removeEventListener('ended', onEnd);
      a.removeEventListener('error', onErr);
      res(v);
    };
    const onEnd = () => finish(true);
    const onErr = () => finish(false);
    watchdog = setTimeout(() => finish(true), Math.max(4000, (dur / Math.max(0.5, a.playbackRate || 1) + 10) * 1000));
    a.addEventListener('ended', onEnd);
    a.addEventListener('error', onErr);
  });
  clearTimeout(NEURAL.wordTimer);
  URL.revokeObjectURL(url);
  if (token !== NEURAL.playToken) return false;
  return finished;
}

/* ---------------- unified synthesis + playback ---------------- */
/* A "clip" is what one sentence becomes before it is played:
   - Kokoro: {format:'pcm', samples, sampleRate, duration}
   - Edge:   {format:'edge', parts:[{blob, text, words, duration}]}
   - Google: {format:'gt', slot, text, duration} (slot = pooled <audio>) */
async function synthesizeGoogle(clean, lang, opts) {
  // Google Translate voice pipeline (te/hi, and English in Fast mode).
  // One audio element per chunk; chunks play back to back. v3.8.5:
  // key by the sentence this clip is FOR. v3.9.0: buffer chunks in
  // PARALLEL.
  const chunks = chunkForSpeech(clean, GT_CHUNK_CHARS);
  const parts = chunks.map((c, i) => {
    const key = gtSentenceKey(opts.keyChapter != null ? opts.keyChapter : state.currentChapter, opts.keyIdx != null ? opts.keyIdx : state.sentenceIndex) + '::c' + i;
    return { slot: gtAudioFor(key, googleTtsUrl(c, lang)), text: c, duration: gtEstimateSec(c) };
  });
  const prepared = await Promise.all(parts.map(part => gtPrepare(part.slot.key, part.text, lang).catch(() => false)));
  if (opts.cancelled && opts.cancelled()) throw new Error('cancelled');
  // v3.13.5: a clip whose audio never buffered is NOT a natural clip —
  // signal failure so routing falls to Piper/device instead of the
  // caller guessing from readyState (which rejected good clips too).
  if (!prepared.some(Boolean)) throw new Error('google-audio-unavailable');
  const duration = parts.reduce((a, p) => a + p.duration, 0);
  return { format: 'gt', parts, duration };
}
/* v3.10.0 (user's call, 2026-12-20): the phone/browser's own voice
   is the default reader — instant, no download, no synthesis
   workers, no lag. The heavy on-device AI voice (Kokoro) stays as
   an option in Settings. Telugu/Hindi use the device voice when
   the phone has one, else the Google pipeline. */
let DEVICE_VOICES = [];
function refreshDeviceVoices() {
  try { DEVICE_VOICES = (window.speechSynthesis && speechSynthesis.getVoices()) || []; } catch (e) { DEVICE_VOICES = []; }
  return DEVICE_VOICES;
}
function deviceVoiceFor(lang, indianOnly) {
  if (!window.speechSynthesis) return null;
  refreshDeviceVoices(); // v3.10.7: always fresh — a voice changed in phone Settings (Accessibility) must reflect here
  const code = langCode(lang);
  const matches = DEVICE_VOICES.filter(v => v.lang && v.lang.toLowerCase().indexOf(code) === 0);
  if (!matches.length) return null;
  // v3.10.15: the voice picked inside the app (Voices panel) wins —
  // Android Chrome does not reliably report the Accessibility
  // choice to web pages, so the app now lets him choose directly.
  const picked = settings.voicePick && settings.voicePick[code];
  if (picked) { const pv = matches.find(v => v.name === picked); if (pv) return pv; } // explicit in-app pick always wins (even en-GB)
  // v3.14.7 (user: British English la undhi): regional voice BEFORE the
  // device default — his laptop default is a Microsoft en-GB voice, and
  // it was winning over en-IN. en-GB is never auto-picked outside GB.
  const reg = regionInfo().region.toLowerCase();
  const byTag = tag => matches.filter(v => v.lang.toLowerCase() === tag);
  let pool = byTag(code + '-' + reg);
  if (!pool.length) pool = byTag(code + '-in');
  if (!pool.length && code === 'en') pool = byTag('en-us');
  if (!pool.length && !indianOnly) pool = matches.filter(v => !(code === 'en' && reg !== 'gb' && v.lang.toLowerCase() === 'en-gb'));
  if (!pool.length) return null;
  return pool.find(v => v.default) || pool.find(v => v.localService) || pool[0];
}
function deviceChunks(text) {
  const words = String(text || '').split(/\s+/).filter(Boolean);
  const chunks = []; let cur = '';
  for (const w of words) {
    if ((cur + ' ' + w).trim().length > 180 && cur) { chunks.push(cur); cur = w; }
    else cur = (cur + ' ' + w).trim();
  }
  if (cur) chunks.push(cur);
  return chunks.length ? chunks : [String(text || '')];
}
function devicePlayPart(text, voice, rate, token, pitch) {
  return new Promise((resolve) => {
    if (!window.speechSynthesis) { resolve(false); return; }
    const words = String(text || '').split(/\s+/).filter(Boolean);
    const starts = []; let acc = 0;
    for (const w of words) { starts.push(acc); acc += w.length + 1; }
    const u = new SpeechSynthesisUtterance(text);
    if (voice) { u.voice = voice; u.lang = voice.lang; }
    u.rate = clamp((rate || 1) * 1.0, 0.5, 2.5); // v3.14.5: was 0.85 (user: 0.8x la undhi) — device 1x = true normal
    u.pitch = clamp(pitch || 1, 0.7, 1.4);
    let done = false;
    const keepAlive = setInterval(() => {
      if (token !== NEURAL.playToken) { clearInterval(keepAlive); return; }
      try { if (speechSynthesis.speaking && !speechSynthesis.paused) speechSynthesis.resume(); } catch (e) {}
    }, 10000);
    const finish = (ok) => { if (done) return; done = true; clearInterval(keepAlive); clearTimeout(watchdog); resolve(ok); };
    // Android speechSynthesis sometimes never fires onend — never hang narration.
    const watchdog = setTimeout(() => { try { speechSynthesis.cancel(); } catch (e) {} finish(false); }, Math.max(10000, (text.length / 10) * 2500));
    u.onboundary = (e) => {
      if (token !== NEURAL.playToken || e.charIndex == null) return;
      let idx = 0;
      for (let i = 0; i < starts.length; i++) { if (e.charIndex >= starts[i]) idx = i; else break; }
      markWordByIndex(idx);
    };
    u.onend = () => finish(true);
    u.onerror = () => finish(false);
    try { speechSynthesis.speak(u); } catch (e) { finish(false); }
  });
}
/* ---------------- hybrid voices (v3.13.0, user 2026-12-26) ----------------
   Online = natural voice (Google cached audio / downloaded Piper),
   offline = device voice floor. Playback NEVER waits: a natural clip
   that is not ready inside the foreground budget falls back to the
   device voice for that sentence; prefetch makes the next sentences
   natural. Piper models download ONCE (opt-in, background, progress,
   cancel), live in their own cache that hard-refresh/clear-cache keep,
   and load once per session in a worker. */
const PIPER_CACHE = 'piper-voices-v1';
const PIPER_VOICES = [
  { id: 'padmavathi', lang: 'te', name: 'Padmavathi (female)', mb: 64, speakers: 1,
    url: 'https://huggingface.co/rhasspy/piper-voices/resolve/main/te/te_IN/padmavathi/medium/te_IN-padmavathi-medium.onnx',
    credit: 'Dataset: AI4Bharat IndicVoices-R, CC-BY-4.0. Trained by PravalX.' },
  { id: 'venkatesh', lang: 'te', name: 'Venkatesh (male)', mb: 64, speakers: 1,
    url: 'https://huggingface.co/rhasspy/piper-voices/resolve/main/te/te_IN/venkatesh/medium/te_IN-venkatesh-medium.onnx',
    credit: 'Dataset: AI4Bharat IndicVoices-R, CC-BY-4.0. Trained by PravalX.' },
  { id: 'google', lang: 'te', name: 'Google Telugu (39 voices)', mb: 77, speakers: 39,
    url: 'https://huggingface.co/rhasspy/piper-voices/resolve/main/te/te_IN/google/medium/te_IN-google-medium.onnx',
    credit: 'Dataset: Google crowdsourced Telugu speech (OpenSLR 66), CC BY-SA 4.0.' },
];
const PIPER_RUNTIME_MB = 29; // onnxruntime wasm + espeak-ng data, once
const piperState = { downloaded: {}, downloading: {}, worker: null, loadedId: '', cfg: null, seq: 0, pending: new Map(), queue: Promise.resolve(), failed: false };
function voiceChoiceFor(code) {
  const c = settings.voiceChoice && settings.voiceChoice[code];
  return c || 'auto';
}
function regionInfo() {
  // Timezone is primary (phone language often defaults to US English).
  let tz = '';
  try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) {}
  if (settings.regionOverride) return { region: settings.regionOverride, tz, source: 'manual' };
  if (tz === 'Asia/Kolkata' || tz === 'Asia/Calcutta') return { region: 'IN', tz, source: 'timezone' };
  const m = { 'Asia/Dhaka': 'BD', 'Asia/Karachi': 'PK', 'Asia/Colombo': 'LK', 'Asia/Kathmandu': 'NP',
    'Europe/London': 'GB', 'Australia/Sydney': 'AU', 'Australia/Melbourne': 'AU', 'Pacific/Auckland': 'NZ',
    'America/Toronto': 'CA', 'Africa/Johannesburg': 'ZA', 'Asia/Singapore': 'SG', 'Asia/Dubai': 'AE' };
  if (m[tz]) return { region: m[tz], tz, source: 'timezone' };
  if (/^America\//.test(tz)) return { region: 'US', tz, source: 'timezone' };
  if (/^Europe\//.test(tz)) return { region: 'GB', tz, source: 'timezone' };
  if (/^Australia\//.test(tz)) return { region: 'AU', tz, source: 'timezone' };
  return { region: 'IN', tz, source: 'default' };
}
function googleLangTag(code) {
  if (code === 'en') return 'en-' + regionInfo().region; // region-matched English, e.g. en-IN
  return code; // any language: Google online voice by its code (te, hi, ta, bn, es…)
}
const GOOGLE_TE_SPEAKERS = ['tef_05691','tef_08318','tef_01908','tef_05994','tef_06625','tef_04261','tef_04830','tef_07789','tef_09281','tef_03689','tef_06869','tef_05705','tef_05181','tef_09935','tef_08664','tef_04213','tef_06008','tef_03910','tef_01033','tef_06566','tef_05484','tef_08712','tef_06928','tef_02828','tem_00682','tem_03338','tem_04272','tem_09015','tem_02812','tem_08680','tem_06359','tem_02769','tem_07220','tem_00974','tem_05479','tem_05425','tem_09222','tem_04771','tem_08377'];
let googleTeOpen = false;
function googleTeName(i){ return i < 24 ? 'Female voice ' + (i+1) : 'Male voice ' + (i-23); }
async function piperDownloaded(id) {
  // v3.13.5: only cache TRUE — a cached false (checked before the
  // download landed) made offline routing skip a downloaded voice.
  if (piperState.downloaded[id]) return true;
  try {
    const cache = await caches.open(PIPER_CACHE);
    const v = PIPER_VOICES.find(x => x.id === id);
    const hit = v && await cache.match(v.url);
    piperState.downloaded[id] = !!hit;
  } catch (e) { piperState.downloaded[id] = false; }
  return piperState.downloaded[id];
}
async function piperDownload(voice, onProgress) {
  if (piperState.downloading[voice.id]) return piperState.downloading[voice.id];
  const job = (async () => {
    try { if (navigator.storage && navigator.storage.persist) await navigator.storage.persist(); } catch (e) {}
    try {
      const est = navigator.storage && navigator.storage.estimate ? await navigator.storage.estimate() : null;
      if (est && est.quota && est.usage != null && (est.quota - est.usage) < (voice.mb + PIPER_RUNTIME_MB + 20) * 1048576)
        throw new Error('Not enough free storage for this voice.');
    } catch (e) { if (e && /storage/.test(e.message)) throw e; }
    const ctrl = new AbortController();
    piperState['abort_' + voice.id] = ctrl;
    const res = await fetch(voice.url, { signal: ctrl.signal });
    if (!res.ok || !res.body) throw new Error('Download failed (' + res.status + ')');
    const total = +res.headers.get('content-length') || voice.mb * 1048576;
    const reader = res.body.getReader();
    const chunks = []; let done = 0;
    for (;;) {
      const { done: fin, value } = await reader.read();
      if (fin) break;
      chunks.push(value); done += value.length;
      if (onProgress) onProgress(done, total);
    }
    const blob = new Blob(chunks, { type: 'application/octet-stream' });
    if (blob.size < 1000000) throw new Error('Download incomplete — try again.');
    const cache = await caches.open(PIPER_CACHE);
    await cache.put(voice.url, new Response(blob));
    // config alongside, same cache
    try { const c = await fetch(voice.url + '.json'); if (c.ok) await cache.put(voice.url + '.json', c); } catch (e) {}
    piperState.downloaded[voice.id] = true;
    return true;
  })();
  piperState.downloading[voice.id] = job;
  try { return await job; } finally { delete piperState.downloading[voice.id]; }
}
async function piperDelete(voice) {
  try {
    const cache = await caches.open(PIPER_CACHE);
    await cache.delete(voice.url); await cache.delete(voice.url + '.json');
  } catch (e) {}
  piperState.downloaded[voice.id] = false;
  if (piperState.loadedId === voice.id) { piperState.loadedId = ''; }
}
async function piperWorker() {
  if (piperState.worker) return piperState.worker;
  if (piperState.workerPromise) return piperState.workerPromise;
  piperState.workerPromise = (async () => {
  const [ortJs, phonJs] = await Promise.all([
    fetch('https://cdnjs.cloudflare.com/ajax/libs/onnxruntime-web/1.18.0/ort.min.js').then(r => { if (!r.ok) throw new Error('runtime download failed'); return r.text(); }),
    fetch('https://cdn.jsdelivr.net/npm/@diffusionstudio/piper-wasm@1.0.0/build/piper_phonemize.js').then(r => { if (!r.ok) throw new Error('runtime download failed'); return r.text(); }),
  ]);
  const code = ortJs + '\n;' + phonJs + '\n;' + `
    let sess=null, cfg=null, phon=null;
    async function ensurePhon(){
      if(phon) return phon;
      phon=await createPiperPhonemize({
        locateFile:f=>f.endsWith('.wasm')?'https://cdn.jsdelivr.net/npm/@diffusionstudio/piper-wasm@1.0.0/build/piper_phonemize.wasm':f.endsWith('.data')?'https://cdn.jsdelivr.net/npm/@diffusionstudio/piper-wasm@1.0.0/build/piper_phonemize.data':f,
        print:t=>{try{self.__ids=JSON.parse(t).phoneme_ids}catch(e){}},
        printErr:()=>{}});
      return phon;
    }
    self.onmessage=async e=>{
      const m=e.data;
      try{
        if(m.type==='load'){
          cfg=m.cfg;
          ort.env.wasm.numThreads=1;
          ort.env.wasm.wasmPaths='https://cdnjs.cloudflare.com/ajax/libs/onnxruntime-web/1.18.0/';
          sess=await ort.InferenceSession.create(m.model,{executionProviders:['wasm']});
          await ensurePhon();
          self.postMessage({id:m.id,ok:true});
        }else if(m.type==='synth'){
          if(!sess) throw new Error('voice not loaded');
          const ph=await ensurePhon();
          self.__ids=null;
          ph.callMain(['-l',cfg.espeak.voice,'--input',JSON.stringify([{text:m.text}]),'--espeak_data','/espeak-ng-data']);
          const raw=self.__ids; if(!raw||!raw.length) throw new Error('no phonemes');
          // v3.13.3: piper_phonemize ids already carry BOS/pad/EOS.
          // Re-adding them doubled the sequence (17.8s vs 9.5s for the
          // same text) — slow, muffled, garbled narration on the phone.
          const ids=raw;
          const feeds={input:new ort.Tensor('int64',BigInt64Array.from(ids.map(BigInt)),[1,ids.length]),
            input_lengths:new ort.Tensor('int64',BigInt64Array.from([BigInt(ids.length)]),[1]),
            scales:new ort.Tensor('float32',Float32Array.from([cfg.inference.noise_scale*(m.noiseMul||1),(cfg.inference.length_scale||1)/((m.rate||1)*1.23),cfg.inference.noise_w*(m.noiseMul||1)]),[3])};
          if(sess.inputNames.includes('sid')) feeds.sid=new ort.Tensor('int64',BigInt64Array.from([BigInt(m.speaker||0)]),[1]);
          const res=await sess.run(feeds);
          const audio=res[sess.outputNames[0]].data;
          const out=Float32Array.from(audio);
          self.postMessage({id:m.id,ok:true,samples:out,sampleRate:cfg.audio.sample_rate},[out.buffer]);
        }
      }catch(err){ self.postMessage({id:m.id,ok:false,error:String(err&&err.message||err)}); }
    };`;
  const w = new Worker(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })));
  return w;
  })();
  try { piperState.worker = await piperState.workerPromise; } catch (e) { piperState.workerPromise = null; throw e; }
  const w = piperState.worker;
  w.onmessage = e => {
    const p = piperState.pending.get(e.data.id);
    if (!p) return;
    piperState.pending.delete(e.data.id);
    if (e.data.ok) p.resolve(e.data); else p.reject(new Error(e.data.error || 'piper failed'));
  };
  w.onerror = () => { piperState.failed = true; };
  piperState.worker = w;
  return w;
}
async function piperCall(msg, transfer, timeoutMs) {
  const worker = await piperWorker();
  return new Promise((resolve, reject) => {
    const id = ++piperState.seq;
    const timer = setTimeout(() => { piperState.pending.delete(id); reject(new Error('piper timeout')); }, timeoutMs || 60000);
    piperState.pending.set(id, { resolve: v => { clearTimeout(timer); resolve(v); }, reject: e => { clearTimeout(timer); reject(e); } });
    worker.postMessage(Object.assign({ id }, msg), transfer || []);
  });
}
async function piperEnsureLoaded(voice) {
  if (piperState.loadedId === voice.id) return true;
  if (piperState.failed) throw new Error('piper unavailable');
  const cache = await caches.open(PIPER_CACHE);
  const hit = await cache.match(voice.url);
  if (!hit) throw new Error('voice not downloaded');
  let cfg = null;
  const cfgHit = await cache.match(voice.url + '.json');
  if (cfgHit) cfg = await cfgHit.json().catch(() => null);
  if (!cfg) { const r = await fetch(voice.url + '.json'); cfg = await r.json(); }
  const model = await hit.arrayBuffer();
  await piperCall({ type: 'load', model, cfg }, [model], 120000);
  piperState.loadedId = voice.id;
  piperState.cfg = cfg;
  return true;
}
function compressSilences(smp, sampleRate, maxMs) {
  const frame = Math.max(1, Math.round(sampleRate * 0.01));
  const maxFrames = Math.max(1, Math.round(maxMs / 10));
  const out = []; let sil = 0;
  for (let i = 0; i < smp.length; i += frame) {
    const end = Math.min(smp.length, i + frame);
    let sum = 0; for (let j = i; j < end; j++) sum += smp[j] * smp[j];
    const rms = Math.sqrt(sum / (end - i));
    if (rms < 0.012) { sil++; if (sil > maxFrames) continue; }
    else sil = 0;
    out.push(smp.slice(i, end));
  }
  const total = out.reduce((a, c) => a + c.length, 0);
  const res = new Float32Array(total); let off = 0;
  for (const c of out) { res.set(c, off); off += c.length; }
  return res;
}
function piperSynth(voice, text, rate, emo) {
  // Serial queue: one synthesis at a time, never a pile-up.
  const run = async () => {
    await piperEnsureLoaded(voice);
    const speaker = voice.id === 'google' ? (settings.piperGoogleSpeaker || 0) : 0;
    const r = await piperCall({ type: 'synth', text, rate: clamp(rate || 1, 0.6, 1.8), speaker, noiseMul: emo ? emo.noise : 1 }, [], 90000);
    // v3.13.3: trim synth silence (sentence gaps) + peak-normalize gain
    // (phone narration measured -24 LUFS, half the sample loudness).
    let smp = r.samples, lo = 0, hi = smp.length;
    while (lo < hi && Math.abs(smp[lo]) < 0.01) lo++;
    while (hi > lo && Math.abs(smp[hi - 1]) < 0.01) hi--;
    lo = Math.max(0, lo - 660); hi = Math.min(smp.length, hi + 660); // keep 30ms breath
    smp = smp.slice(lo, hi);
    // v3.13.6 audiobook prosody: Piper leaves 0.25-0.6s silences between
    // words/clauses (measured 27% silence in phone narration). Compress
    // any internal silence to at most 180ms so words flow joined, like a
    // human narrator; breath pauses live between sentences, not words.
    smp = compressSilences(smp, r.sampleRate, 180);
    let peak = 0; for (let i = 0; i < smp.length; i++) peak = Math.max(peak, Math.abs(smp[i]));
    if (peak > 0.05) { const g = Math.min(3, (0.89 * (emo ? emo.gain : 1)) / peak); for (let i = 0; i < smp.length; i++) smp[i] *= g; }
    return { format: 'pcm', samples: smp, sampleRate: r.sampleRate, duration: smp.length / r.sampleRate };
  };
  const p = piperState.queue.then(run, run);
  piperState.queue = p.catch(() => {});
  return p;
}
function deviceClip(clean, lang) {
  const dv = deviceVoiceFor(lang);
  if (!dv) return null;
  return { format: 'device', text: clean, voice: dv, duration: Math.max(1, clean.length / 15) };
}
function raceBudget(promise, ms) {
  return Promise.race([promise, new Promise((_, rej) => setTimeout(() => rej(new Error('budget')), ms))]);
}
async function downloadedPiperFor(code, preferredId) {
  // v3.13.5: ANY downloaded Piper voice for the language counts in Auto
  // (preferred/piperAutoId first) — before, Auto offline skipped Piper
  // entirely when piperAutoId was unset and went straight to device.
  const order = [];
  if (preferredId) order.push(preferredId);
  if (settings.piperAutoId && order.indexOf(settings.piperAutoId) < 0) order.push(settings.piperAutoId);
  for (const v of PIPER_VOICES) if (v.lang === code && order.indexOf(v.id) < 0) order.push(v.id);
  for (const id of order) {
    const voice = PIPER_VOICES.find(v => v.id === id && v.lang === code);
    if (voice && await piperDownloaded(voice.id)) return voice;
  }
  return null;
}

/* v3.13.10 pace tune (user: too slow): Piper baseline 1.30x, emotion
   slowdowns shallower, pauses shorter. v3.13.9 emotion reading layer (user 2026-12-26): narration prosody
   director + Settings ON/OFF (default ON, persisted; OFF = plain
   reading exactly as before). Subtle, lively, never cartoonish:
   dialogue distinct, question pitch up, exclamation energy, suspense
   slow+pause, mood keywords te/hi/en soften/tense the line. User speed
   stays the base; emotion is a small multiplier around it, smoothed
   between sentences so transitions never jump. Honest limit: Piper/
   Google emotion range is narrow — this directs pace/pitch/pause/
   gain/noise, it cannot create real human feeling. */
const EMO_LEX = {
  sad: ['దుఃఖ','బాధ','కన్నీ','ఏడుపు','విషాద',' ఒంటరి','दुख','आँसू','रोना','उदास','sad','tears','cried','sorrow','lonely','grief'],
  fear: ['భయ','వణుకు','అదిరి','చీకటి','दर','डर','काँप','अंधेर','afraid','fear','trembl','darkness','terrified'],
  anger: ['కోప','అరిచా','గర్జి','गुस्स','चिल्ला','anger','angry','shouted','furious'],
  joy: ['సంతోష','నవ్వు','ఆనంద','खुश','हँस','आनंद','happy','laugh','joy','smiled'],
  love: ['ప్రేమ','గుండె','ప్రియ','प्यार','दिल','मोहब्बत','love','heart','beloved'],
  suspense: ['రహస్య','అనుమాన','ఎవరు','ఏమిటి','रहस्य','शक','कौन','secret','mystery','suddenly','whispered']
};
const EMO_PREV = { rate: 1, pitch: 1, gain: 1 };
function emotionFor(text, meta) {
  const plain = { kind: 'plain', rate: 1, pitch: 1, pause: null, gain: 1, noise: 1 };
  if (settings.emotion === false) return plain;
  const t = String(text || '');
  const m = meta || {};
  let e = null;
  if (m.heading) e = { kind: 'heading', rate: 0.98, pitch: 1.0, pause: 550, gain: 1.0, noise: 1.0 };
  else if (/గుసగుస|మెల్లగా అన్న|फुसफुस|धीरे से कहा|whisper/i.test(t)) e = { kind: 'whisper', rate: 0.97, pitch: 0.96, pause: 320, gain: 0.82, noise: 0.92 };
  else if (/!{2,}/.test(t) || (/[A-Z]{4,}/.test(t) && t === t.toUpperCase())) e = { kind: 'shout', rate: 1.08, pitch: 1.14, pause: 260, gain: 1.0, noise: 1.06 };
  else if (/\?|？/.test(t)) e = { kind: 'question', rate: 1.0, pitch: 1.12, pause: 300, gain: 1.0, noise: 1.02 };
  else if (/!/.test(t)) e = { kind: 'exclaim', rate: 1.06, pitch: 1.10, pause: 280, gain: 1.0, noise: 1.05 };
  else if (/\.\.\.|…/.test(t) || m.reveal) e = { kind: 'suspense', rate: 0.96, pitch: 0.97, pause: 380, gain: 0.94, noise: 0.96 };
  else {
    for (const kind of Object.keys(EMO_LEX)) {
      if (EMO_LEX[kind].some(w => t.indexOf(w) >= 0)) {
        e = { sad: { rate: 0.97, pitch: 0.96, pause: 340, gain: 0.90, noise: 0.94 },
              fear: { rate: 0.98, pitch: 1.04, pause: 330, gain: 0.92, noise: 1.03 },
              anger: { rate: 1.07, pitch: 1.08, pause: 260, gain: 1.0, noise: 1.05 },
              joy: { rate: 1.05, pitch: 1.08, pause: 280, gain: 1.0, noise: 1.03 },
              love: { rate: 0.98, pitch: 1.03, pause: 320, gain: 0.96, noise: 0.98 },
              suspense: { rate: 0.97, pitch: 0.98, pause: 380, gain: 0.94, noise: 0.97 } }[kind];
        e.kind = kind; break;
      }
    }
    if (!e && (/["“”'‘’]/.test(t) || m.mood === 'dialogue')) e = { kind: 'dialogue', rate: 1.02, pitch: 1.05, pause: 220, gain: 1.0, noise: 1.02 };
    if (!e) e = { kind: 'neutral', rate: 1, pitch: 1, pause: 260, gain: 1, noise: 1 };
  }
  // v3.14.4: emotion is a whisper, never a different voice — clamp hard
  // (pitch was swinging to 1.14 = another person on some Telugu lines).
  e.rate = clamp(e.rate, 0.98, 1.03);
  e.pitch = clamp(e.pitch, 0.99, 1.03);
  e.gain = clamp(e.gain, 0.95, 1.0);
  e.noise = clamp(e.noise, 0.98, 1.02);
  // Smooth toward target so consecutive sentences never jump.
  e.rate = EMO_PREV.rate + (e.rate - EMO_PREV.rate) * 0.65;
  e.pitch = EMO_PREV.pitch + (e.pitch - EMO_PREV.pitch) * 0.65;
  e.gain = EMO_PREV.gain + (e.gain - EMO_PREV.gain) * 0.65;
  EMO_PREV.rate = e.rate; EMO_PREV.pitch = e.pitch; EMO_PREV.gain = e.gain;
  return e;
}
/* v3.13.5 routing (user 2026-12-26) — first sentence must use the
   right voice, not device fallback:
     Auto online   : natural (Google cached) -> Piper downloaded -> device
     Auto offline  : Piper downloaded -> device
     Explicit piper/google/device choices are always honored first,
     with the same fallbacks only when that voice is impossible.
   Foreground (first sentence after Play) waits up to ~2.5s with a
   Preparing indicator; background prefetch waits fully. Never stuck:
   budget expiry falls back and says so via opts.onFallback. */
async function synthesizeNeural(text, lang, opts) {
  opts = opts || {};
  const clean = sanitizeForSpeech(text, lang);
  if (!hasSpeakable(clean)) return { empty: true };
  const code = langCode(lang);
  const choice = voiceChoiceFor(code);
  const emo = emotionFor(text, opts.sentence);
  const dev = () => { const d = deviceClip(clean, lang); if (d) d.emo = emo; return d; };
  // v3.14.4 ONE voice per language per session: the old 2.5s budget race
  // fell back to Piper/device on slow lines, so some Telugu lines spoke
  // in a different voice. Now we WAIT for the pinned natural voice
  // (prefetch keeps it ready); fallback only on a real failure, and a
  // pinned engine gets one retry before any switch.
  const budget = 0;
  if (choice === 'device') { const d = dev(); if (d) { d.engine = 'device'; return d; } throw new Error('no-device-voice'); }
  const explicitPiper = choice.indexOf('piper:') === 0 ? choice.slice(6) : '';
  const tryPiper = async () => {
    const voice = await downloadedPiperFor(code, explicitPiper);
    if (!voice) return null;
    const p = piperSynth(voice, clean, (opts.rate || 1) * emo.rate, emo);
    // v3.13.5: explicit Piper choice + model present = Piper reads,
    // online or offline; wait for synth (Preparing shows), device
    // only on a real synth failure, never on budget expiry.
    const clip = (budget && !explicitPiper) ? await raceBudget(p, budget) : await p;
    clip.engine = 'piper:' + voice.id; clip.emo = emo;
    return clip;
  };
  const tryGoogle = async () => {
    const p = synthesizeGoogle(clean, lang, opts);
    const clip = budget ? await raceBudget(p, budget) : await p;
    clip.engine = 'google'; clip.emo = emo;
    return clip;
  };
  // v3.14.7 English natural online = Microsoft Neerja (Prabhat option),
  // pinned one voice; fallback Google en-IN, then device (never en-GB auto).
  const tryEdge = async () => {
    if (!EDGE_VOICES[code]) return null;
    const clip = await synthesizeEdgeSentence(clean, lang, { rate: (opts.rate || 1) * emo.rate, cancelled: opts.cancelled });
    clip.engine = 'edge'; clip.emo = emo; clip.edgeVoice = edgeVoiceFor(lang);
    return clip;
  };
  const runStep = step => step === 'piper' ? tryPiper() : step === 'edge' ? tryEdge() : tryGoogle();
  let order = explicitPiper ? ['piper', 'google', 'device']
    : (choice === 'neerja' || choice === 'prabhat') ? (netOnline() ? ['edge', 'google', 'device'] : ['device'])
    : choice === 'google' ? ['google', 'piper', 'device']
    : netOnline() ? (code === 'en' ? ['edge', 'google', 'piper', 'device'] : ['google', 'piper', 'device'])
    : ['piper', 'device'];
  const pin = NEURAL.voicePin && NEURAL.voicePin[code];
  if (pin && order.indexOf(pin) > 0) order = [pin].concat(order.filter(x => x !== pin));
  for (const step of order) {
    if (step === 'device') {
      const d = dev();
      if (d) { d.engine = 'device'; d.voiceId = 'device:' + code + ':' + (d.voice ? d.voice.name : ''); if (!pin) { NEURAL.voicePin = NEURAL.voicePin || {}; NEURAL.voicePin[code] = 'device'; } if (opts.onFallback) opts.onFallback(); return d; }
      continue;
    }
    if ((step === 'google' || step === 'edge') && !netOnline()) continue;
    try {
      let clip = await runStep(step);
      if (!clip && pin === step) clip = await runStep(step); // pinned voice: one retry, no silent switch
      if (clip) { NEURAL.voicePin = NEURAL.voicePin || {}; NEURAL.voicePin[code] = step; clip.voiceId = step + ':' + code + (clip.edgeVoice ? ':' + clip.edgeVoice : ''); return clip; }
    } catch (e) {
      if (pin === step) { // pinned engine truly failed once — retry same voice before switching
        try { const clip = await runStep(step); if (clip) { clip.voiceId = step + ':' + code + (clip.edgeVoice ? ':' + clip.edgeVoice : ''); return clip; } } catch (e2) {}
      }
    }
  }
  throw new Error('no-device-voice');
}
async function playClip(clip, lang, opts) {
  opts = opts || {};
  const token = ++NEURAL.playToken;
  const rate = opts.rate || 1;
  if (clip.format === 'device') {
    for (const part of deviceChunks(clip.text)) {
      if (token !== NEURAL.playToken) return false;
      const ok = await devicePlayPart(part, clip.voice, rate * (clip.emo ? clip.emo.rate : 1), token, clip.emo ? clip.emo.pitch : 1);
      if (!ok) return false;
    }
    return true;
  }
  if (clip.format === 'edge') {
    if (!edgeToastShown) { edgeToastShown = true; toast('Edge neural voice active'); }
    for (const part of clip.parts) {
      if (token !== NEURAL.playToken) return false;
      const ok = await edgePlayPart(part, rate, token);
      if (!ok) return false;
    }
    return true;
  }
  if (clip.format === 'gt') {
    let allOk = true;
    for (const part of clip.parts) {
      if (token !== NEURAL.playToken) return false;
      // make sure this chunk is buffered before playing it
      const tPrep = performance.now();
      const ready = await gtPrepare(part.slot.key, part.text, lang);
      NARR_TIMING.prepareMs += performance.now() - tPrep;
      if (!ready) { allOk = false; break; }
      if (token !== NEURAL.playToken) return false;
      const ok = await gtPlay(part.slot, part.text, rate * (clip.emo ? clip.emo.rate : 1), token, lang);
      gtRelease(part.slot);
      if (!ok) return false;
    }
    return allOk;
  }
  // Kokoro PCM path (v2.1 behaviour, unchanged)
  const samples = clip.samples, sampleRate = clip.sampleRate;
  const blob = floatToWavBlob(samples, sampleRate);
  const url = URL.createObjectURL(blob);
  const a = neuralAudioEl();
  const duration = samples.length / sampleRate;
  const playDur = duration;
  const words = String(opts.text || '').split(/\s+/).filter(Boolean);
  const perWord = words.length ? playDur / words.length : playDur;
  clearTimeout(NEURAL.wordTimer);
  let wi = -1;
  const startAt = performance.now();
  const tick = () => {
    if (token !== NEURAL.playToken) return;
    const elapsed = (performance.now() - startAt) / 1000;
    const idx = Math.min(words.length - 1, Math.floor(elapsed / Math.max(0.05, perWord)));
    if (idx !== wi && idx >= 0) { wi = idx; markWordByIndex(idx); }
    if (elapsed < playDur + 0.2) NEURAL.wordTimer = setTimeout(tick, 60);
  };
  NEURAL.wordTimer = setTimeout(tick, 30);
  try {
    a.playbackRate = 1;
    a.src = url;
    // v3.2 (shared with the Google path): play() can pend forever or reject
    // under autoplay policy — race it, or Kokoro EN/HI hangs exactly like
    // Google Telugu did (counter frozen, no error). A failed play returns
    // false so the narration skips the line instead of halting silently.
    const p = a.play();
    if (p && p.catch) p.catch(() => {}); // never an unhandled rejection
    await Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('play() timed out')), 8000))]);
  } catch (e) {
    clearTimeout(NEURAL.wordTimer);
    try { a.pause(); } catch (e2) {} // a late-resolving play() must not blip audio later
    console.warn('playClip (Kokoro): play() failed —', e && e.name ? e.name + ': ' + e.message : e);
    URL.revokeObjectURL(url);
    return false;
  }
  const finished = await new Promise(res => {
    let done = false;
    let watchdog = null;
    const finish = v => {
      if (done) return;
      done = true;
      clearTimeout(watchdog);
      a.removeEventListener('ended', onEnd);
      a.removeEventListener('error', onErr);
      res(v);
    };
    const onEnd = () => finish(true);
    const onErr = () => finish(false);
    watchdog = setTimeout(() => finish(true), Math.max(3000, (playDur + 8) * 1000));
    a.addEventListener('ended', onEnd);
    a.addEventListener('error', onErr);
  });
  clearTimeout(NEURAL.wordTimer);
  URL.revokeObjectURL(url);
  if (token !== NEURAL.playToken) return false;
  return finished;
}
/* One-off speech (selection "hear", tap-to-hear): synthesize then play. */
async function speakNeural(text, lang, opts) {
  opts = opts || {};
  const tokenBefore = NEURAL.playToken;
  const res = await synthesizeNeural(text, lang, opts);
  if (res.empty) return true;
  if (tokenBefore !== NEURAL.playToken) return false;
  return playClip(res, lang, { rate: opts.rate || 1, text });
}
/* Prefetch: prepare upcoming sentences in the background while the current
   one plays, so playback is continuous instead of speak-then-wait. For
   Google that means buffering the next sentences' audio elements; for
   Kokoro it means synthesizing them ahead. A single bad line is dropped. */
function prefetchKey(chapter, idx) { return chapter + ':' + idx; }
function cancelPrefetch() {
  NEURAL.prefetchToken++;
  NEURAL.prefetch.clear();
  NEURAL.voicePin = {}; // v3.14.7 explicit voice/connectivity change re-pins (Neerja<->Prabhat/Google switch must take effect)
}
/* v3.13.5: warm the RIGHT voice at app/book open and on online/offline
   switch, so the first sentence is natural/Piper, not device fallback.
   Online Auto/natural: prefetch first sentences (Google audio buffers).
   Offline / explicit Piper: load downloaded Piper model + synth first
   sentences into the prefetch map. Background only, never blocks UI. */
let voiceWarmToken = 0;
async function warmVoiceForBook() {
  if (!state.meta || !state.sentences || !state.sentences.length) {
    // app open, no book yet: load downloaded Piper model in background
    try {
      const v = await downloadedPiperFor('te', '');
      if (v && voiceChoiceFor('te') !== 'device') piperEnsureLoaded(v).catch(() => {});
    } catch (e) {}
    return;
  }
  const my = ++voiceWarmToken;
  const code = langCode(state.meta.language);
  const choice = voiceChoiceFor(code);
  if (choice === 'device') return;
  try {
    if (choice.indexOf('piper:') === 0 || !netOnline() || choice === 'auto') {
      const v = await downloadedPiperFor(code, choice.indexOf('piper:') === 0 ? choice.slice(6) : '');
      if (v && my === voiceWarmToken) piperEnsureLoaded(v).catch(() => {});
    }
  } catch (e) {}
  if (my !== voiceWarmToken) return;
  const start = state.playing ? state.sentenceIndex + 1 : state.sentenceIndex;
  prefetchFrom(start, true).catch(() => {});
}
async function prefetchFrom(startIdx, warm) {
  const myToken = NEURAL.prefetchToken;
  const chapter = state.currentChapter;
  const lang = state.meta ? state.meta.language : 'en';
  const rate = effectiveRate();
  // v3.9.0: prefetch in PARALLEL — every ahead-sentence synthesizes at
  // once (depth from the network tier), so playback never waits on a
  // sequential line-by-line pipeline.
  const ahead = netParams().prefetch;
  const jobs = [];
  for (let k = 0; k < ahead; k++) {
    const idx = startIdx + k;
    if (idx >= state.sentences.length) break;
    if (myToken !== NEURAL.prefetchToken || chapter !== state.currentChapter || (!state.playing && !warm)) return;
    const s = state.sentences[idx];
    if (!s || s.image) continue;
    if (langCode(lang) === 'te' || langCode(lang) === 'hi') {
      // v3.7: synthesize ahead through the same Edge-first path the
      // narration uses (Google fallback inside synthesizeNeural), and
      // keep the clip in the prefetch map — the narration loop already
      // consumes it for every language. Edge clips are small MP3 blobs;
      // holding four ahead is a few hundred KB at most.
      const key = prefetchKey(chapter, idx);
      if (NEURAL.prefetch.has(key)) continue;
      const cancelled = () => myToken !== NEURAL.prefetchToken || chapter !== state.currentChapter;
      const p = synthesizeNeural(s.text, sentenceLang(s.text, lang), { rate, cancelled, keyIdx: idx, keyChapter: chapter, background: true, sentence: s });
      NEURAL.prefetch.set(key, p);
      jobs.push(p.then(res => { if (!cancelled() && (state.playing || warm)) NEURAL.prefetch.set(key, res); }).catch(() => { NEURAL.prefetch.delete(key); }));
      continue;
    }
    const key = prefetchKey(chapter, idx);
    if (NEURAL.prefetch.has(key)) continue;
    const cancelled = () => myToken !== NEURAL.prefetchToken || chapter !== state.currentChapter;
    const p = synthesizeNeural(s.text, sentenceLang(s.text, lang), { rate, cancelled, keyIdx: idx, keyChapter: chapter, background: true, sentence: s });
    NEURAL.prefetch.set(key, p);
    jobs.push(p.then(res => { if (!cancelled() && (state.playing || warm)) NEURAL.prefetch.set(key, res); }).catch(() => { NEURAL.prefetch.delete(key); }));
  }
  await Promise.all(jobs);
}
/* PAUSE / STOP — synchronous, instant, never awaits anything. This is what
   makes the Play/Pause buttons respond within a tap even while a voice is
   loading, downloading, or synthesizing (v2.1 froze here on a slow link). */
function stopNeural() {
  NEURAL.playToken++;
  NEURAL.narrationToken++;
  cancelPrefetch();
  clearTimeout(NEURAL.wordTimer);
  if (NEURAL.abortCtl) { try { NEURAL.abortCtl.abort(); } catch (e) {} NEURAL.abortCtl = null; }
  gtReleaseAll();
  const a = NEURAL.audioEl;
  if (a) { try { a.pause(); } catch (e) {} a.removeAttribute('src'); try { a.load(); } catch (e) {} }
  try { if (window.speechSynthesis) speechSynthesis.cancel(); } catch (e) {}
}
/* Highlight the word at (0-based) index inside the currently speaking
   sentence. v3: the WHOLE word gets the bounce — the word is one intact
   text node, never split into per-letter spans, so Telugu conjuncts and
   vowel signs render exactly as the shaping engine intends. */
function markWordByIndex(idx) {
  const s = state.sentences[state.sentenceIndex];
  if (!s) return;
  const node = paraElements().find(n => Number(n.dataset.para) === s.paraIdx);
  if (!node) return;
  const sent = node.querySelector('.sentence');
  if (!sent) return;
  const wEls = sent.querySelectorAll('.w');
  const target = wEls[idx];
  if (!target) return;
  if (target.classList.contains('on')) return;
  sent.querySelectorAll('.w.on').forEach(w => w.classList.remove('on'));
  target.classList.add('on');
}

/* ---------------- language detection (spec §6.1) ---------------- */
function detectScriptLang(text) {
  if (!text) return 'en';
  const counts = {};
  const bump = (k) => { counts[k] = (counts[k] || 0) + 1; };
  for (const ch of text.slice(0, 4000)) {
    const c = ch.codePointAt(0);
    if (c >= 0x0C00 && c <= 0x0C7F) bump('te');
    else if (c >= 0x0900 && c <= 0x097F) bump('hi');
    else if (c >= 0x0980 && c <= 0x09FF) bump('bn');
    else if (c >= 0x0B80 && c <= 0x0BFF) bump('ta');
    else if (c >= 0x0C80 && c <= 0x0CFF) bump('kn');
    else if (c >= 0x0D00 && c <= 0x0D7F) bump('ml');
    else if (c >= 0x0A80 && c <= 0x0AFF) bump('gu');
    else if (c >= 0x0A00 && c <= 0x0A7F) bump('pa');
    else if (c >= 0x0B00 && c <= 0x0B7F) bump('or');
    else if (c >= 0x0600 && c <= 0x06FF) bump('ur');
    else if (c >= 0x0D80 && c <= 0x0DFF) bump('si');
    else if ((c >= 0x41 && c <= 0x5A) || (c >= 0x61 && c <= 0x7A)) bump('en');
  }
  let best = 'en', bestN = 0;
  for (const k in counts) if (counts[k] > bestN) { best = k; bestN = counts[k]; }
  return best;
}
const LANG_NAMES = { telugu:'te', hindi:'hi', english:'en', bengali:'bn', bangla:'bn', tamil:'ta', kannada:'kn', malayalam:'ml', marathi:'mr', gujarati:'gu', punjabi:'pa', odia:'or', oriya:'or', urdu:'ur', spanish:'es', french:'fr', german:'de', portuguese:'pt', italian:'it', sinhala:'si', nepali:'ne' };
function normaliseLang(raw) {
  if (!raw) return null;
  const l = String(raw).trim().toLowerCase();
  if (LANG_NAMES[l]) return LANG_NAMES[l];
  const m = l.match(/^([a-z]{2,3})([-_]|$)/);
  return m ? m[1].slice(0, 2) : null;
}
let pendingLangHint = null; // v3.14.3: shelf catalog language for the next open
const SCRIPT_FAMILY = { hi:['hi','mr','ne'], ur:['ur','fa','ar','ps'], en:['en','es','fr','de','pt','it','nl','id','ms','vi','tr','sw'] };
function resolveBookLang(hint, metaLang, sampleText) {
  const script = sampleText ? detectScriptLang(sampleText) : null;
  const declared = normaliseLang(hint) || normaliseLang(metaLang);
  if (script && script !== 'en') {
    if (declared && (SCRIPT_FAMILY[script] || [script]).includes(declared)) return declared;
    return script; // body script beats wrong/missing metadata
  }
  return declared || script || 'en';
}

/* ---------------- sentence splitting (Telugu danda + English + Hindi) ---------------- */
function splitSentences(text) {
  if (!text) return [];
  // v3.13.4: never split on decimal (3.5), abbreviation (Dr. / etc.) or
  // initial (A. B.) dots — protect them, split, restore.
  let clean = String(text).replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  const DOT = '\u0001';
  clean = clean
    .replace(/(\d)\.(\d)/g, '$1' + DOT + '$2')
    .replace(/\b(Dr|Mr|Mrs|Ms|Prof|St|etc|vs|approx|fig|no)\./gi, '$1' + DOT)
    .replace(/\b([A-Za-z])\.(?=\s*[A-Z])/g, '$1' + DOT);
  const re = /[^.!?।…]+(?:[.!?।…]+["'”’)\]]*)?/g;
  const out = [];
  let m;
  while ((m = re.exec(clean)) !== null) {
    const s = m[0].split(DOT).join('.').trim();
    if (s) out.push(s);
  }
  return out.length ? out : [clean.split(DOT).join('.')];
}
function isDialogue(s) { return /^["'“‘]/.test(s.trim()) || /["'“”]/.test(s.trim().slice(0, 3)); }
function sentenceMood(s, chapterMood, prevLen) {
  if (isDialogue(s)) return 'dialogue';
  return chapterMood;
}
function isReveal(s, prevLen) {
  return prevLen > 120 && s.length < 40;
}

/* ---------------- narration text normalization (v3.13.4) ----------------
   Display text is never changed. Before ANY engine (Piper / Google /
   device) the spoken text is normalized so the voice knows HOW to read:
   "జాగ్రత్తగా రా. 11:17" -> "జాగ్రత్తగా రా. పదకొండు పదిహేడు",
   "అధ్యాయం 2" -> "అధ్యాయం రెండు" (one phrase), 50% -> యాభై శాతం,
   ₹500 -> ఐదు వందల రూపాయలు. Telugu / Hindi / English. */
function prepForSpeech(text, lang) {
  let s = String(text || '');
  s = s.replace(/\[image\]/gi, ' ');
  s = s.replace(/\[\d+\]/g, ' ');
  s = s.replace(/\s+/g, ' ').trim();
  return s;
}
const TE_ONES = ['సున్నా','ఒకటి','రెండు','మూడు','నాలుగు','ఐదు','ఆరు','ఏడు','ఎనిమిది','తొమ్మిది','పది','పదకొండు','పన్నెండు','పదమూడు','పద్నాలుగు','పదిహేను','పదహారు','పదిహేడు','పద్దెనిమిది','పందొమ్మిది'];
const TE_TENSW = {20:'ఇరవై',30:'ముప్పై',40:'నలభై',50:'యాభై',60:'అరవై',70:'డెబ్బై',80:'ఎనభై',90:'తొంభై'};
function teBelow100(n) {
  if (n < 20) return TE_ONES[n];
  const t = Math.floor(n / 10) * 10, o = n % 10;
  return TE_TENSW[t] + (o ? ' ' + TE_ONES[o] : '');
}
function teNumber(n) {
  n = Math.floor(Math.abs(n));
  if (n < 100) return teBelow100(n);
  const parts = [];
  const crore = Math.floor(n / 10000000); n %= 10000000;
  const lakh = Math.floor(n / 100000); n %= 100000;
  const thou = Math.floor(n / 1000); n %= 1000;
  const hund = Math.floor(n / 100); const rest = n % 100;
  if (crore) parts.push((crore === 1 ? 'ఒక' : teBelow100(crore)) + ' కోటి' + (crore > 1 ? 'లు' : ''));
  if (lakh) parts.push((lakh === 1 ? 'ఒక' : teBelow100(lakh)) + ' లక్ష' + (lakh > 1 ? 'లు' : ''));
  if (thou) parts.push(thou === 1 ? ((hund || rest) ? 'వెయ్యి' : 'వెయ్యి') : teBelow100(thou) + ((hund || rest) ? ' వేల' : ' వేలు'));
  if (hund) parts.push(hund === 1 ? (rest ? 'నూట' : 'వంద') : teBelow100(hund) + (rest ? ' వందల' : ' వందలు'));
  if (rest) parts.push(teBelow100(rest));
  return parts.join(' ');
}
const HI_ONES = ['शून्य','एक','दो','तीन','चार','पाँच','छह','सात','आठ','नौ','दस','ग्यारह','बारह','तेरह','चौदह','पंद्रह','सोलह','सत्रह','अठारह','उन्नीस','बीस','इक्कीस','बाईस','तेईस','चौबीस','पच्चीस','छब्बीस','सत्ताईस','अट्ठाईस','उनतीस','तीस','इकतीस','बत्तीस','तैंतीस','चौंतीस','पैंतीस','छत्तीस','सैंतीस','अड़तीस','उनतालीस','चालीस','इकतालीस','बयालीस','तैंतालीस','चवालीस','पैंतालीस','छियालीस','सैंतालीस','अड़तालीस','उनचास','पचास','इक्यावन','बावन','तिरपन','चौवन','पचपन','छप्पन','सत्तावन','अट्ठावन','उनसठ','साठ','इकसठ','बासठ','तिरसठ','चौंसठ','पैंसठ','छियासठ','सड़सठ','अड़सठ','उनहत्तर','सत्तर','इकहत्तर','बहत्तर','तिहत्तर','चौहत्तर','पचहत्तर','छिहत्तर','सतहत्तर','अठहत्तर','उनासी','अस्सी','इक्यासी','बयासी','तिरासी','चौरासी','पचासी','छियासी','सत्तासी','अट्ठासी','नवासी','नब्बे','इक्यानवे','बानवे','तिरानवे','चौरानवे','पचानवे','छियानवे','सत्तानवे','अट्ठानवे','निन्यानवे'];
function hiNumber(n) {
  n = Math.floor(Math.abs(n));
  if (n < 100) return HI_ONES[n];
  const parts = [];
  const crore = Math.floor(n / 10000000); n %= 10000000;
  const lakh = Math.floor(n / 100000); n %= 100000;
  const thou = Math.floor(n / 1000); n %= 1000;
  const hund = Math.floor(n / 100); const rest = n % 100;
  if (crore) parts.push(hiNumber(crore) + ' करोड़');
  if (lakh) parts.push(HI_ONES[lakh] + ' लाख');
  if (thou) parts.push(HI_ONES[thou] + ' हज़ार');
  if (hund) parts.push(HI_ONES[hund] + ' सौ');
  if (rest) parts.push(HI_ONES[rest]);
  return parts.join(' ');
}
const EN_ONES = ['zero','one','two','three','four','five','six','seven','eight','nine','ten','eleven','twelve','thirteen','fourteen','fifteen','sixteen','seventeen','eighteen','nineteen'];
const EN_TENSW = {20:'twenty',30:'thirty',40:'forty',50:'fifty',60:'sixty',70:'seventy',80:'eighty',90:'ninety'};
function enBelow1000(n) {
  const parts = [];
  const hund = Math.floor(n / 100), rest = n % 100;
  if (hund) parts.push(EN_ONES[hund] + ' hundred');
  if (rest) {
    if (rest < 20) parts.push(EN_ONES[rest]);
    else { const t = Math.floor(rest / 10) * 10, o = rest % 10; parts.push(EN_TENSW[t] + (o ? '-' + EN_ONES[o] : '')); }
  }
  return parts.join(' ');
}
function enNumber(n) {
  n = Math.floor(Math.abs(n));
  if (n < 1000) return enBelow1000(n) || 'zero';
  const parts = [];
  const scales = [[1000000000,'billion'],[1000000,'million'],[1000,'thousand']];
  for (const [v, name] of scales) {
    const q = Math.floor(n / v);
    if (q) { parts.push(enBelow1000(q) + ' ' + name); n %= v; }
  }
  if (n) parts.push(enBelow1000(n));
  return parts.join(' ');
}
function numWords(n, code) { return code === 'te' ? teNumber(n) : code === 'hi' ? hiNumber(n) : enNumber(n); }
function digitWords(str, code) {
  return String(str).split('').map(d => /\d/.test(d) ? numWords(parseInt(d, 10), code) : d).join(' ');
}
const ORDINAL = {
  te: ['','మొదటి','రెండవ','మూడవ','నాల్గవ','ఐదవ','ఆరవ','ఏడవ','ఎనిమిదవ','తొమ్మిదవ','పదవ'],
  hi: ['','पहला','दूसरा','तीसरा','चौथा','पाँचवाँ','छठा','सातवाँ','आठवाँ','नौवाँ','दसवाँ'],
  en: ['','first','second','third','fourth','fifth','sixth','seventh','eighth','ninth','tenth']
};
function ordinalWords(n, code) {
  if (ORDINAL[code] && ORDINAL[code][n]) return ORDINAL[code][n];
  if (code === 'te') return teNumber(n) + 'వ';
  if (code === 'hi') return hiNumber(n) + 'वाँ';
  const w = enNumber(n);
  return w.replace(/(one|two|three|five|eight|nine|twelve)$/, m => ({one:'first',two:'second',three:'third',five:'fifth',eight:'eighth',nine:'ninth',twelve:'twelfth'})[m])
          .replace(/y$/, 'ieth') + (/y$/.test(w) || /(one|two|three|five|eight|nine|twelve)$/.test(w) ? '' : 'th');
}
function timeWords(h, m, code, ampm) {
  h = parseInt(h, 10); m = parseInt(m, 10);
  let suffix = '';
  if (ampm) {
    const pm = /p/i.test(ampm);
    if (code === 'te') suffix = pm ? ' సాయంత్రం' : ' ఉదయం';
    else if (code === 'hi') suffix = pm ? ' शाम' : ' सुबह';
    else suffix = pm ? ' PM' : ' AM';
  }
  if (code === 'te') return teNumber(h) + (m ? ' ' + teNumber(m) : ' గంటలు') + suffix;
  if (code === 'hi') return hiNumber(h) + (m ? ' ' + hiNumber(m) : ' बजे') + suffix;
  return enNumber(h) + (m ? (m < 10 ? ' oh ' + enNumber(m) : ' ' + enNumber(m)) : " o'clock") + suffix;
}
const MONTHS = {
  en: ['January','February','March','April','May','June','July','August','September','October','November','December'],
  te: ['జనవరి','ఫిబ్రవరి','మార్చి','ఏప్రిల్','మే','జూన్','జూలై','ఆగస్టు','సెప్టెంబర్','అక్టోబర్','నవంబర్','డిసెంబర్'],
  hi: ['जनवरी','फरवरी','मार्च','अप्रैल','मई','जून','जुलाई','अगस्त','सितंबर','अक्टूबर','नवंबर','दिसंबर']
};
function yearWords(y, code) {
  y = parseInt(y, 10);
  if (code === 'en' && y >= 1100 && y <= 2099) {
    const hi = Math.floor(y / 100), lo = y % 100;
    if (lo === 0) return enNumber(hi) + ' hundred';
    if (lo < 10) return enNumber(hi) + ' oh ' + enNumber(lo);
    return enNumber(hi) + ' ' + enNumber(lo);
  }
  return numWords(y, code);
}
function dateWords(d, mo, y, code) {
  const mon = MONTHS[code][mo - 1] || '';
  if (code === 'en') return mon + ' ' + ordinalWords(d, 'en') + ', ' + yearWords(y, 'en');
  return numWords(d, code) + ' ' + mon + ' ' + yearWords(y, code);
}
function normalizeForSpeech(text, lang) {
  const code = langCode(lang) || 'en';
  let s = ' ' + String(text || '') + ' ';
  s = s.replace(/\[image\]/gi, ' ').replace(/\[\d+\]/g, ' ');
  // URLs / emails / footnote markers: skipped gracefully, never spelled out
  s = s.replace(/https?:\/\/\S+|www\.\S+/gi, ' ');
  s = s.replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, ' ');
  s = s.replace(/[\u00b9\u00b2\u00b3\u2070-\u2079\u2020\u2021]/g, ' ');
  // v3.14.6 old Telugu orthography -> modern pronounceable (display unchanged):
  // ardha-sunna ఁ dropped (వాఁడు->వాడు, ఆహాఁ->ఆహా), ఱ->ర (బుఱ్ఱ->బుర్ర),
  // word-initial యె/యే/యి/వొ/వో -> ఎ/ఏ/ఇ/ఒ/ఓ (యేవిటి->ఏవిటి, వొచ్చింది->ఒచ్చింది)
  if (/[\u0c00-\u0c7f]/.test(s)) {
    s = s.replace(/\u0c01/g, '').replace(/\u0c31/g, '\u0c30').replace(/[\u200c\u200d\ufeff]/g, '');
    s = s.replace(/(^|[\s"“”‘’«»(\[—–-])యె/g, '$1ఎ').replace(/(^|[\s"“”‘’«»(\[—–-])యే/g, '$1ఏ')
         .replace(/(^|[\s"“”‘’«»(\[—–-])యి/g, '$1ఇ').replace(/(^|[\s"“”‘’«»(\[—–-])వొ/g, '$1ఒ')
         .replace(/(^|[\s"“”‘’«»(\[—–-])వో/g, '$1ఓ');
  }
  // brackets: stage directions/asides read as a paused aside, never the
  // bracket symbols; pure footnote/number brackets skipped entirely
  s = s.replace(/[\(\[]([^)\]]{1,200})[\)\]]/g, (m, inner) => {
    const t = inner.trim().replace(/[.।]+$/, '').trim();
    if (!t || /^[\d\s.,*†‡]+$/.test(t)) return ' ';
    return ', ' + t + ', ';
  });
  // native digits (Telugu ౦-౯ / Devanagari ०-९) -> ASCII for all rules below
  s = s.replace(/[\u0c66-\u0c6f]/g, d => String(d.charCodeAt(0) - 0x0c66));
  s = s.replace(/[\u0966-\u096f]/g, d => String(d.charCodeAt(0) - 0x0966));
  s = s.replace(/([A-Za-z\u0c00-\u0c7f\u0900-\u097f])-([A-Za-z\u0c00-\u0c7f\u0900-\u097f])/g, '$1 $2');
  // abbreviations first (their dots must not end sentences or numbers)
  const ABBR = code === 'te'
    ? [[/\bDr\./g,'డాక్టర్'],[/\bMr\./g,'మిస్టర్'],[/\bMrs\./g,'మిసెస్'],[/\bMs\./g,'మిస్'],[/\bProf\./g,'ప్రొఫెసర్'],[/\betc\./gi,'మొదలైనవి'],[/\be\.g\./gi,'ఉదాహరణకు'],[/\bi\.e\./gi,'అంటే'],[/\bvs\./gi,'వర్సెస్']]
    : code === 'hi'
    ? [[/\bDr\./g,'डॉक्टर'],[/\bMr\./g,'मिस्टर'],[/\bMrs\./g,'मिसेज़'],[/\bMs\./g,'मिस'],[/\bProf\./g,'प्रोफेसर'],[/\betc\./gi,'आदि'],[/\be\.g\./gi,'उदाहरण के लिए'],[/\bi\.e\./gi,'अर्थात'],[/\bvs\./gi,'बनाम']]
    : [[/\bDr\./g,'Doctor'],[/\bMr\./g,'Mister'],[/\bMrs\./g,'Missus'],[/\bMs\./g,'Miss'],[/\bProf\./g,'Professor'],[/\bSt\./g,'Saint'],[/\betc\./gi,'etcetera'],[/\be\.g\./gi,'for example'],[/\bi\.e\./gi,'that is'],[/\bvs\./gi,'versus']];
  for (const [re, w] of ABBR) s = s.replace(re, w);
  // dates: 2026-12-26 / 26/12/2026 / 26-12-2026 / 26 Dec 2026 / December 26, 2026
  const MONRE = 'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?';
  const monIdx = name => ['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'].indexOf(name.slice(0, 3).toLowerCase()) + 1;
  s = s.replace(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/g, (m, y, mo, d) => dateWords(+d, +mo, +y, code));
  s = s.replace(/\b(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})\b/g, (m, d, mo, y) => (+mo <= 12 && +d <= 31) ? dateWords(+d, +mo, +y, code) : m);
  s = s.replace(new RegExp('\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(' + MONRE + ')\\.?\\s+(\\d{4})\\b', 'gi'),
    (m, d, mon, y) => dateWords(+d, monIdx(mon), +y, code));
  s = s.replace(new RegExp('\\b(' + MONRE + ')\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})\\b', 'gi'),
    (m, mon, d, y) => dateWords(+d, monIdx(mon), +y, code));
  // times HH:MM(:SS) with optional AM/PM — read once, as a time
  s = s.replace(/\b(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AaPp])\.?[Mm]\.?/g,
    (m, h, mn) => timeWords(h, mn, code, m.match(/[AaPp]/)[0]));
  s = s.replace(/\b([01]?\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?\b/g,
    (m, h, mn) => timeWords(h, mn, code, ''));
  // Roman numerals in heading context: Chapter II / అధ్యాయం IV / Part III
  const ROMAN = {I:1,II:2,III:3,IV:4,V:5,VI:6,VII:7,VIII:8,IX:9,X:10,XI:11,XII:12,XIII:13,XIV:14,XV:15,XVI:16,XVII:17,XVIII:18,XIX:19,XX:20};
  s = s.replace(/(అధ్యాయం|अध्याय|chapter|part|section|book|volume)\s+(X{0,2}(?:IX|IV|V?I{0,3}))\b/gi,
    (m, w, r) => ROMAN[r.toUpperCase()] ? w + ' ' + numWords(ROMAN[r.toUpperCase()], code) : m);
  // measurements: 5 km / 10 kg / 3 ft / 100 m / 2 cm / 5 l
  const UNITS = code === 'te' ? {km:'కిలోమీటర్లు',m:'మీటర్లు',cm:'సెంటీమీటర్లు',mm:'మిల్లీమీటర్లు',kg:'కిలోలు',g:'గ్రాములు',l:'లీటర్లు',ml:'మిల్లీలీటర్లు',ft:'అడుగులు',in:'అంగుళాలు'}
    : code === 'hi' ? {km:'किलोमीटर',m:'मीटर',cm:'सेंटीमीटर',mm:'मिलीमीटर',kg:'किलो',g:'ग्राम',l:'लीटर',ml:'मिलीलीटर',ft:'फीट',in:'इंच'}
    : {km:'kilometers',m:'meters',cm:'centimeters',mm:'millimeters',kg:'kilograms',g:'grams',l:'liters',ml:'milliliters',ft:'feet',in:'inches'};
  s = s.replace(/\b(\d+(?:\.\d+)?)\s*(km|cm|mm|kg|ml|ft|in|m|g|l)\b/gi,
    (m, n, u) => decimalWords(n, code) + ' ' + UNITS[u.toLowerCase()]);
  // currency
  const CUR = code === 'te' ? { '₹':'రూపాయలు', '$':'డాలర్లు', '€':'యూరోలు', '£':'పౌండ్లు' }
    : code === 'hi' ? { '₹':'रुपये', '$':'डॉलर', '€':'यूरो', '£':'पाउंड' }
    : { '₹':'rupees', '$':'dollars', '€':'euros', '£':'pounds' };
  s = s.replace(/([₹$€£])\s?(\d[\d,]*)(?:\.(\d{1,2}))?/g, (m, sym, amt, paise) => {
    let amtW = numWords(parseInt(amt.replace(/,/g, ''), 10), code);
    if (code === 'te') amtW = amtW.replace(/వందలు$/, 'వందల').replace(/వేలు$/, 'వేల').replace(/లక్షలు$/, 'లక్షల');
    let out = amtW + ' ' + CUR[sym];
    if (paise && parseInt(paise, 10)) out += ' ' + numWords(parseInt(paise, 10), code) + (code === 'te' ? ' పైసలు' : code === 'hi' ? ' पैसे' : ' cents');
    return out;
  });
  s = s.replace(/\b(\d[\d,]*)\s*(?:rupees?|rs\.?)\b/gi, (m, amt) => numWords(parseInt(amt.replace(/,/g, ''), 10), code) + ' ' + CUR['₹']);
  // percent
  s = s.replace(/(\d+(?:\.\d+)?)\s*%/g, (m, n) => decimalWords(n, code) + (code === 'te' ? ' శాతం' : code === 'hi' ? ' प्रतिशत' : ' percent'));
  // fractions
  s = s.replace(/\b(\d+)\s*\/\s*(\d+)\b/g, (m, a, b) => {
    if (code === 'te' && a === '1' && b === '2') return 'సగం';
    if (code === 'te' && a === '1' && b === '4') return 'పావు';
    if (code === 'hi' && a === '1' && b === '2') return 'आधा';
    if (code === 'en' && a === '1' && b === '2') return 'one half';
    if (code === 'en' && a === '1' && b === '4') return 'one quarter';
    return numWords(+a, code) + (code === 'te' ? ' బై ' : code === 'hi' ? ' बटा ' : ' by ') + numWords(+b, code);
  });
  // ranges 10-20 / 10–20 (not dates, handled above)
  s = s.replace(/\b(\d+)\s*[–—-]\s*(\d+)\b/g, (m, a, b) =>
    numWords(+a, code) + (code === 'te' ? ' నుండి ' : code === 'hi' ? ' से ' : ' to ') + numWords(+b, code));
  // ordinals: 2nd / 2వ / 2वाँ
  s = s.replace(/\b(\d+)(?:st|nd|rd|th)\b/gi, (m, n) => ordinalWords(+n, code));
  s = s.replace(/(\d+)(వది|వదో|వ)(?=[\s.,!?।]|$)/g, (m, n) => ordinalWords(+n, 'te'));
  s = s.replace(/(\d+)(वाँ|वां|वीं)(?=[\s.,!?।]|$)/g, (m, n) => ordinalWords(+n, 'hi'));
  // decimals
  s = s.replace(/\b\d+\.\d+\b/g, m => decimalWords(m, code));
  // phone-like / long digit sequences: digit by digit
  s = s.replace(/\+?\d[\d\s-]{8,}\d/g, m => {
    const digits = m.replace(/\D/g, '');
    return digits.length >= 10 ? digitWords(digits, code) : m;
  });
  s = s.replace(/\b\d{7,}\b/g, m => digitWords(m, code));
  // grouped numbers 1,000 / 1,00,000 and plain cardinals (chapter 2 -> రెండు)
  s = s.replace(/\b\d{1,3}(?:,\d{2,3})+\b/g, m => numWords(parseInt(m.replace(/,/g, ''), 10), code));
  s = s.replace(/\b\d+\b/g, m => numWords(parseInt(m, 10), code));
  // English loanwords inside Telugu: transliterate so Piper pronounces them
  if (code === 'te') {
    const LOAN = {phone:'ఫోన్',mobile:'మొబైల్',bus:'బస్సు',train:'ట్రైన్',computer:'కంప్యూటర్',internet:'ఇంటర్నెట్',message:'మెసేజ్',number:'నంబర్',school:'స్కూల్',college:'కాలేజీ',office:'ఆఫీసు',hospital:'హాస్పిటల్',doctor:'డాక్టర్',police:'పోలీస్',station:'స్టేషన్',ticket:'టికెట్',hotel:'హోటల్',market:'మార్కెట్',bank:'బ్యాంకు',car:'కారు',bike:'బైకు',photo:'ఫోటో',video:'వీడియో',news:'న్యూస్',time:'టైమ్',party:'పార్టీ',friend:'ఫ్రెండ్'};
    s = s.replace(/\b[A-Za-z]+\b/g, w => LOAN[w.toLowerCase()] || w);
  }
  // ALL-CAPS words read as words, not spelled; initials lose their dots
  s = s.replace(/\b[A-Z]{4,}\b/g, w => w.charAt(0) + w.slice(1).toLowerCase());
  s = s.replace(/\b([A-Za-z])\.(?=\s)/g, '$1');
  // hyphenated words read as one phrase; punctuation clusters collapse
  s = s.replace(/([!?])[!?]+/g, '$1').replace(/\.{2,}/g, ', ');
  // symbols -> pauses / words; quotes and brackets never spoken
  s = s.replace(/&/g, code === 'te' ? ' మరియు ' : code === 'hi' ? ' और ' : ' and ');
  s = s.replace(/@/g, code === 'en' ? ' at ' : ' ');
  s = s.replace(/[#*_~^=<>|\\]/g, ' ');
  s = s.replace(/["'“”‘’«»]/g, ' ');
  s = s.replace(/[()\[\]{}]/g, ', ');
  s = s.replace(/\.\.\.+|…/g, ', ');
  s = s.replace(/\s*[—–]\s*/g, ', ').replace(/\s-\s/g, ', ');
  s = s.replace(/[:;]/g, ', ');
  s = s.replace(/\//g, ' ');
  s = s.replace(/\s+,/g, ',').replace(/,(\s*,)+/g, ',').replace(/\s+/g, ' ').trim();
  s = s.replace(/^,\s*/, '').replace(/,\s*([.!?।])$/, '$1').replace(/,\s*$/, '');
  return s;
}
function decimalWords(n, code) {
  const [a, b] = String(n).split('.');
  const point = code === 'te' ? 'దశాంశం' : code === 'hi' ? 'दशमलव' : 'point';
  return numWords(parseInt(a, 10), code) + (b ? ' ' + point + ' ' + digitWords(b, code) : '');
}
function sanitizeForSpeech(text, lang) {
  const out = normalizeForSpeech(text, lang);
  // self-check: normalization must never silence speakable text
  if (!hasSpeakable(out) && hasSpeakable(text)) return prepForSpeech(text, lang);
  return out;
}

function hasSpeakable(text) {
  return /[\u0c00-\u0c7f\u0900-\u097fA-Za-z]/.test(String(text || ''));
}
function chunkForSpeech(text, maxLen) {
  const max = maxLen || MAX_CHUNK_CHARS;
  if (text.length <= max) return [text];
  const parts = text.split(/(?<=[,;:—–])\s+|(?<=\s)(?=(?:మరియు|కానీ|అయినా|కాబట్టి)\s)/);
  const chunks = [];
  let cur = '';
  const pushWordSplit = p => {
    p.split(/\s+/).forEach(w => {
      if ((cur + ' ' + w).trim().length <= max) cur = (cur + ' ' + w).trim();
      else { if (cur) chunks.push(cur); cur = w; }
    });
  };
  parts.forEach(p => {
    if ((cur + ' ' + p).trim().length <= max) cur = (cur + ' ' + p).trim();
    else {
      if (cur) chunks.push(cur);
      if (p.length <= max) cur = p;
      else { cur = ''; pushWordSplit(p); }
    }
  });
  if (cur) chunks.push(cur);
  return chunks.length ? chunks : [text];
}
function withTimeout(promise, ms, label) {
  let timer = null;
  const timeout = new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('Timed out: ' + label)), ms); });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/* ---------------- chapter extraction from an epub.js section ---------------- */
function extractParagraphs(doc) {
  const paras = [];
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_ELEMENT, null);
  let node;
  const blocks = new Set(['P', 'H1', 'H2', 'H3', 'H4', 'BLOCKQUOTE', 'LI', 'DIV']);
  while ((node = walker.nextNode())) {
    const tag = (node.tagName || '').toUpperCase();
    if (tag === 'SCRIPT' || tag === 'STYLE') continue;
    if (tag === 'IMG') {
      const src = node.getAttribute('src') || '';
      const alt = node.getAttribute('alt') || '';
      paras.push({ kind: 'img', src, alt, text: '' });
      continue;
    }
    if (blocks.has(tag)) {
      if (tag === 'DIV' && Array.from(node.getElementsByTagName('*')).some(d => ['p','h1','h2','h3','blockquote','li'].indexOf((d.tagName || '').toLowerCase()) >= 0)) continue;
      const text = (node.textContent || '').replace(/\s+/g, ' ').trim();
      if (!text) continue;
      const html = node.innerHTML;
      paras.push({ kind: tag.toLowerCase(), text, html });
    }
  }
  return paras;
}
function parasToSentences(paras, chapterMood) {
  const out = [];
  let prevLen = 0;
  paras.forEach((p, pi) => {
    if (p.kind === 'img') { out.push({ text: '', paraIdx: pi, mood: chapterMood, image: true }); return; }
    const isHeading = /^h[1-4]$/.test(p.kind) || p.text.length <= 60 && /(అధ్యాయం|अध्याय|chapter|part|section)\s*\d+/i.test(p.text);
    (isHeading ? [p.text] : splitSentences(p.text)).forEach(s => {
      const mood = sentenceMood(s, chapterMood, prevLen);
      out.push({ text: prepForSpeech(s, state.meta ? state.meta.language : 'en'), paraIdx: pi, mood, reveal: isReveal(s, prevLen), heading: isHeading });
      prevLen = s.length;
    });
  });
  return out.filter(s => s.text || s.image);
}

/* ---------------- EPUB loading (epub.js) ---------------- */
async function openEpub(arrayBuffer, fileName) {
  if (typeof ePub !== 'function') throw new Error('EPUB engine failed to load');
  const book = ePub(arrayBuffer);
  await book.ready;
  const md = book.package.metadata || {};
  const title = (md.title || fileName || 'Untitled').toString().replace(/\.epub$/i, '');
  const author = (md.creator || 'Unknown author').toString();
  const subtitle = (md.description || '').toString().slice(0, 200);
  const hint = pendingLangHint; pendingLangHint = null;
  const lang = normaliseLang(hint) || normaliseLang(md.language) || null;
  const coverUrl = await coverToDataUrl(await getCoverUrl(book).catch(() => null));
  const tocFlat = [];
  (function walk(items) { (items || []).forEach(it => { tocFlat.push(it); if (it.subitems) walk(it.subitems); }); })(book.navigation.toc || []);
  const hrefToSpine = {};
  book.spine.items.forEach((it, i) => { const h = it.href || it.url || ''; if (h) { hrefToSpine[h] = i; hrefToSpine[h.split('#')[0]] = i; } });
  const chapters = [];
  const seen = new Set();
  tocFlat.forEach(it => {
    const href = (it.href || '').split('#')[0];
    const si = hrefToSpine[href];
    if (si == null || seen.has(si)) return;
    seen.add(si);
    chapters.push({ title: (it.label || 'Chapter').trim(), href, spineIndex: si, kind: classifyChapter(it.label, href), mood: null });
  });
  if (!chapters.length) {
    book.spine.items.forEach((it, i) => {
      if (it.linear === 'no') return;
      chapters.push({ title: 'Part ' + (chapters.length + 1), href: it.href || it.url || '', spineIndex: i, kind: 'chapter', mood: null });
    });
  }
  const id = bookIdFor(title, author);
  state.book = book; state.bookType = 'epub'; state.pdfDoc = null; state.pdfPageText = null;
  state.meta = { id, title, author, subtitle, language: lang || 'en', description: subtitle, coverUrl, fileName, size: arrayBuffer.byteLength };
  state.chapters = chapters;
  state.currentChapter = 0; state.sentenceIndex = 0; state.cacheCount = 0;
  {
    // v3.14.3: ALWAYS verify against body script — shelf EPUBs often have
    // no dc:language (bn/hi/ta/te Archive books) or a wrong one, and the
    // catalog hint must reach narration. Sample first NARRATABLE chapter
    // (not cover/front matter).
    const narr = nextNarratableChapter(0);
    const first = await loadChapterText(narr != null ? narr : 0).catch(() => null);
    state.meta.language = resolveBookLang(hint, md.language, first ? first.paras.map(p => p.text).join(' ') : '');
  }
  await registerBook();
  // v3.4 (fix f): detect the book's genre from the book itself — never
  // user-selected. Fire-and-forget; it refines itself with chapter text.
  detectGenreForBook();
  return state.meta;
}
function classifyChapter(label, href) {
  const l = (label || '').toLowerCase();
  const h = (href || '').toLowerCase();
  if (/table of contents|contents|విషయ|సూచిక|toc/.test(l)) return 'toc';
  if (/cover\.xhtml|title\.xhtml|cover|title page/.test(h) || /cover|title page/.test(l)) return 'front';
  if (/intro|about|గురించి|పరిచయం|ముందుమాట|preface|foreword/.test(l) || /about|intro|preface/.test(h)) return 'intro';
  if (/appendix|author|అనుబంధం|రచయిత/.test(l)) return 'back';
  return 'chapter';
}
async function getCoverUrl(book) {
  try {
    const url = await book.coverUrl();
    return url || null;
  } catch (e) { return null; }
}
/* v3.3 (F35): a cover stored as a blob: URL dies on reload (the URL is only
   valid in the page that created it), so the library card showed a broken
   image after a reload. Store the cover as a small JPEG data URL instead —
   it survives reloads, and at ~200 px wide it is only ~10–20 KB. On any
   failure the original URL is kept, so the cover still shows in-session. */
async function coverToDataUrl(url) {
  if (!url || url.indexOf('blob:') !== 0) return url;
  try {
    const blob = await (await fetch(url)).blob();
    const bmp = await createImageBitmap(blob);
    const maxW = 200;
    const scale = Math.min(1, maxW / bmp.width);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bmp.width * scale));
    canvas.height = Math.max(1, Math.round(bmp.height * scale));
    const ctx = canvas.getContext('2d');
    ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    if (bmp.close) bmp.close();
    return canvas.toDataURL('image/jpeg', 0.8);
  } catch (e) { return url; }
}
// v3.4 (fix E): resolve a relative image src (as written in the XHTML)
// against the chapter file's href to get the full archive path.
// The XHTML says src="fig-ch1-1.jpg" but the archive entry is
// "OEBPS/fig-ch1-1.jpg" — passing the bare src to createUrl finds nothing,
// so every inline image fell back to "[image]". Handles . and ..
function resolveArchivePath(baseHref, rel) {
  if (!rel) return rel;
  if (rel.indexOf('/') === 0) return rel.replace(/^\//, '');
  const baseDir = baseHref ? baseHref.split('/').slice(0, -1).join('/') : '';
  const parts = (baseDir ? baseDir + '/' + rel : rel).split('/');
  const out = [];
  for (const part of parts) {
    if (part === '.' || part === '') continue;
    if (part === '..') { out.pop(); continue; }
    out.push(part);
  }
  return out.join('/');
}
// v3.4 (fix E): the OPF directory — chapter hrefs are relative to it
// (e.g. href "ch01.xhtml" with the OPF at "OEBPS/content.opf" means the
// chapter file is "OEBPS/ch01.xhtml"). Found by scanning the archive for
// the .opf entry.
function opfDir(book) {
  try {
    const files = Object.keys((book.archive && book.archive.zip && book.archive.zip.files) || {});
    const opf = files.find(f => f.toLowerCase().endsWith('.opf'));
    if (!opf) return '';
    const idx = opf.lastIndexOf('/');
    return idx >= 0 ? opf.slice(0, idx + 1) : '';
  } catch (e) { return ''; }
}
async function resolveImageUrl(book, src, baseHref) {
  try {
    if (!src || src.indexOf('data:') === 0 || src.indexOf('http') === 0 || src.indexOf('blob:') === 0) return src;
    // v3.4 (fix E): the src is relative to its XHTML file — resolve it to
    // the full archive path first, or createUrl finds nothing. Two steps:
    // (1) the chapter href is relative to the OPF directory, so prepend it
    // ("ch01.xhtml" -> "OEBPS/ch01.xhtml"); (2) resolve the image src
    // against that ("fig-ch1-1.jpg" -> "OEBPS/fig-ch1-1.jpg"). And epub.js
    // Archive.getBlob does t.substr(1) — it expects a LEADING slash
    // ("/OEBPS/fig.jpg"); without it the first letter is stripped and the
    // file is "not found".
    const dir = opfDir(book);
    let chFull = baseHref || '';
    if (dir && chFull.indexOf(dir) !== 0) chFull = dir + chFull;
    const full = resolveArchivePath(chFull, src);
    const url = await book.archive.createUrl('/' + full);
    return url || src;
  } catch (e) { return src; }
}
async function loadChapterText(chIdx) {
  const ch = state.chapters[chIdx];
  if (!ch) return null;
  const cached = await idbGet('chapters', state.meta.id + '::' + chIdx).catch(() => null);
  if (cached && cached.paras) {
    // v3.4 (fix E): blob URLs die on reload — re-resolve image URLs for
    // epub books so a cached chapter shows real pictures, not stale blobs
    // (a stale blob: URL renders as a broken image).
    if (state.bookType === 'epub') {
      for (const p of cached.paras) {
        if (p.kind === 'img') p.blobUrl = await resolveImageUrl(state.book, p.src, ch.href);
      }
    }
    return cached;
  }
  let paras;
  if (state.bookType === 'epub') {
    const section = state.book.spine.get(ch.spineIndex);
    await section.load(state.book.load.bind(state.book));
    paras = extractParagraphs(section.document);
    for (const p of paras) {
      if (p.kind === 'img') p.blobUrl = await resolveImageUrl(state.book, p.src, ch.href);
    }
    try { section.unload(); } catch (e) {}
  } else {
    paras = [];
    if (state.pdfDoc) {
      for (let pg = ch.pageStart + 1; pg <= ch.pageEnd; pg++) {
        if (state.pdfPageText[pg] == null) {
          const page = await state.pdfDoc.getPage(pg);
          const tc = await page.getTextContent();
          state.pdfPageText[pg] = tc.items.map(it => it.str || '').join(' ').replace(/\s+/g, ' ').trim();
        }
        paras.push({ kind: 'p', text: state.pdfPageText[pg], html: '' });
      }
    }
  }
  const rec = { key: state.meta.id + '::' + chIdx, paras };
  idbPut('chapters', rec).catch(() => {});
  return rec;
}
async function loadChapter(chIdx, opts) {
  opts = opts || {};
  cancelPrefetch();
  let rec = null;
  try {
    // v3.8.1: a chapter that fails or hangs must SAY so — an unhandled
    // rejection here read as "chapters not loading" with no feedback.
    rec = await withTimeout(loadChapterText(chIdx), 20000, 'load chapter');
  } catch (e) {
    console.warn('Chapter load failed', chIdx, e);
    toast('Chapter could not load — try again.');
    return false;
  }
  if (!rec) { toast('Chapter could not load — try again.'); return false; }
  state.currentChapter = chIdx;
  state.currentPage = 0; // a fresh chapter opens on its first page; paginate() preserves the page after that
  state.paragraphs = rec.paras;
  const mood = moodOfChapter(state.chapters[chIdx]);
  state.sentences = parasToSentences(rec.paras, mood);
  // v3.6.3 (F71): the book these sentences belong to. The auto-bookmark
  // (beforeunload / visibilitychange) writes state.sentences[sentenceIndex]
  // under state.meta.id — but openEpub/openPdf swap state.meta BEFORE the
  // sentences are replaced, so an event in that window wrote the OLD
  // book's sentence under the NEW book's id. The guard in addBookmark
  // compares this against state.meta.id and skips the write while they
  // disagree.
  state.sentencesBookId = state.meta ? state.meta.id : null;
  state.sentenceIndex = 0;
  if (opts.keepPosition && state.pendingSentence != null) {
    state.sentenceIndex = clamp(state.pendingSentence, 0, Math.max(0, state.sentences.length - 1));
    state.pendingSentence = null;
  }
  renderChapter();
  // v3: wrap the current sentence right away so tap-a-word-to-hear works
  // before Play is ever pressed (and so the whole-word highlight is visible).
  buildSentenceSpans();
  updateChapterList();
  updateCacheInfo();
  updateAudioBar();
  savePosition();
  // v3.6.3 (F69): warm the chapter just opened. prepareVoiceForBook
  // only warms at book open (current + next 2), so a chapter reached
  // later — manual turn, narration advance, bookmark jump — was never
  // re-warmed, and a slow link at open could leave its sentences cold
  // (the warm's circuit breaker stops after 3 failures). Quiet (no bar),
  // fire-and-forget; warmChapterAudio guards language (te/hi only) and
  // token, and aborts when a fresh prepare bumps the token (so the
  // book-open warm is not duplicated — it cancels and prepare re-warms).
  warmChapterAudio(chIdx, VOICE_PREP.token, false).catch(() => {});
  // v3.1: "Automatically read aloud" — start narration when a chapter opens.
  // Guarded by !state.playing so the narration engine's own chapter advance
  // (which keeps playing=true) never restarts it.
  if (settings.autoReadAloud && !state.playing) {
    setTimeout(() => { if (settings.autoReadAloud && !state.playing && state.meta) playNarration(); }, 1200);
  }
  return true;
}

/* ---------------- PDF loading (pdf.js inlined; local conversion) ---------------- */
async function openPdf(arrayBuffer, fileName) {
  if (typeof pdfjsLib === 'undefined') throw new Error('PDF engine failed to load');
  if (!window.__pdfWorkerUrl) {
    const blob = new Blob([window.__PDF_WORKER_SRC__ || ''], { type: 'text/javascript' });
    window.__pdfWorkerUrl = URL.createObjectURL(blob);
  }
  pdfjsLib.GlobalWorkerOptions.workerSrc = window.__pdfWorkerUrl;
  // v3.6.3 (F64): pdf.js TRANSFERS the buffer to its worker (transfer list),
  // which detaches it on the main thread — so the caller's buffer would be
  // dead (byteLength 0) by the time handleFile() saves it, and IndexedDB
  // throws DataCloneError / the Cache write fails. Hand pdf.js a COPY so
  // the caller's buffer stays intact for saveBookFile.
  const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(arrayBuffer.slice(0)) }).promise;
  const meta = await pdf.getMetadata().catch(() => ({ info: {} }));
  const info = (meta && meta.info) || {};
  const title = (info.Title || fileName || 'Untitled').toString().replace(/\.pdf$/i, '');
  const author = (info.Author || 'Unknown author').toString();
  // v3.8.1: chapters appear immediately; page text extracts chapter by
  // chapter on demand (loadChapterText). Extracting every page upfront
  // made large PDFs sit on "Opening book…" with no chapters to read.
  const firstTexts = [];
  for (let p = 1; p <= Math.min(3, pdf.numPages); p++) {
    const page = await pdf.getPage(p);
    const tc = await page.getTextContent();
    firstTexts.push(tc.items.map(it => it.str || '').join(' ').replace(/\s+/g, ' ').trim());
  }
  const id = bookIdFor(title, author, 'pdf'); // v3.6.5 (d): PDFs get their own id — never collide with an EPUB of the same title+author
  state.book = null; state.bookType = 'pdf'; state.pdfDoc = pdf; state.pdfPageText = {};
  firstTexts.forEach((t, i) => { state.pdfPageText[i + 1] = t; });
  const lang = detectScriptLang(firstTexts.join(' '));
  const chapters = [];
  const per = 6;
  for (let i = 0; i < pdf.numPages; i += per) {
    chapters.push({ title: 'Part ' + (chapters.length + 1) + ' (pages ' + (i + 1) + '–' + Math.min(i + per, pdf.numPages) + ')', href: '', spineIndex: -1, kind: 'chapter', mood: null, pageStart: i, pageEnd: Math.min(i + per, pdf.numPages) });
  }
  state.meta = { id, title, author, subtitle: '', language: lang, description: '', coverUrl: null, fileName, size: arrayBuffer.byteLength };
  state.chapters = chapters;
  state.currentChapter = 0; state.sentenceIndex = 0; state.cacheCount = 0;
  await registerBook();
  // v3.4 (fix f): detect the book's genre from the book itself — never
  // user-selected. Fire-and-forget; it refines itself with chapter text.
  detectGenreForBook();
  return state.meta;
}

/* ---------------- library registration ---------------- */
async function registerBook() {
  const m = state.meta;
  const existing = library.find(b => b.id === m.id);
  const entry = existing || { id: m.id, title: m.title, author: m.author, language: m.language, coverUrl: m.coverUrl, chapters: state.chapters.length, progress: 0, lastChapter: 0, lastSentence: 0, updated: Date.now() };
  entry.title = m.title; entry.author = m.author; entry.language = m.language; entry.coverUrl = m.coverUrl; entry.chapters = state.chapters.length; entry.updated = Date.now();
  entry.type = state.bookType; entry.size = m.size || 0; // v3.6.6 (F91c): the card must distinguish PDF from EPUB + show the size
  if (!existing) library.unshift(entry);
  else { library.splice(library.indexOf(existing), 1); library.unshift(entry); }
  library = library.slice(0, 12);
  saveLibrary();
  state.bookmarks = JSON.parse(localStorage.getItem('epubreader.bm.' + m.id) || '[]');
  state.highlights = JSON.parse(localStorage.getItem('epubreader.hl.' + m.id) || '[]');
  loadNotes(); // v3.1: per-book notes (Contents > Notes tab)
  state.completedChapters = JSON.parse(localStorage.getItem('epubreader.done.' + m.id) || '{}');
  state.perBook = JSON.parse(localStorage.getItem('epubreader.pb.' + m.id) || '{}');
  applyPerBookSettings();
  renderLibrary();
  renderContinueCard();
}
function savePosition() {
  if (!state.meta) return;
  const entry = library.find(b => b.id === state.meta.id);
  if (entry) {
    entry.lastChapter = state.currentChapter;
    entry.lastSentence = state.sentenceIndex;
    entry.progress = state.chapters.length ? Math.round(((state.currentChapter + (state.sentences.length ? state.sentenceIndex / state.sentences.length : 0)) / state.chapters.length) * 100) : 0;
    entry.updated = Date.now();
    saveLibrary();
  }
  try {
    localStorage.setItem('epubreader.pos.' + state.meta.id, JSON.stringify({ chapter: state.currentChapter, sentence: state.sentenceIndex, at: Date.now() }));
  } catch (e) {}
}
function loadPositionFor(id) {
  try { return JSON.parse(localStorage.getItem('epubreader.pos.' + id) || 'null'); } catch (e) { return null; }
}
function loadPosition() {
  if (!state.meta) return null;
  return loadPositionFor(state.meta.id);
}
/* v3.6.6 (F91a): per-book localStorage keys, moved old-id -> new-id during
   the legacy-PDF migration. When the new id already has a value, keep the
   NEWER one (embedded at/updated timestamps where the value carries one);
   otherwise the old value moves over. Arrays/objects without timestamps
   keep the new value on a tie — in practice the new id is fresh, so the
   old value simply moves. */
const PER_BOOK_KEYS = ['epubreader.pos.', 'epubreader.auto.', 'epubreader.bm.', 'epubreader.hl.', 'epubreader.done.', 'epubreader.pb.', 'epubreader.notes.'];
function movePerBookKey(prefix, oldId, newId) {
  let oldRaw = null, newRaw = null;
  try { oldRaw = localStorage.getItem(prefix + oldId); } catch (e) {}
  if (!oldRaw) return;
  try { newRaw = localStorage.getItem(prefix + newId); } catch (e) {}
  if (!newRaw) { try { localStorage.setItem(prefix + newId, oldRaw); } catch (e) {} }
  else {
    let oldTs = 0, newTs = 0;
    try { const o = JSON.parse(oldRaw); oldTs = (o && (o.at || o.updated)) || 0; } catch (e) {}
    try { const n = JSON.parse(newRaw); newTs = (n && (n.at || n.updated)) || 0; } catch (e) {}
    if (oldTs > newTs) { try { localStorage.setItem(prefix + newId, oldRaw); } catch (e) {} }
  }
  try { localStorage.removeItem(prefix + oldId); } catch (e) {}
}
/* v3.6.6 (F91a): startup migration + dedupe for legacy-stored PDFs.
   v3.6.5 changed the PDF id from the legacy hash to a type-suffixed hash
   but shipped NO migration for books already stored under the old id, and
   reopenBook trusted the RECOMPUTED id instead of the REQUESTED id — so
   opening a legacy-stored PDF created a second, byte-less ("phantom")
   library entry, and Continue targeted the phantom, whose file lookup can
   never succeed. For each library entry with a legacy-hash id whose stored
   record has type === 'pdf': re-key the bytes to the new PDF id, delete the
   legacy IDB row / Cache entry / bookmeta key, move per-book keys old->new
   keeping the newer value, delete stale chapter-cache/audio rows
   `oldId::*`, and merge or rename the library entry (keep max progress,
   newer updated). EPUB entries and missing-file entries are left untouched
   (a missing file must stay restorable via askMissingBook re-pick).
   Also backfills type/size on every entry from its stored record.
   Never throws — a migration failure must never break startup. */
async function migrateLegacyPdfEntries() {
  try {
    let changed = false;
    for (const entry of [...library]) {
      const legacyId = bookIdFor(entry.title, entry.author);
      if (entry.id !== legacyId) continue;
      const rec = await loadBookFile(legacyId).catch(() => null);
      if (!rec || rec.type !== 'pdf' || !rec.data) continue; // EPUB or missing file: untouched
      const newId = bookIdFor(entry.title, entry.author, 'pdf');
      if (newId === legacyId) continue;
      const buf = rec.data;
      await saveBookFile({ id: newId, title: entry.title, author: entry.author }, true, buf);
      await idbDelete('books', legacyId).catch(() => {});
      try { if (window.caches) { const c = await caches.open(BOOK_CACHE); await c.delete(new Request(bookCacheKey(legacyId))); } } catch (e) {}
      try { localStorage.removeItem('epubreader.bookmeta.' + legacyId); } catch (e) {}
      PER_BOOK_KEYS.forEach(p => movePerBookKey(p, legacyId, newId));
      const chs = await idbAll('chapters').catch(() => []);
      for (const c of chs.filter(c => c.key && c.key.indexOf(legacyId + '::') === 0)) await idbDelete('chapters', c.key).catch(() => {});
      await idbClearAudioForBook(legacyId).catch(() => {});
      const existingNew = library.find(b => b.id === newId);
      if (existingNew) {
        existingNew.progress = Math.max(existingNew.progress || 0, entry.progress || 0);
        existingNew.updated = Math.max(existingNew.updated || 0, entry.updated || 0);
        existingNew.type = 'pdf'; existingNew.size = buf.byteLength;
        library = library.filter(b => b.id !== legacyId);
      } else {
        entry.id = newId; entry.type = 'pdf'; entry.size = buf.byteLength; entry.updated = Date.now();
      }
      changed = true;
    }
    for (const b of library) {
      if (b.type && b.size) continue;
      const rec = await loadBookFile(b.id).catch(() => null);
      if (rec && rec.data) { b.type = rec.type || b.type || 'epub'; b.size = rec.data.byteLength; changed = true; }
      else if (rec) { b.type = rec.type || b.type; changed = true; }
    }
    if (changed) { saveLibrary(); renderLibrary(); renderContinueCard(); }
  } catch (e) { /* migration must never break startup */ }
}
function applyPerBookSettings() {
  const pb = state.perBook || {};
  // v3.6.3 (F73): theme is GLOBAL, never per-book. The old line here
  // overwrote the user's newer global theme with whatever theme was
  // snapshotted for THIS book on an earlier open (often 'book', the
  // default) — so a theme tap worked, then "reset to Neutral" on the next
  // book open after a reload. Font / direction / speed / align / twoPage
  // stay per-book; only theme is global.
  if (pb.font) settings.font = pb.font;
  if (pb.direction) settings.direction = pb.direction;
  if (pb.speed) state.speed = pb.speed;
  if (pb.align) settings.align = pb.align;
  if (typeof pb.twoPage === 'boolean') settings.twoPage = pb.twoPage;
  applyTheme(); applyFont();
}
function savePerBookSettings() {
  if (!state.meta) return;
  // v3.6.3 (F73): no theme here — it is global (see applyPerBookSettings).
  state.perBook = { font: settings.font, direction: settings.direction, speed: state.speed, align: settings.align, twoPage: settings.twoPage };
  try { localStorage.setItem('epubreader.pb.' + state.meta.id, JSON.stringify(state.perBook)); } catch (e) {}
}

/* ---------------- voice preparation: AUTO-DOWNLOAD on book select (v3) ---------------- */
/* The moment a book is selected, its language's voice starts preparing in
   the background — no waiting for Play, no manual step. Progress shows on
   the TOP bar. For Telugu that means buffering the current chapter's audio
   (small per-sentence downloads, never one huge file). For English/Hindi it
   means downloading the Kokoro model once. The job never blocks the UI: it
   is fully async, it retries a failed fetch with backoff, and it can be
   cancelled (a new book cancels the old job). */
const VOICE_PREP = { token: 0, lang: '', running: false, warmedChapters: new Set() };
/* v3.8.1: network honesty. Loading proceeds chapter by chapter while a
   connection exists; when it does not, the app says "Network
   unavailable" at the moment it matters (voice prep, or narration
   reaching unloaded audio) instead of spinning on "Preparing…", and
   resumes automatically when the connection returns. */
/* v3.9.0: network-adaptive loading (user: parallel loading that
   adapts to the network — slow network loads slowly, good network
   loads the whole book chapter by chapter). Tier from the browser's
   connection estimate plus measured sentence-fetch latency. */
const NET = { latSamples: [] };
function netNoteLatency(ms) {
  if (!(ms > 0)) return;
  NET.latSamples.push(ms);
  if (NET.latSamples.length > 10) NET.latSamples.shift();
}
function netTier() {
  const c = navigator.connection || {};
  const et = c.effectiveType || '';
  const dl = c.downlink || 0;
  const lat = NET.latSamples.length ? NET.latSamples.reduce((a, b) => a + b, 0) / NET.latSamples.length : 0;
  if (et === 'slow-2g' || et === '2g' || (dl > 0 && dl < 0.7) || lat > 3500) return 'slow';
  if (dl >= 5 || (lat > 0 && lat < 700)) return 'fast';
  return 'mid';
}
function netParams() {
  const t = netTier();
  if (t === 'fast') return { tier: t, workers: 6, prefetch: 8, warmScope: 'book' };
  if (t === 'slow') return { tier: t, workers: 2, prefetch: 2, warmScope: 'chapter' };
  return { tier: t, workers: 3, prefetch: 4, warmScope: 'near' };
}
let netResumeArmed = false;
let offlineStoppedNarration = false;
function netOnline() { return navigator.onLine !== false; }
function armNetResume() { netResumeArmed = true; }
function updateNetUI() {
  const on = netOnline();
  const pill = document.getElementById('netPill');
  if (pill) { pill.textContent = on ? '● Online' : '● Offline'; pill.className = 'net-pill ' + (on ? 'on' : 'off'); }
  const diag = document.getElementById('offlineDiag');
  if (diag && diag.dataset.ready) refreshOfflineDiag();
}
window.addEventListener('online', () => {
  updateNetUI();
  cancelPrefetch(); // next sentence re-routes to natural online voice (Auto)
  toast('Online — natural voice');
  warmVoiceForBook(); // buffer natural audio for upcoming sentences now
  if (!netResumeArmed || !state.meta) return;
  netResumeArmed = false;
  prepareVoiceForBook();
  if (offlineStoppedNarration) { offlineStoppedNarration = false; playNarration(); }
});
window.addEventListener('offline', () => {
  updateNetUI();
  cancelPrefetch(); // next sentence re-routes to downloaded Piper first
  downloadedPiperFor(state.meta ? langCode(state.meta.language) : 'te', '')
    .then(v => toast(v ? 'Offline — downloaded voice (' + v.name + ')' : 'Offline — phone voice'))
    .catch(() => toast('Offline — phone voice'));
  warmVoiceForBook(); // load Piper + synth upcoming sentences offline
});
function langDisplayName(code) {
  return ({ te:'Telugu', hi:'Hindi', en:'English', bn:'Bengali', ta:'Tamil', kn:'Kannada', ml:'Malayalam', mr:'Marathi', gu:'Gujarati', pa:'Punjabi', or:'Odia', ur:'Urdu', es:'Spanish', fr:'French', de:'German', pt:'Portuguese', it:'Italian', si:'Sinhala', ne:'Nepali' })[langCode(code)] || String(code||'').toUpperCase();
}
/* v3.14.3: per-sentence language — an English DEDICATION inside a Telugu
   book reads in English voice; Telugu chapters stay Telugu. Short lines
   (names/numbers) inherit the book language to avoid voice flip-flop. */
let lastSentenceLang = null; // v3.14.4 context smoothing (hysteresis)
function sentenceLang(text, bookLang) {
  const book = langCode(bookLang || 'en');
  const t = String(text || '');
  const letters = (t.match(/[\p{L}]/gu) || []).length;
  // Short lines (names, numbers, "Gireesam—") inherit the running
  // language like a friend reading aloud — never flip voice for them.
  if (letters < 12) return lastSentenceLang || book;
  // Dominant-script share: a Telugu line with English names/loanwords
  // stays Telugu; only a clearly-dominant other script switches.
  const counts = {};
  for (const ch of t.slice(0, 2000)) {
    const c = ch.codePointAt(0);
    let k = null;
    if (c >= 0x0C00 && c <= 0x0C7F) k = 'te';
    else if (c >= 0x0900 && c <= 0x097F) k = 'hi';
    else if (c >= 0x0980 && c <= 0x09FF) k = 'bn';
    else if (c >= 0x0B80 && c <= 0x0BFF) k = 'ta';
    else if (c >= 0x0C80 && c <= 0x0CFF) k = 'kn';
    else if (c >= 0x0D00 && c <= 0x0D7F) k = 'ml';
    else if (c >= 0x0600 && c <= 0x06FF) k = 'ur';
    else if ((c >= 0x41 && c <= 0x5A) || (c >= 0x61 && c <= 0x7A)) k = 'en';
    if (k) counts[k] = (counts[k] || 0) + 1;
  }
  let best = book, bestN = 0, total = 0;
  for (const k in counts) { total += counts[k]; if (counts[k] > bestN) { best = k; bestN = counts[k]; } }
  let lang;
  if (!total || bestN / total < 0.6) lang = lastSentenceLang || book; // mixed line: keep running voice
  else if (best !== 'en') lang = (SCRIPT_FAMILY[best] || [best]).includes(book) ? book : best;
  else lang = (SCRIPT_FAMILY.en || []).includes(book) ? book : 'en';
  lastSentenceLang = lang;
  return lang;
}
async function prepareVoiceForBook() {
  if (!state.meta) return;
  const lang = langCode(state.meta.language);
  const myToken = ++VOICE_PREP.token;
  VOICE_PREP.lang = lang;
  VOICE_PREP.running = true;
  // v3.10.4: device voice only — ready instantly when the phone has
  // a voice for this language; honest guidance when it does not.
  warmVoiceForBook(); // v3.13.5: right voice warm at book open (online natural / offline Piper)
  if (deviceVoiceFor(lang)) {
    saveLangDlState(Object.assign({}, langDlState(), { [lang]: 'downloaded' }));
    VOICE_PREP.warmedChapters = new Set();
    for (let ci = 0; ci < state.chapters.length; ci++) VOICE_PREP.warmedChapters.add(ci);
    renderLangList(); updateCacheInfo();
    VOICE_PREP.running = false;
    return;
  }
  VOICE_PREP.running = false;
  toast('No ' + langDisplayName(lang) + ' voice on this phone yet. Phone Settings → Accessibility → Text-to-speech → install the ' + langDisplayName(lang) + ' voice once, then reopen the book.');
  return;
  // v3.4 (fix A): a new voice-prep run starts fresh — hide any bar left by
  // a previous run. The old bar's hide timeout is token-gated, so a new run
  // (new token) invalidates it and the old bar would stay stuck visible
  // even though this run shows no bar (cached chapter). The new run shows
  // the bar again itself if it actually has something to download.
  hideDlBar();
  try {
    if (lang === 'te' || lang === 'hi' || (lang === 'en' && settings.enVoice === 'google')) {
      // v3.3 (F32): Google voice for Telugu AND Hindi.
      // v3.4 (fix A): if the voice is already downloaded, warm the chapter
      // QUIETLY (no bar). The old code always passed showBar=true, so every
      // library re-open replayed "Downloading … 1/98" even though the audio
      // was already cached. A first download still shows the bar.
      const alreadyDl = langDlStatus(lang) === 'downloaded';
      VOICE_PREP.warmedChapters = new Set();
  const ok = await warmChapterAudio(state.currentChapter, myToken, !alreadyDl);
  if (ok) { VOICE_PREP.warmedChapters.add(state.currentChapter); updateCacheInfo(); }
      if (ok && myToken === VOICE_PREP.token) {
        // v3.3 (F36): audio that warmed is audio that is downloaded — mark
        // it, so the Languages panel tells the truth after a reload.
        const st = langDlState(); st[lang] = { downloaded: true, at: Date.now() }; saveLangDlState(st);
      }
      if (myToken !== VOICE_PREP.token) return;
      // v3.1: warm only the NEXT 2 chapters quietly (no top bar). Warming the
      // whole book in the background would saturate a slow connection (~0.3
      // KB/s) and starve the chapter the user is actually reading. Later
      // chapters warm on demand when the reader reaches them.
      // v3.9.0: scope follows the network. Good network: keep loading
      // chapter by chapter through the WHOLE book (outward from the
      // reader's chapter), so later chapters are instant. Slow
      // network: current chapter only. Mid: next two chapters.
      const scope = netParams().warmScope;
      const warmOrder = [];
      if (scope === 'book') {
        for (let c = state.currentChapter + 1; c < state.chapters.length; c++) warmOrder.push(c);
        for (let c = 0; c < state.currentChapter; c++) warmOrder.push(c);
      } else if (scope === 'near') {
        for (let c = state.currentChapter + 1; c < Math.min(state.chapters.length, state.currentChapter + 3); c++) warmOrder.push(c);
      }
      for (const c of warmOrder) {
        if (myToken !== VOICE_PREP.token || !state.meta) return;
        const okC = await warmChapterAudio(c, myToken, false).catch(() => false);
        if (okC) { VOICE_PREP.warmedChapters.add(c); updateCacheInfo(); }
        await sleep(50);
      }
    } else {
      // Kokoro model, once. v3.3 (F33 / one-time loading): a voice that is
      // already downloaded must NOT show a fresh download bar — just make
      // sure the worker is up, quietly. A downloaded voice stays downloaded
      // across reloads and across books in the same language.
      // v3.4 (fix a): do NOT trust the "downloaded" flag — verify the model
      // is actually in the transformers cache. A flag set by a sentence that
      // once played does not prove the model survived a reload; if the cache
      // is empty the voice must download again (honest bar), not fail
      // silently on Play. This was the v3.3 English-reload failure: the flag
      // said downloaded, the cache was empty, the quiet worker re-check
      // failed silently, and Play then died with "Kokoro voice could not
      // load".
      let already = langDlStatus(lang) === 'downloaded';
      {
        const cached = await kokoroModelCached().catch(() => false);
        if (already && !cached) {
          already = false;
          // the flag lied — clear it so the panel and the next check tell
          // the truth, and the voice downloads for real this time.
          const st0 = langDlState(); delete st0[lang]; saveLangDlState(st0);
          renderLangList();
          toast('The browser cleared the saved voice — downloading it once more.');
        } else if (!already && cached) {
          // v3.9.6: model is on the device — heal the flag so no book
          // ever shows a download for a voice that is already here.
          already = true;
          const st1 = langDlState(); st1[lang] = { downloaded: true, at: Date.now() }; saveLangDlState(st1);
          renderLangList();
        }
      }
      if (!already && !netOnline()) {
        // v3.8.1: no connection, no download — say so at once instead of
        // a 0% bar that never moves. Reading works offline meanwhile.
        setDlMessage('Network unavailable — connect once to download the English voice. Reading works offline.');
        setTimeout(() => { if (myToken === VOICE_PREP.token) hideDlBar(); }, 4000);
        armNetResume();
        return;
      }
      if (!already) setDlProgress('Downloading ' + langDisplayName(lang) + ' voice', 0, 100, true); // v3.6.5: genuine new download — reset the monotonic baseline
      try {
        // v3.6.3 (F67): a model that is already cached loads WITHOUT a
        // download bar — the worker reloads it from cache into memory on
        // every page load, and transformers.js reports progress even for
        // cache hits, so the bar used to restart at 2% on every load and
        // read as a fresh 92 MB download. Suppress the bar for this
        // cache-hit load only; a real download (already === false) still
        // shows it. The finally below always clears the flag.
        if (already) kokoroSilentLoad = true;
        try {
          await withTimeout(ensureKokoroWorker(), KOKORO_LOAD_TIMEOUT_MS, 'load Kokoro voice');
        } finally { kokoroSilentLoad = false; }
        // v3.5 (F57): warm the first inference now that the worker is up,
        // so the first Play is prompt. Fire-and-forget — it must not delay
        // the download bar / status flow below. (If app-load warm-up already
        // ran, this is a no-op.)
        warmUpKokoro().catch(() => {});
        if (already) warmEnglishBook(myToken).catch(() => {});
        if (myToken !== VOICE_PREP.token) return;
        // v3.4 (fix a): verify the model is actually persisted now. If the
        // transformers cache does not hold it, pre-cache it explicitly so
        // a reload finds it.
        // v3.6.3 (F65): never mark "ready" on a precache ATTEMPT — only on
        // proof. The v3.6.2 code ignored precacheKokoroModel()'s return
        // value, so "English voice ready" was stamped even when the model
        // was never actually persisted, and the first Play then failed.
        // Also pre-cache the voice file (downloadLanguage does; this path
        // never did) — the first synth needs voices/af_bella.bin too.
        if (!already) setDlMessage('Saving English voice for offline…');
        let persisted = await kokoroModelCached().catch(() => false);
        if (!persisted) {
          const precached = await precacheKokoroModel((done, total) => setDlProgress('Downloading ' + langDisplayName(lang) + ' voice', done, total), (loaded, total) => setDlProgress('Downloading English voice — ' + (loaded / 1048576).toFixed(0) + ' MB of ' + (total / 1048576).toFixed(0) + ' MB', loaded, total)).catch(() => false);
          persisted = !!precached && await kokoroModelCached().catch(() => false);
        }
        await precacheKokoroVoice(neuralVoiceFor(lang)).catch(() => {});
        // v3.9.5: one real synthesis during setup forces the whole
        // runtime (ONNX WASM binaries) into cache — offline Play then
        // needs zero network. Failure here is reported, not hidden.
        if (persisted && !already) {
          try { await synthesizeKokoro('Ready.', neuralVoiceFor(lang), 1, null, false); }
          catch (eS) { persisted = false; }
        }
        if (!already) {
          if (persisted) {
            const st = langDlState(); st[lang] = { downloaded: true, at: Date.now() }; saveLangDlState(st);
            // v3.9.2: English synth is on-device — every chapter is
            // voice-ready once the engine is. Say so in the drawer.
            VOICE_PREP.warmedChapters = new Set(); updateCacheInfo();
            warmEnglishBook(myToken).catch(() => {});
            setDlMessage(langDisplayName(lang) + ' voice ready');
            setTimeout(() => { if (myToken === VOICE_PREP.token) hideDlBar(); }, 1200);
          } else {
            setDlMessage(langDisplayName(lang) + ' voice could not be saved for offline — Play will try again');
            setTimeout(() => { if (myToken === VOICE_PREP.token) hideDlBar(); }, 4000);
          }
        }
      } catch (e) {
        // worker failed — the main-thread load is the fallback; it shows its
        // own status. Never a silent failure, never a device voice.
        // v3.3 (F33 / E10): but ONLY when the voice is not already
        // downloaded. A downloaded voice must never pop a fresh download
        // bar on a quiet worker re-check — the bar is for downloads, and
        // this voice is already downloaded. Playback surfaces its own
        // error if the voice genuinely cannot synthesise.
        if (myToken !== VOICE_PREP.token) return;
        if (!already) {
          setDlMessage('Kokoro voice needs one download — connect to the internet once');
          setTimeout(() => { if (myToken === VOICE_PREP.token) hideDlBar(); }, 4000);
        }
      }
    }
  } finally {
    if (myToken === VOICE_PREP.token) VOICE_PREP.running = false;
  }
}
/* Buffer one chapter's Google audio ahead. `showBar` draws the top progress
   bar; the quiet path (later chapters) only buffers. Returns when the chapter
   is fully buffered (or the job was cancelled / failed). A failed sentence
   is retried once after a short backoff; if it still fails the chapter keeps
   going — one bad line never blocks the rest. */
async function warmChapterAudio(chIdx, token, showBar) {
  // v3.3 (F32): Google voice covers Telugu AND Hindi now (Kokoro cannot do
  // Hindi). The chapter audio is warmed the same way for both languages.
  const lang = state.meta ? langCode(state.meta.language) : '';
  if (!state.meta || (lang !== 'te' && lang !== 'hi')) return;
  const rec = await loadChapterText(chIdx).catch(() => null);
  if (!rec || token !== VOICE_PREP.token) return;
  const mood = moodOfChapter(state.chapters[chIdx]);
  // v3.4 (fix d): the bar total must match the playback counter. The
  // counter counts every sentence in parasToSentences — including image
  // entries, which the narration steps past (no audio to download). The bar
  // used to count only audio sentences (98) while the counter said 101.
  // Images are ready at once (they are in the book file), so the bar counts
  // them as ready from the start and the total is the same count the
  // counter shows. The warming loop still only downloads AUDIO sentences.
  const allSentences = parasToSentences(rec.paras, mood);
  const sentences = allSentences.filter(s => s.text && !s.image);
  const total = allSentences.length;
  const imageCount = total - sentences.length;
  if (!sentences.length) return true; // nothing to download (images only)
  const label = 'Downloading ' + langDisplayName(lang) + ' voice — Chapter ' + (chIdx + 1);
  // v3.4 (fix A): check the Service Worker cache FIRST. A sentence whose
  // audio is already cached is already downloaded — it counts as ready at
  // once and is never re-fetched. Only sentences that actually need a
  // network fetch are prepared (and counted). If EVERYTHING is already
  // cached, there is nothing to download — return at once with NO bar.
  // (The audio plays on demand from the SW cache, so the in-memory pool
  // does not need pre-buffering for cached sentences.) This is what makes
  // a library re-open load instantly instead of replaying
  // "Downloading … 1/98" from 0.
  // v3.8.1: warm the cache playback will actually use. Playback tries
  // Edge first, so warming fills the Edge cache (at each sentence's
  // play-time tempo, so the cache key matches) and falls back to the
  // Google SW cache when Edge is down. A sentence counts ready when
  // EITHER cache holds it. Order: outward from the reader's position.
  // Phase A warms the first 12 needed sentences with the bar, then the
  // bar says ready and the rest loads quietly in the background —
  // chapter by chapter, never one long blocking "Preparing…".
  const rateFor = (sn) => clamp(state.speed, 0.4, 2.5); // v3.14.3: no genre/mood stacking on engine baseline lifts
  const cachedFlags = await Promise.all(sentences.map(async (sn) => {
    const clean = sanitizeForSpeech(sn.text, lang);
    if (!hasSpeakable(clean)) return true;
    const rp = Math.max(-50, Math.min(100, Math.round((clamp(rateFor(sn) * edgeBaseLift(lang), 0.5, 2.4) - 1) * 100)));
    let edgeOk = true;
    for (const c of chunkForSpeech(clean, EDGE_CHUNK_CHARS)) {
      if (!(await edgeCacheGet(c, edgeVoiceFor(lang), rp))) { edgeOk = false; break; }
    }
    if (edgeOk) return true;
    for (const c of chunkForSpeech(clean, GT_CHUNK_CHARS)) {
      if (!(await gtAudioInSwCache(c, lang))) return false;
    }
    return true;
  }));
  if (token !== VOICE_PREP.token || !state.meta) return;
  const missingAll = sentences.map((_, i) => i).filter(i => !cachedFlags[i]);
  let ready = imageCount + (sentences.length - missingAll.length);
  let audioReady = sentences.length - missingAll.length;
  if (!missingAll.length) return true;
  if (!netOnline()) {
    if (showBar) {
      setDlMessage('Network unavailable — reading works offline. Connect to load the ' + langDisplayName(lang) + ' voice.', (ready / total) * 100);
      setTimeout(() => { if (token === VOICE_PREP.token) hideDlBar(); }, 4000);
    }
    armNetResume();
    return false;
  }
  let startIdx = 0;
  if (chIdx === state.currentChapter) {
    let audioSeen = 0;
    for (let k = 0; k < allSentences.length && k < state.sentenceIndex; k++) {
      if (allSentences[k].text && !allSentences[k].image) audioSeen++;
    }
    startIdx = audioSeen;
  }
  const ordered = missingAll.slice().sort((a, b) => (Math.abs(a - startIdx) - Math.abs(b - startIdx)) || (a - b));
  const failedSet = new Set();
  let consecFail = 0;
  const warmSentence = async (i) => {
    const tWarm0 = performance.now();
    const doneWarm = (v) => { netNoteLatency(performance.now() - tWarm0); return v; };
    const sn = sentences[i];
    const clean = sanitizeForSpeech(sn.text, lang);
    if (!hasSpeakable(clean)) return true;
    if (Date.now() >= edgeDownUntil) {
      try {
        await synthesizeEdgeSentence(clean, lang, { rate: rateFor(sn), cancelled: () => token !== VOICE_PREP.token });
        return doneWarm(true);
      } catch (e) {
        if (token !== VOICE_PREP.token) return false;
        edgeDownUntil = Date.now() + 5 * 60 * 1000;
      }
    }
    const chunks = chunkForSpeech(clean, GT_CHUNK_CHARS);
    for (let ci = 0; ci < chunks.length; ci++) {
      if (token !== VOICE_PREP.token) return false;
      const key = state.meta.id + '::' + chIdx + '::' + i + '::c' + ci;
      let got = await gtPrepare(key, chunks[ci], lang);
      if (!got && GT_LAST_FAIL !== 'timeout') {
        await sleep(1500);
        if (token !== VOICE_PREP.token) return false;
        got = await gtPrepare(key, chunks[ci], lang);
      }
      if (!got) return doneWarm(false);
      await sleep(Math.floor(GT_MIN_GAP_MS / 3));
    }
    return doneWarm(true);
  };
  const runWorkers = async (list, showProgress) => {
    let cursor = 0;
    const worker = async (wid) => {
      await sleep(wid * 120);
      while (cursor < list.length) {
        if (token !== VOICE_PREP.token || !state.meta) return;
        if (consecFail >= 3) return;
        const i = list[cursor++];
        const ok = await warmSentence(i);
        if (ok) { ready++; audioReady++; consecFail = 0; failedSet.delete(i); }
        else { failedSet.add(i); consecFail++; }
        if (showProgress) setDlProgress(label, ready, total);
        await sleep(0);
      }
    };
    const nWorkers = Math.max(1, Math.min(6, netParams().workers));
    await Promise.all(Array.from({ length: nWorkers }, (_, i) => worker(i)));
  };
  // v3.9.0: page-at-a-time readiness — phase A covers the CURRENT
  // PAGE's sentences first (user: a page at a time is fine, line-by-
  // line waiting is not), then the rest streams in parallel behind it.
  let phaseA = 12;
  if (chIdx === state.currentChapter && state.pages && state.pages[state.currentPage]) {
    const pageParas = new Set(state.pages[state.currentPage].map(n => Number(n.dataset && n.dataset.para)));
    const onPage = ordered.filter(i => pageParas.has(sentences[i].paraIdx)).length;
    if (onPage > 0) phaseA = Math.max(6, Math.min(24, onPage));
  }
  if (showBar) setDlProgress(label, ready, total);
  await runWorkers(ordered.slice(0, phaseA), showBar);
  if (token !== VOICE_PREP.token || !state.meta) return;
  const rest = ordered.slice(phaseA);
  if (rest.length && consecFail < 3) {
    if (showBar) {
      setDlMessage(langDisplayName(lang) + ' voice ready — rest of the chapter loading in the background.', (ready / total) * 100);
      setTimeout(() => { if (token === VOICE_PREP.token) hideDlBar(); }, 1500);
    }
    await runWorkers(rest, false);
    if (token !== VOICE_PREP.token || !state.meta) return;
  }
  // one quiet retry for what failed, only when some audio did buffer
  // (a slow/flaky link); nothing buffered means the link is down.
  if (failedSet.size && audioReady > 0 && netOnline() && token === VOICE_PREP.token) {
    await sleep(4000);
    if (token !== VOICE_PREP.token) return;
    consecFail = 0;
    await runWorkers(Array.from(failedSet), false);
    if (token !== VOICE_PREP.token || !state.meta) return;
  }
  const failed = Array.from(failedSet);
  if (!showBar) return failed.length === 0;
  if (!failed.length) {
    setDlMessage(langDisplayName(lang) + ' voice ready — Chapter ' + (chIdx + 1));
    setTimeout(() => { if (token === VOICE_PREP.token) hideDlBar(); }, 1200);
  } else if (!netOnline() || audioReady === 0) {
    setDlMessage('Network unavailable — ' + ready + ' of ' + total + ' ready. The voice will load when the connection returns.', (ready / total) * 100);
    armNetResume();
    setTimeout(() => { if (token === VOICE_PREP.token) hideDlBar(); }, 5000);
  } else {
    setDlMessage(langDisplayName(lang) + ' voice: ' + ready + ' of ' + total + ' downloaded — connection is slow. The rest will download when you listen.', (ready / total) * 100);
  }
  return failed.length === 0;
}

/* ---------------- Languages download section (v3) ---------------- */
/* A Languages section manages OFFLINE voice downloads only. It is NOT a
   language picker — reading language stays auto-detected from the book.
   Telugu/Hindi/English each show Downloaded / Not downloaded / Downloading
   with %, plus a Download button (and Remove once downloaded). */
const LANG_DL_KEY = 'epubreader.langdl.v1';
function langDlState() {
  try { return JSON.parse(localStorage.getItem(LANG_DL_KEY) || '{}'); } catch (e) { return {}; }
}
function saveLangDlState(s) { try { localStorage.setItem(LANG_DL_KEY, JSON.stringify(s)); } catch (e) {} }
function langDlStatus(code) {
  const s = langDlState();
  // v3.3 (F32): Telugu AND Hindi are Google voices — "downloaded" when the
  // flag was set by a successful warm/download.
  if (code === 'te' || code === 'hi') {
    return s[code] && s[code].downloaded ? 'downloaded' : 'not';
  }
  if (NEURAL.kokoro) return 'downloaded';
  return (s[code] && s[code].downloaded) ? 'downloaded' : 'not';
}
// v3.4 (fix c/G): the flag alone is NOT proof the voice is usable — a
// reload or a cache clear can empty the real cache while the flag still
// says "downloaded". The panel must verify against the actual cache.
// English: the model file must be in the transformers Cache API cache
// (or the worker is loaded in memory right now). Telugu/Hindi: at least
// one audio entry for that language must be in the Google TTS
// service-worker cache (the URL carries tl=te / tl=hi). If the real cache
// is empty, the stale flag is cleared and the panel shows Not downloaded.
async function googleVoiceCached(lang) {
  try {
    if (!window.caches) return false;
    const names = await caches.keys();
    for (const n of names) {
      if (n.indexOf('gtts') !== 0) continue;
      const c = await caches.open(n);
      const keys = await c.keys();
      for (const req of keys) {
        if (req.url.indexOf('tl=' + lang) >= 0) return true;
      }
    }
    return false;
  } catch (e) { return false; }
}
async function verifyLangStatus(code) {
  const flag = langDlStatus(code) === 'downloaded';
  let real = false;
  if (code === 'en') {
    real = !!NEURAL.kokoro || (await kokoroModelCached().catch(() => false));
  } else {
    real = await googleVoiceCached(code).catch(() => false);
  }
  if (flag && !real) {
    const s = langDlState(); delete s[code]; saveLangDlState(s);
  }
  return real ? 'downloaded' : 'not';
}
// v3.3 (F33): kokoro-js loads voice files from the Cache API cache named
// 'kokoro-voices', keyed by the full HuggingFace URL. Pre-cache the voice
// file there so it persists across reloads and the first synth never needs
// the network. Best-effort: a failure here does not fail the download —
// kokoro-js fetches the voice on demand if the cache misses.
const KOKORO_VOICE_URL = id => 'https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/main/voices/' + id + '.bin';
async function precacheKokoroVoice(voiceId) {
  try {
    if (!window.caches) return false;
    const cache = await caches.open('kokoro-voices');
    const url = KOKORO_VOICE_URL(voiceId);
    if (await cache.match(url)) return true;
    const res = await fetch(url);
    if (!res || !res.ok) return false;
    await cache.put(url, res.clone());
    return true;
  } catch (e) { console.warn('Kokoro voice pre-cache failed:', e); return false; }
}
// v3.4 (fix a — Kokoro after reload): the localStorage "downloaded" flag is
// NOT proof the model survived a reload — it only proves a sentence once
// played. The proof is the model file in the transformers Cache API cache.
// A flag that says "downloaded" while the cache is empty is a lie: it makes
// prepareVoiceForBook skip the download, and Play then fails after reload.
// These are the exact model files kokoro-js/transformers.js loads for the
// q8 Kokoro model (verified against the Hugging Face file list 2026-11-28:
// onnx/model_quantized.onnx is 92,361,116 bytes; the voice file is
// voices/af_bella.bin, 522,240 bytes). The cache key transformers.js uses
// is the full resolve URL, so the check below uses the same URL.
const KOKORO_MODEL_BASE = 'https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/main/';
const KOKORO_MODEL_FILES = ['config.json', 'tokenizer.json', 'tokenizer_config.json', 'onnx/model_q4.onnx'];
const KOKORO_MODEL_MAIN = KOKORO_MODEL_BASE + 'onnx/model_q4.onnx';
const KOKORO_MODEL_Q8 = KOKORO_MODEL_BASE + 'onnx/model_quantized.onnx';
// v3.9.5: use whichever model is already downloaded — Play must never
// trigger a surprise second model download.
async function kokoroPreferredDtype() {
  try {
    if (!window.caches) return 'q4';
    const cache = await caches.open('transformers-cache');
    if (await cache.match(KOKORO_MODEL_MAIN)) return 'q4';
    if (await cache.match(KOKORO_MODEL_Q8)) return 'q8';
  } catch (e) {}
  return 'q4';
}
// True only if the Kokoro model file is actually in the transformers Cache
// API cache, so a reload can load it without the network.
async function kokoroModelCached() {
  try {
    if (!window.caches) return false;
    const cache = await caches.open('transformers-cache');
    const hit = await cache.match(KOKORO_MODEL_MAIN);
    if (hit) return true;
    if (await cache.match(KOKORO_MODEL_Q8)) return true;
    // v3.9.6: URL spellings can differ (redirects) — accept any model
    // file key actually present in the cache.
    const keys = await cache.keys();
    return keys.some(k => k.url.indexOf('model_q4.onnx') >= 0 || k.url.indexOf('model_quantized.onnx') >= 0);
  } catch (e) { return false; }
}
// True only if the Kokoro voice file is in the kokoro-voices cache.
async function kokoroVoiceCached(voice) {
  try {
    if (!window.caches) return false;
    const cache = await caches.open('kokoro-voices');
    const hit = await cache.match(KOKORO_VOICE_URL(voice || 'af_bella'));
    return !!hit;
  } catch (e) { return false; }
}
// v3.4 (fix a): guarantee the model survives a reload. transformers.js
// caches the model in 'transformers-cache' when it downloads it, but if
// that cache is empty (cleared, evicted, or the load took another path) the
// model must be put there explicitly — otherwise a reload re-downloads
// 92 MB or fails outright. Only fetches files that are not already cached.
// (Hugging Face serves these with CORS headers — transformers.js reads the
// same URLs with fetch — so a page fetch works here too.)
async function precacheKokoroModel(onProgress, onBytes) {
  try {
    if (!window.caches) return false;
    const cache = await caches.open('transformers-cache');
    let done = 0;
    for (const f of KOKORO_MODEL_FILES) {
      const url = KOKORO_MODEL_BASE + f;
      if (await cache.match(url)) { done++; if (onProgress) onProgress(done, KOKORO_MODEL_FILES.length); continue; }
      const res = await fetch(url);
      if (!res || !res.ok) return false;
      // v3.9.1: stream the big model file with real MB progress.
      const totalBytes = Number(res.headers.get('content-length') || 0);
      if (onBytes && totalBytes > 5000000 && res.body && res.body.getReader) {
        const reader = res.body.getReader();
        const chunks = []; let loaded = 0;
        for (;;) {
          const part = await reader.read();
          if (part.done) break;
          chunks.push(part.value); loaded += part.value.length;
          onBytes(loaded, totalBytes);
        }
        await cache.put(url, new Response(new Blob(chunks), { headers: { 'Content-Type': res.headers.get('content-type') || 'application/octet-stream' } }));
      } else {
        await cache.put(url, res.clone());
      }
      done++;
      // v3.6.3 (F66): the precache phase used to run with NO progress
      // reporting at all — the bar froze at 0/100 for the whole 25–43 s
      // while these files fetched. Report per-file completion so the same
      // bar keeps moving.
      if (onProgress) onProgress(done, KOKORO_MODEL_FILES.length);
    }
    return true;
  } catch (e) { console.warn('Kokoro model pre-cache failed:', e); return false; }
}
async function downloadLanguage(code) {
  // v3.10.6: device voice only — nothing downloads any more.
  toast('Voices come from your phone now — nothing to download. Phone Settings → Accessibility → Text-to-speech to add a language voice.');
  renderLangList();
  return;
  const s = langDlState();
  // v3.3 (F32): Google voices — Telugu AND Hindi. Pre-buffer the current
  // book's audio (or the first chapter if no book). Progress shows on the
  // top bar; the Service Worker also caches it.
  if (code === 'te' || code === 'hi') {
    if (!state.meta) { toast('Open a book first — ' + langDisplayName(code) + ' downloads with the book'); return; }
    if (langCode(state.meta.language) !== code) { toast('Open a ' + langDisplayName(code) + ' book first — the voice downloads with its book'); return; }
    setDlProgress('Downloading ' + langDisplayName(code) + ' voice', 0, 100, true); // v3.6.5: genuine new download — reset the monotonic baseline
    const token = ++VOICE_PREP.token;
    const ok = await warmChapterAudio(state.currentChapter, token, true).catch(() => false);
    if (ok) {
      const st = langDlState(); st[code] = { downloaded: true, at: Date.now() }; saveLangDlState(st);
      toast(langDisplayName(code) + ' voice downloaded for offline');
    } else {
      toast(langDisplayName(code) + ' download did not finish — check your connection and try again');
    }
    renderLangList();
    return;
  }
  // Kokoro (English only since v3.3 — Hindi uses Google): download + cache the model once.
  setDlProgress('Downloading ' + langDisplayName(code) + ' voice', 0, 100, true); // v3.6.5: genuine new download — reset the monotonic baseline
  try {
    await withTimeout(ensureKokoroWorker(), KOKORO_LOAD_TIMEOUT_MS, 'load Kokoro voice');
    await precacheKokoroVoice(neuralVoiceFor(code));
    // v3.4 (fix a): verify the model is actually persisted in the
    // transformers cache; if it is not, pre-cache it explicitly so a reload
    // finds it. Only then is "downloaded" true.
    if (!(await kokoroModelCached().catch(() => false))) { await precacheKokoroModel().catch(() => false); }
    const st = langDlState(); st[code] = { downloaded: true, at: Date.now() }; saveLangDlState(st);
    setDlMessage(langDisplayName(code) + ' voice downloaded');
    setTimeout(hideDlBar, 1200);
    toast(langDisplayName(code) + ' voice downloaded for offline');
  } catch (e) {
    setDlMessage('Download failed — connect to the internet and try again');
    setTimeout(hideDlBar, 3000);
    toast('Download failed — check your connection and try again');
  }
  renderLangList();
}
// v3.6.2 (F60 — "Remove lies"): Remove must actually remove the model,
// not just the flag. Delete every Kokoro file from the transformers cache
// (by URL prefix, so any extra file transformers.js cached goes too) and
// every voice bin from the kokoro-voices cache, then reset the worker +
// in-memory model so a later download starts fresh. The old code only
// deleted the localStorage flag — the 92 MB model stayed cached, so the
// panel still said "✓ Downloaded" after a reload and Storage stayed put.
async function removeKokoroModel() {
  try {
    if (window.caches) {
      const tc = await caches.open('transformers-cache');
      const keys = await tc.keys();
      for (const req of keys) {
        const url = req.url || '';
        if (url.indexOf(KOKORO_MODEL_BASE) === 0) await tc.delete(req);
      }
      const vc = await caches.open('kokoro-voices');
      const vkeys = await vc.keys();
      for (const req of vkeys) {
        const url = req.url || '';
        if (url.indexOf(KOKORO_MODEL_BASE) === 0) await vc.delete(req);
      }
    }
  } catch (e) { console.warn('Kokoro model removal failed:', e); }
  kokoroWorkerReset();
  // v3.6.3 (F65): Remove must leave NO stale Kokoro state. The reset above
  // clears the ready-promise; also clear the crashed-worker flag, or a
  // worker that once crashed (w.onerror -> kokoroWorkerFail) can never
  // restart after an explicit Remove (kokoroWorkerStart refuses when the
  // flag is set) and English stays dead until a reload.
  NEURAL.kokoroWorkerReady = null;
  NEURAL.kokoroWorkerFailed = false;
  NEURAL.kokoro = null;
  NEURAL.kokoroLoading = null;
  NEURAL.kokoroWarmed = false;
  kokoroWarmupPromise = null;
}
async function removeLanguage(code) {
  const s = langDlState();
  if (code === 'te') {
    // clear the Service Worker TTS cache + the in-memory pool
    try {
      if (navigator.serviceWorker && navigator.serviceWorker.controller) {
        navigator.serviceWorker.controller.postMessage({ type: 'clear-tts' });
      }
      if (window.caches) { const names = await caches.keys(); for (const n of names) { if (n.indexOf('gtts') === 0) await caches.delete(n); } }
    } catch (e) {}
    gtReleaseAll();
    delete s.te;
    saveLangDlState(s);
    toast('Telugu offline voice removed');
  } else if (code === 'hi') {
    // v3.3 (F32): Hindi is a Google voice now. Only the flag is removed —
    // the shared Google audio cache is left alone so Telugu audio survives.
    delete s.hi;
    saveLangDlState(s);
    toast('Hindi offline voice removed');
  } else if (code === 'en') {
    // v3.6.2 (F60): delete the model + voice files, reset the worker, then
    // VERIFY before claiming success. A removal that silently leaves the
    // model behind is the lie the user caught (panel still "✓ Downloaded",
    // Storage unchanged after a reload).
    await removeKokoroModel();
    delete s.en;
    saveLangDlState(s);
    const stillThere = await kokoroModelCached().catch(() => false);
    if (stillThere) {
      toast('English voice removal did not complete — try again');
    } else {
      toast('English offline voice removed');
    }
  } else {
    delete s[code];
    saveLangDlState(s);
    toast(langDisplayName(code) + ' offline voice removed');
  }
  renderLangList();
}
// v3.4 (fix c/G): the panel shows the REAL status — verified against the
// cache, not the flag. The flag can lie (a reload/eviction can empty the
// cache while the flag still says "downloaded"), so each row is checked
// against the actual cache before it is shown as Downloaded.
async function renderLangList() {
  const list = $('#langList');
  if (!list) return;
  list.innerHTML = '';
  refreshDeviceVoices();
  const langs = [['te', 'Telugu'], ['hi', 'Hindi'], ['en', 'English']];
  langs.forEach(([code, name]) => {
    const row = el('div', 'lang-row');
    const info = el('div', 'lang-info');
    info.appendChild(el('div', 'lang-name', name));
    const v = deviceVoiceFor(code);
    info.appendChild(el('div', 'lang-desc', v ? ('Phone voice: ' + v.name + (v.localService ? ' · works offline' : '')) : 'No voice on this phone yet — Phone Settings → Accessibility → Text-to-speech → install once'));
    info.appendChild(el('div', 'lang-status', v ? '✓ Ready' : 'Not installed'));
    row.appendChild(info);
    list.appendChild(row);
  });
}

/* ---------------- rendering ---------------- */
function renderChapter() {
  const content = $('#pageContent');
  content.innerHTML = '';
  content.classList.remove('two-col');
  const ch = state.chapters[state.currentChapter];
  const firstIsTitle = state.paragraphs.length && ['h1','h2','h3'].indexOf(state.paragraphs[0].kind) >= 0 && state.paragraphs[0].text.replace(/\s+/g, ' ').trim() === (ch ? ch.title : '').replace(/\s+/g, ' ').trim();
  // v3.2: the title h1 is kept OUT of the page-node list — it is only used
  // to measure page 0. The page nodes are every other child (paragraphs
  // AND figures, so images show in horizontal mode too).
  state.measureH1 = null;
  if (!firstIsTitle) {
    state.measureH1 = el('h1', null, ch ? ch.title : '');
    content.appendChild(state.measureH1);
  }
  state.paragraphs.forEach((p, pi) => {
    if (p.kind === 'img') {
      const fig = el('div');
      if (p.blobUrl && p.blobUrl.indexOf('blob:') === 0) {
        const img = el('img'); img.src = p.blobUrl; img.alt = p.alt || 'Figure'; fig.appendChild(img);
      } else {
        fig.appendChild(el('div', 'img-note', '[image]'));
      }
      content.appendChild(fig);
      return;
    }
    const tag = (p.kind === 'h1' || p.kind === 'h2' || p.kind === 'h3') ? p.kind : (p.kind === 'blockquote' ? 'blockquote' : (p.kind === 'li' ? 'li' : 'p'));
    const node = el(tag, null, null);
    node.innerHTML = esc(p.text);
    node.dataset.para = pi;
    content.appendChild(node);
  });
  // v3.2: the chapter's display nodes in reading order. paginate() re-attaches
  // ALL of them before measuring — after showPage runs, nodes live only on
  // the displayed page(s), and repaginating from that visible subset would
  // silently drop the rest of the chapter.
  state.pageNodes = Array.from(content.children).filter(n => n !== state.measureH1);
  invalidatePageTotal();
  paginate();
  updatePageFooter();
  scheduleSettle();
  content.querySelectorAll('img').forEach(img => {
    if (!img.complete) img.addEventListener('load', scheduleSettle, { once: true });
  });
  updateChapterList();
}
function paraElements() {
  // v3.2: paragraphs live on BOTH page panels in two-page mode.
  const out = [];
  ['#pageContent', '#pageContent2'].forEach(sel => {
    const c = document.querySelector(sel);
    if (c) Array.from(c.children).forEach(n => { if (n.dataset && n.dataset.para != null) out.push(n); });
  });
  return out;
}
/* v3.2 — how many pages are shown at once. Mobile (narrow) is ALWAYS one
   page (locked layout rule); laptop/tablet show one or two by the user's
   "Two-page spread" setting. */
function perView() {
  // v3.8.2 device auto-adapt: two-page spreads only where they fit —
  // laptops/desktops, and tablets in landscape. A portrait tablet
  // (768x1024) gets one comfortable page, never two cramped ones;
  // phones always single-page. Rotation re-paginates via the resize
  // observer, so the layout follows the device automatically.
  if (settings.twoPage === false) return 1;
  if (deviceClass() === 'phone') return 1; // v3.9.5: phones always one page
  const w = window.innerWidth, h = window.innerHeight;
  return (w >= 1024 || (w >= 820 && w > h)) ? 2 : 1;
}
function pageStep() { return perView(); }
/* v3.3 (item 6 — a REAL book page): the page must hold a real book page's
   aspect ratio (~1:1.5 width:height, like a 5.5x8.5in paperback, kept
   1:1.45–1:1.6) and sit centred in the flip-wrap with desk showing around
   it. The old CSS stretched the page to the full wrap height at a capped
   width, so the ratio drifted with the viewport (1:1.28 on a 360px phone,
   ~1:1.04 on a laptop) — a stretched container, not a book page. Sizing is
   computed from the wrap rect here (paginate calls this before measuring),
   so the ratio is exact and measurable. */
const PAGE_RATIO = 1.5; // height = width * 1.5 (paperback 5.5x8.5in)
/* v3.9.5: true device adaptation. A phone in "Desktop site" mode
   reports a ~980px layout viewport, so width breakpoints alone gave
   it the tablet/desktop UI (user screenshots 2026-12-20: all header
   buttons, 2-column library, stretched page). Classify by the
   PHYSICAL screen (screen.width ignores desktop-mode zoom), tag the
   body, and compensate the layout zoom so CSS pixels match the real
   device width — then every existing breakpoint behaves. */
function applyDeviceClass() {
  try {
    const sw = Math.min(screen.width || window.innerWidth, screen.height || window.innerHeight);
    const coarse = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
    let cls = sw <= 600 ? 'phone' : (sw <= 1100 ? 'tablet' : 'desktop');
    if (!coarse && window.innerWidth >= 1025) cls = 'desktop';
    document.body.classList.remove('dev-phone', 'dev-tablet', 'dev-desktop');
    document.body.classList.add('dev-' + cls);
    /* v3.14.9: installed PWA behaves like an app, browser tab like web */
    const standalone = (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || window.navigator.standalone === true;
    document.body.classList.toggle('pwa-standalone', !!standalone);
    document.body.classList.toggle('web-browser', !standalone);
    const ratio = window.innerWidth / Math.max(1, sw);
    if (coarse && ratio > 1.25) {
      /* v3.14.8 (user phone screenshot): zoom compensation was INVERTED.
         Desktop-site gives a 980px layout on a ~412px phone; zooming
         OUT (1/ratio=0.42) shrank the whole app into the top ~40% with
         a huge empty bottom. Zoom IN by ratio so effective CSS width
         = physical width (980/2.38=412) and breakpoints/text/carousel
         behave like a real phone. */
      const z = Math.min(ratio, 3.5);
      document.documentElement.style.zoom = String(z);
      document.documentElement.style.setProperty('--app-zoom', String(z));
    } else {
      document.documentElement.style.zoom = '';
      document.documentElement.style.setProperty('--app-zoom', '1');
    }
    return cls;
  } catch (e) { return 'desktop'; }
}
function deviceClass() {
  if (document.body.classList.contains('dev-phone')) return 'phone';
  if (document.body.classList.contains('dev-tablet')) return 'tablet';
  return 'desktop';
}
function applyPageLayout() {
  const wrap = $('#flipWrap');
  if (!wrap) return;
  // v3.8.5: a one-page chapter in two-page mode gets single-page
  // sizing — otherwise it sits at half-spread width on a wide desk.
  const two = perView() === 2 && !(state.pages && state.pages.length <= 1 && state.pagesChapter === state.currentChapter);
  wrap.classList.toggle('two-page', two);
  const wrapW = wrap.clientWidth, wrapH = wrap.clientHeight;
  if (wrapW < 100 || wrapH < 100) return; // hidden (home screen) — CSS defaults stand until the reader shows
  const gap = 24; // spine gap between the two pages
  /* v3.10.24 (user, 2026-12-24): immersive text sits LOW, over the
     blurred/faded part of the cover — top ~30% stays clear cover. */
  const immersive = document.querySelector('#reader.immersive') && perView() === 1;
  const availH = immersive ? Math.round(wrapH * 0.68) : wrapH - 24;
  const availW = two ? (wrapW - 24 - gap) / 2 : wrapW - 24;
  // v3.8.4 (user screenshot, 2026-12-20): a strict 1:1.5 page floats
  // small on tall phones — most of the screen was empty desk. The page
  // now fills the available space with the ratio kept in a book-like
  // band (1:1.3 to 1:1.9): tall screens get a taller page, wide short
  // screens keep a paperback shape. Still one whole page per window,
  // never scroll, paper edges and shadow unchanged.
  // v3.9.5: book proportions (user: a real book page ~1:1.5, not a
  // stretched sheet). Band 1.35-1.6; the page centers on the desk.
  let w = availW;
  let h = Math.min(availH, w * 1.6);
  // v3.14.3: laptop page held too little text — ratio band forced a
  // narrow page on wide short screens. Desktop fills the desk wider.
  const minRatio = deviceClass() === 'desktop' ? (two ? 1.12 : 1.22) : 1.35;
  if (h / w < minRatio) w = h / minRatio;
  w = Math.max(120, w); h = Math.max(180, h);
  const top = immersive ? Math.round(wrapH * 0.30) : Math.max(0, (wrapH - h) / 2);
  const left0 = two ? (wrapW - (2 * w + gap)) / 2 : (wrapW - w) / 2;
  const cur = $('#pageCurrent'), nxt = $('#pageNext');
  if (cur) {
    cur.style.width = w + 'px'; cur.style.height = h + 'px';
    cur.style.top = top + 'px'; cur.style.left = left0 + 'px';
    cur.style.right = 'auto'; cur.style.transform = 'none';
  }
  if (nxt) {
    nxt.style.width = w + 'px'; nxt.style.height = h + 'px';
    nxt.style.top = top + 'px'; nxt.style.left = (left0 + w + gap) + 'px';
    nxt.style.right = 'auto'; nxt.style.transform = 'none';
  }
}
/* v3.2 — a node's FULL height on the page, margins included. offsetHeight
   alone excludes margins, and every paragraph carries a 1em bottom margin:
   packing by offsetHeight alone put ~18px too much per paragraph on a page
   and the last page of a chapter overflowed (v3.2 test: 588px in a 510px
   page). Margins collapse between neighbours, so this slightly over-counts
   — a page may end a line early, but it can never overflow. */
function outerH(n) {
  const cs = getComputedStyle(n);
  return (n.offsetHeight || 0) + (parseFloat(cs.marginTop) || 0) + (parseFloat(cs.marginBottom) || 0);
}
function marginsH(n) {
  const cs = getComputedStyle(n);
  return (parseFloat(cs.marginTop) || 0) + (parseFloat(cs.marginBottom) || 0);
}
/* v3.2 — split a paragraph that is taller than ONE screenful into
   sentence-sized chunks (each a whole-sentence <p>), so no page ever needs
   scrolling. A single sentence taller than a page is split by words as a
   last resort. Chunks keep dataset.para (so sentence lookup still finds
   them) plus dataset.chunk + _chunkText (their own text, so the highlight
   code never re-expands a chunk to the full paragraph). Idempotent: already
   split chunks measure small and are left alone; if the font grows, a chunk
   is split further from its OWN text. */
function wordSplitNode(n, pageH) {
  let cur = n, guard = 0;
  while (cur && outerH(cur) > pageH && guard++ < 10) {
    const pi = Number(cur.dataset.para);
    const text = cur._chunkText || (state.paragraphs[pi] && state.paragraphs[pi].text) || cur.textContent || '';
    const words = text.split(/\s+/).filter(Boolean);
    if (words.length < 2) return; // one huge word: cannot split; the page clips it (overflow hidden)
    const limit = Math.max(40, pageH - marginsH(cur)); // the words must fit inside the margins too
    let lo = 1, hi = words.length, best = 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      cur.textContent = words.slice(0, mid).join(' ');
      if ((cur.offsetHeight || 0) <= limit) { best = mid; lo = mid + 1; } else hi = mid - 1;
    }
    if (best >= words.length) { cur.textContent = text; return; }
    const first = words.slice(0, best).join(' '), rest = words.slice(best).join(' ');
    cur.textContent = first; cur._chunkText = first; cur.dataset.chunk = '1';
    const tag = (cur.tagName || 'P').toLowerCase();
    const c2 = el(tag === 'li' || tag === 'blockquote' ? tag : 'p', null, rest);
    c2.dataset.para = pi; c2.dataset.chunk = '1'; c2._chunkText = rest;
    cur.after(c2);
    cur = c2;
  }
}
function splitOversizedNodes(content, pageH) {
  paraElements().forEach(n => {
    if (outerH(n) <= pageH) return;
    const tag = (n.tagName || 'P').toLowerCase();
    if (tag === 'h1' || tag === 'h2' || tag === 'h3' || tag === 'h4') return; // headings are never split
    const pi = Number(n.dataset.para);
    const text = n._chunkText || (state.paragraphs[pi] && state.paragraphs[pi].text) || n.textContent || '';
    const sents = splitSentences(text);
    if (sents.length < 2) { wordSplitNode(n, pageH); return; }
    const frag = document.createDocumentFragment();
    sents.forEach(s => {
      const c = el(tag === 'li' || tag === 'blockquote' ? tag : 'p', null, s);
      c.dataset.para = pi; c.dataset.chunk = '1'; c._chunkText = s;
      frag.appendChild(c);
    });
    n.replaceWith(frag);
  });
  // second pass: a chunk still too tall (one giant sentence) → word-split it
  paraElements().forEach(n => { if (outerH(n) > pageH) wordSplitNode(n, pageH); });
}
let LAST_PAGINATE_KEY = '';
function paginate() {
  const content = $('#pageContent');
  // v3.10.5: re-pagination rebuilds and measures the whole chapter —
  // skip it when page size, type settings and chapter are unchanged.
  try {
    const fw0 = $('#flipWrap');
    const key = [fw0 ? fw0.clientWidth : 0, fw0 ? fw0.clientHeight : 0, settings.fontSize, settings.lineSpacing, settings.font, settings.align, state.currentChapter, perView(), state.pageNodes ? state.pageNodes.length : 0, document.querySelector('#reader.immersive') ? 'imm' : ''].join('|');
    if (key === LAST_PAGINATE_KEY && state.pages && state.pages.length) return;
    LAST_PAGINATE_KEY = key;
  } catch (e) {}
  // v3.2: the layout mode (one/two panels) sets the page WIDTH — it must be
  // applied BEFORE measuring, or every height is measured at the wrong width.
  applyPageLayout();
  state.pages = [];
  state.totalPages = 0;
  invalidatePageTotal();
  content.innerHTML = '';
  if (state.measureH1) content.appendChild(state.measureH1);
  (state.pageNodes || []).forEach(n => content.appendChild(n));
  const cs = getComputedStyle(content);
  const padV = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
  let pageH = content.clientHeight - padV;
  // the reader may still be hidden (open flow paginates before the reader
  // shows) — then clientHeight is 0 and the estimate below stands in until
  // openReader() repaginates with real measurements once it is visible.
  if (pageH < 100) pageH = Math.max(200, window.innerHeight - 320);
  splitOversizedNodes(content, pageH);
  state.pageNodes = Array.from(content.children).filter(n => n !== state.measureH1);
  const nodes = state.pageNodes;
  let pages = [], cur = [], acc = 0;
  const h1 = content.querySelector('h1');
  if (h1) acc += outerH(h1);
  nodes.forEach(n => {
    const h = outerH(n) || 40;
    if (acc + h > pageH && cur.length) { pages.push(cur); cur = []; acc = 0; }
    cur.push(n); acc += h;
  });
  if (cur.length) pages.push(cur);
  state.pages = pages;
  state.pagesChapter = state.currentChapter;
  state.totalPages = Math.max(1, pages.length);
  // stay on the page being viewed (a resize / font change must not lose it);
  // a fresh chapter opens at 0 because loadChapter resets currentPage first.
  showPage(clamp(state.currentPage || 0, 0, state.totalPages - 1), true);
}
/* v3 — a REAL page turn. The old page becomes a leaf that lifts off the
   spine, curls over (with a moving shade, like paper bending) and settles,
   revealing the new page underneath. Not a slide, not a fade.
   v3.2: the leaf is built by buildTurnLeaf() (shared with the interactive
   drag curl) from the turning PANEL — the visible page object, not the
   full-bleed screen. In two-page mode the turning panel is the RIGHT page
   going forward (it curls over the spine) and the LEFT page going back. */
function buildTurnLeaf(turning, dir) {
  const wrap = $('#flipWrap');
  const leaf = el('div', 'turn-leaf');
  const front = el('div', 'leaf-face leaf-front');
  // the turning page, cloned: it fills the leaf, and the leaf sits exactly
  // over the real panel, so the curl starts from the page as it looks now.
  const clone = turning.cloneNode(true);
  clone.querySelectorAll('[id]').forEach(n => n.removeAttribute('id'));
  clone.removeAttribute('id');
  clone.style.position = 'absolute';
  clone.style.left = '0'; clone.style.top = '0';
  clone.style.width = '100%'; clone.style.height = '100%';
  clone.style.margin = '0'; clone.style.transform = 'none';
  front.appendChild(clone);
  front.appendChild(el('div', 'leaf-shade'));
  // v3.1: the back of the turning page shows the chapter title, so the leaf
  // reads as a real page (not a blank panel) while it curls over.
  const back = el('div', 'leaf-face leaf-back');
  const ch = state.chapters[state.currentChapter];
  back.appendChild(el('div', null, ch ? ch.title : ''));
  leaf.appendChild(front);
  leaf.appendChild(back);
  const wr = wrap.getBoundingClientRect(), r = turning.getBoundingClientRect();
  leaf.style.left = (r.left - wr.left) + 'px';
  leaf.style.top = (r.top - wr.top) + 'px';
  leaf.style.width = r.width + 'px';
  leaf.style.height = r.height + 'px';
  leaf.style.right = 'auto'; leaf.style.bottom = 'auto';
  wrap.appendChild(leaf);
  return leaf;
}
function fillPageContent(contentEl, pageIdx) {
  contentEl.innerHTML = '';
  if (pageIdx >= state.pages.length) return;
  if (pageIdx === 0) {
    // the chapter title, unless the page already opens with it — the
    // chapter's first paragraph is often its own heading, and prepending
    // the title again showed it twice on page 0.
    const ch = state.chapters[state.currentChapter];
    const first = state.pages[0] && state.pages[0][0];
    const norm = s => String(s || '').replace(/\s+/g, ' ').trim();
    const alreadyTitled = first && ['H1', 'H2', 'H3'].indexOf(first.tagName) >= 0 && norm(first.textContent) === norm(ch ? ch.title : '');
    if (!alreadyTitled) contentEl.appendChild(el('h1', null, ch ? ch.title : ''));
  }
  state.pages[pageIdx].forEach(n => contentEl.appendChild(n));
  contentEl.scrollTop = 0;
}
/* Paint pages idx (and idx+1 in two-page mode) into the panels. Also
   re-attaches narration-follow when the shown spread holds the sentence
   being read, and rebuilds the speaking highlight on the newly shown page. */
/* v3.10.5: cap decoded image size — full-resolution book images
   (often 2000px+) hold large bitmaps in phone memory. Downscale
   once to at most 1000px wide; visually identical on a phone page. */
function tamePageImages(root) {
  if (!root) return;
  root.querySelectorAll('img').forEach(img => {
    try {
      img.decoding = 'async';
      if (img.dataset.tamed) return;
      const fix = () => {
        try {
          if (img.dataset.tamed || !img.naturalWidth || img.naturalWidth <= 1000) { img.dataset.tamed = '1'; return; }
          const scale = 1000 / img.naturalWidth;
          const c = document.createElement('canvas');
          c.width = 1000; c.height = Math.max(1, Math.round(img.naturalHeight * scale));
          c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
          c.toBlob(b => { if (b) { img.src = URL.createObjectURL(b); } img.dataset.tamed = '1'; }, 'image/jpeg', 0.85);
        } catch (e) { img.dataset.tamed = '1'; }
      };
      if (img.complete) fix(); else img.addEventListener('load', fix, { once: true });
    } catch (e) {}
  });
}
function paintPages(idx) {
  const pv = perView();
  const content = $('#pageContent'), content2 = $('#pageContent2');
  // v3.3 (item 6): the book's language on the page, so hyphenation
  // (hyphens: auto) breaks words correctly for Telugu/Hindi/English.
  const lang = state.meta ? langCode(state.meta.language) : 'en';
  if (content) content.lang = lang;
  if (content2) content2.lang = lang;
  state.currentPage = idx;
  tamePageImages(content); tamePageImages(content2);
  fillPageContent(content, idx);
  if (pv === 2) fillPageContent(content2, idx + 1);
  else content2.innerHTML = '';
  // v3.4 (fix e-b): a chapter with a single content page has no facing
  // page — showing the right panel empty looks like a blank page
  // ("Page 1 of 1"). Hide the right panel and centre the one page instead.
  // The single page keeps its spread-page size; only its position changes.
  const singleContent = pv === 2 && state.pages.length === 1;
  const nxt = $('#pageNext'), cur = $('#pageCurrent');
  if (nxt) nxt.style.display = singleContent ? 'none' : '';
  if (cur) {
    if (singleContent) {
      const wrap = $('#flipWrap');
      const w = cur.offsetWidth || 0;
      cur.style.left = Math.max(0, (wrap.clientWidth - w) / 2) + 'px';
      cur.dataset.singleCentered = '1';
    } else if (cur.dataset.singleCentered) {
      // back to a multi-page chapter — let the layout own the position again.
      delete cur.dataset.singleCentered;
      applyPageLayout();
    }
  }
  // v3.4 (fix e-a): force the new spread to lay out NOW, before the browser
  // paints the next frame. Without this the new panels can paint empty in
  // the frame where the turn leaf lifts, flashing a mostly-blank left page
  // before the content repaints. Reading offsetHeight forces a synchronous
  // reflow of both panels so the new content is laid out first.
  if (content) void content.offsetHeight;
  if (content2) void content2.offsetHeight;
  updatePageFooter();
  if (state.playing) {
    const np = pageForSentence(state.sentenceIndex);
    if (np >= idx && np < idx + pv) state.followNarration = true;
  }
  if (state.playing) buildSentenceSpans();
}
function showPage(idx, instant, manual) {
  const content = $('#pageContent');
  if (!state.pages.length) { content.style.display = ''; state.currentPage = 0; updatePageFooter(); return; }
  // v3.3 (F34): a MANUAL turn past the chapter edge opens the next /
  // previous chapter instead of clamping to the edge. (Narration and
  // pagination call showPage with in-range indices, so they are unaffected.)
  if (manual) {
    if (idx > state.pages.length - 1) {
      const nxt = nextNarratableChapter(state.currentChapter + 1);
      if (nxt != null) { loadChapter(nxt).then(() => showPage(0, true)); return; }
    } else if (idx < 0) {
      const prv = prevNarratableChapter(state.currentChapter - 1);
      if (prv != null) { loadChapter(prv).then(() => showPage(state.totalPages - 1, true)); return; }
    }
  }
  const pv = perView();
  idx = clamp(idx, 0, state.pages.length - 1);
  if (pv === 2) idx = Math.floor(idx / 2) * 2; // a spread always starts on an even page
  // v3.2: a MANUAL turn while read-aloud plays detaches the view from the
  // narration — the view moves, the narration position does not. paintPages
  // re-attaches if the landed spread holds the sentence being read.
  if (manual && state.playing) state.followNarration = false;
  if (instant || idx === state.currentPage) { paintPages(idx); return; }
  const dir = idx > state.currentPage ? 1 : -1;
  // v3.1: the 3D curl can be switched off in Settings ("Use 3D effect for
  // page turning") — off means a plain swap (no leaf).
  if (settings.page3d === false || deviceClass() === 'phone') { paintPages(idx); return; } // v3.10.5: 3D curl off on phones
  const turning = dir > 0 ? (pv === 2 ? $('#pageNext') : $('#pageCurrent')) : $('#pageCurrent');
  const leaf = buildTurnLeaf(turning, dir);
  if (pv === 2 && dir < 0) leaf.classList.add('spine-right'); // back over the spine, not the outer edge
  // swap the real content underneath (hidden by the leaf until it turns)
  paintPages(idx);
  // v3.1 FIX (v3 curl was invisible): the leaf is created WITHOUT the
  // animation class, appended, then the class is added in a rAF AFTER a
  // forced reflow. v3 created it with the class already on, so the browser
  // batched the append + the content swap into one paint and the animation
  // never visibly ran (measured rotation 0.05°).
  void leaf.offsetWidth; // force a reflow so the leaf paints at rotateY(0) first
  requestAnimationFrame(() => {
    leaf.classList.add(dir > 0 ? 'fwd' : 'back');
    leaf.addEventListener('animationend', () => leaf.remove(), { once: true });
    setTimeout(() => leaf.remove(), 800);
  });
}
function pageForSentence(si) {
  if (!state.pages.length) return 0;
  const s = state.sentences[si];
  if (!s) return 0;
  // v3.2: a paragraph split across pages lives in several chunk nodes — the
  // sentence's page is the chunk whose text actually contains the sentence.
  for (let i = 0; i < state.pages.length; i++) {
    if (state.pages[i].some(n => Number(n.dataset.para) === s.paraIdx && (n.textContent || '').indexOf(s.text) >= 0)) return i;
  }
  for (let i = 0; i < state.pages.length; i++) {
    if (state.pages[i].some(n => Number(n.dataset.para) === s.paraIdx)) return i;
  }
  return 0;
}
/* v3.1: the page number of the first page of chapter i (1-based), from the
   cached per-chapter page totals. Used by the Contents drawer so each chapter
   shows its start page like Play Books ("Chapter One … page 9"). */
function chapterStartPage(i) {
  let p = 1;
  for (let c = 0; c < i && c < state.chapters.length; c++) {
    p += (state.pageTotals && state.pageTotals[c]) || 1;
  }
  return p;
}
function updatePageFooter() {
  const total = cachedPageTotal();
  // v3.2: every mode is paginated now — the current page is always the
  // painted page number, never a scroll fraction.
  const cur = state.currentPage + 1;
  // v3.4 (fix C): in two-page mode the spread shows TWO pages, so the
  // footer shows the range (e.g. "Pages 5–6 of 6"). The old "Page 5 of 6"
  // hid the right page, so jumping to an even page (Go to page 6) looked
  // like nothing happened — the spread already showed it, but the footer
  // never said so.
  if (perView() === 2 && cur + 1 <= total) {
    $('#pageNum').textContent = 'Pages ' + cur + '–' + (cur + 1) + ' of ' + total;
  } else {
    $('#pageNum').textContent = 'Page ' + cur + ' of ' + total;
  }
  const ch = state.chapters[state.currentChapter];
  $('#chapterPos').textContent = ch ? ('Chapter ' + (state.currentChapter + 1) + ' of ' + state.chapters.length) : '';
  // v3.4 (fix H): keep the Contents drawer's "currently on page" marker in
  // sync on EVERY page turn. It used to be set only when the chapter list
  // was rebuilt (on chapter load), so it went stale as pages turned
  // ("page 1" while on page 3).
  const chCurrent = document.querySelector('#chapterList li.active .ch-current');
  if (chCurrent) chCurrent.textContent = 'currently on page ' + cur;
  // v3.1 (Play Books footer): pages left in this chapter, % through the book,
  // and the bottom page slider.
  const chPages = (state.pages && state.pages.length) || 1;
  const left = Math.max(0, chPages - state.currentPage - perView());
  const pl = $('#pagesLeft');
  if (pl) {
    /* v3.11.0 (Kindle): tap footer cycles pages-left / time-left. */
    if (state.footerMode === 'time') {
      let chars = 0;
      for (let i = state.sentenceIndex || 0; i < state.sentences.length; i++) chars += (state.sentences[i].text || '').length;
      const mins = Math.max(1, Math.round(chars / (15 * 60 * (state.speed || 1))));
      pl.textContent = '~' + mins + ' min left in chapter';
    } else {
      pl.textContent = left + (left === 1 ? ' page left in chapter' : ' pages left in chapter');
    }
    if (!pl.dataset.wired) { pl.dataset.wired = '1'; pl.title = 'Tap: pages / time left'; pl.onclick = () => { state.footerMode = state.footerMode === 'time' ? 'pages' : 'time'; updatePageFooter(); }; }
  }
  const pct = total > 0 ? Math.round((cur / total) * 100) : 0;
  const pp = $('#pagePct'); if (pp) pp.textContent = pct + '%';
  const sl = $('#pageSlider');
  if (sl) {
    sl.max = Math.max(1, total);
    if (document.activeElement !== sl) sl.value = cur;
  }
  const sn = $('#pageSliderNum'); if (sn) sn.textContent = cur + ' / ' + total;
  // v3.2: every mode is paginated, so the on-page ‹ › buttons always apply.
  const pv = $('#btnPagePrev'), nx = $('#btnPageNext');
  if (pv) pv.classList.remove('hidden');
  if (nx) nx.classList.remove('hidden');
}
function pageTotalKey() {
  return [state.currentChapter, settings.direction, window.innerWidth, window.innerHeight, settings.fontSize, settings.lineSpacing, settings.font].join('|');
}
function cachedPageTotal() {
  if (!state.pageTotal || state.pageTotalKey !== pageTotalKey()) {
    // v3.2: every mode is paginated — the total is the packed page count.
    state.pageTotal = Math.max(1, state.totalPages || 1);
    state.pageTotalKey = pageTotalKey();
  }
  return state.pageTotal;
}
function invalidatePageTotal() { state.pageTotal = 0; state.pageTotalKey = ''; }
let settleTimer = null;
function scheduleSettle() {
  clearTimeout(settleTimer);
  settleTimer = setTimeout(settlePageTotal, 250);
}
function settlePageTotal() {
  const content = $('#pageContent');
  if (!content || !state.meta) return;
  // v3.2: no scroll position to preserve — pages are discrete screenfuls.
  invalidatePageTotal();
  cachedPageTotal();
  updatePageFooter();
}
function estimatePages() {
  return Math.max(1, state.totalPages || 1);
}
function currentScrollPage() {
  return state.currentPage + 1;
}
function updateChapterList() {
  const ul = $('#chapterList');
  if (!ul || !state.chapters.length) return;
  ul.innerHTML = '';
  state.chapters.forEach((ch, i) => {
    const li = el('li');
    if (state.completedChapters[i]) li.appendChild(el('span', 'done', '✓ '));
    const nm = el('span', 'ch-name', ch.title);
    li.appendChild(nm);
    // v3.1 (Play Books): each chapter shows its START PAGE number, and the
    // current chapter is marked "currently on page X".
    const start = chapterStartPage(i);
    li.appendChild(el('span', 'ch-page', 'page ' + start));
    if (i === state.currentChapter) {
      li.classList.add('active');
      const cur = settings.direction === 'horizontal' ? (state.currentPage + 1) : currentScrollPage();
      li.appendChild(el('span', 'ch-current', 'currently on page ' + cur));
    }
    li.onclick = () => { stopNarration(false); loadChapter(i); closeDrawer('chapter-pick'); };
    ul.appendChild(li);
  });
  renderBookmarks(); renderHighlights(); renderNotes();
}
/* v3.1 — Notes (Play Books Contents tab). A note is attached to the current
   sentence; added by touch-and-hold on the text (long-press) or from the
   selection menu. Stored per book in localStorage. */
function loadNotes() {
  if (!state.meta) { state.notes = []; return; }
  try { state.notes = JSON.parse(localStorage.getItem('epubreader.notes.' + state.meta.id) || '[]'); } catch (e) { state.notes = []; }
}
function saveNotes() {
  if (!state.meta) return;
  try { localStorage.setItem('epubreader.notes.' + state.meta.id, JSON.stringify(state.notes || [])); } catch (e) {}
}
function addNote(text) {
  if (!state.meta) return;
  const s = state.sentences[state.sentenceIndex];
  const note = (text || '').trim();
  if (!note) return;
  state.notes = state.notes || [];
  state.notes.unshift({ chapter: state.currentChapter, sentence: state.sentenceIndex, text: s ? s.text.slice(0, 120) : '', note: note.slice(0, 500), at: Date.now() });
  state.notes = state.notes.slice(0, 200);
  saveNotes(); renderNotes();
  toast('Note saved');
}
// v3.6.2 (F61): the note prompt, shared by the toolbar Note button and the
// ⋮ menu — the toolbar button is hidden on phones, so the menu is the only
// path to a note there. Same prompt as long-press.
// v3.6.3 (F72): the note composer is a REAL in-app sheet now. The old
// promptAddNote was a bare window.prompt() — there was no composer UI at
// all, so whenever the native dialog was suppressed the tap did nothing
// (no toast, no error, no saved note). The sheet always opens, on every
// platform. `passage` overrides the quote shown (the selection menu
// passes the selected text); the saved note still attaches to the current
// sentence, exactly as the old prompt did.
function showNoteComposer(passage) {
  const s = state.sentences[state.sentenceIndex];
  const cur = passage || (s ? s.text : '');
  const q = $('#noteQuote');
  if (q) q.textContent = cur ? '“' + cur.slice(0, 120) + '”' : '';
  const t = $('#noteText');
  if (t) t.value = '';
  $('#noteSheet').classList.remove('hidden');
  if (t) t.focus();
}
function hideNoteComposer() { $('#noteSheet').classList.add('hidden'); }
function renderNotes() {
  const ul = $('#noteList');
  const empty = $('#notesEmpty');
  if (!ul) return;
  ul.innerHTML = '';
  const notes = state.notes || [];
  if (empty) empty.classList.toggle('hidden', notes.length > 0);
  notes.forEach((n, i) => {
    const li = el('li');
    li.appendChild(el('div', null, '✎ ' + n.note));
    if (n.text) li.appendChild(el('span', 'note-snip', '“' + n.text + '”'));
    li.onclick = () => { loadChapter(n.chapter).then(() => { state.pendingSentence = n.sentence; state.sentenceIndex = n.sentence; buildSentenceSpans(); scrollToSentence(); }); closeDrawer('note-pick'); };
    const del = el('button', 'mini-btn', '✕');
    del.onclick = ev => { ev.stopPropagation(); state.notes.splice(i, 1); saveNotes(); renderNotes(); };
    li.appendChild(del);
    ul.appendChild(li);
  });
}
/* v3.1 — remove the current (manual) bookmark, for the 3-dot menu. */
function removeCurrentBookmark() {
  if (!state.meta) return;
  const i = state.bookmarks.findIndex(b => !b.auto && b.chapter === state.currentChapter && b.sentence === state.sentenceIndex);
  if (i >= 0) {
    state.bookmarks.splice(i, 1);
    try { localStorage.setItem('epubreader.bm.' + state.meta.id, JSON.stringify(state.bookmarks)); } catch (e) {}
    renderBookmarks(); toast('Bookmark removed');
  } else toast('No bookmark here');
}
// v3.6.2 (F61): the ⋮ menu bookmark is a TOGGLE — "Add bookmark" when
// there is none here, "Remove bookmark" when there is. The label is set
// when the menu opens (updateReaderMenu), so it always names the action
// the tap will actually do.
function hasCurrentBookmark() {
  return !!state.meta && state.bookmarks.some(b => !b.auto && b.chapter === state.currentChapter && b.sentence === state.sentenceIndex);
}
function toggleCurrentBookmark() {
  if (hasCurrentBookmark()) removeCurrentBookmark();
  else addBookmark(false);
}
function updateReaderMenu() {
  const b = $('#menuBookmark');
  if (b) b.textContent = hasCurrentBookmark() ? 'Remove bookmark' : 'Add bookmark';
}
function updateCacheInfo() {
  const n = $('#cacheInfo');
  if (!n) return;
  let txt = state.cacheCount + ' of ' + state.chapters.length + ' chapters saved for offline';
  if (VOICE_PREP.warmedChapters && VOICE_PREP.warmedChapters.size) {
    txt += ' · Voice ready: ' + VOICE_PREP.warmedChapters.size + '/' + state.chapters.length + ' chapters';
  } else if (state.meta && langCode(state.meta.language) === 'en' && langDlStatus('en') === 'downloaded') {
    txt += ' · English voice ready';
  }
  n.textContent = txt;
}

/* ---------------- sentence display: WHOLE-WORD spans only (v3) ---------------- */
/* v3 — the achulu/hallulu bug. v2.1 split every word into per-LETTER spans
   (.l) for the bounce, which breaks Telugu complex-script shaping: a
   conjunct (e.g. క్ష) or a vowel sign detaches from its base letter and the
   letter renders as a bare vowel or a broken form. The static text looked
   fine because only the speaking sentence got the letter spans — that is
   why the error was intermittent. Fix: each word is ONE intact text node
   inside its .w span. The bounce animates the whole word. */
function buildSentenceSpans() {
  const s = state.sentences[state.sentenceIndex];
  if (!s) return;
  const nodes = paraElements();
  // v3.2: a paragraph split across pages lives in several chunk nodes — the
  // sentence is wrapped in the chunk whose text actually contains it.
  const node = nodes.find(n => Number(n.dataset.para) === s.paraIdx && (n.textContent || '').indexOf(s.text) >= 0)
    || nodes.find(n => Number(n.dataset.para) === s.paraIdx);
  if (!node) return;
  const para = state.paragraphs[s.paraIdx];
  if (!para) return;
  // v3.2: for a chunk, wrap within the CHUNK's own text — using the full
  // paragraph text here would re-expand the chunk to the whole paragraph.
  const ptext = (node.dataset.chunk != null) ? (node._chunkText || node.textContent) : para.text;
  const start = ptext.indexOf(s.text);
  if (start < 0) return;
  const before = ptext.slice(0, start), after = ptext.slice(start + s.text.length);
  const frag = document.createDocumentFragment();
  if (before) frag.appendChild(document.createTextNode(before));
  const sent = el('span', 'sentence speaking');
  s.text.split(/(\s+)/).forEach(part => {
    if (!part) return;
    if (/^\s+$/.test(part)) { sent.appendChild(document.createTextNode(part)); return; }
    const w = el('span', 'w');
    w.textContent = part;   // whole word, intact — never split into letters
    sent.appendChild(w);
  });
  frag.appendChild(sent);
  if (after) frag.appendChild(document.createTextNode(after));
  node.innerHTML = '';
  node.appendChild(frag);
  node.dataset.built = state.sentenceIndex;
}
function clearSentenceSpans() {
  paraElements().forEach(n => {
    const sp = n.querySelector('.sentence');
    if (sp) {
      const p = state.paragraphs[Number(n.dataset.para)];
      // v3.2: a chunk restores its OWN text, never the full paragraph.
      n.textContent = n._chunkText || (p ? p.text : n.textContent);
      delete n.dataset.built;
    }
  });
}
function scrollToSentence() {
  const s = state.sentences[state.sentenceIndex];
  if (!s) return;
  // v3.2: if the user turned pages manually to peek, the view stays where
  // they put it — the narration keeps going from its own sentence and the
  // view only follows again once the user turns back to the narration page
  // (paintPages re-attaches) or resumes playback.
  if (!state.followNarration) return;
  const pg = pageForSentence(state.sentenceIndex);
  if (pg < state.currentPage || pg >= state.currentPage + perView()) showPage(pg);
}

/* ---------------- narration engine (v3) ---------------- */
function currentMoodRule() {
  const s = state.sentences[state.sentenceIndex];
  const moodName = s ? s.mood : state.mood;
  return MOODS[moodName] || MOODS.neutral;
}
function effectiveRate() {
  // v3.10.1 (user, 2026-12-20): no genre/mood voice modulation —
  // the voice plays at exactly the speed the user chose.
  return clamp(state.speed, 0.4, 2.5);
}
function pauseAfterSentence() {
  // v3.10.2 (user, 2026-12-20): mood pauses restored — pauses only.
  // Speed stays exactly the user's chosen speed (no genre/mood rate).
  // Pauses are app-side timers, so they work offline and with any
  // voice (device or Google).
  const s = state.sentences[state.sentenceIndex];
  // v3.13.6 audiobook standard: breath pause only at sentence end
  // (~300ms), longer after a chapter heading (~700ms), dialogue flows
  // quicker (~220ms), ellipsis/reveal a touch longer (~500ms). No
  // word-to-word gaps — those are compressed inside the synth audio.
  if (settings.emotion !== false && s) { const ep = emotionFor(s.text, s).pause; if (ep != null) return ep; }
  if (s && s.heading) return 550;
  if (s && /\.\.\.|…/.test(s.text)) return 380;
  if (s && s.reveal) return 380;
  if (s && s.mood === 'dialogue') return 220;
  return 300;
}
function narrAlive(myNarr) { return state.playing && myNarr === NEURAL.narrationToken; }
/* v3.8.2: narration timing the user can see — how much of a chapter
   was voice vs waiting gaps. Shown in Settings after a chapter ends. */
const NARR_TIMING = { audioMs: 0, gapMs: 0, sentences: 0, chapter: -1, lastRate: 0, nativeMs: 0, prepareMs: 0 };
function narrTimingReset(ch) { NARR_TIMING.audioMs = 0; NARR_TIMING.gapMs = 0; NARR_TIMING.sentences = 0; NARR_TIMING.chapter = ch; NARR_TIMING.lastRate = 0; NARR_TIMING.nativeMs = 0; NARR_TIMING.prepareMs = 0; }
function narrTimingReport() {
  const elx = $('#narrTiming');
  const total = (NARR_TIMING.audioMs + NARR_TIMING.gapMs) / 1000;
  const txt = 'Last chapter timing: ' + total.toFixed(1) + 's total · ' + (NARR_TIMING.audioMs / 1000).toFixed(1) + 's voice · ' + (NARR_TIMING.gapMs / 1000).toFixed(1) + 's gaps · ' + NARR_TIMING.sentences + ' sentences · speed ' + state.speed + '× · applied rate ' + (NARR_TIMING.lastRate ? NARR_TIMING.lastRate.toFixed(2) : '—') + ' · native ' + (NARR_TIMING.nativeMs / 1000).toFixed(1) + 's · prepare ' + (NARR_TIMING.prepareMs / 1000).toFixed(1) + 's';
  if (elx) elx.textContent = txt;
  window.__narrTiming = txt;
}
async function speakCurrent() {
  if (!state.playing) return;
  const tSpeak0 = performance.now();
  const myNarr = NEURAL.narrationToken;
  const s = state.sentences[state.sentenceIndex];
  if (!s) { advanceChapterOrStop(); return; }
  if (s.image) { state.sentenceIndex++; setTimeout(() => speakCurrent(), 150); return; }
  const lang = sentenceLang(s.text, state.meta ? state.meta.language : 'en');
  state.currentLang = lang;
  buildSentenceSpans();
  scrollToSentence();
  setMood(s.mood);
  updateAudioBar();
  // v3.6.2 (F59 — "English read avatledhu"): honest wait. On a cold session
  // the first English sentence waits for the 92 MB model + first ONNX
  // inference — >20 s of silence with the Pause icon showing and the
  // counter frozen reads as "never plays". Say so in the audio bar
  // (language-scoped 'en', so it never leaks onto a Telugu/Hindi book) and
  // keep the top bar visible until audio actually starts. Show it whenever
  // this sentence still needs a real synthesis — a warmed voice with the
  // sentence already prefetched needs no message (fast path, no flash),
  // but a warmed voice with a COLD sentence still takes ~20 s on first
  // audio, and the old `!NEURAL.kokoroWarmed` guard hid the message
  // exactly then (v3.6.3 live test: the book-open warm-up sets the latch
  // before the user ever presses Play). Same prefetched check the Hindi
  // branch already uses below. (v3.6.4 F75)
  const key = prefetchKey(state.currentChapter, state.sentenceIndex);
  if (langCode(lang) === 'en' && !NEURAL.kokoro && (!NEURAL.kokoroWarmed || !NEURAL.prefetch.get(key))) {
    setNeuralStatus('Preparing English voice…', 'en');
    // v3.6.3 (F66): the old `if (!DL.active)` guard meant the preparing
    // bar never painted when a download bar was already active (the
    // "English voice ready" message leaves DL.active true for 1200 ms),
    // so the first Play showed only a frozen counter. The preparing bar
    // always paints now; the worker progress overwrites its label with the
    // moving download % once bytes flow.
    // v3.6.5: never paint Preparing OVER an active DOWNLOAD — a Play press
    // during a 98%-done model download flipped the bar to 0/100, then
    // audio-start hid it (98 → 0 → gone, the v3.6.4 live report). A
    // download bar owns the top bar until it finishes; the audio-bar
    // message (setNeuralStatus above) still shows Preparing. The 'voice
    // ready' label is not a download, so Preparing still paints in the
    // 1200 ms window after a download completes (F75 preserved).
    if (!(DL.active && DL.label.indexOf('Downloading') === 0)) setDlProgress('Preparing English voice…', 0, 100);
  } else if (langCode(lang) === 'hi' && !NEURAL.prefetch.get(key)) {
    // v3.6.3 (F69): Hindi has no Kokoro model to wait for, but a cold
    // chapter's first sentence still fetches Google audio — on a slow link
    // that is 20 s of silence with a frozen counter. Say so, the same way
    // English says "Preparing English voice…". Only when nothing is
    // prefetched for this sentence (a buffered / in-flight sentence needs
    // no message). Cleared when the clip is ready (below) and on pause.
    setNeuralStatus('Preparing Hindi voice…', 'hi');
    // v3.6.5: same as the English branch above — never paint Preparing over
    // an active download bar (it would flip a climbing download to 0/100).
    if (!(DL.active && DL.label.indexOf('Downloading') === 0)) setDlProgress('Preparing Hindi voice…', 0, 100);
  }
  const rate = effectiveRate();
  // v3.13.5: first sentence after Play — brief Preparing state while
  // natural/Piper finishes (budget ~2.5s in synthesizeNeural), instead
  // of instant device voice. Prefetched clip = no indicator.
  const isFirst = !!NEURAL.firstSentencePending;
  NEURAL.firstSentencePending = false;
  if (isFirst && !NEURAL.prefetch.get(key) && voiceChoiceFor(langCode(lang)) !== 'device') {
    setNeuralStatus('Preparing voice…', langCode(lang));
    if (!(DL.active && DL.label.indexOf('Downloading') === 0)) setDlProgress('Preparing voice…', 0, 100);
  }
  if (NARR_TIMING.chapter !== state.currentChapter || (state.sentenceIndex === 0 && NARR_TIMING.sentences > 0)) narrTimingReset(state.currentChapter);
  let res = null;
  try {
    const cached = NEURAL.prefetch.get(key);
    if (cached) {
      try { res = await withTimeout(Promise.resolve(cached), synthTimeoutFor(s.text), 'prefetched sentence'); }
      finally { if (NEURAL.prefetch.get(key) === cached) NEURAL.prefetch.delete(key); }
    } else {
      // v3.6.3 (F69): the direct path had NO timeout (the prefetched
      // path has 45 s) — a hung Google fetch stalled here for 20 s in
      // gtPrepare plus another 20 s in playClip's re-prepare, ~40 s of
      // silence per sentence, and a second Play press just paused the
      // first attempt. Now it fails after 45 s like the prefetched path,
      // so the narration skips the sentence instead of freezing.
      res = await withTimeout(synthesizeNeural(s.text, lang, { rate, sentence: s, first: isFirst, cancelled: () => !narrAlive(myNarr), onFallback: () => { if (isFirst) setNeuralStatus('Phone voice for this line — natural voice preparing…', langCode(lang)); } }), synthTimeoutFor(s.text), 'direct sentence');
    }
  } catch (err) {
    if (!narrAlive(myNarr)) return;
    if (err && err.voiceLoadFailed) {
      console.warn('Neural voice failed to load:', err);
      state.speaking = false;
      stopNarration(true);
      toast('Voice needs one download — connect to the internet once, then it works offline.');
      return;
    }
    if (!netOnline()) {
      // v3.8.1: offline is not "unspeakable" — pause HERE (never burn
      // through sentences), say so plainly, resume on reconnect. This
      // is also the feedback when narration reaches the end of the
      // loaded chapters' audio with no connection to load more.
      console.warn('Narration paused — network unavailable', err);
      state.speaking = false;
      offlineStoppedNarration = true;
      armNetResume();
      stopNarration(true);
      toast('Network unavailable — connect to continue listening. Reading works offline.');
      return;
    }
    const errMsg = String((err && err.message) || err);
    if (/timed out|timeout|stalled/i.test(errMsg)) {
      // v3.9.3: a slow synthesis is not an unspeakable sentence.
      // Retry the SAME sentence; if the device is simply slow, wait
      // honestly and resume on the same sentence — never skip it
      // silently (live test: highlight crept past unspoken sentences).
      if (err && err.message === 'no-device-voice') {
        pauseNarration();
        toast('No ' + langDisplayName(lang) + ' voice on this phone yet. Phone Settings → Accessibility → Text-to-speech → install the ' + langDisplayName(lang) + ' voice once, then press play.');
        return;
      }
      NEURAL.slowRetries = (NEURAL.slowRetries || 0) + 1;
      if (NEURAL.slowRetries <= 3) {
        setNeuralStatus('Preparing English voice…', langCode(lang));
        setDlProgress('Preparing English voice…', 0, 100);
        setTimeout(() => { if (narrAlive(myNarr)) speakCurrent(); }, 1500);
        return;
      }
      NEURAL.slowRetries = 0;
      state.speaking = false;
      if (!NEURAL.slowTipShown && langCode(lang) === 'en') {
        NEURAL.slowTipShown = true;
      }
      setNeuralStatus('Voice is taking long on this device — preparing…', langCode(lang));
      toast('Voice is taking long on this device — it will start by itself when ready.');
      const retrySentence = state.sentenceIndex, retryChapter = state.currentChapter;
      NEURAL.slowRetryTimer = setTimeout(function again() {
        if (!state.playing || state.sentenceIndex !== retrySentence || state.currentChapter !== retryChapter) return;
        synthesizeNeural(s.text, lang, { rate, sentence: s, cancelled: () => !state.playing })
          .then(() => { if (state.playing && state.sentenceIndex === retrySentence) { setNeuralStatus(''); speakCurrent(); } })
          .catch(() => { NEURAL.slowRetryTimer = setTimeout(again, 8000); });
      }, 8000);
      return;
    }
    console.warn('Skipping unspeakable sentence', state.sentenceIndex, err);
    NEURAL.consecFail = (NEURAL.consecFail || 0) + 1;
    if (NEURAL.consecFail >= MAX_CONSEC_FAIL) {
      stopNarration(true);
      toast('Voice stopped — the voice could not speak these lines. Try again.');
      return;
    }
    clearSentenceSpans();
    state.sentenceIndex++;
    savePosition();
    if (state.sentenceIndex >= state.sentences.length) { advanceChapterOrStop(); return; }
    speakCurrent();
    return;
  }
  if (!narrAlive(myNarr)) return;
  // v3.6.4 (F75): prefetch the NEXT sentence only now that THIS sentence's
  // synth has resolved — posting it before the foreground synth let it
  // queue ahead of the sentence the user is waiting for on the single
  // worker, stretching first audio by ~20 s. During playClip the worker
  // is idle, so nothing is lost.
  prefetchFrom(state.sentenceIndex + 1);
  if (res.empty) {
    clearSentenceSpans();
    state.sentenceIndex++;
    savePosition();
    if (state.sentenceIndex >= state.sentences.length) { advanceChapterOrStop(); return; }
    speakCurrent();
    return;
  }
  const playDur = res.duration || 0;
  // v3.4 (fix I): clamp the sample — a download gap can make one sentence
  // "take" 25s, and feeding that into the running average inflated
  // avgSentenceSec, so the time-left estimate JUMPED UP when the page
  // turned. A spoken sentence is rarely over 15s; longer means a gap,
  // not speech.
  if (playDur > 0.3) { const d = Math.min(playDur, 15); state.avgSentenceSec = state.avgSentenceSec * 0.7 + d * 0.3; }
  updateAudioBar();
  state.speaking = true;
  // v3.6.2 (F59): the preparing wait is over — the clip is synthesized and
  // playback is about to start. Hide the preparing bar HERE, not after
  // playClip: playClip awaits the clip ENDING, so the old position (after
  // the await) left the bar at 0/100 for the whole sentence while audio
  // was already playing (v3.6.4 live). A real download bar owned by
  // prepareVoiceForBook hides itself; only the Preparing / 'Downloading
  // English voice' labels are hidden here (a Telugu/Hindi chapter bar is
  // never matched).
  // v3.6.3 (F66): the label may have been overwritten to 'Downloading
  // English voice' by worker progress by the time audio starts, so the
  // 'Preparing' check alone would leave that bar stuck visible. Hide on
  // either label.
  if (DL.active && (DL.label.indexOf('Preparing') === 0 || DL.label.indexOf('Downloading English voice') === 0)) hideDlBar();
  let ok = false;
  try {
    const tReady = performance.now();
    ok = await playClip(res, lang, { rate, text: s.text });
    NARR_TIMING.gapMs += Math.max(0, tReady - tSpeak0);
    NARR_TIMING.audioMs += Math.max(0, performance.now() - tReady);
    NARR_TIMING.sentences++;
  } catch (err) {
    state.speaking = false;
    if (!narrAlive(myNarr)) return;
    clearSentenceSpans();
    state.sentenceIndex++;
    savePosition();
    if (state.sentenceIndex >= state.sentences.length) { advanceChapterOrStop(); return; }
    speakCurrent();
    return;
  }
  state.speaking = false;
  if (!narrAlive(myNarr)) return;
  if (!ok) {
    // v3.2: a sentence that will not play must NEVER halt narration silently
    // with the Pause icon stuck and the counter frozen (v3.1 live failure:
    // 0/26 forever, no error, no sound — for Google AND Kokoro, the play
    // step is shared). Skip the line and continue; stop only after 3 in a
    // row, with an honest message. Same rule as a synthesis failure (F6).
    console.warn('Skipping sentence that would not play', state.sentenceIndex);
    NEURAL.consecFail = (NEURAL.consecFail || 0) + 1;
    if (NEURAL.consecFail >= MAX_CONSEC_FAIL) {
      stopNarration(true);
      toast('Voice stopped — the audio would not play. Check your connection and try again.');
      return;
    }
    clearSentenceSpans();
    state.sentenceIndex++;
    savePosition();
    if (state.sentenceIndex >= state.sentences.length) { advanceChapterOrStop(); return; }
    speakCurrent();
    return;
  }
  NEURAL.consecFail = 0;
  NEURAL.slowRetries = 0; // a sentence that actually played breaks the failure chain
  // v3.3 (F33): a sentence that actually played proves its voice is
  // downloaded — mark it, so the voice survives a reload and a different
  // book in the same language never re-downloads it (one-time loading).
  markLanguageDownloaded(lang);
  // v3.3 (F36): audio is playing, so any earlier voice error is stale — clear
  // it, or it would keep replacing the sentence counter in the audio bar.
  if (NEURAL.status) setNeuralStatus('');
  const pause = pauseAfterSentence();
  clearSentenceSpans();
  state.sentenceIndex++;
  savePosition();
  if (state.sentenceIndex >= state.sentences.length) { advanceChapterOrStop(); return; }
  pauseTimer = setTimeout(() => { buildSentenceSpans(); scrollToSentence(); speakCurrent(); }, pause);
}
/* v3.2: start the first buffered Google chunk INSIDE the Play tap (a user
   gesture), so autoplay policy can never reject the later async play() call.
   If nothing is buffered yet this is a harmless no-op — the async path
   still races play() and skips on failure. (Kokoro has no pre-buffered
   element to unlock; its play() is covered by the same race + skip.) */
function gtUnlock() {
  // v3.6.3 (F69): Hindi too — same Google audio-element pipeline as
  // Telugu, so the same gesture-unlock applies (a tap is the user
  // activation that lets the pooled <audio> play without a delay).
  if (!state.meta || (langCode(state.meta.language) !== 'te' && langCode(state.meta.language) !== 'hi')) return;
  const key = gtSentenceKey(state.currentChapter, state.sentenceIndex) + '::c0';
  const slot = GT_POOL.find(s => s.key === key);
  if (!slot) return;
  const a = slot.el;
  if (a.readyState < 3 || !a.paused) return;
  try { const p = a.play(); if (p && p.catch) p.catch(() => {}); } catch (e) {}
}
/* Play/Pause are synchronous and instant — they never await a download or a
   synthesis. Pause stops the audio at once and cancels pending work. */
async function ensureEnglishBuffer(myNarr) {
  // v3.9.3: on slow-synthesis devices, buffer the next few sentences
  // BEFORE audio starts (with honest progress), so playback does not
  // stall mid-chapter. Fast devices hit the cache and start at once.
  const lang = state.meta ? state.meta.language : 'en';
  if (langCode(lang) !== 'en' || settings.enVoice === 'google' || settings.enVoice === 'device') return;
  const voice = neuralVoiceFor('en');
  // v3.9.9: playback starts as soon as the FIRST sentence is ready;
  // the rest keep preparing in the background. Waiting for all four
  // froze the bar at 0/4 on phones. Slow measured synth switches
  // this session to the Fast Google voice so audio actually plays.
  if (NEURAL.synthCps && NEURAL.synthCps < 4 && !NEURAL.enGoogleSession) {
    NEURAL.enGoogleSession = true;
    toast('This device prepares the natural voice slowly — Fast voice is playing now. Change it in Settings → English voice.');
  }
  if (NEURAL.enGoogleSession) return;
  if (!(await kokoroModelCached().catch(() => false))) {
    setDlProgress('Downloading English voice…', 0, 100);
    await precacheKokoroModel(null, (loaded, total) => {
      if (narrAlive(myNarr)) setDlProgress('Downloading English voice… ' + Math.round(loaded / 1048576) + ' / ' + Math.round((total || loaded) / 1048576) + ' MB', total ? Math.round(loaded / total * 100) : 0, 100);
    }).catch(() => {});
  }
  const want = deviceClass() === 'phone' ? 2 : 4;
  let ready = 0;
  const bufT0 = Date.now();
  const bufTick = setInterval(() => {
    if (!narrAlive(myNarr)) { clearInterval(bufTick); return; }
    if (ready < want) setDlProgress('Preparing English voice… ' + ready + '/' + want + ' sentences ready · ' + Math.round((Date.now() - bufT0) / 1000) + 's', ready, want);
  }, 1000);
  const jobs = [];
  for (let k = 0; k < want; k++) {
    const idx = state.sentenceIndex + k;
    const s = state.sentences[idx];
    if (!s || s.image) { ready++; continue; }
    const clean = sanitizeForSpeech(s.text || '', 'en');
    if (!hasSpeakable(clean)) { ready++; continue; }
    jobs.push((async () => {
      const rate = rateFor(s);
      const chunks = kokoroChunks(clean);
      for (const c of chunks) {
        if (!narrAlive(myNarr)) return;
        await synthesizeKokoro(c, voice, rate, () => !narrAlive(myNarr), false).catch(() => {});
      }
      ready++;
      if (narrAlive(myNarr) && ready < want) setDlProgress('Preparing English voice… ' + ready + '/' + want + ' sentences ready · ' + Math.round((Date.now() - bufT0) / 1000) + 's', ready, want);
    })());
  }
  if (jobs.length) {
    setNeuralStatus('Preparing English voice…', 'en');
    if (!(DL.active && DL.label.indexOf('Downloading') === 0)) setDlProgress('Preparing English voice…', 0, want);
    await Promise.race(jobs); // v3.9.9: first ready sentence starts playback; the rest finish behind it
    clearInterval(bufTick);
    if (narrAlive(myNarr)) { setNeuralStatus(''); hideDlBar(); }
  }
}
/* v3.11.0 ELITE: Wake Lock (screen stays on while listening — TTS dies
   on lock), Media Session (lock-screen/headset controls + cover art),
   reading-ruler class. Reference: Audible/Kindle behaviour. */
let wakeLock = null;
async function acquireWakeLock() {
  try { if ('wakeLock' in navigator && !wakeLock) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => { wakeLock = null; }); } } catch (e) {}
}
function releaseWakeLock() { try { if (wakeLock) { wakeLock.release(); wakeLock = null; } } catch (e) {} }
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && state.playing) acquireWakeLock(); });
function updateMediaSession() {
  try {
    if (!('mediaSession' in navigator) || !state.meta) return;
    navigator.mediaSession.metadata = new MediaMetadata({
      title: state.meta.title || 'Book',
      artist: state.meta.author || '',
      album: 'Chapter ' + (state.currentChapter + 1) + ' of ' + state.chapters.length,
      artwork: state.meta.coverUrl ? [{ src: state.meta.coverUrl, sizes: '512x512' }] : []
    });
    navigator.mediaSession.playbackState = state.playing ? 'playing' : 'paused';
    navigator.mediaSession.setActionHandler('play', () => { if (!state.playing) playNarration(); });
    navigator.mediaSession.setActionHandler('pause', () => { if (state.playing) pauseNarration(); });
    navigator.mediaSession.setActionHandler('previoustrack', () => { const b = $('#btnPrev'); if (b) b.click(); });
    navigator.mediaSession.setActionHandler('nexttrack', () => { const b = $('#btnNext'); if (b) b.click(); });
  } catch (e) {}
}
function listeningUi(on) {
  document.body.classList.toggle('listening', !!on);
  if (on) { acquireWakeLock(); } else { releaseWakeLock(); }
  updateMediaSession();
  /* v3.12.0 (Apple Reading Goals): listening minutes + streak, local only. */
  clearInterval(state._statsTick);
  if (on) state._statsTick = setInterval(() => {
    try {
      const key = 'epubreader.stats';
      const stats = JSON.parse(localStorage.getItem(key) || '{}');
      const day = new Date().toISOString().slice(0, 10);
      stats[day] = (stats[day] || 0) + 10;
      localStorage.setItem(key, JSON.stringify(stats));
    } catch (e) {}
  }, 10000);
}
function renderStats() {
  const strip = $('#statsStrip');
  if (!strip) return;
  let stats = {};
  try { stats = JSON.parse(localStorage.getItem('epubreader.stats') || '{}'); } catch (e) {}
  const day = new Date().toISOString().slice(0, 10);
  const todayMin = Math.round((stats[day] || 0) / 60);
  let streak = 0;
  const d = new Date();
  for (;;) {
    const k = d.toISOString().slice(0, 10);
    if ((stats[k] || 0) >= 60) { streak++; d.setDate(d.getDate() - 1); }
    else if (k === day) { d.setDate(d.getDate() - 1); }
    else break;
  }
  if (!todayMin && !streak) { strip.classList.add('hidden'); return; }
  strip.classList.remove('hidden');
  strip.innerHTML = '<div class="stat"><b>' + todayMin + ' min</b><span>Listened today</span></div>' +
    '<div class="stat"><b>' + streak + (streak === 1 ? ' day' : ' days') + '</b><span>Streak</span></div>';
}
function playNarration() {
  NEURAL.miniPaused = false;
  setTimeout(updateMiniPlayer, 0);
  if (!state.meta || !state.sentences.length) return;
  if (state.playing) { pauseNarration(); return; }
  NEURAL.narrationToken++;
  NEURAL.firstSentencePending = true;
  NEURAL.consecFail = 0;
  NEURAL.slowRetries = 0;
  state.playing = true;
  listeningUi(true);
  state.followNarration = true; // resuming re-attaches the view to the narration
  $('#btnPlay').textContent = '⏸';
  $('#btnPlayBelow').textContent = '⏸ Pause';
  startSleepTimer();
  gtUnlock();
  const myNarr = NEURAL.narrationToken;
  ensureEnglishBuffer(myNarr).then(() => { if (narrAlive(myNarr)) speakCurrent(); }).catch(() => { if (narrAlive(myNarr)) speakCurrent(); });
}
function pauseNarration() {
  state.playing = false;
  listeningUi(false);
  if (state.meta) NEURAL.miniPaused = true;
  setTimeout(updateMiniPlayer, 0);
  if (NEURAL.slowRetryTimer) { clearTimeout(NEURAL.slowRetryTimer); NEURAL.slowRetryTimer = null; }
  NEURAL.slowRetries = 0;
  state.followNarration = true;
  clearTimeout(pauseTimer);
  stopNeural();
  state.speaking = false;
  // v3.6.2 (F59): a paused reader must not stare at a stale "Preparing…"
  // — the wait is over (the user stopped it). Other voice statuses
  // (download / error) are left alone.
  if (NEURAL.status && NEURAL.status.indexOf('Preparing') === 0) setNeuralStatus('');
  // v3.6.5: same for the TOP bar — a paused reader must not leave the
  // "Preparing…" bar behind (it lingered on the home page after pause +
  // Back, v3.6.4 live). Only the Preparing bar; a real download bar
  // belongs to the download and hides itself on completion.
  if (DL.active && DL.label.indexOf('Preparing') === 0) hideDlBar();
  $('#btnPlay').textContent = '▶';
  $('#btnPlayBelow').textContent = '▶ Read aloud';
  savePosition();
  updateAudioBar();
}
function stopNarration(resetBtn) {
  state.playing = false;
  listeningUi(false);
  NEURAL.miniPaused = false;
  setTimeout(updateMiniPlayer, 0);
  state.followNarration = true;
  clearTimeout(pauseTimer);
  stopNeural();
  state.speaking = false;
  // v3.6.2 (F59): same stale-preparing clear as pauseNarration — a stopped
  // narration (book finished, repeated failures) must not leave the
  // "Preparing…" message in the audio bar.
  if (NEURAL.status && NEURAL.status.indexOf('Preparing') === 0) setNeuralStatus('');
  // v3.6.5: same for the TOP bar — a paused/stopped narration must not
  // leave the "Preparing…" bar behind to linger on the home page after
  // Back (v3.6.4 live). Only the Preparing bar: a real download bar
  // belongs to the download, which continues in the background and hides
  // itself on completion.
  if (DL.active && DL.label.indexOf('Preparing') === 0) hideDlBar();
  clearSentenceSpans();
  if (resetBtn !== false) { $('#btnPlay').textContent = '▶'; $('#btnPlayBelow').textContent = '▶ Read aloud'; }
  savePosition();
}
async function advanceChapterOrStop() {
  markChapterComplete(state.currentChapter);
  /* v3.12.0 (Audible): sleep timer "End of chapter". */
  if (settings.sleepDefault === 'chapter' && state.playing) {
    settings.sleepDefault = 0; saveSettings();
    pauseNarration();
    toast('Sleep timer: chapter finished');
    return;
  }
  narrTimingReport();
  const next = nextNarratableChapter(state.currentChapter + 1);
  if (next == null) {
    stopNarration(true);
    toast('Finished the book');
    return;
  }
  await loadChapter(next);
  state.sentenceIndex = 0;
  savePosition();
  if (state.playing) speakCurrent();
}
function nextNarratableChapter(from) {
  for (let i = from; i < state.chapters.length; i++) {
    if (state.chapters[i].kind === 'toc' || state.chapters[i].kind === 'front') continue;
    return i;
  }
  return null;
}
// v3.3 (F34): the previous narratable chapter, for manual turns past the
// start of a chapter (mirrors nextNarratableChapter, skipping toc/front).
function prevNarratableChapter(from) {
  for (let i = from; i >= 0; i--) {
    if (state.chapters[i].kind === 'toc' || state.chapters[i].kind === 'front') continue;
    return i;
  }
  return null;
}
function markChapterComplete(i) {
  state.completedChapters[i] = true;
  try { localStorage.setItem('epubreader.done.' + state.meta.id, JSON.stringify(state.completedChapters)); } catch (e) {}
  updateChapterList(); renderLibrary();
}
function skipSeconds(sec) {
  const n = Math.max(1, Math.round(Math.abs(sec) / Math.max(2, state.avgSentenceSec)));
  const dir = sec < 0 ? -1 : 1;
  state.sentenceIndex = clamp(state.sentenceIndex + dir * n, 0, Math.max(0, state.sentences.length - 1));
  clearSentenceSpans();
  // v3.4 (fix I): the skip must work while PAUSED too. It used to look
  // inert because the view did not follow (followNarration was false, so
  // scrollToSentence returned at once) and the counter never refreshed.
  // Jumping while paused moves the view to the new sentence and refreshes
  // the counter — but does NOT start audio.
  state.followNarration = true;
  if (state.playing) { stopNeural(); state.speaking = false; clearTimeout(pauseTimer); buildSentenceSpans(); scrollToSentence(); speakCurrent(); }
  else { buildSentenceSpans(); scrollToSentence(); }
  updateAudioBar();
  savePosition();
}
function nextSentence() {
  if (state.sentenceIndex < state.sentences.length - 1) {
    clearSentenceSpans(); state.sentenceIndex++;
    if (state.playing) { state.followNarration = true; stopNeural(); state.speaking = false; clearTimeout(pauseTimer); buildSentenceSpans(); scrollToSentence(); speakCurrent(); }
    else { buildSentenceSpans(); scrollToSentence(); }
  } else advanceChapterOrStop();
  savePosition();
}
function prevSentence() {
  clearSentenceSpans();
  state.sentenceIndex = Math.max(0, state.sentenceIndex - 1);
  if (state.playing) { state.followNarration = true; stopNeural(); state.speaking = false; clearTimeout(pauseTimer); buildSentenceSpans(); scrollToSentence(); speakCurrent(); }
  else { buildSentenceSpans(); scrollToSentence(); }
  savePosition();
}
function startSleepTimer() {
  clearTimeout(state.sleepTimerId);
  const mins = settings.sleepDefault || 0;
  if (mins === 'chapter') return; // handled in advanceChapterOrStop
  if (!mins) return;
  state.sleepEndsAt = Date.now() + mins * 60000;
  state.sleepTimerId = setTimeout(() => { pauseNarration(); toast('Sleep timer stopped playback'); }, mins * 60000);
}
function updateHeader() {
  if (!state.meta) return;
  const t = $('#hdrTitle'), a = $('#hdrAuthor');
  if (t) t.textContent = state.meta.title || '—';
  if (a) a.textContent = state.meta.author || '';
}
function updateAudioBar() {
  updateMiniPlayer();
  updateHeader();
  const info = $('#abInfo');
  if (!info || !state.meta) return;
  // v3.3 (F36): a voice error is shown ONLY for a book in that error's
  // language. A stale Kokoro error must never replace the sentence counter
  // of a Telugu/Hindi (Google) book.
  if (NEURAL.status && (!NEURAL.statusLang || NEURAL.statusLang === langCode(state.meta.language))) { info.textContent = NEURAL.status; return; }
  const ch = state.chapters[state.currentChapter];
  const total = state.sentences.length || 1;
  const pct = Math.round((state.sentenceIndex / total) * 100);
  $('#abProgressFill').style.width = pct + '%';
  const remaining = Math.max(0, Math.round(((total - state.sentenceIndex) * state.avgSentenceSec) / 5) * 5);
  // v3.4 (fix I): the time-left must never RISE while moving forward in
  // the same chapter. A slow sentence can still nudge the average up, so
  // the displayed value is clamped to never exceed what was last shown
  // for this chapter (moving backward resets it — more content is left).
  let shown = remaining;
  if (state._tlChapter === state.currentChapter && state._tlLast != null && state.sentenceIndex >= (state._tlLastIdx || 0)) {
    shown = Math.min(remaining, state._tlLast);
  }
  state._tlChapter = state.currentChapter;
  state._tlLast = shown;
  state._tlLastIdx = state.sentenceIndex;
  info.textContent = langDisplayName(state.currentLang || state.meta.language) + ' · ' + (ch ? ch.title : '') + ' · ' + state.sentenceIndex + '/' + total + ' · ' + fmtTime(shown) + ' left in chapter';
}
function timeRemainingBook() {
  let secs = 0;
  for (let i = state.currentChapter; i < state.chapters.length; i++) {
    secs += 0;
  }
  return secs;
}
async function playFromStart() {
  if (!state.meta) return;
  // v3.6.4 (F80): the old code prepended title/subtitle/author lines into
  // state.sentences here, so a PDF showed x/15 on first open but x/13 on
  // reopen (reopenBook never calls this), and saved positions were off by
  // 2 between the two paths. EPUBs never prepend (this function is
  // PDF-only) — narration now starts at the chapter's first sentence on
  // both paths, and the denominator is the chapter count everywhere.
  const introIdx = state.chapters.findIndex(c => c.kind === 'intro');
  const firstIdx = nextNarratableChapter(0);
  const target = introIdx >= 0 ? introIdx : (firstIdx != null ? firstIdx : 0);
  await loadChapter(target);
  state.sentenceIndex = 0;
  state.playing = true;
  state.followNarration = true;
  $('#btnPlay').textContent = '⏸';
  startSleepTimer();
  speakCurrent();
}
async function startPreload() {
  if (!state.meta || state.preloadBusy) return;
  state.preloadBusy = true;
  try {
    // v3.6.6 (F92b): the loop used to start at currentChapter + 1, and the
    // open target is chapter 2 (intro) — so front-matter chapters 0 (Cover)
    // and 1 (title page), both kind `front`, were NEVER cached and steady
    // state was 19/21, never 21/21. Start at 0 so every chapter is cached.
    // v3.8.1: cache chapter by chapter outward from where the reader
    // actually is — current chapter first, then forward, then earlier
    // chapters — so a resumed book's upcoming chapters are ready first.
    const order = [];
    for (let i = state.currentChapter; i < state.chapters.length; i++) order.push(i);
    for (let i = 0; i < state.currentChapter; i++) order.push(i);
    const done = await idbCountChapters(state.meta.id).catch(() => 0);
    state.cacheCount = done;
    updateCacheInfo();
    for (const next of order) {
      const cached = await idbGet('chapters', state.meta.id + '::' + next).catch(() => null);
      if (!cached) await loadChapterText(next).catch(() => null);
      state.cacheCount = await idbCountChapters(state.meta.id).catch(() => state.cacheCount + 1);
      updateCacheInfo();
      await sleep(30);
      if (!state.meta) break;
    }
  } finally { state.preloadBusy = false; }
}

/* v3.8.1: offline readiness the user can SEE — which caches actually
   hold the app shell and fonts right now. Checked fresh each time
   Settings opens; never a stale claim. */
async function refreshOfflineDiag() {
  const elx = $('#offlineDiag');
  if (!elx) return;
  try {
    if (!window.caches) { elx.textContent = 'Offline status: cache storage unavailable in this browser'; return; }
    const names = await caches.keys();
    const shell = names.find(n => n.indexOf('app-shell-') === 0);
    let shellCount = 0, fontCount = 0;
    if (shell) shellCount = (await (await caches.open(shell)).keys()).length;
    if (names.indexOf('fonts-v1') >= 0) fontCount = (await (await caches.open('fonts-v1')).keys()).length;
    let voicePart = 'English voice model not downloaded yet';
    try {
      const tc = await caches.open('transformers-cache');
      const q4 = await tc.match(KOKORO_MODEL_MAIN); const q8 = q4 ? null : await tc.match(KOKORO_MODEL_Q8);
      if (q4 || q8) voicePart = 'English voice model saved';
      const vc = await caches.open('kokoro-voices'); const vkeys = await vc.keys();
      if (vkeys.length) voicePart += ' · voice files (' + vkeys.length + ')';
      const cc = await caches.open('cdn-v1'); const ckeys = await cc.keys();
      if (ckeys.length) voicePart += ' · engine modules (' + ckeys.length + ')';
    } catch (e2) {}
    let storagePart = '';
    try {
      if (navigator.storage && navigator.storage.estimate) {
        const est = await navigator.storage.estimate();
        if (est && est.quota) storagePart = ' · storage ' + Math.round((est.usage || 0) / 1048576) + ' MB of ' + Math.round(est.quota / 1048576) + ' MB';
        if (navigator.storage.persisted && await navigator.storage.persisted()) storagePart += ' · protected';
      }
    } catch (e3) {}
    elx.dataset.ready = '1';
    elx.textContent = 'Offline status: ' + (shell ? 'app shell cached (' + shellCount + ' files)' : 'app shell not cached yet')
      + ' · fonts ' + (fontCount ? 'cached (' + fontCount + ')' : 'not cached yet')
      + ' · ' + voicePart + storagePart
      + ' · ' + (netOnline() ? 'online' : 'offline now');
  } catch (e) { elx.textContent = 'Offline status: could not check caches'; }
}

/* ---------------- bookmarks ---------------- */
function addBookmark(auto) {
  if (!state.meta) return;
  // v3.6.3 (F71): an AUTO-bookmark is only valid when the sentences in
  // memory belong to the book in state.meta. During a book open, meta is
  // swapped before the sentences are replaced — a visibilitychange /
  // beforeunload in that window would otherwise write the OLD book's
  // sentence[0] under the NEW book's id (the live "पहला अध्याय" quote on
  // the English book's card). Manual bookmarks are unaffected.
  if (auto && state.sentencesBookId !== state.meta.id) return;
  const s = state.sentences[state.sentenceIndex];
  const bm = { chapter: state.currentChapter, sentence: state.sentenceIndex, text: s ? s.text.slice(0, 90) : '', at: Date.now(), auto: !!auto };
  if (auto) {
    state.autoBookmark = bm;
    try { localStorage.setItem('epubreader.auto.' + state.meta.id, JSON.stringify(bm)); } catch (e) {}
    return;
  }
  const dup = state.bookmarks.findIndex(b => !b.auto && b.chapter === bm.chapter && b.sentence === bm.sentence);
  if (dup >= 0) {
    state.bookmarks.splice(dup, 1);
    try { localStorage.setItem('epubreader.bm.' + state.meta.id, JSON.stringify(state.bookmarks)); } catch (e) {}
    renderBookmarks();
    toast('Bookmark removed');
    return;
  }
  state.bookmarks.unshift(bm);
  state.bookmarks = state.bookmarks.slice(0, 50);
  try { localStorage.setItem('epubreader.bm.' + state.meta.id, JSON.stringify(state.bookmarks)); } catch (e) {}
  renderBookmarks();
  toast('Bookmark added');
}
function renderBookmarks() {
  const ul = $('#bookmarkList');
  if (!ul) return;
  ul.innerHTML = '';
  state.bookmarks.forEach((b, i) => {
    const li = el('li', null, '🔖 ' + (state.chapters[b.chapter] ? state.chapters[b.chapter].title : '') + ' — ' + b.text);
    li.onclick = () => { loadChapter(b.chapter).then(() => { state.pendingSentence = b.sentence; state.sentenceIndex = b.sentence; buildSentenceSpans(); scrollToSentence(); }); closeDrawer('bookmark-pick'); };
    const del = el('button', 'mini-btn', '✕');
    del.onclick = ev => { ev.stopPropagation(); state.bookmarks.splice(i, 1); try { localStorage.setItem('epubreader.bm.' + state.meta.id, JSON.stringify(state.bookmarks)); } catch (e) {} renderBookmarks(); };
    li.appendChild(del);
    ul.appendChild(li);
  });
}
window.addEventListener('beforeunload', () => { if (state.meta) { addBookmark(true); savePosition(); } });
document.addEventListener('visibilitychange', () => { if (document.hidden && state.meta) { addBookmark(true); savePosition(); } });

/* ---------------- highlights + notes ---------------- */
function addHighlight(text, note) {
  if (!state.meta || !text) return;
  state.highlights.unshift({ chapter: state.currentChapter, sentence: state.sentenceIndex, text: text.slice(0, 400), note: note || '', at: Date.now() });
  state.highlights = state.highlights.slice(0, 200);
  try { localStorage.setItem('epubreader.hl.' + state.meta.id, JSON.stringify(state.highlights)); } catch (e) {}
  renderHighlights();
  toast('Highlighted');
}
function renderHighlights() {
  const ul = $('#highlightList');
  if (!ul) return;
  ul.innerHTML = '';
  state.highlights.forEach(h => {
    const li = el('li', null, '✎ ' + h.text.slice(0, 80) + (h.note ? ' — ' + h.note : ''));
    li.onclick = () => { loadChapter(h.chapter).then(() => { state.pendingSentence = h.sentence; state.sentenceIndex = h.sentence; buildSentenceSpans(); scrollToSentence(); }); closeDrawer('highlight-pick'); };
    ul.appendChild(li);
  });
}
function exportHighlights() {
  if (!state.meta) return;
  let out = (state.meta.title || 'Book') + ' — Highlights\n\n';
  state.highlights.forEach(h => { out += '• ' + h.text + (h.note ? '\n  Note: ' + h.note : '') + '\n\n'; });
  downloadText(out, (state.meta.title || 'book').replace(/[^\w\-]+/g, '_') + '-highlights.txt');
}
function downloadText(text, name) {
  const blob = new Blob([text], { type: 'text/plain' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

/* ---------------- mini dictionary (built-in, offline) ---------------- */
const MINI_DICT = {
  the: 'used to point to a specific person or thing', a: 'one; any', an: 'one; any', and: 'joining word', of: 'belonging to', to: 'towards', in: 'inside', is: 'exists; equals', it: 'that thing', you: 'the person spoken to', that: 'the one over there', he: 'a man or boy', she: 'a woman or girl', was: 'past of is', for: 'meant for', on: 'on top of', are: 'plural of is', with: 'together with', his: 'belonging to him', they: 'more than one person', i: 'myself', at: 'in a place', be: 'to exist', this: 'the one here', have: 'to own', from: 'starting at', or: 'either one', one: 'a single thing', had: 'past of have', by: 'near; through', word: 'a unit of language', but: 'however', not: 'no', what: 'which thing', all: 'everything', were: 'past of are', we: 'you and I', when: 'at what time', your: 'belonging to you', can: 'to be able to', said: 'spoke', there: 'in that place', use: 'to make use of', each: 'every one', which: 'what one', do: 'to perform', how: 'in what way', their: 'belonging to them', if: 'on condition that', will: 'going to', up: 'towards the top', other: 'different', about: 'concerning', out: 'outside', many: 'a large number', then: 'after that', them: 'those people', these: 'the ones here', so: 'therefore', some: 'a few', her: 'belonging to her', would: 'past of will', make: 'to create', like: 'similar to; to enjoy', him: 'that man', into: 'inside', time: 'the passing of hours', has: 'owns', look: 'to see', two: 'the number 2', more: 'a greater amount', write: 'to put words on paper', go: 'to move', see: 'to notice with the eyes', number: 'a count', no: 'not any', way: 'a path; a manner', could: 'was able to', people: 'human beings', my: 'belonging to me', than: 'compared with', first: 'before all others', water: 'the liquid we drink', been: 'past of be', call: 'to shout; to name', who: 'which person', oil: 'a slippery liquid', its: 'belonging to it', now: 'at this moment', find: 'to discover', long: 'not short', down: 'towards the ground', day: '24 hours', did: 'past of do', get: 'to obtain', come: 'to arrive', made: 'past of make', may: 'possibly', part: 'a piece of something', love: 'a deep feeling of care', life: 'being alive', night: 'the dark part of the day', story: 'a tale of events', book: 'a set of written pages', read: 'to look at words and understand them', listen: 'to hear with attention', voice: 'the sound a person makes when speaking', chapter: 'a part of a book', page: 'one side of a sheet in a book', friend: 'a person you like and trust', home: 'the place where you live', heart: 'the organ that pumps blood; the centre of feelings', light: 'brightness; not heavy', dark: 'without light', world: 'the earth and everything on it', hand: 'the part at the end of your arm', eye: 'the organ you see with', mind: 'the part of you that thinks', dream: 'images in sleep; a hope', truth: 'what is real and true', secret: 'something hidden', fear: 'being afraid', hope: 'wanting something to happen', smile: 'a happy face expression', tear: 'a drop from the eye when sad', memory: 'something remembered', message: 'words sent to someone', phone: 'a device for calling and messaging', midnight: '12 o’clock at night', sister: 'a female sibling', brother: 'a male sibling', mother: 'a female parent', father: 'a male parent', village: 'a small place where people live', river: 'a large stream of water', rain: 'water falling from the sky', fire: 'burning flames', wind: 'moving air', sky: 'the space above the earth', star: 'a bright point of light at night', moon: 'the bright object in the night sky', sun: 'the star that gives us daylight', road: 'a way for vehicles and people', door: 'an entrance', window: 'an opening to see outside', room: 'a part of a house', house: 'a building where people live', school: 'a place for learning', teacher: 'a person who teaches', student: 'a person who learns', question: 'something asked', answer: 'a reply', work: 'a job; effort', money: 'coins and notes used to buy things', morning: 'the early part of the day', evening: 'the late part of the day', today: 'this day', tomorrow: 'the next day', yesterday: 'the day before today'
};
function defineWord(word) {
  const w = (word || '').toLowerCase().replace(/[^a-z\u0c00-\u0c7f\u0900-\u097f]/g, '');
  if (!w) return null;
  return MINI_DICT[w] || null;
}

/* ---------------- themes / fonts / direction ---------------- */
function applyTheme() {
  document.body.dataset.theme = settings.theme;
  // v3.10.14 (user, 2026-12-24: white line at the bottom in dark
  // theme): the browser paints the gesture-bar strip from the
  // theme-color meta, which was fixed light. Follow the theme.
  try {
    const bg = getComputedStyle(document.body).getPropertyValue('--bg').trim();
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta && bg) meta.setAttribute('content', bg);
    document.documentElement.style.background = bg;
  } catch (e) {}
  document.querySelector('meta[name="theme-color"]').setAttribute('content', settings.theme === 'dark' ? '#171310' : settings.theme === 'white' ? '#f7f7f7' : '#f5eedd');
  // v3.1: sync the Lighting-tab theme swatches (white / cream / black)
  $$('#themeSwatches .swatch').forEach(b => b.classList.toggle('active', b.dataset.theme === settings.theme));
}
function applyFont() {
  document.body.classList.remove('font-serif', 'font-sans', 'font-telugu');
  document.body.classList.add('font-' + (settings.font || 'serif'));
  // v3.14.3: laptop/desktop text was too small — wide screens get a
  // larger scale at the same user step (setting still respected).
  const wide = window.innerWidth >= 1024;
  const fs = (wide ? [16, 18, 19, 21, 23] : [15, 17, 18, 20, 22])[clamp(settings.fontSize - 1, 0, 4)];
  const lh = [1.5, 1.7, 1.9][clamp(settings.lineSpacing - 1, 0, 2)];
  document.documentElement.style.setProperty('--fs', fs + 'px');
  document.documentElement.style.setProperty('--lh', lh);
  document.body.classList.toggle('large-text', !!settings.largeText);
  document.body.classList.toggle('high-contrast', !!settings.highContrast);
  // v3.1: sync the Text-tab controls — font circles, size/spacing % steppers, alignment
  $$('#fontPick .font-opt').forEach(b => b.classList.toggle('active', b.dataset.font === settings.font));
  const fsp = $('#fontSizePct'); if (fsp) fsp.textContent = [80, 90, 100, 115, 130][clamp(settings.fontSize - 1, 0, 4)] + '%';
  const lsp = $('#lineSpacingPct'); if (lsp) lsp.textContent = [100, 120, 140][clamp(settings.lineSpacing - 1, 0, 2)] + '%';
  const al = $('#setAlign'); if (al) al.value = settings.align || 'default';
  // v3.3 (item 6): text is JUSTIFIED by default — a real book page aligns
  // both edges, with hyphenation. 'left' is the only opt-out; 'default'
  // and 'justify' both mean justified book typesetting.
  const alignVal = settings.align === 'left' ? 'left' : 'justify';
  ['#pageContent', '#pageContent2'].forEach(sel => { const pc = $(sel); if (pc) pc.style.textAlign = alignVal; });
}
/* v3.1: reading brightness + night light (Lighting tab). The brightness
   overlay dims the page; the night-light overlay warms it. Both are cheap
   fixed overlays that never touch the text layout. */
function applyLighting() {
  const b = $('#brightOverlay'), n = $('#nightOverlay');
  if (b) b.style.opacity = (settings.brightnessOn && settings.brightness < 100) ? String(((100 - settings.brightness) / 100) * 0.6) : '0';
  if (n) n.style.opacity = settings.nightLight ? '1' : '0';
}
function cycleTheme() {
  const order = ['book', 'white', 'dark'];
  settings.theme = order[(order.indexOf(settings.theme) + 1) % order.length];
  saveSettings(); savePerBookSettings(); applyTheme();
  toast('Theme: ' + settings.theme);
}
function setDirection(dir) {
  settings.direction = dir === 'horizontal' ? 'horizontal' : 'vertical';
  saveSettings(); savePerBookSettings();
  const d = $('#setDirection'); if (d) d.value = settings.direction;
  renderChapter();
  toast(dir === 'horizontal' ? 'Horizontal page flip' : 'Vertical pages');
}

/* ---------------- screens ---------------- */
function showScreen(name) {
  $('#home').classList.toggle('hidden', name !== 'home');
  $('#reader').classList.toggle('hidden', name !== 'reader');
  if (name === 'home') { renderLibrary(); renderContinueCard(); renderStats(); renderFreeShelf(); }
  updateMiniPlayer();
}
/* v3.10.7 (user, 2026-12-24): back from a book goes to book
   selection — never closes the app — and listening continues in a
   small music-player capsule over the library. */
function goLibraryKeepPlaying() {
  if (state.meta) addBookmark(true);
  savePosition();
  showScreen('home');
}
function updateMiniPlayer() {
  const mp = $('#miniPlayer'); if (!mp) return;
  const homeVisible = !$('#home').classList.contains('hidden');
  const active = !!(state.meta && (state.playing || state.speaking || NEURAL.miniPaused));
  mp.classList.toggle('hidden', !(homeVisible && active));
  if (homeVisible && active) {
    const t = $('#miniTitle'); if (t) t.textContent = state.meta.title || 'Book';
    const c = $('#miniChapter');
    if (c) c.textContent = 'Chapter ' + (state.currentChapter + 1) + ' of ' + state.chapters.length + (state.playing ? ' · playing' : ' · paused');
    const b = $('#miniPlay'); if (b) b.textContent = state.playing ? '⏸' : '▶';
  }
}
function openReader() {
  try { if (!(history.state && history.state.reader)) history.pushState({ reader: true }, ''); } catch (e) {}
  // v3.10.16: immersive cover backdrop (top clear, fading down).
  try {
    const bd = $('#readerBackdrop'), rd = $('#reader');
    let cover = state.meta && state.meta.coverUrl;
    /* v3.10.22 (user, 2026-12-24): the book's own cover fills the
       screen; only when a book has NO cover does a title-text
       backdrop stand in. */
    if (!cover && state.meta && state.meta.title) {
      try {
        const c = document.createElement('canvas'); c.width = 720; c.height = 1080;
        const x = c.getContext('2d');
        const desk = getComputedStyle(document.body).getPropertyValue('--desk').trim() || '#0F2167';
        const g = x.createLinearGradient(0, 0, 0, 1080);
        g.addColorStop(0, desk); g.addColorStop(1, '#000000');
        x.fillStyle = g; x.fillRect(0, 0, 720, 1080);
        x.fillStyle = '#ffffff'; x.textAlign = 'center';
        x.font = 'bold 64px Georgia, serif';
        const words = String(state.meta.title).split(/\s+/);
        let line = '', ly = 300;
        for (const w of words) {
          if ((line + ' ' + w).trim().length > 16 && line) { x.fillText(line.trim(), 360, ly); ly += 82; line = w; }
          else line = (line + ' ' + w).trim();
        }
        if (line) x.fillText(line, 360, ly);
        if (state.meta.author) { x.font = '36px Georgia, serif'; x.globalAlpha = .85; x.fillText(state.meta.author, 360, ly + 90); }
        cover = c.toDataURL('image/png');
      } catch (e) {}
    }
    if (bd && cover) { bd.style.backgroundImage = 'url("' + cover + '")'; bd.classList.add('on'); rd.classList.add('immersive'); }
    else if (bd) { bd.classList.remove('on'); rd.classList.remove('immersive'); }
  } catch (e) {}
  showScreen('reader');
  document.body.classList.remove('focus-mode');
  // v3.2: paginate once the reader is actually visible — the open flow
  // paginates while the reader is still hidden (clientHeight 0), so only
  // now are the measurements real. Idempotent: nodes are re-attached from
  // state.pageNodes and repacked.
  if (state.meta) paginate();
}
function closeDrawer(reason) {
  // v3.6.3 (F68): instrumented, behaviour unchanged. The live report
  // says the drawer closes during playback with no tap — but every close
  // site in the code is a by-design user action (chapter / note /
  // bookmark / highlight pick, Go, Chapters toggle, ✕, Escape), no timer
  // or observer touches it, and the v3.4 scrim-tap cause is already fixed
  // (the scrim is inert). So there is NO in-code trigger to remove; the
  // reason log names the caller on a live repro — or shows no close at
  // all, which would prove a stale pre-v3.4 build, not a code path.
  // (FAILURE_LOG rule 77: never invent a fix for a failure with no caller.)
  $('#drawer').classList.remove('open'); $('#drawerScrim').classList.add('hidden');
  if (reason) { try { console.warn('[drawer] closed:', reason, 'v' + APP_VERSION); (window.__drawerCloses = window.__drawerCloses || []).push({ reason: reason, at: Date.now(), v: APP_VERSION }); } catch {} }
}
function openDrawer() {
  $('#drawer').classList.add('open'); $('#drawerScrim').classList.remove('hidden');
  // v3.6.5 (F85): instrumentation parity with closeDrawer — the "opens by
  // itself" half of the live report had NO instrumentation at all, so a
  // future live repro could not name its opener. The stack names the
  // caller (a stack through the #btnChapters handler = an accidental
  // toggle tap; anything else = a real caller). Behaviour unchanged.
  try { console.warn('[drawer] opened:', 'v' + APP_VERSION, new Error().stack.split('\n').slice(1, 4).join(' | ')); (window.__drawerOpens = window.__drawerOpens || []).push({ at: Date.now(), v: APP_VERSION, stack: new Error().stack }); } catch {}
}
// v3.6.3 (F70): focus mode changes the layout height, so the chapter is
// repaginated — and paginate() preserves the page INDEX only, so a repack
// can move the viewed page (the taller focus layout packs more text per
// page). The SENTENCE is the stable anchor across layouts: capture the
// first sentence of the page being viewed BEFORE the layout changes, and
// restore by sentence AFTER the repagination settles (the 120 ms debounced
// onFlipResize → paginate; 180 ms gives it room, and the order is safe
// either way — a later paginate preserves the restored page index).
// While narration plays, the spoken sentence is the anchor.
function focusAnchorSentence() {
  if (!state.meta) return 0;
  if (state.playing) return state.sentenceIndex;
  const nodes = state.pages[state.currentPage];
  if (nodes && nodes.length) {
    const para = Number(nodes[0].dataset.para);
    const si = state.sentences.findIndex(x => x.paraIdx === para);
    if (si >= 0) return si;
  }
  return state.sentenceIndex;
}
function focusRestoreAfterRepack(anchorSentence, chapter, onDone) {
  setTimeout(() => {
    if (!state.meta || state.currentChapter !== chapter) return;
    state.sentenceIndex = clamp(anchorSentence, 0, Math.max(0, state.sentences.length - 1));
    showPage(pageForSentence(state.sentenceIndex), true);
    savePosition();
    if (onDone) onDone();
  }, 180);
}
// v3.6.3 (F70): the anchor captured at ENTER — where the user was
// reading when focus was entered — and the focus-layout page holding it
// (set by the enter restore). The exit restores to THIS anchor, not to a
// fresh anchor from the focus page: one focus page holds more text than a
// normal page, so its first sentence belongs to an earlier normal page
// than the one the user entered from, and re-anchoring from it would pull
// the reader a page back (the F3b failure: 3/4 → 2/4).
let focusEnterAnchor = null;
let focusEnterFocusPage = -1;
function focusEnter() {
  const a = focusAnchorSentence(), ch = state.currentChapter;
  focusEnterAnchor = { chapter: ch, sentence: a };
  focusEnterFocusPage = -1;
  document.body.classList.add('focus-mode');
  focusRestoreAfterRepack(a, ch, () => { focusEnterFocusPage = state.currentPage; });
}
function focusExit() {
  // The anchor is the position the user was READING when they exit. While
  // narration plays, that is the spoken sentence (always current). While
  // just reading, it is the anchor captured at ENTER — unless the user
  // turned pages while in focus, in which case it is the first sentence
  // of the focus page they are on now.
  const ch = state.currentChapter;
  let a;
  if (state.playing) {
    a = state.sentenceIndex;
  } else if (focusEnterAnchor && focusEnterAnchor.chapter === ch && (focusEnterFocusPage < 0 || state.currentPage === focusEnterFocusPage)) {
    a = focusEnterAnchor.sentence;
  } else {
    a = focusAnchorSentence();
  }
  focusEnterAnchor = null; focusEnterFocusPage = -1;
  document.body.classList.remove('focus-mode');
  focusRestoreAfterRepack(a, ch);
}

/* ---------------- library UI ---------------- */
/* v3.6.6 (F91c): sizes under 1 MB read as KB (a 15 KB PDF is not "0.0 MB"). */
function fmtSize(bytes) {
  if (!bytes) return '';
  if (bytes < 1048576) return Math.round(bytes / 1024) + ' KB';
  return (bytes / 1048576).toFixed(1) + ' MB';
}
/* v3.10.8 (user, 2026-12-24): remove a book right from its library
   card — including entries whose file is already gone (the old
   blueprint entry), which the Storage panel never listed. */
async function deleteBookEverywhere(id) {
  await idbDelete('books', id).catch(() => {});
  try { if (window.caches) { const c = await caches.open(BOOK_CACHE); await c.delete(new Request(bookCacheKey(id))); } } catch (e) {}
  try { localStorage.removeItem('epubreader.bookmeta.' + id); } catch (e) {}
  const chs = await idbAll('chapters').catch(() => []);
  for (const c of chs.filter(c => c.key.indexOf(id + '::') === 0)) await idbDelete('chapters', c.key).catch(() => {});
  await idbClearAudioForBook(id).catch(() => {});
  if (state.meta && state.meta.id === id) { stopNarration(false); state.meta = null; }
  library = library.filter(b => b.id !== id); saveLibrary();
  renderLibrary(); renderContinueCard(); updateMiniPlayer();
  toast('Book removed');
}
/* ---------------- Free Books shelf (v3.14) ----------------
   Famous public-domain / openly-licensed books, hosted same-origin
   (books/*.epub on GitHub Pages) so download never hits CORS and
   costs nothing. Tap Listen/Read -> download once -> library ->
   narration with the existing voices. Share = deep link ?book=id. */
const FREE_BOOKS = [{"id": "te-kanyasulkam", "title": "Kanyasulkam (కన్యాశుల్కము)", "author": "Gurajada Apparao", "lang": "te", "file": "books/te-kanyasulkam.epub.b64", "source": "Internet Archive", "size": "413 KB", "cover": "covers/te-kanyasulkam.jpg.b64", "kids": false}, {"id": "te-ganapati", "title": "Ganapati (గణపతి)", "author": "Chilakamarti Lakshminarasimham", "lang": "te", "file": "books/te-ganapati.epub.b64", "source": "Internet Archive", "size": "468 KB", "cover": "covers/te-ganapati.jpg.b64", "kids": false}, {"id": "te-himabindu", "title": "Himabindu (హిమబిందు)", "author": "Adivi Bapiraju", "lang": "te", "file": "books/te-himabindu.epub.b64", "source": "Internet Archive", "size": "494 KB", "cover": "covers/te-himabindu.jpg.b64", "kids": false}, {"id": "te-narayanarao", "title": "Narayanarao (నారాయణరావు)", "author": "Adivi Bapiraju", "lang": "te", "file": "books/te-narayanarao.epub.b64", "source": "Internet Archive", "size": "512 KB", "cover": "covers/te-narayanarao.jpg.b64", "kids": false}, {"id": "hi-godan", "title": "Godan (गोदान)", "author": "Premchand", "lang": "hi", "file": "books/hi-godan.epub.b64", "source": "Internet Archive", "size": "697 KB", "cover": "covers/hi-godan.jpg.b64", "kids": false}, {"id": "hi-nirmala", "title": "Nirmala (निर्मला)", "author": "Premchand", "lang": "hi", "file": "books/hi-nirmala.epub.b64", "source": "Internet Archive", "size": "362 KB", "cover": "covers/hi-nirmala.jpg.b64", "kids": false}, {"id": "hi-gaban", "title": "Gaban (गबन)", "author": "Premchand", "lang": "hi", "file": "books/hi-gaban.epub.b64", "source": "Internet Archive", "size": "670 KB", "cover": "covers/hi-gaban.jpg.b64", "kids": false}, {"id": "en-pride-and-prejudice", "title": "Pride and Prejudice", "author": "Jane Austen", "lang": "en", "file": "books/en-pride-and-prejudice.epub.b64", "source": "Project Gutenberg", "size": "597 KB", "cover": "covers/en-pride-and-prejudice.jpg.b64", "kids": false}, {"id": "en-alice-in-wonderland", "title": "Alice's Adventures in Wonderland", "author": "Lewis Carroll", "lang": "en", "file": "books/en-alice-in-wonderland.epub.b64", "source": "Project Gutenberg", "size": "133 KB", "cover": "covers/en-alice-in-wonderland.jpg.b64", "kids": true}, {"id": "en-adventures-of-sherlock-holmes", "title": "The Adventures of Sherlock Holmes", "author": "Arthur Conan Doyle", "lang": "en", "file": "books/en-adventures-of-sherlock-holmes.epub.b64", "source": "Project Gutenberg", "size": "304 KB", "cover": "covers/en-adventures-of-sherlock-holmes.jpg.b64", "kids": false}, {"id": "en-frankenstein", "title": "Frankenstein", "author": "Mary Wollstonecraft Shelley", "lang": "en", "file": "books/en-frankenstein.epub.b64", "source": "Project Gutenberg", "size": "287 KB", "cover": "covers/en-frankenstein.jpg.b64", "kids": false}, {"id": "en-treasure-island", "title": "Treasure Island", "author": "Robert Louis Stevenson", "lang": "en", "file": "books/en-treasure-island.epub.b64", "source": "Project Gutenberg", "size": "267 KB", "cover": "covers/en-treasure-island.jpg.b64", "kids": true}, {"id": "en-little-women", "title": "Little Women", "author": "Louisa May Alcott", "lang": "en", "file": "books/en-little-women.epub.b64", "source": "Project Gutenberg", "size": "545 KB", "cover": "covers/en-little-women.jpg.b64", "kids": false}, {"id": "en-gitanjali", "title": "Gitanjali", "author": "Rabindranath Tagore", "lang": "en", "file": "books/en-gitanjali.epub.b64", "source": "Project Gutenberg", "size": "101 KB", "cover": "covers/en-gitanjali.jpg.b64", "kids": false}, {"id": "bn-devdas", "title": "Devdas (দেবদাস)", "author": "Sarat Chandra Chattopadhyay", "lang": "bn", "file": "books/bn-devdas.epub.b64", "source": "Internet Archive", "size": "166 KB", "cover": "covers/bn-devdas.jpg.b64", "kids": false}, {"id": "bn-palli-samaj", "title": "Palli Samaj (পল্লীসমাজ)", "author": "Sarat Chandra Chattopadhyay", "lang": "bn", "file": "books/bn-palli-samaj.epub.b64", "source": "Internet Archive", "size": "222 KB", "cover": "covers/bn-palli-samaj.jpg.b64", "kids": false}, {"id": "ta-ponniyin-selvan", "title": "Ponniyin Selvan (பொன்னியின் செல்வன்)", "author": "Kalki Krishnamurthy", "lang": "ta", "file": "books/ta-ponniyin-selvan.epub.b64", "source": "Internet Archive", "size": "3.2 MB", "cover": "covers/ta-ponniyin-selvan.jpg.b64", "kids": false}, {"id": "ta-bharathiyar-poems", "title": "Bharathiyar Poems (பாரதியார் கவிதைகள்)", "author": "Subramania Bharathiyar", "lang": "ta", "file": "books/ta-bharathiyar-poems.epub.b64", "source": "Internet Archive", "size": "554 KB", "kids": false}, {"id": "ur-diwan-e-ghalib", "title": "Diwan-e-Ghalib (دیوان غالب)", "author": "Mirza Ghalib", "lang": "ur", "file": "books/ur-diwan-e-ghalib.epub.b64", "source": "Internet Archive", "size": "1.2 MB", "cover": "covers/ur-diwan-e-ghalib.jpg.b64", "kids": false}, {"id": "es-don-quijote", "title": "Don Quijote", "author": "Miguel de Cervantes Saavedra", "lang": "es", "file": "books/es-don-quijote.epub.b64", "source": "Project Gutenberg", "size": "960 KB", "cover": "covers/es-don-quijote.jpg.b64", "kids": false}, {"id": "fr-comte-de-monte-cristo-t1", "title": "Le comte de Monte-Cristo, Tome I", "author": "Alexandre Dumas", "lang": "fr", "file": "books/fr-comte-de-monte-cristo-t1.epub.b64", "source": "Project Gutenberg", "size": "394 KB", "cover": "covers/fr-comte-de-monte-cristo-t1.jpg.b64", "kids": false}];
const FREE_KEY = 'epubreader.freebooks.v1';
function freeDownloaded() { try { return JSON.parse(localStorage.getItem(FREE_KEY) || '{}'); } catch (e) { return {}; } }
function freeMarkDownloaded(freeId, libId) { const m = freeDownloaded(); m[freeId] = libId; try { localStorage.setItem(FREE_KEY, JSON.stringify(m)); } catch (e) {} }
const FREE_GRAD = { te: 'linear-gradient(160deg,#7c2d12,#b45309)', hi: 'linear-gradient(160deg,#831843,#be185d)', en: 'linear-gradient(160deg,#0F2167,#1d4ed8)', kids: 'linear-gradient(160deg,#065f46,#059669)' };
const FREE_LANG = { te:'తెలుగు', hi:'हिन्दी', en:'English', ta:'தமிழ்', kn:'ಕನ್ನಡ', ml:'മലയാളം', bn:'বাংলা', mr:'मराठी', ur:'اردو', gu:'ગુજરાતી', pa:'ਪੰਜਾਬੀ', or:'ଓଡ଼ିଆ', as:'অসমীয়া', es:'Español', fr:'Français', de:'Deutsch', pt:'Português', it:'Italiano', ru:'Русский', ja:'日本語', ko:'한국어', zh:'中文', ar:'العربية' };
let freeFilter = 'all';
let freeIndex = 0;
let freePos = 0, freeTarget = 0, freeRaf = 0, freeAutoTimer = 0, freeHold = false;
const freeCoverCache = {};
async function freeCoverUrl(b) {
  if (!b.cover) return null;
  if (freeCoverCache[b.id]) return freeCoverCache[b.id];
  try {
    const res = await fetch(b.cover); if (!res.ok) return null;
    const txt = await res.text(); const bin = atob(txt.replace(/\s/g, ''));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const url = URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' }));
    freeCoverCache[b.id] = url; return url;
  } catch (e) { return null; }
}
function freeFiltered() { return FREE_BOOKS.filter(b => freeFilter === 'all' || b.lang === freeFilter); }
function renderFreeShelf() {
  const shelf = $('#freeShelf'); if (!shelf) return;
  const chips = $('#freeChips');
  if (chips) {
    const langs = [...new Set(FREE_BOOKS.map(b => b.lang))];
    chips.innerHTML = '';
    [['all', 'All'], ...langs.map(c => [c, FREE_LANG[c] || c.toUpperCase()])].forEach(([c, label]) => {
      const chip = el('button', 'lang-chip' + (freeFilter === c ? ' active' : ''), label);
      chip.onclick = () => { freeFilter = c; freeIndex = 0; freePos = 0; freeTarget = 0; renderFreeShelf(); };
      chips.appendChild(chip);
    });
  }
  const books = freeFiltered();
  freeIndex = Math.max(0, Math.min(freeIndex, books.length - 1));
  shelf.innerHTML = '';
  const stage = el('div', 'free-stage'); stage.id = 'freeStage';
  stage.setAttribute('role', 'listbox'); stage.setAttribute('aria-label', 'Free books carousel — swipe or tap a side book');
  stage.tabIndex = 0;
  books.forEach((b, i) => {
    const card = el('div', 'free-card' + (b.cover ? '' : ' no-cover')); card.dataset.freeId = b.id; card.dataset.idx = i;
    card.setAttribute('role', 'option');
    const cov = el('div', 'free-cover');
    cov.style.background = FREE_GRAD[b.kids ? 'kids' : b.lang] || ['linear-gradient(160deg,#164e63,#0891b2)','linear-gradient(160deg,#4a044e,#a21caf)','linear-gradient(160deg,#3f3f46,#71717a)','linear-gradient(160deg,#713f12,#ca8a04)'][[...b.lang].reduce((a,c)=>a+c.charCodeAt(0),0)%4];
    cov.appendChild(el('div', 'fc-lang', (FREE_LANG[b.lang] || b.lang) + (b.kids ? ' · Kids' : '')));
    cov.appendChild(el('div', 'fc-title', b.title));
    cov.appendChild(el('div', 'fc-author', b.author));
    if (b.cover) {
      const img = el('img', 'fc-img'); img.alt = b.title + ' cover'; img.draggable = false;
      freeCoverUrl(b).then(u => { if (u) img.src = u; else img.remove(); });
      cov.appendChild(img);
    }
    card.appendChild(cov);
    card.onclick = () => { if (i !== freeIndex) goFree(i); };
    stage.appendChild(card);
  });
  const prev = el('button', 'free-nav prev', '‹'); prev.setAttribute('aria-label', 'Previous book');
  const next = el('button', 'free-nav next', '›'); next.setAttribute('aria-label', 'Next book');
  prev.onclick = () => stepFree(-1);
  next.onclick = () => stepFree(1);
  shelf.appendChild(stage); shelf.appendChild(prev); shelf.appendChild(next);
  const detail = el('div', 'free-detail'); detail.id = 'freeDetail';
  shelf.appendChild(detail);
  // drag rotates the ring continuously; release snaps with dwell
  let dragX = null, dragPos = 0, dragMoved = 0, lastX = 0, vel = 0;
  stage.addEventListener('pointerdown', e => { dragX = e.clientX; lastX = e.clientX; dragPos = freePos; dragMoved = 0; vel = 0; freeHold = true; stopFreeAuto(); cancelAnimationFrame(freeRaf); try{stage.setPointerCapture(e.pointerId);}catch(err){} });
  stage.addEventListener('pointermove', e => {
    if (dragX === null) return;
    dragMoved = e.clientX - dragX; vel = e.clientX - lastX; lastX = e.clientX;
    const w = Math.min(220, stage.clientWidth * 0.52) || 180;
    freePos = dragPos - dragMoved / (w * 0.95);
    if (books.length < 7) freePos = Math.max(-0.35, Math.min(books.length - 0.65, freePos));
    layoutFreeCarousel();
  });
  const endDrag = () => {
    if (dragX === null) return;
    freeTarget = Math.round(freePos - vel / 60);
    if (books.length < 7) freeTarget = Math.max(0, Math.min(books.length - 1, freeTarget));
    dragX = null; freeHold = false; animateFree(); scheduleFreeAuto();
  };
  stage.addEventListener('pointerup', endDrag);
  stage.addEventListener('pointercancel', endDrag);
  stage.addEventListener('wheel', e => {
    if (Math.abs(e.deltaX) > Math.abs(e.deltaY) && Math.abs(e.deltaX) > 24) { e.preventDefault(); stepFree(e.deltaX > 0 ? 1 : -1); }
  }, { passive: false });
  stage.addEventListener('keydown', e => {
    if (e.key === 'ArrowRight') stepFree(1);
    if (e.key === 'ArrowLeft') stepFree(-1);
  });
  stage.addEventListener('pointerenter', () => { freeHold = true; stopFreeAuto(); });
  stage.addEventListener('pointerleave', () => { if (dragX === null) { freeHold = false; scheduleFreeAuto(); } });
  layoutFreeCarousel(); scheduleFreeAuto();
}
function freeWrapIndex(n) { return ((Math.round(freePos) % n) + n) % n; }
function goFree(i) {
  const n = freeFiltered().length; if (!n) return;
  if (n >= 7) { let d = i - freeWrapIndex(n); if (d > n / 2) d -= n; if (d < -n / 2) d += n; freeTarget = Math.round(freePos) + d; }
  else freeTarget = i;
  animateFree(); scheduleFreeAuto();
}
function stepFree(d) {
  const n = freeFiltered().length; if (!n) return;
  freeTarget = Math.round(freeTarget) + d;
  if (n < 7) freeTarget = Math.max(0, Math.min(n - 1, freeTarget));
  animateFree(); scheduleFreeAuto();
}
function animateFree() {
  cancelAnimationFrame(freeRaf);
  const tick = () => {
    const diff = freeTarget - freePos;
    if (Math.abs(diff) < 0.0015) { freePos = freeTarget; layoutFreeCarousel(); return; }
    freePos += diff * 0.075; // slow smooth ring rotation, ease-out dwell at centre
    layoutFreeCarousel();
    freeRaf = requestAnimationFrame(tick);
  };
  freeRaf = requestAnimationFrame(tick);
}
function stopFreeAuto() { clearTimeout(freeAutoTimer); }
function scheduleFreeAuto() {
  stopFreeAuto();
  if (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  if (freeFiltered().length < 7) return;
  freeAutoTimer = setTimeout(() => {
    const stage = $('#freeStage');
    const home = $('#home');
    if (!stage || freeHold || document.hidden || (home && home.classList.contains('hidden'))) { scheduleFreeAuto(); return; }
    const r = stage.getBoundingClientRect();
    if (r.bottom < 0 || r.top > innerHeight) { scheduleFreeAuto(); return; }
    freeTarget = Math.round(freeTarget) + 1; animateFree(); scheduleFreeAuto();
  }, 3800);
}
function layoutFreeCarousel() {
  const books = freeFiltered();
  const stage = $('#freeStage'); if (!stage || !books.length) return;
  const n = books.length;
  freeIndex = n >= 7 ? freeWrapIndex(n) : Math.max(0, Math.min(n - 1, Math.round(freePos)));
  const cardW = Math.min(220, stage.clientWidth * 0.52) || 180;
  // v3.14.4 horizontal carousel (user: circle la undhi, carousel kavali):
  // linear spacing, neighbours behind hero at the sides, gentle turn —
  // no ring/circle geometry visible.
  stage.querySelectorAll('.free-card').forEach(card => {
    let off = (+card.dataset.idx) - freePos;
    if (n >= 7) { off = ((off % n) + n * 1.5) % n - n / 2; }
    const abs = Math.abs(off);
    const x = off * cardW * 0.74;
    const z = -abs * 110;
    const rot = Math.max(-38, Math.min(38, -off * 30));
    const sc = Math.max(0.72, 1 - abs * 0.09);
    card.style.transform = 'translate(-50%,-50%) translateX(' + x.toFixed(1) + 'px) translateZ(' + z.toFixed(1) + 'px) rotateY(' + rot.toFixed(2) + 'deg) scale(' + sc.toFixed(3) + ')';
    card.style.zIndex = String(50 - Math.round(abs * 10));
    card.style.opacity = abs > 2.6 ? '0' : String(Math.max(0, Math.min(1, 2.8 - abs)));
    const blur = abs < 0.08 ? 0 : Math.min(5, (abs - 0.08) * 2.4);
    card.style.filter = 'blur(' + blur.toFixed(2) + 'px) brightness(' + Math.max(0.52, 1 - abs * 0.17).toFixed(3) + ') saturate(' + Math.max(0.7, 1 - abs * 0.13).toFixed(3) + ')';
    card.style.pointerEvents = abs > 2.6 ? 'none' : 'auto';
    card.classList.toggle('front', abs < 0.5);
    card.setAttribute('aria-selected', abs < 0.5 ? 'true' : 'false');
  });
  const detail = $('#freeDetail'); if (!detail) return;
  if (detail.dataset.idx === String(freeIndex) && detail.children.length) return;
  detail.dataset.idx = String(freeIndex);
  const b = books[freeIndex]; if (!b) { detail.innerHTML = ''; return; }
  const got = freeDownloaded();
  const inLib = got[b.id] && library.some(x => x.id === got[b.id]);
  detail.innerHTML = '';
  detail.appendChild(el('div', 'fd-title', b.title));
  detail.appendChild(el('div', 'fd-author', b.author + ' \u00b7 ' + (FREE_LANG[b.lang] || b.lang) + ' \u00b7 ' + (b.size || '')));
  const acts = el('div', 'free-actions');
  const listen = el('button', 'free-btn listen', '\u25b6 Listen');
  const read = el('button', 'free-btn', inLib ? 'Open' : 'Read');
  const share = el('button', 'free-btn free-share', '\u2197 Share'); share.setAttribute('aria-label', 'Share ' + b.title);
  listen.onclick = () => openFreeBook(b, true, listen);
  read.onclick = () => openFreeBook(b, false, read);
  share.onclick = () => shareFreeBook(b);
  acts.appendChild(listen); acts.appendChild(read); acts.appendChild(share);
  detail.appendChild(acts);
  detail.appendChild(el('div', 'free-src', (inLib ? '\u2713 In your library \u00b7 ' : '') + 'Source: ' + b.source + ' \u00b7 ' + (freeIndex + 1) + ' / ' + books.length));
}
async function openFreeBook(b, listen, btn) {
  const got = freeDownloaded();
  if (got[b.id] && library.some(x => x.id === got[b.id])) {
    pendingLangHint = b.lang;
    await reopenBook(got[b.id]);
    if (listen) setTimeout(() => { if (!state.playing) playNarration(); }, 700);
    return;
  }
  if (btn) { btn.disabled = true; btn.textContent = '0%'; }
  try {
    const res = await fetch(b.file);
    if (!res.ok) throw new Error('download ' + res.status);
    const total = +(res.headers.get('content-length') || 0);
    let blob;
    if (res.body && res.body.getReader) {
      const reader = res.body.getReader(); const chunks = []; let gotBytes = 0;
      for (;;) { const { done, value } = await reader.read(); if (done) break; chunks.push(value); gotBytes += value.length; if (btn && total) btn.textContent = Math.round(gotBytes / total * 100) + '%'; }
      blob = new Blob(chunks, { type: 'application/epub+zip' });
    } else blob = await res.blob();
    if (/\.b64$/.test(b.file)) { // books stored base64 (text-only push route)
      const txt = await blob.text(); const bin = atob(txt.replace(/\s/g, ''));
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      blob = new Blob([bytes], { type: 'application/epub+zip' });
    }
    const file = new File([blob], b.id + '.epub', { type: 'application/epub+zip' });
    pendingLangHint = b.lang;
    await handleFile(file);
    if (state.meta) freeMarkDownloaded(b.id, state.meta.id);
    renderFreeShelf();
    if (listen) setTimeout(() => { if (!state.playing && state.meta) playNarration(); }, 800);
  } catch (e) {
    console.error('free book download failed', e);
    toast('Could not download "' + b.title + '" — check connection and try again.');
    if (btn) { btn.disabled = false; btn.textContent = listen ? '▶ Listen' : 'Read'; }
  }
}
async function shareFreeBook(b) {
  const url = location.origin + location.pathname + '?book=' + encodeURIComponent(b.id);
  const text = '📚 ' + b.title + ' by ' + b.author + ' — free to read & listen in this app:';
  try {
    if (navigator.share) { await navigator.share({ title: b.title, text: text, url: url }); return; }
    throw new Error('no share');
  } catch (e) {
    try { await navigator.clipboard.writeText(text + ' ' + url); toast('Link copied — share it with your friends!'); }
    catch (e2) { toast(url, 6000); }
  }
}
function freeBookDeepLink() {
  try {
    const id = new URLSearchParams(location.search).get('book');
    if (!id) return;
    const b = FREE_BOOKS.find(x => x.id === id);
    if (!b) return;
    freeFilter = 'all'; freeIndex = Math.max(0, FREE_BOOKS.findIndex(x => x.id === id)); renderFreeShelf();
    toast('📚 ' + b.title + ' — opening your free book…', 3500);
    setTimeout(() => openFreeBook(b, false, null), 900);
  } catch (e) {}
}

function renderLibrary() {
  const list = $('#recentList');
  if (!list) return;
  list.innerHTML = '';
  if (!library.length) { list.appendChild(el('div', 'empty-note', t('noBooksYet'))); return; }
  library.forEach(b => {
    const card = el('button', 'book-card');
    card.dataset.bookId = b.id;
    if (b.coverUrl) { const img = el('img', 'book-cover'); img.src = b.coverUrl; img.alt = ''; card.appendChild(img); }
    else card.appendChild(el('div', 'book-cover-ph', '📖'));
    const meta = el('div', 'book-meta');
    meta.appendChild(el('div', 'book-title', b.title));
    meta.appendChild(el('div', 'book-author', b.author || ''));
    // v3.6.6 (F91c): the card distinguishes the kind + size, so a PDF and
    // an EPUB of the same title are visibly different entries:
    // `15% · EN · PDF · 15 KB`.
    const typeLabel = b.type === 'pdf' ? 'PDF' : (b.type === 'epub' ? 'EPUB' : '');
    const sizeLabel = fmtSize(b.size);
    const prog = b.chapters ? Math.round((b.progress || 0)) + '% · ' + (b.language || '').toUpperCase() + (typeLabel ? ' · ' + typeLabel : '') + (sizeLabel ? ' · ' + sizeLabel : '') : '';
    meta.appendChild(el('div', 'book-prog', prog));
    card.appendChild(meta);
    const del = el('span', 'book-del', '✕');
    del.title = 'Remove this book';
    del.onclick = (ev) => {
      ev.stopPropagation();
      if (del.dataset.armed === '1') { deleteBookEverywhere(b.id); return; }
      del.dataset.armed = '1'; del.textContent = 'Delete?'; del.classList.add('armed');
      setTimeout(() => { del.dataset.armed = ''; del.textContent = '✕'; del.classList.remove('armed'); }, 3000);
    };
    card.appendChild(del);
    card.onclick = () => reopenBook(b.id);
    list.appendChild(card);
  });
  // v3.6.6 (F91c): entries whose file is gone in BOTH stores render a
  // restore hint. Async (IDB cannot be read synchronously); loadBookFile
  // self-heals a one-store copy, so a marked entry is truly gone.
  markMissingLibraryFiles();
}
async function markMissingLibraryFiles() {
  for (const b of [...library]) {
    const rec = await loadBookFile(b.id).catch(() => null);
    if (rec && rec.data) continue;
    const card = document.querySelector('.book-card[data-book-id="' + b.id + '"]');
    if (card && !card.querySelector('.book-missing')) {
      const m = el('div', 'book-missing', '⚠ file missing — tap to restore');
      const meta = card.querySelector('.book-meta');
      if (meta) meta.appendChild(m);
    }
  }
}
function renderContinueCard() {
  const card = $('#continueCard');
  if (!card) return;
  const last = library[0];
  if (!last || (last.lastChapter == null && last.lastSentence == null)) { card.classList.add('hidden'); return; }
  card.classList.remove('hidden');
  $('#continueTitle').textContent = last.title + ' — ' + (last.author || '');
  $('#continuePos').textContent = 'Chapter ' + ((last.lastChapter || 0) + 1) + ' of ' + (last.chapters || '?') + ' · ' + (last.progress || 0) + '%';
  const cov = $('#continueCover');
  if (cov) { if (last.coverUrl) { cov.src = last.coverUrl; cov.classList.remove('hidden'); } else cov.classList.add('hidden'); }
  const fill = $('#continueBarFill');
  if (fill) fill.style.width = Math.min(100, Math.max(0, last.progress || 0)) + '%';
  const recapEl = $('#continueRecap');
  try {
    const auto = JSON.parse(localStorage.getItem('epubreader.auto.' + last.id) || 'null');
    // v3.6.3 (F71): the recap must belong to THIS card's book AND its
    // position — an auto-bookmark whose chapter/sentence disagree with the
    // library entry is stale (or cross-book) and is hidden, never shown.
    if (auto && auto.text && auto.chapter === last.lastChapter && auto.sentence === last.lastSentence) { recapEl.textContent = 'Last time you stopped here: "' + auto.text + '"'; recapEl.classList.remove('hidden'); }
    else recapEl.classList.add('hidden');
  } catch (e) { recapEl.classList.add('hidden'); }
  $('#btnContinue').onclick = () => reopenBook(last.id);
}
async function reopenBook(id) {
  // v3.6.3 (F69): same book-switch stop as handleFile — a reopened book
  // must never inherit the previous book's in-flight audio or a stale
  // playing flag.
  stopNarration();
  // v3.2 (F24): IndexedDB first, Cache API fallback — whichever holds the file.
  const rec = await loadBookFile(id);
  if (!rec || !rec.data) {
    // v3.6.2 (F62): not a toast — a dead end the user cannot recover from.
    // Show the overlay error with a "Pick the file again" button that
    // re-selects the same book (restoring it under the same library entry
    // id), plus a Close option.
    const entry = library.find(b => b.id === id);
    await askMissingBook(entry ? entry.title : '');
    return;
  }
  const entry = library.find(b => b.id === id);
  showLoad('Opening book…', 20);
  const token = ++loadToken;
  // v3.6.6 (F91b): capture the REQUESTED id + position BEFORE openPdf /
  // openEpub recompute the id — the old code trusted the recomputed id, so
  // a legacy-stored PDF opened under a new id while Continue still pointed
  // at the old one (the phantom entry). The restore below falls back to
  // the requested position when the new id has none.
  const requestedId = id;
  const requestedPos = loadPositionFor(id);
  try {
    if (rec.type === 'pdf') await openPdf(rec.data, entry ? entry.title + '.pdf' : 'book.pdf');
    else await openEpub(rec.data, entry ? entry.title + '.epub' : 'book.epub');
    if (token !== loadToken) return;
    // v3.6.6 (F91b): trust the REQUESTED id/pos, not the recomputed one.
    // Same id: the stored position under it. Different id (the migration
    // case): the new id's own stored position if it has one, else the
    // requested position captured before the open.
    const pos = state.meta.id === requestedId
      ? loadPositionFor(requestedId)
      : (loadPositionFor(state.meta.id) || requestedPos);
    if (pos) {
      await loadChapter(pos.chapter || 0);
      state.pendingSentence = pos.sentence || 0;
      state.sentenceIndex = clamp(pos.sentence || 0, 0, Math.max(0, state.sentences.length - 1));
      // v3.6.5 (A-RELOAD): loadChapter() above resets sentenceIndex to 0
      // and its trailing savePosition() CLOBBERS the stored pos to 0 — the
      // in-memory index is restored correctly, so in-session Continue looks
      // right, but the STORED pos is 0, so a full reload loses the place
      // (v3.6.4 live: PDF 2/13 -> 0/13 after reload; the EPUB only survived
      // because beforeunload happened to re-save the in-memory index).
      // Re-save now, so the stored position IS the restored one.
      savePosition();
      buildSentenceSpans(); scrollToSentence();
    } else {
      await loadChapter(nextNarratableChapter(0) || 0);
    }
    // v3.6.6 (F91b): self-heal — if the open left no stored file under the
    // (possibly new) id, save the bytes already in hand. Guarded to run
    // only when the lookup is null, so a healthy open never re-saves.
    if (token === loadToken) {
      const check = await loadBookFile(state.meta.id).catch(() => null);
      if (!check || !check.data) await saveBookFile(state.meta, state.bookType === 'pdf', rec.data).catch(() => {});
    }
    if (token !== loadToken) return;
    hideLoad();
    openReader();
    startPreload();
    updateAudioBar();
    prepareVoiceForBook();   // v3: auto-download the book's language
  } catch (e) { if (token === loadToken) showLoadError('Could not reopen book: ' + e.message); }
}

/* ---------------- loading overlay (v3): never hangs, always a way out ---------------- */
let loadToken = 0;
let lastFile = null;
function showLoad(msg, pct) {
  const ov = $('#loadOverlay'); if (!ov) return;
  ov.classList.remove('hidden');
  $('#loadMsg').textContent = msg || 'Loading…';
  $('#loadFill').style.width = (pct || 0) + '%';
  $('#btnLoadRetry').classList.add('hidden');
}
function setLoadProgress(pct, msg) {
  const ov = $('#loadOverlay'); if (!ov || ov.classList.contains('hidden')) return;
  if (msg) $('#loadMsg').textContent = msg;
  $('#loadFill').style.width = (pct || 0) + '%';
}
function showLoadError(msg) {
  const ov = $('#loadOverlay'); if (!ov) return;
  ov.classList.remove('hidden');
  $('#loadMsg').textContent = msg;
  $('#loadFill').style.width = '100%';
  $('#btnLoadRetry').classList.remove('hidden');
  toast(msg);
}
// v3.6.2 (F62 — "book ledhu no longer available"): a failed save is LOUD
// and recoverable, not a toast. Shows the persistent overlay error with the
// real error name and waits for the user's choice: Retry save, Open anyway
// (read now; Continue will not work), or Cancel (stay on the home screen).
// Resolves to 'retry' | 'open' | 'cancel'. The overlay buttons are rewired
// for this one decision and restored when it settles, so the generic
// showLoadError / Retry behaviour is untouched.
function askSaveFailure(errName) {
  return new Promise(resolve => {
    const ov = $('#loadOverlay');
    const retry = $('#btnLoadRetry');
    const openAnyway = $('#btnLoadOpenAnyway');
    const cancel = $('#btnLoadCancel');
    if (!ov || !retry) { resolve('open'); return; }
    ov.classList.remove('hidden');
    $('#loadMsg').textContent = 'Could not save this book for later (' + errName + '). It is open in memory only — Continue will not work after you leave.';
    $('#loadFill').style.width = '100%';
    const origRetry = retry.onclick;
    const origCancel = cancel ? cancel.onclick : null;
    const cleanup = () => {
      retry.onclick = origRetry;
      if (cancel) cancel.onclick = origCancel;
      if (openAnyway) { openAnyway.onclick = null; openAnyway.classList.add('hidden'); }
      retry.textContent = '↻ Retry';
    };
    retry.textContent = '↻ Retry save';
    retry.classList.remove('hidden');
    retry.onclick = () => { cleanup(); hideLoad(); resolve('retry'); };
    if (openAnyway) {
      openAnyway.classList.remove('hidden');
      openAnyway.onclick = () => { cleanup(); resolve('open'); };
    }
    if (cancel) {
      cancel.classList.remove('hidden');
      cancel.onclick = () => { cleanup(); hideLoad(); resolve('cancel'); };
    }
  });
}
// v3.6.2 (F62): a missing stored file is a dead end no more. Shows the
// persistent overlay error with a "Pick the file again" button that opens
// the file picker — re-picking the same book restores it (for EPUBs and
// already-migrated PDFs under the same library entry id, the id being a
// hash of title+author(+type), and registerBook updates the existing entry
// instead of duplicating it). v3.6.6 (F91) correction to the old comment:
// a legacy PDF stored under the old hash is migrated to the type-suffixed
// id at startup, so a re-pick after migration restores under the NEW id —
// the library entry was already re-keyed, so no duplicate appears either
// way. Plus a Close option. The picker is opened synchronously inside
// the button tap (a user gesture), not after the await. Resolves to
// 'repick' | 'close'.
function askMissingBook(title) {
  return new Promise(resolve => {
    const ov = $('#loadOverlay');
    const retry = $('#btnLoadRetry');
    const cancel = $('#btnLoadCancel');
    if (!ov || !retry) { resolve('close'); return; }
    ov.classList.remove('hidden');
    $('#loadMsg').textContent = 'Book file is no longer stored — "' + (title || 'this book') + '" was removed from this device. Pick the file again to restore it.';
    $('#loadFill').style.width = '100%';
    const origRetry = retry.onclick;
    const origCancel = cancel ? cancel.onclick : null;
    const cleanup = () => {
      retry.onclick = origRetry;
      if (cancel) cancel.onclick = origCancel;
      retry.textContent = '↻ Retry';
    };
    retry.textContent = '📂 Pick the file again';
    retry.classList.remove('hidden');
    retry.onclick = () => {
      cleanup(); hideLoad();
      const fi = $('#fileInput');
      if (fi) fi.click();
      resolve('repick');
    };
    if (cancel) {
      cancel.classList.remove('hidden');
      cancel.onclick = () => { cleanup(); hideLoad(); resolve('close'); };
    }
  });
}
function hideLoad() {
  const ov = $('#loadOverlay'); if (ov) ov.classList.add('hidden');
}
/* ---------------- open book flow ---------------- */
async function handleFile(file) {
  if (!file) return;
  // v3.6.3 (F69): stop the previous book's narration FIRST — a full
  // stop, not just the audio kill. Switching books never stopped the old
  // speakCurrent loop — its in-flight Google chunks kept playing audibly
  // over the new book (the live Hindi test heard leftover Telugu audio on
  // the first Play press). stopNeural alone would kill the audio but leave
  // state.playing === true, so the next Play press would just pause
  // instead of playing; stopNarration resets playing + the buttons too
  // (and calls stopNeural, which bumps the tokens and pauses every pooled
  // <audio> element via gtReleaseAll). It also saves the old book's
  // position before the switch.
  stopNarration();
  lastFile = file;
  const name = file.name || 'book';
  const isPdf = /\.pdf$/i.test(name) || file.type === 'application/pdf';
  const isEpub = /\.epub$/i.test(name) || file.type === 'application/epub+zip';
  if (!isPdf && !isEpub) { toast('Please pick an EPUB or PDF file'); return; }
  const token = ++loadToken;
  showLoad('Opening ' + (isPdf ? 'PDF' : 'book') + '…', 5);
  // a stalled load fails CLEANLY after 30s with a retry — it never hangs
  const loadTimer = setTimeout(() => {
    if (token === loadToken) showLoadError('Opening is taking too long — your connection may be slow. Try again.');
  }, 30000);
  try {
    const buf = await file.arrayBuffer();
    if (token !== loadToken) { clearTimeout(loadTimer); return; }
    setLoadProgress(30, 'Reading the file…');
    await sleep(0); // yield so the progress bar actually paints
    let meta;
    if (isPdf) meta = await openPdf(buf, name);
    else meta = await openEpub(buf, name);
    if (token !== loadToken) { clearTimeout(loadTimer); return; }
    setLoadProgress(70, 'Building chapters…');
    // v3.1 (Continue fix): the EPUB file itself MUST be persisted before the
    // reader opens. The v3 fire-and-forget put silently swallowed failures,
    // so "Continue" later found no file. Now we AWAIT it and READ IT BACK;
    // if it fails we tell the user plainly instead of pretending it saved.
    // v3.2 (F24): if IndexedDB itself cannot store the book, saveBookFile
    // falls back to the Cache API and says which store held it — the error
    // name is shown, never swallowed into a generic message.
    setLoadProgress(80, 'Saving the book for later…');
    const saved = await saveBookFile(meta, isPdf, buf);
    if (!saved.ok) {
      console.error('book persist failed', saved.error, saved.cacheError);
      // v3.6.2 (F62): a failed save must be LOUD and recoverable — the old
      // code toasted and opened the reader anyway, so the user never saw
      // the failure and "Continue" later dead-ended with "Book file is no
      // longer stored". Clear the 30 s timer first (the user is deciding,
      // not waiting on a load) and wait for their choice: Retry save,
      // Open anyway (read now; Continue will not work), or Cancel.
      clearTimeout(loadTimer);
      const errName = (saved.error && saved.error.name) || (saved.cacheError && saved.cacheError.name) || 'storage error';
      const choice = await askSaveFailure(errName);
      if (token !== loadToken) return;
      if (choice === 'retry') { handleFile(lastFile); return; }
      if (choice === 'cancel') { hideLoad(); return; }
      // 'open' — continue below; the user was told Continue will not work.
      toast('Opened without saving — Continue will not work for this book');
    } else if (saved.via === 'cache') {
      console.warn('book saved to offline cache; IndexedDB failed:', saved.idbError);
      toast('Book saved to offline cache — Continue will work.');
    }
    try { localStorage.removeItem('epubreader.pos.' + meta.id); } catch (e) {}
    try { localStorage.removeItem('epubreader.auto.' + meta.id); } catch (e) {}
    await loadChapter(nextNarratableChapter(0) || 0);
    if (token !== loadToken) { clearTimeout(loadTimer); return; }
    setLoadProgress(100, 'Ready');
    clearTimeout(loadTimer);
    hideLoad();
    openReader();
    startPreload();
    updateAudioBar();
    prepareVoiceForBook();   // v3: the book's language downloads NOW, top bar
    migrateLegacyPdfEntries().catch(() => {}); // v3.6.6 (F91a): re-run after an upload — a re-uploaded book must not resurrect a stale legacy PDF entry
    if (isPdf) {
      toast('PDF converted — starting read-aloud');
      setTimeout(() => playFromStart(), 600);
    }
  } catch (e) {
    clearTimeout(loadTimer);
    if (token !== loadToken) return;
    console.error(e);
    showLoadError('Could not open this file: ' + (e.message || e));
  }
}

/* ---------------- search in book ---------------- */
async function searchBook(q) {
  const res = $('#searchResults');
  res.innerHTML = '';
  q = (q || '').trim();
  if (q.length < 2) return;
  const hits = [];
  for (let i = 0; i < state.chapters.length && hits.length < 20; i++) {
    const rec = await loadChapterText(i).catch(() => null);
    if (!rec) continue;
    rec.paras.forEach((p, pi) => {
      if (p.text && p.text.toLowerCase().indexOf(q.toLowerCase()) >= 0 && hits.length < 20) {
        hits.push({ ch: i, text: p.text });
      }
    });
  }
  if (!hits.length) { res.appendChild(el('div', null, 'No matches')); return; }
  hits.forEach(h => {
    const d = el('div', null, (state.chapters[h.ch] ? state.chapters[h.ch].title : '') + ' — ' + h.text.slice(0, 80));
    d.onclick = async () => {
      await loadChapter(h.ch);
      closeDrawer('search-pick');
      const ql = q.toLowerCase();
      const idx = state.sentences.findIndex(sn => (sn.text || '').toLowerCase().indexOf(ql) >= 0);
      if (idx >= 0) { state.sentenceIndex = idx; buildSentenceSpans(); scrollToSentence(); savePosition(); }
    };
    res.appendChild(d);
  });
}

/* ---------------- selection menu (define / hear / highlight / copy) ---------------- */
let selText = '';
document.addEventListener('selectionchange', () => {
  const sel = window.getSelection();
  const menu = $('#selectionMenu');
  if (!sel || sel.isCollapsed || !sel.toString().trim()) { menu.classList.add('hidden'); return; }
  const range = sel.getRangeAt(0);
  const area = $('#pageContent');
  if (!area.contains(range.commonAncestorContainer)) { menu.classList.add('hidden'); return; }
  selText = sel.toString().trim();
  const r = range.getBoundingClientRect();
  menu.style.left = clamp(r.left, 8, window.innerWidth - 260) + 'px';
  menu.style.top = clamp(r.top - 48, 8, window.innerHeight - 60) + 'px';
  menu.classList.remove('hidden');
});
$('#selectionMenu') && $('#selectionMenu').addEventListener('click', ev => {
  const act = ev.target.dataset && ev.target.dataset.act;
  if (!act || !selText) return;
  const popup = $('#definePopup');
  if (act === 'copy') { navigator.clipboard && navigator.clipboard.writeText(selText).catch(() => {}); toast('Copied'); }
  if (act === 'hear') {
    const lang = state.meta ? state.meta.language : 'en';
    pauseNarration();
    speakNeural(selText, lang, { rate: 1 }).catch(() => toast('Voice needs one download — connect to the internet once, then it works offline.'));
  }
  if (act === 'highlight') {
    const note = prompt('Add a note (optional):', '') || '';
    addHighlight(selText, note);
  }
  // v3.4 (fix I): a Note action on the selection menu — the tap/click path
  // to create a note. Long-press (touch & hold) also works, but a mouse
  // cannot long-press, so without this there was no way to add a note
  // with a tap/click at all.
  if (act === 'note') {
    // v3.6.3 (F72): the in-app composer, not a native prompt.
    showNoteComposer(selText);
  }
  if (act === 'define') {
    const def = defineWord(selText);
    popup.innerHTML = '<h4>' + esc(selText) + '</h4>' +
      (def ? '<p>' + esc(def) + '</p>' : '<p>Not in the offline dictionary. <a href="https://www.google.com/search?q=define+' + encodeURIComponent(selText) + '" target="_blank" rel="noopener">Search online</a> (needs internet).</p>');
    popup.classList.remove('hidden');
    const r = $('#selectionMenu').getBoundingClientRect();
    popup.style.left = clamp(r.left, 8, window.innerWidth - 340) + 'px';
    popup.style.top = clamp(r.bottom + 8, 8, window.innerHeight - 160) + 'px';
    setTimeout(() => popup.classList.add('hidden'), 9000);
  }
  $('#selectionMenu').classList.add('hidden');
  window.getSelection().removeAllRanges();
});

/* ---------------- tap-to-hear: tap a WORD to hear it, tap a paragraph to narrate from there ---------------- */
const pageClickHandler = ev => {
  // v3.2: a drag-curl release is not a tap — never speak a word for it.
  if (suppressClick) return;
  /* v3.11.0 (Apple Books): margin taps turn the page. */
  if (perView() === 1 && !window.getSelection().toString()) {
    const r = ev.currentTarget.getBoundingClientRect();
    const x = (ev.clientX - r.left) / Math.max(1, r.width);
    if (x < 0.14) { const b = $('#btnPagePrev'); if (b) b.click(); return; }
    if (x > 0.86) { const b = $('#btnPageNext'); if (b) b.click(); return; }
  }
  const wEl = ev.target.closest('.w');
  if (wEl && wEl.textContent) {
    const lang = state.meta ? state.meta.language : 'en';
    pauseNarration();
    speakNeural(wEl.textContent, lang, { rate: 1 }).catch(() => {});
    return;
  }
  const sEl = ev.target.closest('.sentence');
  if (sEl) return;
  const p = ev.target.closest('[data-para]');
  if (!p) return;
  const pi = Number(p.dataset.para);
  const idx = state.sentences.findIndex(s => s.paraIdx === pi);
  if (idx < 0) return;
  clearSentenceSpans();
  state.sentenceIndex = idx;
  if (!state.playing) playNarration();
  else { stopNeural(); state.speaking = false; clearTimeout(pauseTimer); buildSentenceSpans(); scrollToSentence(); speakCurrent(); }
};
// v3.2: tap-to-hear works on BOTH page panels in two-page mode.
$('#pageContent').addEventListener('click', pageClickHandler);
$('#pageContent2').addEventListener('click', pageClickHandler);

/* ---------------- backup / restore / storage / voices ---------------- */
function backupLibrary() {
  const data = { app: 'offline-epub-reader', version: 3, at: new Date().toISOString(), settings, library, positions: {}, bookmarks: {}, highlights: {} };
  library.forEach(b => {
    try { data.positions[b.id] = JSON.parse(localStorage.getItem('epubreader.pos.' + b.id) || 'null'); } catch (e) {}
    try { data.bookmarks[b.id] = JSON.parse(localStorage.getItem('epubreader.bm.' + b.id) || '[]'); } catch (e) {}
    try { data.highlights[b.id] = JSON.parse(localStorage.getItem('epubreader.hl.' + b.id) || '[]'); } catch (e) {}
  });
  downloadText(JSON.stringify(data, null, 2), 'epub-reader-backup.json');
  toast('Backup downloaded (book files are not included — re-open books after restore)');
}
async function restoreLibrary(file) {
  try {
    const data = JSON.parse(await file.text());
    if (data.settings) { settings = Object.assign({}, defaults, data.settings); saveSettings(); applyTheme(); applyFont(); applyI18n(); }
    if (Array.isArray(data.library)) {
      data.library.forEach(b => {
        if (!library.find(x => x.id === b.id)) library.push(b);
        if (data.positions && data.positions[b.id]) localStorage.setItem('epubreader.pos.' + b.id, JSON.stringify(data.positions[b.id]));
        if (data.bookmarks && data.bookmarks[b.id]) localStorage.setItem('epubreader.bm.' + b.id, JSON.stringify(data.bookmarks[b.id]));
        if (data.highlights && data.highlights[b.id]) localStorage.setItem('epubreader.hl.' + b.id, JSON.stringify(data.highlights[b.id]));
      });
      saveLibrary(); renderLibrary(); renderContinueCard();
    }
    toast('Library restored — re-open each book file once to listen again');
  } catch (e) { toast('Restore failed: ' + e.message); }
}
async function renderStoragePanel() {
  const p = $('#storagePanel');
  const est = await (navigator.storage && navigator.storage.estimate ? navigator.storage.estimate() : Promise.resolve({})).catch(() => ({}));
  const books = await idbAll('books').catch(() => []);
  // v3.3 (F35): count books from BOTH stores (IndexedDB + the Cache API
  // fallback) as a union by id — the old code counted IndexedDB only, so a
  // book held only in the cache showed as "No books cached yet" while its
  // library card insisted the file was stored.
  const cacheBooks = [];
  try {
    if (window.caches) {
      const cache = await caches.open(BOOK_CACHE);
      const keys = await cache.keys();
      for (const k of keys) {
        const id = decodeURIComponent(new URL(k.url).pathname.split('/').pop() || '');
        if (id && !books.some(b => b.id === id)) {
          let bm = null;
          try { bm = JSON.parse(localStorage.getItem('epubreader.bookmeta.' + id) || 'null'); } catch (e) {}
          const buf = await bookCacheGet(id).catch(() => null);
          cacheBooks.push({ id, title: (bm && bm.title) || id, data: buf ? { byteLength: buf.byteLength } : null, viaCache: true });
        }
      }
    }
  } catch (e) {}
  const all = books.concat(cacheBooks);
  let html = '<h3>Storage</h3>';
  html += '<p>Used: ' + ((est.usage || 0) / 1048576).toFixed(1) + ' MB of ' + ((est.quota || 0) / 1073741824).toFixed(1) + ' GB available.</p>';
  if (!all.length) html += '<p>No books cached yet.</p>';
  all.forEach(b => {
    html += '<div class="row"><span>' + esc(b.title || b.id) + ' — ' + (fmtSize(b.data ? b.data.byteLength : 0) || '0 KB') + (b.viaCache ? ' (offline cache)' : '') + '</span><button class="mini-btn" data-del="' + esc(b.id) + '">Delete</button></div>';
  });
  p.innerHTML = html;
  p.classList.remove('hidden');
  p.querySelectorAll('[data-del]').forEach(btn => {
    btn.onclick = async () => {
      const id = btn.dataset.del;
      await idbDelete('books', id).catch(() => {});
      // v3.3 (F35): a book may live in the Cache API fallback too — delete
      // that copy as well, or "Delete" leaves the file behind.
      try { if (window.caches) { const c = await caches.open(BOOK_CACHE); await c.delete(new Request(bookCacheKey(id))); } } catch (e) {}
      try { localStorage.removeItem('epubreader.bookmeta.' + id); } catch (e) {}
      const chs = await idbAll('chapters').catch(() => []);
      for (const c of chs.filter(c => c.key.indexOf(id + '::') === 0)) await idbDelete('chapters', c.key).catch(() => {});
      await idbClearAudioForBook(id).catch(() => {});
      library = library.filter(b => b.id !== id); saveLibrary();
      renderLibrary(); renderContinueCard(); renderStoragePanel();
      toast('Book removed from storage');
    };
  });
}
function voiceEngineLabel(lang) {
  const code = langCode(lang);
  const choice = voiceChoiceFor(code);
  if (choice.indexOf('piper:') === 0) {
    const v = PIPER_VOICES.find(x => x.id === choice.slice(6));
    if (v) return 'Natural voice: ' + v.name + ' · downloaded, works offline';
  }
  if (choice === 'prabhat') return 'Natural online voice: Prabhat (Indian English) · device voice offline';
  if (choice === 'neerja' || (choice === 'auto' && code === 'en')) return 'Natural online voice: Neerja (Indian English) · device voice offline';
  if (choice === 'google') return 'Natural online voice' + (code === 'en' ? ' (' + googleLangTag(code) + ')' : '') + ' · device voice offline';
  const v = deviceVoiceFor(lang);
  return v ? ('Phone voice: ' + v.name + (v.localService ? ' · works offline' : '')) : 'No voice on this phone yet';
}
let voicePanelLang = null;
const VOICE_LANG_NAMES = { en:'English', te:'తెలుగు Telugu', hi:'हिन्दी Hindi', ta:'தமிழ் Tamil', kn:'ಕನ್ನಡ Kannada', ml:'മലയാളം Malayalam', bn:'বাংলা Bengali', mr:'मराठी Marathi', ur:'اردو Urdu', gu:'ગુજરાતી Gujarati', pa:'ਪੰਜਾਬੀ Punjabi', or:'ଓଡ଼ିଆ Odia', as:'অসমীয়া Assamese', es:'Español', fr:'Français', de:'Deutsch', pt:'Português', it:'Italiano', ru:'Русский', ja:'日本語', ko:'한국어', zh:'中文', ar:'العربية' };
async function updateVoicePanel() {
  const p = $('#voicePanel');
  if (!p) return;
  refreshDeviceVoices();
  const reg = regionInfo();
  const status = NEURAL.status ? '<p class="voice-status">' + esc(NEURAL.status) + '</p>' : '';
  let html = '<h3>Voices</h3>' +
    '<p>Auto: online, a natural voice reads; offline, your downloaded voice reads first, phone voice only if needed.</p>' +
    '<p>Region: <b>' + esc(reg.region) + '</b> (from timezone ' + esc(reg.tz || '—') + '). English uses ' + esc(googleLangTag('en')) + '.</p>' +
    (state.meta ? '<p>Detected book language: <b>' + esc(langDisplayName(state.meta.language)) + '</b>' + (state.currentLang && state.currentLang !== langCode(state.meta.language) ? ' · this line: <b>' + esc(langDisplayName(state.currentLang)) + '</b>' : '') + '</p>' : '');
  // v3.14: language first — chips, then ONLY that language's voices.
  const langSet = new Set(['te', 'hi', 'en']);
  FREE_BOOKS.forEach(b => langSet.add(b.lang));
  DEVICE_VOICES.forEach(v => { if (v.lang) langSet.add(v.lang.toLowerCase().slice(0, 2)); });
  if (state.meta && state.meta.language) langSet.add(langCode(state.meta.language));
  if (!voicePanelLang || !langSet.has(voicePanelLang)) {
    voicePanelLang = (state.meta && state.meta.language && langSet.has(langCode(state.meta.language)))
      ? langCode(state.meta.language) : (regionInfo().region === 'IN' ? 'te' : (langSet.has(settings.uiLang) ? settings.uiLang : 'en'));
  }
  const ordered = [...langSet].sort((a, b) => {
    const rank = c => c === voicePanelLang ? 0 : (['te','hi','en'].indexOf(c) >= 0 ? 1 + ['te','hi','en'].indexOf(c) : 5);
    return rank(a) - rank(b) || a.localeCompare(b);
  });
  html += '<p><b>1 · Choose language</b></p><div class="lang-chips">' +
    ordered.map(c => '<button type="button" class="lang-chip' + (c === voicePanelLang ? ' active' : '') + '" data-vlang-chip="' + c + '">' + esc(VOICE_LANG_NAMES[c] || c.toUpperCase()) + '</button>').join('') +
    '</div><p><b>2 · Choose voice</b></p>';
  for (const [code, label] of [[voicePanelLang, VOICE_LANG_NAMES[voicePanelLang] || voicePanelLang.toUpperCase()]]) {
    const choice = voiceChoiceFor(code);
    const current = deviceVoiceFor(code);
    html += '<p><b>' + label + '</b></p><div class="voice-pick-list">';
    const opt = (val, text) => '<button type="button" class="voice-pick' + (choice === val ? ' active' : '') +
      '" data-choice-lang="' + code + '" data-choice="' + val + '">' + (choice === val ? '✓ ' : '') + esc(text) + '</button>';
    html += opt('auto', code === 'en' ? 'Auto — Neerja natural online, phone voice offline' : 'Auto — natural online, downloaded voice offline');
    if (code === 'en') {
      html += opt('neerja', 'Neerja — Indian English natural · Online');
      html += opt('prabhat', 'Prabhat — Indian English natural (male) · Online');
    }
    html += opt('google', (code === 'en' ? 'Google voice (' + googleLangTag(code) + ') · Online' : 'Natural online voice · Online'));
    html += opt('device', 'Phone voice' + (current ? ': ' + current.name : ' (none yet)') + ' · Offline');
    if (code === 'te') {
      for (const v of PIPER_VOICES) {
        const dl = await piperDownloaded(v.id);
        if (!dl) {
          html += opt('piper:' + v.id, v.name + ' · Download ' + v.mb + ' MB once');
          html += '<button type="button" class="voice-pick" data-dl="' + v.id + '">⬇ Download ' + esc(v.name) + ' (' + v.mb + ' MB + ' + PIPER_RUNTIME_MB + ' MB engine, once)</button>';
        } else {
          html += '<div class="voice-row">' + opt('piper:' + v.id, v.name + ' · Downloaded ✓ offline') +
            '<button type="button" class="voice-del" data-del="' + v.id + '" aria-label="Delete ' + esc(v.name) + ' download" title="Delete download">🗑</button></div>';
        }
      }
      const gsel = settings.piperGoogleSpeaker || 0;
      html += '<button type="button" class="voice-pick" id="googleTeToggle">' + (googleTeOpen ? '▾' : '▸') + ' Google Telugu voices — selected: ' + esc(googleTeName(gsel)) + '</button>';
      if (googleTeOpen) {
        html += GOOGLE_TE_SPEAKERS.map((code2, i) =>
          '<button type="button" class="voice-pick' + (i === gsel ? ' active' : '') + '" data-gspeaker="' + i + '">' +
          (i === gsel ? '✓ ' : '') + esc(googleTeName(i)) + ' · ' + esc(code2) + ' · tap to hear</button>').join('');
      }
    }
    html += '</div>';
    const seenV = new Set();
    const voices = DEVICE_VOICES.filter(v => {
      if (!v.lang || v.lang.toLowerCase().indexOf(code) !== 0) return false;
      const key = (v.name + '|' + v.lang.toLowerCase().replace(/[-_#].*$/, '')).toLowerCase();
      if (seenV.has(key)) return false;
      seenV.add(key);
      return !(current && v.name === current.name);
    }).sort((a, b) => (b.localService - a.localService));
    if (voices.length > 1) {
      html += '<div class="voice-pick-list">' + voices.map(v =>
        '<button type="button" class="voice-pick' + (current && v.name === current.name ? ' active' : '') +
        '" data-vlang="' + code + '" data-vname="' + esc(v.name) + '">' +
        (current && v.name === current.name ? '✓ ' : '') + esc(v.name) + ' · ' + esc(v.lang) + (v.localService ? ' · offline' : '') +
        '</button>').join('') + '</div>';
    }
  }
  html += '<p class="set-note">Voice credits: Piper engine (GPL-3.0) with eSpeak NG phonemizer (GPL-3.0), ONNX Runtime Web (MIT). ' +
    'Padmavathi &amp; Venkatesh: AI4Bharat IndicVoices-R dataset, CC-BY-4.0, trained by PravalX. ' +
    'Google Telugu: Google crowdsourced Telugu speech (OpenSLR 66), CC BY-SA 4.0. ' +
    'Models: rhasspy/piper-voices on Hugging Face. Downloaded voices stay until you delete them — hard refresh and clear cache keep them.</p>' + status;
  p.innerHTML = html;
  p.querySelectorAll('[data-vlang-chip]').forEach(btn => {
    btn.onclick = () => { voicePanelLang = btn.dataset.vlangChip; updateVoicePanel(); };
  });
  const sample = code => code === 'te' ? 'సముద్రం ఒడ్డున ఒక పాత దీపస్తంభం ఉండేది.' : code === 'hi' ? 'Namaste, main aapki kitaab padhungi.' : 'Hello, I will read your book.';
  p.querySelectorAll('[data-choice]').forEach(btn => {
    btn.onclick = async () => {
      const code = btn.dataset.choiceLang, val = btn.dataset.choice;
      settings.voiceChoice = settings.voiceChoice || {};
      settings.voiceChoice[code] = val;
      if (val.indexOf('piper:') === 0) settings.piperAutoId = val.slice(6);
      saveSettings(); cancelPrefetch();
      updateVoicePanel(); renderLangList();
      if (val.indexOf('piper:') === 0) {
        const v = PIPER_VOICES.find(x => x.id === val.slice(6));
        if (v && !(await piperDownloaded(v.id))) { startPiperDownload(v); return; }
      }
      if (state.playing) { toast('Voice changed — applies from the next sentence.'); return; }
      try { await speakNeural(sample(code), code, { rate: 1 }); } catch (e) { toast('Voice sample could not play — phone voice will read.'); }
    };
  });
  p.querySelectorAll('[data-dl]').forEach(btn => {
    btn.onclick = () => { const v = PIPER_VOICES.find(x => x.id === btn.dataset.dl); if (v) startPiperDownload(v); };
  });
  p.querySelectorAll('[data-del]').forEach(btn => {
    btn.onclick = async () => {
      const v = PIPER_VOICES.find(x => x.id === btn.dataset.del);
      if (!v) return;
      if (!btn.classList.contains('confirm')) {
        btn.classList.add('confirm'); btn.textContent = 'Delete?';
        setTimeout(() => { if (btn.isConnected) { btn.classList.remove('confirm'); btn.textContent = '🗑'; } }, 4000);
        return;
      }
      await piperDelete(v); toast(v.name + ' download deleted'); updateVoicePanel();
    };
  });
  const gt = p.querySelector('#googleTeToggle');
  if (gt) gt.onclick = () => { googleTeOpen = !googleTeOpen; updateVoicePanel(); };
  p.querySelectorAll('[data-gspeaker]').forEach(btn => {
    btn.onclick = async () => {
      settings.piperGoogleSpeaker = parseInt(btn.dataset.gspeaker, 10) || 0;
      settings.voiceChoice = settings.voiceChoice || {};
      settings.voiceChoice.te = 'piper:google';
      settings.piperAutoId = 'google';
      saveSettings(); cancelPrefetch();
      updateVoicePanel(); renderLangList();
      const v = PIPER_VOICES.find(x => x.id === 'google');
      if (v && !(await piperDownloaded(v.id))) { startPiperDownload(v); return; }
      if (state.playing) { toast('Voice changed — applies from the next sentence.'); return; }
      try { await speakNeural(sample('te'), 'te', { rate: 1 }); } catch (e) { toast('Voice sample could not play — phone voice will read.'); }
    };
  });
  p.querySelectorAll('.voice-pick[data-vname]').forEach(btn => {
    btn.onclick = () => {
      const code = btn.dataset.vlang, name = btn.dataset.vname;
      settings.voicePick = settings.voicePick || {};
      settings.voicePick[code] = name;
      saveSettings(); cancelPrefetch();
      updateVoicePanel(); renderLangList();
      if (state.playing) { toast('Voice changed — applies from the next sentence.'); return; }
      try {
        speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(sample(code));
        const v = DEVICE_VOICES.find(x => x.name === name);
        if (v) { u.voice = v; u.lang = v.lang; }
        speechSynthesis.speak(u);
      } catch (e) {}
    };
  });
}
function startPiperDownload(voice) {
  toast('Downloading ' + voice.name + ' in the background — reading keeps working.');
  setDlProgress('Downloading ' + voice.name + ' voice…', 0, 100);
  piperDownload(voice, (done, total) => setDlProgress('Downloading ' + voice.name + ' voice…', done, total))
    .then(() => {
      hideDlBar();
      settings.voiceChoice = settings.voiceChoice || {};
      settings.voiceChoice.te = 'piper:' + voice.id;
      settings.piperAutoId = voice.id;
      saveSettings(); cancelPrefetch();
      toast(voice.name + ' ready — Telugu now reads offline with this voice.');
      updateVoicePanel();
    })
    .catch(e => {
      hideDlBar();
      toast('Voice download did not finish — phone voice keeps reading. ' + (e && e.message ? e.message : ''));
      updateVoicePanel();
    });
}

/* ---------------- mood menu ---------------- */
function openMoodMenu() {
  const m = $('#moodMenu');
  m.innerHTML = '';
  Object.keys(MOODS).forEach(name => {
    if (name === 'dialogue') return;
    const b = el('button', null, MOODS[name].label + (state.chapters[state.currentChapter] && state.chapters[state.currentChapter].mood === name ? ' ✓' : ''));
    b.onclick = () => {
      if (state.chapters[state.currentChapter]) state.chapters[state.currentChapter].mood = name;
      setMood(name, true);
      m.classList.add('hidden');
      const si = state.sentenceIndex;
      state.sentences = parasToSentences(state.paragraphs, name);
      state.sentenceIndex = clamp(si, 0, Math.max(0, state.sentences.length - 1));
    };
    m.appendChild(b);
  });
  const off = el('button', null, settings.moodFollow ? 'Turn mood-following off' : 'Turn mood-following on');
  off.onclick = () => { settings.moodFollow = !settings.moodFollow; saveSettings(); setMood(state.mood); m.classList.add('hidden'); };
  m.appendChild(off);
  m.classList.remove('hidden');
}

/* v3.14.9: open a sheet scrolled to top so its sticky head + ✕ show */
function openSheet(sel, after) {
  const sh = $(sel); if (!sh) return;
  sh.classList.remove('hidden');
  const card = sh.querySelector('.sheet-card'); if (card) card.scrollTop = 0;
  if (after) after();
}
/* ---------------- wiring ---------------- */
function wire() {
  // v3.2: re-paginate whenever the page area itself changes size (the
  // download bar showing/hiding is the common case — a window resize
  // does NOT fire for it, so the resize handler alone misses it).
  if (!flipRO && 'ResizeObserver' in window) {
    flipRO = new ResizeObserver(onFlipResize);
    const fw = document.querySelector('#flipWrap');
    if (fw) flipRO.observe(fw);
  }
  $('#btnOpenBook').onclick = () => $('#fileInput').click();
  $('#fileInput').addEventListener('change', ev => { handleFile(ev.target.files[0]); ev.target.value = ''; });
  $('#restoreInput').addEventListener('change', ev => { if (ev.target.files[0]) restoreLibrary(ev.target.files[0]); ev.target.value = ''; });
  // v3.6.4 (F79): Back is the normal exit path — write the auto-bookmark
  // here, after stopNarration's final savePosition, or the Continue
  // card's strict position check never matches and the quote hides.
  $('#btnBack').onclick = () => { if (!$('#reader').classList.contains('hidden')) goLibraryKeepPlaying(); };
  /* v3.10.17 (user, 2026-12-24): back on the home screen asks —
     creatively — before exiting. A history trap keeps the app
     alive until he chooses "Close it". */
  try { history.replaceState({ app: true }, ''); history.pushState({ app: true }, ''); history.pushState({ app: true }, ''); } catch (e) {}
  let exiting = false;
  /* v3.12.4 (user, 2026-12-25: back still walks browser-like into old
     documents with the update popup/header; "inka PWA app endhuku
     chesam"): the history trap alone cannot stop cross-document
     back (old reload entries load from bfcache, no popstate in this
     document). The Navigation API intercepts traverse navigations
     BEFORE they leave the app — back becomes an app action, always.
     popstate remains as fallback where Navigation API is absent. */
  const navApi = typeof navigation !== 'undefined' && navigation.addEventListener;
  if (navApi) {
    navigation.addEventListener('navigate', ev => {
      if (exiting) return;
      if (ev.navigationType === 'traverse' && ev.cancelable) {
        ev.preventDefault();
        handleAppBack();
      }
    });
  }
  /* bfcache restore of an old document: never show its stale UI. */
  /* v3.12.8 (user video, 2026-12-25: Close it landed on the old
     update-popup document, then old settings, then home): the exit
     walk must pass THROUGH old documents silently, never stop on
     them. A sessionStorage flag carries the exit across documents;
     every restored document that sees it keeps walking out. */
  function exitFlagFresh() {
    try {
      const t = +sessionStorage.getItem('epubreader.exiting') || 0;
      return t && Date.now() - t < 15000;
    } catch (e) { return false; }
  }
  window.addEventListener('pageshow', ev => {
    lastBackAt = 0;
    if (exitFlagFresh()) {
      exiting = true;
      history.back();
      return;
    }
    exiting = false;
    try { sessionStorage.removeItem('epubreader.exiting'); } catch (e) {}
    if (ev.persisted) checkForUpdate();
  });
  let lastBackAt = 0;
  let exitShownAt = 0;
  function handleAppBack() {
    if (exiting) { history.back(); return; }
    /* v3.12.5 (user, 2026-12-25: double back → update popup again or
       direct close without exit question): rapid backs are ONE back.
       The trap re-arms first, and repeats inside 400ms are swallowed
       so a double-tap can never race past the exit question. */
    /* Trap depth 2, re-armed FIRST — even for a debounced repeat —
       so a rapid second back always lands on a trap entry inside
       this document, never on an old document. */
    try { history.pushState({ app: true }, ''); history.pushState({ app: true }, ''); } catch (e) {}
    const now = Date.now();
    /* v3.12.9 (user, 2026-12-25): no Close it button. Exit popup
       open + back/swipe again = exit. The 600ms guard stops the
       same back (navigate+popstate) from exiting instantly. */
    const popOpen = !$('#exitPopup').classList.contains('hidden');
    if (popOpen && now - exitShownAt > 600) { doExit(); return; }
    if (now - lastBackAt < 400) return;
    lastBackAt = now;
    const drawer = $('#drawer');
    const openSheets = document.querySelectorAll('.sheet:not(.hidden)');
    const sheet = openSheets.length ? openSheets[openSheets.length - 1] : null;
    /* v3.14.9: back closes the TOPMOST layer first */
    const car = $('#carMode');
    if (car && !car.classList.contains('hidden')) { car.classList.add('hidden'); return; }
    for (const mid of ['#readerMenu', '#sleepMenu', '#moodMenu']) {
      const m = $(mid);
      if (m && !m.classList.contains('hidden')) { m.classList.add('hidden'); return; }
    }
    if (sheet && sheet.id !== 'exitPopup') { sheet.classList.add('hidden'); return; }
    if (drawer && drawer.classList.contains('open')) { closeDrawer('back'); return; }
    if (document.body.classList.contains('focus-mode')) { focusExit(); return; }
    if (!$('#reader').classList.contains('hidden')) { goLibraryKeepPlaying(); return; }
    // Home screen back: ask before exit.
    const pop = $('#exitPopup');
    if (pop && pop.classList.contains('hidden')) {
      const last = library[0];
      const img = $('#exitCover'), txt = $('#exitText');
      if (last && last.coverUrl) { img.src = last.coverUrl; img.classList.remove('hidden'); }
      else if (img) img.classList.add('hidden');
      if (txt) txt.textContent = last
        ? '“' + last.title + '” is bookmarked at ' + Math.round(last.progress || 0) + '%. The story will wait right here.'
        : 'Your books will wait right here.';
      pop.classList.remove('hidden');
      exitShownAt = Date.now();
    }
  }
  /* Both paths registered: Navigation API where it truly fires,
     popstate everywhere. The 400ms debounce dedupes a back that
     fires both, and the trap re-arms before the debounce return. */
  window.addEventListener('popstate', handleAppBack);
  /* v3.14.9: swipe-down must never pull-to-refresh inside the app.
     CSS overscroll-behavior handles Chrome; this guard covers the
     scroll-chaining case: a downward drag starting at the top of
     the active scroller (or on a non-scrolling surface) is eaten,
     normal scrolling and horizontal carousel swipes pass through. */
  let ptrY = null, ptrX = null;
  document.addEventListener('touchstart', ev => {
    if (ev.touches.length === 1) { ptrY = ev.touches[0].clientY; ptrX = ev.touches[0].clientX; }
  }, { passive: true });
  document.addEventListener('touchmove', ev => {
    if (ptrY == null || ev.touches.length !== 1) return;
    const dy = ev.touches[0].clientY - ptrY;
    const dx = ev.touches[0].clientX - ptrX;
    if (dy > 12 && dy > Math.abs(dx)) {
      const sc = ev.target && ev.target.closest ? ev.target.closest('.sheet-card, #home, .drawer, .reader-menu, .sleep-menu') : null;
      if (!sc || sc.scrollTop <= 0) ev.preventDefault();
    }
  }, { passive: false });
  document.addEventListener('touchend', () => { ptrY = null; ptrX = null; }, { passive: true });
  /* v3.12.0 (Audible Car Mode): giant glanceable controls. */
  const car = $('#carMode');
  const syncCar = () => { const t = $('#carTitle'); if (t && state.meta) t.textContent = state.meta.title; const b = $('#carPlay'); if (b) b.textContent = state.playing ? '⏸' : '▶'; };
  const btnCar = $('#btnCarMode');
  if (btnCar && car) btnCar.onclick = () => { car.classList.remove('hidden'); syncCar(); };
  const carPlay = $('#carPlay');
  if (carPlay) carPlay.onclick = () => { playNarration(); setTimeout(syncCar, 50); };
  const carBack = $('#carBack');
  if (carBack) carBack.onclick = () => { const b = $('#btnBack15'); if (b) b.click(); };
  const carBm = $('#carBookmark');
  if (carBm) carBm.onclick = () => addBookmark(false);
  const carExit = $('#carExit');
  if (carExit && car) carExit.onclick = () => car.classList.add('hidden');
  const btnExitNo = $('#btnExitNo');
  if (btnExitNo) btnExitNo.onclick = () => $('#exitPopup').classList.add('hidden');
  function doExit() {
    /* v3.10.23 (user, 2026-12-24): "Close it" must actually close
       the app; "Keep reading" stays, and the question returns on
       EVERY home back press. */
    exiting = true;
    try { sessionStorage.setItem('epubreader.exiting', String(Date.now())); } catch (e) {}
    /* If the walk-out did not leave the app, exiting must not stick:
       reset so the next back asks the exit question again. */
    setTimeout(() => { exiting = false; try { sessionStorage.removeItem('epubreader.exiting'); } catch (e) {} }, 16000);
    stopNarration(false);
    if (state.meta) addBookmark(true);
    savePosition();
    /* v3.12.2 (user, 2026-12-25: "exit kodithe app close avatledhu,
       paiga about blank ani vasthundhi"): no about:blank. Walk the
       history stack out — the popstate handler keeps calling
       history.back() while exiting, and back past the first entry
       closes the installed app, exactly like a native back-exit. */
    try { window.close(); } catch (e) {}
    /* Walk out in ONE jump: traverse to the first history entry,
       then one more back leaves the app (native back-exit). */
    try {
      const entries = navigation.entries();
      if (entries.length > 1) {
        navigation.traverseTo(entries[0].key);
        setTimeout(() => history.back(), 350);
        return;
      }
    } catch (e) {}
    history.back();
    let steps = 0;
    const walk = setInterval(() => { if (++steps > 60) { clearInterval(walk); return; } history.back(); }, 80);
  };
  const mp = $('#miniPlayer');
  if (mp) {
    $('#miniPlay').onclick = (ev) => { ev.stopPropagation(); if (state.playing) { NEURAL.miniPaused = true; pauseNarration(); } else { NEURAL.miniPaused = false; playNarration(); } updateMiniPlayer(); };
    $('#miniClose').onclick = (ev) => { ev.stopPropagation(); NEURAL.miniPaused = false; stopNarration(false); updateMiniPlayer(); };
    mp.onclick = () => { openReader(); };
  }
  $('#btnPlay').onclick = playNarration;
  $('#btnPlayBelow').onclick = playNarration;
  $('#btnPrev').onclick = prevSentence;
  $('#btnNext').onclick = nextSentence;
  $('#btnBack15').onclick = () => skipSeconds(-15);
  $('#btnFwd15').onclick = () => skipSeconds(15);
  $('#btnBookmark').onclick = () => addBookmark(false);
  // v3.4 (fix I): toolbar Note button — the tap/click path to add a note
  // on the current sentence (same composer as long-press). v3.6.2 (F61):
  // shared with the ⋮ menu via showNoteComposer (the toolbar button is
  // hidden on phones, so the menu is the only path to a note there).
  // v3.6.3 (F72): the composer is an in-app sheet, not window.prompt().
  $('#btnNote').onclick = () => showNoteComposer();
  $('#btnSleep').onclick = () => $('#sleepMenu').classList.toggle('hidden');
  $('#btnChapters').onclick = () => { const d = $('#drawer'); d.classList.contains('open') ? closeDrawer('chapters-toggle') : openDrawer(); };
  $('#btnDrawerClose').onclick = () => closeDrawer('close-button');
  // v3.4 (fix H): the drawer used to close when the scrim (the dim area
  // over the page) was tapped — so any tap on the page while the drawer
  // was open closed it, and it looked like it "auto-closed" after 30–60 s.
  // It now stays open until the user closes it explicitly (✕, the Chapters
  // button, Escape, or picking a chapter/bookmark). The scrim only dims.
  $('#drawerScrim').onclick = null;
  $('#btnTheme').onclick = cycleTheme;
  $('#btnFocus').onclick = () => { document.body.classList.contains('focus-mode') ? focusExit() : focusEnter(); };
  // v3.4 (fix D): the exit button is the way OUT of focus mode — the ⛶
  // button is in the hidden header, so without this there was no exit.
  $('#btnFocusExit').onclick = focusExit;
  $('#btnReaderSettings').onclick = () => openSheet('#settingsSheet', refreshOfflineDiag);
  $('#btnHomeSettings').onclick = () => openSheet('#settingsSheet', refreshOfflineDiag);
  $('#btnSettingsClose').onclick = () => $('#settingsSheet').classList.add('hidden');
  $('#settingsSheet').addEventListener('click', ev => { if (ev.target.id === 'settingsSheet') ev.target.classList.add('hidden'); });
  $('#btnMoodMenu').onclick = openMoodMenu;
  $('#btnExportHighlights').onclick = exportHighlights;
  $('#btnBackup').onclick = backupLibrary;
  $('#btnRestore').onclick = () => $('#restoreInput').click();
  $('#btnStorage').onclick = () => { const p = $('#storagePanel'); p.classList.contains('hidden') ? renderStoragePanel() : p.classList.add('hidden'); };
  /* v3.13.8: Voices reachable DURING reading too — reader gear Settings
     (Read aloud section) and reader ⋮ menu open the SAME voiceSheet.
     It stacks above settingsSheet (later in DOM, same z-index); closing
     it returns to reader/settings with place + playback untouched. */
  function openVoices() { updateVoicePanel(); openSheet('#voiceSheet'); }
  $('#btnVoiceSetup').onclick = openVoices;
  const bvs = $('#btnVoicesFromSettings'); if (bvs) bvs.onclick = openVoices;
  const mv = $('#menuVoices'); if (mv) mv.onclick = () => { $('#readerMenu').classList.add('hidden'); openVoices(); };
  $('#btnVoiceClose').onclick = () => $('#voiceSheet').classList.add('hidden');
  $('#voiceSheet').addEventListener('click', ev => { if (ev.target.id === 'voiceSheet') ev.target.classList.add('hidden'); });
  $('#btnLanguages').onclick = () => { renderLangList(); openSheet('#langSheet'); };
  $('#btnLangClose').onclick = () => $('#langSheet').classList.add('hidden');
  // v3.6.3 (F72): note composer Save / Cancel / ✕ / backdrop tap.
  // Save goes through the existing addNote() (persist + toast + list).
  $('#btnNoteSave').onclick = () => { const t = $('#noteText'); addNote(t ? t.value : ''); hideNoteComposer(); };
  $('#btnNoteCancel').onclick = hideNoteComposer;
  $('#btnNoteClose').onclick = hideNoteComposer;
  $('#noteSheet').addEventListener('click', ev => { if (ev.target.id === 'noteSheet') hideNoteComposer(); });
  $('#langSheet').addEventListener('click', ev => { if (ev.target.id === 'langSheet') ev.target.classList.add('hidden'); });
  $('#btnLoadRetry').onclick = () => { if (lastFile) { hideLoad(); handleFile(lastFile); } else hideLoad(); };
  $('#btnLoadCancel').onclick = () => { loadToken++; hideLoad(); };
  $('#speedSel').addEventListener('change', ev => { state.speed = parseFloat(ev.target.value) || 1; savePerBookSettings(); cancelPrefetch(); });
  $('#sleepMenu').addEventListener('click', ev => {
    const min = ev.target.dataset && ev.target.dataset.min;
    if (min == null) return;
    settings.sleepDefault = min === 'chapter' ? 'chapter' : (parseInt(min, 10) || 0); saveSettings();
    $('#sleepMenu').classList.add('hidden');
    toast(min === '0' ? 'Sleep timer off' : min === 'chapter' ? 'Sleep timer: end of chapter' : 'Sleep timer: ' + min + ' min');
    if (state.playing) startSleepTimer();
  });
  $('#searchInput').addEventListener('input', ev => searchBook(ev.target.value));
  $('#btnGotoPage').onclick = () => {
    const n = parseInt($('#gotoPageInput').value, 10);
    if (!n || n < 1) return;
    const total = cachedPageTotal();
    const page = clamp(n, 1, total);
    showPage(page - 1, false, true);
    updatePageFooter();
    // v3.4 (fix C): show the page the user jumped to — on a phone the
    // drawer covers the page, so leaving it open hides the result.
    closeDrawer('goto-page');
  };
  let footerRaf = null;
  $('#pageContent').addEventListener('scroll', () => {
    if (footerRaf) return;
    footerRaf = requestAnimationFrame(() => { footerRaf = null; updatePageFooter(); });
  }, { passive: true });
  // v3: no native selection menu while reading — long-press/drag on the text
  // must not pop the OS Translate/Copy menu. Tap-to-hear still works.
  $('#pageContent').addEventListener('contextmenu', ev => ev.preventDefault());
  document.addEventListener('contextmenu', ev => {
    if (ev.target && ev.target.closest && ev.target.closest('#pageContent')) ev.preventDefault();
  });
  // v3.1: Text/Lighting tab controls (replaces the old setTheme/setFont/
  // setFontSize/setLineSpacing selects, which no longer exist).
  $('#setDirection').addEventListener('change', ev => setDirection(ev.target.value));
  $$('#themeSwatches .swatch').forEach(b => b.addEventListener('click', () => { settings.theme = b.dataset.theme; saveSettings(); savePerBookSettings(); applyTheme(); toast('Theme: ' + settings.theme); })); // v3.6.5: the swatch path never toasted (only cycleTheme did), so a theme picked in Settings showed no "Theme: white" confirmation — the v3.6.4 live test never observed the toast.
  $$('#fontPick .font-opt').forEach(b => b.addEventListener('click', () => { settings.font = b.dataset.font; saveSettings(); savePerBookSettings(); applyFont(); if (state.meta) paginate(); }));
  $('#btnFontMinus').onclick = () => { settings.fontSize = clamp(settings.fontSize - 1, 1, 5); saveSettings(); applyFont(); if (state.meta) paginate(); };
  $('#btnFontPlus').onclick = () => { settings.fontSize = clamp(settings.fontSize + 1, 1, 5); saveSettings(); applyFont(); if (state.meta) paginate(); };
  $('#btnLineMinus').onclick = () => { settings.lineSpacing = clamp(settings.lineSpacing - 1, 1, 3); saveSettings(); applyFont(); if (state.meta) paginate(); };
  $('#btnLinePlus').onclick = () => { settings.lineSpacing = clamp(settings.lineSpacing + 1, 1, 3); saveSettings(); applyFont(); if (state.meta) paginate(); };
  $('#setAlign').addEventListener('change', ev => { settings.align = ev.target.value; saveSettings(); savePerBookSettings(); applyFont(); });
  // v3.1: Lighting tab — brightness + night light.
  $('#setBrightnessOn').addEventListener('change', ev => { settings.brightnessOn = ev.target.checked; saveSettings(); applyLighting(); });
  $('#setBrightness').addEventListener('input', ev => { settings.brightness = parseInt(ev.target.value, 10) || 100; saveSettings(); applyLighting(); });
  $('#setNightLight').addEventListener('change', ev => { settings.nightLight = ev.target.checked; saveSettings(); applyLighting(); });
  // v3.1: reading toggles (Lighting tab).
  $('#setPage3d').addEventListener('change', ev => { settings.page3d = ev.target.checked; saveSettings(); });
  // v3.2: two-page spread (Text tab) — one or two pages on wide screens.
  $('#setTwoPage').addEventListener('change', ev => { settings.twoPage = ev.target.checked; saveSettings(); savePerBookSettings(); if (state.meta) paginate(); });
  $('#setVolumeKeys').addEventListener('change', ev => { settings.volumeKeys = ev.target.checked; saveSettings(); });
  $('#setAutoReadAloud').addEventListener('change', ev => { settings.autoReadAloud = ev.target.checked; saveSettings(); });
  $('#setDefPreview').addEventListener('change', ev => { settings.defPreview = ev.target.checked; saveSettings(); });
  $('#setOfflineDict').addEventListener('change', ev => { settings.offlineDict = ev.target.checked; saveSettings(); });
  // v3.4 (fix f): no manual Genre dropdown any more — the genre is
  // auto-detected from the book and shown read-only in Settings.
  $('#setMoodFollow').addEventListener('change', ev => { settings.moodFollow = ev.target.checked; saveSettings(); setMood(state.mood); });
  const sem = $('#setEmotion'); if (sem) sem.addEventListener('change', ev => { settings.emotion = ev.target.checked; saveSettings(); cancelPrefetch(); toast(settings.emotion ? 'Emotion reading on' : 'Emotion reading off — plain reading'); });
  $('#setSleepDefault').addEventListener('change', ev => { settings.sleepDefault = parseInt(ev.target.value, 10) || 0; saveSettings(); });
  const sev = $('#setEdgeVoice'); if (sev) sev.addEventListener('change', ev => { settings.edgeVoice = ev.target.value === 'male' ? 'male' : 'female'; saveSettings(); });
  const sen = $('#setEnVoice'); if (sen) sen.addEventListener('change', ev => { settings.enVoice = ev.target.value; saveSettings(); cancelPrefetch(); if (settings.enVoice !== 'natural') { try { if (NEURAL.kokoroWorker) NEURAL.kokoroWorker.terminate(); } catch (e) {} NEURAL.kokoroWorker = null; kokoroWorkerReady = null; NEURAL.kokoroWarmed = false; kokoroWarmupPromise = null; try { if (kokoroWorker2) kokoroWorker2.terminate(); } catch (e) {} kokoroWorker2 = null; kokoroWorker2Ready = null; } if (state.meta && langCode(state.meta.language) === 'en') prepareVoiceForBook().catch(() => {}); });
  const stv = $('#setTehiVoice'); if (stv) stv.addEventListener('change', ev => { settings.tehiVoice = ev.target.value; saveSettings(); cancelPrefetch(); if (state.meta && (langCode(state.meta.language) === 'te' || langCode(state.meta.language) === 'hi')) prepareVoiceForBook().catch(() => {}); });
  $('#setLargeText').addEventListener('change', ev => { settings.largeText = ev.target.checked; saveSettings(); applyFont(); });
  $('#setHighContrast').addEventListener('change', ev => { settings.highContrast = ev.target.checked; saveSettings(); applyFont(); });
  document.addEventListener('keydown', ev => {
    // v3.2 (F25): Escape closes the Contents drawer (and any open sheet/menu)
    // — including from inside the drawer's search box, so this runs before
    // the input-field early return below.
    // v3.4 (fix D): Escape also exits focus mode — it was a trap: the ⛶
    // button is hidden in focus mode and Escape did nothing, so there was
    // no way out short of navigating away.
    if (ev.key === 'Escape') {
      if (document.body.classList.contains('focus-mode')) { focusExit(); return; }
      // v3.6.6 (F92a): hygiene only — the old code called closeDrawer on
      // EVERY Escape even when the drawer was already closed, logging
      // phantom closes. No behaviour change: a closed drawer stays closed.
      if ($('#drawer').classList.contains('open')) closeDrawer('escape');
      const vs = $('#voiceSheet');
      if (vs && !vs.classList.contains('hidden')) { vs.classList.add('hidden'); return; }
      $('#settingsSheet').classList.add('hidden'); const rm = $('#readerMenu'); if (rm) rm.classList.add('hidden'); return;
    }
    if ($('#reader').classList.contains('hidden')) return;
    // v3.3 (F34): when the page slider has focus, ArrowRight/ArrowLeft must
    // turn by a full spread. The slider's native 1-page step stays inside
    // the same spread in two-page mode (floor alignment), so it looked dead.
    if (ev.target && ev.target.id === 'pageSlider' && (ev.key === 'ArrowRight' || ev.key === 'ArrowLeft')) {
      ev.preventDefault();
      showPage(state.currentPage + (ev.key === 'ArrowRight' ? pageStep() : -pageStep()), false, true);
      return;
    }
    if (ev.target.tagName === 'INPUT' || ev.target.tagName === 'SELECT' || ev.target.tagName === 'TEXTAREA') return;
    if (ev.code === 'Space') { ev.preventDefault(); playNarration(); }
    // v3.2: in every mode the arrow keys turn PAGES (the page is the unit —
    // vertical mode is paged too now, no scrolling). Volume keys turn pages
    // too when the setting is on.
    else if (ev.key === 'ArrowRight') { showPage(state.currentPage + pageStep(), false, true); }
    else if (ev.key === 'ArrowLeft') { showPage(state.currentPage - pageStep(), false, true); }
    else if ((ev.key === 'VolumeUp' || ev.key === 'VolumeDown') && settings.volumeKeys) { ev.preventDefault(); showPage(state.currentPage + (ev.key === 'VolumeUp' ? pageStep() : -pageStep()), false, true); }
    else if (ev.key === 'b' || ev.key === 'B') addBookmark(false);
    else if (ev.key === 'm' || ev.key === 'M') openMoodMenu();
  });
  // v3.2 — interactive drag-driven curl (Play Books): the page PEELS in real
  // time, following the finger/mouse during the drag — not a canned animation
  // after the swipe ends. On release past ~1/3 of the page (or a fast flick)
  // the turn completes; otherwise the leaf springs back to the current page.
  // A drag that ends in a tap must not trigger tap-to-hear (suppressClick).
  let swipeX = null, swipeY = null, swipeT0 = 0;
  let drag = null; // {dir, leaf, startX, panelW, target, origin, startAngle, swapped, progress}
  const fw = $('#flipWrap');
  fw.addEventListener('pointerdown', ev => {
    // v3.3 (F34): a press on a button (the on-page ‹ › turn buttons live
    // inside #flipWrap) must NOT start a drag or capture the pointer. The
    // old code captured every pointerdown, which retargeted the pointerup
    // to the wrap — the click then fired on the wrap instead of the button,
    // so the ‹ › buttons were dead for real mouse/touch input.
    if (ev.target && ev.target.closest && ev.target.closest('button, a, input, select, textarea')) return;
    swipeX = ev.clientX; swipeY = ev.clientY; swipeT0 = ev.timeStamp || 0; drag = null;
    // v3.3 (F08): do NOT capture the pointer here. Capturing on pointerdown
    // retargets the pointerup — and therefore the click — to #flipWrap, so
    // a plain tap on page text never reaches the tap-to-hear handler on
    // #pageContent/#pageContent2 (the click fires on the wrap, which is
    // the pages' PARENT, so it never bubbles through them). The pointer is
    // captured only once a drag actually starts (below), so taps keep
    // their click and drags still track outside the element.
  });
  fw.addEventListener('pointermove', ev => {
    if (swipeX == null) return;
    const dx = ev.clientX - swipeX, dy = ev.clientY - swipeY;
    if (!drag) {
      if (settings.direction !== 'horizontal' || Math.abs(dx) < 14 || Math.abs(dx) < Math.abs(dy) * 1.3) return;
      const dir = dx < 0 ? 1 : -1;
      const target = state.currentPage + dir * pageStep();
      let crossChapter = null;
      if (!state.pages.length || target < 0 || target >= state.pages.length) {
        // v3.3 (F34): a swipe past the chapter edge turns to the next /
        // previous chapter instead of dying. No adjacent chapter → dead.
        crossChapter = dir > 0 ? nextNarratableChapter(state.currentChapter + 1) : prevNarratableChapter(state.currentChapter - 1);
        if (crossChapter == null) { drag = { dead: true }; return; }
      }
      if (settings.page3d === false || deviceClass() === 'phone') { drag = { dead: true }; return; } // 3D off: plain swipe on release
      const turning = dir > 0 ? (perView() === 2 ? $('#pageNext') : $('#pageCurrent')) : $('#pageCurrent');
      const leaf = buildTurnLeaf(turning, dir);
      if (perView() === 2 && dir < 0) leaf.classList.add('spine-right');
      drag = { dir, leaf, startX: swipeX, panelW: Math.max(200, turning.clientWidth || 300), target: crossChapter != null ? null : target, origin: state.currentPage, startAngle: dir > 0 ? 0 : -180, swapped: false, progress: 0, crossChapter };
      // v3.3 (F08): capture the pointer NOW that a drag has started, so the
      // curl keeps tracking even if the finger/mouse leaves the element.
      // (Capturing on pointerdown broke tap-to-hear — the tap's click was
      // retargeted to the wrap instead of the page text.)
      try { fw.setPointerCapture(ev.pointerId); } catch (e) {}
      leaf.style.transform = 'rotateY(' + drag.startAngle + 'deg)';
      // v3.3 (F34): fall through and process THIS move's progress at once.
      // The old code returned here, so a stepped drag (one big jump, then
      // release) created the drag but never set progress — the release saw
      // progress 0 and sprang back. Only smooth multi-move drags worked.
    }
    if (drag.dead) return;
    const dx2 = ev.clientX - drag.startX;
    const progress = clamp(Math.abs(dx2) / drag.panelW, 0, 1);
    const angle = drag.dir > 0 ? -180 * progress : -180 * (1 - progress);
    const pinch = 1 - 0.06 * Math.sin(progress * Math.PI); // paper bends a little mid-turn
    drag.leaf.style.transform = 'rotateY(' + angle.toFixed(1) + 'deg) scaleX(' + pinch.toFixed(3) + ')';
    drag.progress = progress;
    // the new page is revealed UNDER the leaf as it curls away; if the user
    // drags back, the old page comes back under it. (Cross-chapter drags
    // have no in-chapter target page — the next chapter opens on release.)
    if (drag.target != null && progress > 0.06 && !drag.swapped) { paintPages(drag.target); drag.swapped = true; }
    else if (drag.target != null && progress <= 0.06 && drag.swapped) { paintPages(drag.origin); drag.swapped = false; }
  });
  const endDrag = ev => {
    if (swipeX == null && !drag) return;
    const dx = swipeX == null ? 0 : ev.clientX - swipeX;
    const dy = swipeY == null ? 0 : ev.clientY - swipeY;
    if (drag && drag.leaf) {
      suppressClick = true;
      setTimeout(() => { suppressClick = false; }, 350);
      const dt = Math.max(1, (ev.timeStamp || 0) - (swipeT0 || ev.timeStamp || 0));
      const vx = Math.abs(dx) / dt; // px per ms
      const complete = (drag.progress || 0) >= 0.33 || ((drag.progress || 0) >= 0.12 && vx > 0.6);
      const endAngle = drag.dir > 0 ? (complete ? -180 : 0) : (complete ? 0 : -180);
      if (complete) {
        if (drag.crossChapter != null) {
          // v3.3 (F34): the curl finishes, then the next/previous chapter opens.
          const chIdx = drag.crossChapter, d = drag.dir;
          loadChapter(chIdx).then(() => showPage(d > 0 ? 0 : state.totalPages - 1, true));
        } else {
          // a completed manual turn detaches the view from the narration —
          // set it BEFORE painting, so paintPages re-attaches if the landed
          // spread holds the sentence being read. The explicit re-check after
          // is for the mid-drag paint (progress > 0.06 already painted the
          // target before the detach was set).
          if (state.playing) state.followNarration = false;
          if (!drag.swapped) paintPages(drag.target);
          if (state.playing) { const np = pageForSentence(state.sentenceIndex); if (np >= state.currentPage && np < state.currentPage + perView()) state.followNarration = true; }
        }
      } else if (drag.swapped) {
        paintPages(drag.origin);
      }
      const leaf = drag.leaf;
      leaf.classList.add('settling'); // CSS transition animates to the end angle
      leaf.style.transform = 'rotateY(' + endAngle + 'deg)';
      setTimeout(() => leaf.remove(), 320);
      drag = null; swipeX = null; swipeY = null;
      return;
    }
    drag = null;
    // no interactive drag: a quick flick still turns the page (v3.1 swipe).
    if (swipeX != null && settings.direction === 'horizontal' && Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.4) {
      if (dx < 0) showPage(state.currentPage + pageStep(), false, true);
      else showPage(state.currentPage - pageStep(), false, true);
    } else if (swipeX != null && settings.direction !== 'horizontal' && Math.abs(dy) > 50 && Math.abs(dy) > Math.abs(dx) * 1.4) {
      // v3.2: vertical mode is paged too — a vertical swipe turns the page.
      if (dy < 0) showPage(state.currentPage + 1, false, true);
      else showPage(state.currentPage - 1, false, true);
    }
    swipeX = null; swipeY = null;
  };
  fw.addEventListener('pointerup', endDrag);
  fw.addEventListener('pointercancel', () => {
    if (drag && drag.leaf) {
      const leaf = drag.leaf;
      if (drag.swapped) paintPages(drag.origin);
      leaf.classList.add('settling');
      leaf.style.transform = 'rotateY(' + drag.startAngle + 'deg)';
      setTimeout(() => leaf.remove(), 320);
    }
    drag = null; swipeX = null; swipeY = null;
  });
  let resizeT = null, lastWinW = window.innerWidth, lastWinH = window.innerHeight;
  window.addEventListener('resize', () => {
    const dw = Math.abs(window.innerWidth - lastWinW), dh = Math.abs(window.innerHeight - lastWinH);
    lastWinW = window.innerWidth; lastWinH = window.innerHeight;
    if (dw < 2 && dh < 150) return; // mobile URL-bar show/hide — not a real resize
    clearTimeout(resizeT);
    resizeT = setTimeout(() => { applyFont(); if (state.meta && settings.direction === 'horizontal') paginate(); if (state.meta) scheduleSettle(); }, 200);
  });

  /* ================= v3.1 wiring ================= */
  // Contents drawer tabs: Chapters / Bookmarks / Notes.
  $$('.drawer-tab').forEach(b => b.addEventListener('click', () => {
    $$('.drawer-tab').forEach(x => x.classList.toggle('active', x === b));
    $('#drawerTabChapters').classList.toggle('hidden', b.dataset.tab !== 'chapters');
    $('#drawerTabBookmarks').classList.toggle('hidden', b.dataset.tab !== 'bookmarks');
    $('#drawerTabNotes').classList.toggle('hidden', b.dataset.tab !== 'notes');
    if (b.dataset.tab === 'notes') renderNotes();
    if (b.dataset.tab === 'chapters') updateChapterList();
  }));
  // Settings sheet tabs: Text / Lighting.
  $$('.sheet-tab').forEach(b => b.addEventListener('click', () => {
    $$('.sheet-tab').forEach(x => x.classList.toggle('active', x === b));
    $('#setTabText').classList.toggle('hidden', b.dataset.tab !== 'text');
    $('#setTabLighting').classList.toggle('hidden', b.dataset.tab !== 'lighting');
  }));
  // Reader 3-dot menu (Play Books): Remove bookmark, Read aloud, Settings, Help, Feedback.
  $('#btnMenu').onclick = ev => { ev.stopPropagation(); updateReaderMenu(); $('#readerMenu').classList.toggle('hidden'); };
  document.addEventListener('click', ev => {
    const m = $('#readerMenu');
    if (m && !m.classList.contains('hidden') && !ev.target.closest('#readerMenu') && ev.target.id !== 'btnMenu') m.classList.add('hidden');
  });
  // v3.6.2 (F61): on phones the Theme / Focus / Bookmark / Note / Settings
  // header buttons are hidden (they squeezed the title to zero width), so
  // the ⋮ menu is their only path — every one of them lives here now.
  $('#menuBookmark').onclick = () => { $('#readerMenu').classList.add('hidden'); toggleCurrentBookmark(); };
  $('#menuTheme').onclick = () => { $('#readerMenu').classList.add('hidden'); cycleTheme(); };
  $('#menuFocus').onclick = () => { $('#readerMenu').classList.add('hidden'); document.body.classList.contains('focus-mode') ? focusExit() : focusEnter(); };
  $('#menuNote').onclick = () => { $('#readerMenu').classList.add('hidden'); showNoteComposer(); };
  $('#menuReadAloud').onclick = () => { $('#readerMenu').classList.add('hidden'); playNarration(); };
  $('#menuSettings').onclick = () => { $('#readerMenu').classList.add('hidden'); openSheet('#settingsSheet', refreshOfflineDiag); };
  $('#menuHelp').onclick = () => { $('#readerMenu').classList.add('hidden'); toast('Swipe or use ‹ › to turn pages. Tap a word to hear it. Touch & hold text to add a note.', 4000); };
  $('#menuFeedback').onclick = () => { $('#readerMenu').classList.add('hidden'); toast('Thanks — tell Ira what to improve.'); };
  // On-page ‹ › turn buttons.
  $('#btnPagePrev').onclick = () => showPage(state.currentPage - pageStep(), false, true);
  $('#btnPageNext').onclick = () => showPage(state.currentPage + pageStep(), false, true);
  // Bottom page slider (Play Books footer): drag to jump to a page.
  $('#pageSlider').addEventListener('input', ev => {
    const total = cachedPageTotal();
    const page = clamp(parseInt(ev.target.value, 10) || 1, 1, Math.max(1, total));
    showPage(page - 1, true, true);
  });
  // New-version banner reload.
  // v3.6.5 (U): a plain reload inside the CDN's max-age window re-serves
  // the stale build (the edge answers plain URLs from cache for ~10 min
  // after a deploy) — the banner would just reappear after reloading.
  // Reload once with a one-time cache-buster so the new build actually
  // arrives; init strips the parameter on load, so the shared link stays
  // the plain one (clean-link rule). reg.update() first so the new worker
  // installs too. (For the 3.6.4→3.6.5 transition itself the button that
  // runs is the OLD page's plain reload, so this fix takes effect from
  // the 3.6.5→3.6.6 transition onward — see FAILURE_LOG F81.)
  $('#btnUpdateReload').onclick = doUpdateReload;
  const btnNow = $('#btnUpdateNow'); if (btnNow) btnNow.onclick = doUpdateReload;
  const btnLater = $('#btnUpdateLater');
  if (btnLater) btnLater.onclick = () => {
    try { const v = $('#updateVer'); sessionStorage.setItem('epubreader.updateDismissed', v ? v.textContent : ''); } catch (e) {}
    const pop = $('#updatePopup'); if (pop) pop.classList.add('hidden');
  };
  // Long-press (touch & hold) on reading text adds a NOTE (Play Books Notes
  // empty state). A short tap still speaks the word (tap-to-hear).
  let lpTimer = null, lpFired = false;
  const activePtrs = new Set();
  const cancelLp = () => { if (lpTimer) { clearTimeout(lpTimer); lpTimer = null; } };
  // v3.2: long-press notes work on BOTH page panels in two-page mode.
  // v3.9.5: a second finger (pinch) cancels the long-press — pinching
  // to zoom must never open the note composer (user, 2026-12-20).
  ['#pageContent', '#pageContent2'].forEach(sel => {
    const pcEl = $(sel);
    if (!pcEl) return;
    pcEl.addEventListener('pointerdown', ev => {
      activePtrs.add(ev.pointerId);
      if (activePtrs.size > 1 || !ev.isPrimary) { cancelLp(); return; }
      lpFired = false;
      lpTimer = setTimeout(() => {
        if (activePtrs.size > 1) return;
        lpFired = true;
        // v3.6.3 (F72): the in-app composer, not a native prompt.
        showNoteComposer();
      }, 650);
    });
    ['pointerup', 'pointercancel', 'pointerleave'].forEach(t =>
      pcEl.addEventListener(t, ev => { activePtrs.delete(ev.pointerId); cancelLp(); }));
    pcEl.addEventListener('pointermove', cancelLp);
  });
  // v3.9.5: pinch on the page adjusts text size (zoom feel, repaginates).
  const fwPinch = $('#flipWrap');
  if (fwPinch) {
    const ptrs = new Map();
    let pinchStart = 0, pinchBase = 0;
    fwPinch.addEventListener('pointerdown', ev => { ptrs.set(ev.pointerId, { x: ev.clientX, y: ev.clientY }); if (ptrs.size === 2) { const a = [...ptrs.values()]; pinchStart = Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y); pinchBase = settings.fontSize; } });
    fwPinch.addEventListener('pointermove', ev => {
      if (!ptrs.has(ev.pointerId)) return;
      ptrs.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
      if (ptrs.size !== 2 || !pinchStart) return;
      const a = [...ptrs.values()];
      const d = Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y);
      const steps = Math.round((d - pinchStart) / 60);
      const target = Math.max(1, Math.min(6, pinchBase + steps));
      if (target !== settings.fontSize) { settings.fontSize = target; saveSettings(); applyFont(); repaginate(); }
    });
    ['pointerup', 'pointercancel', 'pointerleave'].forEach(t => fwPinch.addEventListener(t, ev => { ptrs.delete(ev.pointerId); if (ptrs.size < 2) pinchStart = 0; }));
  }
  // Definition preview (Lighting tab): when on, selecting text shows the
  // definition automatically instead of waiting for the Define tap.
  document.addEventListener('selectionchange', () => {
    if (!settings.defPreview || !settings.offlineDict) return;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed) return;
    const word = (sel.toString() || '').trim().split(/\s+/)[0];
    if (!word || word.length < 2) return;
    const def = MINI_DICT[word.toLowerCase()];
    if (def) {
      const pop = $('#definePopup');
      if (pop && pop.classList.contains('hidden')) {
        pop.innerHTML = '<h4>' + esc(word) + '</h4><p>' + esc(def) + '</p>';
        pop.classList.remove('hidden');
        setTimeout(() => pop.classList.add('hidden'), 5000);
      }
    }
  });
}

/* ---------------- service worker (offline Google audio cache) ---------------- */
function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  try {
    // updateViaCache:'none' + an explicit update() so the SW itself is never
    // the reason an old build keeps serving (v3 stale-cache defect).
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' })
      .then(reg => { try { reg.update(); } catch (e) {} })
      .catch(() => {});
    // If a newer SW takes over while the page is open, check whether a newer
    // build is actually deployed before offering a reload. (controllerchange
    // also fires on FIRST install, when there is no older version — showing
    // the banner then is a false positive.)
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      checkForUpdate();
    });
  } catch (e) {}
}

/* v3.1 — version check (stale-cache fix). Fetches version.json with no-store;
   if the deployed version is newer than the running one, shows the banner.
   v3.6.6 (F90): the deployed version is read from the GitHub REST API,
   NOT from version.json. Measured live 2026-11-28, GitHub Pages' Fastly
   edge IGNORES query strings in its cache key and IGNORES Cache-Control:
   no-cache / max-age=0 request headers — a never-used version.json?v=<random>
   returned X-Cache: HIT with Age 48-70 and the old ETag. So the v3.6.4
   ?v= buster and the v3.6.5 ?sw= buster can NEVER defeat the edge for any
   transition; the v3.6.5 probe passed only because its edge simulator
   encoded the false assumption (any ?v=/?sw= URL = new edge key). The API
   (api.github.com, CORS *, not behind the Pages edge) answers live, so a
   plain load inside the edge window still learns the new version at once.
   version.json stays as FALLBACK if the API call fails (unauthenticated
   rate limit is 60 req/hr/IP; a 5-min check is ~12/hr per browser — fine).
   HONEST LIMIT: for the 3.6.5->3.6.6 transition a banner on the next plain
   load is impossible by any code shipped in 3.6.6 — the code that runs on
   that load is 3.6.5's, and every freshness signal it can emit is ignored
   by the edge. That transition's banner can appear only after the edge
   entry expires (<= ~10 min after deploy) via the 5-min interval /
   visibilitychange re-check on a tab left open on 3.6.5, or on a plain load
   after expiry. The API check works from 3.6.6->3.6.7 onward.
   window.__githubApiUrl is a probe override (the sandbox has no internet);
   in production it is always the real api.github.com URL below.
   window.__lastCheck records the RESPONSE the check actually received
   (version + source), so a probe asserts on that, not only on banner
   visibility. */
const GITHUB_VERSION_API = 'https://api.github.com/repos/bnreddy-dev/offline-epub-reader/contents/version.json';
async function checkForUpdate(manual) {
  try {
    let data = null, source = null;
    try {
      // v3.9.7: raw.githubusercontent first — it reflects pushes within
      // a minute and bypasses the Pages CDN edge that kept serving a
      // stale version.json (user: "push chesthunnav kani update raledhu").
      const rawRes = await fetch('https://raw.githubusercontent.com/bnreddy-dev/offline-epub-reader/main/version.json', { cache: 'no-store' });
      if (rawRes.ok) { const rj = await rawRes.json(); if (rj && rj.version) { data = rj; source = 'raw'; } }
    } catch (e) {}
    try {
      if (!data) {
      const apiUrl = (typeof window !== 'undefined' && window.__githubApiUrl) || GITHUB_VERSION_API;
      const res = await fetch(apiUrl, { headers: { 'Accept': 'application/vnd.github+json' } });
      if (res.ok) {
        const j = await res.json();
        // GitHub contents API: the file is the base64 `content` field.
        // A mock may return the plain JSON instead — accept both.
        if (j && typeof j.content === 'string') data = JSON.parse(atob(j.content.replace(/\s/g, '')));
        else if (j && j.version) data = j;
        if (data) source = 'api';
      }
      }
    } catch (e) { /* API unreachable / rate-limited — fall back below */ }
    if (!data) {
      // Fallback: version.json. No query buster — proven dead on this host
      // (the edge ignores query strings in its cache key); no-store still
      // bypasses the browser's own HTTP cache.
      const res = await fetch('version.json', { cache: 'no-store' });
      if (!res.ok) return;
      data = await res.json();
      source = 'version.json';
    }
    try { window.__lastCheck = { version: data && data.version, source, at: Date.now() }; } catch (e) {}
    /* v3.10.18 (user, 2026-12-24: popup/header stuck looping): the
       raw version races ahead of what GitHub Pages can actually
       serve (edge lag ~10 min). Prompting then traps him — reload
       lands the same build and the popup returns. Only prompt
       when the Pages-served version itself is newer, i.e. the
       update is truly deliverable by a reload. */
    if (data && data.version && data.version !== APP_VERSION && source !== 'version.json') {
      try {
        const pr = await fetch('version.json', { cache: 'no-store' });
        const pj = pr.ok ? await pr.json() : null;
        if (!pj || pj.version === APP_VERSION) {
          /* v3.12.1 (user, 2026-12-25: "check for updates kottina
             there is no update"): manual check must tell the truth —
             a newer version exists, server still catching up. */
          if (manual) { const ud2 = $('#updateDiag'); if (ud2) ud2.textContent = 'Version ' + data.version + ' is coming — server updating, try in a minute. You are on ' + APP_VERSION + '.'; }
          return;
        }
        data = pj; source = 'version.json';
      } catch (e) { return; }
    }
    const ud = $('#updateDiag');
    if (ud && data && data.version) ud.textContent = 'Latest version: ' + data.version + ' · You are on: ' + APP_VERSION + (data.version === APP_VERSION ? ' (up to date)' : ' — update available');
    if (data && data.version && data.version === APP_VERSION) {
      const b = $('#updateBanner'); if (b) b.classList.add('hidden');
      const pop = $('#updatePopup'); if (pop) pop.classList.add('hidden');
    }
    if (data && data.version && data.version !== APP_VERSION) {
      /* v3.10.12 (user, 2026-12-24: "oka popup ravachu. Enni push
         ayina old popup ayina reload kottinaka latest refresh avvali
         and popups ravadhu"): ONE popup, however many pushes.
         Reload lands the LATEST version (hard-refresh path), and
         after that no popups. If a reload still lands an older
         build (stale edge), the popup does not return this session
         — only the thin banner stays. */
      showUpdateBanner();
      let shown = null;
      try { shown = localStorage.getItem('epubreader.updatePopupShownFor'); } catch (e) {}
      if (manual || shown !== data.version) {
        try { localStorage.setItem('epubreader.updatePopupShownFor', data.version); } catch (e) {}
        showUpdatePopup(data.version);
      }
    }
  } catch (e) {}
}
function showUpdateBanner() {
  const b = $('#updateBanner'); if (!b) return;
  b.classList.remove('hidden');
}
/* v3.8.6 (user request): every update pops on screen. The popup shows
   once per new version; "Later" dismisses it for that version (the
   thin banner stays as the reminder), and the NEXT version pops
   again. Reload uses the same proven path as the banner button. */
function showUpdatePopup(version) {
  const pop = $('#updatePopup'); if (!pop) return;
  try { if (sessionStorage.getItem('epubreader.updateDismissed') === version) return; } catch (e) {}
  const v = $('#updateVer'); if (v) v.textContent = version;
  pop.classList.remove('hidden');
}
/* v3.9.8 (user request): Hard refresh + Clear cache, actions run on
   click. Hard refresh forces the newest service worker, drops the
   cached app shell and reloads — books, place and settings untouched.
   Clear cache deletes every downloadable cache (voice model, voices,
   audio, fonts, modules, shell) EXCEPT the book store
   (epubreader-books-v1) and IndexedDB/localStorage, so books,
   bookmarks, notes and settings stay safe; voices simply download
   once more on next use. */
/* v3.12.3 (user, 2026-12-25): Reload on every update = HARD REFRESH.
   What STAYS: books (IndexedDB + book cache), reading progress,
   bookmarks/notes/highlights, settings, stats — all user data.
   What GOES: every other cache (app shell, fonts, runtime, chapter
   and audio caches) and stale update gates from older versions, so
   the new build starts completely clean. */
async function hardRefreshCore() {
  try {
    if (window.caches) {
      const names = await caches.keys();
      await Promise.all(names.filter(n => n !== BOOK_CACHE && n !== PIPER_CACHE && n !== 'cdn-v1').map(n => caches.delete(n)));
    }
  } catch (e) {}
  try { localStorage.removeItem('epubreader.updatePopupShownFor'); } catch (e) {}
  try { sessionStorage.removeItem('epubreader.updateDismissed'); } catch (e) {}
  try {
    if (navigator.serviceWorker) {
      const r = await navigator.serviceWorker.getRegistration().catch(() => null);
      if (r) await Promise.race([r.update(), sleep(2000)]).catch(() => {});
    }
  } catch (e) {}
  const u = new URL(location.href);
  u.searchParams.set('v', String(Date.now()));
  location.href = u.toString();
}
async function hardRefresh() {
  const btn = $('#btnHardRefresh');
  if (btn) { btn.disabled = true; btn.textContent = 'Refreshing…'; }
  await hardRefreshCore();
}
async function clearAppCaches() {
  const btn = $('#btnClearCache');
  if (btn) { btn.disabled = true; btn.textContent = 'Clearing…'; }
  try {
    if (window.caches) {
      const names = await caches.keys();
      await Promise.all(names.filter(n => n !== BOOK_CACHE && n !== PIPER_CACHE && n !== 'cdn-v1').map(n => caches.delete(n)));
    }
    saveLangDlState({});
    cancelPrefetch();
    if (NEURAL && NEURAL.prefetch) NEURAL.prefetch.clear();
    VOICE_PREP.warmedChapters = new Set();
    renderLangList();
    updateCacheInfo();
    refreshOfflineDiag();
    toast('Cache cleared — books, place and settings are safe. Voices download once more when needed.');
  } catch (e) {
    toast('Cache could not be cleared in this browser.');
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = 'Clear cache'; btn.dataset.armed = ''; }
  }
}
async function doUpdateReload() {
  // v3.10.10 (user, 2026-12-24: "enni tyms click chesina avatam
  // ledhu, malli malli adhe popup"): a plain reload was served the
  // OLD shell from cache, so the popup returned forever. Reload now
  // does the hard-refresh path: drop the shell caches, force the
  // service worker update, then navigate cache-busted. Books,
  // place and settings are untouched.
  ['#btnUpdateNow', '#btnUpdateReload'].forEach(sel => { const b = $(sel); if (b) { b.disabled = true; b.textContent = 'Reloading…'; } });
  await hardRefreshCore();
}

/* ---------------- init ---------------- */
async function init() {
  updateNetUI();
  // v3.6.5 (U): strip a one-time reload cache-buster (?v=...) from the URL
  // so the address bar shows the plain link (clean-link rule). Only the
  // 'v' parameter added by the update-banner reload is removed; any other
  // query parameter is left alone.
  try {
    const u = new URL(location.href);
    if (u.searchParams.has('v')) {
      u.searchParams.delete('v');
      history.replaceState(null, '', u.pathname + u.search + u.hash);
    }
  } catch (e) {}
  // v3.4 (fix D): focus mode must never persist across a reload — a fresh
  // load always starts with the chrome visible.
  document.body.classList.remove('focus-mode');
  // v3.1 (defect 5): a loading state IS visible on app start — the v3 test
  // saw "no loading progress indicator on any load". Show the overlay with
  // progress while the library renders, then hide it.
  showLoad('Loading…', 15);
  // v3: app UI language follows the BROWSER (no picker, no list)
  settings.uiLang = browserUiLang();
  applyDeviceClass();
  applyI18n();
  applyTheme();
  // v3.8: ask the browser to keep our caches/books (best-effort; prevents
  // storage-pressure eviction so "loaded once" stays offline-ready).
  try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {}); } catch (e) {}
  applyFont();
  applyLighting(); // v3.1: brightness / night light overlays
  const sd = $('#setDirection'); if (sd) sd.value = settings.direction;
  // v3.4 (fix f): the genre is auto-detected — show it read-only.
  refreshGenreDisplay();
  const ss = $('#setSleepDefault'); if (ss) ss.value = String(settings.sleepDefault || 0);
  const sev2 = $('#setEdgeVoice'); if (sev2) sev2.value = settings.edgeVoice === 'male' ? 'male' : 'female';
  const sen2 = $('#setEnVoice'); if (sen2) sen2.value = settings.enVoice || 'device';
  const ste2 = $('#setTehiVoice'); if (ste2) ste2.value = settings.tehiVoice === 'google' ? 'google' : 'device';
  const bcu = $('#btnCheckUpdate'); if (bcu) bcu.onclick = () => { const ud = $('#updateDiag'); if (ud) ud.textContent = 'Checking…'; checkForUpdate(true).then(() => { const u2 = $('#updateDiag'); if (u2 && u2.textContent === 'Checking…') u2.textContent = 'Could not check — no connection? You are on ' + APP_VERSION + '.'; }); };
  const bhr = $('#btnHardRefresh'); if (bhr) bhr.onclick = () => { hardRefresh(); };
  const bcc = $('#btnClearCache');
  if (bcc) bcc.onclick = () => {
    if (bcc.dataset.armed === '1') { clearAppCaches(); return; }
    bcc.dataset.armed = '1';
    bcc.textContent = 'Tap again to confirm';
    setTimeout(() => { if (bcc.dataset.armed === '1') { bcc.dataset.armed = ''; bcc.textContent = 'Clear cache'; } }, 4000);
  };
  edgeDiag(window.__edgeTtsDiag || 'Edge status: not tried yet this session');
  const sm = $('#setMoodFollow'); if (sm) sm.checked = !!settings.moodFollow;
  const sem2 = $('#setEmotion'); if (sem2) sem2.checked = settings.emotion !== false;
  const sl = $('#setLargeText'); if (sl) sl.checked = !!settings.largeText;
  const sh = $('#setHighContrast'); if (sh) sh.checked = !!settings.highContrast;
  // v3.1: sync the Lighting-tab toggles + brightness slider.
  const sbo = $('#setBrightnessOn'); if (sbo) sbo.checked = !!settings.brightnessOn;
  const sb = $('#setBrightness'); if (sb) sb.value = settings.brightness || 100;
  const snl = $('#setNightLight'); if (snl) snl.checked = !!settings.nightLight;
  const sp3 = $('#setPage3d'); if (sp3) sp3.checked = settings.page3d !== false;
  const s2p = $('#setTwoPage'); if (s2p) s2p.checked = settings.twoPage !== false;
  const svk = $('#setVolumeKeys'); if (svk) svk.checked = !!settings.volumeKeys;
  const sar = $('#setAutoReadAloud'); if (sar) sar.checked = !!settings.autoReadAloud;
  const sdp = $('#setDefPreview'); if (sdp) sdp.checked = settings.defPreview !== false;
  const sod = $('#setOfflineDict'); if (sod) sod.checked = settings.offlineDict !== false;
  const ver = $('#appVersion'); if (ver) ver.textContent = 'Version ' + APP_VERSION;
  setMood('neutral');
  wire();
  // v3.6.6 (F91a): migrate legacy-stored PDFs BEFORE the first render, so
  // the library / Continue card never show the phantom legacy id.
  await migrateLegacyPdfEntries();
  renderLibrary();
  renderContinueCard();
  renderFreeShelf();
  showScreen('home');
  freeBookDeepLink();
  setLoadProgress(100, 'Ready');
  // v3.6.2 (F62): token-gated. The old unconditional setTimeout(hideLoad,
  // 450) raced any load that started within 450 ms of app start — a
  // save-failure dialog (or any load error) shown in that window was hidden
  // again by the init timer, so the user never saw it. Only hide the
  // initial loading state if no load has started since init.
  const initToken = loadToken;
  setTimeout(() => { if (loadToken === initToken) hideLoad(); }, 450); // keep the loading state visible long enough to see
  registerServiceWorker();
  try {
    if (!localStorage.getItem('epubreader.voiceSimplified')) {
      localStorage.setItem('epubreader.voiceSimplified', '1');
      if (settings.enVoice !== 'device') { settings.enVoice = 'device'; saveSettings(); }
      setTimeout(() => toast('Voice simplified: your phone voice now reads instantly — no download, no servers.'), 1500);
    }
  } catch (e) {}
  refreshDeviceVoices();
  warmVoiceForBook(); // v3.13.5: app open — detect online/offline, warm right voice
  try { if (window.speechSynthesis) speechSynthesis.onvoiceschanged = () => { refreshDeviceVoices(); renderLangList(); }; } catch (e) {}
  window.addEventListener('error', (ev) => {
    try {
      const ad = $('#appDiag');
      if (ad) ad.textContent = 'Last app error: ' + String((ev && ev.message) || 'unknown').slice(0, 140);
      if (!window.__errToasted) { window.__errToasted = true; toast('Something went wrong — Settings → Hard refresh usually fixes it.'); }
    } catch (e) {}
  });
  checkForUpdate(); // v3.1: stale-cache fix — offer reload if a newer build is live
  // v3.6.4 (F77): one check at load is the only chance — if the deploy
  // lands inside the CDN's max-age window the first check compares
  // stale-vs-stale and the banner never appears for the whole session.
  // Re-check whenever the tab becomes visible again and every 5 min.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    checkForUpdate();
    try { if (navigator.serviceWorker) navigator.serviceWorker.getRegistration().then(r => { if (r) r.update(); }).catch(() => {}); } catch (e) {}
  });
  window.addEventListener('resize', () => { applyDeviceClass(); });
  window.addEventListener('orientationchange', () => { setTimeout(applyDeviceClass, 300); });
  setInterval(checkForUpdate, 5 * 60 * 1000);
  // v3.10.6: device voice only — remove old downloaded-voice data once
  // (Kokoro model/audio, Google/Edge audio caches) so no heavy-engine
  // data remains on the phone. Books, place, notes, settings untouched.
  try {
    if (!localStorage.getItem('epubreader.deviceOnlyCleanup')) {
      localStorage.setItem('epubreader.deviceOnlyCleanup', '1');
      if (window.caches) {
        ['kokoro-audio-v1', 'transformers-cache', 'gtts-v3', 'edge-tts-v1'].forEach(n => caches.delete(n).catch(() => {}));
      }
      const st = langDlState(); delete st.en; delete st.te; delete st.hi; saveLangDlState(st);
      setTimeout(() => toast('Old voice downloads removed — your phone voice reads now, storage freed.'), 1600);
    }
  } catch (e) {}
  window.__reader = {
    state, settings,
    openEpub, openPdf, handleFile, loadChapter, playNarration, pauseNarration,
    showPage, nextSentence, prevSentence, buildSentenceSpans, synthesizeNeural, warmVoiceForBook, downloadedPiperFor, piperSynth, piperEnsureLoaded, PIPER_VOICES, piperDownloaded,
    version: APP_VERSION
  };
}
document.addEventListener('DOMContentLoaded', init);
if (document.readyState !== 'loading') init();

