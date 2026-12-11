'use strict';

// Paramètres de l'utilisateur, enregistrés dans un fichier JSON du dossier de données de l'application.
const fs = require('node:fs');
const path = require('node:path');
const { SUPPORTED_LANGUAGES } = require('./i18n');
const { VOICES } = require('./tts');

const THEMES = ['system', 'light', 'dark'];
const JUMP_SECONDS = [10, 15, 30, 60];
const SPEED_MIN = 0.5;
const SPEED_MAX = 3;
const VOLUME_MAX = 150;
const AUTO_REWIND_SECONDS = [0, 5, 10, 15, 30];
const HIGHLIGHT_COLORS = ['yellow', 'green', 'blue', 'pink', 'orange'];
const MAX_HIGHLIGHT_NAME = 40;
// Zone du texte : part des colonnes latérales (bibliothèque + métadonnées) et hauteur du lecteur.
const TEXT_LAYOUT = { sidesMin: 0, sidesMax: 0.45, playerMin: 0.12, playerMax: 0.6 };
const LIBRARY_FILTERS = ['all', 'in-progress', 'finished', 'unread', 'audio', 'text'];
const LIBRARY_SORTS = ['title', 'author', 'series', 'added', 'last-played'];

const DEFAULTS = Object.freeze({
  language: null, // null = premier lancement : la langue est demandée à l'utilisateur
  theme: 'system',
  zoom: 0,
  volume: 100, // en pourcentage, jusqu'à 150 % (amplification)
  speed: 1, // de 0,5× à 3×, par pas de 0,05
  jumpSeconds: 30,
  checkUpdatesAtStartup: true,
  libraryFilter: 'all',
  librarySort: 'title',
  autoRewindSeconds: 10, // recul automatique après une pause de plus de 5 minutes (0 = désactivé)
  normalize: false, // normalisation du volume
  skipSilence: false, // saut des silences de plus d'une seconde
  announceChapters: false, // annoncer au lecteur d'écran chaque nouveau chapitre pendant l'écoute
  resumeLastBook: true, // rouvrir le dernier livre au démarrage (sans lancer la lecture)
  lastBookId: null,
  sleepMode: 'minutes', // dernier réglage de la minuterie (elle n'est jamais active au démarrage)
  sleepMinutes: 30,
  textZoom: 100, // taille du texte des livres texte, en pourcentage
  ttsVoice: null, // voix de lecture choisie (identifiant du catalogue), null = pas encore choisie
  skippedVersion: null, // version proposée que l'utilisateur a choisi d'ignorer
  highlightColor: 'yellow', // couleur du surligneur choisie en dernier
  highlightStyle: 'background', // couleur en fond (background) ou soulignement (underline)
  // Nom ou fonction donnés par l'utilisateur à chaque couleur (vide = nom de la couleur seul).
  highlightNames: Object.freeze({ yellow: '', green: '', blue: '', pink: '', orange: '' }),
  announceHighlights: false, // signaler au lecteur d'écran un paragraphe surligné en s'y déplaçant
  textLayout: Object.freeze({ sides: 0.42, player: 0.42 }), // taille de la zone du texte
  textDetached: false, // texte dans une fenêtre séparée
  textWindowBounds: null // position et taille de cette fenêtre { x, y, width, height, maximized }
});

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function sanitizeBounds(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const nums = ['x', 'y', 'width', 'height'].map((k) => raw[k]);
  if (!nums.every(Number.isInteger)) return null;
  const [x, y, width, height] = nums;
  if (width < 320 || height < 240 || width > 20000 || height > 20000 || Math.abs(x) > 50000 || Math.abs(y) > 50000) return null;
  return { x, y, width, height, maximized: raw.maximized === true };
}

function roundSpeed(value) {
  return Math.round(value * 20) / 20;
}

