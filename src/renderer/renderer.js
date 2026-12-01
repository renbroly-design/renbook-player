'use strict';

// Interface de Renbook Player (étape 1 : squelette accessible).
(() => {
  const api = window.renbook;
  const $ = (id) => document.getElementById(id);

  const REGION_IDS = ['region-library', 'region-player', 'region-metadata', 'region-text'];

  // Fonctions prévues dans une étape ultérieure du développement (section « Ordre de construction »).
  const COMING_IN_STEP = {
    'convert-mp3': 8,
    'convert-text': 8,
    'backup': 9,
    'restore': 9,
    'add-bookmark': 5,
    'add-note': 5,
    'list-bookmarks': 5,
    'export-notes': 5,
    'sleep-timer': 5,
    'text-enlarge': 6,
    'text-fullscreen': 6,
    'check-updates': 9,
    'whats-new': 9
  };

  // Raccourcis présentés dans Aide > Raccourcis clavier. Les éléments « key.* » sont traduits.
  const SHORTCUTS = [
    ['shortcut.playPause', ['key.space', 'shortcut.inPlayer', 'shortcut.or', 'Ctrl+P']],
    ['shortcut.rewind', ['Ctrl+', 'key.left']],
    ['shortcut.forward', ['Ctrl+', 'key.right']],
    ['shortcut.previousChapter', ['Ctrl+', 'key.pageUp']],
    ['shortcut.nextChapter', ['Ctrl+', 'key.pageDown']],
    ['shortcut.goToChapter', ['Ctrl+G']],
    ['shortcut.volume', ['Ctrl+', 'key.up', ' / ', 'Ctrl+', 'key.down']],
    ['shortcut.speed', ['Ctrl+', 'key.shift', '+', 'key.up', ' / ', 'Ctrl+', 'key.shift', '+', 'key.down']],
    ['shortcut.announce', ['Ctrl+I']],
    ['shortcut.addBookmark', ['Ctrl+B']],
    ['shortcut.addNote', ['Ctrl+', 'key.shift', '+B']],
    ['shortcut.listBookmarks', ['Ctrl+K']],
    ['shortcut.sleepTimer', ['Ctrl+T']],
    ['shortcut.library', ['Ctrl+L']],
    ['shortcut.import', ['Ctrl+O']],
    ['shortcut.importFolder', ['Ctrl+', 'key.shift', '+O']],
    ['shortcut.regions', ['F6', ' / ', 'key.shift', '+F6']],
    ['shortcut.textFullscreen', ['F11']],
    ['shortcut.zoom', ['Ctrl+Plus', ' / ', 'Ctrl+', 'key.minus', ' / ', 'Ctrl+0']],
    ['shortcut.settings', ['Ctrl+', 'key.comma']],
    ['shortcut.help', ['F1']]
  ];

  let strings = {};
  let language = 'fr';
  let settings = {};
  let currentBook = null; // livre en lecture : arrive à l'étape 3
  let books = []; // livres affichés (après recherche, filtre et tri)
  let totalBooks = 0;

  function t(key, vars = {}) {
    const text = Object.prototype.hasOwnProperty.call(strings, key) ? strings[key] : key;
    return text.replace(/\{(\w+)\}/g, (match, name) => (name in vars ? String(vars[name]) : match));
  }

  // Singulier ou pluriel selon la langue : clés « .one » et « .other ».
  function tCount(key, count, vars = {}) {
    const form = new Intl.PluralRules(language).select(count) === 'one' ? 'one' : 'other';
    return t(`${key}.${form}`, { count, ...vars });
  }

  // --- Annonces NVDA ---------------------------------------------------------
  let announceTimer = null;
  function announce(message) {
    const announcer = $('announcer');
    // On vide puis on remplit, pour qu'un même message soit relu s'il est répété.
    announcer.textContent = '';
    clearTimeout(announceTimer);
    announceTimer = setTimeout(() => { announcer.textContent = message; }, 100);
  }

  function comingSoon(command) {
    announce(t('announce.comingInStep', { step: COMING_IN_STEP[command] }));
  }

  // --- Formats ---------------------------------------------------------------
  function formatSpeed(value) {
    return `${new Intl.NumberFormat(language, { maximumFractionDigits: 2 }).format(value)}×`;
  }

  function formatVolume(value) {
    return new Intl.NumberFormat(language, { style: 'percent' }).format(value / 100);
  }

  // --- Traductions et état ---------------------------------------------------
  function applyStrings() {
    document.documentElement.lang = language;
    for (const el of document.querySelectorAll('[data-i18n]')) {
      el.textContent = t(el.dataset.i18n);
    }
    document.title = t('app.name');
    renderJumpButtons();
    renderVolume();
    renderSpeed();
    renderLibrary();
    renderChapters();
    renderPosition(true);
    renderPlayButton();
  }

  function applyState(state) {
    strings = state.strings;
    language = state.language;
    settings = state.settings;
    applyStrings();
  }

  // --- Lecteur ---------------------------------------------------------------
  function renderJumpButtons() {
    const seconds = settings.jumpSeconds || 30;
    $('rewind-button').textContent = t('player.rewind', { seconds });
    $('forward-button').textContent = t('player.forward', { seconds });
  }

  function renderVolume() {
    const value = currentVolume();
    const slider = $('volume');
    slider.value = String(value);
    slider.setAttribute('aria-valuetext', formatVolume(value));
    $('volume-value').textContent = formatVolume(value);
  }

  function renderSpeed() {
    const value = currentSpeed();
    const slider = $('speed');
    slider.value = String(value);
    slider.setAttribute('aria-valuetext', formatSpeed(value));
    $('speed-value').textContent = formatSpeed(value);
  }

  function updateBookAvailability() {
    for (const button of document.querySelectorAll('.needs-book')) {
      // aria-disabled plutôt que disabled : le bouton reste atteignable au clavier et NVDA le dit indisponible.
      if (currentBook) button.removeAttribute('aria-disabled');
      else button.setAttribute('aria-disabled', 'true');
    }
  }

  async function saveSettings(changes) {
    const state = await api.updateSettings(changes);
    settings = state.settings;
    return state;
  }

  // --- Lecteur audio ---------------------------------------------------------
  const T = window.RenbookTimeline;
  const SAVE_EVERY_MS = 10 * 1000;
  const audio = new Audio();
  audio.crossOrigin = 'anonymous'; // nécessaire pour passer par Web Audio (volume au-delà de 100 %)
  audio.preload = 'auto';
  audio.preservesPitch = true; // la voix ne devient pas aiguë quand on accélère

  const player = {
    timeline: null,
    files: [],
    fileIndex: -1,
    volume: 100,
    speed: 1,
    graph: null,
    pausedAt: null,
    lastSave: 0,
    chapterIndex: -1,
    seeking: false,
    outputs: null
  };

  function currentVolume() { return currentBook ? player.volume : (settings.volume ?? 100); }
  function currentSpeed() { return currentBook ? player.speed : (settings.speed ?? 1); }

  // Chaîne Web Audio : élément audio → (normalisation) → gain (jusqu'à 150 %) → sortie.
  function ensureGraph() {
    if (player.graph) return player.graph;
    const ctx = new AudioContext();
    const source = ctx.createMediaElementSource(audio);
    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -24;
    compressor.ratio.value = 4;
    const gain = ctx.createGain();
    player.graph = { ctx, source, compressor, gain };
    connectGraph();
    applyVolume();
    return player.graph;
  }

  function connectGraph() {
    const g = player.graph;
    if (!g) return;
    g.source.disconnect();
    g.compressor.disconnect();
    if (settings.normalize) {
      g.source.connect(g.compressor);
      g.compressor.connect(g.gain);
    } else {
      g.source.connect(g.gain);
    }
    g.gain.connect(g.ctx.destination);
  }

  function applyVolume() {
    if (player.graph) player.graph.gain.gain.value = currentVolume() / 100;
  }

  function applySpeed() {
    audio.defaultPlaybackRate = currentSpeed();
    audio.playbackRate = currentSpeed();
  }

  function absolutePosition() {
    if (!player.timeline || player.fileIndex < 0) return 0;
    return player.timeline.files[player.fileIndex].start + (audio.currentTime || 0);
  }

  function once(target, event) {
    return new Promise((resolve, reject) => {
      const ok = () => { target.removeEventListener('error', ko); resolve(); };
      const ko = () => { target.removeEventListener(event, ok); reject(new Error('media')); };
      target.addEventListener(event, ok, { once: true });
      target.addEventListener('error', ko, { once: true });
    });
  }

  async function loadFile(index, offset) {
    player.fileIndex = index;
    audio.src = player.files[index].url;
    await once(audio, 'loadedmetadata');
    applySpeed();
    audio.currentTime = Math.max(0, offset);
  }

  // Va à une position du livre, en changeant de fichier si besoin, sans couper la lecture.
  async function seekTo(position) {
    if (!player.timeline) return;
    const wasPlaying = !audio.paused;
    const target = T.clamp(position, player.timeline);
    const { fileIndex, offset } = T.locate(target, player.timeline);
    player.seeking = true;
    try {
      if (fileIndex !== player.fileIndex) {
        await loadFile(fileIndex, offset);
        if (wasPlaying) await audio.play();
      } else {
        audio.currentTime = offset;
      }
    } finally {
      player.seeking = false;
    }
    player.chapterIndex = T.chapterAt(target, player.timeline);
    renderPosition(true);
  }

  function chapterTitle(index) {
    const chapter = player.timeline.chapters[index];
    return (chapter && chapter.title) || t('player.chapterNumber', { number: index + 1 });
  }

  function chapterLabel(index) {
    return t('player.chapterOf', { number: index + 1, count: player.timeline.chapters.length, title: chapterTitle(index) });
  }

  // Durée lisible par NVDA : « 1 heure, 5 minutes et 3 secondes ».
  function spokenDuration(seconds) {
    const { hours, minutes, seconds: secs } = T.parts(seconds);
    if (typeof Intl.DurationFormat === 'function') {
      const value = { hours, minutes, seconds: secs };
      return new Intl.DurationFormat(language, { style: 'long', secondsDisplay: hours || minutes ? 'auto' : 'always' }).format(value);
    }
    return T.clock(seconds);
  }

  function renderChapters() {
    const select = $('chapter-select');
    if (!player.timeline) {
      const option = document.createElement('option');
      option.value = '';
      option.textContent = t('player.noChapter');
      select.replaceChildren(option);
      return;
    }
    select.replaceChildren(...player.timeline.chapters.map((chapter, index) => {
      const option = document.createElement('option');
      option.value = String(index);
      option.textContent = `${index + 1}. ${chapterTitle(index)} (${T.clock(chapter.end - chapter.start)})`;
      return option;
    }));
    select.value = String(Math.max(0, player.chapterIndex));
  }

  let lastRenderedSecond = -1;
  function renderPosition(force = false) {
    const slider = $('position-slider');
    if (!player.timeline) {
      $('now-playing').textContent = t('player.nothing');
      $('now-chapter').textContent = '';
      $('position').textContent = t('player.noPosition');
      slider.hidden = true;
      $('position-label').hidden = true;
      return;
    }
    const position = absolutePosition();
    const second = Math.floor(position);
    if (!force && second === lastRenderedSecond) return;
    lastRenderedSecond = second;
    const index = T.chapterAt(position, player.timeline);
    const chapter = player.timeline.chapters[index];
    $('now-playing').textContent = currentBook.author ? `${currentBook.title}, ${currentBook.author}` : currentBook.title;
    $('now-chapter').textContent = chapterLabel(index);
    $('position').textContent = t('player.positionLine', {
      inChapter: T.clock(position - chapter.start),
      chapterLength: T.clock(chapter.end - chapter.start),
      inBook: T.clock(position),
      bookLength: T.clock(player.timeline.duration)
    });
    slider.hidden = false;
    $('position-label').hidden = false;
    slider.max = String(Math.ceil(player.timeline.duration));
    // Pas de mise à jour pendant que le curseur a le focus : NVDA lirait chaque seconde.
    if (document.activeElement !== slider || force) {
      slider.value = String(second);
      slider.setAttribute('aria-valuetext', t('player.sliderValue', { position: spokenDuration(position), total: spokenDuration(player.timeline.duration) }));
    }
    if (document.activeElement !== $('chapter-select') && $('chapter-select').value !== String(index)) {
      $('chapter-select').value = String(index);
    }
    updateMediaSession(index);
  }

  function renderPlayButton() {
    $('play-button').textContent = audio.paused ? t('player.play') : t('player.pause');
  }

  async function savePlayback({ finished = false } = {}) {
    if (!currentBook || !player.timeline) return;
    player.lastSave = Date.now();
    await api.savePlayback({
      id: currentBook.id,
      position: finished ? player.timeline.duration : absolutePosition(),
      volume: player.volume,
      speed: player.speed,
      finished
    });
  }

  // Ouvre un livre audio de la bibliothèque. play : lancer la lecture tout de suite.
  async function openAudioBook(id, { play }) {
    $('player-status').textContent = t('player.opening');
    const result = await api.openBook(id);
    $('player-status').textContent = '';
    if (result.status === 'missing') { announce(t('library.missingAnnounce', { title: result.book.title })); return false; }
    if (result.status === 'text') { announce(t('announce.comingInStep', { step: 6 })); return false; }
    if (result.status !== 'ok') { announce(t('player.openError', { title: result.book ? result.book.title : '' })); return false; }

    if (currentBook && !audio.paused) audio.pause();
    await savePlayback();
    currentBook = result.book;
    player.files = result.files;
    player.timeline = T.build(result.files);
    player.volume = currentBook.volume ?? settings.volume ?? 100;
    player.speed = currentBook.speed ?? settings.speed ?? 1;
    // Livre terminé : on le reprend au début.
    const start = currentBook.finished ? 0 : T.clamp(currentBook.position, player.timeline);
    const { fileIndex, offset } = T.locate(start, player.timeline);
    try {
      await loadFile(fileIndex, offset);
    } catch {
      currentBook = null;
      player.timeline = null;
      announce(t('player.openError', { title: result.book.title }));
      return false;
    }
    player.chapterIndex = T.chapterAt(start, player.timeline);
    player.pausedAt = null;
    applyVolume();
    renderVolume();
    renderSpeed();
    renderChapters();
    renderPosition(true);
    updateBookAvailability();
    setupMediaSession();
    renderPlayerCover();
    mediaSessionChapter = -1;
    const where = { title: currentBook.title, chapter: chapterLabel(player.chapterIndex), time: spokenDuration(start - player.timeline.chapters[player.chapterIndex].start) };
    if (play) {
      announce(start > 0 ? t('player.resumePlaying', where) : t('player.startPlaying', where));
      await play_();
    } else {
      announce(t('player.readyToResume', where));
    }
    return true;
  }

  async function play_() {
    const graph = ensureGraph();
    if (graph.ctx.state === 'suspended') await graph.ctx.resume();
    if (player.pausedAt) {
      // Recul automatique après une longue pause, pour retrouver le fil.
      const back = T.autoRewind(absolutePosition(), Date.now() - player.pausedAt, { seconds: settings.autoRewindSeconds });
      if (back !== absolutePosition()) await seekTo(back);
    }
    player.pausedAt = null;
    applySpeed();
    try { await audio.play(); } catch { announce(t('player.playError')); }
  }

  async function pause() {
    audio.pause();
    player.pausedAt = Date.now();
    await savePlayback();
    refreshLibrary(); // progression à jour dans la liste
  }

  function togglePlay() {
    if (!currentBook) return announce(t('announce.noBook'));
    if (audio.paused) play_();
    else pause();
  }

  function jump(direction) {
    if (!currentBook) return announce(t('announce.noBook'));
    const target = absolutePosition() + direction * (settings.jumpSeconds || 30);
    if (target <= 0) announce(t('player.atStart'));
    else if (target >= player.timeline.duration) { announce(t('player.atEnd')); return; }
    seekTo(target);
  }

  async function previousChapter() {
    if (!currentBook) return announce(t('announce.noBook'));
    const { index, start } = T.previousChapterStart(absolutePosition(), player.timeline);
    await seekTo(start);
    announce(chapterLabel(index));
  }

  async function nextChapter() {
    if (!currentBook) return announce(t('announce.noBook'));
    const next = T.nextChapterStart(absolutePosition(), player.timeline);
    if (!next) return announce(t('player.lastChapter'));
    await seekTo(next.start);
    announce(chapterLabel(next.index));
  }

  function goToChapter() {
    if (!currentBook) return announce(t('announce.noBook'));
    $('chapter-select').focus();
  }

  function announcePosition() {
    if (!currentBook) return announce(t('announce.noBook'));
    const position = absolutePosition();
    const index = T.chapterAt(position, player.timeline);
    const chapter = player.timeline.chapters[index];
    announce(t('player.positionAnnounce', {
      chapter: chapterLabel(index),
      elapsed: spokenDuration(position - chapter.start),
      chapterLeft: spokenDuration(chapter.end - position),
      bookLeft: spokenDuration(player.timeline.duration - position),
      percent: formatPercent(position / player.timeline.duration)
    }));
  }

  async function onEnded() {
    if (player.fileIndex < player.files.length - 1) {
      await loadFile(player.fileIndex + 1, 0);
      await audio.play();
      return;
    }
    await savePlayback({ finished: true });
    renderPlayButton();
    announce(t('player.bookFinished', { title: currentBook.title }));
    refreshLibrary(currentBook.id);
  }

  function onTimeUpdate() {
    if (!player.timeline || player.seeking) return;
    renderPosition();
    // Changement de chapitre pendant l'écoute : annoncé une fois.
    const index = T.chapterAt(absolutePosition(), player.timeline);
    if (index !== player.chapterIndex) {
      player.chapterIndex = index;
      if (!audio.paused) announce(chapterLabel(index));
    }
    if (!audio.paused && Date.now() - player.lastSave > SAVE_EVERY_MS) savePlayback();
  }

  // Liste des chapitres : les flèches parcourent la liste sans sauter ; Entrée (ou un choix
  // à la souris) va au chapitre.
  let chapterKeyboardBrowse = false;
  function onChapterKeyDown(event) {
    chapterKeyboardBrowse = ['ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'].includes(event.key) && !event.altKey;
    if (event.key === 'Enter' && currentBook) {
      event.preventDefault();
      goToSelectedChapter();
    }
  }

  async function goToSelectedChapter() {
    const index = Number($('chapter-select').value);
    const chapter = player.timeline && player.timeline.chapters[index];
    if (!chapter) return;
    await seekTo(chapter.start);
    announce(t('player.wentToChapter', { chapter: chapterLabel(index) }));
  }

  function onChapterChange() {
    if (chapterKeyboardBrowse) { chapterKeyboardBrowse = false; return; }
    if (currentBook) goToSelectedChapter();
  }

  // Curseur de position : flèches = durée des sauts, Page préc./suiv. = 5 minutes, Début/Fin.
  function onPositionKeyDown(event) {
    if (!currentBook) return;
    const step = settings.jumpSeconds || 30;
    const moves = { ArrowRight: step, ArrowUp: step, ArrowLeft: -step, ArrowDown: -step, PageUp: 300, PageDown: -300 };
    let target = null;
    if (event.key in moves) target = absolutePosition() + moves[event.key];
    if (event.key === 'Home') target = 0;
    if (event.key === 'End') target = Math.max(0, player.timeline.duration - 5);
    if (target === null) return;
    event.preventDefault();
    seekTo(target);
  }

  // --- Touches multimédia et panneau multimédia de Windows -------------------
  function setupMediaSession() {
    if (!('mediaSession' in navigator)) return;
    const handlers = {
      play: () => { if (audio.paused) play_(); },
      pause: () => { if (!audio.paused) pause(); },
      stop: () => { if (!audio.paused) pause(); },
      seekbackward: () => jump(-1),
      seekforward: () => jump(1),
      previoustrack: () => previousChapter(),
      nexttrack: () => nextChapter()
    };
    for (const [action, handler] of Object.entries(handlers)) {
      try { navigator.mediaSession.setActionHandler(action, handler); } catch { /* action non prise en charge */ }
    }
  }

  let mediaSessionChapter = -1;
  function updateMediaSession(index) {
    if (!('mediaSession' in navigator) || !currentBook || index === mediaSessionChapter) return;
    mediaSessionChapter = index;
    navigator.mediaSession.metadata = new MediaMetadata({
      title: currentBook.title,
      artist: currentBook.author || '',
      album: chapterTitle(index),
      artwork: currentBook.coverUrl
        ? [{ src: currentBook.coverUrl, type: 'image/jpeg' }]
        : [{ src: '../../assets/logo/renbook-logo-1024.png', sizes: '1024x1024', type: 'image/png' }]
    });
  }

  // --- Casque débranché : pause automatique ----------------------------------
  async function countOutputs() {
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      return devices.filter((d) => d.kind === 'audiooutput').length;
    } catch {
      return null;
    }
  }

  async function watchOutputs() {
    if (!navigator.mediaDevices) return;
    player.outputs = await countOutputs();
    navigator.mediaDevices.addEventListener('devicechange', async () => {
      const count = await countOutputs();
      if (count !== null && player.outputs !== null && count < player.outputs && !audio.paused) {
        pause();
        announce(t('player.outputRemoved'));
      }
      player.outputs = count;
    });
  }

  function setupPlayer() {
    audio.addEventListener('play', renderPlayButton);
    audio.addEventListener('pause', renderPlayButton);
    audio.addEventListener('ended', onEnded);
    audio.addEventListener('timeupdate', onTimeUpdate);
    $('chapter-select').addEventListener('keydown', onChapterKeyDown);
    $('chapter-select').addEventListener('change', onChapterChange);
    $('position-slider').addEventListener('keydown', onPositionKeyDown);
    $('position-slider').addEventListener('change', (e) => { if (currentBook) seekTo(Number(e.target.value)); });
    api.onConverting(({ index, count, progress }) => {
      $('player-status').textContent = t('player.converting', { number: index + 1, count, percent: formatPercent(progress) });
      if (progress === 0) announce(t('player.convertingStart'));
    });
    // Fermeture de la fenêtre : la position est enregistrée avant.
    api.onBeforeClose(async () => {
      try { await savePlayback(); } finally { api.readyToClose(); }
    });
    // Mise en veille, fermeture brutale : sauvegarde au mieux.
    window.addEventListener('pagehide', () => { savePlayback(); });
    watchOutputs();
    renderPlayButton();
  }

  async function setVolume(value, { speak }) {
    const volume = Math.max(0, Math.min(150, Math.round(value / 5) * 5));
    player.volume = volume;
    await saveSettings({ volume }); // valeur par défaut pour les prochains livres
    applyVolume();
    renderVolume();
    if (currentBook) savePlayback();
    if (speak) announce(t('announce.volume', { value: formatVolume(volume) }));
  }

  async function setSpeed(value, { speak }) {
    const speed = Math.max(0.5, Math.min(3, Math.round(value * 20) / 20));
    player.speed = speed;
    await saveSettings({ speed });
    applySpeed();
    renderSpeed();
    if (currentBook) savePlayback();
    if (speak) announce(t('announce.speed', { value: formatSpeed(speed) }));
  }

  // Le curseur qui a le focus est déjà lu par NVDA quand sa valeur change : pas d'annonce en double.
  const speakUnlessFocused = (id) => ({ speak: document.activeElement !== $(id) });

  // --- Bibliothèque ----------------------------------------------------------
  const KIND_LABEL = { audio: 'library.kind.audio', text: 'library.kind.text' };

  function formatPercent(value) {
    return new Intl.NumberFormat(language, { style: 'percent', maximumFractionDigits: 0 }).format(value || 0);
  }

  function formatSize(bytes) {
    const fmt = (value, unit) => new Intl.NumberFormat(language, { style: 'unit', unit, unitDisplay: 'short', maximumFractionDigits: 1 }).format(value);
    if (bytes >= 1024 ** 3) return fmt(bytes / 1024 ** 3, 'gigabyte');
    if (bytes >= 1024 ** 2) return fmt(bytes / 1024 ** 2, 'megabyte');
    return fmt(Math.max(1, Math.round(bytes / 1024)), 'kilobyte');
  }

  function formatDate(ms) {
    return new Intl.DateTimeFormat(language, { dateStyle: 'long' }).format(new Date(ms));
  }

  // Texte d'un livre dans la liste : tout ce qu'il faut entendre pour le reconnaître.
  function bookLabel(book) {
    const parts = [book.title];
    if (book.author) parts.push(book.author);
    parts.push(t(KIND_LABEL[book.kind]));
    if (book.finished) parts.push(t('library.status.finished'));
    else parts.push(formatPercent(book.progress));
    if (book.missing) parts.push(t('library.status.missing'));
    return parts.join(', ');
  }

  function selectedBook() {
    const id = Number($('book-list').value);
    return books.find((b) => b.id === id) || null;
  }

  function renderLibrary(selectId) {
    const list = $('book-list');
    const previous = selectId ?? Number(list.value);
    list.replaceChildren(...books.map((book) => {
      const option = document.createElement('option');
      option.value = String(book.id);
      option.textContent = bookLabel(book);
      if (book.missing) option.className = 'missing';
      return option;
    }));
    if (books.length) {
      const keep = books.some((b) => b.id === previous) ? previous : books[0].id;
      list.value = String(keep);
    }
    const hasBooks = books.length > 0;
    list.hidden = !hasBooks;
    $('book-list-label').hidden = !hasBooks;
    $('book-list-hint').hidden = !hasBooks;
    $('book-actions').hidden = !hasBooks;
    $('library-empty').hidden = totalBooks > 0;
    $('library-no-result').hidden = totalBooks === 0 || hasBooks;
    $('library-count').textContent = totalBooks ? tCount('library.count', books.length, { shown: books.length, total: totalBooks }) : '';
    updateBookActions();
    renderMetadata(metadataBook());
  }

  function updateBookActions() {
    const book = selectedBook();
    $('book-relocate').hidden = !(book && book.missing);
  }

  async function refreshLibrary(selectId) {
    const result = await api.queryLibrary({
      search: $('library-search').value,
      filter: $('library-filter').value,
      sort: $('library-sort').value
    });
    books = result.books;
    totalBooks = result.total;
    renderLibrary(selectId);
  }

  function announceCount() {
    announce(books.length ? tCount('library.countAnnounce', books.length) : t('library.noResult'));
  }

  let searchTimer = null;
  function onSearchInput() {
    clearTimeout(searchTimer);
    // On attend une courte pause dans la frappe, pour ne pas couper NVDA à chaque lettre.
    searchTimer = setTimeout(async () => {
      await refreshLibrary();
      if ($('library-search').value.trim()) announceCount();
    }, 400);
  }

  async function onFilterOrSortChange() {
    await saveSettings({ libraryFilter: $('library-filter').value, librarySort: $('library-sort').value });
    await refreshLibrary();
    announceCount();
  }

  // Compte rendu d'import lu par NVDA en une seule phrase par catégorie.
  function importMessage(report) {
    const names = (items, key) => items.map((i) => i[key]).join(', ');
    const parts = [];
    if (report.added.length === 1) parts.push(t('import.addedOne', { title: report.added[0].title }));
    else if (report.added.length > 1) parts.push(t('import.addedMany', { count: report.added.length }));
    if (report.relocated.length) parts.push(t('import.relocated', { titles: names(report.relocated, 'title') }));
    if (report.duplicates.length) parts.push(t('import.duplicates', { titles: names(report.duplicates, 'existingTitle') }));
    if (report.drm.length) parts.push(t('import.drm', { names: names(report.drm, 'name') }));
    if (report.unsupported.length) parts.push(t('import.unsupported', { names: names(report.unsupported, 'name') }));
    if (report.errors.length) parts.push(t('import.errors', { names: names(report.errors, 'name') }));
    return parts.join(' ') || t('import.nothing');
  }

  async function handleImportReport(report) {
    if (!report) return; // fenêtre de choix annulée
    const focusId = report.added[0]?.id ?? report.relocated[0]?.id ?? report.duplicates[0]?.id;
    // Le nouveau livre doit être visible : on efface une recherche ou un filtre qui le cacherait.
    if (report.added.length && ($('library-search').value || $('library-filter').value !== 'all')) {
      $('library-search').value = '';
      $('library-filter').value = 'all';
      await saveSettings({ libraryFilter: 'all' });
    }
    await refreshLibrary(focusId);
    if (focusId !== undefined && books.length) $('book-list').focus();
    else focusStart();
    announce(importMessage(report));
  }

  async function importBooks(kind) {
    await handleImportReport(await api.importBooks(kind));
  }

  function openBook() {
    const book = selectedBook();
    if (!book) return;
    if (book.missing) {
      announce(t('library.missingAnnounce', { title: book.title }));
      return;
    }
    if (book.kind !== 'audio') {
      announce(t('announce.comingInStep', { step: 6 })); // lecture des livres texte : étape 6
      return;
    }
    openAudioBook(book.id, { play: true }).then((ok) => { if (ok) $('play-button').focus(); });
  }

  function askRemove() {
    const book = selectedBook();
    if (!book) return;
    $('remove-desc').textContent = t('remove.question', { title: book.title });
    $('remove-dialog').dataset.id = String(book.id);
    $('remove-dialog').showModal();
  }

  async function onRemoveClosed() {
    const dialog = $('remove-dialog');
    const id = Number(dialog.dataset.id);
    if (dialog.returnValue !== 'remove') {
      $('book-list').focus();
      return;
    }
    const index = books.findIndex((b) => b.id === id);
    const title = books[index]?.title;
    await api.removeBook(id);
    // Sélection sur le livre suivant, comme dans l'Explorateur de fichiers.
    const next = books[index + 1] || books[index - 1];
    await refreshLibrary(next?.id);
    if (books.length) $('book-list').focus();
    else focusStart();
    announce(t('remove.done', { title }));
  }

  async function relocateBook() {
    const book = selectedBook();
    if (!book) return;
    const result = await api.relocateBook(book.id);
    if (result.status === 'canceled') return;
    await refreshLibrary(book.id);
    $('book-list').focus();
    const messages = {
      ok: () => t('relocate.ok', { title: book.title }),
      mismatch: () => t(book.source === 'folder' ? 'relocate.needFolder' : 'relocate.mismatch'),
      duplicate: () => t('relocate.duplicate', { title: result.existingTitle }),
      drm: () => t('relocate.drm'),
      unsupported: () => t('relocate.unsupported')
    };
    announce((messages[result.status] || (() => t('relocate.error')))());
  }

  // --- Métadonnées (complétées à l'étape 4) ----------------------------------
  function languageName(code) {
    if (!code) return '';
    try { return new Intl.DisplayNames([language], { type: 'language' }).of(code) || code; } catch { return code; }
  }

  function seriesText(book) {
    if (!book.series) return '';
    if (book.seriesIndex == null) return book.series;
    return t('metadata.seriesWithNumber', { series: book.series, number: new Intl.NumberFormat(language).format(book.seriesIndex) });
  }

  function renderMetadata(book) {
    const list = $('metadata-list');
    const cover = $('metadata-cover');
    $('metadata-empty').hidden = Boolean(book);
    list.hidden = !book;
    $('metadata-actions').hidden = !book;
    if (!book) {
      cover.hidden = true;
      return;
    }
    // Couverture : texte alternatif lu par NVDA.
    if (book.coverUrl) {
      cover.src = book.coverUrl;
      cover.alt = t('metadata.coverAlt', { title: book.title });
      cover.hidden = false;
    } else {
      cover.hidden = true;
      cover.removeAttribute('src');
    }
    $('metadata-reread').hidden = book.missing;
    const rows = [
      ['metadata.title', book.title],
      ['metadata.author', book.author],
      ['metadata.narrator', book.narrator],
      ['metadata.series', seriesText(book)],
      ['metadata.publisher', book.publisher],
      ['metadata.year', book.year],
      ['metadata.language', languageName(book.language)],
      ['metadata.genre', book.genre],
      ['metadata.type', t(KIND_LABEL[book.kind])],
      ['metadata.files', book.source === 'folder' ? tCount('metadata.filesCount', book.fileCount) : ''],
      ['metadata.duration', book.duration ? spokenDuration(book.duration) : ''],
      ['metadata.size', formatSize(book.size)],
      ['metadata.added', formatDate(book.addedAt)],
      ['metadata.progress', book.finished ? t('library.status.finished') : formatPercent(book.progress)],
      ['metadata.isbn', book.isbn],
      ['metadata.location', book.path],
      ['metadata.status', book.missing ? t('metadata.missing') : ''],
      ['metadata.edited', book.edited ? t('metadata.editedYes') : ''],
      ['metadata.description', book.description]
    ].filter(([, value]) => value);
    list.replaceChildren(...rows.flatMap(([key, value]) => {
      const dt = document.createElement('dt');
      dt.textContent = t(key);
      const dd = document.createElement('dd');
      dd.textContent = value;
      if (key === 'metadata.location') dd.className = 'path';
      if (key === 'metadata.description') dd.className = 'description';
      return [dt, dd];
    }));
  }

  // Livre affiché dans le panneau : celui choisi dans la liste, sinon celui en lecture.
  function metadataBook() {
    return selectedBook() || currentBook;
  }

  const EDIT_FIELDS = ['title', 'author', 'narrator', 'series', 'seriesIndex', 'publisher', 'year', 'language', 'genre', 'isbn', 'description'];

  function openMetadataEditor() {
    const book = metadataBook();
    if (!book) return announce(t('metadata.empty'));
    const form = $('metadata-form');
    for (const field of EDIT_FIELDS) {
      const value = book[field];
      form.elements[field].value = value == null ? '' : String(value);
    }
    $('metadata-dialog').dataset.id = String(book.id);
    $('metadata-dialog-title').textContent = t('metadataEdit.titleFor', { title: book.title });
    $('metadata-dialog').showModal();
  }

  async function onMetadataEditorClosed() {
    const dialog = $('metadata-dialog');
    if (dialog.returnValue !== 'save') return;
    const form = $('metadata-form');
    const fields = {};
    for (const field of EDIT_FIELDS) fields[field] = form.elements[field].value;
    const index = fields.seriesIndex.trim().replace(',', '.');
    fields.seriesIndex = index === '' || Number.isNaN(Number(index)) ? null : Number(index);
    const updated = await api.updateMetadata(Number(dialog.dataset.id), fields);
    await afterMetadataChange(updated);
    announce(t('metadataEdit.saved'));
  }

  async function rereadMetadata() {
    const book = metadataBook();
    if (!book || book.missing) return;
    announce(t('metadataEdit.rereading'));
    const updated = await api.rereadMetadata(book.id);
    if (!updated) return announce(t('metadataEdit.rereadError'));
    await afterMetadataChange(updated);
    announce(t('metadataEdit.reread', { title: updated.title }));
  }

  async function afterMetadataChange(book) {
    if (!book) return;
    if (currentBook && currentBook.id === book.id) {
      currentBook = { ...currentBook, ...book };
      mediaSessionChapter = -1;
      renderPosition(true);
      renderPlayerCover();
    }
    await refreshLibrary(book.id);
    renderMetadata(metadataBook());
  }

  function renderPlayerCover() {
    const img = $('player-logo');
    img.src = currentBook && currentBook.coverUrl ? currentBook.coverUrl : '../../assets/logo/renbook-logo-1024.png';
  }

  // --- Glisser-déposer -------------------------------------------------------
  function setupDragAndDrop() {
    document.addEventListener('dragover', (event) => {
      if (event.dataTransfer && [...event.dataTransfer.types].includes('Files')) {
        event.preventDefault();
        event.dataTransfer.dropEffect = 'link';
      }
    });
    document.addEventListener('drop', async (event) => {
      if (!event.dataTransfer || !event.dataTransfer.files.length) return;
      event.preventDefault();
      if (isDialogOpen()) return;
      await handleImportReport(await api.importDropped(event.dataTransfer.files));
    });
  }

  // --- Navigation entre zones (F6 / Maj+F6) -----------------------------------
  function visibleRegions() {
    return REGION_IDS.map($).filter((el) => !el.hidden);
  }

  function moveRegion(step) {
    const regions = visibleRegions();
    const index = regions.findIndex((el) => el.contains(document.activeElement));
    const next = index === -1 ? (step > 0 ? 0 : regions.length - 1) : (index + step + regions.length) % regions.length;
    // Le focus va sur la zone elle-même : NVDA annonce son nom grâce à aria-labelledby.
    regions[next].focus();
  }

  // --- Boîtes de dialogue ----------------------------------------------------
  function isDialogOpen() {
    return Boolean(document.querySelector('dialog[open]'));
  }

  async function openSettings() {
    const form = $('settings-form');
    form.elements.language.value = language;
    form.elements.theme.value = settings.theme;
    form.elements.jumpSeconds.value = String(settings.jumpSeconds);
    form.elements.checkUpdatesAtStartup.checked = settings.checkUpdatesAtStartup;
    form.elements.autoRewindSeconds.value = String(settings.autoRewindSeconds);
    form.elements.normalize.checked = settings.normalize;
    form.elements.resumeLastBook.checked = settings.resumeLastBook;
    $('settings-dialog').showModal();
  }

  async function onSettingsClosed() {
    if ($('settings-dialog').returnValue !== 'save') return;
    const form = $('settings-form');
    const state = await api.updateSettings({
      language: form.elements.language.value,
      theme: form.elements.theme.value,
      jumpSeconds: Number(form.elements.jumpSeconds.value),
      checkUpdatesAtStartup: form.elements.checkUpdatesAtStartup.checked,
      autoRewindSeconds: Number(form.elements.autoRewindSeconds.value),
      normalize: form.elements.normalize.checked,
      resumeLastBook: form.elements.resumeLastBook.checked
    });
    applyState(state);
    connectGraph();
    announce(t('settings.saved'));
  }

  function renderShortcuts() {
    const translateToken = (token) => (token.startsWith('key.') || token.startsWith('shortcut.') ? t(token) : token);
    $('shortcuts-body').replaceChildren(...SHORTCUTS.map(([labelKey, tokens]) => {
      const row = document.createElement('tr');
      const action = document.createElement('th');
      action.scope = 'row';
      action.textContent = t(labelKey);
      const keys = document.createElement('td');
      keys.textContent = tokens.map(translateToken).join('');
      row.append(action, keys);
      return row;
    }));
  }

  function openShortcuts() {
    renderShortcuts();
    const dialog = $('shortcuts-dialog');
    dialog.showModal();
    dialog.scrollTop = 0; // le focus va sur « Fermer », en bas : on garde le début du tableau visible
  }

  async function openLicenses() {
    const legal = await api.getLegal();
    $('license-text').value = legal.license || t('licenses.missing');
    $('notices-text').value = legal.notices || t('licenses.missing');
    $('licenses-dialog').showModal();
    $('license-text').focus();
    $('license-text').setSelectionRange(0, 0);
  }

  async function onWelcomeClosed() {
    const chosen = $('welcome-form').elements.language.value;
    applyState(await api.updateSettings({ language: chosen }));
    focusStart();
    announce(t('app.ready'));
  }

  function focusStart() {
    // Bibliothèque vide : on propose directement l'import ; sinon, la liste des livres.
    if (books.length) $('book-list').focus();
    else $('library-import-audio').focus();
  }

  // --- Commandes (menus et raccourcis) ---------------------------------------
  const commands = {
    'play-pause': togglePlay,
    'rewind': () => jump(-1),
    'forward': () => jump(1),
    'previous-chapter': previousChapter,
    'next-chapter': nextChapter,
    'go-to-chapter': goToChapter,
    'announce-position': announcePosition,
    'volume-up': () => setVolume(currentVolume() + 5, speakUnlessFocused('volume')),
    'volume-down': () => setVolume(currentVolume() - 5, speakUnlessFocused('volume')),
    'speed-up': () => setSpeed(currentSpeed() + 0.05, speakUnlessFocused('speed')),
    'speed-down': () => setSpeed(currentSpeed() - 0.05, speakUnlessFocused('speed')),
    'speed-reset': () => setSpeed(1, { speak: true }),
    'import-audio': () => importBooks('audio'),
    'import-audio-folder': () => importBooks('audio-folder'),
    'import-text': () => importBooks('text'),
    'focus-library': () => focusStart(),
    'focus-player': () => $('region-player').focus(),
    'focus-metadata': () => $('region-metadata').focus(),
    'edit-metadata': openMetadataEditor,
    'next-region': () => moveRegion(1),
    'previous-region': () => moveRegion(-1),
    'open-settings': openSettings,
    'shortcuts': openShortcuts,
    'licenses': openLicenses,
    'theme-changed': () => announce(t('announce.theme', { name: t(`settings.theme.${settings.theme}`) })),
    'zoom-changed': () => announce(t('announce.zoom'))
  };
  for (const command of Object.keys(COMING_IN_STEP)) commands[command] = () => comingSoon(command);

  function runCommand(command) {
    const handler = commands[command];
    if (handler && !isDialogOpen()) handler();
  }

  // Champs où Ctrl+Flèche gauche/droite servent à se déplacer de mot en mot.
  function isTextField(el) {
    if (el instanceof HTMLTextAreaElement) return true;
    return el instanceof HTMLInputElement && ['text', 'search'].includes(el.type);
  }

  function onKeyDown(event) {
    if (isDialogOpen()) return;
    const onlyCtrl = event.ctrlKey && !event.shiftKey && !event.altKey && !event.metaKey;
    if (onlyCtrl && (event.key === 'ArrowLeft' || event.key === 'ArrowRight') && !isTextField(event.target)) {
      event.preventDefault();
      runCommand(event.key === 'ArrowLeft' ? 'rewind' : 'forward');
      return;
    }
    // Espace dans le lecteur, quand le focus n'est pas sur une commande qui l'utilise déjà.
    if (event.key === ' ' && !event.ctrlKey && !event.altKey && event.target === $('region-player')) {
      event.preventDefault();
      runCommand('play-pause');
    }
  }

  // --- Démarrage -------------------------------------------------------------
  async function start() {
    applyState(await api.getState());
    updateBookAvailability();
    $('library-filter').value = settings.libraryFilter;
    $('library-sort').value = settings.librarySort;
    await refreshLibrary();
    setupDragAndDrop();
    setupPlayer();

    api.onCommand(runCommand);
    api.onState(applyState);
    document.addEventListener('keydown', onKeyDown);

    for (const button of document.querySelectorAll('[data-command]')) {
      button.addEventListener('click', () => runCommand(button.dataset.command));
    }
    $('library-import-audio').addEventListener('click', () => runCommand('import-audio'));
    $('library-import-text').addEventListener('click', () => runCommand('import-text'));
    $('library-search').addEventListener('input', onSearchInput);
    $('library-filter').addEventListener('change', onFilterOrSortChange);
    $('library-sort').addEventListener('change', onFilterOrSortChange);
    $('book-list').addEventListener('change', () => { updateBookActions(); renderMetadata(selectedBook()); });
    $('book-list').addEventListener('keydown', (event) => {
      if (event.key === 'Enter') { event.preventDefault(); openBook(); }
      if (event.key === 'Delete') { event.preventDefault(); askRemove(); }
    });
    $('book-list').addEventListener('dblclick', openBook);
    $('book-open').addEventListener('click', openBook);
    $('book-remove').addEventListener('click', askRemove);
    $('book-relocate').addEventListener('click', relocateBook);
    $('remove-dialog').addEventListener('close', onRemoveClosed);
    $('metadata-edit').addEventListener('click', openMetadataEditor);
    $('metadata-reread').addEventListener('click', rereadMetadata);
    $('metadata-dialog').addEventListener('close', onMetadataEditorClosed);
    // Métadonnées complétées en arrière-plan : liste et panneau mis à jour sans déplacer le focus.
    api.onLibraryChanged(async () => {
      await refreshLibrary();
      if (currentBook) {
        const fresh = books.find((b) => b.id === currentBook.id);
        if (fresh) await afterMetadataChange(fresh);
      }
    });

    // Curseurs : NVDA lit la valeur (aria-valuetext) ; on enregistre quand l'utilisateur relâche.
    $('volume').addEventListener('input', (e) => {
      const value = Number(e.target.value);
      e.target.setAttribute('aria-valuetext', formatVolume(value));
      $('volume-value').textContent = formatVolume(value);
    });
    $('volume').addEventListener('change', (e) => setVolume(Number(e.target.value), { speak: false }));
    $('speed').addEventListener('input', (e) => {
      const value = Number(e.target.value);
      e.target.setAttribute('aria-valuetext', formatSpeed(value));
      $('speed-value').textContent = formatSpeed(value);
    });
    $('speed').addEventListener('change', (e) => setSpeed(Number(e.target.value), { speak: false }));

    $('settings-dialog').addEventListener('close', onSettingsClosed);
    $('welcome-dialog').addEventListener('close', onWelcomeClosed);
    // Échap ne doit pas sauter le choix de langue au premier lancement.
    $('welcome-dialog').addEventListener('cancel', (event) => event.preventDefault());

    if (settings.language === null) {
      $('welcome-form').elements.language.value = language;
      $('welcome-dialog').showModal();
    } else if (settings.resumeLastBook && settings.lastBookId && books.some((b) => b.id === settings.lastBookId && !b.missing && b.kind === 'audio')) {
      // Reprise du dernier livre, sans lancer la lecture.
      if (await openAudioBook(settings.lastBookId, { play: false })) $('play-button').focus();
      else focusStart();
    } else {
      focusStart();
      announce(t('app.ready'));
    }
  }

  start();
})();
