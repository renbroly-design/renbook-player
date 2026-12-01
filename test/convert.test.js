'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const convert = require('../src/main/convert');
const media = require('../src/main/media');
const { Tts } = require('../src/main/tts');

const tempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'renbook-convert-'));
function hasFfmpeg() {
  try { execFileSync(media.toolPath('ffmpeg'), ['-version'], { stdio: 'ignore' }); return true; } catch { return false; }
}
const FFMPEG = hasFfmpeg();
const ff = (...args) => execFileSync(media.toolPath('ffmpeg'), ['-v', 'error', '-y', ...args]);

test('métadonnées FFmpeg : étiquettes, chapitres en millisecondes, caractères spéciaux échappés', () => {
  const text = convert.ffmetadata({ title: 'Dune; tome = 1', author: 'Frank Herbert', narrator: '', description: 'Ligne 1\nLigne 2' },
    [{ title: 'Ouverture #1', start: 0, end: 12.5 }, { title: 'Arrakis', start: 12.5, end: 30 }]);
  assert.match(text, /^;FFMETADATA1\n/);
  assert.match(text, /title=Dune\\; tome \\= 1/);
  assert.match(text, /artist=Frank Herbert/);
  assert.doesNotMatch(text, /composer=/);
  assert.match(text, /comment=Ligne 1 Ligne 2/);
  assert.match(text, /START=12500\nEND=30000\ntitle=Arrakis/);
  assert.match(text, /title=Ouverture \\#1/);
});

test('liste de fichiers pour FFmpeg : apostrophes échappées', () => {
  const file = path.resolve('/livres/l\'été.mp3');
  assert.equal(convert.concatList([file]), `file '${file.replace("'", "'\\''")}'\n`);
});

test('chapitres à partir des durées', () => {
  assert.deepEqual(convert.chaptersFromDurations([{ title: 'A', duration: 10 }, { title: 'B', duration: 5 }]),
    [{ title: 'A', start: 0, end: 10 }, { title: 'B', start: 10, end: 15 }]);
});

test('MP3 vers M4B : chapitres, métadonnées, couverture, progression', { skip: !FFMPEG && 'FFmpeg absent' }, async () => {
  const dir = tempDir();
  const items = [];
  for (const [n, title] of [[1, 'Prologue'], [2, 'Fantine'], [3, 'Cosette']]) {
    const file = path.join(dir, `0${n}.mp3`);
    ff('-f', 'lavfi', '-i', `sine=frequency=${300 + n * 100}:duration=${n}`, file);
    items.push({ path: file, title, duration: (await media.probe(file)).duration });
  }
  const cover = path.join(dir, 'couverture.jpg');
  ff('-f', 'lavfi', '-i', 'color=c=purple:s=300x450', '-frames:v', '1', cover);
  const output = path.join(dir, "Les Misérables d'Hugo.m4b");
  const steps = [];
  await convert.audioToM4b({
    items, meta: { title: 'Les Misérables', author: 'Victor Hugo', narrator: 'Jean Dupont', year: '1862', genre: 'Roman' },
    cover, bitrate: 64, output, workDir: path.join(dir, 'travail'), onProgress: (p) => steps.push(p)
  });
  const info = await media.probe(output);
  assert.deepEqual(info.chapters.map((c) => c.title), ['Prologue', 'Fantine', 'Cosette']);
  assert.ok(Math.abs(info.duration - 6) < 0.5, `durée ${info.duration}`);
  assert.equal(info.tags.title, 'Les Misérables');
  assert.equal(info.tags.artist, 'Victor Hugo');
  assert.equal(info.tags.composer, 'Jean Dupont');
  assert.equal(info.codec, 'aac');
  const streams = execFileSync(media.toolPath('ffprobe'), ['-v', 'error', '-show_entries', 'stream=codec_type:stream_disposition=attached_pic', '-of', 'json', output]).toString();
  assert.match(streams, /"attached_pic": 1/);
  assert.ok(steps.length > 0);
  assert.equal(fs.existsSync(path.join(dir, 'travail')), false, 'dossier de travail effacé');
});

test('annulation : aucun fichier à moitié écrit', { skip: !FFMPEG && 'FFmpeg absent' }, async () => {
  const dir = tempDir();
  const file = path.join(dir, 'long.mp3');
  ff('-f', 'lavfi', '-i', 'sine=duration=60', file);
  const controller = new AbortController();
  const output = path.join(dir, 'sortie.m4b');
  const promise = convert.audioToM4b({ items: [{ path: file, title: 'Un', duration: 60 }], meta: { title: 'X' }, bitrate: 96, output, workDir: path.join(dir, 't'), signal: controller.signal });
  setTimeout(() => controller.abort(), 50);
  await assert.rejects(promise, convert.Cancelled);
  assert.equal(fs.existsSync(output), false);
  assert.equal(fs.existsSync(`${output}.partiel.m4b`), false);
});

test('durée d\'un WAV lue dans son en-tête', () => {
  const dir = tempDir();
  const file = path.join(dir, 'a.wav');
  const data = Buffer.alloc(32000);
  const header = Buffer.alloc(44);
  header.write('RIFF', 0); header.writeUInt32LE(36 + data.length, 4); header.write('WAVE', 8); header.write('fmt ', 12);
  header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22); header.writeUInt32LE(16000, 24);
  header.writeUInt32LE(32000, 28); header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34); header.write('data', 36); header.writeUInt32LE(data.length, 40);
  fs.writeFileSync(file, Buffer.concat([header, data]));
  assert.equal(convert.wavDuration(file), 1);
});

test('livre texte vers M4B avec une voix : un chapitre par chapitre du livre', { skip: (process.platform === 'win32' || !FFMPEG) && 'faux Piper : Linux avec FFmpeg' }, async () => {
  const dir = tempDir();
  const tts = new Tts({ dir: path.join(dir, 'tts'), cacheDir: path.join(dir, 'cache'), platform: 'linux', executable: path.join(__dirname, 'fake-piper.js') });
  fs.mkdirSync(path.join(dir, 'tts', 'voices'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'tts', 'voices', 'fr_FR-siwis-medium.onnx'), 'x');
  fs.writeFileSync(path.join(dir, 'tts', 'voices', 'fr_FR-siwis-medium.onnx.json'), '{}');
  const work = path.join(dir, 'travail');
  const book = {
    blocks: [{ k: 'h', t: 'Début' }, { k: 'p', t: 'Il était une fois une princesse.' }, { k: 'h', t: 'Suite' }, { k: 'p', t: 'Le dragon dormait.' }],
    chapters: [{ title: 'Début', start: 0 }, { title: 'Suite', start: 2 }]
  };
  const output = path.join(dir, 'conte.m4b');
  const steps = [];
  await convert.textToM4b({ book, voice: tts.converter('siwis-medium', work), meta: { title: 'Petit conte', author: 'Moi' }, bitrate: 64, output, workDir: work, onProgress: (p) => steps.push(p) });
  const info = await media.probe(output);
  assert.deepEqual(info.chapters.map((c) => c.title), ['Début', 'Suite']);
  assert.equal(info.tags.title, 'Petit conte');
  assert.ok(info.duration > 1);
  assert.equal(steps[steps.length - 1], 1);
  assert.equal(fs.existsSync(work), false);
});
