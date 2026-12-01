#!/usr/bin/env node
'use strict';
// Faux Piper pour les essais sous Linux : même interface (--json-input), produit un WAV
// (un bip dont la durée dépend de la longueur du texte) et écrit son chemin sur la sortie.
const fs = require('node:fs');
const readline = require('node:readline');

function wav(seconds, rate = 16000) {
  const samples = Math.max(1, Math.round(seconds * rate));
  const data = Buffer.alloc(samples * 2);
  for (let i = 0; i < samples; i++) data.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 440 * i) / rate) * 3000), i * 2);
  const header = Buffer.alloc(44);
  header.write('RIFF', 0); header.writeUInt32LE(36 + data.length, 4); header.write('WAVE', 8);
  header.write('fmt ', 12); header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24); header.writeUInt32LE(rate * 2, 28); header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34);
  header.write('data', 36); header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

const rl = readline.createInterface({ input: process.stdin });
rl.on('line', (line) => {
  if (!line.trim()) return;
  const { text, output_file: out } = JSON.parse(line);
  fs.writeFileSync(out, wav(Math.min(3, 0.4 + text.length / 60)));
  process.stdout.write(`${out}\n`);
});
