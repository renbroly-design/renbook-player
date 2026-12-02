'use strict';

// Sauvegarde et restauration des données de Renbook Player dans un seul fichier (archive ZIP) :
// bibliothèque (positions, signets, notes, métadonnées), paramètres et couvertures.
// Ni les livres eux-mêmes (simples liens), ni les voix, ni les caches ne sont copiés.
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { ZipFile, writeZip } = require('./zip');

const FORMAT = 1;
const APP_ID = 'renbook-player';
const COVER_NAME = /^[0-9a-z]{8,64}\.jpg$/i;

function coversDir(userData) {
  return path.join(userData, 'cache', 'covers');
}

async function createBackup(target, { library, userData, version }) {
  const tmp = path.join(path.dirname(target), `.renbook-sauvegarde-${process.pid}-${Date.now()}.db`);
  try {
    // Copie cohérente de la base, même pendant son utilisation.
    library.db.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`);
    const entries = [
      { name: 'manifest.json', data: Buffer.from(JSON.stringify({ app: APP_ID, format: FORMAT, version, created: new Date().toISOString() }, null, 2)) },
      { name: 'renbook.db', data: await fsp.readFile(tmp) }
    ];
    try { entries.push({ name: 'settings.json', data: await fsp.readFile(path.join(userData, 'settings.json')) }); } catch { /* pas encore de paramètres */ }
    let covers = [];
    try { covers = (await fsp.readdir(coversDir(userData))).filter((n) => COVER_NAME.test(n)); } catch { /* aucune couverture */ }
    for (const name of covers) entries.push({ name: `covers/${name}`, data: await fsp.readFile(path.join(coversDir(userData), name)) });
    writeZip(target, entries);
    return { books: library.all().length, covers: covers.length };
  } finally {
    await fsp.rm(tmp, { force: true });
  }
}

// Vérifie une sauvegarde sans rien modifier. Renvoie son contenu prêt à restaurer.
function readBackup(file, tmpDir) {
  let zip;
  try { zip = ZipFile.open(file); } catch { throw new Error('invalid'); }
  let manifest;
  try { manifest = JSON.parse(zip.text('manifest.json')); } catch { throw new Error('invalid'); }
  if (!manifest || manifest.app !== APP_ID) throw new Error('invalid');
  if (manifest.format > FORMAT) throw new Error('newer');
  const db = zip.read('renbook.db');
  if (!db) throw new Error('invalid');
  // La base doit s'ouvrir et contenir la bibliothèque.
  fs.mkdirSync(tmpDir, { recursive: true });
  const probe = path.join(tmpDir, `verification-${process.pid}-${Date.now()}.db`);
  fs.writeFileSync(probe, db);
  let books;
  let check = null;
  try {
    check = new DatabaseSync(probe, { readOnly: true });
    books = check.prepare('SELECT COUNT(*) AS n FROM books').get().n;
  } catch {
    throw new Error('invalid');
  } finally {
    // Toujours fermer la base avant de l'effacer (Windows refuse d'effacer un fichier ouvert).
    try { if (check) check.close(); } catch { /* déjà fermée */ }
    try { fs.rmSync(probe, { force: true, maxRetries: 3 }); } catch { /* fichier temporaire, sans importance */ }
  }
  const covers = [...zip.entries.keys()].filter((n) => n.startsWith('covers/') && COVER_NAME.test(n.slice(7)));
  return { manifest, books, db, settings: zip.read('settings.json'), covers: covers.map((n) => ({ name: n.slice(7), data: zip.read(n) })) };
}

// Remplace les données actuelles (la bibliothèque doit être fermée avant).
async function applyBackup(content, userData) {
  const dbFile = path.join(userData, 'renbook.db');
  for (const suffix of ['-wal', '-shm']) await fsp.rm(dbFile + suffix, { force: true });
  await fsp.writeFile(`${dbFile}.restauration`, content.db);
  await fsp.rename(`${dbFile}.restauration`, dbFile);
  if (content.settings) await fsp.writeFile(path.join(userData, 'settings.json'), content.settings);
  await fsp.mkdir(coversDir(userData), { recursive: true });
  for (const cover of content.covers) await fsp.writeFile(path.join(coversDir(userData), cover.name), cover.data);
}

module.exports = { createBackup, readBackup, applyBackup, FORMAT };
