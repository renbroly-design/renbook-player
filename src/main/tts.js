'use strict';

// Lecture à voix haute avec Piper (version MIT de rhasspy/piper) et ses voix françaises.
// Le moteur et les voix ne sont pas inclus dans l'installateur : ils sont téléchargés à la demande
// depuis leurs pages officielles, vérifiés (empreinte), puis utilisés hors ligne.
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { ZipFile } = require('./zip');

const PIPER = {
  version: '2023.11.14-2',
  url: 'https://github.com/rhasspy/piper/releases/download/2023.11.14-2/piper_windows_amd64.zip',
  sha256: 'f3c58906402b24f3a96d92145f58acba6d86c9b5db896d207f78dc80811efcea',
  size: 21800000, // environ, pour l'annonce avant téléchargement
  license: 'MIT',
  bundled: 'eSpeak NG (GPL v3), ONNX Runtime (MIT)'
};

const VOICE_BASE = 'https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0/';
const SAMPLE_BASE = 'https://rhasspy.github.io/piper-samples/samples/';

// Voix françaises de Piper (catalogue officiel v1.0.0) : fichiers, tailles, empreintes MD5, licences.
const MODELS = {
  'fr_FR-siwis-medium': { name: 'siwis', quality: 'medium', rate: 22050, onnx: [63201294, '20e876e8c839e9b11a26085858f2300c'], json: [4875, 'a407e7e6901feb79c2ea2a5466076cce'], license: 'CC BY 4.0' },
  'fr_FR-upmc-medium': { name: 'upmc', quality: 'medium', rate: 22050, speakers: 2, onnx: [76733615, '6837ede9408c7e1b39fa4a126af9e865'], json: [4996, '574571ae93aba72dbd159582981037da'], license: 'CC BY-SA 4.0' },
  'fr_FR-tom-medium': { name: 'tom', quality: 'medium', rate: 44100, onnx: [63511038, '5b460c2394a871e675f5c798af149412'], json: [4959, '964d58602df7adf76c2401b070f68ea2'], license: 'AGPL v3' },
  'fr_FR-mls-medium': { name: 'mls', quality: 'medium', rate: 22050, speakers: 125, onnx: [76733750, '87831389d3ae92347d91e38b0c57add9'], json: [7036, 'be41a30aab03788f5e5c4fe51620ccbe'], license: 'CC BY 4.0' },
  'fr_FR-siwis-low': { name: 'siwis', quality: 'low', rate: 16000, onnx: [28130791, 'fcb614122005d70f27e4e61e58b4bb56'], json: [4157, '5222111c6eaa632c7ea01a5a8938e5e1'], license: 'CC BY 4.0' },
  'fr_FR-gilles-low': { name: 'gilles', quality: 'low', rate: 16000, onnx: [63104526, 'f984386d1f0927597f09a3ec10b11b5d'], json: [4158, '38b1775fef8b9de50f15f63c5d8b8643'], license: 'CC0' },
  'fr_FR-mls_1840-low': { name: 'mls_1840', quality: 'low', rate: 16000, onnx: [63104526, '1873b5d95cb0aad9909d32d1747ae72b'], json: [4160, 'eb0a76447f47f9114f832b1a0da9a8b3'], license: 'CC BY 4.0' }
};

