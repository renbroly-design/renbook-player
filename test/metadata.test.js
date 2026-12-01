'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { execFileSync } = require('node:child_process');
const metadata = require('../src/main/metadata');
const { ZipFile } = require('../src/main/zip');
const { toolPath } = require('../src/main/media');

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'renbook-meta-'));
}

// Petit écrivain ZIP pour fabriquer de vrais EPUB et DOCX de test.
function writeZip(file, entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, content, store] of entries) {
    const data = Buffer.from(content);
    const packed = store ? data : zlib.deflateRawSync(data);
    const method = store ? 0 : 8;
    const crc = zlib.crc32(data);
    const nameBuf = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc, 14); local.writeUInt32LE(packed.length, 18); local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6);
    central.writeUInt16LE(method, 10); central.writeUInt32LE(crc, 16); central.writeUInt32LE(packed.length, 20);
    central.writeUInt32LE(data.length, 24); central.writeUInt16LE(nameBuf.length, 28); central.writeUInt32LE(offset, 42);
    locals.push(local, nameBuf, packed);
    centrals.push(central, nameBuf);
    offset += 30 + nameBuf.length + packed.length;
  }
  const centralSize = centrals.reduce((n, b) => n + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralSize, 12); end.writeUInt32LE(offset, 16);
  fs.writeFileSync(file, Buffer.concat([...locals, ...centrals, end]));
  return file;
}

function hasFfmpeg() {
  try { execFileSync(toolPath('ffmpeg'), ['-version'], { stdio: 'ignore' }); return true; } catch { return false; }
}
const FFMPEG = hasFfmpeg();
const ff = (...args) => execFileSync(toolPath('ffmpeg'), ['-v', 'error', '-y', ...args]);

function pngImage(dir) {
  const file = path.join(dir, 'image.png');
  ff('-f', 'lavfi', '-i', 'color=c=purple:s=300x450', '-frames:v', '1', file);
  return fs.readFileSync(file);
}

const info = (file, kind, extra = {}) => ({ path: file, kind, source: 'file', files: [file], fingerprint: `fp${Math.random()}`.padEnd(40, '0'), ...extra });

test('valeurs normalisées : ISBN, langue, numéro de série, description HTML', () => {
  assert.equal(metadata.isbnOf('urn:isbn:978-2-07-036024-5'), '9782070360245');
  assert.equal(metadata.isbnOf('2-07-036024-X'), '207036024X');
  assert.equal(metadata.isbnOf('12345'), '');
  assert.equal(metadata.languageOf('fr-FR'), 'fr');
  assert.equal(metadata.languageOf('fre'), 'fr');
  assert.equal(metadata.seriesNumber('2/5'), 2);
  assert.equal(metadata.seriesNumber('1,5'), 1.5);
  assert.equal(metadata.plainText('<p>Un <b>roman</b> &amp; une&nbsp;histoire.</p><p>Suite</p>'), 'Un roman & une histoire.\nSuite');
});

test('lecteur ZIP : fichiers stockés et compressés', () => {
  const file = writeZip(path.join(tempDir(), 'a.zip'), [['mimetype', 'application/epub+zip', true], ['dossier/texte.txt', 'Bonjour '.repeat(100)]]);
  const zip = ZipFile.open(file);
  assert.equal(zip.text('mimetype'), 'application/epub+zip');
  assert.equal(zip.text('DOSSIER/texte.txt'), 'Bonjour '.repeat(100));
  assert.equal(zip.read('absent'), null);
});

