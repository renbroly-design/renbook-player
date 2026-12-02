'use strict';

// Analyse et conversion des fichiers audio avec FFmpeg (version LGPL, livrée avec l'application).
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFile, spawn } = require('node:child_process');

// Formats lus directement par le moteur audio d'Electron. Les autres (WMA, AC3, AMR, AIFF…)
// sont convertis une fois en AAC dans le cache, puis lus normalement.
const NATIVE_EXTENSIONS = ['.mp3', '.m4a', '.m4b', '.aac', '.mp4', '.ogg', '.oga', '.opus', '.flac', '.wav', '.webm'];

const MIME_TYPES = {
  '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.m4b': 'audio/mp4', '.mp4': 'audio/mp4', '.aac': 'audio/aac',
  '.ogg': 'audio/ogg', '.oga': 'audio/ogg', '.opus': 'audio/ogg', '.flac': 'audio/flac', '.wav': 'audio/wav',
  '.webm': 'audio/webm'
};

function mimeType(file) {
  return MIME_TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream';
}

function needsConversion(file) {
  return !NATIVE_EXTENSIONS.includes(path.extname(file).toLowerCase());
}

// Emplacement de ffmpeg/ffprobe : variable d'environnement (tests), dossier de l'application installée,
// dossier vendor/ffmpeg en développement, sinon le PATH.
function toolPath(name, { resourcesPath = process.resourcesPath, platform = process.platform } = {}) {
  const exe = platform === 'win32' ? `${name}.exe` : name;
  const candidates = [
    process.env.RENBOOK_FFMPEG_DIR && path.join(process.env.RENBOOK_FFMPEG_DIR, exe),
    resourcesPath && path.join(resourcesPath, 'ffmpeg', exe),
    path.join(__dirname, '..', '..', 'vendor', 'ffmpeg', exe)
  ].filter(Boolean);
  return candidates.find((c) => fs.existsSync(c)) || exe;
}

function run(tool, args, options = {}) {
  return new Promise((resolve, reject) => {
    execFile(toolPath(tool), args, { maxBuffer: 32 * 1024 * 1024, windowsHide: true, ...options }, (error, stdout, stderr) => {
      if (error) reject(Object.assign(error, { stderr }));
      else resolve(stdout);
    });
  });
}

function lowerKeys(object) {
  return Object.fromEntries(Object.entries(object || {}).map(([k, v]) => [k.toLowerCase(), v]));
}

// Durée, chapitres et étiquettes d'un fichier audio.
async function probe(file) {
  const out = await run('ffprobe', [
    '-v', 'error', '-print_format', 'json',
    '-show_format', '-show_chapters', '-show_streams', '-select_streams', 'a:0',
    file
  ]);
  return parseProbe(JSON.parse(out));
}

function parseProbe(data) {
  const format = data.format || {};
  const stream = (data.streams || [])[0] || {};
  const duration = Number(format.duration) || Number(stream.duration) || 0;
  const chapters = (data.chapters || []).map((c, index) => ({
    title: lowerKeys(c.tags).title || '',
    start: Number(c.start_time) || 0,
    end: Number(c.end_time) || 0,
    index
  })).filter((c) => c.end > c.start);
  return {
    duration,
    chapters,
    codec: stream.codec_name || '',
    tags: { ...lowerKeys(stream.tags), ...lowerKeys(format.tags) }
  };
}

// Conversion en AAC (encodeur intégré à FFmpeg, toujours disponible). onProgress reçoit une valeur de 0 à 1.
function convertToAac(input, output, duration, onProgress = () => {}) {
  return new Promise((resolve, reject) => {
    const tmp = `${output}.part.m4a`;
    const child = spawn(toolPath('ffmpeg'), [
      '-hide_banner', '-loglevel', 'error', '-y', '-i', input,
      '-vn', '-map', '0:a:0', '-c:a', 'aac', '-b:a', '128k', '-progress', 'pipe:1', '-nostats', tmp
    ], { windowsHide: true });
    let buffer = '';
    child.stdout.on('data', (chunk) => {
      buffer += chunk;
      const lines = buffer.split('\n');
      buffer = lines.pop();
      for (const line of lines) {
        const match = line.match(/^out_time_us=(\d+)/);
        if (match && duration > 0) onProgress(Math.min(1, Number(match[1]) / 1e6 / duration));
      }
    });
    let stderr = '';
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) {
        fs.renameSync(tmp, output);
        resolve(output);
      } else {
        fs.rmSync(tmp, { force: true });
        reject(new Error(stderr || `ffmpeg ${code}`));
      }
    });
  });
}

// Silences d'un fichier audio (pour les sauter pendant la lecture) : [[début, fin], …] en secondes.
// noise : niveau en dessous duquel on considère qu'il y a silence ; min : durée minimale.
function detectSilences(file, { noise = -40, min = 1 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(toolPath('ffmpeg'), [
      '-hide_banner', '-nostats', '-loglevel', 'info', '-i', file,
      '-vn', '-af', `silencedetect=noise=${noise}dB:d=${min}`, '-f', 'null', '-'
    ], { windowsHide: true });
    let log = '';
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => { log += chunk; });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code !== 0) return reject(new Error('ffmpeg'));
      resolve(parseSilences(log));
    });
  });
}

function parseSilences(log) {
  const silences = [];
  let start = null;
  for (const line of String(log).split(/\r?\n/)) {
    const begin = /silence_start:\s*(-?[\d.]+)/.exec(line);
    if (begin) start = Math.max(0, Number(begin[1]));
    const end = /silence_end:\s*([\d.]+)/.exec(line);
    if (end && start !== null) {
      silences.push([Math.round(start * 1000) / 1000, Math.round(Number(end[1]) * 1000) / 1000]);
      start = null;
    }
  }
  return silences;
}

// Fichier lisible pour un fichier d'origine : lui-même, ou sa conversion en cache (réutilisée ensuite).
async function playableFile(file, cacheDir, duration, onProgress) {
  if (!needsConversion(file)) return file;
  const stat = await fsp.stat(file);
  const key = crypto.createHash('sha256').update(`${path.resolve(file)}|${stat.size}|${stat.mtimeMs}`).digest('hex').slice(0, 32);
  const output = path.join(cacheDir, `${key}.m4a`);
  if (fs.existsSync(output)) return output;
  await fsp.mkdir(cacheDir, { recursive: true });
  return convertToAac(file, output, duration, onProgress);
}

module.exports = { probe, parseProbe, playableFile, needsConversion, mimeType, toolPath, detectSilences, parseSilences, NATIVE_EXTENSIONS };
