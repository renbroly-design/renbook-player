'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const textbook = require('../src/main/textbook');
const { palmdocDecompress } = require('../src/main/mobi');
const metadata = require('../src/main/metadata');
const { writeZip, writePdf, writeMobi } = require('./helpers');

const tempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'renbook-text-'));
const kinds = (book) => book.blocks.map((b) => `${b.k}:${b.t}`);
const titles = (book) => book.chapters.map((c) => `${c.title}@${c.start}`);

test('HTML : titres, paragraphes, entités, scripts ignorés', () => {
  const blocks = textbook.htmlToBlocks(`<h1>Chapitre <em>1</em></h1><p>L&rsquo;histoire&nbsp;commence.</p>
    <script>alert(1)</script><div>Deuxième<br>ligne</div><p>   </p><ul><li>Un</li><li>Deux</li></ul>`);
  assert.deepEqual(blocks.map((b) => `${b.k}:${b.t}`), ['h:Chapitre 1', 'p:L’histoire commence.', 'p:Deuxième', 'p:ligne', 'p:Un', 'p:Deux']);
});

test('TXT : encodage Windows ancien, paragraphes et titres de chapitres', async () => {
  const dir = tempDir();
  const file = path.join(dir, 'conte.txt');
  fs.writeFileSync(file, Buffer.from('Chapitre premier\r\n\r\nIl était une fois\r\nune princesse.\r\n\r\nChapitre deux\r\n\r\nFin.', 'latin1'));
  const book = await textbook.extract(file, { title: 'Conte' });
  assert.deepEqual(kinds(book), ['h:Chapitre premier', 'p:Il était une fois une princesse.', 'h:Chapitre deux', 'p:Fin.']);
  assert.deepEqual(titles(book), ['Chapitre premier@0', 'Chapitre deux@2']);
});

test('TXT sans ligne vide : un paragraphe par ligne ; livre sans titre : un chapitre', async () => {
  const dir = tempDir();
  const file = path.join(dir, 'notes.txt');
  fs.writeFileSync(file, 'Première ligne.\nDeuxième ligne.');
  const book = await textbook.extract(file, { title: 'Notes' });
  assert.equal(book.blocks.length, 2);
  assert.deepEqual(titles(book), ['Notes@0']);
});

test('Markdown : titres et mise en forme retirée', () => {
  const blocks = textbook.textToBlocks('# Titre\n\nUn **texte** avec un [lien](http://x) et `code`.', { markdown: true });
  assert.deepEqual(blocks.map((b) => `${b.k}:${b.t}`), ['h:Titre', 'p:Un texte avec un lien et code.']);
});

test('RTF : accents, Unicode, groupes ignorés', () => {
  const text = textbook.rtfToText("{\\rtf1\\ansi{\\fonttbl{\\f0 Arial;}}{\\*\\generator Word;}Caf\\'e9 cr\\u232?me\\par Ligne 2}");
  assert.deepEqual(textbook.textToBlocks(text).map((b) => b.t), ['Café crème', 'Ligne 2']);
});

test('DOCX et ODT : styles de titre', async () => {
  const dir = tempDir();
  const docx = writeZip(path.join(dir, 'a.docx'), [['word/document.xml',
    '<w:document><w:body><w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Partie 1</w:t></w:r></w:p>'
    + '<w:p><w:r><w:t xml:space="preserve">Du texte </w:t></w:r><w:r><w:t>en deux morceaux.</w:t></w:r></w:p></w:body></w:document>']]);
  assert.deepEqual(kinds(await textbook.extract(docx)), ['h:Partie 1', 'p:Du texte en deux morceaux.']);
  const odt = writeZip(path.join(dir, 'a.odt'), [['content.xml',
    '<office:document-content><office:body><office:text><text:h text:outline-level="1">Titre</text:h><text:p>Texte<text:s/>libre.</text:p></office:text></office:body></office:document-content>']]);
  assert.deepEqual(kinds(await textbook.extract(odt)), ['h:Titre', 'p:Texte libre.']);
});

