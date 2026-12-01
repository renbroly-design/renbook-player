'use strict';

// Conversion en livre audio M4B (AAC, chapitres, métadonnées, couverture) avec FFmpeg :
// - un livre audio en plusieurs MP3 (un chapitre par fichier) ;
// - un livre texte lu par une voix Piper (un chapitre par chapitre du livre).
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { spawn } = require('node:child_process');
const media = require('./media');
const { splitForSpeech } = require('../renderer/speech');

const BITRATES = [64, 96, 128];

class Cancelled extends Error {
  constructor() { super('cancelled'); }
}

// --- FFmetadata ---------------------------------------------------------------------
function escapeMeta(value) {
  return String(value ?? '').replace(/[=;#\\\n]/g, (c) => (c === '\n' ? ' ' : `\\${c}`));
}

// Métadonnées et chapitres au format FFmetadata (temps en millisecondes).
function ffmetadata(meta, chapters) {
  const lines = [';FFMETADATA1'];
  const tags = {
    title: meta.title, album: meta.title, artist: meta.author, album_artist: meta.author,
    composer: meta.narrator, date: meta.year, genre: meta.genre, comment: meta.description
  };
  for (const [key, value] of Object.entries(tags)) if (value) lines.push(`${key}=${escapeMeta(value)}`);
  for (const chapter of chapters) {
    lines.push('[CHAPTER]', 'TIMEBASE=1/1000', `START=${Math.round(chapter.start * 1000)}`, `END=${Math.round(chapter.end * 1000)}`, `title=${escapeMeta(chapter.title)}`);
  }
  return `${lines.join('\n')}\n`;
}

// Liste pour le « concat demuxer » de FFmpeg (apostrophes échappées).
function concatList(files) {
  return files.map((f) => `file '${path.resolve(f).replace(/'/g, "'\\''")}'`).join('\n') + '\n';
}

function chaptersFromDurations(items) {
  let offset = 0;
  return items.map((item) => {
    const chapter = { title: item.title, start: offset, end: offset + item.duration };
    offset += item.duration;
    return chapter;
  });
}

// Durée d'un fichier WAV produit par Piper, lue dans son en-tête.
function wavDuration(file) {
  const buffer = fs.readFileSync(file);
  let byteRate = 0;
  let pos = 12;
  while (pos + 8 <= buffer.length) {
    const id = buffer.toString('latin1', pos, pos + 4);
    const size = buffer.readUInt32LE(pos + 4);
    if (id === 'fmt ') byteRate = buffer.readUInt32LE(pos + 16);
    if (id === 'data') return byteRate ? Math.min(size, buffer.length - pos - 8) / byteRate : 0;
    pos += 8 + size + (size % 2);
  }
  return 0;
}

// FFmpeg avec progression (0 à 1 sur la durée totale) et annulation.
function runFfmpeg(args, { duration = 0, onProgress = () => {}, signal } = {}) {
  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) return reject(new Cancelled());
    const child = spawn(media.toolPath('ffmpeg'), ['-hide_banner', '-loglevel', 'error', '-y', '-progress', 'pipe:1', '-nostats', ...args], { windowsHide: true });
    const abort = () => child.kill();
    if (signal) signal.addEventListener('abort', abort, { once: true });
    let buffer = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      buffer += chunk;
      const lines = buffer.split('\n');
      buffer = lines.pop();
      for (const line of lines) {
        const match = /^out_time_us=(\d+)/.exec(line);
        if (match && duration > 0) onProgress(Math.min(1, Number(match[1]) / 1e6 / duration));
      }
    });
    child.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-4000); });
    child.on('error', reject);
    child.on('close', (code) => {
      if (signal) signal.removeEventListener('abort', abort);
      if (signal && signal.aborted) reject(new Cancelled());
      else if (code === 0) resolve();
      else reject(Object.assign(new Error('ffmpeg'), { log: stderr }));
    });
  });
}

