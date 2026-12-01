'use strict';

// Contrastes des couleurs des thèmes clair et sombre (WCAG AA : 4,5:1 pour le texte).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const css = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'styles.css'), 'utf8');

function luminance(hex) {
  const [r, g, b] = hex.match(/\w\w/g).map((c) => {
    const v = parseInt(c, 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function ratio(a, b) {
  const [l1, l2] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (l1 + 0.05) / (l2 + 0.05);
}

function palette(block) {
  return Object.fromEntries([...block.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1], m[2]]));
}

const light = palette(css.split('@media (prefers-color-scheme: dark)')[0]);
const dark = { ...light, ...palette(css.split('@media (prefers-color-scheme: dark)')[1].split('}')[0] + '}') };

for (const [name, p] of [['clair', light], ['sombre', dark]]) {
  test(`thème ${name} : contrastes suffisants`, () => {
    const pairs = [['text', 'bg'], ['text', 'panel'], ['muted', 'bg'], ['muted', 'panel'], ['accent', 'bg'], ['accent', 'panel'], ['accent-text', 'accent']];
    for (const [fg, bg] of pairs) {
      const r = ratio(p[fg], p[bg]);
      assert.ok(r >= 4.5, `${fg} sur ${bg} : ${r.toFixed(2)}:1`);
    }
  });
}
