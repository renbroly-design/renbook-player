'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { SettingsStore, sanitize, DEFAULTS } = require('../src/main/settings');

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'renbook-settings-'));
}

test('premier lancement : langue non choisie, thème « suivre Windows »', () => {
  const store = new SettingsStore(tempDir());
  assert.deepEqual(store.get(), { ...DEFAULTS });
  assert.equal(store.get().language, null);
});

test('les paramètres sont enregistrés et relus', () => {
  const dir = tempDir();
  new SettingsStore(dir).update({ language: 'en', theme: 'dark' });
  const reloaded = new SettingsStore(dir).get();
  assert.equal(reloaded.language, 'en');
  assert.equal(reloaded.theme, 'dark');
});

test('les valeurs invalides sont ignorées', () => {
  const s = sanitize({ language: 'xx', theme: 'violet', zoom: 99 });
  assert.deepEqual(s, { ...DEFAULTS });
});

test('un fichier corrompu ne bloque pas le démarrage', () => {
  const dir = tempDir();
  fs.writeFileSync(path.join(dir, 'settings.json'), '{ pas du json');
  assert.deepEqual(new SettingsStore(dir).get(), { ...DEFAULTS });
});

test('la langue choisie dans l\'installateur est reprise au premier lancement', () => {
  const { adoptInstallerLanguage } = require('../src/main/settings');
  const dir = tempDir();
  fs.writeFileSync(path.join(dir, 'installer-language.txt'), 'fr');
  const store = new SettingsStore(dir);
  assert.equal(adoptInstallerLanguage(store, dir), true);
  assert.equal(store.get().language, 'fr');
  assert.equal(fs.existsSync(path.join(dir, 'installer-language.txt')), false);
});

test('la langue de l\'installateur ne remplace pas un choix déjà fait', () => {
  const { adoptInstallerLanguage } = require('../src/main/settings');
  const dir = tempDir();
  const store = new SettingsStore(dir);
  store.update({ language: 'en' });
  fs.writeFileSync(path.join(dir, 'installer-language.txt'), 'fr');
  assert.equal(adoptInstallerLanguage(store, dir), false);
  assert.equal(store.get().language, 'en');
});

test('volume, vitesse et durée des sauts : valeurs du cahier des charges', () => {
  assert.equal(DEFAULTS.jumpSeconds, 30);
  assert.equal(DEFAULTS.volume, 100);
  assert.equal(DEFAULTS.speed, 1);
  assert.equal(sanitize({ volume: 150 }).volume, 150);
  assert.equal(sanitize({ volume: 151 }).volume, 100);
  assert.equal(sanitize({ speed: 1.249999 }).speed, 1.25);
  assert.equal(sanitize({ speed: 3.5 }).speed, 1);
  assert.equal(sanitize({ speed: 0.5 }).speed, 0.5);
  assert.equal(sanitize({ jumpSeconds: 15 }).jumpSeconds, 15);
  assert.equal(sanitize({ jumpSeconds: 20 }).jumpSeconds, 30);
});

test('recherche des mises à jour au démarrage activée par défaut et désactivable', () => {
  assert.equal(DEFAULTS.checkUpdatesAtStartup, true);
  assert.equal(sanitize({ checkUpdatesAtStartup: false }).checkUpdatesAtStartup, false);
  assert.equal(sanitize({ checkUpdatesAtStartup: 'non' }).checkUpdatesAtStartup, true);
});

test('annonce des changements de chapitre désactivée par défaut', () => {
  assert.equal(DEFAULTS.announceChapters, false);
  assert.equal(sanitize({ announceChapters: true }).announceChapters, true);
});

test('surligneur et zone du texte : valeurs contrôlées', () => {
  assert.equal(DEFAULTS.announceHighlights, false);
  assert.equal(DEFAULTS.textDetached, false);
  const s = sanitize({
    highlightColor: 'green', highlightNames: { yellow: '  Important  ', green: 7, rouge: 'x' },
    textLayout: { sides: 2, player: 0 }, textWindowBounds: { x: -1920, y: 0, width: 900, height: 700, maximized: true }
  });
  assert.equal(s.highlightColor, 'green');
  assert.deepEqual(s.highlightNames, { yellow: 'Important', green: '', blue: '', pink: '', orange: '' });
  assert.deepEqual(s.textLayout, { sides: 0.45, player: 0.12 });
  assert.deepEqual(s.textWindowBounds, { x: -1920, y: 0, width: 900, height: 700, maximized: true });
  assert.equal(sanitize({ textWindowBounds: { x: 0, y: 0, width: 10, height: 10 } }).textWindowBounds, null);
  assert.equal(sanitize({ highlightColor: 'violet' }).highlightColor, 'yellow');
});
