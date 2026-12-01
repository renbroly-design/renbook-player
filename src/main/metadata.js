'use strict';

// Métadonnées des livres : titre, auteur, narrateur, série, couverture…
// Livres audio : étiquettes lues par FFprobe, couverture intégrée extraite par FFmpeg ou image du dossier.
// Livres texte : EPUB (OPF), DOCX, ODT, FB2, HTML, PDF (informations du document), MOBI et AZW3 (EXTH).
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { ZipFile } = require('./zip');
const media = require('./media');
const { openMobi } = require('./mobi');
const textbook = require('./textbook');

const FIELDS = ['title', 'author', 'narrator', 'series', 'seriesIndex', 'publisher', 'year', 'language', 'genre', 'description', 'isbn'];
const IMAGE_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.webp', '.gif'];
const COVER_NAMES = ['cover', 'folder', 'front', 'couverture', 'jaquette', 'albumart'];
const MAX_DESCRIPTION = 4000;

// --- Outils texte ---------------------------------------------------------------
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

function decodeEntities(text) {
  return String(text).replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (match, code) => {
    if (code[0] === '#') {
      const n = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : match;
    }
    return ENTITIES[code.toLowerCase()] ?? match;
  });
}

// Texte brut d'un fragment HTML ou XML (les descriptions d'EPUB contiennent souvent du HTML).
function plainText(html) {
  let source = String(html || '');
  // HTML échappé dans le XML (« &lt;p&gt; ») : on le décode d'abord pour pouvoir retirer les balises.
  if (/&lt;\/?[a-z]/i.test(source)) source = decodeEntities(source);
  const text = decodeEntities(source
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<(br|\/p|\/div|\/li)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ''));
  return text.replace(/[ \t ]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim().slice(0, MAX_DESCRIPTION);
}

function clean(value) {
  return plainText(value).replace(/\n+/g, ' ').trim();
}

function yearOf(value) {
  const pdfDate = /^D:(\d{4})/.exec(String(value || '')); // date PDF : « D:20240115120000 »
  if (pdfDate) return pdfDate[1];
  const match = String(value || '').match(/\b(1[5-9]\d\d|20\d\d)\b/);
  return match ? match[1] : '';
}

function seriesNumber(value) {
  const match = String(value || '').replace(',', '.').match(/\d+(\.\d+)?/);
  return match ? Number(match[0]) : null;
}

function isbnOf(value) {
  const digits = String(value || '').toUpperCase().replace(/^URN:ISBN:|^ISBN:?/i, '').replace(/[^0-9X]/g, '');
  return /^(97[89]\d{10}|\d{9}[\dX])$/.test(digits) ? digits : '';
}

// Langue en code court (« fr », « en »…), quelle que soit l'écriture d'origine.
const LANGUAGE_NAMES = { fre: 'fr', fra: 'fr', french: 'fr', 'français': 'fr', francais: 'fr', eng: 'en', english: 'en', anglais: 'en', ger: 'de', deu: 'de', spa: 'es', ita: 'it' };
function languageOf(value) {
  const raw = String(value || '').trim().toLowerCase();
  if (!raw) return '';
  if (LANGUAGE_NAMES[raw]) return LANGUAGE_NAMES[raw];
  const short = raw.split(/[-_]/)[0];
  return /^[a-z]{2}$/.test(short) ? short : (LANGUAGE_NAMES[short] || '');
}

function normalize(meta) {
  const out = {};
  for (const field of FIELDS) {
    const value = meta[field];
    if (field === 'seriesIndex') out[field] = typeof value === 'number' && Number.isFinite(value) ? value : seriesNumber(value);
    else if (field === 'description') out[field] = plainText(value);
    else if (field === 'year') out[field] = yearOf(value);
    else if (field === 'isbn') out[field] = isbnOf(value);
    else if (field === 'language') out[field] = languageOf(value);
    else out[field] = clean(value);
  }
  return out;
}

// --- XML simple ---------------------------------------------------------------------
// Les fichiers lus ici sont petits et réguliers : de simples expressions suffisent.
function tagValues(xml, name) {
  const re = new RegExp(`<(?:[\\w-]+:)?${name}\\b([^>]*)>([\\s\\S]*?)</(?:[\\w-]+:)?${name}>`, 'gi');
  return [...xml.matchAll(re)].map((m) => ({ attrs: m[1], value: m[2] }));
}