test('FB2 : sections, titres, notes ignorées', async () => {
  const dir = tempDir();
  const file = path.join(dir, 'a.fb2');
  fs.writeFileSync(file, '<FictionBook><body><section><title><p>Chapitre I</p></title><p>Le Nautilus.</p></section></body><body name="notes"><p>Note 1</p></body></FictionBook>');
  const book = await textbook.extract(file);
  assert.deepEqual(kinds(book), ['h:Chapitre I', 'p:Le Nautilus.']);
});

test('EPUB : ordre de lecture et sommaire (nav EPUB 3)', async () => {
  const dir = tempDir();
  const file = writeZip(path.join(dir, 'a.epub'), [
    ['META-INF/container.xml', '<rootfile full-path="OEBPS/content.opf"/>'],
    ['OEBPS/content.opf', `<package><manifest>
      <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
      <item id="c2" href="text/c2.xhtml" media-type="application/xhtml+xml"/>
      <item id="c1" href="text/c1.xhtml" media-type="application/xhtml+xml"/>
      </manifest><spine><itemref idref="c1"/><itemref idref="c2"/></spine></package>`],
    ['OEBPS/nav.xhtml', '<nav epub:type="toc"><ol><li><a href="text/c1.xhtml">Ouverture</a></li><li><a href="text/c2.xhtml#debut">Arrakis</a></li></ol></nav>'],
    ['OEBPS/text/c1.xhtml', '<html><head><title>X</title></head><body><p>Premier.</p><p>Deuxième.</p></body></html>'],
    ['OEBPS/text/c2.xhtml', '<html><body><h2 id="debut">2</h2><p>Troisième.</p></body></html>']
  ]);
  const book = await textbook.extract(file);
  assert.deepEqual(kinds(book), ['p:Premier.', 'p:Deuxième.', 'h:2', 'p:Troisième.']);
  assert.deepEqual(titles(book), ['Ouverture@0', 'Arrakis@2']);
});

test('EPUB 2 : sommaire toc.ncx', async () => {
  const dir = tempDir();
  const file = writeZip(path.join(dir, 'b.epub'), [
    ['META-INF/container.xml', '<rootfile full-path="content.opf"/>'],
    ['content.opf', `<package><manifest><item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
      <item id="a" href="a.html" media-type="application/xhtml+xml"/><item id="b" href="b.html" media-type="application/xhtml+xml"/>
      </manifest><spine toc="ncx"><itemref idref="a"/><itemref idref="b"/></spine></package>`],
    ['toc.ncx', '<ncx><navMap><navPoint id="1"><navLabel><text>Un</text></navLabel><content src="a.html"/></navPoint><navPoint id="2"><navLabel><text>Deux</text></navLabel><content src="b.html"/></navPoint></navMap></ncx>'],
    ['a.html', '<body><p>A</p></body>'], ['b.html', '<body><p>B</p></body>']
  ]);
  assert.deepEqual(titles(await textbook.extract(file)), ['Un@0', 'Deux@1']);
});

test('EPUB protégé par DRM : signalé', async () => {
  const dir = tempDir();
  const file = writeZip(path.join(dir, 'drm.epub'), [
    ['META-INF/container.xml', '<rootfile full-path="content.opf"/>'],
    ['META-INF/encryption.xml', '<encryption><EncryptedData><CipherReference URI="text/c1.xhtml"/></EncryptedData></encryption>'],
    ['content.opf', '<package><manifest/><spine/></package>']
  ]);
  await assert.rejects(textbook.extract(file), (error) => textbook.errorCode(error) === 'drm');
});

