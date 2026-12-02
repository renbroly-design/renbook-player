'use strict';

// Ligne de temps d'un livre audio : un livre est une suite de fichiers, et ses chapitres sont
// repérés en secondes depuis le début du livre (position « absolue »).
// Utilisé par l'interface (window.RenbookTimeline) et par les tests (require).
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.RenbookTimeline = api;
}(typeof self !== 'undefined' ? self : this, () => {
  // files : [{ duration, title, chapters: [{ title, start, end }] }] (chapitres internes en secondes du fichier)
  // Renvoie { duration, files: [{ ...file, start }], chapters: [{ title, start, end, fileIndex }] }.
  function build(files) {
    let offset = 0;
    const placed = files.map((file) => {
      const start = offset;
      offset += Math.max(0, Number(file.duration) || 0);
      return { ...file, start };
    });
    const chapters = [];
    placed.forEach((file, fileIndex) => {
      const inner = Array.isArray(file.chapters) ? file.chapters.filter((c) => c.end > c.start) : [];
      // Un fichier unique avec ses propres chapitres (M4B, MP3 avec chapitres) : on les reprend.
      // Plusieurs fichiers : chaque fichier est un chapitre, sauf s'il contient lui-même des chapitres.
      if (inner.length > 1 || (inner.length === 1 && files.length === 1)) {
        for (const c of inner) {
          chapters.push({ title: c.title || '', start: file.start + c.start, end: file.start + Math.min(c.end, file.duration), fileIndex });
        }
      } else {
        chapters.push({ title: file.title || '', start: file.start, end: file.start + file.duration, fileIndex });
      }
    });
    return { duration: offset, files: placed, chapters };
  }

  function clamp(position, timeline) {
    return Math.max(0, Math.min(Number(position) || 0, timeline.duration));
  }

  // Position absolue → fichier et position dans ce fichier.
  function locate(position, timeline) {
    const p = clamp(position, timeline);
    const { files } = timeline;
    for (let i = files.length - 1; i >= 0; i--) {
      if (p >= files[i].start) {
        return { fileIndex: i, offset: Math.min(p - files[i].start, files[i].duration) };
      }
    }
    return { fileIndex: 0, offset: 0 };
  }

  function chapterAt(position, timeline) {
    const { chapters } = timeline;
    for (let i = chapters.length - 1; i >= 0; i--) {
      if (position >= chapters[i].start - 0.001) return i;
    }
    return 0;
  }

  // Comme sur un lecteur classique : « chapitre précédent » revient d'abord au début du chapitre
  // en cours si l'on y est depuis plus de quelques secondes.
  function previousChapterStart(position, timeline, threshold = 3) {
    const index = chapterAt(position, timeline);
    const chapter = timeline.chapters[index];
    if (!chapter) return { index: 0, start: 0 };
    if (position - chapter.start > threshold || index === 0) return { index, start: chapter.start };
    return { index: index - 1, start: timeline.chapters[index - 1].start };
  }

  function nextChapterStart(position, timeline) {
    const index = chapterAt(position, timeline);
    const next = timeline.chapters[index + 1];
    return next ? { index: index + 1, start: next.start } : null;
  }

  // Après une longue pause, on revient un peu en arrière pour retrouver le fil.
  function autoRewind(position, pausedForMs, { seconds = 10, afterMs = 5 * 60 * 1000 } = {}) {
    if (!seconds || pausedForMs < afterMs) return position;
    return Math.max(0, position - seconds);
  }

  // Saut des silences : dans un silence assez long, on va presque à sa fin. On garde une courte marge
  // de chaque côté, pour que la phrase ne soit pas coupée. Renvoie la nouvelle position, ou null.
  function silenceSkipTarget(time, silences, { margin = 0.3, min = 1 } = {}) {
    if (!Array.isArray(silences)) return null;
    for (const [start, end] of silences) {
      if (end - start < min) continue;
      if (time >= start + margin && time < end - margin - 0.05) return end - margin;
      if (start > time) break;
    }
    return null;
  }

  // Découpe en heures, minutes, secondes (arrondi à la seconde).
  function parts(totalSeconds) {
    const s = Math.max(0, Math.round(Number(totalSeconds) || 0));
    return { hours: Math.floor(s / 3600), minutes: Math.floor((s % 3600) / 60), seconds: s % 60 };
  }

  // Affichage compact : 5:03 ou 1:05:03.
  function clock(totalSeconds) {
    const { hours, minutes, seconds } = parts(totalSeconds);
    const pad = (n) => String(n).padStart(2, '0');
    return hours ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${minutes}:${pad(seconds)}`;
  }

  return { build, clamp, locate, chapterAt, previousChapterStart, nextChapterStart, autoRewind, silenceSkipTarget, parts, clock };
}));