function attr(attrs, name) {
  const match = new RegExp(`(?:^|\\s)(?:[\\w-]+:)?${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, 'i').exec(attrs || '');
  return match ? decodeEntities(match[2] ?? match[3]) : '';
}

function first(xml, name) {
  const found = tagValues(xml, name)[0];
  return found ? found.value : '';
}

// --- Couvertures ----------------------------------------------------------------------
function runFfmpeg(args) {
  return new Promise((resolve) => {
    execFile(media.toolPath('ffmpeg'), ['-hide_banner', '-loglevel', 'error', '-y', ...args], { windowsHide: true, timeout: 60000 }, (error) => resolve(!error));
  });
}

// Image ramenée à 800 pixels de large au plus, en JPEG : légère et toujours affichable.
async function writeCover(source, target) {
  await fsp.mkdir(path.dirname(target), { recursive: true });
  const ok = await runFfmpeg(['-i', source, '-map', '0:v:0', '-frames:v', '1', '-vf', "scale='min(800,iw)':-2", '-q:v', '3', target]);
  return ok && fs.existsSync(target) ? target : null;
}

async function writeCoverBytes(bytes, extension, target) {
  const tmp = `${target}.source${extension}`;
  await fsp.mkdir(path.dirname(target), { recursive: true });
  await fsp.writeFile(tmp, bytes);
  try {
    return (await writeCover(tmp, target)) || null;
  } finally {
    await fsp.rm(tmp, { force: true });
  }
}

async function folderImage(folder) {
  let entries;
  try { entries = await fsp.readdir(folder); } catch { return null; }
  const images = entries.filter((name) => IMAGE_EXTENSIONS.includes(path.extname(name).toLowerCase()));
  const named = images.find((name) => COVER_NAMES.includes(path.parse(name).name.toLowerCase()));
  const chosen = named || images.sort()[0];
  return chosen ? path.join(folder, chosen) : null;
}

async function sameNameImage(file) {
  const { dir, name } = path.parse(file);
  for (const ext of IMAGE_EXTENSIONS) {
    const candidate = path.join(dir, name + ext);
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

// --- Livres audio -------------------------------------------------------------------
async function readAudio(info, coverFile) {
  const probe = await media.probe(info.files[0]);
  const tags = probe.tags;
  const folder = info.source === 'folder';
  // Dans un dossier de MP3, « title » est le titre du morceau : le titre du livre est l'album.
  const title = folder ? tags.album : (tags.title || tags.album);
  const meta = normalize({
    title,
    author: tags.artist || tags.album_artist || tags.author || tags.writer,
    narrator: tags.narrator || tags.narratedby || tags.performer || tags.composer,
    series: tags.series || tags.movementname || tags.show || tags['series-name'],
    seriesIndex: tags['series-part'] || tags.series_index || tags.movement || tags.episode_id,
    publisher: tags.publisher || tags.label || tags.organization,
    year: tags.date || tags.year || tags.originaldate,
    language: tags.language || tags.lang,
    genre: tags.genre,
    description: tags.description || tags.synopsis || tags.long_description || tags.comment,
    isbn: tags.isbn
  });
  if (meta.narrator && meta.narrator === meta.author) meta.narrator = '';
  // Couverture intégrée au fichier, sinon image du dossier.
  meta.cover = await writeCover(info.files[0], coverFile);
  if (!meta.cover) {
    // Dossier de livre : image du dossier. Fichier seul : seulement une image portant le même nom
    // (« Dune.m4b » et « Dune.jpg »), pour ne pas prendre la couverture d'un autre livre.
    const image = folder ? await folderImage(info.path) : await sameNameImage(info.path);
    if (image) meta.cover = await writeCover(image, coverFile);
  }
  return meta;
}

// --- EPUB ---------------------------------------------------------------------------
async function readEpub(file, coverFile) {
  const zip = ZipFile.open(file);
  const container = zip.text('META-INF/container.xml') || '';
  const opfPath = attr((/<rootfile\b([^>]*)>/i.exec(container) || [])[1], 'full-path');
  const opf = opfPath ? zip.text(opfPath) : null;
  if (!opf) return {};
  const base = path.posix.dirname(opfPath);
  const resolve = (href) => path.posix.normalize(path.posix.join(base === '.' ? '' : base, decodeURIComponent(href)));

  const metas = [...opf.matchAll(/<meta\b([^>]*?)(?:\/>|>([\s\S]*?)<\/meta>)/gi)].map((m) => ({ attrs: m[1], value: m[2] || '' }));
  const metaNamed = (name) => attr((metas.find((m) => attr(m.attrs, 'name') === name) || {}).attrs, 'content');
  const metaProperty = (property, refines) => {
    const m = metas.find((x) => attr(x.attrs, 'property') === property && (!refines || attr(x.attrs, 'refines') === refines));
    return m ? m.value : '';
  };

  // Auteurs et narrateurs : rôle « aut » / « nrt » (EPUB 2 opf:role ou EPUB 3 refines).
  const creators = tagValues(opf, 'creator').map((c) => {
    const id = attr(c.attrs, 'id');
    const role = attr(c.attrs, 'role') || (id ? metaProperty('role', `#${id}`) : '');
    return { name: c.value, role: role.trim().toLowerCase() };
  });
  const authors = creators.filter((c) => !c.role || c.role === 'aut').map((c) => clean(c.name)).filter(Boolean);
  const narrators = creators.filter((c) => c.role === 'nrt').map((c) => clean(c.name));

  const identifiers = tagValues(opf, 'identifier');
  const isbn = identifiers.map((i) => isbnOf(i.value)).find(Boolean)
    || identifiers.map((i) => (attr(i.attrs, 'scheme').toLowerCase() === 'isbn' ? isbnOf(i.value) : '')).find(Boolean) || '';

  // Série : Calibre (EPUB 2) ou belongs-to-collection (EPUB 3).
  const collection = metas.find((m) => attr(m.attrs, 'property') === 'belongs-to-collection');
  const collectionId = collection ? attr(collection.attrs, 'id') : '';
  const meta = normalize({
    title: first(opf, 'title'),
    author: authors.join(', '),
    narrator: narrators.join(', '),
    series: metaNamed('calibre:series') || (collection ? collection.value : ''),
    seriesIndex: metaNamed('calibre:series_index') || (collectionId ? metaProperty('group-position', `#${collectionId}`) : ''),
    publisher: first(opf, 'publisher'),
    year: first(opf, 'date'),
    language: first(opf, 'language'),
    genre: tagValues(opf, 'subject').map((s) => clean(s.value)).filter(Boolean).slice(0, 3).join(', '),
    description: first(opf, 'description'),
    isbn
  });

  // Couverture : propriété « cover-image » (EPUB 3) ou <meta name="cover"> (EPUB 2).
  const items = [...opf.matchAll(/<item\b([^>]*)\/?>/gi)].map((m) => m[1]);
  const coverId = metaNamed('cover');
  const coverItem = items.find((a) => /\bcover-image\b/.test(attr(a, 'properties')))
    || (coverId && items.find((a) => attr(a, 'id') === coverId))
    || items.find((a) => /^image\//.test(attr(a, 'media-type')) && /cover/i.test(attr(a, 'id') + attr(a, 'href')));
  if (coverItem) {
    const href = attr(coverItem, 'href');
    const bytes = zip.read(resolve(href));
    if (bytes) meta.cover = await writeCoverBytes(bytes, path.extname(href) || '.jpg', coverFile);
  }
  return meta;
}

