'use strict';

// Fabrication de vrais fichiers de test : ZIP (EPUB, DOCX, ODT), PDF et MOBI.
const fs = require('node:fs');
const zlib = require('node:zlib');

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

// PDF texte simple (police Helvetica, encodage WinAnsi), avec un sommaire facultatif.
// pages : [[lignes]] ; une ligne vide = espace entre deux paragraphes.
function writePdf(file, pages, { title = 'Essai', author = 'Auteur', outline = [] } = {}) {
  const objects = [];
  const add = (body) => { objects.push(body); return objects.length; };
  const esc = (s) => s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
  const font = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const contents = pages.map((lines) => {
    const ops = ['BT /F1 12 Tf 72 720 Td 16 TL'];
    for (const line of lines) ops.push(line ? `(${esc(line)}) '` : 'T*');
    ops.push('ET');
    const data = Buffer.from(ops.join('\n'), 'latin1');
    return add(Buffer.concat([Buffer.from(`<< /Length ${data.length} >>\nstream\n`), data, Buffer.from('\nendstream')]));
  });
  const pagesId = objects.length + pages.length + 1;
  const pageIds = contents.map((c) => add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 612 792] /Contents ${c} 0 R /Resources << /Font << /F1 ${font} 0 R >> >> >>`));
  add(`<< /Type /Pages /Kids [${pageIds.map((p) => `${p} 0 R`).join(' ')}] /Count ${pageIds.length} >>`);
  let outlineRef = '';
  if (outline.length) {
    const root = objects.length + 1;
    const ids = outline.map((_, n) => root + 1 + n);
    add(`<< /Type /Outlines /First ${ids[0]} 0 R /Last ${ids[ids.length - 1]} 0 R /Count ${ids.length} >>`);
    outline.forEach(([label, page], n) => {
      add(`<< /Title (${esc(label)}) /Parent ${root} 0 R${n ? ` /Prev ${ids[n - 1]} 0 R` : ''}${n < ids.length - 1 ? ` /Next ${ids[n + 1]} 0 R` : ''} /Dest [${pageIds[page]} 0 R /Fit] >>`);
    });
    outlineRef = ` /Outlines ${root} 0 R`;
  }
  const catalog = add(`<< /Type /Catalog /Pages ${pagesId} 0 R${outlineRef} >>`);
  const info = add(`<< /Title (${esc(title)}) /Author (${esc(author)}) /CreationDate (D:20240115120000) >>`);
  const parts = [Buffer.from('%PDF-1.4\n')];
  let length = parts[0].length;
  const offsets = [];
  objects.forEach((body, n) => {
    offsets.push(length);
    const chunk = Buffer.concat([Buffer.from(`${n + 1} 0 obj\n`), Buffer.isBuffer(body) ? body : Buffer.from(body, 'latin1'), Buffer.from('\nendobj\n')]);
    parts.push(chunk);
    length += chunk.length;
  });
  const xref = [`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`, ...offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`)].join('');
  parts.push(Buffer.from(`${xref}trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R /Info ${info} 0 R >>\nstartxref\n${length}\n%%EOF\n`));
  fs.writeFileSync(file, Buffer.concat(parts));
  return file;
}

// MOBI minimal (texte non compressé, UTF-8) avec métadonnées EXTH et, en option, chiffrement.
function writeMobi(file, html, { title = 'Livre', author = 'Auteur', isbn = '', encryption = 0, compression = 1, raw = null } = {}) {
  const text = raw || Buffer.from(html, 'utf8');
  const records = [];
  for (let i = 0; i < text.length; i += 4096) records.push(text.subarray(i, i + 4096));
  const exthItems = [[100, author], [503, title]].concat(isbn ? [[104, isbn]] : []).map(([type, value]) => {
    const data = Buffer.from(value, 'utf8');
    const head = Buffer.alloc(8);
    head.writeUInt32BE(type, 0); head.writeUInt32BE(data.length + 8, 4);
    return Buffer.concat([head, data]);
  });
  const exthBody = Buffer.concat(exthItems);
  const exth = Buffer.alloc(12);
  exth.write('EXTH', 0, 'latin1'); exth.writeUInt32BE(12 + exthBody.length, 4); exth.writeUInt32BE(exthItems.length, 8);
  const headerLength = 232;
  const r0 = Buffer.alloc(16 + headerLength);
  r0.writeUInt16BE(compression, 0); r0.writeUInt32BE(text.length, 4); r0.writeUInt16BE(records.length, 8); r0.writeUInt16BE(4096, 10); r0.writeUInt16BE(encryption, 12);
  r0.write('MOBI', 16, 'latin1'); r0.writeUInt32BE(headerLength, 20); r0.writeUInt32BE(2, 24); r0.writeUInt32BE(65001, 28);
  const name = Buffer.from(title, 'utf8');
  const record0 = Buffer.concat([r0, exth, exthBody, name, Buffer.alloc(4)]);
  record0.writeUInt32BE(r0.length + exth.length + exthBody.length, 84);
  record0.writeUInt32BE(name.length, 88);
  record0.writeUInt32BE(0xffffffff, 108);
  record0.writeUInt32BE(0x40, 128);
  record0.writeUInt16BE(0, 242);
  const all = [record0, ...records];
  const header = Buffer.alloc(78 + all.length * 8 + 2);
  header.write('Livre de test', 0, 'latin1');
  header.write('BOOKMOBI', 60, 'latin1');
  header.writeUInt16BE(all.length, 76);
  let offset = header.length;
  all.forEach((rec, n) => { header.writeUInt32BE(offset, 78 + n * 8); offset += rec.length; });
  fs.writeFileSync(file, Buffer.concat([header, ...all]));
  return file;
}

module.exports = { writeZip, writePdf, writeMobi };
