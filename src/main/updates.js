'use strict';

// Mises à jour : dernière version publiée sur GitHub Releases, téléchargement de l'installateur,
// vérification de son empreinte SHA-256 (fichier SHA256SUMS.txt de la version), puis installation.
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const fs = require('node:fs');
const { download } = require('./tts');

const REPOSITORY = 'renbroly-design/renbook-player';
const LATEST_URL = `https://api.github.com/repos/${REPOSITORY}/releases/latest`;
const RELEASES_PAGE = `https://github.com/${REPOSITORY}/releases/latest`;

// « v1.2.3 » ou « 1.2.3 » → [1, 2, 3] ; null si ce n'est pas un numéro de version.
function parseVersion(text) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(String(text || '').trim());
  return match ? match.slice(1).map(Number) : null;
}

function isNewer(candidate, current) {
  const a = parseVersion(candidate);
  const b = parseVersion(current);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] > b[i];
  }
  return false;
}

// Ligne « empreinte  nom » du fichier SHA256SUMS.txt pour un fichier donné.
function checksumFor(sums, fileName) {
  for (const line of String(sums).split(/\r?\n/)) {
    const match = /^([0-9a-f]{64})\s+\*?(.+)$/i.exec(line.trim());
    if (match && match[2].trim() === fileName) return match[1].toLowerCase();
  }
  return null;
}

async function fetchJson(fetchImpl, url) {
  const response = await fetchImpl(url, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Renbook-Player' } });
  if (!response.ok) throw Object.assign(new Error('http'), { status: response.status });
  return response.json();
}

// Dernière version publiée. Renvoie { available: false } si l'on est à jour.
async function checkLatest({ currentVersion, fetchImpl = fetch }) {
  const release = await fetchJson(fetchImpl, LATEST_URL);
  const version = String(release.tag_name || '').replace(/^v/, '');
  if (!isNewer(version, currentVersion)) return { available: false, version, current: currentVersion };
  const assets = release.assets || [];
  const installer = assets.find((a) => /^Renbook-Player-Setup-.*\.exe$/i.test(a.name));
  const sums = assets.find((a) => a.name === 'SHA256SUMS.txt');
  return {
    available: true,
    version,
    current: currentVersion,
    notes: String(release.body || '').slice(0, 8000),
    page: release.html_url || RELEASES_PAGE,
    installer: installer ? { name: installer.name, url: installer.browser_download_url, size: installer.size } : null,
    sums: sums ? sums.browser_download_url : null
  };
}

// Télécharge l'installateur et vérifie son empreinte. Renvoie le chemin du fichier prêt à lancer.
async function downloadInstaller(update, { dir, fetchImpl = fetch, onProgress = () => {} }) {
  if (!update.installer || !update.sums) throw new Error('assets');
  const response = await fetchImpl(update.sums, { headers: { 'User-Agent': 'Renbook-Player' } });
  if (!response.ok) throw new Error('http');
  const expected = checksumFor(await response.text(), update.installer.name);
  if (!expected) throw new Error('checksum');
  await fsp.mkdir(dir, { recursive: true });
  const target = path.join(dir, update.installer.name);
  await download(update.installer.url, target, {
    fetchImpl, expectedSize: update.installer.size, onProgress, hash: { algorithm: 'sha256', value: expected }
  });
  return target;
}

// Empreinte d'un fichier (pour fabriquer SHA256SUMS.txt et pour les tests).
function sha256File(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

module.exports = { checkLatest, downloadInstaller, isNewer, parseVersion, checksumFor, sha256File, REPOSITORY, RELEASES_PAGE };
