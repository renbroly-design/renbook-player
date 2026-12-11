'use strict';

// Processus principal de Renbook Player : fenêtre, menus natifs, paramètres.
const fs = require('node:fs');
const path = require('node:path');
const { Readable } = require('node:stream');
const crypto = require('node:crypto');
const { app, BrowserWindow, Menu, ipcMain, nativeTheme, dialog, session, protocol, net, shell, screen } = require('electron');
const { spawn } = require('node:child_process');
const { loadStrings, translate, languageFromLocale } = require('./i18n');
const { SettingsStore, adoptInstallerLanguage } = require('./settings');
const { buildTemplate } = require('./menu');
const { Library, AUDIO_EXTENSIONS, TEXT_EXTENSIONS } = require('./library');
const media = require('./media');
const metadata = require('./metadata');
const textbook = require('./textbook');
const { OcrEngine } = require('./ocr');
const { Tts } = require('./tts');
const convert = require('./convert');
const updates = require('./updates');
const backup = require('./backup');
const { audioFilesIn, titleFromName, AUDIO_EXTENSIONS: AUDIO_EXT } = require('./library');

let mainWindow = null;
let textWindow = null; // texte du livre détaché dans sa propre fenêtre
let settings = null;
let library = null;
let closeConfirmed = false;
let ocrEngine = null;
let tts = null;
let conversion = null; // conversion en cours : { controller }
const convertAllowed = new Set(); // fichiers choisis par l'utilisateur pour la conversion

// Fichiers audio que l'interface a le droit de lire : seulement ceux du livre ouvert, par jeton.
const mediaTokens = new Map();
// Fichiers de la voix de lecture (morceaux synthétisés, extraits) : gardés séparément, les plus récents.
const voiceTokens = new Map();

function voiceUrl(file) {
  const token = crypto.randomUUID();
  voiceTokens.set(token, file);
  while (voiceTokens.size > 80) voiceTokens.delete(voiceTokens.keys().next().value);
  return `renbook-media://media/${token}`;
}
const MEDIA_SCHEME = 'renbook-media';

protocol.registerSchemesAsPrivileged([{
  scheme: MEDIA_SCHEME,
  privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true, corsEnabled: true }
}]);

// Le lecteur se lance sans attendre un clic (reprise, touches multimédia).
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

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
  for (const win of [mainWindow, textWindow]) if (win && !win.isDestroyed()) win.webContents.setZoomLevel(settings.get().zoom);
}

