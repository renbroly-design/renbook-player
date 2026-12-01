'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadStrings, translate, languageFromLocale, SUPPORTED_LANGUAGES } = require('../src/main/i18n');

test('le français et l\'anglais ont exactement les mêmes clés', () => {
  const fr = Object.keys(loadStrings('fr')).sort();
  const en = Object.keys(loadStrings('en')).sort();
  assert.deepEqual(en, fr);
});

test('aucune traduction vide', () => {
  for (const lang of SUPPORTED_LANGUAGES) {
    for (const [key, value] of Object.entries(loadStrings(lang))) {
      assert.ok(typeof value === 'string' && value.trim() !== '', `${lang}:${key} est vide`);
    }
  }
});

test('chaque clé utilisée dans l\'interface existe dans les traductions', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'index.html'), 'utf8');
  const js = [
    fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'renderer.js'), 'utf8'),
    fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'main.js'), 'utf8'),
    fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'menu.js'), 'utf8')
  ].join('\n');
  const keys = new Set([
    ...[...html.matchAll(/data-i18n="([^"]+)"/g)].map((m) => m[1]),
    ...[...js.matchAll(/\bt\('([a-zA-Z0-9.]+)'/g)].map((m) => m[1])
  ]);
  const fr = loadStrings('fr');
  for (const key of keys) assert.ok(key in fr, `clé manquante : ${key}`);
  // Clés au singulier et au pluriel (fonction tCount).
  for (const [, key] of js.matchAll(/\btCount\('([a-zA-Z0-9.]+)'/g)) {
    assert.ok(`${key}.one` in fr && `${key}.other` in fr, `formes singulier/pluriel manquantes : ${key}`);
  }
});

test('remplacement des variables', () => {
  assert.equal(translate({ k: 'Version {v}' }, 'k', { v: '1.0' }), 'Version 1.0');
  assert.equal(translate({}, 'inconnue'), 'inconnue');
});

test('langue de Windows ramenée à une langue prise en charge', () => {
  assert.equal(languageFromLocale('fr-FR'), 'fr');
  assert.equal(languageFromLocale('en-US'), 'en');
  assert.equal(languageFromLocale('de-DE'), 'en');
});
