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
    const value = settings.volume ?? 100;
    const slider = $('volume');
    slider.value = String(value);
    slider.setAttribute('aria-valuetext', formatVolume(value));
    $('volume-value').textContent = formatVolume(value);
  }

  function renderSpeed() {
    const value = settings.speed ?? 1;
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

  async function setVolume(value, { speak }) {
    const volume = Math.max(0, Math.min(150, Math.round(value / 5) * 5));
    await saveSettings({ volume });
    renderVolume();
    if (speak) announce(t('announce.volume', { value: formatVolume(volume) }));
  }

  async function setSpeed(value, { speak }) {
    const speed = Math.max(0.5, Math.min(3, Math.round(value * 20) / 20));
    await saveSettings({ speed });
    renderSpeed();
    if (speak) announce(t('announce.speed', { value: formatSpeed(speed) }));
  }

  // Le curseur qui a le focus est déjà lu par NVDA quand sa valeur change : pas d'annonce en double.
  const speakUnlessFocused = (id) => ({ speak: document.activeElement !== $(id) });

  function playerCommand() {
    if (!currentBook) announce(t('announce.noBook'));
  }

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
    renderMetadata(selectedBook());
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
    // La lecture arrive à l'étape 3 (audio) et à l'étape 6 (texte).
    announce(t('announce.comingInStep', { step: book.kind === 'audio' ? 3 : 6 }));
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
  function renderMetadata(book) {
    const list = $('metadata-list');
    $('metadata-empty').hidden = Boolean(book);
    list.hidden = !book;
    if (!book) return;
    const rows = [
      ['metadata.title', book.title],
      ['metadata.author', book.author],
      ['metadata.type', t(KIND_LABEL[book.kind])],
      ['metadata.files', book.source === 'folder' ? tCount('metadata.filesCount', book.fileCount) : ''],
      ['metadata.size', formatSize(book.size)],
      ['metadata.added', formatDate(book.addedAt)],
      ['metadata.progress', book.finished ? t('library.status.finished') : formatPercent(book.progress)],
      ['metadata.location', book.path],
      ['metadata.status', book.missing ? t('metadata.missing') : '']
    ].filter(([, value]) => value);
    list.replaceChildren(...rows.flatMap(([key, value]) => {
      const dt = document.createElement('dt');
      dt.textContent = t(key);
      const dd = document.createElement('dd');
      dd.textContent = value;
      if (key === 'metadata.location') dd.className = 'path';
      return [dt, dd];
    }));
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
    $('settings-dialog').showModal();
  }

  async function onSettingsClosed() {
    if ($('settings-dialog').returnValue !== 'save') return;
    const form = $('settings-form');
    const state = await api.updateSettings({
      language: form.elements.language.value,
      theme: form.elements.theme.value,
      jumpSeconds: Number(form.elements.jumpSeconds.value),
      checkUpdatesAtStartup: form.elements.checkUpdatesAtStartup.checked
    });
    applyState(state);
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
    'play-pause': playerCommand,
    'rewind': playerCommand,
    'forward': playerCommand,
    'previous-chapter': playerCommand,
    'next-chapter': playerCommand,
    'go-to-chapter': () => $('chapter-select').focus(),
    'announce-position': playerCommand,
    'volume-up': () => setVolume((settings.volume ?? 100) + 5, speakUnlessFocused('volume')),
    'volume-down': () => setVolume((settings.volume ?? 100) - 5, speakUnlessFocused('volume')),
    'speed-up': () => setSpeed((settings.speed ?? 1) + 0.05, speakUnlessFocused('speed')),
    'speed-down': () => setSpeed((settings.speed ?? 1) - 0.05, speakUnlessFocused('speed')),
    'speed-reset': () => setSpeed(1, { speak: true }),
    'import-audio': () => importBooks('audio'),
    'import-audio-folder': () => importBooks('audio-folder'),
    'import-text': () => importBooks('text'),
    'focus-library': () => focusStart(),
    'focus-player': () => $('region-player').focus(),
    'focus-metadata': () => $('region-metadata').focus(),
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
    } else {
      focusStart();
      announce(t('app.ready'));
    }
  }

  start();
})();