function changeZoom(delta) {
  const zoom = delta === 0 ? 0 : settings.get().zoom + delta;
  settings.update({ zoom });
  applyZoom();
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

// Fenêtres natives de Windows pour choisir les livres : le choix de l'utilisateur vaut autorisation.
const IMPORT_DIALOGS = {
  'audio': () => ({
    title: t('import.audio.title'),
    properties: ['openFile', 'multiSelections'],
    filters: [
      { name: t('import.filter.audio'), extensions: AUDIO_EXTENSIONS.map((e) => e.slice(1)) },
      { name: t('import.filter.all'), extensions: ['*'] }
    ]
  }),
  'audio-folder': () => ({
    title: t('import.folder.title'),
    properties: ['openDirectory', 'multiSelections']
  }),
  'text': () => ({
    title: t('import.text.title'),
    properties: ['openFile', 'multiSelections'],
    filters: [
      { name: t('import.filter.text'), extensions: TEXT_EXTENSIONS.map((e) => e.slice(1)) },
      { name: t('import.filter.all'), extensions: ['*'] }
    ]
  })
};

async function chooseAndImport(kind) {
  const options = IMPORT_DIALOGS[kind];
  if (!options) return null;
  const result = await dialog.showOpenDialog(mainWindow, options());
  if (result.canceled || !result.filePaths.length) return null;
  return library.importPaths(result.filePaths);
}

async function chooseAndRelocate(id) {
  const book = library.get(Number(id));
  if (!book) return { status: 'not-found' };
  const result = await dialog.showOpenDialog(mainWindow, {
    title: t('relocate.title', { title: book.title }),
    defaultPath: path.dirname(book.path),
    properties: [book.source === 'folder' ? 'openDirectory' : 'openFile']
  });
  if (result.canceled || !result.filePaths.length) return { status: 'canceled' };
  return library.relocate(book.id, result.filePaths[0]);
}

// Sert un fichier audio par morceaux (en-tête Range), pour pouvoir avancer et reculer dans le fichier.
function coversDir() {
  return path.join(app.getPath('userData'), 'cache', 'covers');
}

// Livre tel qu'envoyé à l'interface : la couverture devient une adresse affichable.
function publicBook(book) {
  if (!book) return book;
  let coverUrl = null;
  if (book.cover) {
    let version = 0;
    try { version = Math.round(fs.statSync(book.cover).mtimeMs); } catch { /* sans importance */ }
    coverUrl = `${MEDIA_SCHEME}://cover/${path.basename(book.cover)}?v=${version}`;
  }
  return { ...book, coverUrl };
}

async function serveCover(name) {
  // Uniquement les images du cache des couvertures, nommées par Renbook Player.
  if (!/^[0-9a-z]{8,64}\.jpg$/i.test(name)) return new Response(null, { status: 404 });
  try {
    const data = await fs.promises.readFile(path.join(coversDir(), name));
    return new Response(data, { status: 200, headers: { 'Content-Type': 'image/jpeg', 'Access-Control-Allow-Origin': '*' } });
  } catch {
    return new Response(null, { status: 404 });
  }
}

async function serveMedia(request) {
  const url = new URL(request.url);
  if (url.host === 'cover') return serveCover(url.pathname.replace(/^\//, ''));
  const token = url.pathname.replace(/^\//, '');
  const file = mediaTokens.get(token) || voiceTokens.get(token);
  if (!file) return new Response(null, { status: 404 });
  let size;
  try { ({ size } = await fs.promises.stat(file)); } catch { return new Response(null, { status: 404 }); }
  const headers = {
    'Content-Type': media.mimeType(file),
    'Accept-Ranges': 'bytes',
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': 'no-store'
  };
  const range = /bytes=(\d*)-(\d*)/.exec(request.headers.get('range') || '');
  if (!range) {
    return new Response(Readable.toWeb(fs.createReadStream(file)), { status: 200, headers: { ...headers, 'Content-Length': String(size) } });
  }
  let start = range[1] === '' ? Math.max(0, size - Number(range[2])) : Number(range[1]);
  let end = range[1] !== '' && range[2] !== '' ? Number(range[2]) : size - 1;
  end = Math.min(end, size - 1);
  if (start > end || start >= size) {
    return new Response(null, { status: 416, headers: { ...headers, 'Content-Range': `bytes */${size}` } });
  }
  return new Response(Readable.toWeb(fs.createReadStream(file, { start, end })), {
    status: 206,
    headers: { ...headers, 'Content-Length': String(end - start + 1), 'Content-Range': `bytes ${start}-${end}/${size}` }
  });
}

// Ouvre un livre audio : analyse (une seule fois), conversion éventuelle, adresses de lecture.
async function openBook(id) {
  const book = library.get(Number(id));
  if (!book) return { status: 'not-found' };
  if (book.missing) return { status: 'missing', book };
  if (book.kind !== 'audio') return { status: 'text', book };
  let prepared;
  try {
    prepared = await library.prepareForPlayback(book.id, media.probe);
  } catch {
    return { status: 'error', book };
  }
  if (!prepared.files.length || !(prepared.book.duration > 0)) return { status: 'error', book };
  mediaTokens.clear();
  const cacheDir = path.join(app.getPath('userData'), 'cache', 'audio');
  const files = [];
  for (const [index, file] of prepared.files.entries()) {
    let playable;
    try {
      playable = await media.playableFile(file.path, cacheDir, file.duration, (progress) => {
        send('player:converting', { index, count: prepared.files.length, progress });
      });
    } catch {
      return { status: 'error', book };
    }
    const token = crypto.randomUUID();
    mediaTokens.set(token, playable);
    files.push({ url: `${MEDIA_SCHEME}://media/${token}`, duration: file.duration, title: file.title, chapters: file.chapters });
  }
  settings.update({ lastBookId: book.id });
  return { status: 'ok', book: publicBook(prepared.book), files };
}

// Exporte les signets et notes d'un livre dans un fichier texte choisi par l'utilisateur.
async function exportNotes(suggestedName, text) {
  const safeName = String(suggestedName || 'notes').replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ').trim().slice(0, 120) || 'notes';
  const result = await dialog.showSaveDialog(mainWindow, {
    title: t('export.title'),
    defaultPath: path.join(app.getPath('documents'), `${safeName}.txt`),
    filters: [{ name: t('export.filter'), extensions: ['txt'] }]
  });
  if (result.canceled || !result.filePath) return { status: 'canceled' };
  try {
    // Fins de ligne Windows, pour le Bloc-notes et les autres éditeurs.
    await fs.promises.writeFile(result.filePath, String(text).replace(/\r?\n/g, '\r\n'), 'utf8');
    return { status: 'ok', file: path.basename(result.filePath) };
  } catch {
    return { status: 'error' };
  }
}

// Livres importés avant l'étape 4 : leurs métadonnées sont lues en arrière-plan, sans bloquer.
async function completeMetadata() {
  const pending = library.pendingMetadata();
  for (const [index, id] of pending.entries()) {
    try { await library.rereadMetadata(id); } catch { /* livre illisible : on passe au suivant */ }
    if ((index + 1) % 5 === 0 || index === pending.length - 1) send('library:changed');
  }
}

function textCacheDir() {
  return path.join(app.getPath('userData'), 'cache', 'text');
}

// Ouvre un livre texte : texte découpé en blocs et chapitres (analysé une fois, puis en cache).
async function openTextBook(id) {
  const book = library.get(Number(id));
  if (!book) return { status: 'not-found' };
  if (book.missing) return { status: 'missing', book };
  if (book.kind !== 'text') return { status: 'audio', book };
  let text;
  try {
    text = await textbook.load(book.path, book.fingerprint, textCacheDir(), { title: book.title });
  } catch (error) {
    return { status: textbook.errorCode(error), book: publicBook(book) };
  }
  if (text.needsOcr) return { status: 'needs-ocr', book: publicBook(book), pages: text.pages, ocrAvailable: OcrEngine.available() };
  return finishTextOpen(book, text);
}

function finishTextOpen(book, text) {
  if (!text.blocks.length) return { status: 'empty', book: publicBook(book) };
  library.setTextLength(book.id, text.blocks.length);
  settings.update({ lastBookId: book.id });
  return { status: 'ok', book: publicBook(library.get(book.id)), blocks: text.blocks, chapters: text.chapters };
}

// --- Conversion en M4B ------------------------------------------------------------
function convertWorkDir() {
  return path.join(app.getPath('temp'), `renbook-conversion-${process.pid}-${Date.now()}`);
}

const collatorFr = new Intl.Collator('fr', { numeric: true, sensitivity: 'base' });

async function chooseAudioForConversion(mode) {
  const result = await dialog.showOpenDialog(mainWindow, mode === 'folder'
    ? { title: t('convert.chooseFolder'), properties: ['openDirectory'] }
    : { title: t('convert.chooseFiles'), properties: ['openFile', 'multiSelections'], filters: [{ name: t('import.filter.audio'), extensions: AUDIO_EXT.map((e) => e.slice(1)) }] });
  if (result.canceled || !result.filePaths.length) return null;
  const files = mode === 'folder'
    ? await audioFilesIn(result.filePaths[0])
    : result.filePaths.filter((f) => AUDIO_EXT.includes(path.extname(f).toLowerCase())).sort((a, b) => collatorFr.compare(path.basename(a), path.basename(b)));
  if (!files.length) return { items: [] };
  const items = [];
  for (const file of files) {
    let info = { duration: 0, tags: {} };
    try { info = await media.probe(file); } catch { /* fichier illisible : signalé par sa durée nulle */ }
    convertAllowed.add(path.resolve(file));
    items.push({ path: file, name: path.basename(file), title: info.tags.title || titleFromName(path.basename(file)), duration: info.duration });
  }
  const folder = mode === 'folder' ? result.filePaths[0] : path.dirname(files[0]);
  const meta = await metadata.read({ path: folder, kind: 'audio', source: 'folder', files, fingerprint: crypto.randomBytes(20).toString('hex') },
    { coversDir: path.join(app.getPath('userData'), 'cache', 'conversion') });
  if (meta.cover) convertAllowed.add(path.resolve(meta.cover));
  return {
    items,
    meta: { title: meta.title || titleFromName(path.basename(folder)), author: meta.author, narrator: meta.narrator, year: meta.year, genre: meta.genre, description: meta.description },
    cover: meta.cover ? { path: meta.cover, name: t('convert.coverFound') } : null
  };
}

async function chooseCoverForConversion() {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: t('convert.chooseCover'), properties: ['openFile'],
    filters: [{ name: t('convert.images'), extensions: ['jpg', 'jpeg', 'png', 'webp'] }]
  });
  if (result.canceled || !result.filePaths.length) return null;
  convertAllowed.add(path.resolve(result.filePaths[0]));
  return { path: result.filePaths[0], name: path.basename(result.filePaths[0]) };
}

async function chooseOutput(title) {
  const safe = String(title || 'livre').replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ').trim().slice(0, 120) || 'livre';
  const result = await dialog.showSaveDialog(mainWindow, {
    title: t('convert.saveTitle'),
    defaultPath: path.join(app.getPath('documents'), `${safe}.m4b`),
    filters: [{ name: t('convert.m4bFilter'), extensions: ['m4b'] }]
  });
  return result.canceled || !result.filePath ? null : result.filePath;
}

// Lance une conversion, puis ajoute le livre obtenu à la bibliothèque.
async function runConversion(title, task) {
  if (conversion) return { status: 'busy' };
  const output = await chooseOutput(title);
  if (!output) return { status: 'canceled' };
  const controller = new AbortController();
  conversion = { controller };
  const workDir = convertWorkDir();
  send('convert:progress', { progress: 0 }); // l'interface ouvre alors la fenêtre de progression
  try {
    await task({ output, workDir, signal: controller.signal, onProgress: (progress) => send('convert:progress', { progress }) });
    const report = await library.importPaths([output]);
    const added = report.added[0] || report.relocated[0] || report.duplicates[0] || null;
    return { status: 'ok', file: path.basename(output), bookId: added ? added.id : null };
  } catch (error) {
    if (error instanceof convert.Cancelled) return { status: 'cancelled' };
    return { status: error.message === 'voice' || error.message === 'engine' ? 'no-voice' : 'error' };
  } finally {
    conversion = null;
  }
}

function sanitizeMeta(meta) {
  const out = {};
  for (const key of ['title', 'author', 'narrator', 'year', 'genre', 'description']) out[key] = String((meta || {})[key] || '').slice(0, key === 'description' ? 4000 : 300);
  return out;
}

// --- Mises à jour -------------------------------------------------------------------
let pendingUpdate = null;

async function checkForUpdates() {
  try {
    const result = await updates.checkLatest({ currentVersion: app.getVersion(), fetchImpl: (url, options) => net.fetch(url, options) });
    if (result.available) pendingUpdate = result;
    return { status: 'ok', ...result, portable: Boolean(PORTABLE_DIR) };
  } catch {
    return { status: 'error' };
  }
}

// Recherche discrète au démarrage (option des paramètres), quelques secondes après l'ouverture.
function checkUpdatesAtStartup() {
  if (!settings.get().checkUpdatesAtStartup || process.env.RENBOOK_USER_DATA) return;
  setTimeout(async () => {
    const result = await checkForUpdates();
    if (result.status === 'ok' && result.available && result.version !== settings.get().skippedVersion) send('updates:available', result);
  }, 5000);
}

async function installUpdate() {
  if (!pendingUpdate) return { status: 'error' };
  if (PORTABLE_DIR) {
    // Version portable : pas d'installateur, on ouvre la page de la nouvelle version.
    await shell.openExternal(updates.RELEASES_PAGE);
    return { status: 'portable' };
  }
  let file;
  try {
    file = await updates.downloadInstaller(pendingUpdate, {
      dir: path.join(app.getPath('temp'), 'renbook-mise-a-jour'),
      fetchImpl: (url, options) => net.fetch(url, options),
      onProgress: (progress) => send('updates:progress', { progress })
    });
  } catch (error) {
    return { status: error.message === 'checksum' ? 'checksum' : 'error' };
  }
  // Installation silencieuse au même endroit, puis Renbook Player redémarre tout seul.
  spawn(file, ['/S', '--force-run'], { detached: true, stdio: 'ignore', windowsHide: false }).unref();
  setTimeout(() => { if (mainWindow) mainWindow.close(); }, 500);
  return { status: 'installing' };
}

function readAppFile(name) {
  const candidates = [path.join(app.getAppPath(), name), path.join(__dirname, '..', '..', name)];
  for (const file of candidates) {
    try { return fs.readFileSync(file, 'utf8'); } catch { /* essai suivant */ }
  }
  return '';
}

// --- Sauvegarde et restauration -----------------------------------------------------
let pendingRestore = null;

async function backupData() {
  const date = new Date().toISOString().slice(0, 10);
  const result = await dialog.showSaveDialog(mainWindow, {
    title: t('backup.saveTitle'),
    defaultPath: path.join(app.getPath('documents'), `${t('backup.fileName')} ${date}.renbook`),
    filters: [{ name: t('backup.filter'), extensions: ['renbook'] }]
  });
  if (result.canceled || !result.filePath) return { status: 'canceled' };
  try {
    const summary = await backup.createBackup(result.filePath, { library, userData: app.getPath('userData'), version: app.getVersion() });
    return { status: 'ok', file: path.basename(result.filePath), ...summary };
  } catch {
    return { status: 'error' };
  }
}

async function chooseRestore() {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: t('backup.openTitle'), properties: ['openFile'],
    filters: [{ name: t('backup.filter'), extensions: ['renbook'] }]
  });
  if (result.canceled || !result.filePaths.length) return { status: 'canceled' };
  try {
    pendingRestore = backup.readBackup(result.filePaths[0], path.join(app.getPath('temp'), 'renbook-restauration'));
    return { status: 'ready', books: pendingRestore.books, created: pendingRestore.manifest.created, version: pendingRestore.manifest.version };
  } catch (error) {
    return { status: error.message === 'newer' ? 'newer' : 'invalid' };
  }
}

