'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { Tts, PiperProcess, download, extractZip, splitForSpeech, VOICES, MODELS, sampleUrl, modelPaths } = require('../src/main/tts');
const { writeZip } = require('./helpers');

const tempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'renbook-tts-'));
const FAKE_PIPER = path.join(__dirname, 'fake-piper.js');

test('découpage pour la voix : phrases entières, morceaux courts', () => {
  assert.deepEqual(splitForSpeech('  Bonjour.  '), ['Bonjour.']);
  const long = 'Première phrase assez longue pour remplir. '.repeat(12) + 'Fin.';
  const parts = splitForSpeech(long, 120);
  assert.ok(parts.length > 3);
  assert.ok(parts.every((p) => p.length <= 120));
  assert.equal(parts.join(' ').replace(/\s+/g, ' '), long.replace(/\s+/g, ' ').trim());
  const noStop = 'mot '.repeat(200);
  assert.ok(splitForSpeech(noStop, 100).every((p) => p.length <= 100));
  assert.deepEqual(splitForSpeech(''), []);
});

test('catalogue : voix françaises de Piper, licence, taille, voix recommandée', () => {
  const tts = new Tts({ dir: tempDir(), cacheDir: path.join(tempDir(), 'c'), platform: 'win32' });
  const catalog = tts.catalog();
  assert.equal(catalog.filter((v) => v.recommended).length, 1);
  assert.ok(catalog.every((v) => v.license && v.size > 1000000 && ['low', 'medium'].includes(v.quality)));
  assert.equal(catalog.find((v) => v.id === 'upmc-pierre').model, 'fr_FR-upmc-medium');
  assert.equal(modelPaths('fr_FR-siwis-medium').onnx, 'fr/fr_FR/siwis/medium/fr_FR-siwis-medium.onnx');
  assert.equal(sampleUrl(VOICES.find((v) => v.id === 'upmc-pierre')), 'https://rhasspy.github.io/piper-samples/samples/fr/fr_FR/upmc/medium/speaker_1.mp3');
  assert.equal(tts.available(), true);
  assert.equal(new Tts({ dir: tempDir(), cacheDir: path.join(tempDir(), 'c'), platform: 'linux' }).available(), false);
  assert.ok(Object.values(MODELS).every((m) => /^[0-9a-f]{32}$/.test(m.onnx[1])));
});

function fakeFetch(content) {
  return async () => new Response(new Blob([content]).stream(), { status: 200, headers: { 'content-length': String(content.length) } });
}

test('téléchargement : progression et empreinte vérifiée ; fichier refusé si l\'empreinte diffère', async () => {
  const dir = tempDir();
  const content = Buffer.alloc(300000, 7);
  const md5 = crypto.createHash('md5').update(content).digest('hex');
  const steps = [];
  const target = path.join(dir, 'voix.onnx');
  await download('https://exemple/voix', target, { fetchImpl: fakeFetch(content), onProgress: (p) => steps.push(p), hash: { algorithm: 'md5', value: md5 } });
  assert.equal(fs.readFileSync(target).length, content.length);
  assert.equal(steps[steps.length - 1], 1);
  const bad = path.join(dir, 'mauvais.onnx');
  await assert.rejects(download('https://exemple/voix', bad, { fetchImpl: fakeFetch(content), hash: { algorithm: 'md5', value: '0'.repeat(32) } }), /checksum/);
  assert.equal(fs.existsSync(bad), false);
  assert.equal(fs.existsSync(`${bad}.part`), false);
});

test('extraction ZIP : chemins hors du dossier ignorés', () => {
  const dir = tempDir();
  const zip = writeZip(path.join(dir, 'a.zip'), [['piper/piper.exe', 'exe'], ['piper/espeak-ng-data/fr_dict', 'dict'], ['../evasion.txt', 'non']]);
  extractZip(zip, path.join(dir, 'out'));
  assert.equal(fs.readFileSync(path.join(dir, 'out', 'piper', 'piper.exe'), 'utf8'), 'exe');
  assert.ok(fs.existsSync(path.join(dir, 'out', 'piper', 'espeak-ng-data', 'fr_dict')));
  assert.equal(fs.existsSync(path.join(dir, 'evasion.txt')), false);
});

test('processus Piper : un fichier WAV par texte, dans l\'ordre', { skip: process.platform === 'win32' && 'faux Piper : Linux uniquement' }, async () => {
  const dir = tempDir();
  const piper = new PiperProcess(FAKE_PIPER, path.join(dir, 'voix.onnx'), path.join(dir, 'wav'));
  const [a, b] = await Promise.all([piper.synthesize('Bonjour.', 0), piper.synthesize('Au revoir, et à bientôt.', 0)]);
  assert.ok(fs.statSync(a).size > 44 && fs.statSync(b).size > fs.statSync(a).size);
  piper.stop();
});

test('synthèse : voix non installée refusée, voix installée utilisée', { skip: process.platform === 'win32' && 'faux Piper : Linux uniquement' }, async () => {
  const dir = tempDir();
  const tts = new Tts({ dir, cacheDir: path.join(dir, 'cache'), platform: 'linux', executable: FAKE_PIPER });
  await assert.rejects(tts.synthesize('x', 'siwis-medium'), /voice/);
  fs.mkdirSync(path.join(dir, 'voices'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'voices', 'fr_FR-siwis-medium.onnx'), 'modèle');
  fs.writeFileSync(path.join(dir, 'voices', 'fr_FR-siwis-medium.onnx.json'), '{}');
  assert.equal(tts.catalog().find((v) => v.id === 'siwis-medium').installed, true);
  const wav = await tts.synthesize('Il était une fois.', 'siwis-medium');
  assert.ok(fs.existsSync(wav));
  assert.equal(await tts.removeVoice('siwis-medium'), true);
  assert.equal(tts.catalog().find((v) => v.id === 'siwis-medium').installed, false);
  tts.stopProcess();
});

// Sous Windows (GitHub Actions) : vrai téléchargement de Piper et d'une voix, vraie synthèse.
test('vrai Piper sous Windows : moteur, voix, extrait et synthèse', { skip: process.platform !== 'win32' && 'Windows uniquement', timeout: 600000 }, async (t) => {
  const dir = tempDir();
  const tts = new Tts({ dir, cacheDir: path.join(dir, 'cache') });
  await tts.installEngine();
  assert.equal(tts.engineInstalled(), true);
  await tts.installVoice('siwis-low');
  const sample = await tts.sample('siwis-low');
  assert.ok(fs.statSync(sample).size > 1000);
  t.diagnostic(`Fichiers du moteur : ${fs.readdirSync(path.dirname(tts.executable())).join(', ')}`);
  let wav;
  try {
    wav = await tts.synthesize('Bonjour, je suis la voix de Renbook Player. Les élèves ont été très sages.', 'siwis-low');
  } catch (error) {
    t.diagnostic(`Piper : code ${error.code}, messages : ${error.log}`);
    throw error;
  }
  const size = fs.statSync(wav).size;
  t.diagnostic(`WAV : ${size} octets`);
  assert.ok(size > 20000);
  const second = await tts.synthesize('Deuxième phrase, même processus.', 'siwis-low');
  assert.ok(fs.statSync(second).size > 10000);
  tts.stopProcess();
});
