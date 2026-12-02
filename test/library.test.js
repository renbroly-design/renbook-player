'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Library, filterAndSort, titleFromName, pathKey, kindOfFile } = require('../src/main/library');

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'renbook-library-'));
}

function write(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  return file;
}

function newLibrary(dir, options) {
  return new Library(path.join(dir, 'data', 'renbook.db'), options);
}

test('titre lisible tiré du nom de fichier', () => {
  assert.equal(titleFromName('Le_Petit_Prince.mp3'), 'Le Petit Prince');
  assert.equal(titleFromName('Dune - Tome 1.m4b'), 'Dune - Tome 1');
  assert.equal(titleFromName('Mon dossier'), 'Mon dossier');
});

test('reconnaissance des formats, y compris ceux protégés par DRM', () => {
  assert.equal(kindOfFile('a.MP3'), 'audio');
  assert.equal(kindOfFile('a.m4b'), 'audio');
  assert.equal(kindOfFile('a.epub'), 'text');
  assert.equal(kindOfFile('a.pdf'), 'text');
  assert.equal(kindOfFile('a.aax'), 'drm');
  assert.equal(kindOfFile('a.exe'), null);
});

test('chemins Windows comparés sans tenir compte des majuscules', () => {
  assert.equal(pathKey('/Livres/Dune.MP3', 'win32'), pathKey('/livres/dune.mp3', 'win32'));
  assert.notEqual(pathKey('/Livres/Dune.MP3', 'linux'), pathKey('/livres/dune.mp3', 'linux'));
});

test('import d\'un fichier : un lien, jamais une copie', async () => {
  const dir = tempDir();
  const file = write(path.join(dir, 'livres', 'Le_Comte_de_Monte-Cristo.mp3'), 'audio-1');
  const lib = newLibrary(dir);
  const report = await lib.importPaths([file]);
  assert.equal(report.added.length, 1);
  const [book] = lib.all();
  assert.equal(book.title, 'Le Comte de Monte-Cristo');
  assert.equal(book.kind, 'audio');
  assert.equal(book.path, path.resolve(file));
  assert.equal(book.missing, false);
  // Rien n'a été copié dans le dossier de données.
  assert.deepEqual(fs.readdirSync(path.join(dir, 'data')).filter((f) => !f.startsWith('renbook.db')), []);
  lib.close();
});

test('anti-doublons : même chemin, ou même contenu ailleurs', async () => {
  const dir = tempDir();
  const file = write(path.join(dir, 'a', 'Livre.mp3'), 'même contenu');
  const copy = write(path.join(dir, 'b', 'Copie du livre.mp3'), 'même contenu');
  const lib = newLibrary(dir);
  await lib.importPaths([file]);
  const again = await lib.importPaths([file, copy]);
  assert.equal(again.added.length, 0);
  assert.equal(again.duplicates.length, 2);
  assert.equal(again.duplicates[0].existingTitle, 'Livre');
  assert.equal(lib.all().length, 1);
  lib.close();
});

test('dossier de MP3 : un seul livre, fichiers dans l\'ordre naturel', async () => {
  const dir = tempDir();
  const folder = path.join(dir, 'Les Misérables');
  for (const name of ['Chapitre 10.mp3', 'Chapitre 2.mp3', 'Chapitre 1.mp3', 'couverture.jpg', 'notes.txt']) {
    write(path.join(folder, name), name);
  }
  write(path.join(folder, 'CD2', 'Chapitre 11.mp3'), 'cd2');
  const lib = newLibrary(dir);
  const report = await lib.importPaths([folder]);
  assert.equal(report.added.length, 1);
  const [book] = lib.all();
  assert.equal(book.source, 'folder');
  assert.equal(book.title, 'Les Misérables');
  assert.equal(book.fileCount, 4);
  assert.deepEqual(lib.files(book.id).map((f) => path.relative(folder, f)), [
    'Chapitre 1.mp3', 'Chapitre 2.mp3', 'Chapitre 10.mp3', path.join('CD2', 'Chapitre 11.mp3')
  ]);
  lib.close();
});