async function applyRestore() {
  if (!pendingRestore) return { status: 'error' };
  library.close();
  await backup.applyBackup(pendingRestore, app.getPath('userData'));
  pendingRestore = null;
  // Redémarrage : tout est relu depuis les données restaurées.
  closeConfirmed = true;
  app.relaunch();
  app.exit(0);
  return { status: 'ok' };
}

function registerIpc() {
  ipcMain.handle('app:get-state', () => interfaceState());
  ipcMain.handle('settings:update', (_event, changes) => updateSettings(changes));
  ipcMain.handle('library:query', (_event, options) => {
    const result = library.query(options || {});
    return { ...result, books: result.books.map(publicBook) };
  });
  ipcMain.handle('library:get', (_event, id) => publicBook(library.get(Number(id))));
  ipcMain.handle('library:update-metadata', (_event, id, fields) => publicBook(library.updateMetadata(Number(id), fields || {})));
  ipcMain.handle('library:reread-metadata', async (_event, id) => publicBook(await library.rereadMetadata(Number(id))));
  ipcMain.handle('library:import', (_event, kind) => chooseAndImport(String(kind)));
  // L'interface est prête : elle récupère les fichiers transmis par Windows au lancement.
  ipcMain.handle('app:take-opened-files', async () => {
    rendererReady = true;
    const files = pendingOpen;
    pendingOpen = [];
    return files.length ? openFromSystem(files) : null;
  });
  // Glisser-déposer : chemins de fichiers déposés par l'utilisateur dans la fenêtre.
  ipcMain.handle('library:import-paths', (_event, paths) => {
    const list = Array.isArray(paths) ? paths.filter((p) => typeof p === 'string' && path.isAbsolute(p)) : [];
    return list.length ? library.importPaths(list) : null;
  });
  ipcMain.handle('library:remove', (_event, id) => {
    if (settings.get().lastBookId === Number(id)) settings.update({ lastBookId: null });
    return library.remove(Number(id));
  });
  ipcMain.handle('player:open', (_event, id) => openBook(id));
  ipcMain.handle('text:open', (_event, id) => openTextBook(id));
  ipcMain.handle('player:silences', async (_event, bookId, index) => {
    try { return await library.fileSilences(Number(bookId), Number(index), (file) => media.detectSilences(file)); } catch { return []; }
  });
  // OCR : l'interface dessine chaque page du PDF (pdf.js), le système la reconnaît.
  ipcMain.handle('ocr:pdf-data', async (_event, id) => {
    const book = library.get(Number(id));
    if (!book || book.missing || path.extname(book.path).toLowerCase() !== '.pdf') return null;
    return fs.promises.readFile(book.path);
  });
  ipcMain.handle('ocr:page', async (_event, png) => {
    if (!OcrEngine.available()) return { status: 'unavailable' };
    ocrEngine ||= new OcrEngine(path.join(app.getPath('temp'), 'renbook-ocr'));
    try {
      return { status: 'ok', lines: await ocrEngine.recognize(Buffer.from(png)) };
    } catch (error) {
      return { status: error.message === 'ocr-no-language' ? 'no-language' : 'error' };
    }
  });
  ipcMain.handle('ocr:finish', async (_event, id, pages) => {
    const book = library.get(Number(id));
    if (!book || !Array.isArray(pages)) return { status: 'error' };
    const text = textbook.fromOcrPages(pages.map((p) => (Array.isArray(p) ? p.map(String) : [])), book.title);
    await textbook.writeCache(textCacheDir(), book.fingerprint, text);
    return finishTextOpen(book, text);
  });
  // Lecture à voix haute (Piper).
  ipcMain.handle('tts:status', () => ({ ...tts.status(), voice: settings.get().ttsVoice }));
  const ttsProgress = (what, id) => (progress) => send('tts:progress', { what, id, progress });
  ipcMain.handle('tts:install-engine', async () => {
    try { await tts.installEngine(ttsProgress('engine')); return { status: 'ok' }; } catch (error) { return { status: error.message === 'checksum' ? 'checksum' : 'error' }; }
  });
  ipcMain.handle('tts:install-voice', async (_event, id) => {
    try { await tts.installVoice(String(id), ttsProgress('voice', id)); return { status: 'ok' }; } catch (error) { return { status: error.message === 'checksum' ? 'checksum' : 'error' }; }
  });
  ipcMain.handle('tts:remove-voice', async (_event, id) => {
    await tts.removeVoice(String(id));
    if (settings.get().ttsVoice === id) settings.update({ ttsVoice: null });
    return tts.status();
  });
  ipcMain.handle('tts:sample', async (_event, id) => {
    try { return { status: 'ok', url: voiceUrl(await tts.sample(String(id))) }; } catch { return { status: 'error' }; }
  });
  ipcMain.handle('tts:speak', async (_event, text, id) => {
    try {
      return { status: 'ok', url: voiceUrl(await tts.synthesize(String(text).slice(0, 2000), String(id))) };
    } catch (error) {
      return { status: error.message === 'voice' || error.message === 'engine' ? error.message : 'error' };
    }
  });
  // Conversion en M4B.
  ipcMain.handle('convert:choose-audio', (_event, mode) => chooseAudioForConversion(mode));
  ipcMain.handle('convert:choose-cover', () => chooseCoverForConversion());
  ipcMain.handle('convert:audio', (_event, job) => {
    const items = Array.isArray(job && job.items) ? job.items : [];
    // Seulement des fichiers choisis par l'utilisateur dans les fenêtres de Windows.
    if (!items.length || !items.every((i) => typeof i.path === 'string' && convertAllowed.has(path.resolve(i.path)))) return { status: 'error' };
    const cover = job.cover && convertAllowed.has(path.resolve(job.cover)) ? job.cover : null;
    const meta = sanitizeMeta(job.meta);
    const clean = items.map((i) => ({ path: i.path, title: String(i.title || '').slice(0, 300) || titleFromName(path.basename(i.path)), duration: Number(i.duration) || 0 }));
    return runConversion(meta.title, (run) => convert.audioToM4b({ items: clean, meta, cover, bitrate: Number(job.bitrate), ...run }));
  });
  ipcMain.handle('convert:text', async (_event, bookId, bitrate) => {
    const book = library.get(Number(bookId));
    if (!book || book.kind !== 'text' || book.missing) return { status: 'error' };
    const voiceId = settings.get().ttsVoice;
    const voice = tts.catalog().find((v) => v.id === voiceId);
    if (!tts.engineInstalled() || !voice || !voice.installed) return { status: 'no-voice' };
    let text;
    try { text = await textbook.load(book.path, book.fingerprint, textCacheDir(), { title: book.title }); } catch { return { status: 'error' }; }
    if (text.needsOcr) return { status: 'needs-ocr' };
    const meta = sanitizeMeta({ title: book.title, author: book.author, narrator: voice.label, year: book.year, genre: book.genre, description: book.description });
    return runConversion(book.title, (run) => convert.textToM4b({
      book: text, voice: tts.converter(voiceId, run.workDir), meta, cover: book.cover, bitrate: Number(bitrate), ...run
    }));
  });
  ipcMain.handle('convert:cancel', () => { if (conversion) conversion.controller.abort(); return true; });
  ipcMain.handle('updates:check', () => checkForUpdates());
  ipcMain.handle('updates:install', () => installUpdate());
  ipcMain.handle('updates:skip', (_event, version) => { settings.update({ skippedVersion: String(version) }); return true; });
  ipcMain.handle('app:whats-new', () => readAppFile('CHANGELOG.md'));
  ipcMain.handle('data:backup', () => backupData());
  ipcMain.handle('data:restore-choose', () => chooseRestore());
  ipcMain.handle('data:restore-apply', () => applyRestore());
  // Plein écran du texte : celui de la fenêtre où il se trouve (principale ou détachée).
  ipcMain.handle('window:fullscreen', (_event, on, which) => {
    const target = which === 'text' && textWindow && !textWindow.isDestroyed() ? textWindow : mainWindow;
    if (target) target.setFullScreen(Boolean(on));
    return Boolean(target && target.isFullScreen());
  });
  ipcMain.handle('window:zoom', (_event, delta) => { changeZoom(Number(delta) || 0); return settings.get().zoom; });
  ipcMain.handle('bookmarks:list', (_event, bookId) => library.bookmarks(Number(bookId)));
  ipcMain.handle('bookmarks:add', (_event, bookId, data) => library.addBookmark(Number(bookId), data || {}));
  ipcMain.handle('bookmarks:update', (_event, id, data) => library.updateBookmark(Number(id), data || {}));
  ipcMain.handle('bookmarks:delete', (_event, id) => library.deleteBookmark(Number(id)));
  ipcMain.handle('menu:text', (_event, items, where) => popupTextMenu(items, where));
  ipcMain.handle('highlights:list', (_event, bookId) => library.highlights(Number(bookId)));
  ipcMain.handle('highlights:add', (_event, bookId, data) => library.addHighlight(Number(bookId), data || {}));
  ipcMain.handle('highlights:update', (_event, id, data) => library.updateHighlight(Number(id), data || {}));
  ipcMain.handle('highlights:delete', (_event, id) => library.deleteHighlight(Number(id)));
  ipcMain.handle('window:focus', (_event, which) => {
    const target = which === 'text' ? textWindow : mainWindow;
    if (target && !target.isDestroyed()) {
      if (target.isMinimized()) target.restore();
      target.focus();
    }
  });
  ipcMain.handle('bookmarks:export', (_event, suggestedName, text) => exportNotes(suggestedName, text));
  ipcMain.handle('player:save', (_event, state) => {
    if (!state || !Number.isInteger(state.id)) return false;
    return library.savePlayback(state.id, state);
  });
  // Fermeture : l'interface enregistre la position, puis confirme.
  ipcMain.on('app:ready-to-close', () => {
    closeConfirmed = true;
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.close();
  });
  ipcMain.handle('library:relocate', (_event, id) => chooseAndRelocate(id));
  ipcMain.handle('legal:get', () => ({
    license: readLegalFile('LICENSE.md'),
    notices: readLegalFile('THIRD_PARTY_NOTICES.md')
  }));
}

