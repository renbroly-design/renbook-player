'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const H = require('../src/renderer/highlights');
const { Library, normalizeSpan } = require('../src/main/library');

const hl = (id, sb, so, eb, eo, color = 'yellow') => ({ id, start: { block: sb, offset: so }, end: { block: eb, offset: eo }, color });

test('un paragraphe sans surlignage reste en un seul morceau', () => {
  assert.deepEqual(H.segments('Bonjour', 0, []), [{ text: 'Bonjour', color: null, style: null, ids: [] }]);
});

test('découpe d\'un paragraphe surligné en partie', () => {
  const parts = H.segments('Il était une fois', 2, [hl(1, 2, 3, 2, 8)]);
  assert.deepEqual(parts.map((p) => [p.text, p.color]), [['Il ', null], ['était', 'yellow'], [' une fois', null]]);
});

test('surlignage sur plusieurs paragraphes', () => {
  const h = [hl(1, 1, 4, 3, 2, 'green')];
  assert.deepEqual(H.segments('abcdefgh', 1, h).map((p) => p.color), [null, 'green']);
  assert.deepEqual(H.segments('abcdefgh', 2, h).map((p) => [p.text, p.color]), [['abcdefgh', 'green']]);
  assert.deepEqual(H.segments('abcdefgh', 3, h).map((p) => [p.text, p.color]), [['ab', 'green'], ['cdefgh', null]]);
  assert.deepEqual(H.segments('abcdefgh', 4, h).map((p) => p.color), [null]);
});

test('chevauchement : le surlignage le plus récent donne la couleur', () => {
  const parts = H.segments('0123456789', 0, [hl(1, 0, 0, 0, 6, 'yellow'), hl(2, 0, 4, 0, 10, 'blue')]);
  assert.deepEqual(parts.map((p) => [p.text, p.color, p.ids]), [['0123', 'yellow', [1]], ['45', 'blue', [1, 2]], ['6789', 'blue', [2]]]);
});

test('passage qui touche un surlignage', () => {
  const h = hl(1, 2, 5, 4, 3);
  assert.equal(H.overlaps(h, { block: 3, offset: 0 }, { block: 3, offset: 10 }), true);
  assert.equal(H.overlaps(h, { block: 0, offset: 0 }, { block: 2, offset: 5 }), false);
  assert.equal(H.overlaps(h, { block: 4, offset: 3 }, { block: 5, offset: 0 }), false);
  assert.deepEqual([...H.colorsByBlock([h]).keys()], [2, 3, 4]);
});

test('début et fin remis dans l\'ordre, passage vide refusé', () => {
  assert.deepEqual(normalizeSpan({ block: 3, offset: 2 }, { block: 1, offset: 0 }), { start: { block: 1, offset: 0 }, end: { block: 3, offset: 2 } });
  assert.equal(normalizeSpan({ block: 1, offset: 2 }, { block: 1, offset: 2 }), null);
  assert.equal(normalizeSpan({ block: -1, offset: 0 }, { block: 1, offset: 2 }), null);
});

test('surlignages enregistrés pour un livre texte, supprimés avec le livre', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'renbook-hl-'));
  const file = path.join(dir, 'livre.txt');
  fs.writeFileSync(file, 'Premier paragraphe.\n\nDeuxième paragraphe.');
  const library = new Library(path.join(dir, 'db.sqlite'), { readMetadata: async () => ({}) });
  const report = await library.importPaths([file]);
  const id = report.added[0].id;
  const a = library.addHighlight(id, { start: { block: 1, offset: 0 }, end: { block: 0, offset: 3 }, color: 'pink', excerpt: '  Premier \n paragraphe ' });
  assert.deepEqual([a.start, a.end, a.excerpt], [{ block: 0, offset: 3 }, { block: 1, offset: 0 }, 'Premier paragraphe']);
  assert.equal(library.addHighlight(id, { start: { block: 0, offset: 0 }, end: { block: 0, offset: 2 }, color: 'violet' }), null);
  assert.equal(library.updateHighlight(a.id, { color: 'blue' }).color, 'blue');
  assert.equal(library.highlights(id).length, 1);
  library.remove(id);
  assert.equal(library.highlight(a.id), null);
  assert.equal(library.deleteHighlight(a.id), false);
  library.close();
});

test('style du surlignage : fond par défaut, souligné au choix', async () => {
  const parts = H.segments('0123456789', 0, [hl(1, 0, 0, 0, 4), { ...hl(2, 0, 6, 0, 8, 'blue'), style: 'underline' }]);
  assert.deepEqual(parts.filter((p) => p.color).map((p) => [p.text, p.style]), [['0123', 'background'], ['67', 'underline']]);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'renbook-hls-'));
  const file = path.join(dir, 'livre.txt');
  fs.writeFileSync(file, 'Un paragraphe.');
  const library = new Library(path.join(dir, 'db.sqlite'), { readMetadata: async () => ({}) });
  const id = (await library.importPaths([file])).added[0].id;
  const a = library.addHighlight(id, { start: { block: 0, offset: 0 }, end: { block: 0, offset: 2 }, color: 'yellow' });
  assert.equal(a.style, 'background');
  const b = library.addHighlight(id, { start: { block: 0, offset: 3 }, end: { block: 0, offset: 5 }, color: 'green', style: 'underline' });
  assert.equal(b.style, 'underline');
  assert.equal(library.addHighlight(id, { start: { block: 0, offset: 0 }, end: { block: 0, offset: 2 }, color: 'green', style: 'gras' }), null);
  assert.equal(library.updateHighlight(a.id, { style: 'underline' }).style, 'underline');
  library.close();
});
