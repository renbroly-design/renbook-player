'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Library } = require('../src/main/library');
const backup = require('../src/main/backup');
const { writeZip } = require('../src/main/zip');

const tempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'renbook-sauvegarde-'));

test('sauvegarde puis restauration : bibliothèque, positions, signets, paramètres, couvertures', async () => {
  const source = tempDir();
  const book = path.join(source, 'Livre.m4b');
  fs.writeFileSync(book, 'contenu');
  const lib = new Library(path.join(source, 'renbook.db'));
  const { added: [{ id }] } = await lib.importPaths([book]);
  lib.setTextLength(id, 100);
  lib.savePlayback(id, { position: 40 });
  lib.addBookmark(id, { position: 12, title: 'Repère', note: 'Belle phrase' });
  fs.writeFileSync(path.join(source, 'settings.json'), JSON.stringify({ language: 'fr', theme: 'dark' }));
  fs.mkdirSync(path.join(source, 'cache', 'covers'), { recursive: true });
  fs.writeFileSync(path.join(source, 'cache', 'covers', `${'a'.repeat(32)}.jpg`), 'image');
  const archive = path.join(source, 'sauvegarde.renbook');
  const summary = await backup.createBackup(archive, { library: lib, userData: source, version: '1.0.0' });
  assert.deepEqual(summary, { books: 1, covers: 1 });
  lib.close();

  const target = tempDir();
  const content = backup.readBackup(archive, path.join(target, 'tmp'));
  assert.equal(content.books, 1);
  assert.equal(content.manifest.version, '1.0.0');
  await backup.applyBackup(content, target);
  const restored = new Library(path.join(target, 'renbook.db'));
  const [b] = restored.all();
  assert.equal(b.position, 40);
  assert.equal(b.progress, 0.4);
  assert.deepEqual(restored.bookmarks(b.id).map((m) => [m.title, m.note]), [['Repère', 'Belle phrase']]);
  restored.close();
  assert.equal(JSON.parse(fs.readFileSync(path.join(target, 'settings.json'), 'utf8')).theme, 'dark');
  assert.ok(fs.existsSync(path.join(target, 'cache', 'covers', `${'a'.repeat(32)}.jpg`)));
});

test('fichier qui n\'est pas une sauvegarde : refusé sans rien modifier', () => {
  const dir = tempDir();
  const notZip = path.join(dir, 'a.renbook');
  fs.writeFileSync(notZip, 'bonjour');
  assert.throws(() => backup.readBackup(notZip, path.join(dir, 't')), /invalid/);
  const other = writeZip(path.join(dir, 'b.renbook'), [{ name: 'manifest.json', data: Buffer.from('{"app":"autre"}') }]);
  assert.throws(() => backup.readBackup(other, path.join(dir, 't')), /invalid/);
  const broken = writeZip(path.join(dir, 'c.renbook'), [
    { name: 'manifest.json', data: Buffer.from('{"app":"renbook-player","format":1}') },
    { name: 'renbook.db', data: Buffer.from('pas une base') }
  ]);
  assert.throws(() => backup.readBackup(broken, path.join(dir, 't')), /invalid/);
  const future = writeZip(path.join(dir, 'd.renbook'), [{ name: 'manifest.json', data: Buffer.from('{"app":"renbook-player","format":99}') }]);
  assert.throws(() => backup.readBackup(future, path.join(dir, 't')), /newer/);
});
