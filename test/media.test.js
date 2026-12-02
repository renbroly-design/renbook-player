'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { parseProbe, probe, playableFile, needsConversion, mimeType, toolPath, detectSilences, parseSilences } = require('../src/main/media');

test('lecture des informations renvoyées par ffprobe', () => {
  const info = parseProbe({
    format: { duration: '125.5', tags: { TITLE: 'Dune', ARTIST: 'Frank Herbert' } },
    streams: [{ codec_name: 'aac' }],
    chapters: [
      { start_time: '0', end_time: '60', tags: { title: 'Ouverture' } },
      { start_time: '60', end_time: '125.5', tags: { title: 'Arrakis' } }
    ]
  });
  assert.equal(info.duration, 125.5);
  assert.equal(info.tags.title, 'Dune');
  assert.equal(info.tags.artist, 'Frank Herbert');
  assert.deepEqual(info.chapters.map((c) => c.title), ['Ouverture', 'Arrakis']);
});

test('formats lus directement ou convertis', () => {
  assert.equal(needsConversion('a.MP3'), false);
  assert.equal(needsConversion('a.m4b'), false);
  assert.equal(needsConversion('a.wma'), true);
  assert.equal(needsConversion('a.ac3'), true);
  assert.equal(mimeType('a.m4b'), 'audio/mp4');
});

function hasFfmpeg() {
  try { execFileSync(toolPath('ffmpeg'), ['-version'], { stdio: 'ignore' }); execFileSync(toolPath('ffprobe'), ['-version'], { stdio: 'ignore' }); return true; } catch { return false; }
}

test('vrai fichier M4B avec chapitres, et conversion d\'un format non lu', { skip: !hasFfmpeg() && 'FFmpeg absent' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'renbook-media-'));
  const meta = path.join(dir, 'chapitres.txt');
  fs.writeFileSync(meta, ';FFMETADATA1\ntitle=Essai\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=0\nEND=1000\ntitle=Un\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=1000\nEND=2000\ntitle=Deux\n');
  const m4b = path.join(dir, 'livre.m4b');
  execFileSync(toolPath('ffmpeg'), ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-i', meta, '-map_metadata', '1', '-map_chapters', '1', '-c:a', 'aac', '-f', 'mp4', m4b]);
  const info = await probe(m4b);
  assert.ok(Math.abs(info.duration - 2) < 0.1);
  assert.deepEqual(info.chapters.map((c) => c.title), ['Un', 'Deux']);
  assert.equal(info.tags.title, 'Essai');

  const aiff = path.join(dir, 'livre.aiff');
  execFileSync(toolPath('ffmpeg'), ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', aiff]);
  const steps = [];
  const out = await playableFile(aiff, path.join(dir, 'cache'), 1, (p) => steps.push(p));
  assert.ok(out.endsWith('.m4a') && fs.existsSync(out));
  assert.equal(await playableFile(aiff, path.join(dir, 'cache'), 1), out, 'la conversion est réutilisée');
});

test('silences lus dans le journal de FFmpeg', () => {
  const log = '[silencedetect @ 0x1] silence_start: -0.002\n[silencedetect @ 0x1] silence_end: 1.5 | silence_duration: 1.5\nautre\n[silencedetect @ 0x1] silence_start: 4.25\n[silencedetect @ 0x1] silence_end: 6 | silence_duration: 1.75\n[silencedetect @ 0x1] silence_start: 9';
  assert.deepEqual(parseSilences(log), [[0, 1.5], [4.25, 6]]);
});

test('vrais silences détectés dans un fichier audio', { skip: !hasFfmpeg() && 'FFmpeg absent' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'renbook-silence-'));
  const file = path.join(dir, 'pause.mp3');
  // 2 s de son, 3 s de silence, 2 s de son.
  execFileSync(toolPath('ffmpeg'), ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=mono',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-filter_complex', '[1]atrim=duration=3[s];[0][s][2]concat=n=3:v=0:a=1', file]);
  const silences = await detectSilences(file);
  assert.equal(silences.length, 1);
  assert.ok(Math.abs(silences[0][0] - 2) < 0.2 && Math.abs(silences[0][1] - 5) < 0.2, JSON.stringify(silences));
});