test('formats protégés, non pris en charge et dossiers sans audio sont signalés', async () => {
  const dir = tempDir();
  const lib = newLibrary(dir);
  const report = await lib.importPaths([
    write(path.join(dir, 'audible.aax'), 'x'),
    write(path.join(dir, 'programme.exe'), 'x'),
    path.join(dir, 'inexistant.mp3'),
    (fs.mkdirSync(path.join(dir, 'vide')), path.join(dir, 'vide'))
  ]);
  assert.deepEqual(report.drm.map((r) => r.name), ['audible.aax']);
  assert.deepEqual(report.unsupported.map((r) => r.name), ['programme.exe', 'vide']);
  assert.deepEqual(report.errors.map((r) => r.name), ['inexistant.mp3']);
  assert.equal(lib.all().length, 0);
  lib.close();
});

test('livre introuvable : signalé, puis relocalisé en gardant le même identifiant', async () => {
  const dir = tempDir();
  const file = write(path.join(dir, 'disque1', 'Livre.m4b'), 'contenu');
  const lib = newLibrary(dir);
  const { added: [{ id }] } = await lib.importPaths([file]);
  const moved = path.join(dir, 'disque2', 'Livre.m4b');
  fs.mkdirSync(path.dirname(moved));
  fs.renameSync(file, moved);
  assert.equal(lib.get(id).missing, true);
  const result = await lib.relocate(id, moved);
  assert.equal(result.status, 'ok');
  assert.equal(lib.get(id).missing, false);
  assert.equal(lib.get(id).path, path.resolve(moved));
  assert.equal(lib.all().length, 1);
  lib.close();
});

test('relocalisation refusée vers un autre genre de livre', async () => {
  const dir = tempDir();
  const lib = newLibrary(dir);
  const { added: [{ id }] } = await lib.importPaths([write(path.join(dir, 'a.mp3'), 'a')]);
  const result = await lib.relocate(id, write(path.join(dir, 'b.epub'), 'b'));
  assert.equal(result.status, 'mismatch');
  lib.close();
});

test('réimporter un livre déplacé met à jour son lien au lieu de le refuser', async () => {
  const dir = tempDir();
  const file = write(path.join(dir, 'ancien', 'Livre.mp3'), 'contenu unique');
  const lib = newLibrary(dir);
  const { added: [{ id }] } = await lib.importPaths([file]);
  const moved = path.join(dir, 'nouveau', 'Livre.mp3');
  fs.mkdirSync(path.dirname(moved));
  fs.renameSync(file, moved);
  const report = await lib.importPaths([moved]);
  assert.deepEqual(report.relocated.map((r) => r.id), [id]);
  assert.equal(report.duplicates.length, 0);
  assert.equal(lib.get(id).path, path.resolve(moved));
  lib.close();
});

test('retirer un livre ne supprime jamais le fichier d\'origine', async () => {
  const dir = tempDir();
  const file = write(path.join(dir, 'Livre.mp3'), 'x');
  const lib = newLibrary(dir);
  const { added: [{ id }] } = await lib.importPaths([file]);
  assert.equal(lib.remove(id), true);
  assert.equal(lib.all().length, 0);
  assert.ok(fs.existsSync(file));
  lib.close();
});

test('la bibliothèque est conservée après fermeture', async () => {
  const dir = tempDir();
  const lib = newLibrary(dir);
  await lib.importPaths([write(path.join(dir, 'Livre.mp3'), 'x')]);
  lib.close();
  const reopened = newLibrary(dir);
  assert.equal(reopened.all().length, 1);
  reopened.close();
});

// --- Recherche, filtres, tri --------------------------------------------------

const BOOKS = [
  { id: 1, kind: 'audio', title: 'Dune', author: 'Frank Herbert', narrator: 'Vincent', series: 'Dune', seriesIndex: 1, addedAt: 3, lastPlayedAt: 10, progress: 0.4, finished: false },
  { id: 2, kind: 'audio', title: 'Le Messie de Dune', author: 'Frank Herbert', narrator: '', series: 'Dune', seriesIndex: 2, addedAt: 2, lastPlayedAt: null, progress: 0, finished: false },
  { id: 3, kind: 'text', title: 'Les Misérables', author: 'Victor Hugo', narrator: '', series: '', seriesIndex: null, addedAt: 1, lastPlayedAt: 20, progress: 1, finished: true },
  { id: 4, kind: 'text', title: 'Émile', author: '', narrator: '', series: '', seriesIndex: null, addedAt: 4, lastPlayedAt: null, progress: 0, finished: false }
];
const ids = (list) => list.map((b) => b.id);

