'use strict';

// Seul pont entre l'interface et le système : une liste fermée de fonctions.
const { contextBridge, ipcRenderer, webUtils } = require('electron');

function subscribe(channel, callback) {
  const listener = (_event, payload) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('renbook', {
  getState: () => ipcRenderer.invoke('app:get-state'),
  updateSettings: (changes) => ipcRenderer.invoke('settings:update', changes),
  getLegal: () => ipcRenderer.invoke('legal:get'),
  queryLibrary: (options) => ipcRenderer.invoke('library:query', options),
  getBook: (id) => ipcRenderer.invoke('library:get', id),
  importBooks: (kind) => ipcRenderer.invoke('library:import', kind),
  // Glisser-déposer : le chemin d'un fichier déposé n'est lisible qu'ici.
  importDropped: (files) => ipcRenderer.invoke('library:import-paths', Array.from(files, (f) => webUtils.getPathForFile(f))),
  removeBook: (id) => ipcRenderer.invoke('library:remove', id),
  updateMetadata: (id, fields) => ipcRenderer.invoke('library:update-metadata', id, fields),
  rereadMetadata: (id) => ipcRenderer.invoke('library:reread-metadata', id),
  onLibraryChanged: (callback) => subscribe('library:changed', callback),
  relocateBook: (id) => ipcRenderer.invoke('library:relocate', id),
  openBook: (id) => ipcRenderer.invoke('player:open', id),
  silences: (bookId, index) => ipcRenderer.invoke('player:silences', bookId, index),
  savePlayback: (state) => ipcRenderer.invoke('player:save', state),
  listBookmarks: (bookId) => ipcRenderer.invoke('bookmarks:list', bookId),
  addBookmark: (bookId, data) => ipcRenderer.invoke('bookmarks:add', bookId, data),
  updateBookmark: (id, data) => ipcRenderer.invoke('bookmarks:update', id, data),
  deleteBookmark: (id) => ipcRenderer.invoke('bookmarks:delete', id),
  listHighlights: (bookId) => ipcRenderer.invoke('highlights:list', bookId),
  addHighlight: (bookId, data) => ipcRenderer.invoke('highlights:add', bookId, data),
  updateHighlight: (id, data) => ipcRenderer.invoke('highlights:update', id, data),
  deleteHighlight: (id) => ipcRenderer.invoke('highlights:delete', id),
  focusWindow: (which) => ipcRenderer.invoke('window:focus', which),
  showTextMenu: (items, where) => ipcRenderer.invoke('menu:text', items, where),
  exportNotes: (name, text) => ipcRenderer.invoke('bookmarks:export', name, text),
  openTextBook: (id) => ipcRenderer.invoke('text:open', id),
  ocrPdfData: (id) => ipcRenderer.invoke('ocr:pdf-data', id),
  ocrPage: (png) => ipcRenderer.invoke('ocr:page', png),
  ocrFinish: (id, pages) => ipcRenderer.invoke('ocr:finish', id, pages),
  setFullScreen: (on, which) => ipcRenderer.invoke('window:fullscreen', on, which),
  zoomInterface: (delta) => ipcRenderer.invoke('window:zoom', delta),
  ttsStatus: () => ipcRenderer.invoke('tts:status'),
  ttsInstallEngine: () => ipcRenderer.invoke('tts:install-engine'),
  ttsInstallVoice: (id) => ipcRenderer.invoke('tts:install-voice', id),
  ttsRemoveVoice: (id) => ipcRenderer.invoke('tts:remove-voice', id),
  ttsSample: (id) => ipcRenderer.invoke('tts:sample', id),
  ttsSpeak: (text, id) => ipcRenderer.invoke('tts:speak', text, id),
  onTtsProgress: (callback) => subscribe('tts:progress', callback),
  convertChooseAudio: (mode) => ipcRenderer.invoke('convert:choose-audio', mode),
  convertChooseCover: () => ipcRenderer.invoke('convert:choose-cover'),
  convertAudio: (job) => ipcRenderer.invoke('convert:audio', job),
  convertText: (bookId, bitrate) => ipcRenderer.invoke('convert:text', bookId, bitrate),
  convertCancel: () => ipcRenderer.invoke('convert:cancel'),
  onConvertProgress: (callback) => subscribe('convert:progress', callback),
  checkUpdates: () => ipcRenderer.invoke('updates:check'),
  installUpdate: () => ipcRenderer.invoke('updates:install'),
  skipUpdate: (version) => ipcRenderer.invoke('updates:skip', version),
  onUpdateAvailable: (callback) => subscribe('updates:available', callback),
  onUpdateProgress: (callback) => subscribe('updates:progress', callback),
  whatsNew: () => ipcRenderer.invoke('app:whats-new'),
  backupData: () => ipcRenderer.invoke('data:backup'),
  chooseRestore: () => ipcRenderer.invoke('data:restore-choose'),
  applyRestore: () => ipcRenderer.invoke('data:restore-apply'),
  onConverting: (callback) => subscribe('player:converting', callback),
  onBeforeClose: (callback) => subscribe('app:before-close', callback),
  readyToClose: () => ipcRenderer.send('app:ready-to-close'),
  onCommand: (callback) => subscribe('app:command', callback),
  takeOpenedFiles: () => ipcRenderer.invoke('app:take-opened-files'),
  onOpenFiles: (callback) => subscribe('app:open-files', callback),
  onState: (callback) => subscribe('app:state', callback)
});
