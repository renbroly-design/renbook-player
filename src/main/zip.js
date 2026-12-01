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

module.exports = { ZipFile };