function hardenSession() {
  // Aucune permission (micro, caméra, notifications…) accordée par défaut.
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
}

// --- Fenêtre détachée du texte (multi-écran) ------------------------------------------
const TEXT_WINDOW_NAME = 'renbook-texte';

// Position mémorisée, gardée seulement si elle tombe encore sur un écran branché.
function savedTextBounds() {
  const bounds = settings.get().textWindowBounds;
  if (!bounds) return null;
  const visible = screen.getAllDisplays().some(({ workArea: a }) => {
    const w = Math.min(bounds.x + bounds.width, a.x + a.width) - Math.max(bounds.x, a.x);
    const h = Math.min(bounds.y + bounds.height, a.y + a.height) - Math.max(bounds.y, a.y);
    return w >= 120 && h >= 80;
  });
  return visible ? bounds : null;
}

function textWindowOptions() {
  const bounds = savedTextBounds();
  return {
    ...(bounds ? { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height } : { width: 900, height: 700 }),
    minWidth: 360,
    minHeight: 280,
    title: t('app.name'),
    icon: path.join(__dirname, '..', '..', 'assets', 'logo', 'renbook.ico'),
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#120d1a' : '#ffffff',
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false }
  };
}

// Position, taille et écran de la fenêtre du texte, retrouvés à la prochaine ouverture.
function saveTextBounds(child) {
  if (!child || child.isDestroyed() || child.isFullScreen()) return; // taille du plein écran : jamais mémorisée
  settings.update({ textWindowBounds: { ...child.getNormalBounds(), maximized: child.isMaximized() } });
}