test('MOBI : texte, métadonnées EXTH ; MOBI chiffré refusé', async () => {
  const dir = tempDir();
  const file = writeMobi(path.join(dir, 'a.mobi'), '<html><body><h2>Chapitre 1</h2><p>Il était une fois.</p><mbp:pagebreak/><h2>Chapitre 2</h2><p>Fin.</p></body></html>',
    { title: 'Mon livre Kindle', author: 'Jules Verne', isbn: '9782070360245' });
  const book = await textbook.extract(file);
  assert.deepEqual(titles(book), ['Chapitre 1@0', 'Chapitre 2@2']);
  const meta = await metadata.read({ path: file, kind: 'text', source: 'file', files: [file], fingerprint: 'm'.repeat(40) }, { coversDir: dir });
  assert.equal(meta.title, 'Mon livre Kindle');
  assert.equal(meta.author, 'Jules Verne');
  assert.equal(meta.isbn, '9782070360245');
  const locked = writeMobi(path.join(dir, 'b.mobi'), '<p>x</p>', { encryption: 2 });
  await assert.rejects(textbook.extract(locked), (error) => textbook.errorCode(error) === 'drm');
});

test('décompression PalmDOC', () => {
  // « abcabcabc » : 3 littéraux puis une copie de 6 octets à distance 3.
  const pair = 0x8000 | (3 << 3) | (6 - 3);
  const out = palmdocDecompress(Buffer.from([0x61, 0x62, 0x63, pair >> 8, pair & 0xff, 0xe1]));
  assert.equal(out.toString('latin1'), 'abcabcabc a');
});

test('PDF : paragraphes recollés, sommaire, métadonnées', async () => {
  const dir = tempDir();
  const file = writePdf(path.join(dir, 'a.pdf'), [
    ['Il etait une fois un tres long texte qui continue', 'sur la ligne suivante sans couper la phrase.', '', 'Deuxieme paragraphe ici.'],
    ['Page deux, le texte continue.']
  ], { title: 'Les Contes', author: 'Charles Perrault', outline: [['Premier conte', 0], ['Second conte', 1]] });
  const book = await textbook.extract(file);
  assert.deepEqual(book.blocks.map((b) => b.t), [
    'Il etait une fois un tres long texte qui continue sur la ligne suivante sans couper la phrase.',
    'Deuxieme paragraphe ici.',
    'Page deux, le texte continue.'
  ]);
  assert.deepEqual(titles(book), ['Premier conte@0', 'Second conte@2']);
  const meta = await metadata.read({ path: file, kind: 'text', source: 'file', files: [file], fingerprint: 'p'.repeat(40) }, { coversDir: dir });
  assert.equal(meta.title, 'Les Contes');
  assert.equal(meta.author, 'Charles Perrault');
  assert.equal(meta.year, '2024');
});

test('PDF sans texte (scanné) : reconnaissance de texte nécessaire', async () => {
  const dir = tempDir();
  const file = writePdf(path.join(dir, 'scan.pdf'), [[], []]);
  const book = await textbook.extract(file);
  assert.equal(book.needsOcr, true);
  assert.equal(book.pages, 2);
});

test('pages reconnues par OCR : mots coupés recollés, paragraphes', () => {
  const book = textbook.fromOcrPages([
    ['Le petit prince demanda au ren-', 'ard de jouer avec lui ce jour-là, longtemps longtemps.', 'Il dit oui.', 'Non.'],
    ['Page deux.']
  ], 'Scan');
  assert.deepEqual(book.blocks.map((b) => b.t), ['Le petit prince demanda au renard de jouer avec lui ce jour-là, longtemps longtemps. Il dit oui.', 'Non.', 'Page deux.']);
  assert.deepEqual(book.pageStarts, [0, 2]);
  assert.deepEqual(titles(book), ['Scan@0']);
});

test('cache : un livre n\'est analysé qu\'une fois', async () => {
  const dir = tempDir();
  const file = path.join(dir, 'a.txt');
  fs.writeFileSync(file, 'Un.\n\nDeux.');
  const first = await textbook.load(file, 'f'.repeat(40), path.join(dir, 'cache'), { title: 'A' });
  fs.writeFileSync(file, 'Changé.');
  const second = await textbook.load(file, 'f'.repeat(40), path.join(dir, 'cache'), { title: 'A' });
  assert.deepEqual(second, first);
});
