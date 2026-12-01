'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { buildTemplate } = require('../src/main/menu');
const { loadStrings, translate, SUPPORTED_LANGUAGES } = require('../src/main/i18n');

const rendererSource = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'renderer.js'), 'utf8');

function build(language, record = {}) {
  const strings = loadStrings(language);
  const used = new Set();
  const t = (key, vars) => {
    used.add(key);
    return translate(strings, key, vars);
  };
  const actions = {
    send: (command) => { (record.sent ||= []).push(command); },
    setTheme: () => {}, zoom: () => {}, about: () => {}, quit: () => {}
  };
  return { template: buildTemplate(t, actions, { theme: 'system' }), used, strings };
}

function walk(items, visit, depth = 0) {
  for (const item of items) {
    visit(item, items, depth);
    if (item.submenu) walk(item.submenu, visit, depth + 1);
  }
}

test('chaque libellé de menu existe en français et en anglais', () => {
  for (const lang of SUPPORTED_LANGUAGES) {
    const { used, strings } = build(lang);
    for (const key of used) assert.ok(key in strings, `${lang} : clé de menu manquante ${key}`);
  }
});

test('aucune lettre d\'accès (&) en double dans un même menu', () => {
  for (const lang of SUPPORTED_LANGUAGES) {
    const { template } = build(lang);
    const check = (items, where) => {
      const letters = new Map();
      for (const item of items) {
        if (!item.label) continue;
        const match = item.label.match(/&(.)/);
        assert.ok(match, `${lang} : pas de lettre d'accès pour « ${item.label} »`);
        const letter = match[1].toLocaleLowerCase(lang);
        assert.ok(!letters.has(letter), `${lang} : lettre « ${letter} » en double dans ${where} (${letters.get(letter)} / ${item.label})`);
        letters.set(letter, item.label);
      }
      for (const item of items) if (item.submenu) check(item.submenu, item.label);
    };
    check(template, 'la barre de menus');
  }
});

test('chaque commande de menu est traitée par l\'interface', () => {
  const record = {};
  const { template } = build('fr', record);
  walk(template, (item) => { if (item.click && !item.type) item.click(); });
  const handled = new Set([...rendererSource.matchAll(/^\s+'([a-z0-9-]+)':/gm)].map((m) => m[1]));
  assert.ok(record.sent.length > 20);
  for (const command of record.sent) assert.ok(handled.has(command), `commande sans traitement : ${command}`);
});

test('aucun raccourci n\'utilise Insert ni Verr. Maj. (touches de NVDA)', () => {
  const { template } = build('fr');
  walk(template, (item) => {
    if (item.accelerator) assert.doesNotMatch(item.accelerator, /Insert|Capslock|CapsLock/i);
  });
});

test('aucun raccourci en double', () => {
  const { template } = build('fr');
  const seen = new Set();
  walk(template, (item) => {
    if (!item.accelerator) return;
    assert.ok(!seen.has(item.accelerator), `raccourci en double : ${item.accelerator}`);
    seen.add(item.accelerator);
  });
});

test('les textes du tableau des raccourcis existent dans les traductions', () => {
  const keys = new Set([...rendererSource.matchAll(/'((?:shortcut|key)\.[a-zA-Z]+)'/g)].map((m) => m[1]));
  assert.ok(keys.size > 20);
  for (const lang of SUPPORTED_LANGUAGES) {
    const strings = loadStrings(lang);
    for (const key of keys) assert.ok(key in strings, `${lang} : clé manquante ${key}`);
  }
});