// --- DOCX et ODT ----------------------------------------------------------------------
function readDocx(file) {
  const xml = ZipFile.open(file).text('docProps/core.xml') || '';
  return normalize({
    title: first(xml, 'title'),
    author: first(xml, 'creator'),
    description: first(xml, 'description'),
    language: first(xml, 'language'),
    genre: first(xml, 'subject'),
    year: first(xml, 'created')
  });
}

function readOdt(file) {
  const xml = ZipFile.open(file).text('meta.xml') || '';
  return normalize({
    title: first(xml, 'title'),
    author: first(xml, 'initial-creator') || first(xml, 'creator'),
    description: first(xml, 'description'),
    language: first(xml, 'language'),
    genre: first(xml, 'subject'),
    year: first(xml, 'creation-date')
  });
}

// --- FB2 ------------------------------------------------------------------------------
async function readFb2(file, coverFile) {
  const xml = await fsp.readFile(file, 'utf8');
  const titleInfo = first(xml, 'title-info');
  const publish = first(xml, 'publish-info');
  const authors = tagValues(titleInfo, 'author').map((a) => [first(a.value, 'first-name'), first(a.value, 'middle-name'), first(a.value, 'last-name')].map(clean).filter(Boolean).join(' '));
  const sequence = /<sequence\b([^>]*)\/?>/i.exec(titleInfo);
  const meta = normalize({
    title: first(titleInfo, 'book-title'),
    author: authors.filter(Boolean).join(', '),
    series: sequence ? attr(sequence[1], 'name') : '',
    seriesIndex: sequence ? attr(sequence[1], 'number') : '',
    publisher: first(publish, 'publisher'),
    year: first(publish, 'year') || first(titleInfo, 'date'),
    language: first(titleInfo, 'lang'),
    genre: tagValues(titleInfo, 'genre').map((g) => clean(g.value)).slice(0, 3).join(', '),
    description: first(titleInfo, 'annotation'),
    isbn: first(publish, 'isbn')
  });
  const image = /<coverpage>[\s\S]*?<image\b([^>]*)\/?>/i.exec(titleInfo);
  const id = image ? (attr(image[1], 'href') || '').replace(/^#/, '') : '';
  if (id) {
    const binary = tagValues(xml, 'binary').find((b) => attr(b.attrs, 'id') === id);
    if (binary) {
      const type = attr(binary.attrs, 'content-type');
      meta.cover = await writeCoverBytes(Buffer.from(binary.value.replace(/\s+/g, ''), 'base64'), type.includes('png') ? '.png' : '.jpg', coverFile);
    }
  }
  return meta;
}

// --- HTML -----------------------------------------------------------------------------
async function readHtml(file) {
  const head = (await fsp.readFile(file, 'utf8')).slice(0, 65536);
  const metaContent = (name) => {
    const m = [...head.matchAll(/<meta\b([^>]*)>/gi)].find((x) => attr(x[1], 'name').toLowerCase() === name);
    return m ? attr(m[1], 'content') : '';
  };
  return normalize({
    title: first(head, 'title'),
    author: metaContent('author'),
    description: metaContent('description'),
    language: attr((/<html\b([^>]*)>/i.exec(head) || [])[1], 'lang')
  });
}

// Lit les métadonnées d'un livre décrit par library.describe(). Ne lève jamais d'erreur :
// un fichier illisible donne simplement des métadonnées vides.
async function read(info, { coversDir }) {
  const coverFile = path.join(coversDir, `${info.fingerprint.slice(0, 32)}.jpg`);
  const ext = path.extname(info.path).toLowerCase();
  try {
    let meta = {};
    if (info.kind === 'audio') meta = await readAudio(info, coverFile);
    else if (ext === '.epub') meta = await readEpub(info.path, coverFile);
    else if (ext === '.docx') meta = readDocx(info.path);
    else if (ext === '.odt') meta = readOdt(info.path);
    else if (ext === '.fb2') meta = await readFb2(info.path, coverFile);
    else if (ext === '.html' || ext === '.htm') meta = await readHtml(info.path);
    else if (ext === '.pdf') meta = normalize(await textbook.pdfMetadata(info.path));
    else if (ext === '.mobi' || ext === '.azw3') {
      const mobi = openMobi(info.path);
      meta = normalize(mobi.metadata);
      if (mobi.cover) meta.cover = await writeCoverBytes(mobi.cover, '.jpg', coverFile);
    }
    return { ...normalize({}), ...meta, cover: meta.cover || null };
  } catch {
    return { ...normalize({}), cover: null };
  }
}

module.exports = { read, normalize, plainText, isbnOf, languageOf, seriesNumber, writeCover, FIELDS };