// Assemble les morceaux audio en M4B. copy : les morceaux sont déjà en AAC (pas de réencodage).
async function writeM4b({ parts, chapters, meta, cover, bitrate, output, workDir, copy = false, onProgress, signal }) {
  const list = path.join(workDir, 'liste.txt');
  const metaFile = path.join(workDir, 'metadonnees.txt');
  await fsp.writeFile(list, concatList(parts), 'utf8');
  await fsp.writeFile(metaFile, ffmetadata(meta, chapters), 'utf8');
  const duration = chapters.length ? chapters[chapters.length - 1].end : 0;
  const args = ['-f', 'concat', '-safe', '0', '-i', list, '-i', metaFile];
  if (cover) args.push('-i', cover);
  args.push('-map', '0:a', '-map_metadata', '1', '-map_chapters', '1');
  if (cover) args.push('-map', '2:v', '-c:v', 'mjpeg', '-disposition:v:0', 'attached_pic');
  args.push(...(copy ? ['-c:a', 'copy'] : ['-c:a', 'aac', '-b:a', `${bitrate}k`]));
  const tmp = `${output}.partiel.m4b`;
  args.push('-movflags', '+faststart', '-f', 'mp4', tmp);
  try {
    await runFfmpeg(args, { duration, onProgress, signal });
    await fsp.rename(tmp, output);
  } catch (error) {
    await fsp.rm(tmp, { force: true });
    throw error;
  }
  return output;
}

// --- MP3 (ou autres fichiers audio) vers M4B ---------------------------------------
// items : [{ path, title, duration }] dans l'ordre voulu.
async function audioToM4b({ items, meta, cover, bitrate = 96, output, workDir, onProgress = () => {}, signal }) {
  if (!items.length) throw new Error('empty');
  await fsp.mkdir(workDir, { recursive: true });
  try {
    return await writeM4b({
      parts: items.map((i) => i.path),
      chapters: chaptersFromDurations(items),
      meta, cover, bitrate: BITRATES.includes(bitrate) ? bitrate : 96, output, workDir, onProgress, signal
    });
  } finally {
    await fsp.rm(workDir, { recursive: true, force: true });
  }
}

// --- Livre texte vers M4B ---------------------------------------------------------
// book : { blocks, chapters } ; voice : { synthesize(text) → chemin WAV, stop() }.
// Chaque chapitre est lu puis encodé en AAC à part (les WAV sont effacés au fur et à mesure),
// puis les chapitres sont assemblés sans réencodage.
async function textToM4b({ book, voice, meta, cover, bitrate = 96, output, workDir, onProgress = () => {}, signal }) {
  await fsp.mkdir(workDir, { recursive: true });
  const rate = BITRATES.includes(bitrate) ? bitrate : 96;
  const ranges = book.chapters.map((c, i) => ({ title: c.title, start: c.start, end: i + 1 < book.chapters.length ? book.chapters[i + 1].start : book.blocks.length }));
  const totalChars = book.blocks.reduce((n, b) => n + b.t.length, 0) || 1;
  let doneChars = 0;
  const report = (part) => onProgress(Math.min(0.97, part));
  try {
    const chapterFiles = [];
    for (const [index, range] of ranges.entries()) {
      const wavs = [];
      for (let b = range.start; b < range.end; b++) {
        for (const text of splitForSpeech(book.blocks[b].t)) {
          if (signal && signal.aborted) throw new Cancelled();
          wavs.push(await voice.synthesize(text));
        }
        doneChars += book.blocks[b].t.length;
        report((doneChars / totalChars) * 0.95);
      }
      if (!wavs.length) continue;
      const seconds = wavs.reduce((n, f) => n + wavDuration(f), 0);
      const chapterFile = path.join(workDir, `chapitre-${String(index).padStart(4, '0')}.m4a`);
      const list = path.join(workDir, 'chapitre.txt');
      await fsp.writeFile(list, concatList(wavs), 'utf8');
      await runFfmpeg(['-f', 'concat', '-safe', '0', '-i', list, '-c:a', 'aac', '-b:a', `${rate}k`, '-f', 'mp4', chapterFile], { duration: seconds, signal });
      for (const wav of wavs) await fsp.rm(wav, { force: true });
      const { duration } = await media.probe(chapterFile);
      chapterFiles.push({ path: chapterFile, title: range.title, duration: duration || seconds });
    }
    if (!chapterFiles.length) throw new Error('empty');
    await writeM4b({
      parts: chapterFiles.map((c) => c.path), chapters: chaptersFromDurations(chapterFiles),
      meta, cover, bitrate: rate, output, workDir, copy: true, signal,
      onProgress: (p) => report(0.95 + p * 0.05)
    });
    onProgress(1);
    return output;
  } finally {
    voice.stop();
    await fsp.rm(workDir, { recursive: true, force: true });
  }
}

module.exports = { audioToM4b, textToM4b, ffmetadata, concatList, wavDuration, chaptersFromDurations, Cancelled, BITRATES };
