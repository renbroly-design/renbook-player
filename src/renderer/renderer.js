'use strict';

// Interface de Renbook Player (étape 1 : squelette accessible).
(() => {
  const api = window.renbook;
  const H = window.RenbookHighlights;
  const Icons = window.RenbookIcons;
  // Fenêtre détachée du texte (null quand le texte est dans la fenêtre principale).
  let textWin = null;
  const textWinOpen = () => Boolean(textWin && !textWin.closed);
  // Les éléments sont cherchés dans la fenêtre principale, puis dans celle du texte détaché.
  const $ = (id) => document.getElementById(id) || (textWinOpen() ? textWin.document.getElementById(id) : null);
  const allDocs = () => (textWinOpen() ? [document, textWin.document] : [document]);
  const textHasFocus = () => textWinOpen() && textWin.document.hasFocus();

  const REGION_IDS = ['region-library', 'region-player', 'region-metadata', 'region-text'];


  // Raccourcis présentés dans Aide > Raccourcis clavier. Les éléments « key.* » sont traduits.
  const SHORTCUTS = [
    ['shortcut.playPause', ['key.space', ' / ', 'Ctrl+P']],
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
    ['shortcut.highlight', ['Ctrl+H']],
    ['shortcut.listHighlights', ['Ctrl+', 'key.shift', '+H']],
    ['shortcut.textDetach', ['Ctrl+', 'key.shift', '+D']],
    ['shortcut.zoom', ['Ctrl+Plus', ' / ', 'Ctrl+', 'key.minus', ' / ', 'Ctrl+0']],
    ['shortcut.settings', ['Ctrl+', 'key.comma']],
    ['shortcut.help', ['F1']]
  ];

  let strings = {};
  let appVersion = '';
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
    // On vide puis on remplit, pour qu'un même message soit relu s'il est répété. L'annonce va
    // dans la fenêtre active : NVDA ne lit que celle-là.
    for (const doc of allDocs()) doc.getElementById('announcer').textContent = '';
    clearTimeout(announceTimer);
    announceTimer = setTimeout(() => {
      const doc = textHasFocus() ? textWin.document : document;
      doc.getElementById('announcer').textContent = message;
    }, 100);
  }

  // --- Boutons à icône --------------------------------------------------------
  // Le nom du bouton est lu par NVDA (aria-label) et affiché en info-bulle (title).
  function setLabel(el, text) {
    if (el.dataset.icon) {
      el.setAttribute('aria-label', text);
      el.title = text;
    } else {
      el.textContent = text;
    }
  }

  function setIcon(el, name) {
    if (el.dataset.icon === name && el.querySelector('svg')) return;
    el.dataset.icon = name;
    const svg = Icons.create(el.ownerDocument, name);
    const old = el.querySelector('svg');
    if (old) old.replaceWith(svg); else el.prepend(svg);
  }

  function setupIcons() {
    for (const el of document.querySelectorAll('button[data-icon]')) {
      el.replaceChildren(Icons.create(document, el.dataset.icon));
    }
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
    for (const doc of allDocs()) {
      for (const el of doc.querySelectorAll('[data-i18n]')) setLabel(el, t(el.dataset.i18n));
    }
    document.title = t('app.name');
    if (textWinOpen()) textWin.document.title = textWindowTitle();
    renderHighlightColors();
    renderJumpButtons();
    renderVolume();
    renderSpeed();
    renderLibrary();
    renderChapters();
    renderPosition(true);
    renderPlayButton();
    renderSleepStatus();
  }

  function applyState(state) {
    appVersion = state.version;
    strings = state.strings;
    language = state.language;
    settings = state.settings;
    applyStrings();
  }

  // --- Lecteur ---------------------------------------------------------------
  function renderJumpButtons() {
    if (currentBook && currentBook.kind === 'text') {
      // Livre texte : on avance et on recule de paragraphe en paragraphe.
      setLabel($('rewind-button'), t('text.previousParagraph'));
      setLabel($('forward-button'), t('text.nextParagraph'));
      setIcon($('rewind-button'), 'previous-paragraph');
      setIcon($('forward-button'), 'next-paragraph');
      return;
    }
    const seconds = settings.jumpSeconds || 30;
    setLabel($('rewind-button'), t('player.rewind', { seconds }));
    setLabel($('forward-button'), t('player.forward', { seconds }));
    setIcon($('rewind-button'), 'rewind');
    setIcon($('forward-button'), 'forward');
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
    for (const button of allDocs().flatMap((doc) => [...doc.querySelectorAll('.needs-book')])) {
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
    outputs: null,
    silences: new Map() // fichier → silences détectés (saut des silences)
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
    // sleep.fade : baisse progressive du son avant l'arrêt par la minuterie de sommeil.
    if (player.graph) player.graph.gain.gain.value = (currentVolume() / 100) * sleep.fade;
  }

  function applySpeed() {
    audio.defaultPlaybackRate = currentSpeed();
    audio.playbackRate = currentSpeed();
  }

  function isText() {
    return Boolean(currentBook && currentBook.kind === 'text');
  }

  function absolutePosition() {
    if (isText()) return textView.position;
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

  // Silences du fichier, analysés en arrière-plan la première fois (puis gardés dans la base).
  function requestSilences(index) {
    if (!settings.skipSilence || !currentBook || currentBook.kind !== 'audio' || player.silences.has(index)) return;
    const bookId = currentBook.id;
    player.silences.set(index, null);
    api.silences(bookId, index).then((list) => {
      if (currentBook && currentBook.id === bookId) player.silences.set(index, list || []);
    });
  }

  async function loadFile(index, offset) {
    player.fileIndex = index;
    requestSilences(index);
    audio.src = player.files[index].url;
    await once(audio, 'loadedmetadata');
    applySpeed();
    audio.currentTime = Math.max(0, offset);
  }

  // Va à une position du livre, en changeant de fichier si besoin, sans couper la lecture.
  // options.focus : pour un livre texte, déplacer aussi le focus (et donc la lecture de NVDA).
  async function seekTo(position, { focus = true } = {}) {
    if (!player.timeline) return;
    if (isText()) {
      // Pendant la lecture à voix haute, le focus ne bouge pas (NVDA et la voix parleraient ensemble).
      focusBlock(Math.round(position), { focus: focus && !speech.playing });
      speech.resumable = false;
      if (speech.playing) startSpeaking(textView.position);
      return;
    }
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
    if (sleep.active && sleep.mode === 'chapter') lockSleepChapter();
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
      option.textContent = isText()
        ? `${index + 1}. ${chapterTitle(index)}`
        : `${index + 1}. ${chapterTitle(index)} (${T.clock(chapter.end - chapter.start)})`;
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
    slider.hidden = false;
    $('position-label').hidden = false;
    if (isText()) {
      const total = textView.blocks.length;
      $('position').textContent = t('text.positionLine', { number: formatNumber(position + 1), total: formatNumber(total), percent: formatPercent(position / Math.max(1, total - 1)) });
      slider.max = String(Math.max(0, total - 1));
      if (document.activeElement !== slider || force) {
        slider.value = String(position);
        slider.setAttribute('aria-valuetext', textSliderValue(position));
      }
      if (document.activeElement !== $('chapter-select') && $('chapter-select').value !== String(index)) $('chapter-select').value = String(index);
      return;
    }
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
    // Livre texte : l'état vient de la lecture à voix haute (stable entre deux morceaux de texte).
    const playing = isText() ? speech.playing : !audio.paused;
    for (const id of ['play-button', 'text-play-button']) {
      const button = $(id);
      setLabel(button, playing ? t('player.pause') : t('player.play'));
      setIcon(button, playing ? 'pause' : 'play');
    }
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
    if (result.status !== 'ok') { announce(t('player.openError', { title: result.book ? result.book.title : '' })); return false; }

    if (currentBook && !audio.paused) audio.pause();
    await savePlayback();
    stopSpeaking();
    closeTextView();
    currentBook = result.book;
    renderJumpButtons();
    player.files = result.files;
    player.silences = new Map();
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
    if (isText()) {
      speech.playing = false;
      speech.resumable = true;
      renderPlayButton();
    }
    player.pausedAt = Date.now();
    await savePlayback();
    refreshLibrary(); // progression à jour dans la liste
  }

  function togglePlay() {
    if (!currentBook) return announce(t('announce.noBook'));
    if (isText()) {
      if (speech.playing) return pause();
      return resumeOrStartSpeaking();
    }
    if (audio.paused) play_();
    else pause();
  }

  function jump(direction) {
    if (!currentBook) return announce(t('announce.noBook'));
    if (isText()) {
      // Livre texte : paragraphe précédent ou suivant.
      const next = textView.position + direction;
      if (next < 0) return announce(t('text.atStart'));
      if (next >= textView.blocks.length) return announce(t('text.atEnd'));
      return seekTo(next);
    }
    const target = absolutePosition() + direction * (settings.jumpSeconds || 30);
    if (target <= 0) announce(t('player.atStart'));
    else if (target >= player.timeline.duration) { announce(t('player.atEnd')); return; }
    seekTo(target);
  }

  async function previousChapter() {
    if (!currentBook) return announce(t('announce.noBook'));
    const { index, start } = T.previousChapterStart(absolutePosition(), player.timeline, isText() ? 0 : 3);
    await seekTo(start);
    if (!isText()) announce(chapterLabel(index)); // livre texte : NVDA lit le titre qui reçoit le focus
  }

  async function nextChapter() {
    if (!currentBook) return announce(t('announce.noBook'));
    const next = T.nextChapterStart(absolutePosition(), player.timeline);
    if (!next) return announce(t('player.lastChapter'));
    await seekTo(next.start);
    if (!isText()) announce(chapterLabel(next.index));
  }

  function goToChapter() {
    if (!currentBook) return announce(t('announce.noBook'));
    $('chapter-select').focus();
  }

  function announcePosition() {
    if (!currentBook) return announce(t('announce.noBook'));
    const position = absolutePosition();
    if (isText()) {
      return announce(t('text.positionAnnounce', {
        chapter: chapterLabel(T.chapterAt(position, player.timeline)),
        position: textSliderValue(position)
      }));
    }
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
    if (isText()) return onSpeechEnded();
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
    if (!player.timeline || player.seeking || isText()) return;
    // Saut des silences : on passe directement à la fin d'un long silence, sans toucher à la voix.
    if (settings.skipSilence && !audio.paused) {
      const target = T.silenceSkipTarget(audio.currentTime, player.silences.get(player.fileIndex));
      if (target !== null) audio.currentTime = target;
    }
    renderPosition();
    // Changement de chapitre pendant l'écoute : silencieux par défaut, pour ne pas couvrir le livre
    // avec le lecteur d'écran (Ctrl+I donne le chapitre à la demande). Annonce possible en option.
    const index = T.chapterAt(absolutePosition(), player.timeline);
    if (index !== player.chapterIndex) {
      player.chapterIndex = index;
      if (!audio.paused && settings.announceChapters) announce(chapterLabel(index));
    }
    if (!audio.paused && Date.now() - player.lastSave > SAVE_EVERY_MS) savePlayback();
    // Fin du chapitre visée par la minuterie : arrêt précis, sans attendre la seconde suivante.
    if (sleep.active && sleep.mode === 'chapter' && !audio.paused && absolutePosition() >= sleep.chapterEnd - 0.25) sleepTick();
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
    if (!isText()) announce(t('player.wentToChapter', { chapter: chapterLabel(index) }));
  }

  function onChapterChange() {
    if (chapterKeyboardBrowse) { chapterKeyboardBrowse = false; return; }
    if (currentBook) goToSelectedChapter();
  }

  // Curseur de position : flèches = durée des sauts, Page préc./suiv. = 5 minutes, Début/Fin.
  function onPositionKeyDown(event) {
    if (!currentBook) return;
    if (isText()) {
      // Paragraphe par paragraphe ; Page préc./suiv. : 10 paragraphes. Le focus reste sur le curseur.
      const moves = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, PageUp: 10, PageDown: -10 };
      let target = null;
      if (event.key in moves) target = textView.position + moves[event.key];
      if (event.key === 'Home') target = 0;
      if (event.key === 'End') target = textView.blocks.length - 1;
      if (target === null) return;
      event.preventDefault();
      focusBlock(Math.max(0, Math.min(textView.blocks.length - 1, target)), { focus: false });
      speech.resumable = false;
      if (speech.playing) startSpeaking(textView.position);
      const slider = $('position-slider');
      slider.value = String(textView.position);
      slider.setAttribute('aria-valuetext', textSliderValue(textView.position));
      return;
    }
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

  // --- Livres texte : fenêtre de texte -----------------------------------------
  const textView = { blocks: [], nodes: [], position: 0, fullscreen: false, lastSaved: -1, observerTimer: null, highlights: [], hlBlocks: new Map() };

  function formatNumber(n) {
    return new Intl.NumberFormat(language).format(n);
  }

  function textSliderValue(position) {
    const total = textView.blocks.length;
    return t('text.sliderValue', { number: formatNumber(position + 1), total: formatNumber(total), percent: formatPercent(position / Math.max(1, total - 1)) });
  }

  function renderTextContent() {
    const container = $('text-content');
    const fragment = document.createDocumentFragment();
    textView.nodes = textView.blocks.map((block, index) => {
      const el = document.createElement(block.k === 'h' ? 'h3' : 'p');
      el.textContent = block.t;
      el.tabIndex = -1; // focalisable par programme : NVDA lit le paragraphe qui reçoit le focus
      el.dataset.i = String(index);
      fragment.append(el);
      return el;
    });
    container.replaceChildren(fragment);
    textView.hlBlocks = H.colorsByBlock(textView.highlights);
    for (const index of textView.hlBlocks.keys()) renderBlock(index);
    container.lang = currentBook.language || language;
    applyTextZoom();
  }

  // Un paragraphe et ses passages surlignés (simples <span> : NVDA ne les signale pas de lui-même,
  // l'annonce est une option des paramètres).
  function renderBlock(index) {
    const node = textView.nodes[index];
    const block = textView.blocks[index];
    if (!node || !block) return;
    const parts = H.segments(block.t, index, textView.highlights);
    node.replaceChildren(...parts.map((part) => {
      if (!part.color) return document.createTextNode(part.text);
      const span = document.createElement('span');
      span.className = `hl hl-${part.color}${part.style === 'underline' ? ' hl-u' : ''}`;
      span.textContent = part.text;
      return span;
    }));
  }

  function refreshHighlightBlocks(list) {
    const touched = new Set();
    for (const h of list) for (let b = h.start.block; b <= h.end.block; b++) touched.add(b);
    textView.hlBlocks = H.colorsByBlock(textView.highlights);
    for (const b of touched) renderBlock(b);
  }

  function applyTextZoom() {
    $('text-content').style.fontSize = `${(settings.textZoom || 100) * 1.15 / 100}rem`;
  }

  function setTextPosition(index) {
    if (!isText() || index < 0 || index >= textView.blocks.length) return;
    textView.position = index;
    player.chapterIndex = T.chapterAt(index, player.timeline);
    renderPosition(true);
    // Mémoire de lecture : enregistrée au plus toutes les 10 secondes pendant la lecture.
    if (index !== textView.lastSaved && Date.now() - player.lastSave > SAVE_EVERY_MS) {
      textView.lastSaved = index;
      savePlayback();
    }
  }

  function focusBlock(index, { focus = true } = {}) {
    const node = textView.nodes[Math.max(0, Math.min(textView.nodes.length - 1, index))];
    if (!node) return;
    node.scrollIntoView({ block: 'start' });
    if (focus) node.focus({ preventScroll: true });
    setTextPosition(Number(node.dataset.i));
  }

  // Défilement (souris, ou NVDA qui fait défiler en lisant) : le premier paragraphe visible
  // devient la position de lecture.
  function onTextScroll() {
    if (speech.playing) {
      // Défilement par l'utilisateur pendant la lecture : le suivi s'arrête jusqu'à ce qu'il le redemande.
      if (Date.now() > speech.programmaticScrollUntil && speech.follow) {
        speech.follow = false;
        $('speech-follow').hidden = false;
      }
      return;
    }
    clearTimeout(textView.observerTimer);
    textView.observerTimer = setTimeout(() => {
      const scroller = $('text-scroll');
      const box = scroller.getBoundingClientRect();
      const el = scroller.ownerDocument.elementFromPoint(box.left + box.width / 2, box.top + 24);
      const block = el && el.closest('[data-i]');
      if (block && $('text-content').contains(block)) setTextPosition(Number(block.dataset.i));
    }, 250);
  }

  function showReadingLayout(on) {
    // Texte détaché : la fenêtre principale garde sa disposition habituelle.
    document.body.classList.toggle('reading', on && !textWinOpen());
    $('region-text').hidden = !on;
    if (!on) {
      document.body.classList.remove('text-large');
      if (textView.fullscreen) setTextFullscreen(false);
    }
    applyTextLayout();
  }

  function closeTextView() {
    if (!textView.blocks.length) return;
    textView.blocks = [];
    textView.nodes = [];
    textView.highlights = [];
    textView.hlBlocks = new Map();
    $('text-content').replaceChildren();
    if (textWinOpen()) attachText({ keepPreference: true });
    showReadingLayout(false);
  }

  function chaptersWithEnds(chapters, total) {
    return chapters.map((c, i) => ({ title: c.title, start: c.start, end: i + 1 < chapters.length ? chapters[i + 1].start : total }));
  }

  // Ouvre un livre texte : texte affiché, position reprise, focus sur le paragraphe en cours.
  async function openTextBook(id, { allowOcr = true } = {}) {
    $('player-status').textContent = t('text.opening');
    let result = await api.openTextBook(id);
    $('player-status').textContent = '';
    if (result.status === 'needs-ocr') {
      if (!result.ocrAvailable) { announce(t('ocr.unavailable', { title: result.book.title })); return false; }
      if (!allowOcr) { announce(t('ocr.needed', { title: result.book.title })); return false; }
      result = await runOcr(result.book, result.pages);
      if (!result) return false;
    }
    const messages = {
      missing: 'library.missingAnnounce', drm: 'text.drm', unsupported: 'text.unsupported', empty: 'text.empty', error: 'player.openError'
    };
    if (result.status !== 'ok') {
      announce(t(messages[result.status] || 'player.openError', { title: result.book ? result.book.title : '' }));
      return false;
    }
    if (currentBook && !audio.paused) audio.pause();
    await savePlayback();
    // Plus de son en cours : nouveau livre texte, lecture à voix haute remise à zéro.
    stopSpeaking();
    audio.removeAttribute('src');
    player.files = [];
    player.fileIndex = -1;
    currentBook = result.book;
    textView.blocks = result.blocks;
    player.timeline = { duration: result.blocks.length, files: [], chapters: chaptersWithEnds(result.chapters, result.blocks.length) };
    player.volume = currentBook.volume ?? settings.volume ?? 100;
    player.speed = currentBook.speed ?? settings.speed ?? 1;
    const start = currentBook.finished ? 0 : Math.max(0, Math.min(result.blocks.length - 1, Math.round(currentBook.position || 0)));
    textView.position = start;
    textView.lastSaved = start;
    textView.highlights = await api.listHighlights(currentBook.id);
    player.chapterIndex = T.chapterAt(start, player.timeline);
    renderTextContent();
    showReadingLayout(true);
    if (settings.textDetached && !textWinOpen()) await detachText({ quiet: true });
    renderJumpButtons();
    renderVolume();
    renderSpeed();
    renderChapters();
    updateBookAvailability();
    renderPlayerCover();
    renderPosition(true);
    announce(t(start > 0 ? 'text.resumed' : 'text.opened', { title: currentBook.title, chapter: chapterLabel(player.chapterIndex) }));
    // Le focus va sur le paragraphe en cours, après l'annonce : NVDA le lit ensuite.
    setTimeout(() => focusBlock(start), 700);
    return true;
  }

  // --- Reconnaissance de texte (OCR) des PDF scannés --------------------------
  let ocrCancelled = false;

  async function runOcr(book, pages) {
    const ok = await confirmDialog({
      title: t('ocr.title'),
      message: tCount('ocr.question', pages, { title: book.title }),
      confirm: t('ocr.start')
    });
    if (!ok) return null;
    ocrCancelled = false;
    const dialog = $('ocr-dialog');
    const progress = $('ocr-progress');
    progress.value = 0;
    $('ocr-progress-text').textContent = t('ocr.preparing');
    dialog.showModal();
    $('ocr-cancel').focus();
    let doc = null;
    try {
      const pdfjs = await import('../../node_modules/pdfjs-dist/build/pdf.min.mjs');
      pdfjs.GlobalWorkerOptions.workerSrc = new URL('../../node_modules/pdfjs-dist/build/pdf.worker.min.mjs', location.href).href;
      const data = await api.ocrPdfData(book.id);
      doc = await pdfjs.getDocument({ data, isEvalSupported: false }).promise;
      const recognized = [];
      let lastStep = 0;
      for (let n = 1; n <= doc.numPages; n++) {
        if (ocrCancelled) break;
        const page = await doc.getPage(n);
        const base = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: Math.min(3, 2200 / base.width) });
        const canvas = document.createElement('canvas');
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        const context = canvas.getContext('2d');
        context.fillStyle = '#ffffff';
        context.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvas, canvasContext: context, viewport }).promise;
        const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
        const answer = await api.ocrPage(await blob.arrayBuffer());
        page.cleanup();
        if (answer.status === 'no-language' || answer.status === 'unavailable') {
          announce(t(answer.status === 'no-language' ? 'ocr.noLanguage' : 'ocr.unavailable', { title: book.title }));
          return null;
        }
        recognized.push(answer.status === 'ok' ? answer.lines : []);
        const percent = Math.round((n / doc.numPages) * 100);
        progress.value = percent;
        $('ocr-progress-text').textContent = t('ocr.progress', { page: n, count: doc.numPages, percent: formatPercent(percent / 100) });
        // Annonce tous les 10 %, pour suivre sans être interrompu à chaque page.
        if (percent >= lastStep + 10) {
          lastStep = percent - (percent % 10);
          announce(t('ocr.progressAnnounce', { percent: formatPercent(lastStep / 100) }));
        }
      }
      if (ocrCancelled) {
        announce(t('ocr.cancelled'));
        return null;
      }
      announce(t('ocr.done'));
      return api.ocrFinish(book.id, recognized);
    } catch {
      announce(t('ocr.error', { title: book.title }));
      return null;
    } finally {
      if (doc) await (typeof doc.destroy === 'function' ? doc.destroy() : doc.loadingTask.destroy());
      if (dialog.open) dialog.close();
    }
  }

  // --- Lecture à voix haute des livres texte (Piper) -------------------------
  const S = window.RenbookSpeech;
  const speech = {
    playing: false, resumable: false, block: 0, part: 0, generation: 0,
    parts: new Map(), requests: new Map(), follow: true, programmaticScrollUntil: 0, current: null
  };

  function speechParts(block) {
    if (!speech.parts.has(block)) speech.parts.set(block, S.splitForSpeech(textView.blocks[block].t));
    return speech.parts.get(block);
  }

  function nextSpeechItem(block, part) {
    if (part + 1 < speechParts(block).length) return { block, part: part + 1 };
    for (let b = block + 1; b < textView.blocks.length; b++) {
      if (speechParts(b).length) return { block: b, part: 0 };
    }
    return null;
  }

  function requestSpeech(item) {
    const key = `${item.block}:${item.part}`;
    if (!speech.requests.has(key)) speech.requests.set(key, api.ttsSpeak(speechParts(item.block)[item.part], settings.ttsVoice));
    return speech.requests.get(key);
  }

  // Les deux morceaux suivants sont préparés pendant la lecture : pas de silence entre eux.
  function prefetchSpeech(item) {
    let next = item;
    for (let n = 0; n < 2; n++) {
      next = next && nextSpeechItem(next.block, next.part);
      if (next) requestSpeech(next);
    }
  }

  function highlightSpoken(block) {
    if (speech.current) speech.current.classList.remove('spoken');
    speech.current = textView.nodes[block] || null;
    if (speech.current) speech.current.classList.add('spoken');
  }

  function scrollToSpoken() {
    if (!speech.current) return;
    speech.programmaticScrollUntil = Date.now() + 600;
    speech.current.scrollIntoView({ block: 'center' });
  }

  async function speakItem(item, generation) {
    if (generation !== speech.generation) return;
    speech.block = item.block;
    speech.part = item.part;
    if (item.part === 0 || speech.current !== textView.nodes[item.block]) {
      highlightSpoken(item.block);
      if (speech.follow) scrollToSpoken();
      setTextPosition(item.block);
    }
    prefetchSpeech(item);
    const result = await requestSpeech(item);
    speech.requests.delete(`${item.block}:${item.part}`);
    if (generation !== speech.generation) return;
    if (result.status !== 'ok') {
      stopSpeaking();
      if (result.status === 'voice' || result.status === 'engine') {
        announce(t('tts.setupNeeded'));
        openVoicesDialog();
      } else {
        announce(t('tts.error'));
      }
      return;
    }
    audio.src = result.url;
    try {
      await once(audio, 'loadedmetadata');
      if (generation !== speech.generation) return;
      applySpeed();
      await audio.play();
    } catch {
      if (generation === speech.generation) { stopSpeaking(); announce(t('tts.error')); }
    }
  }

  async function onSpeechEnded() {
    if (!speech.playing) return;
    const next = nextSpeechItem(speech.block, speech.part);
    if (next && sleep.active && sleep.mode === 'chapter' && next.block >= sleep.chapterEnd) {
      // Minuterie « fin du chapitre » : on s'arrête avant le chapitre suivant.
      setTextPosition(next.block);
      await pause();
      stopSleepTimer();
      announce(t('sleep.stopped'));
      return;
    }
    if (!next) {
      stopSpeaking();
      await savePlayback({ finished: true });
      announce(t('player.bookFinished', { title: currentBook.title }));
      refreshLibrary(currentBook.id);
      return;
    }
    speakItem(next, speech.generation);
  }

  // Vérifie que le moteur et une voix sont installés ; sinon, ouvre le choix de la voix.
  async function ensureVoiceReady() {
    const status = await api.ttsStatus();
    if (!status.available) {
      announce(t('tts.unavailable'));
      return false;
    }
    const chosen = status.voices.find((v) => v.id === status.voice);
    if (!status.engineInstalled || !chosen || !chosen.installed) {
      announce(t('tts.setupNeeded'));
      openVoicesDialog();
      return false;
    }
    return true;
  }

  async function startSpeaking(fromBlock) {
    if (!isText()) return;
    if (!(await ensureVoiceReady())) return;
    const graph = ensureGraph();
    if (graph.ctx.state === 'suspended') await graph.ctx.resume();
    speech.generation++;
    speech.requests.clear();
    speech.playing = true;
    speech.resumable = false;
    speech.follow = true;
    $('speech-follow').hidden = true;
    player.pausedAt = null;
    renderPlayButton();
    let start = Math.max(0, Math.min(textView.blocks.length - 1, fromBlock));
    while (start < textView.blocks.length - 1 && !speechParts(start).length) start++;
    speakItem({ block: start, part: 0 }, speech.generation);
  }

  async function resumeOrStartSpeaking() {
    // Reprise au même endroit après une pause courte ; sinon, depuis le début du paragraphe en cours.
    if (speech.resumable && audio.src && speech.block === textView.position
      && Date.now() - (player.pausedAt || 0) < 5 * 60 * 1000) {
      if (!(await ensureVoiceReady())) return;
      speech.playing = true;
      player.pausedAt = null;
      renderPlayButton();
      try { await audio.play(); } catch { startSpeaking(textView.position); }
      return;
    }
    startSpeaking(textView.position);
  }

  function stopSpeaking() {
    speech.generation++;
    speech.requests.clear();
    speech.parts.clear();
    if (speech.playing) audio.pause();
    speech.playing = false;
    speech.resumable = false;
    $('speech-follow').hidden = true;
    highlightSpoken(-1);
    renderPlayButton();
  }

  // --- Voix de lecture : choix, extraits, téléchargements --------------------
  const previewAudio = new Audio();
  let voices = { voices: [], engineInstalled: false, available: false, voice: null };
  let voiceBusy = false;

  function formatMegabytes(bytes) {
    return new Intl.NumberFormat(language, { style: 'unit', unit: 'megabyte', unitDisplay: 'short', maximumFractionDigits: 0 }).format(bytes / 1e6);
  }

  function voiceLabel(v) {
    const parts = [v.label];
    if (v.gender) parts.push(t(`tts.gender.${v.gender}`));
    parts.push(t(`tts.quality.${v.quality}`));
    parts.push(formatMegabytes(v.size));
    parts.push(t('tts.license', { license: v.license }));
    if (v.recommended) parts.push(t('tts.recommended'));
    parts.push(v.installed ? t('tts.installed') : t('tts.notInstalled'));
    if (v.id === voices.voice) parts.push(t('tts.inUse'));
    return parts.join(', ');
  }

  function selectedVoice() {
    return voices.voices.find((v) => v.id === $('voices-list').value) || null;
  }

  async function refreshVoices(selectId) {
    voices = await api.ttsStatus();
    const list = $('voices-list');
    const keep = selectId || list.value || voices.voice || (voices.voices.find((v) => v.recommended) || {}).id;
    list.replaceChildren(...voices.voices.map((v) => {
      const option = document.createElement('option');
      option.value = v.id;
      option.textContent = voiceLabel(v);
      return option;
    }));
    if (keep) list.value = keep;
    $('engine-status').textContent = !voices.available
      ? t('tts.unavailable')
      : (voices.engineInstalled ? t('tts.engineReady') : t('tts.engineMissing', { size: formatMegabytes(voices.engine.size) }));
    $('engine-install').hidden = !voices.available || voices.engineInstalled;
    renderVoiceDetail();
  }

  function renderVoiceDetail() {
    const v = selectedVoice();
    $('voice-download').hidden = !v || v.installed;
    $('voice-use').hidden = !v || !v.installed || v.id === voices.voice;
    $('voice-remove').hidden = !v || !v.installed;
  }

  async function openVoicesDialog() {
    if ($('voices-dialog').open) return;
    await refreshVoices();
    $('voice-progress').hidden = true;
    $('voice-progress-text').textContent = '';
    $('voices-dialog').showModal();
    $('voices-list').focus();
  }

  async function playVoiceSample() {
    const v = selectedVoice();
    if (!v) return;
    previewAudio.pause();
    announce(t('tts.sampleLoading'));
    // Voix installée : on l'entend lire une phrase ; sinon, extrait officiel en ligne.
    const result = v.installed && voices.engineInstalled
      ? await api.ttsSpeak(t('tts.sampleText', { name: v.label }), v.id)
      : await api.ttsSample(v.id);
    if (result.status !== 'ok') return announce(t('tts.sampleError'));
    previewAudio.src = result.url;
    previewAudio.volume = Math.min(1, currentVolume() / 100);
    try { await previewAudio.play(); } catch { announce(t('tts.sampleError')); }
  }

  let lastProgressStep = -1;
  function onTtsProgress({ progress }) {
    const percent = Math.round(progress * 100);
    $('voice-progress').hidden = false;
    $('voice-progress').value = percent;
    $('voice-progress-text').textContent = t('tts.downloading', { percent: formatPercent(progress) });
    // Annonce tous les 10 %.
    const step = Math.floor(percent / 10);
    if (step > lastProgressStep && step < 10) {
      lastProgressStep = step;
      if (step > 0) announce(t('tts.downloading', { percent: formatPercent(step / 10) }));
    }
  }

  async function runDownload(task, doneMessage) {
    if (voiceBusy) return announce(t('tts.busy'));
    voiceBusy = true;
    lastProgressStep = -1;
    $('voice-progress').hidden = false;
    $('voice-progress').value = 0;
    try {
      const result = await task();
      if (result.status !== 'ok') {
        announce(t(result.status === 'checksum' ? 'tts.checksum' : 'tts.downloadError'));
        return false;
      }
      announce(doneMessage);
      return true;
    } finally {
      voiceBusy = false;
      $('voice-progress').hidden = true;
      $('voice-progress-text').textContent = '';
    }
  }

  async function installEngine() {
    const ok = await confirmDialog({
      title: t('tts.engineTitle'),
      message: t('tts.engineQuestion', { size: formatMegabytes(voices.engine.size), license: voices.engine.license, bundled: voices.engine.bundled }),
      confirm: t('tts.download')
    });
    if (!ok) return false;
    const done = await runDownload(() => api.ttsInstallEngine(), t('tts.engineInstalled'));
    await refreshVoices();
    $('voices-list').focus();
    return done;
  }

  async function downloadVoice(v) {
    if (!v) return;
    if (!voices.engineInstalled && voices.available) {
      // Le moteur d'abord, avec sa propre question (licences).
      if (!(await installEngine())) return;
    }
    const ok = await confirmDialog({
      title: t('tts.voiceTitle'),
      message: t('tts.voiceQuestion', { name: v.label, quality: t(`tts.quality.${v.quality}`), size: formatMegabytes(v.size), license: v.license }),
      confirm: t('tts.download')
    });
    if (!ok) return $('voices-list').focus();
    const done = await runDownload(() => api.ttsInstallVoice(v.id), t('tts.voiceInstalled', { name: v.label }));
    if (done && !voices.voice) await useVoice(v, { quiet: true });
    await refreshVoices(v.id);
    $('voices-list').focus();
  }

  async function useVoice(v, { quiet = false } = {}) {
    if (!v || !v.installed) return;
    await saveSettings({ ttsVoice: v.id });
    await refreshVoices(v.id);
    if (!quiet) announce(t('tts.voiceChosen', { name: v.label }));
    // Lecture en cours : elle continue avec la nouvelle voix.
    if (speech.playing) startSpeaking(speech.block);
  }

  async function removeVoice() {
    const v = selectedVoice();
    if (!v || !v.installed) return;
    const ok = await confirmDialog({ title: t('tts.removeTitle'), message: t('tts.removeQuestion', { name: v.label }), confirm: t('bookmarks.deleteConfirm') });
    if (ok) {
      if (speech.playing && v.id === voices.voice) stopSpeaking();
      await api.ttsRemoveVoice(v.id);
      await refreshVoices(v.id);
      announce(t('tts.removed', { name: v.label }));
    }
    $('voices-list').focus();
  }

  // --- Conversion en M4B ----------------------------------------------------
  const conversion = { items: [], cover: null, running: false, lastStep: -1 };

  function convertItemLabel(item, index) {
    return t('convert.item', { number: index + 1, title: item.title, file: item.name, duration: T.clock(item.duration) });
  }

  function renderConvertList(selectIndex) {
    const list = $('convert-list');
    list.replaceChildren(...conversion.items.map((item, index) => {
      const option = document.createElement('option');
      option.value = String(index);
      option.textContent = convertItemLabel(item, index);
      return option;
    }));
    const has = conversion.items.length > 0;
    $('convert-files').hidden = !has;
    $('convert-empty').hidden = has;
    $('convert-audio-go').hidden = !has;
    if (has) list.value = String(Math.max(0, Math.min(conversion.items.length - 1, selectIndex ?? 0)));
    $('convert-chapter-title').value = has ? conversion.items[Number(list.value)].title : '';
    const total = conversion.items.reduce((n, i) => n + (i.duration || 0), 0);
    $('convert-bitrate-hint').textContent = has ? tCount('convert.summary', conversion.items.length, { duration: spokenDuration(total) }) : '';
  }

  function renderConvertCover() {
    $('convert-cover-status').textContent = conversion.cover ? t('convert.coverStatus', { name: conversion.cover.name }) : t('convert.coverNoneStatus');
    $('convert-cover-none').hidden = !conversion.cover;
  }

  function openConvertAudio() {
    if (conversion.running) return announce(t('convert.busy'));
    conversion.items = [];
    conversion.cover = null;
    $('convert-audio-form').reset();
    $('convert-bitrate').value = '96';
    renderConvertList();
    renderConvertCover();
    $('convert-audio-dialog').showModal();
    $('convert-choose-folder').focus();
  }

  async function chooseConvertAudio(mode) {
    const result = await api.convertChooseAudio(mode);
    if (!result) return;
    if (!result.items.length) {
      announce(t('convert.noAudio'));
      return;
    }
    conversion.items = result.items;
    conversion.cover = result.cover;
    const form = $('convert-audio-form');
    for (const key of ['title', 'author', 'narrator', 'year', 'genre']) form.elements[key].value = result.meta[key] || '';
    conversion.description = result.meta.description || '';
    renderConvertList(0);
    renderConvertCover();
    $('convert-list').focus();
    announce(tCount('convert.loaded', result.items.length, { duration: spokenDuration(result.items.reduce((n, i) => n + (i.duration || 0), 0)) }));
  }

  function moveConvertItem(step) {
    const index = Number($('convert-list').value);
    const target = index + step;
    if (Number.isNaN(index) || target < 0 || target >= conversion.items.length) return announce(t(step < 0 ? 'convert.atTop' : 'convert.atBottom'));
    const [item] = conversion.items.splice(index, 1);
    conversion.items.splice(target, 0, item);
    renderConvertList(target);
    announce(t('convert.moved', { title: item.title, number: target + 1 }));
  }

  function removeConvertItem() {
    const index = Number($('convert-list').value);
    if (Number.isNaN(index) || !conversion.items[index]) return;
    const [item] = conversion.items.splice(index, 1);
    renderConvertList(index);
    announce(t('convert.removed', { title: item.title }));
    if (conversion.items.length) $('convert-list').focus();
    else $('convert-choose-folder').focus();
  }

  function onConvertProgress({ progress }) {
    const dialog = $('convert-progress-dialog');
    if (conversion.running && !dialog.open) {
      dialog.showModal();
      $('convert-cancel').focus();
    }
    const percent = Math.round(progress * 100);
    $('convert-progress').value = percent;
    $('convert-progress-text').textContent = t('convert.progress', { percent: formatPercent(progress) });
    const step = Math.floor(percent / 10);
    if (step > conversion.lastStep && step > 0 && step < 10) {
      conversion.lastStep = step;
      announce(t('convert.progress', { percent: formatPercent(step / 10) }));
    }
  }

  async function runConversion(task) {
    conversion.running = true;
    conversion.lastStep = -1;
    $('convert-progress').value = 0;
    $('convert-progress-text').textContent = t('convert.starting');
    const dialog = $('convert-progress-dialog');
    // La fenêtre de progression s'ouvre au premier signe de progression, après le choix du fichier.
    try {
      const result = await task();
      if (dialog.open) dialog.close();
      const messages = {
        ok: () => t('convert.done', { file: result.file }),
        cancelled: () => t('convert.cancelled'),
        busy: () => t('convert.busy'),
        'no-voice': () => t('tts.setupNeeded'),
        'needs-ocr': () => t('convert.needsOcr'),
        error: () => t('convert.error')
      };
      if (result.status !== 'canceled') announce((messages[result.status] || messages.error)());
      if (result.status === 'ok') {
        await refreshLibrary(result.bookId);
        if (result.bookId) $('book-list').focus();
      }
      if (result.status === 'no-voice') openVoicesDialog();
      return result;
    } finally {
      conversion.running = false;
    }
  }

  async function onConvertAudioClosed() {
    if ($('convert-audio-dialog').returnValue !== 'convert' || !conversion.items.length) return;
    const form = $('convert-audio-form');
    const meta = { description: conversion.description || '' };
    for (const key of ['title', 'author', 'narrator', 'year', 'genre']) meta[key] = form.elements[key].value.trim();
    const job = {
      items: conversion.items.map((i) => ({ path: i.path, title: i.title, duration: i.duration })),
      meta,
      cover: conversion.cover ? conversion.cover.path : null,
      bitrate: Number($('convert-bitrate').value)
    };
    await runConversion(() => api.convertAudio(job));
  }

  // Livre texte à convertir : celui choisi dans la bibliothèque, sinon celui ouvert.
  function textBookToConvert() {
    const selected = selectedBook();
    if (selected && selected.kind === 'text' && !selected.missing) return selected;
    if (currentBook && currentBook.kind === 'text') return currentBook;
    return null;
  }

  async function openConvertText() {
    if (conversion.running) return announce(t('convert.busy'));
    const book = textBookToConvert();
    if (!book) return announce(t('convert.chooseTextBook'));
    const status = await api.ttsStatus();
    const voice = status.voices.find((v) => v.id === status.voice && v.installed);
    $('convert-text-book').textContent = t('convert.textBook', { title: book.title });
    $('convert-text-voice').textContent = voice ? t('convert.textVoice', { name: voice.label }) : t('tts.setupNeeded');
    $('convert-text-bitrate').value = '96';
    $('convert-text-dialog').dataset.id = String(book.id);
    $('convert-text-dialog').showModal();
  }

  async function onConvertTextClosed() {
    const dialog = $('convert-text-dialog');
    if (dialog.returnValue !== 'convert') return;
    const bookId = Number(dialog.dataset.id);
    await runConversion(() => api.convertText(bookId, Number($('convert-text-bitrate').value)));
  }

  function setupConversion() {
    $('convert-choose-folder').addEventListener('click', () => chooseConvertAudio('folder'));
    $('convert-choose-files').addEventListener('click', () => chooseConvertAudio('files'));
    $('convert-up').addEventListener('click', () => moveConvertItem(-1));
    $('convert-down').addEventListener('click', () => moveConvertItem(1));
    $('convert-remove').addEventListener('click', removeConvertItem);
    $('convert-list').addEventListener('change', () => {
      const item = conversion.items[Number($('convert-list').value)];
      $('convert-chapter-title').value = item ? item.title : '';
    });
    $('convert-list').addEventListener('keydown', (event) => {
      if (event.altKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
        event.preventDefault();
        moveConvertItem(event.key === 'ArrowUp' ? -1 : 1);
      } else if (event.key === 'Delete') {
        event.preventDefault();
        removeConvertItem();
      }
    });
    $('convert-chapter-title').addEventListener('input', (event) => {
      const index = Number($('convert-list').value);
      const item = conversion.items[index];
      if (!item) return;
      item.title = event.target.value;
      $('convert-list').options[index].textContent = convertItemLabel(item, index);
    });
    $('convert-cover-choose').addEventListener('click', async () => {
      const cover = await api.convertChooseCover();
      if (cover) {
        conversion.cover = cover;
        renderConvertCover();
        announce(t('convert.coverStatus', { name: cover.name }));
      }
    });
    $('convert-cover-none').addEventListener('click', () => {
      conversion.cover = null;
      renderConvertCover();
      announce(t('convert.coverNoneStatus'));
      $('convert-cover-choose').focus();
    });
    $('convert-audio-dialog').addEventListener('close', onConvertAudioClosed);
    $('convert-text-dialog').addEventListener('close', onConvertTextClosed);
    $('convert-text-voices').addEventListener('click', () => { $('convert-text-dialog').close(); openVoicesDialog(); });
    $('convert-cancel').addEventListener('click', () => {
      api.convertCancel();
      $('convert-progress-text').textContent = t('convert.cancelling');
    });
    // Échap pendant la conversion : on demande l'annulation, la fenêtre se ferme ensuite.
    $('convert-progress-dialog').addEventListener('cancel', (event) => { event.preventDefault(); api.convertCancel(); });
    api.onConvertProgress(onConvertProgress);
  }

  // --- Mises à jour ---------------------------------------------------------
  let updateInfo = null;
  let updateStep = -1;

  // Une mise à jour trouvée pendant qu'une autre fenêtre est ouverte attend sa fermeture.
  let deferredUpdate = null;
  document.addEventListener('close', (event) => {
    if (!deferredUpdate || event.target.id === 'update-dialog') return;
    setTimeout(() => {
      if (!deferredUpdate || isDialogOpen()) return;
      const info = deferredUpdate;
      deferredUpdate = null;
      showUpdate(info);
    }, 500);
  }, true);

  function showUpdate(info) {
    if (isDialogOpen()) { deferredUpdate = info; return; } // sans interrompre une autre fenêtre
    deferredUpdate = null;
    updateInfo = info;
    $('update-summary').textContent = t('update.summary', { version: info.version, current: info.current });
    $('update-notes').value = info.notes || t('update.noNotes');
    $('update-progress').hidden = true;
    $('update-progress-text').textContent = '';
    $('update-install').textContent = info.portable ? t('update.openPage') : t('update.install');
    $('update-dialog').showModal();
    $('update-install').focus();
  }

  async function checkUpdates({ manual }) {
    if (manual) announce(t('update.checking'));
    const result = await api.checkUpdates();
    if (result.status !== 'ok') {
      if (manual) announce(t('update.error'));
      return;
    }
    if (result.available) showUpdate(result);
    else if (manual) announce(t('update.upToDate', { version: result.current }));
  }

  async function installUpdate() {
    if (!updateInfo) return;
    updateStep = -1;
    $('update-install').setAttribute('aria-disabled', 'true');
    if (!updateInfo.portable) {
      $('update-progress').hidden = false;
      announce(t('update.downloading', { percent: formatPercent(0) }));
    }
    // La position de lecture est enregistrée avant que l'installation ferme Renbook Player.
    if (currentBook) { if (isText() ? speech.playing : !audio.paused) await pause(); else await savePlayback(); }
    const result = await api.installUpdate();
    $('update-install').removeAttribute('aria-disabled');
    if (result.status === 'installing') {
      $('update-progress-text').textContent = t('update.installing');
      announce(t('update.installing'));
    } else if (result.status === 'portable') {
      $('update-dialog').close();
      announce(t('update.portable'));
    } else {
      $('update-progress').hidden = true;
      announce(t(result.status === 'checksum' ? 'update.checksum' : 'update.downloadError'));
    }
  }

  function onUpdateProgress({ progress }) {
    const percent = Math.round(progress * 100);
    $('update-progress').value = percent;
    $('update-progress-text').textContent = t('update.downloading', { percent: formatPercent(progress) });
    const step = Math.floor(percent / 10);
    if (step > updateStep && step > 0 && step < 10) {
      updateStep = step;
      announce(t('update.downloading', { percent: formatPercent(step / 10) }));
    }
  }

  async function onUpdateDialogClosed() {
    if ($('update-dialog').returnValue === 'skip' && updateInfo) {
      await api.skipUpdate(updateInfo.version);
      announce(t('update.skipped', { version: updateInfo.version }));
    }
  }

  function showTextDialog(title, text) {
    $('text-dialog-title').textContent = title;
    $('text-dialog-label').textContent = title;
    $('text-dialog-content').value = text;
    $('text-dialog').showModal();
    $('text-dialog-content').focus();
    $('text-dialog-content').setSelectionRange(0, 0);
  }

  async function showWhatsNew() {
    const text = await api.whatsNew();
    showTextDialog(t('update.whatsNewTitle', { version: appVersion }), text || t('licenses.missing'));
  }

  // --- Sauvegarde et restauration --------------------------------------------
  async function backupData() {
    if (currentBook) await savePlayback();
    const result = await api.backupData();
    if (result.status === 'ok') announce(tCount('backup.done', result.books, { file: result.file }));
    else if (result.status === 'error') announce(t('backup.error'));
  }

  async function restoreData() {
    const result = await api.chooseRestore();
    if (result.status === 'canceled') return;
    if (result.status !== 'ready') return announce(t(result.status === 'newer' ? 'backup.newer' : 'backup.invalid'));
    const ok = await confirmDialog({
      title: t('backup.restoreTitle'),
      message: tCount('backup.restoreQuestion', result.books, { date: formatDate(Date.parse(result.created) || Date.now()) }),
      confirm: t('backup.restoreConfirm')
    });
    if (!ok) return;
    if (currentBook) {
      audio.pause();
      stopSpeaking();
    }
    announce(t('backup.restoring'));
    await api.applyRestore(); // Renbook Player redémarre
  }

  // --- Zoom, agrandissement, plein écran ------------------------------------
  async function zoom(direction) {
    if (isText()) {
      const current = settings.textZoom || 100;
      const next = direction === 0 ? 100 : Math.max(50, Math.min(400, current + direction * 10));
      await saveSettings({ textZoom: next });
      applyTextZoom();
      focusBlock(textView.position, { focus: false }); // garder le même paragraphe en haut
      announce(t('text.zoom', { percent: formatPercent(next / 100) }));
    } else {
      await api.zoomInterface(direction);
      announce(t('announce.zoom'));
    }
  }

  function toggleTextLarge() {
    if (!isText()) return announce(t('text.noText'));
    if (textWinOpen()) return announce(t('text.areaDetached'));
    const large = document.body.classList.toggle('text-large');
    applyTextLayout();
    focusBlock(textView.position, { focus: false });
    announce(t(large ? 'text.enlarged' : 'text.normalSize'));
  }

  async function setTextFullscreen(on) {
    if (on && !isText()) return announce(t('text.noText'));
    textView.fullscreen = on;
    const detached = textWinOpen();
    (detached ? textWin.document : document).body.classList.toggle('text-fullscreen', on);
    await api.setFullScreen(on, detached ? 'text' : 'main');
    applyTextLayout();
    focusBlock(textView.position);
    announce(t(on ? 'text.fullscreenOn' : 'text.fullscreenOff'));
  }

  // --- Taille de la zone du texte ------------------------------------------------
  // Deux réglages : la part des colonnes latérales (bibliothèque, métadonnées) et la hauteur du
  // lecteur. Boutons et menu au clavier, poignées à la souris.
  const LAYOUT = { sidesMax: 0.45, playerMin: 0.12, playerMax: 0.6, hideBelow: 150 };
  const LAYOUT_STEPS = [{ sides: 0.42, player: 0.42 }, { sides: 0.32, player: 0.34 }, { sides: 0.22, player: 0.26 }, { sides: 0, player: 0.18 }, { sides: 0, player: 0.12 }];

  function applyTextLayout() {
    const layout = document.querySelector('.layout');
    const active = document.body.classList.contains('reading') && !document.body.classList.contains('text-large') && !textView.fullscreen;
    if (!active) {
      layout.style.gridTemplateColumns = '';
      $('region-player').style.height = '';
      $('region-player').style.maxHeight = '';
      document.body.classList.remove('hide-left', 'hide-right');
      return;
    }
    const { sides, player: playerPart } = settings.textLayout || LAYOUT_STEPS[0];
    const width = layout.clientWidth || window.innerWidth;
    let left = Math.round(width * sides * 0.52);
    let right = Math.round(width * sides * 0.48);
    const hideLeft = left < LAYOUT.hideBelow;
    const hideRight = right < LAYOUT.hideBelow;
    if (hideLeft) left = 0;
    if (hideRight) right = 0;
    document.body.classList.toggle('hide-left', hideLeft);
    document.body.classList.toggle('hide-right', hideRight);
    layout.style.gridTemplateColumns = `${left}px minmax(0, 1fr) ${right}px`;
    $('region-player').style.height = `${Math.round(playerPart * 100)}vh`;
    $('region-player').style.maxHeight = 'none';
  }

  function textAreaPercent() {
    const { sides, player: playerPart } = settings.textLayout;
    const w = sides * 0.52 * window.innerWidth < LAYOUT.hideBelow ? (sides * 0.48 * window.innerWidth < LAYOUT.hideBelow ? 1 : 1 - sides * 0.48) : 1 - sides;
    return formatPercent(w * (1 - playerPart));
  }

  async function resizeTextArea(direction) {
    if (!isText()) return announce(t('text.noText'));
    if (textWinOpen()) return announce(t('text.areaDetached'));
    if (document.body.classList.contains('text-large')) document.body.classList.remove('text-large');
    const current = settings.textLayout;
    // Palier suivant (agrandir) ou précédent (réduire) par rapport à la taille actuelle.
    const area = (l) => (1 - l.sides) * (1 - l.player);
    const now = area(current);
    const steps = direction > 0 ? LAYOUT_STEPS.filter((l) => area(l) > now + 0.01) : LAYOUT_STEPS.filter((l) => area(l) < now - 0.01).reverse();
    if (!steps.length) return announce(t(direction > 0 ? 'text.areaMax' : 'text.areaMin'));
    await saveSettings({ textLayout: steps[0] });
    applyTextLayout();
    focusBlock(textView.position, { focus: false });
    announce(t('text.areaSize', { percent: textAreaPercent() }));
  }

  function setupResizeHandles() {
    const drag = (handle, onMove) => {
      handle.addEventListener('pointerdown', (event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        handle.setPointerCapture(event.pointerId);
        const move = (e) => onMove(e);
        const up = async () => {
          handle.removeEventListener('pointermove', move);
          handle.removeEventListener('pointerup', up);
          handle.removeEventListener('pointercancel', up);
          await saveSettings({ textLayout: settings.textLayout });
          focusBlock(textView.position, { focus: false });
        };
        handle.addEventListener('pointermove', move);
        handle.addEventListener('pointerup', up);
        handle.addEventListener('pointercancel', up);
      });
    };
    drag($('text-resize-left'), (e) => {
      const width = document.querySelector('.layout').clientWidth;
      const sides = Math.max(0, Math.min(LAYOUT.sidesMax, e.clientX / (width * 0.52)));
      settings.textLayout = { ...settings.textLayout, sides };
      applyTextLayout();
    });
    drag($('text-resize-top'), (e) => {
      const player = Math.max(LAYOUT.playerMin, Math.min(LAYOUT.playerMax, e.clientY / window.innerHeight));
      settings.textLayout = { ...settings.textLayout, player };
      applyTextLayout();
    });
  }

  // --- Texte détaché dans sa propre fenêtre (déplaçable sur un autre écran) -------------
  const textHome = { parent: null, next: null };
  let appClosing = false;

  function textWindowTitle() {
    return currentBook ? t('text.windowTitle', { title: currentBook.title }) : t('app.name');
  }

  function waitForBlankWindow(win) {
    return new Promise((resolve) => {
      const started = Date.now();
      const check = () => {
        if (win.closed) return resolve(false);
        if (win.document && win.document.readyState === 'complete' && win.document.body) return resolve(true);
        if (Date.now() - started > 3000) return resolve(false);
        setTimeout(check, 30);
      };
      check();
    });
  }

  async function detachText({ quiet = false } = {}) {
    if (!isText()) return announce(t('text.noText'));
    if (textWinOpen()) return textWin.focus();
    if (textView.fullscreen) await setTextFullscreen(false);
    document.body.classList.remove('text-large');
    const win = window.open('about:blank', 'renbook-texte');
    if (!win || !(await waitForBlankWindow(win))) {
      if (win && !win.closed) win.close();
      return announce(t('text.detachError'));
    }
    const doc = win.document;
    doc.documentElement.lang = language;
    doc.title = textWindowTitle();
    // Styles de l'interface recopiés par le CSSOM (compatible avec la politique de sécurité).
    const sheet = new win.CSSStyleSheet();
    sheet.replaceSync([...document.styleSheets].map((ss) => [...ss.cssRules].map((r) => r.cssText).join('\n')).join('\n'));
    doc.adoptedStyleSheets = [sheet];
    doc.body.className = 'text-window';
    const announcer = document.createElement('div');
    announcer.id = 'announcer';
    announcer.className = 'visually-hidden';
    announcer.setAttribute('role', 'status');
    announcer.setAttribute('aria-live', 'polite');
    announcer.setAttribute('aria-atomic', 'true');
    const region = $('region-text');
    textHome.parent = region.parentNode;
    textHome.next = region.nextSibling;
    doc.body.append(announcer, region);
    textWin = win;
    doc.addEventListener('keydown', onKeyDown);
    // Fenêtre fermée (Alt+F4, bouton de fermeture) : le texte revient dans la fenêtre principale.
    win.addEventListener('pagehide', () => { if (textWin === win) attachText({ closed: true, keepPreference: appClosing }); });
    document.body.classList.remove('reading');
    renderDetachButton();
    applyTextLayout();
    if (!settings.textDetached) await saveSettings({ textDetached: true });
    await api.focusWindow('text');
    focusBlock(textView.position);
    if (!quiet) announce(t('text.detached'));
  }

  // Remet le texte dans la fenêtre principale. closed : la fenêtre vient d'être fermée par
  // l'utilisateur ; keepPreference : le livre change, la préférence « détaché » est gardée.
  async function attachText({ closed = false, keepPreference = false } = {}) {
    const win = textWin;
    if (!win) return;
    const region = win.document.getElementById('region-text');
    for (const dialog of [...win.document.querySelectorAll('body > dialog')]) returnDialogHome(dialog);
    textWin = null;
    if (region) textHome.parent.insertBefore(region, textHome.next && textHome.next.parentNode === textHome.parent ? textHome.next : null);
    if (textView.fullscreen) {
      textView.fullscreen = false;
      document.body.classList.remove('text-fullscreen');
    }
    if (!closed && !win.closed) win.close();
    document.body.classList.toggle('reading', isText());
    renderDetachButton();
    applyTextLayout();
    if (!keepPreference && settings.textDetached) await saveSettings({ textDetached: false });
    if (!keepPreference && isText()) {
      await api.focusWindow('main');
      focusBlock(textView.position);
      announce(t('text.attached'));
    }
  }

  function renderDetachButton() {
    const button = $('text-detach');
    if (!button) return;
    const detached = textWinOpen();
    setLabel(button, t(detached ? 'text.attach' : 'text.detach'));
    setIcon(button, detached ? 'attach' : 'detach');
    for (const id of ['text-shrink', 'text-grow']) $(id).hidden = detached;
  }

  // --- Surligneur -----------------------------------------------------------------
  function lowerFirst(text) {
    return text.charAt(0).toLocaleLowerCase(language) + text.slice(1);
  }

  function colorLabel(color) {
    const name = (settings.highlightNames || {})[color];
    return name ? t('highlight.colorNamed', { color: t(`highlight.color.${color}`), name }) : t(`highlight.color.${color}`);
  }

  function renderHighlightColors() {
    const select = $('highlight-color');
    if (!select) return;
    select.replaceChildren(...H.COLORS.map((color) => {
      const option = document.createElement('option');
      option.value = color;
      option.textContent = colorLabel(color);
      return option;
    }));
    select.value = settings.highlightColor || 'yellow';
    select.className = `hl-select hl-${select.value}`;
    const style = $('highlight-style');
    style.replaceChildren(...H.STYLES.map((value) => {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = t(`highlight.style.${value}`);
      return option;
    }));
    style.value = settings.highlightStyle || 'background';
  }

  // Passage visé : la sélection dans le texte, sinon tout le paragraphe en cours.
  function pointFor(node, offset) {
    const element = node.nodeType === 1 ? node : node.parentElement;
    const block = element && element.closest('[data-i]');
    if (!block || !$('text-content').contains(block)) return null;
    const range = block.ownerDocument.createRange();
    range.setStart(block, 0);
    range.setEnd(node, offset);
    return { block: Number(block.dataset.i), offset: range.toString().length };
  }

  function targetSpan() {
    const doc = $('text-content').ownerDocument;
    const selection = doc.getSelection();
    if (selection && selection.rangeCount && !selection.isCollapsed) {
      const range = selection.getRangeAt(0);
      const a = pointFor(range.startContainer, range.startOffset);
      const b = pointFor(range.endContainer, range.endOffset);
      if (a && b && (a.block !== b.block || a.offset !== b.offset)) return { start: a, end: b, fromSelection: true };
    }
    const index = textView.position;
    const block = textView.blocks[index];
    if (!block || !block.t.length) return null;
    return { start: { block: index, offset: 0 }, end: { block: index, offset: block.t.length }, fromSelection: false };
  }

  function spanText(span) {
    const parts = [];
    for (let b = span.start.block; b <= span.end.block; b++) {
      const text = textView.blocks[b] ? textView.blocks[b].t : '';
      parts.push(text.slice(b === span.start.block ? span.start.offset : 0, b === span.end.block ? span.end.offset : text.length));
    }
    return parts.join(' ').replace(/\s+/g, ' ').trim();
  }

  function shortExcerpt(text, max = 60) {
    return text.length > max ? `${text.slice(0, max).replace(/\s+\S*$/, '')}…` : text;
  }

  async function highlightPassage() {
    if (!isText()) return announce(t('text.noText'));
    const span = targetSpan();
    if (!span) return announce(t('highlight.nothing'));
    const color = settings.highlightColor || 'yellow';
    const style = settings.highlightStyle || 'background';
    const excerpt = spanText(span);
    const added = await api.addHighlight(currentBook.id, { start: span.start, end: span.end, color, style, excerpt });
    if (!added) return announce(t('highlight.error'));
    textView.highlights.push(added);
    refreshHighlightBlocks([added]);
    if (span.fromSelection) $('text-content').ownerDocument.getSelection().removeAllRanges();
    announce(t(style === 'underline' ? 'highlight.addedUnderline' : 'highlight.added', { color: lowerFirst(colorLabel(color)), excerpt: shortExcerpt(excerpt) }));
  }

  async function removeHighlightHere() {
    if (!isText()) return announce(t('text.noText'));
    const span = targetSpan();
    const found = span ? textView.highlights.filter((h) => H.overlaps(h, span.start, span.end)) : [];
    if (!found.length) return announce(t('highlight.noneHere'));
    for (const h of found) await api.deleteHighlight(h.id);
    textView.highlights = textView.highlights.filter((h) => !found.includes(h));
    refreshHighlightBlocks(found);
    announce(tCount('highlight.removed', found.length));
  }

  // Option des paramètres : en arrivant sur un paragraphe surligné, NVDA dit ses couleurs
  // (jamais pendant la lecture à voix haute).
  function announceHighlightsAt(index) {
    if (!settings.announceHighlights || speech.playing) return;
    const colors = textView.hlBlocks.get(index);
    if (!colors) return;
    setTimeout(() => announce(t('highlight.here', { colors: [...colors].map((c) => lowerFirst(colorLabel(c))).join(', ') })), 400);
  }

  let highlightList = [];
  let highlightFilter = 'all'; // filtre de couleur de la liste, gardé d'une ouverture à l'autre

  function highlightWhere(h) {
    return t('highlight.where', { chapter: chapterLabel(T.chapterAt(h.start.block, player.timeline)), position: textSliderValue(h.start.block) });
  }

  function renderHighlightList(selectId) {
    const filter = $('highlight-filter').value;
    highlightList = textView.highlights
      .filter((h) => filter === 'all' || h.color === filter)
      .sort((a, b) => a.start.block - b.start.block || a.start.offset - b.start.offset);
    const list = $('highlight-list');
    list.replaceChildren(...highlightList.map((h) => {
      const option = document.createElement('option');
      option.value = String(h.id);
      const label = h.style === 'underline' ? t('highlight.underlinedLabel', { color: colorLabel(h.color) }) : colorLabel(h.color);
      option.textContent = t('highlight.item', { color: label, excerpt: shortExcerpt(h.excerpt, 90) });
      return option;
    }));
    const has = highlightList.length > 0;
    list.hidden = !has;
    $('highlight-list-label').hidden = !has;
    $('highlights-empty').hidden = has;
    $('highlights-empty').textContent = t(filter === 'all' ? 'highlight.empty' : 'highlight.emptyColor');
    for (const id of ['highlight-go', 'highlight-delete']) $(id).hidden = !has;
    if (has) {
      const keep = highlightList.find((h) => h.id === selectId) || highlightList[0];
      list.value = String(keep.id);
    }
    renderHighlightDetail();
  }

  function selectedHighlight() {
    const id = Number($('highlight-list').value);
    return highlightList.find((h) => h.id === id) || null;
  }

  function renderHighlightDetail() {
    const h = selectedHighlight();
    $('highlight-detail').textContent = h ? `${highlightWhere(h)}\n${h.excerpt}` : '';
  }

  function renderHighlightFilter() {
    const filter = $('highlight-filter');
    const value = filter.value || 'all';
    filter.replaceChildren(...['all', ...H.COLORS].map((color) => {
      const option = document.createElement('option');
      option.value = color;
      const count = color === 'all' ? textView.highlights.length : textView.highlights.filter((h) => h.color === color).length;
      option.textContent = t('highlight.filterOption', { label: color === 'all' ? t('highlight.allColors') : colorLabel(color), count: formatNumber(count) });
      return option;
    }));
    filter.value = value;
  }

  async function openHighlights(filter) {
    if (!isText()) return announce(t('highlight.textOnly'));
    if (typeof filter === 'string') highlightFilter = filter;
    $('highlights-title').textContent = t('highlight.titleFor', { title: currentBook.title });
    renderHighlightFilter();
    $('highlight-filter').value = highlightFilter;
    const before = textView.highlights.filter((h) => h.start.block <= textView.position).pop();
    renderHighlightList(before ? before.id : undefined);
    $('highlights-dialog').showModal();
    (highlightList.length ? $('highlight-list') : $('highlight-filter')).focus();
  }

  async function goToHighlight() {
    const h = selectedHighlight();
    if (!h) return;
    $('highlights-dialog').close();
    if (speech.playing) startSpeaking(h.start.block);
    if (textWinOpen()) await api.focusWindow('text');
    focusBlock(h.start.block);
  }

  async function deleteSelectedHighlight() {
    const h = selectedHighlight();
    if (!h) return;
    const index = highlightList.indexOf(h);
    const ok = await confirmDialog({
      title: t('highlight.deleteTitle'),
      message: t('highlight.deleteQuestion', { excerpt: shortExcerpt(h.excerpt, 90) }),
      confirm: t('highlight.deleteConfirm')
    });
    if (ok) {
      await api.deleteHighlight(h.id);
      textView.highlights = textView.highlights.filter((x) => x.id !== h.id);
      refreshHighlightBlocks([h]);
      const next = highlightList[index + 1] || highlightList[index - 1];
      renderHighlightFilter();
      renderHighlightList(next ? next.id : undefined);
      announce(t('highlight.deleted'));
    }
    (highlightList.length ? $('highlight-list') : $('highlight-filter')).focus();
  }

  // --- Menu contextuel du texte (clic droit, touche Applications, Maj+F10) -------------------
  // Toutes les actions possibles sur la sélection ou sur le paragraphe visé.
  async function onTextContextMenu(event) {
    if (!isText()) return;
    event.preventDefault();
    const doc = $('text-content').ownerDocument;
    const selection = doc.getSelection();
    const hasSelection = Boolean(selection && selection.rangeCount && !selection.isCollapsed
      && $('text-content').contains(selection.getRangeAt(0).commonAncestorContainer));
    // Sans sélection, le paragraphe cliqué devient la position de lecture.
    const block = event.target instanceof Element ? event.target.closest('[data-i]') : null;
    if (block && !hasSelection) setTextPosition(Number(block.dataset.i));
    const span = targetSpan();
    const touching = span ? textView.highlights.filter((h) => H.overlaps(h, span.start, span.end)) : [];
    const current = settings.highlightColor || 'yellow';
    const currentStyle = settings.highlightStyle || 'background';
    const items = [
      { role: 'copy', label: t('context.copy'), enabled: hasSelection },
      { id: 'select-paragraph', label: t('context.selectParagraph') },
      { type: 'separator' },
      { id: `highlight:${current}`, label: t(currentStyle === 'underline' ? 'context.underlineWith' : 'context.highlightWith', { color: lowerFirst(colorLabel(current)) }), enabled: Boolean(span), accelerator: 'CmdOrCtrl+H' },
      { label: t('context.highlightOther'), submenu: H.COLORS.map((color) => ({ id: `highlight:${color}`, label: colorLabel(color), enabled: Boolean(span) })) },
      { label: t('highlight.styleLabel'), submenu: H.STYLES.map((value) => ({ id: `style:${value}`, label: t(`highlight.style.${value}`), type: 'radio', checked: value === currentStyle })) },
      { id: 'unhighlight', label: t(hasSelection ? 'context.unhighlightSelection' : 'context.unhighlightParagraph'), enabled: touching.length > 0 },
      { type: 'separator' },
      { id: 'list-highlights', label: t('highlight.list'), accelerator: 'CmdOrCtrl+Shift+H' },
      { label: t('context.filterByColor'), submenu: H.COLORS.map((color) => ({
        id: `filter:${color}`,
        label: t('highlight.filterOption', { label: colorLabel(color), count: formatNumber(textView.highlights.filter((h) => h.color === color).length) }),
        type: 'radio',
        checked: highlightFilter === color
      })) },
      { id: 'filter:all', label: t('context.removeFilter'), enabled: highlightFilter !== 'all' },
      { id: 'highlight-names', label: t('highlight.names') },
      { type: 'separator' },
      { id: 'read-here', label: t('context.readFromHere') },
      { id: 'add-bookmark', label: t('context.bookmarkHere'), accelerator: 'CmdOrCtrl+B' },
      { id: 'add-note', label: t('context.noteHere'), accelerator: 'CmdOrCtrl+Shift+B' },
      { type: 'separator' },
      { id: 'zoom-in', label: t('textbar.zoomIn') },
      { id: 'zoom-out', label: t('textbar.zoomOut') },
      { id: 'text-fullscreen', label: t(textView.fullscreen ? 'context.fullscreenOff' : 'textbar.fullscreen'), accelerator: 'F11' },
      { id: 'text-detach', label: t(textWinOpen() ? 'text.attach' : 'text.detach'), accelerator: 'CmdOrCtrl+Shift+D' }
    ];
    // Au clavier, le menu s'ouvre sur le paragraphe ; à la souris, sous le pointeur.
    const fromKeyboard = event.button !== 2 || (event.clientX === 0 && event.clientY === 0);
    const anchor = fromKeyboard && block ? block.getBoundingClientRect() : null;
    const where = { window: doc === document ? 'main' : 'text', x: anchor ? anchor.left + 16 : event.clientX, y: anchor ? anchor.top + 16 : event.clientY };
    const choice = await api.showTextMenu(items, where);
    if (!choice) return;
    if (choice.startsWith('highlight:')) {
      const color = choice.slice('highlight:'.length);
      if (color !== settings.highlightColor) {
        await saveSettings({ highlightColor: color });
        renderHighlightColors();
      }
      return highlightPassage();
    }
    if (choice.startsWith('style:')) {
      await saveSettings({ highlightStyle: choice.slice('style:'.length) });
      renderHighlightColors();
      return announce(t('highlight.styleChosen', { style: lowerFirst(t(`highlight.style.${settings.highlightStyle}`)) }));
    }
    if (choice === 'filter:all') {
      highlightFilter = 'all';
      return announce(t('highlight.filterRemoved'));
    }
    if (choice.startsWith('filter:')) return openHighlights(choice.slice('filter:'.length));
    if (choice === 'select-paragraph') return selectParagraph(block || textView.nodes[textView.position]);
    if (choice === 'read-here') {
      const from = span ? span.start.block : textView.position;
      if (span && span.fromSelection) selection.removeAllRanges();
      return startSpeaking(from);
    }
    if (span && span.fromSelection && ['add-bookmark', 'add-note'].includes(choice)) setTextPosition(span.start.block);
    runCommand(choice);
  }

  function selectParagraph(node) {
    if (!node) return;
    const doc = node.ownerDocument;
    const range = doc.createRange();
    range.selectNodeContents(node);
    const selection = doc.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    announce(t('context.paragraphSelected'));
  }

  // Nom ou fonction de chaque couleur (ex. jaune = Important).
  function openHighlightNames() {
    const form = $('highlight-names-form');
    for (const color of H.COLORS) form.elements[color].value = (settings.highlightNames || {})[color] || '';
    const returnTo = $('highlights-dialog').open ? $('highlight-filter') : null;
    const dialog = $('highlight-names-dialog');
    dialog.addEventListener('close', async () => {
      if (dialog.returnValue === 'save') {
        const names = {};
        for (const color of H.COLORS) names[color] = form.elements[color].value;
        await saveSettings({ highlightNames: names });
        renderHighlightColors();
        if (returnTo) { renderHighlightFilter(); renderHighlightList(selectedHighlight() ? selectedHighlight().id : undefined); }
        announce(t('highlight.namesSaved'));
      }
      if (returnTo) returnTo.focus();
    }, { once: true });
    dialog.returnValue = '';
    dialog.showModal();
  }

  // --- Boîte de confirmation générique ----------------------------------------
  function confirmDialog({ title, message, confirm }) {
    return new Promise((resolve) => {
      const dialog = $('confirm-dialog');
      $('confirm-title').textContent = title;
      $('confirm-desc').textContent = message;
      $('confirm-yes').textContent = confirm;
      dialog.addEventListener('close', () => resolve(dialog.returnValue === 'yes'), { once: true });
      dialog.returnValue = '';
      dialog.showModal();
    });
  }

  // --- Signets et notes ------------------------------------------------------
  // Titre automatique : « Chapitre 3 sur 12 : Arrakis, 12:30 ».
  function autoBookmarkTitle(position) {
    if (isText()) {
      return t('bookmarks.autoTitleText', { chapter: chapterLabel(T.chapterAt(position, player.timeline)), number: formatNumber(position + 1) });
    }
    const index = T.chapterAt(position, player.timeline);
    const chapter = player.timeline.chapters[index];
    return t('bookmarks.autoTitle', { chapter: chapterLabel(index), time: T.clock(position - chapter.start) });
  }

  function bookmarkWhere(position) {
    if (isText()) return t('bookmarks.whereText', { position: textSliderValue(position) });
    return t('bookmarks.where', { time: T.clock(position), total: T.clock(player.timeline.duration) });
  }

  async function addBookmark() {
    if (!currentBook) return announce(t('announce.noBook'));
    const position = absolutePosition();
    const mark = await api.addBookmark(currentBook.id, { position, title: autoBookmarkTitle(position) });
    announce(t('bookmarks.added', { title: mark.title }));
  }

  // Dialogue d'ajout de note (mark absent) ou de modification d'un signet existant.
  function editBookmarkDialog({ mark, position }) {
    return new Promise((resolve) => {
      const dialog = $('bookmark-dialog');
      const form = $('bookmark-form');
      $('bookmark-dialog-title').textContent = mark ? t('bookmarks.editTitle') : t('bookmarks.addNoteTitle');
      $('bookmark-dialog-position').textContent = bookmarkWhere(mark ? mark.position : position);
      form.elements.title.value = mark ? mark.title : autoBookmarkTitle(position);
      form.elements.note.value = mark ? mark.note : '';
      dialog.addEventListener('close', () => {
        resolve(dialog.returnValue === 'save' ? { title: form.elements.title.value, note: form.elements.note.value } : null);
      }, { once: true });
      dialog.returnValue = '';
      dialog.showModal();
      // Nouvelle note : on écrit directement la note ; modification : on part du titre.
      (mark ? form.elements.title : form.elements.note).focus();
    });
  }

  async function addNote() {
    if (!currentBook) return announce(t('announce.noBook'));
    const position = absolutePosition();
    // La lecture s'arrête pendant qu'on écrit, puis reprend.
    const wasPlaying = !audio.paused;
    if (wasPlaying) audio.pause();
    const values = await editBookmarkDialog({ position });
    if (values) {
      const mark = await api.addBookmark(currentBook.id, { position, ...values });
      announce(t('bookmarks.noteAdded', { title: mark.title }));
    }
    if (wasPlaying) play_();
  }

  let bookmarkList = [];

  function noteExcerpt(note, length = 80) {
    const flat = note.replace(/\s+/g, ' ').trim();
    return flat.length > length ? `${flat.slice(0, length - 1)}…` : flat;
  }

  function bookmarkLabel(mark) {
    const parts = [mark.title];
    if (mark.note) parts.push(t('bookmarks.noteLabel', { note: noteExcerpt(mark.note) }));
    return parts.join(', ');
  }

  function selectedBookmark() {
    const id = Number($('bookmark-list').value);
    return bookmarkList.find((b) => b.id === id) || null;
  }

  function renderBookmarkDetail() {
    const mark = selectedBookmark();
    $('bookmark-detail').textContent = mark ? [bookmarkWhere(mark.position), mark.note].filter(Boolean).join('\n') : '';
  }

  async function refreshBookmarks(selectId) {
    bookmarkList = await api.listBookmarks(currentBook.id);
    const list = $('bookmark-list');
    list.replaceChildren(...bookmarkList.map((mark) => {
      const option = document.createElement('option');
      option.value = String(mark.id);
      option.textContent = bookmarkLabel(mark);
      return option;
    }));
    const has = bookmarkList.length > 0;
    for (const id of ['bookmark-list', 'bookmark-list-label', 'bookmark-list-hint', 'bookmark-go', 'bookmark-edit', 'bookmark-delete']) $(id).hidden = !has;
    $('bookmarks-empty').hidden = has;
    if (has) {
      const keep = bookmarkList.some((b) => b.id === selectId) ? selectId : bookmarkList[0].id;
      list.value = String(keep);
    }
    renderBookmarkDetail();
  }

  async function openBookmarks() {
    if (!currentBook) return announce(t('announce.noBook'));
    $('bookmarks-title').textContent = t('bookmarks.titleFor', { title: currentBook.title });
    // Sélection sur le signet le plus proche avant la position actuelle.
    const marks = await api.listBookmarks(currentBook.id);
    const position = absolutePosition();
    const before = marks.filter((m) => m.position <= position + 0.5).pop();
    await refreshBookmarks(before ? before.id : undefined);
    $('bookmarks-dialog').showModal();
    if (bookmarkList.length) $('bookmark-list').focus();
  }

  async function goToBookmark() {
    const mark = selectedBookmark();
    if (!mark) return;
    $('bookmarks-dialog').close();
    await seekTo(mark.position);
    announce(t('bookmarks.went', { title: mark.title }));
  }

  async function editSelectedBookmark() {
    const mark = selectedBookmark();
    if (!mark) return;
    const values = await editBookmarkDialog({ mark });
    if (values) {
      await api.updateBookmark(mark.id, values);
      await refreshBookmarks(mark.id);
      announce(t('bookmarks.saved'));
    }
    $('bookmark-list').focus();
  }

  async function deleteSelectedBookmark() {
    const mark = selectedBookmark();
    if (!mark) return;
    const index = bookmarkList.indexOf(mark);
    const ok = await confirmDialog({
      title: t('bookmarks.deleteTitle'),
      message: t('bookmarks.deleteQuestion', { title: mark.title }),
      confirm: t('bookmarks.deleteConfirm')
    });
    if (ok) {
      await api.deleteBookmark(mark.id);
      const next = bookmarkList[index + 1] || bookmarkList[index - 1];
      await refreshBookmarks(next ? next.id : undefined);
      announce(t('bookmarks.deleted', { title: mark.title }));
    }
    (bookmarkList.length ? $('bookmark-list') : $('bookmark-export')).focus();
  }

  // Fichier texte lisible : titre du livre, puis chaque signet avec sa position et sa note.
  function notesText(marks) {
    const lines = [t('export.heading', { title: currentBook.title })];
    if (currentBook.author) lines.push(t('export.author', { author: currentBook.author }));
    lines.push(t('export.date', { date: formatDate(Date.now()) }), '');
    marks.forEach((mark, i) => {
      lines.push(`${i + 1}. ${mark.title}`);
      lines.push(`   ${bookmarkWhere(mark.position)}`);
      if (mark.note) for (const line of mark.note.split(/\r?\n/)) lines.push(`   ${line}`);
      lines.push('');
    });
    return lines.join('\n');
  }

  async function exportNotes() {
    if (!currentBook) return announce(t('announce.noBook'));
    const marks = await api.listBookmarks(currentBook.id);
    if (!marks.length) return announce(t('bookmarks.empty'));
    const result = await api.exportNotes(t('export.fileName', { title: currentBook.title }), notesText(marks));
    if (result.status === 'ok') announce(t('export.done', { file: result.file }));
    else if (result.status === 'error') announce(t('export.error'));
  }

  // --- Minuterie de sommeil --------------------------------------------------
  const SLEEP_FADE_MS = 30 * 1000;
  const SLEEP_WARN_MS = 60 * 1000;
  const sleep = { active: false, mode: 'minutes', remainingMs: 0, chapterEnd: 0, fade: 1, warned: false, timer: null, last: 0 };

  // Mode « fin du chapitre » : on vise la fin du chapitre en cours (recalculée si l'on saute ailleurs).
  function lockSleepChapter() {
    if (!player.timeline) return;
    const position = absolutePosition();
    sleep.chapterEnd = player.timeline.chapters[T.chapterAt(position, player.timeline)].end;
  }

  // Temps restant avant l'arrêt, en temps réel (la vitesse de lecture compte pour la fin de chapitre).
  function sleepRemainingMs() {
    if (sleep.mode === 'chapter') {
      if (!player.timeline) return 0;
      if (isText()) return Infinity; // livre texte : l'arrêt se fait au passage au chapitre suivant
      return Math.max(0, ((sleep.chapterEnd - absolutePosition()) / currentSpeed()) * 1000);
    }
    return sleep.remainingMs;
  }

  function renderSleepStatus() {
    const status = $('sleep-status');
    if (!sleep.active) {
      status.textContent = t('player.sleepOff');
      return;
    }
    if (sleep.mode === 'chapter') status.textContent = t('sleep.statusChapter');
    else status.textContent = tCount('sleep.statusMinutes', Math.max(1, Math.ceil(sleep.remainingMs / 60000)));
  }

  function sleepTick() {
    const now = performance.now();
    const elapsed = now - sleep.last;
    sleep.last = now;
    if (!sleep.active || audio.paused) return; // la minuterie ne compte que pendant la lecture
    if (sleep.mode === 'minutes') sleep.remainingMs -= elapsed;
    const remaining = sleepRemainingMs();
    if (!sleep.warned && remaining <= SLEEP_WARN_MS && remaining > SLEEP_FADE_MS) {
      sleep.warned = true;
      announce(t('sleep.warning'));
    }
    sleep.fade = remaining < SLEEP_FADE_MS ? Math.max(0, remaining / SLEEP_FADE_MS) : 1;
    applyVolume();
    renderSleepStatus();
    if (remaining <= 0) {
      pause();
      stopSleepTimer();
      announce(t('sleep.stopped'));
    }
  }

  function startSleepTimer(mode, minutes) {
    sleep.active = true;
    sleep.mode = mode;
    sleep.remainingMs = minutes * 60 * 1000;
    if (mode === 'chapter') lockSleepChapter();
    sleep.fade = 1;
    sleep.last = performance.now();
    // Pas d'avertissement « dans une minute » s'il reste déjà moins d'une minute.
    sleep.warned = sleepRemainingMs() <= SLEEP_WARN_MS;
    clearInterval(sleep.timer);
    sleep.timer = setInterval(sleepTick, 1000);
    applyVolume();
    renderSleepStatus();
  }

  function stopSleepTimer() {
    sleep.active = false;
    sleep.fade = 1;
    clearInterval(sleep.timer);
    sleep.timer = null;
    applyVolume();
    renderSleepStatus();
  }

  function openSleepDialog() {
    const form = $('sleep-form');
    // Case cochée à l'ouverture : on ouvre ce dialogue pour activer la minuterie, ou, si elle
    // tourne déjà, pour la régler ou la désactiver en décochant.
    form.elements.enabled.checked = true;
    const minutes = settings.sleepMinutes;
    const preset = ['5', '10', '15', '30', '45', '60', '90', '120'].includes(String(minutes));
    form.elements.choice.value = settings.sleepMode === 'chapter' ? 'chapter' : (preset ? String(minutes) : 'custom');
    form.elements.minutes.value = String(minutes);
    updateSleepForm();
    $('sleep-dialog').showModal();
    (sleep.active ? form.elements.enabled : form.elements.choice).focus();
  }

  function updateSleepForm() {
    const form = $('sleep-form');
    const enabled = form.elements.enabled.checked;
    form.elements.choice.disabled = !enabled;
    $('sleep-custom-row').hidden = !enabled || form.elements.choice.value !== 'custom';
    form.elements.minutes.required = enabled && form.elements.choice.value === 'custom';
  }

  async function onSleepDialogClosed() {
    if ($('sleep-dialog').returnValue !== 'ok') return;
    const form = $('sleep-form');
    if (!form.elements.enabled.checked) {
      const wasActive = sleep.active;
      stopSleepTimer();
      if (wasActive) announce(t('sleep.disabled'));
      return;
    }
    const choice = form.elements.choice.value;
    const mode = choice === 'chapter' ? 'chapter' : 'minutes';
    let minutes = choice === 'custom' ? Math.round(Number(form.elements.minutes.value)) : Number(choice);
    if (mode === 'chapter') minutes = settings.sleepMinutes;
    if (!(minutes >= 1 && minutes <= 600)) minutes = 30;
    await saveSettings({ sleepMode: mode, sleepMinutes: minutes });
    startSleepTimer(mode, minutes);
    announce(mode === 'chapter' ? t('sleep.enabledChapter') : t('sleep.enabledMinutes', { duration: spokenDuration(minutes * 60) }));
  }

  // --- Touches multimédia et panneau multimédia de Windows -------------------
  function setupMediaSession() {
    if (!('mediaSession' in navigator)) return;
    const handlers = {
      play: () => { if (isText() ? !speech.playing : audio.paused) togglePlay(); },
      pause: () => { if (isText() ? speech.playing : !audio.paused) pause(); },
      stop: () => { if (isText() ? speech.playing : !audio.paused) pause(); },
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
      appClosing = true; // la fenêtre du texte se ferme avec l'application : préférence gardée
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
    if (book.kind === 'text') {
      openTextBook(book.id);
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
      ['metadata.duration', book.kind === 'audio' && book.duration ? spokenDuration(book.duration) : ''],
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
    return REGION_IDS.map($).filter((el) => el && !el.hidden && getComputedStyle(el).display !== 'none');
  }

  async function moveRegion(step) {
    const regions = visibleRegions();
    const index = textHasFocus() ? regions.indexOf($('region-text')) : regions.findIndex((el) => el.contains(document.activeElement));
    const next = index === -1 ? (step > 0 ? 0 : regions.length - 1) : (index + step + regions.length) % regions.length;
    const target = regions[next];
    // Changement de fenêtre quand la zone du texte est détachée.
    if (target.ownerDocument !== document) await api.focusWindow('text');
    else if (textHasFocus()) await api.focusWindow('main');
    // Le focus va sur la zone elle-même : NVDA annonce son nom grâce à aria-labelledby.
    target.focus();
  }

  // --- Boîtes de dialogue ----------------------------------------------------
  function isDialogOpen() {
    return allDocs().some((doc) => doc.querySelector('dialog[open]'));
  }

  // Fenêtres de dialogue ouvertes depuis le texte détaché : affichées dans la fenêtre du texte,
  // pour que tout ce qui concerne le texte reste au même endroit. Elles reviennent ensuite
  // dans la fenêtre principale.
  function returnDialogHome(dialog) {
    if (dialog.ownerDocument === document) return;
    if (dialog.open) dialog.close();
    document.body.append(dialog);
  }

  function routeDialogsThroughTextWindow() {
    const showModal = HTMLDialogElement.prototype.showModal;
    HTMLDialogElement.prototype.showModal = function showModalWhereTextIs() {
      if (textHasFocus() && this.ownerDocument === document) {
        textWin.document.body.append(this);
        this.addEventListener('close', () => {
          setTimeout(() => { if (!this.open) returnDialogHome(this); }, 0);
        }, { once: true });
      } else if (this.ownerDocument !== document && !textHasFocus()) {
        document.body.append(this);
      }
      return showModal.call(this);
    };
  }

  async function openSettings() {
    const form = $('settings-form');
    form.elements.language.value = language;
    form.elements.theme.value = settings.theme;
    form.elements.jumpSeconds.value = String(settings.jumpSeconds);
    form.elements.checkUpdatesAtStartup.checked = settings.checkUpdatesAtStartup;
    form.elements.autoRewindSeconds.value = String(settings.autoRewindSeconds);
    form.elements.normalize.checked = settings.normalize;
    form.elements.skipSilence.checked = settings.skipSilence;
    form.elements.announceChapters.checked = settings.announceChapters;
    form.elements.announceHighlights.checked = settings.announceHighlights;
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
      skipSilence: form.elements.skipSilence.checked,
      announceChapters: form.elements.announceChapters.checked,
      announceHighlights: form.elements.announceHighlights.checked,
      resumeLastBook: form.elements.resumeLastBook.checked
    });
    applyState(state);
    connectGraph();
    if (player.fileIndex >= 0) requestSilences(player.fileIndex);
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
    if (pendingSystemOpen) {
      const report = pendingSystemOpen;
      pendingSystemOpen = null;
      await openFromSystem(report);
      return;
    }
    focusStart();
    announce(t('app.ready'));
  }

  // Livre ouvert depuis l'Explorateur de Windows : ajouté à la bibliothèque (lien, sans doublon)
  // puis ouvert directement ; un livre audio démarre, comme dans tout lecteur.
  let pendingSystemOpen = null;
  async function openFromSystem(report) {
    if (!report) return;
    const id = report.added[0]?.id ?? report.relocated[0]?.id ?? report.duplicates[0]?.id;
    if (id === undefined) {
      await handleImportReport(report);
      return;
    }
    if (isDialogOpen()) {
      // Une fenêtre est ouverte : on ne l'interrompt pas, le livre attend dans la bibliothèque.
      await refreshLibrary(id);
      announce(importMessage(report));
      return;
    }
    if ($('library-search').value || $('library-filter').value !== 'all') {
      $('library-search').value = '';
      $('library-filter').value = 'all';
      await saveSettings({ libraryFilter: 'all' });
    }
    await refreshLibrary(id);
    const book = books.find((b) => b.id === id);
    if (!book || book.missing) {
      focusStart();
      announce(importMessage(report));
      return;
    }
    if (book.kind === 'text') {
      if (!(await openTextBook(book.id))) focusStart();
    } else if (await openAudioBook(book.id, { play: true })) $('play-button').focus();
    else focusStart();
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
    'add-bookmark': addBookmark,
    'add-note': addNote,
    'list-bookmarks': openBookmarks,
    'export-notes': exportNotes,
    'sleep-timer': openSleepDialog,
    'voices': () => openVoicesDialog(),
    'check-updates': () => checkUpdates({ manual: true }),
    'whats-new': showWhatsNew,
    'backup': backupData,
    'restore': restoreData,
    'convert-mp3': openConvertAudio,
    'convert-text': openConvertText,
    'follow-speech': () => $('speech-follow').click(),
    'next-region': () => moveRegion(1),
    'previous-region': () => moveRegion(-1),
    'open-settings': openSettings,
    'shortcuts': openShortcuts,
    'licenses': openLicenses,
    'theme-changed': () => announce(t('announce.theme', { name: t(`settings.theme.${settings.theme}`) })),
    'zoom-changed': () => announce(t('announce.zoom')),
    'zoom-in': () => zoom(1),
    'zoom-out': () => zoom(-1),
    'zoom-reset': () => zoom(0),
    'text-enlarge': toggleTextLarge,
    'text-grow': () => resizeTextArea(1),
    'text-shrink': () => resizeTextArea(-1),
    'text-detach': () => (textWinOpen() ? attachText() : detachText()),
    'highlight': highlightPassage,
    'unhighlight': removeHighlightHere,
    'list-highlights': () => openHighlights(),
    'highlight-names': openHighlightNames,
    'text-fullscreen': () => setTextFullscreen(!textView.fullscreen),
    'left-fullscreen': () => { if (textView.fullscreen) setTextFullscreen(false); }
  };

  function runCommand(command) {
    const handler = commands[command];
    if (handler && !isDialogOpen()) handler();
  }

  // Champs où Ctrl+Flèche gauche/droite servent à se déplacer de mot en mot.
  function isTextField(el) {
    if (el instanceof HTMLTextAreaElement) return true;
    return el instanceof HTMLInputElement && ['text', 'search'].includes(el.type);
  }

  // Commandes où Espace a déjà un rôle natif : on le leur laisse.
  function usesSpace(el) {
    if (!(el instanceof Element)) return false;
    if (isTextField(el) || el.isContentEditable) return true;
    if (el instanceof HTMLButtonElement || el instanceof HTMLAnchorElement || el.tagName === 'SUMMARY') return true;
    if (el instanceof HTMLSelectElement) return !el.multiple && el.size <= 1; // liste déroulante : Espace l'ouvre
    if (el instanceof HTMLInputElement) return !['range'].includes(el.type); // curseurs : Espace libre
    return false;
  }

  function onKeyDown(event) {
    if (isDialogOpen()) return;
    if (event.key === 'Escape' && textView.fullscreen) {
      event.preventDefault();
      setTextFullscreen(false);
      return;
    }
    const onlyCtrl = event.ctrlKey && !event.shiftKey && !event.altKey && !event.metaKey;
    if (onlyCtrl && (event.key === 'ArrowLeft' || event.key === 'ArrowRight') && !isTextField(event.target)) {
      event.preventDefault();
      runCommand(event.key === 'ArrowLeft' ? 'rewind' : 'forward');
      return;
    }
    // Espace : lecture / pause partout, sauf sur une commande qui l'utilise déjà
    // (bouton, case à cocher, liste déroulante, champ de saisie).
    const noModifier = !event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey;
    if (event.key === ' ' && noModifier && !event.repeat && !usesSpace(event.target)) {
      event.preventDefault();
      runCommand('play-pause');
    }
  }

  // --- Démarrage -------------------------------------------------------------
  async function start() {
    setupIcons();
    routeDialogsThroughTextWindow();
    applyState(await api.getState());
    updateBookAvailability();
    $('library-filter').value = settings.libraryFilter;
    $('library-sort').value = settings.librarySort;
    await refreshLibrary();
    setupDragAndDrop();
    setupPlayer();
    setupConversion();
    $('update-install').addEventListener('click', () => {
      if ($('update-install').getAttribute('aria-disabled') !== 'true') installUpdate();
    });
    $('update-dialog').addEventListener('close', onUpdateDialogClosed);
    api.onUpdateAvailable(showUpdate);
    api.onUpdateProgress(onUpdateProgress);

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
    $('bookmark-list').addEventListener('change', renderBookmarkDetail);
    $('bookmark-list').addEventListener('keydown', (event) => {
      if (event.key === 'Enter') { event.preventDefault(); goToBookmark(); }
      if (event.key === 'Delete') { event.preventDefault(); deleteSelectedBookmark(); }
    });
    $('bookmark-list').addEventListener('dblclick', goToBookmark);
    $('bookmark-go').addEventListener('click', goToBookmark);
    $('bookmark-edit').addEventListener('click', editSelectedBookmark);
    $('bookmark-delete').addEventListener('click', deleteSelectedBookmark);
    $('bookmark-export').addEventListener('click', exportNotes);
    $('sleep-enabled').addEventListener('change', updateSleepForm);
    $('sleep-choice').addEventListener('change', updateSleepForm);
    $('sleep-dialog').addEventListener('close', onSleepDialogClosed);
    $('text-content').addEventListener('focusin', (event) => {
      if (speech.playing) return; // c'est la voix qui donne la position pendant la lecture
      const block = event.target.closest('[data-i]');
      if (block && Number(block.dataset.i) !== textView.position) {
        setTextPosition(Number(block.dataset.i));
        announceHighlightsAt(Number(block.dataset.i));
      } else if (block) setTextPosition(Number(block.dataset.i));
    });
    // Entrée (ou double-clic) sur un paragraphe : lire à voix haute à partir de lui.
    $('text-content').addEventListener('keydown', (event) => {
      const block = event.target.closest('[data-i]');
      if (event.key === 'Enter' && block && !event.ctrlKey && !event.altKey) {
        event.preventDefault();
        startSpeaking(Number(block.dataset.i));
      }
    });
    $('text-content').addEventListener('dblclick', (event) => {
      const block = event.target.closest('[data-i]');
      if (block) startSpeaking(Number(block.dataset.i));
    });
    $('speech-follow').addEventListener('click', () => {
      speech.follow = true;
      $('speech-follow').hidden = true;
      scrollToSpoken();
      announce(t('tts.followOn'));
    });
    $('voices-list').addEventListener('change', renderVoiceDetail);
    $('voice-sample').addEventListener('click', playVoiceSample);
    $('voice-download').addEventListener('click', () => downloadVoice(selectedVoice()));
    $('voice-use').addEventListener('click', () => useVoice(selectedVoice()));
    $('voice-remove').addEventListener('click', removeVoice);
    $('engine-install').addEventListener('click', installEngine);
    $('voices-dialog').addEventListener('close', () => { previewAudio.pause(); });
    api.onTtsProgress(onTtsProgress);
    $('text-scroll').addEventListener('scroll', onTextScroll, { passive: true });
    $('text-content').addEventListener('contextmenu', onTextContextMenu);
    $('highlight-color').addEventListener('change', async (event) => {
      await saveSettings({ highlightColor: event.target.value });
      event.target.className = `hl-select hl-${event.target.value}`;
    });
    $('highlight-filter').addEventListener('change', (event) => { highlightFilter = event.target.value; renderHighlightList(); });
    $('highlight-style').addEventListener('change', (event) => saveSettings({ highlightStyle: event.target.value }));
    $('highlight-list').addEventListener('change', renderHighlightDetail);
    $('highlight-list').addEventListener('keydown', (event) => {
      if (event.key === 'Enter') { event.preventDefault(); goToHighlight(); }
      if (event.key === 'Delete') { event.preventDefault(); deleteSelectedHighlight(); }
    });
    $('highlight-list').addEventListener('dblclick', goToHighlight);
    $('highlight-go').addEventListener('click', goToHighlight);
    $('highlight-delete').addEventListener('click', deleteSelectedHighlight);
    $('highlight-names').addEventListener('click', openHighlightNames);
    setupResizeHandles();
    window.addEventListener('resize', applyTextLayout);
    // Fermeture de l'application : la fenêtre détachée se ferme avec elle.
    window.addEventListener('pagehide', () => { appClosing = true; if (textWinOpen()) textWin.close(); });
    $('ocr-cancel').addEventListener('click', () => { ocrCancelled = true; $('ocr-progress-text').textContent = t('ocr.cancelling'); });
    $('ocr-dialog').addEventListener('cancel', (event) => { event.preventDefault(); ocrCancelled = true; });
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

    api.onOpenFiles((report) => { openFromSystem(report); });
    const opened = await api.takeOpenedFiles();
    if (settings.language === null) {
      pendingSystemOpen = opened;
      $('welcome-form').elements.language.value = language;
      $('welcome-dialog').showModal();
    } else if (opened) {
      await openFromSystem(opened);
    } else if (settings.resumeLastBook && settings.lastBookId && books.some((b) => b.id === settings.lastBookId && !b.missing)) {
      // Reprise du dernier livre, sans lancer la lecture.
      const last = books.find((b) => b.id === settings.lastBookId);
      if (last.kind === 'text') {
        if (!(await openTextBook(last.id, { allowOcr: false }))) focusStart();
      } else if (await openAudioBook(settings.lastBookId, { play: false })) $('play-button').focus();
      else focusStart();
    } else {
      focusStart();
      announce(t('app.ready'));
    }
  }

  start();
})();
