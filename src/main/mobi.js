'use strict';

// Lecteur MOBI et AZW3 (formats Kindle sans DRM) : texte HTML, métadonnées EXTH et couverture.
const fs = require('node:fs');

const COMPRESSION_NONE = 1;
const COMPRESSION_PALMDOC = 2;
const COMPRESSION_HUFF = 17480;

class MobiError extends Error {
  constructor(code) {
    super(code);
    this.code = code; // 'invalid', 'drm', 'unsupported'
  }
}

// Décompression PalmDOC (LZ77 simplifié).
function palmdocDecompress(data) {
  const out = [];
  let i = 0;
  while (i < data.length) {
    const c = data[i++];
    if (c === 0 || (c >= 0x09 && c <= 0x7f)) {
      out.push(c);
    } else if (c >= 0x01 && c <= 0x08) {
      for (let k = 0; k < c && i < data.length; k++) out.push(data[i++]);
    } else if (c >= 0x80 && c <= 0xbf) {
      if (i >= data.length) break;
      const pair = ((c << 8) | data[i++]) & 0x3fff;
      const distance = pair >> 3;
      const length = (pair & 0x07) + 3;
      for (let k = 0; k < length; k++) {
        const from = out.length - distance;
        out.push(from >= 0 ? out[from] : 0x20);
      }
    } else {
      out.push(0x20, c ^ 0x80);
    }
  }
  return Buffer.from(out);
}

// Octets de fin ajoutés à chaque enregistrement de texte (indiqués par les « extra data flags »).
function trailingSize(record, flags) {
  const entrySize = (end) => {
    let result = 0;
    let bit = 0;
    let pos = end;
    while (pos > 0) {
      const v = record[pos - 1];
      result |= (v & 0x7f) << bit;
      bit += 7;
      pos -= 1;
      if ((v & 0x80) !== 0 || bit >= 28) break;
    }
    return result;
  };
  let size = 0;
  for (let test = flags >> 1; test; test >>= 1) {
    if (test & 1) size += entrySize(record.length - size);
  }
  if (flags & 1) size += (record[record.length - size - 1] & 0x3) + 1;
  return Math.min(size, record.length);
}

function readMobi(buffer) {
  if (buffer.length < 78 || buffer.toString('latin1', 60, 68) !== 'BOOKMOBI') throw new MobiError('invalid');
  const count = buffer.readUInt16BE(76);
  const offsets = [];
  for (let n = 0; n < count; n++) offsets.push(buffer.readUInt32BE(78 + n * 8));
  const record = (n) => buffer.subarray(offsets[n], n + 1 < count ? offsets[n + 1] : buffer.length);

  const r0 = record(0);
  const compression = r0.readUInt16BE(0);
  const textRecords = r0.readUInt16BE(8);
  const encryption = r0.readUInt16BE(12);
  if (encryption !== 0) throw new MobiError('drm');
  if (compression === COMPRESSION_HUFF) throw new MobiError('unsupported');
  if (compression !== COMPRESSION_NONE && compression !== COMPRESSION_PALMDOC) throw new MobiError('unsupported');
  if (r0.toString('latin1', 16, 20) !== 'MOBI') throw new MobiError('invalid');
  const headerLength = r0.readUInt32BE(20);
  const encoding = r0.readUInt32BE(28);
  const fullNameOffset = r0.readUInt32BE(84);
  const fullNameLength = r0.readUInt32BE(88);
  const firstImage = r0.readUInt32BE(108);
  const exthFlags = r0.readUInt32BE(128);
  const extraFlags = headerLength >= 0xe4 && r0.length >= 244 ? r0.readUInt16BE(242) : 0;
  const decoder = new TextDecoder(encoding === 65001 ? 'utf-8' : 'windows-1252');

  const parts = [];
  for (let n = 1; n <= textRecords && n < count; n++) {
    let data = record(n);
    data = data.subarray(0, data.length - trailingSize(data, extraFlags));
    parts.push(compression === COMPRESSION_PALMDOC ? palmdocDecompress(data) : Buffer.from(data));
  }
  const html = decoder.decode(Buffer.concat(parts));

  const exth = {};
  if (exthFlags & 0x40) {
    const start = 16 + headerLength;
    if (r0.toString('latin1', start, start + 4) === 'EXTH') {
      const items = r0.readUInt32BE(start + 8);
      let pos = start + 12;
      for (let n = 0; n < items && pos + 8 <= r0.length; n++) {
        const type = r0.readUInt32BE(pos);
        const length = r0.readUInt32BE(pos + 4);
        const data = r0.subarray(pos + 8, pos + length);
        (exth[type] ||= []).push(data);
        pos += length;
      }
    }
  }
  const text = (type) => (exth[type] ? exth[type].map((d) => decoder.decode(d)).join(', ') : '');
  let cover = null;
  if (exth[201] && firstImage > 0 && firstImage < 0xffffffff) {
    const index = firstImage + exth[201][0].readUInt32BE(0);
    if (index < count) cover = Buffer.from(record(index));
  }
  return {
    html,
    metadata: {
      title: text(503) || decoder.decode(r0.subarray(fullNameOffset, fullNameOffset + fullNameLength)),
      author: text(100),
      publisher: text(101),
      description: text(103),
      isbn: text(104),
      genre: text(105),
      year: text(106),
      language: text(524)
    },
    cover
  };
}

function openMobi(file) {
  return readMobi(fs.readFileSync(file));
}

module.exports = { readMobi, openMobi, palmdocDecompress, trailingSize, MobiError };
