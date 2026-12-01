'use strict';

// Découpage du texte en morceaux à lire à voix haute (interface : window.RenbookSpeech ; système : require).
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.RenbookSpeech = api;
}(typeof self !== 'undefined' ? self : this, () => {
  // Morceaux courts (fin de phrase de préférence) : la voix démarre vite, même sur un long paragraphe.
  function splitForSpeech(text, max = 350) {
    const clean = String(text).replace(/\s+/g, ' ').trim();
    if (clean.length <= max) return clean ? [clean] : [];
    const sentences = clean.match(/[^.!?…;:]+[.!?…;:]+["»”)\]]*\s*|[^.!?…;:]+$/g) || [clean];
    const parts = [];
    let current = '';
    for (const sentence of sentences) {
      if ((current + sentence).length > max && current) {
        parts.push(current.trim());
        current = '';
      }
      if (sentence.length > max) {
        // Phrase très longue : coupure aux virgules, sinon aux espaces.
        const words = sentence.split(/(?<=,)\s+|\s+/);
        for (const word of words) {
          if ((current + word).length > max && current) {
            parts.push(current.trim());
            current = '';
          }
          current += `${word} `;
        }
      } else {
        current += sentence;
      }
    }
    if (current.trim()) parts.push(current.trim());
    return parts;
  }

  return { splitForSpeech };
}));