// --- Menus contextuels (clic droit, touche Applications, Maj+F10) ----------------------
// Champs de saisie : couper, copier, coller, tout sélectionner, dans la langue de l'interface.
function editableContextMenu(win, params) {
  if (!params.isEditable) return;
  const f = params.editFlags;
  Menu.buildFromTemplate([
    { label: t('context.cut'), role: 'cut', enabled: f.canCut },
    { label: t('context.copy'), role: 'copy', enabled: f.canCopy },
    { label: t('context.paste'), role: 'paste', enabled: f.canPaste },
    { type: 'separator' },
    { label: t('context.selectAll'), role: 'selectAll', enabled: f.canSelectAll }
  ]).popup({ window: win });
}

// Menu du texte : décrit par l'interface (libellés déjà traduits), affiché en menu natif de
// Windows (lu par NVDA). Renvoie l'identifiant de la commande choisie, ou null.
const MAX_MENU_ITEMS = 40;
function menuTemplate(items, choose, depth = 0) {
  if (!Array.isArray(items) || depth > 1) return [];
  return items.slice(0, MAX_MENU_ITEMS).map((item) => {
    if (!item || item.type === 'separator') return { type: 'separator' };
    const label = String(item.label || '').slice(0, 200);
    if (Array.isArray(item.submenu)) return { label, submenu: menuTemplate(item.submenu, choose, depth + 1) };
    if (item.role === 'copy') return { label, role: 'copy', enabled: item.enabled !== false, accelerator: 'CmdOrCtrl+C', registerAccelerator: false };
    const id = String(item.id || '');
    if (item.type === 'radio') return { label, type: 'radio', checked: item.checked === true, enabled: item.enabled !== false, click: () => choose(id) };
    return { label, enabled: item.enabled !== false, accelerator: typeof item.accelerator === 'string' ? item.accelerator : undefined, registerAccelerator: false, click: () => choose(id) };
  });
}

