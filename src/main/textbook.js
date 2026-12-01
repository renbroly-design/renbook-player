'use strict';

// Texte des livres : chaque format est ramené à une suite de blocs (titres et paragraphes)
// et à une liste de chapitres (indice du bloc où chaque chapitre commence).
//   { blocks: [{ k: 'h' | 'p', t: 'texte' }], chapters: [{ title, start }], pages? }
// Le résultat est gardé en cache : un livre n'est analysé qu'une fois.
const fsp = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { ZipFile } = require('./zip');
const { openMobi, MobiError } = require('./mobi');

const CACHE_VERSION = 1;
const MAX_BLOCK_LENGTH = 20000;

// --- Décodage ---------------------------------------------------------------------
function decodeText(buffer) {
  if (buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) return buffer.subarray(3).toString('utf8');
  if (buffer[0] === 0xff && buffer[1] === 0xfe) return new TextDecoder('utf-16le').decode(buffer.subarray(2));
  if (buffer[0] === 0xfe && buffer[1] === 0xff) return new TextDecoder('utf-16be').decode(buffer.subarray(2));
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    return new TextDecoder('windows-1252').decode(buffer); // anciens fichiers texte français
  }
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', laquo: '«', raquo: '»', hellip: '…', mdash: '—', ndash: '–', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', oelig: 'œ', OElig: 'Œ', eacute: 'é', egrave: 'è', agrave: 'à', ccedil: 'ç', ecirc: 'ê', ucirc: 'û', icirc: 'î', ocirc: 'ô', acirc: 'â', euml: 'ë', iuml: 'ï', uuml: 'ü', Eacute: 'É', Agrave: 'À', Ccedil: 'Ç' };

function decodeEntities(text) {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, code) => {
    if (code[0] === '#') {
      const n = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      try { return String.fromCodePoint(n); } catch { return match; }
    }
    return ENTITIES[code] ?? ENTITIES[code.toLowerCase()] ?? match;
  });
}

function tidy(text) {
  return text.replace(/[­​﻿]/g, '').replace(/[ \t\r\n ]+/g, ' ').trim().slice(0, MAX_BLOCK_LENGTH);
}

// --- HTML, XHTML ---------------------------------------------------------------------
const H_OPEN = '\u0001';
const H_CLOSE = '\u0002';

function htmlToBlocks(html) {
  let s = String(html)
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|head|title|svg)\b[\s\S]*?<\/\1>/gi, '')
    .replace(/<rt\b[\s\S]*?<\/rt>/gi, ''); // annotations ruby
  s = s.replace(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi, (_m, _level, inner) => `\n\n${H_OPEN}${inner.replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, '')}${H_CLOSE}\n\n`);
  s = s.replace(/<(br|hr)\b[^>]*>|<\/?(p|div|li|ul|ol|blockquote|tr|table|section|article|aside|pre|dd|dt|figure|figcaption|header|footer|nav|mbp:pagebreak)\b[^>]*>/gi, '\n\n');
  s = decodeEntities(s.replace(/<[^>]+>/g, ''));
  const blocks = [];
  for (const chunk of s.split(/\n\s*\n/)) {
    const heading = chunk.includes(H_OPEN);
    const text = tidy(chunk.replace(/[\u0001\u0002]/g, ' '));
    if (text) blocks.push({ k: heading ? 'h' : 'p', t: text });
  }
  return blocks;
}

// --- Texte brut et Markdown -------------------------------------------------------
const HEADING_LINE = /^(chapitre|chapter|partie|part|livre|book|tome|prologue|[ée]pilogue|epilogue|avant-propos|pr[ée]face|introduction|conclusion)\b/i;

