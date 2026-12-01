'use strict';

// Interface de Renbook Player (étape 1 : squelette accessible).
(() => {
  const api = window.renbook;
  const $ = (id) => document.getElementById(id);

  const REGION_IDS = ['region-library', 'region-player', 'region-metadata', 'region-text'];

  // Fonctions prévues dans une étape ultérieure du développement (section « Ordre de construction »).
  const COMING_IN_STEP = {
    'import-audio': 2,
    'import-audio-folder': 2,
    'import-text': 6,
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
  let currentBook = null; // arrive à l'étape 2

  function t(key, vars = {}) {
    const text = Object.prototype.hasOwnProperty.call(strings, key) ? strings[key] : key;
    return text.replace(/\{(\w+)\}/g, (match, name) => (name in vars ? String(vars[name]) : match));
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
    // Bibliothèque vide : on propose directement l'import.
    $('library-import-audio').focus();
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
    'focus-library': () => $('region-library').focus(),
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

    api.onCommand(runCommand);
    api.onState(applyState);
    document.addEventListener('keydown', onKeyDown);

    for (const button of document.querySelectorAll('[data-command]')) {
      button.addEventListener('click', () => runCommand(button.dataset.command));
    }
    $('library-import-audio').addEventListener('click', () => runCommand('import-audio'));
    $('library-import-text').addEventListener('click', () => runCommand('import-text'));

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