function popupTextMenu(items, where) {
  const win = where && where.window === 'text' && textWindow && !textWindow.isDestroyed() ? textWindow : mainWindow;
  if (!win) return Promise.resolve(null);
  return new Promise((resolve) => {
    let done = false;
    const choose = (id) => { if (!done) { done = true; resolve(id); } };
    const zoom = win.webContents.getZoomFactor();
    const options = { window: win, callback: () => setTimeout(() => choose(null), 300) };
    if (where && Number.isFinite(where.x) && Number.isFinite(where.y)) {
      options.x = Math.round(where.x * zoom);
      options.y = Math.round(where.y * zoom);
    }
    Menu.buildFromTemplate(menuTemplate(items, choose)).popup(options);
  });
}

function setupTextWindow(child) {
  child.webContents.on('context-menu', (_event, params) => editableContextMenu(child, params));
  textWindow = child;
  const bounds = savedTextBounds();
  if (bounds && bounds.maximized) child.maximize();
  child.webContents.on('will-navigate', (event) => event.preventDefault());
  child.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  child.webContents.setZoomLevel(settings.get().zoom);
  child.on('leave-full-screen', () => send('app:command', 'left-fullscreen'));
  child.on('close', () => saveTextBounds(child));
  child.on('closed', () => { if (textWindow === child) textWindow = null; });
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

  // L'interface ne quitte jamais ses fichiers locaux. Seule fenêtre autorisée : le texte du livre
  // détaché (page vide, remplie par l'interface elle-même), jamais une adresse extérieure.
  mainWindow.webContents.on('will-navigate', (event) => event.preventDefault());
  mainWindow.webContents.setWindowOpenHandler(({ url, frameName }) => {
    if (url !== 'about:blank' || frameName !== TEXT_WINDOW_NAME || (textWindow && !textWindow.isDestroyed())) return { action: 'deny' };
    return { action: 'allow', overrideBrowserWindowOptions: textWindowOptions() };
  });
  mainWindow.webContents.on('context-menu', (_event, params) => editableContextMenu(mainWindow, params));
  mainWindow.webContents.on('did-create-window', (child, details) => {
    if (details.frameName !== TEXT_WINDOW_NAME) { child.destroy(); return; }
    setupTextWindow(child);
  });

  mainWindow.once('ready-to-show', () => {
    applyZoom();
    mainWindow.show();
    completeMetadata();
    checkUpdatesAtStartup();
  });
  mainWindow.on('close', (event) => {
    if (closeConfirmed) return;
    event.preventDefault();
    send('app:before-close');
    // Si l'interface ne répond pas, on ferme quand même.
    setTimeout(() => {
      closeConfirmed = true;
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.close();
    }, 2000);
  });
  mainWindow.on('leave-full-screen', () => send('app:command', 'left-fullscreen'));
  mainWindow.on('closed', () => {
    mainWindow = null;
    if (textWindow && !textWindow.isDestroyed()) {
      saveTextBounds(textWindow);
      textWindow.destroy();
    }
  });
  mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
}

