'use strict';

// Surlignages des livres texte : découpe d'un paragraphe en morceaux surlignés ou non.
// Un passage est repéré par son début et sa fin : { block (paragraphe), offset (caractère) }.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.RenbookHighlights = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const COLORS = ['yellow', 'green', 'blue', 'pink', 'orange'];
  const STYLES = ['background', 'underline'];

  // Partie [from, to[ d'un paragraphe couverte par un surlignage (null si aucune).
  function spanInBlock(highlight, block, length) {
    if (block < highlight.start.block || block > highlight.end.block) return null;
    const from = block === highlight.start.block ? highlight.start.offset : 0;
    const to = block === highlight.end.block ? highlight.end.offset : length;
    const a = Math.max(0, Math.min(length, from));
    const b = Math.max(0, Math.min(length, to));
    return b > a ? { from: a, to: b } : null;
  }

  // Morceaux d'un paragraphe : [{ text, color|null, style, ids }]. Quand des surlignages se
  // chevauchent, le plus récent (identifiant le plus grand) donne sa couleur et son style.
  function segments(text, block, highlights) {
    const length = text.length;
    const spans = [];
    for (const h of highlights) {
      const span = spanInBlock(h, block, length);
      if (span) spans.push({ ...span, id: h.id, color: h.color, style: h.style || 'background' });
    }
    if (!spans.length) return [{ text, color: null, style: null, ids: [] }];
    const cuts = new Set([0, length]);
    for (const s of spans) { cuts.add(s.from); cuts.add(s.to); }
    const points = [...cuts].sort((a, b) => a - b);
    const out = [];
    for (let i = 0; i < points.length - 1; i++) {
      const from = points[i];
      const to = points[i + 1];
      const covering = spans.filter((s) => s.from <= from && s.to >= to);
      const top = covering.reduce((best, s) => (!best || s.id > best.id ? s : best), null);
      const piece = { text: text.slice(from, to), color: top ? top.color : null, style: top ? top.style : null, ids: covering.map((s) => s.id) };
      const last = out[out.length - 1];
      if (last && last.color === piece.color && last.style === piece.style && String(last.ids) === String(piece.ids)) last.text += piece.text;
      else out.push(piece);
    }
    return out;
  }

  // Le surlignage touche-t-il le passage [start, end] (positions de paragraphe et de caractère) ?
  function overlaps(highlight, start, end) {
    const before = (a, b) => a.block < b.block || (a.block === b.block && a.offset < b.offset);
    return before(highlight.start, end) && before(start, highlight.end);
  }

  // Paragraphes touchés par au moins un surlignage, avec leurs couleurs.
  function colorsByBlock(highlights) {
    const map = new Map();
    for (const h of highlights) {
      for (let b = h.start.block; b <= h.end.block; b++) {
        if (b === h.end.block && h.end.offset === 0 && b !== h.start.block) continue;
        if (!map.has(b)) map.set(b, new Set());
        map.get(b).add(h.color);
      }
    }
    return map;
  }

  return { COLORS, STYLES, spanInBlock, segments, overlaps, colorsByBlock };
});