// Voix proposées à l'utilisateur. Une voix = un modèle + un locuteur (UPMC en a deux).
// gender : uniquement quand il est connu avec certitude.
const VOICES = [
  { id: 'siwis-medium', model: 'fr_FR-siwis-medium', speaker: 0, label: 'Siwis', gender: 'female', recommended: true },
  { id: 'upmc-jessica', model: 'fr_FR-upmc-medium', speaker: 0, label: 'UPMC Jessica', gender: 'female', sampleSpeaker: 0 },
  { id: 'upmc-pierre', model: 'fr_FR-upmc-medium', speaker: 1, label: 'UPMC Pierre', gender: 'male', sampleSpeaker: 1 },
  { id: 'tom-medium', model: 'fr_FR-tom-medium', speaker: 0, label: 'Tom', gender: 'male' },
  { id: 'mls-medium', model: 'fr_FR-mls-medium', speaker: 0, label: 'MLS' },
  { id: 'siwis-low', model: 'fr_FR-siwis-low', speaker: 0, label: 'Siwis', gender: 'female' },
  { id: 'gilles-low', model: 'fr_FR-gilles-low', speaker: 0, label: 'Gilles', gender: 'male' },
  { id: 'mls_1840-low', model: 'fr_FR-mls_1840-low', speaker: 0, label: 'MLS 1840' }
];

function modelPaths(key) {
  const m = MODELS[key];
  const dir = `fr/fr_FR/${m.name}/${m.quality}/`;
  return { onnx: `${dir}${key}.onnx`, json: `${dir}${key}.onnx.json` };
}

function sampleUrl(voice) {
  const m = MODELS[voice.model];
  return `${SAMPLE_BASE}fr/fr_FR/${m.name}/${m.quality}/speaker_${voice.sampleSpeaker ?? voice.speaker}.mp3`;
}

// --- Téléchargement vérifié -------------------------------------------------------------
async function download(url, target, { fetchImpl = fetch, expectedSize = 0, onProgress = () => {}, hash = null } = {}) {
  const response = await fetchImpl(url, { redirect: 'follow' });
  if (!response.ok || !response.body) throw Object.assign(new Error('download'), { status: response.status });
  const total = Number(response.headers.get('content-length')) || expectedSize;
  const digest = hash ? crypto.createHash(hash.algorithm) : null;
  await fsp.mkdir(path.dirname(target), { recursive: true });
  const tmp = `${target}.part`;
  const out = fs.createWriteStream(tmp);
  let received = 0;
  try {
    const reader = response.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.length;
      if (digest) digest.update(value);
      if (!out.write(value)) await new Promise((resolve) => out.once('drain', resolve));
      if (total) onProgress(Math.min(1, received / total));
    }
    await new Promise((resolve, reject) => out.end((error) => (error ? reject(error) : resolve())));
  } catch (error) {
    out.destroy();
    await fsp.rm(tmp, { force: true });
    throw error;
  }
  if (digest && digest.digest('hex') !== hash.value.toLowerCase()) {
    await fsp.rm(tmp, { force: true });
    throw new Error('checksum');
  }
  await fsp.rename(tmp, target);
  return target;
}

// Extraction d'une archive ZIP dans un dossier (chemins vérifiés : rien en dehors du dossier).
function extractZip(zipFile, destination) {
  const zip = ZipFile.open(zipFile);
  const root = path.resolve(destination);
  for (const name of zip.entries.keys()) {
    const target = path.resolve(root, name);
    if (!target.startsWith(root + path.sep)) continue;
    if (name.endsWith('/')) {
      fs.mkdirSync(target, { recursive: true });
      continue;
    }
    const data = zip.read(name);
    if (!data) continue;
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, data);
  }
}

// Découpage du texte en morceaux à lire : partagé avec l'interface.
const { splitForSpeech } = require('../renderer/speech');

