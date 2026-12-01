'use strict';

// Processus principal de Renbook Player : fenêtre, menus natifs, paramètres.
const fs = require('node:fs');
const path = require('node:path');
const { app, BrowserWindow, Menu, ipcMain, nativeTheme, dialog, session } = require('electron');
const { loadStrings, translate, languageFromLocale } = require('./i18n');
const { SettingsStore, adoptInstallerLanguage } = require('./settings');
const { buildTemplate } = require('./menu');

let mainWindow = null;
let settings = null;

function currentLanguage() {
  return settings.get().language || languageFromLocale(app.getLocale());
}

function t(key, vars) {
  return translate(loadStrings(currentLanguage()), key, vars);
}

function send(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload);
}

function interfaceState() {
  return {
    settings: settings.get(),
    language: currentLanguage(),
    strings: loadStrings(currentLanguage()),
    version: app.getVersion()
  };
}

function applyZoom() {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.setZoomLevel(settings.get().zoom);
}

function changeZoom(delta) {
  const zoom = delta === 0 ? 0 : settings.get().zoom + delta;
  settings.update({ zoom });
  applyZoom();
  send('app:command', 'zoom-changed');
}

// Enregistre des paramètres et répercute leurs effets (thème, langue, menus).
function updateSettings(changes) {
  const before = currentLanguage();
  settings.update(changes || {});
  nativeTheme.themeSource = settings.get().theme;
  if (mainWindow) mainWindow.setTitle(t('app.name'));
  buildMenu(); // coches du thème et langue des menus
  if (currentLanguage() !== before) send('app:state', interfaceState());
  return interfaceState();
}

function setTheme(theme) {
  updateSettings({ theme });
  send('app:state', interfaceState());
  send('app:command', 'theme-changed');
}

function showAbout() {
  dialog.showMessageBox(mainWindow, {
    type: 'info',
    title: t('menu.help.about').replace(/&/g, ''),
    message: t('app.name'),
    detail: t('about.text', { version: app.getVersion() }),
    buttons: [t('dialog.close')],
    noLink: true
  });
}

function buildMenu() {
  const template = buildTemplate(t, {
    send: (command) => send('app:command', command),
    setTheme,
    zoom: changeZoom,
    about: showAbout,
    quit: () => app.quit()
  }, settings.get());
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// Textes de licence : à côté de l'exécutable une fois installé, à la racine du projet en développement.
function readLegalFile(name) {
  const candidates = [
    path.join(process.resourcesPath || '', name),
    path.join(__dirname, '..', '..', name)
  ];
  for (const file of candidates) {
    try { return fs.readFileSync(file, 'utf8'); } catch { /* essai suivant */ }
  }
  return '';
}

function registerIpc() {
  ipcMain.handle('app:get-state', () => interfaceState());
  ipcMain.handle('settings:update', (_event, changes) => updateSettings(changes));
  ipcMain.handle('legal:get', () => ({
    license: readLegalFile('LICENSE.md'),
    notices: readLegalFile('THIRD_PARTY_NOTICES.md')
  }));
}

function hardenSession() {
  // Aucune permission (micro, caméra, notifications…) accordée par défaut.
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 760,
    minHeight: 540,
    title: t('app.name'),
    icon: path.join(__dirname, '..', '..', 'assets', 'logo', 'renbook.ico'),
    show: false,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false
    }
  });

  // L'interface ne quitte jamais ses fichiers locaux et n'ouvre aucune fenêtre.
  mainWindow.webContents.on('will-navigate', (event) => event.preventDefault());
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  mainWindow.once('ready-to-show', () => {
    applyZoom();
    mainWindow.show();
  });
  mainWindow.on('closed', () => { mainWindow = null; });
  mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    settings = new SettingsStore(app.getPath('userData'));
    adoptInstallerLanguage(settings, app.getPath('userData'));
    nativeTheme.themeSource = settings.get().theme;
    hardenSession();
    registerIpc();
    buildMenu();
    createWindow();
  });

  app.on('window-all-closed', () => app.quit());
}
