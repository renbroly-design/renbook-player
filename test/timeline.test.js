'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const T = require('../src/renderer/timeline');

const folderBook = T.build([
  { duration: 100, title: '01 - Prologue' },
  { duration: 200, title: '02 - Fantine' },
  { duration: 50, title: '03 - Cosette' }
]);

const m4b = T.build([{
  duration: 300,
  title: 'Dune',
  chapters: [
    { title: 'Ouverture', start: 0, end: 60 },
    { title: 'Arrakis', start: 60, end: 200 },
    { title: 'Le désert', start: 200, end: 300 }
  ]
}]);

test('dossier de MP3 : un chapitre par fichier, durée totale', () => {
  assert.equal(folderBook.duration, 350);
  assert.deepEqual(folderBook.chapters.map((c) => [c.title, c.start, c.end]), [
    ['01 - Prologue', 0, 100], ['02 - Fantine', 100, 300], ['03 - Cosette', 300, 350]
  ]);
});

test('fichier unique : les chapitres internes sont repris', () => {
  assert.deepEqual(m4b.chapters.map((c) => c.title), ['Ouverture', 'Arrakis', 'Le désert']);
});

test('fichier unique sans chapitre : un seul chapitre couvrant tout le livre', () => {
  const single = T.build([{ duration: 42, title: 'Conte' }]);
  assert.deepEqual(single.chapters, [{ title: 'Conte', start: 0, end: 42, fileIndex: 0 }]);
});

test('position absolue vers fichier et position dans le fichier', () => {
  assert.deepEqual(T.locate(0, folderBook), { fileIndex: 0, offset: 0 });
  assert.deepEqual(T.locate(150, folderBook), { fileIndex: 1, offset: 50 });
  assert.deepEqual(T.locate(300, folderBook), { fileIndex: 2, offset: 0 });
  assert.deepEqual(T.locate(9999, folderBook), { fileIndex: 2, offset: 50 });
  assert.deepEqual(T.locate(-5, folderBook), { fileIndex: 0, offset: 0 });
});

test('chapitre en cours', () => {
  assert.equal(T.chapterAt(0, m4b), 0);
  assert.equal(T.chapterAt(59.9, m4b), 0);
  assert.equal(T.chapterAt(60, m4b), 1);
  assert.equal(T.chapterAt(299, m4b), 2);
});

test('chapitre précédent : début du chapitre en cours, puis chapitre d\'avant', () => {
  assert.deepEqual(T.previousChapterStart(130, m4b), { index: 1, start: 60 });
  assert.deepEqual(T.previousChapterStart(61, m4b), { index: 0, start: 0 });
  assert.deepEqual(T.previousChapterStart(2, m4b), { index: 0, start: 0 });
});

test('chapitre suivant, et rien après le dernier', () => {
  assert.deepEqual(T.nextChapterStart(10, m4b), { index: 1, start: 60 });
  assert.equal(T.nextChapterStart(250, m4b), null);
});

test('recul automatique seulement après une longue pause', () => {
  assert.equal(T.autoRewind(100, 60 * 1000), 100);
  assert.equal(T.autoRewind(100, 6 * 60 * 1000), 90);
  assert.equal(T.autoRewind(5, 6 * 60 * 1000), 0);
  assert.equal(T.autoRewind(100, 6 * 60 * 1000, { seconds: 0 }), 100);
});

test('affichage des durées', () => {
  assert.equal(T.clock(0), '0:00');
  assert.equal(T.clock(303), '5:03');
  assert.equal(T.clock(3903), '1:05:03');
  assert.deepEqual(T.parts(3903.4), { hours: 1, minutes: 5, seconds: 3 });
});

test('saut des silences : seulement les longs silences, avec une marge', () => {
  const silences = [[2, 2.5], [10, 14], [30, 31.2]];
  assert.equal(T.silenceSkipTarget(5, silences), null, 'pas dans un silence');
  assert.equal(T.silenceSkipTarget(2.2, silences), null, 'silence trop court');
  assert.equal(T.silenceSkipTarget(10.1, silences), null, 'début du silence gardé');
  assert.equal(T.silenceSkipTarget(10.5, silences), 13.7);
  assert.equal(T.silenceSkipTarget(13.8, silences), null, 'déjà en fin de silence');
  assert.equal(T.silenceSkipTarget(30.4, silences), 30.9);
  assert.equal(T.silenceSkipTarget(1, null), null);
});