function textToBlocks(text, { markdown = false } = {}) {
  const normalized = text.replace(/\r\n?/g, '\n');
  // Un paragraphe par ligne si le fichier n'a aucune ligne vide.
  const chunks = /\n\s*\n/.test(normalized) ? normalized.split(/\n\s*\n/) : normalized.split('\n');
  const blocks = [];
  for (const chunk of chunks) {
    let raw = chunk.trim();
    if (!raw) continue;
    let heading = false;
    if (markdown) {
      if (/^#{1,6}\s/.test(raw)) { heading = true; raw = raw.replace(/^#{1,6}\s+/, '').replace(/\s+#+$/, ''); }
      raw = raw.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
        .replace(/(\*\*|__|\*|_|`)(.+?)\1/g, '$2').replace(/^\s*[-*+]\s+/gm, '').replace(/^>\s?/gm, '');
    } else if (raw.length < 80 && !raw.includes('\n') && HEADING_LINE.test(raw)) {
      heading = true;
    }
    const t = tidy(raw);
    if (t) blocks.push({ k: heading ? 'h' : 'p', t });
  }
  return blocks;
}

// --- RTF ---------------------------------------------------------------------------
function rtfToText(rtf) {
  const cp1252 = new TextDecoder('windows-1252');
  let out = '';
  let i = 0;
  const skipDepth = [];
  let depth = 0;
  let uc = 1;
  let pendingSkip = 0;
  while (i < rtf.length) {
    const c = rtf[i];
    if (c === '{') {
      depth++;
      // Groupes ignorés : {\*…}, polices, couleurs, styles, images, informations.
      if (/^\{\\(\*|fonttbl|colortbl|stylesheet|pict|info|header|footer|listtable|listoverridetable|rsidtbl|generator|xmlnstbl)/.test(rtf.slice(i, i + 20))) skipDepth.push(depth);
      i++;
    } else if (c === '}') {
      if (skipDepth[skipDepth.length - 1] === depth) skipDepth.pop();
      depth--;
      i++;
    } else if (c === '\\') {
      const next = rtf[i + 1];
      if (next === '\\' || next === '{' || next === '}') {
        if (!skipDepth.length) out += next;
        i += 2;
      } else if (next === "'") {
        if (!skipDepth.length && pendingSkip <= 0) out += cp1252.decode(Buffer.from([parseInt(rtf.slice(i + 2, i + 4), 16)]));
        else pendingSkip--;
        i += 4;
      } else {
        const m = /^\\([a-z]+)(-?\d+)? ?/i.exec(rtf.slice(i, i + 40));
        if (!m) { i += 2; continue; }
        const [all, word, arg] = m;
        i += all.length;
        if (skipDepth.length) continue;
        if (word === 'par' || word === 'sect' || word === 'page') out += '\n\n';
        else if (word === 'line') out += '\n';
        else if (word === 'tab') out += ' ';
        else if (word === 'uc') uc = Number(arg) || 0;
        else if (word === 'u') {
          const code = Number(arg);
          out += String.fromCharCode(code < 0 ? code + 65536 : code);
          pendingSkip = uc;
        }
      }
    } else {
      if (!skipDepth.length && c !== '\r' && c !== '\n') {
        if (pendingSkip > 0) pendingSkip--;
        else out += c;
      }
      i++;
    }
  }
  return out;
}

// --- DOCX, ODT, FB2 ----------------------------------------------------------------
function docxBlocks(file) {
  const xml = ZipFile.open(file).text('word/document.xml') || '';
  const blocks = [];
  for (const [, inner] of xml.matchAll(/<w:p\b[^>]*>([\s\S]*?)<\/w:p>/g)) {
    const style = (/<w:pStyle\s+w:val="([^"]+)"/.exec(inner) || [])[1] || '';
    const text = decodeEntities(inner
      .replace(/<w:tab\b[^>]*\/>/g, ' ').replace(/<w:br\b[^>]*\/>/g, ' ')
      .replace(/<w:t\b[^>]*>([\s\S]*?)<\/w:t>/g, '\u0003$1\u0003')
      .replace(/<[^>]+>/g, '')
      .split('\u0003').filter((_, n) => n % 2 === 1).join(''));
    const t = tidy(text);
    if (t) blocks.push({ k: /^(heading|titre|title)/i.test(style) ? 'h' : 'p', t });
  }
  return blocks;
}

function odtBlocks(file) {
  const xml = ZipFile.open(file).text('content.xml') || '';
  const body = (/<office:text\b[^>]*>([\s\S]*)<\/office:text>/.exec(xml) || [])[1] || '';
  const blocks = [];
  for (const [, tag, inner] of body.matchAll(/<text:(h|p)\b[^>]*>([\s\S]*?)<\/text:\1>/g)) {
    const t = tidy(decodeEntities(inner.replace(/<text:(tab|s|line-break)\b[^>]*\/>/g, ' ').replace(/<[^>]+>/g, '')));
    if (t) blocks.push({ k: tag === 'h' ? 'h' : 'p', t });
  }
  return blocks;
}

function fb2Blocks(xml) {
  const bodies = [...xml.matchAll(/<body\b([^>]*)>([\s\S]*?)<\/body>/g)].filter((m) => !/name="notes"/.test(m[1]));
  const html = bodies.map((m) => m[2]).join('\n')
    .replace(/<title>([\s\S]*?)<\/title>/g, (_m, inner) => `<h2>${inner.replace(/<\/?p\b[^>]*>/g, ' ')}</h2>`)
    .replace(/<subtitle>([\s\S]*?)<\/subtitle>/g, '<h3>$1</h3>')
    .replace(/<empty-line\s*\/>/g, '');
  return htmlToBlocks(html);
}

// --- EPUB ----------------------------------------------------------------------------
function attr(attrs, name) {
  const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, 'i').exec(attrs || '');
  return m ? decodeEntities(m[2] ?? m[3]) : '';
}

function epubBook(file) {
  const zip = ZipFile.open(file);
  const container = zip.text('META-INF/container.xml') || '';
  const opfPath = attr((/<rootfile\b([^>]*)>/i.exec(container) || [])[1], 'full-path');
  const opf = opfPath ? zip.text(opfPath) : null;
  if (!opf) throw new Error('epub');
  if (zip.has('META-INF/encryption.xml') && /<EncryptedData/.test(zip.text('META-INF/encryption.xml') || '')
    && !/fonts?\/|\.(otf|ttf|woff2?)"/i.test(zip.text('META-INF/encryption.xml') || '')) {
    const err = new Error('drm');
    err.code = 'drm';
    throw err;
  }
  const base = path.posix.dirname(opfPath) === '.' ? '' : path.posix.dirname(opfPath);
  const resolve = (from, href) => path.posix.normalize(path.posix.join(from, decodeURIComponent(href.split('#')[0])));
  const manifest = new Map();
  for (const [, a] of opf.matchAll(/<item\b([^>]*)\/?>/gi)) {
    manifest.set(attr(a, 'id'), { href: resolve(base, attr(a, 'href')), type: attr(a, 'media-type'), props: attr(a, 'properties') });
  }
  const spine = [...opf.matchAll(/<itemref\b([^>]*)\/?>/gi)].map((m) => manifest.get(attr(m[1], 'idref'))).filter((i) => i && /html|xml/.test(i.type));

  // Table des matières : nav (EPUB 3) ou toc.ncx (EPUB 2). Premier titre de chaque fichier.
  const tocTitles = new Map();
  const nav = [...manifest.values()].find((i) => /\bnav\b/.test(i.props));
  if (nav) {
    const navXml = zip.text(nav.href) || '';
    const tocNav = (/<nav\b[^>]*epub:type="toc"[^>]*>([\s\S]*?)<\/nav>/i.exec(navXml) || [])[1] || navXml;
    for (const [, a, label] of tocNav.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
      const target = resolve(path.posix.dirname(nav.href), attr(a, 'href'));
      const title = tidy(decodeEntities(label.replace(/<[^>]+>/g, '')));
      if (title && !tocTitles.has(target)) tocTitles.set(target, title);
    }
  } else {
    const ncx = [...manifest.values()].find((i) => i.type === 'application/x-dtbncx+xml');
    const ncxXml = ncx ? zip.text(ncx.href) || '' : '';
    for (const [, inner] of ncxXml.matchAll(/<navPoint\b[^>]*>([\s\S]*?)(?=<navPoint\b|<\/navPoint>)/gi)) {
      const label = (/<text>([\s\S]*?)<\/text>/i.exec(inner) || [])[1];
      const src = attr((/<content\b([^>]*)\/?>/i.exec(inner) || [])[1], 'src');
      if (label && src) {
        const target = resolve(path.posix.dirname(ncx.href), src);
        if (!tocTitles.has(target)) tocTitles.set(target, tidy(decodeEntities(label)));
      }
    }
  }

  const blocks = [];
  const chapters = [];
  for (const item of spine) {
    const xhtml = zip.text(item.href);
    if (!xhtml) continue;
    const start = blocks.length;
    const part = htmlToBlocks((/<body\b[^>]*>([\s\S]*)<\/body>/i.exec(xhtml) || [])[1] || xhtml);
    if (!part.length) continue;
    blocks.push(...part);
    const title = tocTitles.get(item.href) || (part.find((b) => b.k === 'h') || {}).t;
    if (title) chapters.push({ title, start });
  }
  return { blocks, chapters };
}

// --- PDF (pdf.js) --------------------------------------------------------------------
let pdfjsPromise = null;
function pdfjs() {
  pdfjsPromise ||= import(pathToFileURL(require.resolve('pdfjs-dist/legacy/build/pdf.mjs')).href);
  return pdfjsPromise;
}

async function openPdf(file) {
  const lib = await pdfjs();
  const data = new Uint8Array(await fsp.readFile(file));
  // pdf.js exige des barres obliques « / » et une barre finale, même sous Windows.
  const fontDir = `${path.join(path.dirname(require.resolve('pdfjs-dist/package.json')), 'standard_fonts').split(path.sep).join('/')}/`;
  return lib.getDocument({ data, isEvalSupported: false, standardFontDataUrl: fontDir, verbosity: 0 }).promise;
}

// Lignes d'une page → paragraphes : on recolle les lignes coupées (et les mots coupés en fin de ligne),
// et on change de paragraphe après un écart vertical ou une ligne courte finissant une phrase.
function linesToParagraphs(lines) {
  const paragraphs = [];
  const widths = lines.filter((l) => l.text.length > 20).map((l) => l.text.length);
  const typical = widths.length ? widths.sort((a, b) => a - b)[Math.floor(widths.length * 0.75)] : 60;
  let current = '';
  let previous = null;
  for (const line of lines) {
    const text = line.text.trim();
    if (!text) {
      if (current) { paragraphs.push(current); current = ''; }
      previous = null;
      continue;
    }
    const gap = previous && line.gap > 0 && previous.height > 0 ? line.gap / previous.height : 1;
    const endsSentence = previous && /[.!?:;»"”)]$/.test(previous.text.trim());
    const shortLine = previous && previous.text.trim().length < typical * 0.7;
    const breakHere = !previous || gap > 1.7 || (endsSentence && shortLine);
    if (breakHere && current) {
      paragraphs.push(current);
      current = '';
    }
    if (!current) current = text;
    else if (/[a-zà-ÿ]-$/i.test(current)) current = current.slice(0, -1) + text; // mot coupé
    else current += ` ${text}`;
    previous = { ...line, text };
  }
  if (current) paragraphs.push(current);
  return paragraphs;
}

async function pageLines(page) {
  const content = await page.getTextContent();
  const lines = [];
  let text = '';
  let y = null;
  let height = 0;
  let lastY = null;
  const flush = () => {
    if (y === null) return;
    lines.push({ text, gap: lastY === null ? 0 : Math.abs(lastY - y), height });
    lastY = y;
    text = '';
    y = null;
  };
  for (const item of content.items) {
    if (!('str' in item)) continue;
    const itemY = item.transform[5];
    if (y !== null && Math.abs(itemY - y) > Math.max(2, (item.height || height) * 0.5)) flush();
    if (y === null) { y = itemY; height = item.height || height; }
    text += item.str;
    if (item.hasEOL) flush();
  }
  flush();
  return lines;
}

async function pdfBook(file) {
  const doc = await openPdf(file);
  try {
    const blocks = [];
    const pageStarts = [];
    let characters = 0;
    for (let n = 1; n <= doc.numPages; n++) {
      pageStarts.push(blocks.length);
      const page = await doc.getPage(n);
      for (const p of linesToParagraphs(await pageLines(page))) {
        const t = tidy(p);
        if (t) { blocks.push({ k: 'p', t }); characters += t.length; }
      }
      page.cleanup();
    }
    // Presque pas de texte : PDF scanné (images), à passer par la reconnaissance de texte.
    if (characters < 30 * doc.numPages) return { needsOcr: true, pages: doc.numPages, blocks: [], chapters: [] };
    const chapters = [];
    const outline = (await doc.getOutline()) || [];
    for (const entry of outline) {
      try {
        const dest = typeof entry.dest === 'string' ? await doc.getDestination(entry.dest) : entry.dest;
        if (!dest) continue;
        const pageIndex = await doc.getPageIndex(dest[0]);
        const start = pageStarts[pageIndex] ?? 0;
        if (entry.title && start < blocks.length) chapters.push({ title: tidy(entry.title), start });
      } catch { /* entrée de sommaire invalide */ }
    }
    return { blocks, chapters, pages: doc.numPages, pageStarts };
  } finally {
    await (typeof doc.destroy === 'function' ? doc.destroy() : doc.loadingTask.destroy());
  }
}

async function pdfMetadata(file) {
  const doc = await openPdf(file);
  try {
    const { info } = await doc.getMetadata();
    return { title: info.Title || '', author: info.Author || '', genre: info.Subject || '', year: info.CreationDate || '' };
  } finally {
    await (typeof doc.destroy === 'function' ? doc.destroy() : doc.loadingTask.destroy());
  }
}

// --- Chapitres ---------------------------------------------------------------------
// Sans table des matières : un chapitre par titre. Toujours au moins un chapitre.
function finishChapters(book, fallbackTitle) {
  let chapters = (book.chapters || []).filter((c, i, all) => c.start < book.blocks.length && (i === 0 || c.start > all[i - 1].start));
  if (!chapters.length) {
    chapters = book.blocks.map((b, start) => (b.k === 'h' ? { title: b.t, start } : null)).filter(Boolean);
  }
  if (!chapters.length || chapters[0].start > 0) chapters.unshift({ title: fallbackTitle, start: 0 });
  return { ...book, chapters };
}

// --- Point d'entrée ------------------------------------------------------------------
async function extract(file, { title = '' } = {}) {
  const ext = path.extname(file).toLowerCase();
  let book;
  switch (ext) {
    case '.txt': book = { blocks: textToBlocks(decodeText(await fsp.readFile(file))) }; break;
    case '.md': case '.markdown': book = { blocks: textToBlocks(decodeText(await fsp.readFile(file)), { markdown: true }) }; break;
    case '.html': case '.htm': {
      const html = decodeText(await fsp.readFile(file));
      book = { blocks: htmlToBlocks((/<body\b[^>]*>([\s\S]*)<\/body>/i.exec(html) || [])[1] || html) };
      break;
    }
    case '.rtf': book = { blocks: textToBlocks(rtfToText((await fsp.readFile(file)).toString('latin1'))) }; break;
    case '.docx': book = { blocks: docxBlocks(file) }; break;
    case '.odt': book = { blocks: odtBlocks(file) }; break;
    case '.fb2': book = { blocks: fb2Blocks(decodeText(await fsp.readFile(file))) }; break;
    case '.epub': book = epubBook(file); break;
    case '.mobi': case '.azw3': book = { blocks: htmlToBlocks(openMobi(file).html) }; break;
    case '.pdf': book = await pdfBook(file); break;
    default: throw new Error('format');
  }
  if (book.needsOcr) return book;
  return finishChapters(book, title || path.parse(file).name);
}

// OCR : pages de lignes reconnues → livre.
function fromOcrPages(pages, title) {
  const blocks = [];
  const pageStarts = [];
  for (const lines of pages) {
    pageStarts.push(blocks.length);
    for (const p of linesToParagraphs(lines.map((text) => ({ text, gap: 0, height: 0 })))) {
      const t = tidy(p);
      if (t) blocks.push({ k: 'p', t });
    }
  }
  return finishChapters({ blocks, chapters: [], pages: pages.length, pageStarts, ocr: true }, title);
}

// Cache : un fichier JSON par livre (empreinte du contenu).
function cacheFile(cacheDir, fingerprint) {
  return path.join(cacheDir, `${fingerprint.slice(0, 32)}.json`);
}

async function readCache(cacheDir, fingerprint) {
  try {
    const data = JSON.parse(await fsp.readFile(cacheFile(cacheDir, fingerprint), 'utf8'));
    return data.version === CACHE_VERSION ? data.book : null;
  } catch {
    return null;
  }
}

async function writeCache(cacheDir, fingerprint, book) {
  await fsp.mkdir(cacheDir, { recursive: true });
  const file = cacheFile(cacheDir, fingerprint);
  await fsp.writeFile(`${file}.tmp`, JSON.stringify({ version: CACHE_VERSION, book }), 'utf8');
  await fsp.rename(`${file}.tmp`, file);
}

// Livre texte prêt à lire : depuis le cache, sinon analysé puis mis en cache.
async function load(file, fingerprint, cacheDir, options) {
  const cached = await readCache(cacheDir, fingerprint);
  if (cached) return cached;
  const book = await extract(file, options);
  if (!book.needsOcr) await writeCache(cacheDir, fingerprint, book);
  return book;
}

function errorCode(error) {
  if (error instanceof MobiError) return error.code === 'drm' ? 'drm' : 'unsupported';
  if (error && error.code === 'drm') return 'drm';
  return 'error';
}

module.exports = {
  extract, load, writeCache, readCache, fromOcrPages, errorCode, pdfMetadata, openPdf,
  htmlToBlocks, textToBlocks, rtfToText, linesToParagraphs, decodeText, finishChapters
};