// --- Processus Piper ------------------------------------------------------------------
// Un processus par voix, gardé ouvert : le modèle n'est chargé qu'une fois. Chaque ligne JSON
// envoyée produit un fichier WAV, dont Piper écrit le chemin sur sa sortie.
class PiperProcess {
  constructor(executable, modelFile, outputDir) {
    this.outputDir = outputDir;
    this.pending = [];
    this.buffer = '';
    fs.mkdirSync(outputDir, { recursive: true });
    this.child = spawn(executable, ['--model', modelFile, '--json-input', '--output_dir', outputDir], {
      cwd: path.dirname(executable),
      windowsHide: true
    });
    this.child.stdout.setEncoding('utf8');
    this.child.stdout.on('data', (chunk) => {
      this.buffer += chunk;
      let index;
      while ((index = this.buffer.indexOf('\n')) !== -1) {
        const line = this.buffer.slice(0, index).trim();
        this.buffer = this.buffer.slice(index + 1);
        if (!line) continue;
        const waiter = this.pending.shift();
        if (waiter) waiter.resolve(line);
      }
    });
    // Messages de Piper : gardés (fin seulement) pour expliquer un éventuel arrêt.
    this.log = '';
    this.child.stderr.setEncoding('utf8');
    this.child.stderr.on('data', (chunk) => { this.log = (this.log + chunk).slice(-4000); });
    this.child.on('error', (error) => this.fail(error));
    this.child.on('exit', (code) => this.fail(Object.assign(new Error('piper-exit'), { code, log: this.log })));
  }

  fail(error) {
    this.dead = true;
    for (const waiter of this.pending.splice(0)) waiter.reject(error);
  }

  // speaker : seulement pour une voix à plusieurs locuteurs (Piper s'arrête sinon).
  synthesize(text, speaker = null) {
    if (this.dead) return Promise.reject(new Error('piper-exit'));
    const file = path.join(this.outputDir, `${Date.now()}-${crypto.randomBytes(4).toString('hex')}.wav`);
    const request = { text, output_file: file };
    if (Number.isInteger(speaker)) request.speaker_id = speaker;
    return new Promise((resolve, reject) => {
      this.pending.push({ resolve: () => resolve(file), reject });
      this.child.stdin.write(`${JSON.stringify(request)}\n`);
    });
  }

  stop() {
    this.dead = true;
    try { this.child.stdin.end(); } catch { /* déjà fermé */ }
  }
}

class Tts {
  // dir : dossier des données (moteur et voix) ; cacheDir : fichiers WAV temporaires.
  constructor({ dir, cacheDir, fetchImpl = fetch, platform = process.platform, executable = process.env.RENBOOK_PIPER || null }) {
    this.dir = dir;
    this.cacheDir = cacheDir;
    this.fetchImpl = fetchImpl;
    this.platform = platform;
    this.executableOverride = executable;
    this.process = null;
    this.processKey = null;
    fs.rmSync(cacheDir, { recursive: true, force: true }); // WAV de la session précédente
  }

  engineDir() { return path.join(this.dir, 'piper'); }

  executable() {
    if (this.executableOverride) return this.executableOverride;
    return path.join(this.engineDir(), 'piper', this.platform === 'win32' ? 'piper.exe' : 'piper');
  }

  // Le moteur officiel n'existe que pour Windows dans cette application.
  available() {
    return Boolean(this.executableOverride) || this.platform === 'win32';
  }

  engineInstalled() {
    return fs.existsSync(this.executable());
  }

  voiceFile(model) { return path.join(this.dir, 'voices', `${model}.onnx`); }

  modelInstalled(model) {
    return fs.existsSync(this.voiceFile(model)) && fs.existsSync(`${this.voiceFile(model)}.json`);
  }

  catalog() {
    return VOICES.map((v) => {
      const m = MODELS[v.model];
      return {
        id: v.id, label: v.label, gender: v.gender || null, quality: m.quality, sampleRate: m.rate,
        size: m.onnx[0] + m.json[0], license: m.license, recommended: Boolean(v.recommended),
        installed: this.modelInstalled(v.model), model: v.model
      };
    });
  }

  status() {
    return {
      available: this.available(),
      engineInstalled: this.engineInstalled(),
      engine: { version: PIPER.version, size: PIPER.size, license: PIPER.license, bundled: PIPER.bundled },
      voices: this.catalog()
    };
  }

