'use strict';

// Seul pont entre l'interface et le système : une liste fermée de fonctions.
const { contextBridge, ipcRenderer } = require('electron');

function subscribe(channel, callback) {
  const listener = (_event, payload) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('renbook', {
  getState: () => ipcRenderer.invoke('app:get-state'),
  updateSettings: (changes) => ipcRenderer.invoke('settings:update', changes),
  getLegal: () => ipcRenderer.invoke('legal:get'),
  onCommand: (callback) => subscribe('app:command', callback),
  onState: (callback) => subscribe('app:state', callback)
});
