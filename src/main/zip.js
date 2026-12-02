'use strict';

// Lecteur ZIP minimal (EPUB, DOCX et ODT sont des archives ZIP) : liste et extraction de fichiers.
const fs = require('node:fs');
const zlib = require('node:zlib');

const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;
const MAX_ENTRY = 64 * 1024 * 1024; // garde-fou : on n'extrait jamais plus de 64 Mo d'un coup

class ZipFile {
  constructor(buffer) {
    this.buffer = buffer;
    this.entries = new Map();
    this.readDirectory();
  }

  static open(file) {
    return new ZipFile(fs.readFileSync(file));
  }

  readDirectory() {
    const buf = this.buffer;
    // Fin de l'archive : signature cherchée dans les derniers 64 Ko (commentaire éventuel).
    let eocd = -1;
    for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
      if (buf.readUInt32LE(i) === EOCD) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('zip');
    const count = buf.readUInt16LE(eocd + 10);
    let offset = buf.readUInt32LE(eocd + 16);
    for (let n = 0; n < count; n++) {
      if (buf.readUInt32LE(offset) !== CENTRAL) throw new Error('zip');
      const method = buf.readUInt16LE(offset + 10);
      const compressedSize = buf.readUInt32LE(offset + 20);
      const size = buf.readUInt32LE(offset + 24);
      const nameLength = buf.readUInt16LE(offset + 28);
      const extraLength = buf.readUInt16LE(offset + 30);
      const commentLength = buf.readUInt16LE(offset + 32);
      const localOffset = buf.readUInt32LE(offset + 42);
      const name = buf.toString('utf8', offset + 46, offset + 46 + nameLength);
      this.entries.set(name, { method, compressedSize, size, localOffset });
      offset += 46 + nameLength + extraLength + commentLength;
    }
  }

  has(name) {
    return this.entries.has(name);
  }

  // Recherche sans tenir compte des majuscules (certains EPUB sont mal formés).
  find(name) {
    if (this.entries.has(name)) return name;
    const lower = name.toLowerCase();
    return [...this.entries.keys()].find((k) => k.toLowerCase() === lower) || null;
  }

  read(name) {
    const key = this.find(name);
    if (!key) return null;
    const entry = this.entries.get(key);
    if (entry.size > MAX_ENTRY) return null;
    const buf = this.buffer;
    const local = entry.localOffset;
    if (buf.readUInt32LE(local) !== LOCAL) throw new Error('zip');
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const data = buf.subarray(start, start + entry.compressedSize);
    if (entry.method === 0) return Buffer.from(data);
    if (entry.method === 8) return zlib.inflateRawSync(data, { maxOutputLength: MAX_ENTRY });
    return null;
  }

  text(name) {
    const data = this.read(name);
    return data ? data.toString('utf8') : null;
  }
}

// Écriture d'une archive ZIP (sauvegardes). entries : [{ name, data: Buffer }].
function writeZip(file, entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const packed = zlib.deflateRawSync(data);
    const crc = zlib.crc32(data);
    const nameBuf = Buffer.from(name, 'utf8');
    const local = Buffer.alloc(30);
    local.writeUInt32LE(LOCAL, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6); local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc, 14); local.writeUInt32LE(packed.length, 18); local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(CENTRAL, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10); central.writeUInt32LE(crc, 16); central.writeUInt32LE(packed.length, 20);
    central.writeUInt32LE(data.length, 24); central.writeUInt16LE(nameBuf.length, 28); central.writeUInt32LE(offset, 42);
    locals.push(local, nameBuf, packed);
    centrals.push(central, nameBuf);
    offset += 30 + nameBuf.length + packed.length;
  }
  const size = centrals.reduce((n, b) => n + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(EOCD, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(size, 12); end.writeUInt32LE(offset, 16);
  fs.writeFileSync(file, Buffer.concat([...locals, ...centrals, end]));
  return file;
}

module.exports = { ZipFile, writeZip };
