'use strict';

// Chargement des traductions. Toute chaîne affichée passe par ici.
const fs = require('node:fs');
const path = require('node:path');

const SUPPORTED_LANGUAGES = ['fr', 'en'];
const DEFAULT_LANGUAGE = 'fr';
const LOCALES_DIR = path.join(__dirname, '..', 'locales');

const cache = new Map();

function loadStrings(language) {
  const lang = SUPPORTED_LANGUAGES.includes(language) ? language : DEFAULT_LANGUAGE;
  if (!cache.has(lang)) {
    const file = path.join(LOCALES_DIR, `${lang}.json`);
    cache.set(lang, JSON.parse(fs.readFileSync(file, 'utf8')));
  }
  return cache.get(lang);
}

// Remplace les {variables} ; renvoie la clé si la traduction manque, pour la repérer facilement.
function translate(strings, key, vars = {}) {
  const text = Object.prototype.hasOwnProperty.call(strings, key) ? strings[key] : key;
  return text.replace(/\{(\w+)\}/g, (match, name) => (name in vars ? String(vars[name]) : match));
}

// Langue de Windows ramenée à une langue prise en charge.
function languageFromLocale(locale) {
  const short = String(locale || '').slice(0, 2).toLowerCase();
  return SUPPORTED_LANGUAGES.includes(short) ? short : 'en';
}

module.exports = { SUPPORTED_LANGUAGES, DEFAULT_LANGUAGE, loadStrings, translate, languageFromLocale };
