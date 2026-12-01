'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { OcrEngine, SCRIPT } = require('../src/main/ocr');

test('script PowerShell : moteur OCR de Windows, attente des opérations WinRT', () => {
  assert.match(SCRIPT, /Windows\.Media\.Ocr\.OcrEngine/);
  assert.match(SCRIPT, /TryCreateFromUserProfileLanguages/);
  assert.ok(SCRIPT.includes("'IAsyncOperation`1'"), 'nom générique WinRT avec accent grave');
  assert.ok(!SCRIPT.includes('${'), 'aucune substitution oubliée');
});

test('réponses découpées par marqueur, même reçues en morceaux', async () => {
  const engine = new OcrEngine('/tmp');
  const first = engine.nextAnswer();
  const second = engine.nextAnswer();
  engine.onData('Ligne un\r\nLigne d');
  engine.onData('eux\r\n<<<RENBOOK-OCR-FIN>>>\r\n\r\n<<<RENBOOK-OCR-FIN>>>\r\n');
  assert.deepEqual(await first, ['Ligne un', 'Ligne deux']);
  assert.deepEqual(await second, []);
});

test('OCR disponible seulement sous Windows', () => {
  assert.equal(OcrEngine.available('win32'), true);
  assert.equal(OcrEngine.available('linux'), false);
});

// Sous Windows (GitHub Actions) : vrai essai du moteur OCR sur une image contenant du texte.
test('reconnaissance réelle sous Windows', { skip: process.platform !== 'win32' && 'Windows uniquement' }, async (t) => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const { execFileSync } = require('node:child_process');
  const { toolPath } = require('../src/main/media');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'renbook-ocr-'));
  const image = path.join(dir, 'texte.png');
  execFileSync(toolPath('ffmpeg'), ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=white:s=1400x300',
    '-vf', "drawtext=fontfile='C\\:/Windows/Fonts/arial.ttf':text='Bonjour Renbook Player':fontsize=96:fontcolor=black:x=60:y=100",
    '-frames:v', '1', image]);
  const engine = new OcrEngine(path.join(dir, 'travail'));
  try {
    const lines = await engine.recognize(fs.readFileSync(image));
    t.diagnostic(`OCR : ${JSON.stringify(lines)}`);
    assert.match(lines.join(' '), /Bonjour/i);
  } catch (error) {
    // Serveur sans langue OCR installée : le script s'est exécuté correctement jusqu'au moteur.
    if (error.message !== 'ocr-no-language') throw error;
    t.diagnostic('Aucune langue OCR sur cette machine');
  } finally {
    engine.stop();
  }
});