  async installEngine(onProgress) {
    if (this.executableOverride) return;
    const zipFile = path.join(this.dir, 'download', 'piper_windows_amd64.zip');
    await download(PIPER.url, zipFile, { fetchImpl: this.fetchImpl, expectedSize: PIPER.size, onProgress, hash: { algorithm: 'sha256', value: PIPER.sha256 } });
    await fsp.rm(this.engineDir(), { recursive: true, force: true });
    extractZip(zipFile, this.engineDir());
    await fsp.rm(zipFile, { force: true });
    if (!this.engineInstalled()) throw new Error('engine');
  }

  async installVoice(id, onProgress) {
    const voice = VOICES.find((v) => v.id === id);
    if (!voice) throw new Error('voice');
    const m = MODELS[voice.model];
    const files = modelPaths(voice.model);
    const target = this.voiceFile(voice.model);
    await download(VOICE_BASE + files.json, `${target}.json`, { fetchImpl: this.fetchImpl, expectedSize: m.json[0], hash: { algorithm: 'md5', value: m.json[1] } });
    await download(VOICE_BASE + files.onnx, target, { fetchImpl: this.fetchImpl, expectedSize: m.onnx[0], onProgress, hash: { algorithm: 'md5', value: m.onnx[1] } });
  }

  async removeVoice(id) {
    const voice = VOICES.find((v) => v.id === id);
    if (!voice) return false;
    if (this.processKey && this.processKey.startsWith(`${voice.model}|`)) this.stopProcess();
    await fsp.rm(this.voiceFile(voice.model), { force: true });
    await fsp.rm(`${this.voiceFile(voice.model)}.json`, { force: true });
    return true;
  }

  // Extrait officiel de la voix (avant de la télécharger), gardé en cache.
  async sample(id) {
    const voice = VOICES.find((v) => v.id === id);
    if (!voice) throw new Error('voice');
    const file = path.join(this.dir, 'samples', `${voice.id}.mp3`);
    if (!fs.existsSync(file)) await download(sampleUrl(voice), file, { fetchImpl: this.fetchImpl });
    return file;
  }

  stopProcess() {
    if (this.process) this.process.stop();
    this.process = null;
    this.processKey = null;
  }

  // Synthèse d'un texte avec une voix installée : renvoie le chemin du fichier WAV.
  async synthesize(text, id) {
    const voice = VOICES.find((v) => v.id === id);
    if (!voice || !this.modelInstalled(voice.model)) throw new Error('voice');
    if (!this.engineInstalled()) throw new Error('engine');
    const key = `${voice.model}|${this.executable()}`;
    if (!this.process || this.process.dead || this.processKey !== key) {
      this.stopProcess();
      this.process = new PiperProcess(this.executable(), this.voiceFile(voice.model), this.cacheDir);
      this.processKey = key;
    }
    const file = await this.process.synthesize(text, MODELS[voice.model].speakers > 1 ? voice.speaker : null);
    this.cleanCache(file);
    return file;
  }

  // Processus Piper dédié à une conversion : ses fichiers WAV restent dans son propre dossier.
  converter(id, outputDir) {
    const voice = VOICES.find((v) => v.id === id);
    if (!voice || !this.modelInstalled(voice.model)) throw new Error('voice');
    if (!this.engineInstalled()) throw new Error('engine');
    const process = new PiperProcess(this.executable(), this.voiceFile(voice.model), outputDir);
    const speaker = MODELS[voice.model].speakers > 1 ? voice.speaker : null;
    return { synthesize: (text) => process.synthesize(text, speaker), stop: () => process.stop() };
  }

  // On ne garde que les derniers fichiers produits.
  cleanCache(keep) {
    let files;
    try { files = fs.readdirSync(this.cacheDir).filter((f) => f.endsWith('.wav')).sort(); } catch { return; }
    for (const name of files.slice(0, Math.max(0, files.length - 40))) {
      const full = path.join(this.cacheDir, name);
      if (full !== keep) fs.rmSync(full, { force: true });
    }
  }
}

module.exports = { Tts, PiperProcess, download, extractZip, splitForSpeech, VOICES, MODELS, PIPER, modelPaths, sampleUrl };