test('EPUB 2 : auteur, narrateur, série Calibre, ISBN, description, couverture', async () => {
  const dir = tempDir();
  const png = FFMPEG ? pngImage(dir) : Buffer.from('x');
  const opf = `<?xml version="1.0"?>
  <package xmlns="http://www.idpf.org/2007/opf" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:opf="http://www.idpf.org/2007/opf" version="2.0">
    <metadata>
      <dc:title>Les Misérables</dc:title>
      <dc:creator opf:role="aut">Victor Hugo</dc:creator>
      <dc:creator opf:role="nrt">Jean Dupont</dc:creator>
      <dc:publisher>Gallimard</dc:publisher>
      <dc:date>1862-04-03</dc:date>
      <dc:language>fr</dc:language>
      <dc:subject>Roman</dc:subject>
      <dc:description>&lt;p&gt;Jean Valjean &amp;amp; Cosette.&lt;/p&gt;</dc:description>
      <dc:identifier opf:scheme="ISBN">978-2-07-040850-4</dc:identifier>
      <meta name="calibre:series" content="Les Misérables"/>
      <meta name="calibre:series_index" content="2"/>
      <meta name="cover" content="img-cover"/>
    </metadata>
    <manifest><item id="img-cover" href="images/couv.png" media-type="image/png"/></manifest>
  </package>`;
  const file = writeZip(path.join(dir, 'livre.epub'), [
    ['mimetype', 'application/epub+zip', true],
    ['META-INF/container.xml', '<container><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'],
    ['OEBPS/content.opf', opf],
    ['OEBPS/images/couv.png', png, true]
  ]);
  const meta = await metadata.read(info(file, 'text'), { coversDir: path.join(dir, 'covers') });
  assert.equal(meta.title, 'Les Misérables');
  assert.equal(meta.author, 'Victor Hugo');
  assert.equal(meta.narrator, 'Jean Dupont');
  assert.equal(meta.series, 'Les Misérables');
  assert.equal(meta.seriesIndex, 2);
  assert.equal(meta.publisher, 'Gallimard');
  assert.equal(meta.year, '1862');
  assert.equal(meta.language, 'fr');
  assert.equal(meta.genre, 'Roman');
  assert.equal(meta.description, 'Jean Valjean & Cosette.');
  assert.equal(meta.isbn, '9782070408504');
  if (FFMPEG) assert.ok(meta.cover && fs.existsSync(meta.cover), 'couverture extraite');
});

test('EPUB 3 : collection, rôle par « refines », image de couverture', async () => {
  const dir = tempDir();
  const png = FFMPEG ? pngImage(dir) : Buffer.from('x');
  const opf = `<package version="3.0"><metadata>
      <dc:title>Dune</dc:title>
      <dc:creator id="c1">Frank Herbert</dc:creator>
      <meta refines="#c1" property="role" scheme="marc:relators">aut</meta>
      <dc:language>en-US</dc:language>
      <dc:identifier id="uid">urn:isbn:9780441013593</dc:identifier>
      <meta property="belongs-to-collection" id="col">Dune Chronicles</meta>
      <meta refines="#col" property="group-position">1</meta>
    </metadata><manifest><item id="c" href="cover.png" media-type="image/png" properties="cover-image"/></manifest></package>`;
  const file = writeZip(path.join(dir, 'dune.epub'), [
    ['META-INF/container.xml', '<rootfile full-path="content.opf"/>'],
    ['content.opf', opf],
    ['cover.png', png, true]
  ]);
  const meta = await metadata.read(info(file, 'text'), { coversDir: path.join(dir, 'covers') });
  assert.equal(meta.author, 'Frank Herbert');
  assert.equal(meta.series, 'Dune Chronicles');
  assert.equal(meta.seriesIndex, 1);
  assert.equal(meta.language, 'en');
  assert.equal(meta.isbn, '9780441013593');
  if (FFMPEG) assert.ok(meta.cover);
});

test('DOCX : titre et auteur du document', async () => {
  const dir = tempDir();
  const file = writeZip(path.join(dir, 'memoire.docx'), [['docProps/core.xml',
    '<cp:coreProperties xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Mon mémoire</dc:title><dc:creator>Renbroly</dc:creator><dcterms:created>2025-05-01T10:00:00Z</dcterms:created></cp:coreProperties>']]);
  const meta = await metadata.read(info(file, 'text'), { coversDir: dir });
  assert.equal(meta.title, 'Mon mémoire');
  assert.equal(meta.author, 'Renbroly');
  assert.equal(meta.year, '2025');
});