test('recherche sans tenir compte des accents ni des majuscules, sur plusieurs champs', () => {
  assert.deepEqual(ids(filterAndSort(BOOKS, { search: 'miserables' })), [3]);
  assert.deepEqual(ids(filterAndSort(BOOKS, { search: 'EMILE' })), [4]);
  assert.deepEqual(ids(filterAndSort(BOOKS, { search: 'herbert messie' })), [2]);
  assert.deepEqual(ids(filterAndSort(BOOKS, { search: 'vincent' })), [1]);
});

test('filtres En cours, Terminés, Non lus, Audio, Texte', () => {
  assert.deepEqual(ids(filterAndSort(BOOKS, { filter: 'in-progress' })), [1]);
  assert.deepEqual(ids(filterAndSort(BOOKS, { filter: 'finished' })), [3]);
  assert.deepEqual(ids(filterAndSort(BOOKS, { filter: 'unread' })).sort(), [2, 4]);
  assert.deepEqual(ids(filterAndSort(BOOKS, { filter: 'audio' })).sort(), [1, 2]);
  assert.deepEqual(ids(filterAndSort(BOOKS, { filter: 'text' })).sort(), [3, 4]);
});

test('tris par titre, auteur, série, date d\'ajout, dernière écoute', () => {
  assert.deepEqual(ids(filterAndSort(BOOKS, { sort: 'title' })), [1, 4, 2, 3]);
  assert.deepEqual(ids(filterAndSort(BOOKS, { sort: 'author' })), [1, 2, 3, 4]);
  assert.deepEqual(ids(filterAndSort(BOOKS, { sort: 'series' })), [1, 2, 4, 3]);
  assert.deepEqual(ids(filterAndSort(BOOKS, { sort: 'added' })), [4, 1, 2, 3]);
  assert.deepEqual(ids(filterAndSort(BOOKS, { sort: 'last-played' })), [3, 1, 4, 2]);
});

// --- Lecture : durées, chapitres, mémoire de lecture ----------------------------

test('préparation à la lecture : chaque fichier n\'est analysé qu\'une fois', async () => {
  const dir = tempDir();
  const folder = path.join(dir, 'Livre');
  write(path.join(folder, '1.mp3'), 'a');
  write(path.join(folder, '2.mp3'), 'b');
  const lib = newLibrary(dir);
  const { added: [{ id }] } = await lib.importPaths([folder]);
  let calls = 0;
  const probe = async (file) => {
    calls++;
    return { duration: file.endsWith('1.mp3') ? 60 : 90, chapters: [], tags: { title: `Titre ${path.basename(file)}` } };
  };
  const first = await lib.prepareForPlayback(id, probe);
  assert.equal(first.book.duration, 150);
  assert.deepEqual(first.files.map((f) => [f.duration, f.title]), [[60, 'Titre 1.mp3'], [90, 'Titre 2.mp3']]);
  await lib.prepareForPlayback(id, probe);
  assert.equal(calls, 2);
  lib.close();
});

test('mémoire de lecture : position, progression, volume et vitesse gardés après fermeture', async () => {
  const dir = tempDir();
  const lib = newLibrary(dir, { now: () => 1000 });
  const { added: [{ id }] } = await lib.importPaths([write(path.join(dir, 'Livre.m4b'), 'x')]);
  await lib.prepareForPlayback(id, async () => ({ duration: 200, chapters: [], tags: {} }));
  lib.savePlayback(id, { position: 50, volume: 120, speed: 1.25 });
  lib.close();
  const reopened = newLibrary(dir);
  const book = reopened.get(id);
  assert.equal(book.position, 50);
  assert.equal(book.progress, 0.25);
  assert.equal(book.volume, 120);
  assert.equal(book.speed, 1.25);
  assert.equal(book.lastPlayedAt, 1000);
  assert.equal(book.finished, false);
  reopened.savePlayback(id, { position: 200 });
  assert.equal(reopened.get(id).finished, true);
  assert.equal(reopened.get(id).progress, 1);
  reopened.close();
});

