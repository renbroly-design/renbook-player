'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { AUDIO_EXTENSIONS, TEXT_EXTENSIONS } = require('../src/main/library');

const nsh = fs.readFileSync(path.join(__dirname, '..', 'installer', 'installer.nsh'), 'utf8');

test('chaque format de livre est proposé dans « Ouvrir avec » et retiré à la désinstallation', () => {
  for (const [list, cls] of [[AUDIO_EXTENSIONS, 'RenbookPlayer.Audio'], [TEXT_EXTENSIONS, 'RenbookPlayer.Text']]) {
    for (const ext of list) {
      assert.ok(nsh.includes(`!insertmacro renbookAssociate "${ext}" "${cls}"`), `association manquante : ${ext}`);
      assert.ok(nsh.includes(`!insertmacro renbookDissociate "${ext}" "${cls}"`), `retrait manquant : ${ext}`);
    }
  }
});

test("l'installateur ne remplace jamais le programme par défaut d'un format", () => {
  // Aucune écriture de la valeur par défaut d'une extension (Software\Classes\.ext "").
  assert.doesNotMatch(nsh, /Software\\Classes\\\$\{EXT\}" ""/);
  assert.doesNotMatch(nsh, /Software\\Classes\\\.[a-z0-9]+" ""/i);
});