function sanitize(raw) {
  const s = { ...DEFAULTS };
  if (raw && typeof raw === 'object') {
    if (SUPPORTED_LANGUAGES.includes(raw.language)) s.language = raw.language;
    if (THEMES.includes(raw.theme)) s.theme = raw.theme;
    if (Number.isInteger(raw.zoom) && raw.zoom >= -3 && raw.zoom <= 5) s.zoom = raw.zoom;
    if (Number.isInteger(raw.volume) && raw.volume >= 0 && raw.volume <= VOLUME_MAX) s.volume = raw.volume;
    if (typeof raw.speed === 'number' && raw.speed >= SPEED_MIN && raw.speed <= SPEED_MAX) s.speed = roundSpeed(raw.speed);
    if (JUMP_SECONDS.includes(raw.jumpSeconds)) s.jumpSeconds = raw.jumpSeconds;
    if (typeof raw.checkUpdatesAtStartup === 'boolean') s.checkUpdatesAtStartup = raw.checkUpdatesAtStartup;
    if (LIBRARY_FILTERS.includes(raw.libraryFilter)) s.libraryFilter = raw.libraryFilter;
    if (LIBRARY_SORTS.includes(raw.librarySort)) s.librarySort = raw.librarySort;
    if (AUTO_REWIND_SECONDS.includes(raw.autoRewindSeconds)) s.autoRewindSeconds = raw.autoRewindSeconds;
    if (typeof raw.normalize === 'boolean') s.normalize = raw.normalize;
    if (typeof raw.skipSilence === 'boolean') s.skipSilence = raw.skipSilence;
    if (typeof raw.announceChapters === 'boolean') s.announceChapters = raw.announceChapters;
    if (typeof raw.resumeLastBook === 'boolean') s.resumeLastBook = raw.resumeLastBook;
    if (raw.skippedVersion === null || (typeof raw.skippedVersion === 'string' && /^\d+\.\d+\.\d+$/.test(raw.skippedVersion))) s.skippedVersion = raw.skippedVersion;
    if (raw.ttsVoice === null || VOICES.some((v) => v.id === raw.ttsVoice)) s.ttsVoice = raw.ttsVoice;
    if (Number.isInteger(raw.textZoom) && raw.textZoom >= 50 && raw.textZoom <= 400) s.textZoom = raw.textZoom;
    if (raw.sleepMode === 'minutes' || raw.sleepMode === 'chapter') s.sleepMode = raw.sleepMode;
    if (Number.isInteger(raw.sleepMinutes) && raw.sleepMinutes >= 1 && raw.sleepMinutes <= 600) s.sleepMinutes = raw.sleepMinutes;
    if (HIGHLIGHT_COLORS.includes(raw.highlightColor)) s.highlightColor = raw.highlightColor;
    if (['background', 'underline'].includes(raw.highlightStyle)) s.highlightStyle = raw.highlightStyle;
    if (raw.highlightNames && typeof raw.highlightNames === 'object') {
      const names = {};
      for (const color of HIGHLIGHT_COLORS) {
        const value = raw.highlightNames[color];
        names[color] = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, MAX_HIGHLIGHT_NAME) : '';
      }
      s.highlightNames = names;
    }
    if (typeof raw.announceHighlights === 'boolean') s.announceHighlights = raw.announceHighlights;
    if (raw.textLayout && typeof raw.textLayout === 'object' && typeof raw.textLayout.sides === 'number' && typeof raw.textLayout.player === 'number'
      && Number.isFinite(raw.textLayout.sides) && Number.isFinite(raw.textLayout.player)) {
      s.textLayout = {
        sides: Math.round(clamp(raw.textLayout.sides, TEXT_LAYOUT.sidesMin, TEXT_LAYOUT.sidesMax) * 1000) / 1000,
        player: Math.round(clamp(raw.textLayout.player, TEXT_LAYOUT.playerMin, TEXT_LAYOUT.playerMax) * 1000) / 1000
      };
    }
    if (typeof raw.textDetached === 'boolean') s.textDetached = raw.textDetached;
    if (raw.textWindowBounds === null) s.textWindowBounds = null;
    else if (raw.textWindowBounds !== undefined) s.textWindowBounds = sanitizeBounds(raw.textWindowBounds);
    if (raw.lastBookId === null || (Number.isInteger(raw.lastBookId) && raw.lastBookId > 0)) s.lastBookId = raw.lastBookId;
  }
  return s;
}

class SettingsStore {
  constructor(directory) {
    this.file = path.join(directory, 'settings.json');
    this.values = this.read();
  }

  read() {
    try {
      return sanitize(JSON.parse(fs.readFileSync(this.file, 'utf8')));
    } catch {
      return { ...DEFAULTS };
    }
  }

  get() {
    return { ...this.values };
  }

  update(changes) {
    this.values = sanitize({ ...this.values, ...changes });
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    // Écriture via un fichier temporaire pour ne jamais laisser un fichier à moitié écrit.
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.values, null, 2), 'utf8');
    fs.renameSync(tmp, this.file);
    return this.get();
  }
}

// Au premier lancement, reprend la langue choisie dans l'installateur (fichier écrit par installer.nsh).
function adoptInstallerLanguage(store, directory) {
  const file = path.join(directory, 'installer-language.txt');
  if (store.get().language !== null) return false;
  let language;
  try {
    language = fs.readFileSync(file, 'utf8').trim();
  } catch {
    return false;
  }
  try { fs.rmSync(file); } catch { /* sans importance */ }
  if (!SUPPORTED_LANGUAGES.includes(language)) return false;
  store.update({ language });
  return true;
}

module.exports = {
  SettingsStore, sanitize, adoptInstallerLanguage, roundSpeed,
  THEMES, HIGHLIGHT_COLORS, TEXT_LAYOUT, JUMP_SECONDS, AUTO_REWIND_SECONDS, LIBRARY_FILTERS, LIBRARY_SORTS, SPEED_MIN, SPEED_MAX, VOLUME_MAX, DEFAULTS
};