test('une bibliothèque de l\'étape 2 est mise à jour sans perte', async () => {
  const dir = tempDir();
  const { DatabaseSync } = require('node:sqlite');
  const file = path.join(dir, 'data', 'renbook.db');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const old = new DatabaseSync(file);
  old.exec(`CREATE TABLE books (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, source TEXT NOT NULL,
    path TEXT NOT NULL, path_key TEXT NOT NULL UNIQUE, fingerprint TEXT NOT NULL, size INTEGER NOT NULL DEFAULT 0,
    title TEXT NOT NULL, author TEXT NOT NULL DEFAULT '', narrator TEXT NOT NULL DEFAULT '', series TEXT NOT NULL DEFAULT '',
    series_index REAL, isbn TEXT NOT NULL DEFAULT '', added_at INTEGER NOT NULL, last_played_at INTEGER,
    progress REAL NOT NULL DEFAULT 0, finished INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE book_files (book_id INTEGER NOT NULL REFERENCES books (id) ON DELETE CASCADE, position INTEGER NOT NULL,
    path TEXT NOT NULL, PRIMARY KEY (book_id, position));
    INSERT INTO books (kind, source, path, path_key, fingerprint, title, added_at) VALUES ('audio', 'file', '/a.mp3', '/a.mp3', 'f', 'Ancien', 1);
    PRAGMA user_version = 1;`);
  old.close();
  const lib = new Library(file);
  const [book] = lib.all();
  assert.equal(book.title, 'Ancien');
  assert.equal(book.position, 0);
  assert.equal(book.duration, null);
  lib.close();
});

// --- Métadonnées -------------------------------------------------------------------

const fakeReader = (byName) => async (info) => ({
  title: '', author: '', narrator: '', series: '', seriesIndex: null, publisher: '', year: '', language: '', genre: '', description: '', isbn: '', cover: null,
  ...(byName[path.basename(info.path)] || {})
});

test('les métadonnées lues à l\'import remplacent le nom du fichier', async () => {
  const dir = tempDir();
  const lib = newLibrary(dir, { readMetadata: fakeReader({ 'dune_vf.m4b': { title: 'Dune', author: 'Frank Herbert', series: 'Dune', seriesIndex: 1 } }) });
  const report = await lib.importPaths([write(path.join(dir, 'dune_vf.m4b'), 'x'), write(path.join(dir, 'Sans_tag.mp3'), 'y')]);
  assert.deepEqual(report.added.map((a) => a.title), ['Dune', 'Sans tag']);
  const dune = lib.all().find((b) => b.title === 'Dune');
  assert.equal(dune.author, 'Frank Herbert');
  assert.equal(dune.seriesIndex, 1);
  assert.equal(dune.metadataRead, true);
  lib.close();
});

test('anti-doublons par ISBN : même édition dans un autre fichier', async () => {
  const dir = tempDir();
  const lib = newLibrary(dir, { readMetadata: fakeReader({ 'a.epub': { title: 'Dune', isbn: '9780441013593' }, 'b.epub': { title: 'Dune (copie)', isbn: '9780441013593' } }) });
  await lib.importPaths([write(path.join(dir, 'a.epub'), 'contenu A')]);
  const report = await lib.importPaths([write(path.join(dir, 'b.epub'), 'contenu B différent')]);
  assert.equal(report.added.length, 0);
  assert.equal(report.duplicates[0].existingTitle, 'Dune');
  lib.close();
});

test('modification à la main, puis relecture depuis le fichier', async () => {
  const dir = tempDir();
  const lib = newLibrary(dir, { readMetadata: fakeReader({ 'livre.mp3': { title: 'Titre du fichier', author: 'Auteur' } }) });
  const { added: [{ id }] } = await lib.importPaths([write(path.join(dir, 'livre.mp3'), 'x')]);
  const edited = lib.updateMetadata(id, { title: 'Mon titre', narrator: 'Moi', seriesIndex: 3, inconnu: 'ignoré' });
  assert.equal(edited.title, 'Mon titre');
  assert.equal(edited.author, 'Auteur', 'les champs non envoyés sont gardés');
  assert.equal(edited.narrator, 'Moi');
  assert.equal(edited.seriesIndex, 3);
  assert.equal(edited.edited, true);
  assert.deepEqual(lib.pendingMetadata(), []);
  const reread = await lib.rereadMetadata(id);
  assert.equal(reread.title, 'Titre du fichier');
  assert.equal(reread.narrator, '');
  assert.equal(reread.edited, false);
  lib.close();
});