test('FB2 : auteur, série, couverture intégrée', async () => {
  const dir = tempDir();
  const png = FFMPEG ? pngImage(dir) : Buffer.from('x');
  const file = path.join(dir, 'conte.fb2');
  fs.writeFileSync(file, `<?xml version="1.0" encoding="utf-8"?><FictionBook xmlns:l="http://www.w3.org/1999/xlink"><description><title-info>
    <genre>sf</genre><author><first-name>Jules</first-name><last-name>Verne</last-name></author>
    <book-title>Vingt mille lieues sous les mers</book-title><annotation><p>Nemo.</p></annotation>
    <lang>fr</lang><sequence name="Voyages extraordinaires" number="6"/>
    <coverpage><image l:href="#cover.png"/></coverpage></title-info>
    <publish-info><publisher>Hetzel</publisher><year>1870</year></publish-info></description>
    <body><p>Texte</p></body><binary id="cover.png" content-type="image/png">${png.toString('base64')}</binary></FictionBook>`);
  const meta = await metadata.read(info(file, 'text'), { coversDir: path.join(dir, 'covers') });
  assert.equal(meta.title, 'Vingt mille lieues sous les mers');
  assert.equal(meta.author, 'Jules Verne');
  assert.equal(meta.series, 'Voyages extraordinaires');
  assert.equal(meta.seriesIndex, 6);
  assert.equal(meta.year, '1870');
  if (FFMPEG) assert.ok(meta.cover);
});

test('livre audio : étiquettes et couverture intégrée', { skip: !FFMPEG && 'FFmpeg absent' }, async () => {
  const dir = tempDir();
  const cover = path.join(dir, 'c.png');
  fs.writeFileSync(cover, pngImage(dir));
  const file = path.join(dir, 'livre.m4b');
  ff('-f', 'lavfi', '-i', 'sine=duration=1', '-i', cover, '-map', '0', '-map', '1', '-c:a', 'aac', '-c:v', 'png', '-disposition:v', 'attached_pic',
    '-metadata', 'title=Le Petit Prince', '-metadata', 'artist=Antoine de Saint-Exupéry', '-metadata', 'composer=Gérard Philipe',
    '-metadata', 'genre=Conte', '-metadata', 'date=1943', '-f', 'mp4', file);
  const meta = await metadata.read(info(file, 'audio'), { coversDir: path.join(dir, 'covers') });
  assert.equal(meta.title, 'Le Petit Prince');
  assert.equal(meta.author, 'Antoine de Saint-Exupéry');
  assert.equal(meta.narrator, 'Gérard Philipe');
  assert.equal(meta.genre, 'Conte');
  assert.equal(meta.year, '1943');
  assert.ok(meta.cover && fs.existsSync(meta.cover), 'couverture intégrée extraite');
});

test('dossier de MP3 : titre de l\'album et image du dossier', { skip: !FFMPEG && 'FFmpeg absent' }, async () => {
  const dir = tempDir();
  const folder = path.join(dir, 'livre');
  fs.mkdirSync(folder);
  const mp3 = path.join(folder, '01.mp3');
  ff('-f', 'lavfi', '-i', 'sine=duration=1', '-metadata', 'title=Chapitre 1', '-metadata', 'album=Le Comte de Monte-Cristo', '-metadata', 'artist=Alexandre Dumas', mp3);
  fs.writeFileSync(path.join(folder, 'cover.jpg'), pngImage(dir)); // extension trompeuse : FFmpeg lit quand même
  const meta = await metadata.read({ path: folder, kind: 'audio', source: 'folder', files: [mp3], fingerprint: 'f'.repeat(40) }, { coversDir: path.join(dir, 'covers') });
  assert.equal(meta.title, 'Le Comte de Monte-Cristo');
  assert.equal(meta.author, 'Alexandre Dumas');
  assert.ok(meta.cover);
});

test('fichier illisible : métadonnées vides, jamais d\'erreur', async () => {
  const dir = tempDir();
  const file = path.join(dir, 'casse.epub');
  fs.writeFileSync(file, 'pas un zip');
  const meta = await metadata.read(info(file, 'text'), { coversDir: dir });
  assert.equal(meta.title, '');
  assert.equal(meta.cover, null);
});