// Version portable : les données restent dans un dossier à côté du programme.
const PORTABLE_DIR = process.env.PORTABLE_EXECUTABLE_DIR || null;
if (PORTABLE_DIR) app.setPath('userData', path.join(PORTABLE_DIR, 'Renbook Player - données'));
// Dossier de données de remplacement, utilisé uniquement par les tests automatiques.
if (process.env.RENBOOK_USER_DATA) app.setPath('userData', process.env.RENBOOK_USER_DATA);

// --- Fichiers ouverts depuis Windows (double-clic, « Ouvrir avec ») -----------------
// Seuls les chemins absolus de livres pris en charge sont retenus : jamais d'option ni d'URL.
function filesFromArgs(argv) {
  const supported = new Set([...AUDIO_EXTENSIONS, ...TEXT_EXTENSIONS]);
  return (argv || []).slice(1).filter((arg) => typeof arg === 'string' && !arg.startsWith('-')
    && path.isAbsolute(arg) && supported.has(path.extname(arg).toLowerCase()) && fs.existsSync(arg));
}

let pendingOpen = filesFromArgs(process.argv);
let rendererReady = false;

function openFromSystem(files) {
  return library.importPaths([...new Set(files)]);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  // Fichier ouvert depuis l'Explorateur (« Ouvrir avec ») alors que le logiciel tourne déjà.
  app.on('second-instance', (_event, argv) => {
    const files = filesFromArgs(argv);
    if (files.length) {
      if (rendererReady && mainWindow) openFromSystem(files).then((report) => send('app:open-files', report));
      else pendingOpen.push(...files);
    }
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    settings = new SettingsStore(app.getPath('userData'));
    adoptInstallerLanguage(settings, app.getPath('userData'));
    tts = new Tts({
      dir: path.join(app.getPath('userData'), 'tts'),
      cacheDir: path.join(app.getPath('userData'), 'cache', 'tts'),
      fetchImpl: (url, options) => net.fetch(url, options)
    });
    library = new Library(path.join(app.getPath('userData'), 'renbook.db'), {
      readMetadata: (info) => metadata.read(info, { coversDir: coversDir() })
    });
    nativeTheme.themeSource = settings.get().theme;
    hardenSession();
    protocol.handle(MEDIA_SCHEME, serveMedia);
    registerIpc();
    buildMenu();
    createWindow();
  });

  app.on('window-all-closed', () => app.quit());
  app.on('will-quit', () => {
    if (ocrEngine) ocrEngine.stop();
    if (tts) tts.stopProcess();
    if (library) library.close();
  });
}