test('titre vide refusé : le titre précédent est gardé', async () => {
  const dir = tempDir();
  const lib = newLibrary(dir);
  const { added: [{ id }] } = await lib.importPaths([write(path.join(dir, 'Livre.mp3'), 'x')]);
  assert.equal(lib.updateMetadata(id, { title: '   ' }).title, 'Livre');
  lib.close();
});

test('livres importés sans métadonnées : à compléter en arrière-plan', async () => {
  const dir = tempDir();
  const first = newLibrary(dir);
  const { added: [{ id }] } = await first.importPaths([write(path.join(dir, 'livre.mp3'), 'x')]);
  assert.deepEqual(first.pendingMetadata(), [id]);
  first.close();
  const lib = newLibrary(dir, { readMetadata: fakeReader({ 'livre.mp3': { title: 'Vrai titre' } }) });
  await lib.rereadMetadata(id);
  assert.equal(lib.get(id).title, 'Vrai titre');
  assert.deepEqual(lib.pendingMetadata(), []);
  lib.close();
});

// --- Signets et notes ----------------------------------------------------------------

test('signets et notes : ajout, ordre du livre, modification, suppression', async () => {
  const dir = tempDir();
  let clock = 1;
  const lib = newLibrary(dir, { now: () => clock++ });
  const { added: [{ id }] } = await lib.importPaths([write(path.join(dir, 'Livre.m4b'), 'x')]);
  const late = lib.addBookmark(id, { position: 300, title: 'Chapitre 3, 5:00' });
  const early = lib.addBookmark(id, { position: 42.5, title: '  Début  ', note: '  Belle phrase.  ' });
  assert.equal(early.title, 'Début');
  assert.equal(early.note, 'Belle phrase.');
  assert.deepEqual(lib.bookmarks(id).map((b) => b.id), [early.id, late.id]);
  const changed = lib.updateBookmark(late.id, { note: 'À relire' });
  assert.equal(changed.title, 'Chapitre 3, 5:00');
  assert.equal(changed.note, 'À relire');
  assert.equal(lib.updateBookmark(late.id, { title: '   ' }).title, 'Chapitre 3, 5:00', 'titre vide refusé');
  assert.equal(lib.deleteBookmark(early.id), true);
  assert.deepEqual(lib.bookmarks(id).map((b) => b.id), [late.id]);
  assert.equal(lib.addBookmark(9999, { position: 1 }), null);
  lib.close();
});

test('retirer un livre efface aussi ses signets', async () => {
  const dir = tempDir();
  const lib = newLibrary(dir);
  const { added: [{ id }] } = await lib.importPaths([write(path.join(dir, 'Livre.m4b'), 'x')]);
  const mark = lib.addBookmark(id, { position: 1, title: 'a' });
  lib.remove(id);
  assert.equal(lib.bookmark(mark.id), null);
  lib.close();
});

test('signets conservés quand le livre est relocalisé', async () => {
  const dir = tempDir();
  const file = write(path.join(dir, 'a', 'Livre.m4b'), 'contenu');
  const lib = newLibrary(dir);
  const { added: [{ id }] } = await lib.importPaths([file]);
  lib.addBookmark(id, { position: 10, title: 'Repère' });
  const moved = path.join(dir, 'b', 'Livre.m4b');
  fs.mkdirSync(path.dirname(moved));
  fs.renameSync(file, moved);
  await lib.relocate(id, moved);
  assert.deepEqual(lib.bookmarks(id).map((b) => b.title), ['Repère']);
  lib.close();
});

test('silences d\'un fichier : analysés une seule fois, oubliés si le livre est relocalisé', async () => {
  const dir = tempDir();
  const file = write(path.join(dir, 'a', 'Livre.mp3'), 'son');
  const lib = newLibrary(dir);
  const { added: [{ id }] } = await lib.importPaths([file]);
  let calls = 0;
  const detect = async () => { calls++; return [[1, 3]]; };
  assert.deepEqual(await lib.fileSilences(id, 0, detect), [[1, 3]]);
  assert.deepEqual(await lib.fileSilences(id, 0, detect), [[1, 3]]);
  assert.equal(calls, 1);
  assert.equal(await lib.fileSilences(id, 5, detect), null);
  const moved = path.join(dir, 'b', 'Livre.mp3');
  fs.mkdirSync(path.dirname(moved));
  fs.renameSync(file, moved);
  await lib.relocate(id, moved);
  await lib.fileSilences(id, 0, detect);
  assert.equal(calls, 2);
  lib.close();
});
