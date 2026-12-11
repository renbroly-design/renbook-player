'use strict';

// Bibliothèque : chaque livre est un LIEN vers son fichier (ou dossier) d'origine, jamais une copie.
// Stockage SQLite (module node:sqlite intégré à Electron, aucune dépendance native à compiler).
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const AUDIO_EXTENSIONS = ['.mp3', '.m4a', '.m4b', '.aac', '.ogg', '.oga', '.opus', '.flac', '.wav', '.wma', '.mka', '.mp4', '.webm', '.aiff', '.aif', '.ac3', '.amr'];
const TEXT_EXTENSIONS = ['.epub', '.pdf', '.txt', '.docx', '.odt', '.rtf', '.html', '.htm', '.md', '.markdown', '.fb2', '.mobi', '.azw3'];
// Formats toujours protégés par DRM : on le dit clairement au lieu d'échouer en silence.
const DRM_EXTENSIONS = ['.aax', '.aaxc', '.m4p', '.azw', '.kfx', '.acsm'];

const SAMPLE_BYTES = 64 * 1024;

const collator = new Intl.Collator('fr', { numeric: true, sensitivity: 'base' });

function extensionOf(file) {
  return path.extname(file).toLowerCase();
}

function kindOfFile(file) {
  const ext = extensionOf(file);
  if (DRM_EXTENSIONS.includes(ext)) return 'drm';
  if (AUDIO_EXTENSIONS.includes(ext)) return 'audio';
  if (TEXT_EXTENSIONS.includes(ext)) return 'text';
  return null;
}

// Clé de comparaison d'un chemin : Windows ne distingue pas majuscules et minuscules.
function pathKey(p, platform = process.platform) {
  const resolved = path.resolve(p);
  return platform === 'win32' ? resolved.toLowerCase() : resolved;
}

// Titre lisible tiré d'un nom de fichier ou de dossier : « Le_Petit-Prince.mp3 » → « Le Petit-Prince ».
function titleFromName(name) {
  const base = name.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim();
  return base || name;
}

// Pour la recherche : sans accents ni majuscules.
function fold(text) {
  return String(text || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

// Empreinte partielle : taille + début + fin du fichier. Rapide même sur de gros livres audio.
async function sampleHash(hash, file, size) {
  const handle = await fsp.open(file, 'r');
  try {
    const head = Buffer.alloc(Math.min(SAMPLE_BYTES, size));
    await handle.read(head, 0, head.length, 0);
    hash.update(head);
    if (size > SAMPLE_BYTES) {
      const tail = Buffer.alloc(Math.min(SAMPLE_BYTES, size - SAMPLE_BYTES));
      await handle.read(tail, 0, tail.length, size - tail.length);
      hash.update(tail);
    }
  } finally {
    await handle.close();
  }
}

async function fingerprintFiles(files) {
  const hash = crypto.createHash('sha256');
  let total = 0;
  for (const file of files) {
    const { size } = await fsp.stat(file);
    total += size;
    hash.update(`${size}:`);
    await sampleHash(hash, file, size);
  }
  return { fingerprint: hash.digest('hex'), size: total };
}

// Fichiers audio d'un dossier (sous-dossiers compris, pour CD1, CD2…), dans l'ordre naturel des noms.
async function audioFilesIn(folder) {
  const found = [];
  const walk = async (dir, depth) => {
    const entries = await fsp.readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory() && depth < 3) await walk(full, depth + 1);
      else if (entry.isFile() && kindOfFile(entry.name) === 'audio') found.push(full);
    }
  };
  await walk(folder, 0);
  // Les fichiers posés directement dans le dossier passent avant ceux des sous-dossiers (CD1, CD2…).
  return found.sort((a, b) => {
    const ra = path.relative(folder, a);
    const rb = path.relative(folder, b);
    const da = path.dirname(ra);
    const db = path.dirname(rb);
    if (da !== db && (da === '.' || db === '.')) return da === '.' ? -1 : 1;
    return collator.compare(ra, rb);
  });
}

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS books (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL CHECK (kind IN ('audio', 'text')),
    source TEXT NOT NULL CHECK (source IN ('file', 'folder')),
    path TEXT NOT NULL,
    path_key TEXT NOT NULL UNIQUE,
    fingerprint TEXT NOT NULL,
    size INTEGER NOT NULL DEFAULT 0,
    title TEXT NOT NULL,
    author TEXT NOT NULL DEFAULT '',
    narrator TEXT NOT NULL DEFAULT '',
    series TEXT NOT NULL DEFAULT '',
    series_index REAL,
    isbn TEXT NOT NULL DEFAULT '',
    added_at INTEGER NOT NULL,
    last_played_at INTEGER,
    progress REAL NOT NULL DEFAULT 0,
    finished INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS books_fingerprint ON books (fingerprint);
  CREATE TABLE IF NOT EXISTS book_files (
    book_id INTEGER NOT NULL REFERENCES books (id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    path TEXT NOT NULL,
    PRIMARY KEY (book_id, position)
  );
`;

// Évolutions de la base, appliquées dans l'ordre au démarrage (PRAGMA user_version).
const MIGRATIONS = [
  // 1 : création (SCHEMA ci-dessus)
  () => {},
  // 2 : lecture — position, durée, volume et vitesse par livre ; durée et chapitres par fichier.
  (db) => db.exec(`
    ALTER TABLE books ADD COLUMN position REAL NOT NULL DEFAULT 0;
    ALTER TABLE books ADD COLUMN duration REAL;
    ALTER TABLE books ADD COLUMN volume INTEGER;
    ALTER TABLE books ADD COLUMN speed REAL;
    ALTER TABLE book_files ADD COLUMN duration REAL;
    ALTER TABLE book_files ADD COLUMN chapters TEXT;
    ALTER TABLE book_files ADD COLUMN title TEXT;
  `),
  // 3 : métadonnées complètes et couverture ; « edited » = modifiées à la main (jamais écrasées).
  (db) => db.exec(`
    ALTER TABLE books ADD COLUMN publisher TEXT NOT NULL DEFAULT '';
    ALTER TABLE books ADD COLUMN year TEXT NOT NULL DEFAULT '';
    ALTER TABLE books ADD COLUMN language TEXT NOT NULL DEFAULT '';
    ALTER TABLE books ADD COLUMN genre TEXT NOT NULL DEFAULT '';
    ALTER TABLE books ADD COLUMN description TEXT NOT NULL DEFAULT '';
    ALTER TABLE books ADD COLUMN cover TEXT;
    ALTER TABLE books ADD COLUMN metadata_read INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE books ADD COLUMN edited INTEGER NOT NULL DEFAULT 0;
    CREATE INDEX IF NOT EXISTS books_isbn ON books (isbn);
  `),
  // 4 : signets et notes. position : secondes (livre audio) ou position dans le texte (livre texte).
  (db) => db.exec(`
    CREATE TABLE bookmarks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      book_id INTEGER NOT NULL REFERENCES books (id) ON DELETE CASCADE,
      position REAL NOT NULL,
      title TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL
    );
    CREATE INDEX bookmarks_book ON bookmarks (book_id, position);
  `),
  // 5 : silences de chaque fichier (saut des silences), analysés une fois.
  (db) => db.exec('ALTER TABLE book_files ADD COLUMN silences TEXT;'),
  // 6 : passages surlignés des livres texte. Début et fin : paragraphe (block) et caractère (offset).
  (db) => db.exec(`
    CREATE TABLE highlights (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      book_id INTEGER NOT NULL REFERENCES books (id) ON DELETE CASCADE,
      block_start INTEGER NOT NULL,
      offset_start INTEGER NOT NULL,
      block_end INTEGER NOT NULL,
      offset_end INTEGER NOT NULL,
      color TEXT NOT NULL,
      excerpt TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL
    );
    CREATE INDEX highlights_book ON highlights (book_id, block_start, offset_start);
  `),
  // 7 : style du surlignage, couleur en fond ou soulignement.
  (db) => db.exec("ALTER TABLE highlights ADD COLUMN style TEXT NOT NULL DEFAULT 'background';")
];

const HIGHLIGHT_COLORS = ['yellow', 'green', 'blue', 'pink', 'orange'];
const HIGHLIGHT_STYLES = ['background', 'underline'];
const MAX_EXCERPT = 1000;

function highlightRow(row) {
  return {
    id: row.id, bookId: row.book_id, start: { block: row.block_start, offset: row.offset_start },
    end: { block: row.block_end, offset: row.offset_end }, color: row.color, style: row.style, excerpt: row.excerpt, createdAt: row.created_at
  };
}

// Début avant fin, valeurs entières positives ; null si le passage est vide ou invalide.
function normalizeSpan(start, end) {
  const point = (p) => (p && Number.isInteger(p.block) && Number.isInteger(p.offset) && p.block >= 0 && p.offset >= 0 ? { block: p.block, offset: p.offset } : null);
  let a = point(start);
  let b = point(end);
  if (!a || !b) return null;
  if (b.block < a.block || (b.block === a.block && b.offset < a.offset)) [a, b] = [b, a];
  if (a.block === b.block && a.offset === b.offset) return null;
  return { start: a, end: b };
}

const MAX_BOOKMARK_TITLE = 300;
const MAX_NOTE = 20000;

function bookmarkRow(row) {
  return { id: row.id, bookId: row.book_id, position: row.position, title: row.title, note: row.note, createdAt: row.created_at };
}

// Champs de métadonnées modifiables, et leur colonne dans la base.
const META_COLUMNS = {
  title: 'title', author: 'author', narrator: 'narrator', series: 'series', seriesIndex: 'series_index',
  publisher: 'publisher', year: 'year', language: 'language', genre: 'genre', description: 'description', isbn: 'isbn'
};

function metaValues(meta, fallbackTitle) {
  const out = {};
  for (const [field, column] of Object.entries(META_COLUMNS)) {
    let value = meta[field];
    if (field === 'seriesIndex') value = typeof value === 'number' && Number.isFinite(value) ? value : null;
    else value = typeof value === 'string' ? value.trim().slice(0, field === 'description' ? 4000 : 500) : '';
    out[column] = value;
  }
  if (!out.title) out.title = fallbackTitle;
  return out;
}

function migrate(db) {
  const current = db.prepare('PRAGMA user_version').get().user_version;
  for (let version = current; version < MIGRATIONS.length; version++) {
    db.exec('BEGIN');
    try {
      MIGRATIONS[version](db);
      db.exec(`PRAGMA user_version = ${version + 1}`);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
}

function rowToBook(row, exists) {
  return {
    id: row.id,
    kind: row.kind,
    source: row.source,
    path: row.path,
    fingerprint: row.fingerprint,
    size: row.size,
    title: row.title,
    author: row.author,
    narrator: row.narrator,
    series: row.series,
    seriesIndex: row.series_index,
    isbn: row.isbn,
    addedAt: row.added_at,
    lastPlayedAt: row.last_played_at,
    progress: row.progress,
    finished: Boolean(row.finished),
    position: row.position ?? 0,
    duration: row.duration ?? null,
    volume: row.volume ?? null,
    speed: row.speed ?? null,
    publisher: row.publisher ?? '',
    year: row.year ?? '',
    language: row.language ?? '',
    genre: row.genre ?? '',
    description: row.description ?? '',
    cover: row.cover && exists(row.cover) ? row.cover : null,
    metadataRead: Boolean(row.metadata_read),
    edited: Boolean(row.edited),
    fileCount: row.file_count ?? 1,
    missing: !exists(row.path)
  };
}

// Filtre, recherche et tri : fonction pure, testée séparément.
function filterAndSort(books, { search = '', filter = 'all', sort = 'title' } = {}) {
  const needle = fold(search).trim();
  const words = needle ? needle.split(/\s+/) : [];
  const matchesFilter = {
    'all': () => true,
    'in-progress': (b) => b.progress > 0 && !b.finished,
    'finished': (b) => b.finished,
    'unread': (b) => b.progress === 0 && !b.finished,
    'audio': (b) => b.kind === 'audio',
    'text': (b) => b.kind === 'text'
  }[filter] || (() => true);

  const result = books.filter((b) => {
    if (!matchesFilter(b)) return false;
    if (!words.length) return true;
    const haystack = fold([b.title, b.author, b.narrator, b.series].join(' '));
    return words.every((w) => haystack.includes(w));
  });

  const byTitle = (a, b) => collator.compare(a.title, b.title);
  const comparators = {
    'title': byTitle,
    'author': (a, b) => {
      // Les livres sans auteur à la fin.
      if (!a.author !== !b.author) return a.author ? -1 : 1;
      return collator.compare(a.author, b.author) || byTitle(a, b);
    },
    'series': (a, b) => {
      if (!a.series !== !b.series) return a.series ? -1 : 1;
      return collator.compare(a.series, b.series)
        || (a.seriesIndex ?? Infinity) - (b.seriesIndex ?? Infinity)
        || byTitle(a, b);
    },
    'added': (a, b) => b.addedAt - a.addedAt || byTitle(a, b),
    'last-played': (a, b) => (b.lastPlayedAt ?? -1) - (a.lastPlayedAt ?? -1) || byTitle(a, b)
  };
  return result.sort(comparators[sort] || byTitle);
}

class Library {
  constructor(file, { platform = process.platform, now = () => Date.now(), readMetadata = null } = {}) {
    if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    this.db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;');
    this.db.exec(SCHEMA);
    migrate(this.db);
    this.platform = platform;
    this.now = now;
    this.readMetadata = readMetadata; // async (info) → métadonnées ; absent dans certains tests
  }

  close() {
    this.db.close();
  }

  exists(p) {
    try { fs.accessSync(p); return true; } catch { return false; }
  }

  all() {
    const rows = this.db.prepare(`
      SELECT books.*, (SELECT COUNT(*) FROM book_files WHERE book_id = books.id) AS file_count
      FROM books`).all();
    return rows.map((row) => rowToBook(row, (p) => this.exists(p)));
  }

  get(id) {
    const row = this.db.prepare(`
      SELECT books.*, (SELECT COUNT(*) FROM book_files WHERE book_id = books.id) AS file_count
      FROM books WHERE id = ?`).get(id);
    return row ? rowToBook(row, (p) => this.exists(p)) : null;
  }

  files(id) {
    return this.db.prepare('SELECT path FROM book_files WHERE book_id = ? ORDER BY position').all(id).map((r) => r.path);
  }

  query(options) {
    const books = this.all();
    return { total: books.length, books: filterAndSort(books, options) };
  }

  findDuplicate(key, fingerprint) {
    return this.db.prepare('SELECT id, title FROM books WHERE path_key = ? OR fingerprint = ? LIMIT 1').get(key, fingerprint) || null;
  }

  // Analyse un chemin choisi par l'utilisateur : fichier audio, fichier texte ou dossier de livre audio.
  async describe(target) {
    const stat = await fsp.stat(target);
    const name = path.basename(target);
    if (stat.isDirectory()) {
      const files = await audioFilesIn(target);
      if (!files.length) return { status: 'unsupported', name };
      const { fingerprint, size } = await fingerprintFiles(files);
      return { status: 'ok', kind: 'audio', source: 'folder', path: target, files, fingerprint, size, title: titleFromName(name), name };
    }
    const kind = kindOfFile(target);
    if (kind === 'drm') return { status: 'drm', name };
    if (!kind) return { status: 'unsupported', name };
    const { fingerprint, size } = await fingerprintFiles([target]);
    return { status: 'ok', kind, source: 'file', path: target, files: [target], fingerprint, size, title: titleFromName(name), name };
  }

  // Importe une liste de chemins. Renvoie un compte rendu détaillé pour l'annonce NVDA.
  async importPaths(paths) {
    const report = { added: [], relocated: [], duplicates: [], drm: [], unsupported: [], errors: [] };
    for (const target of paths) {
      let info;
      try {
        info = await this.describe(target);
      } catch {
        report.errors.push({ name: path.basename(target) });
        continue;
      }
      if (info.status !== 'ok') {
        report[info.status].push({ name: info.name });
        continue;
      }
      const key = pathKey(target, this.platform);
      const duplicate = this.findDuplicate(key, info.fingerprint);
      if (duplicate) {
        // Même livre qu'un livre devenu introuvable (déplacé) : on met simplement son lien à jour.
        const existing = this.get(duplicate.id);
        if (existing && existing.missing && existing.kind === info.kind && existing.source === info.source) {
          const moved = await this.relocate(duplicate.id, target);
          if (moved.status === 'ok') {
            report.relocated.push({ id: duplicate.id, title: duplicate.title });
            continue;
          }
        }
        report.duplicates.push({ name: info.name, existingTitle: duplicate.title, id: duplicate.id });
        continue;
      }
      const meta = this.readMetadata ? await this.readMetadata(info) : null;
      // Même ISBN qu'un livre déjà présent : même édition, donc doublon.
      if (meta && meta.isbn) {
        const sameIsbn = this.db.prepare('SELECT id, title FROM books WHERE isbn = ? AND kind = ? LIMIT 1').get(meta.isbn, info.kind);
        if (sameIsbn) {
          report.duplicates.push({ name: info.name, existingTitle: sameIsbn.title, id: sameIsbn.id });
          continue;
        }
      }
      const id = this.insert(target, key, info, meta);
      report.added.push({ id, title: (meta && meta.title) || info.title });
    }
    return report;
  }

  insert(target, key, info, meta) {
    this.db.exec('BEGIN');
    try {
      const { lastInsertRowid } = this.db.prepare(`
        INSERT INTO books (kind, source, path, path_key, fingerprint, size, title, added_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(info.kind, info.source, path.resolve(target), key, info.fingerprint, info.size, info.title, this.now());
      if (meta) this.writeMetadata(Number(lastInsertRowid), meta, info.title);
      const addFile = this.db.prepare('INSERT INTO book_files (book_id, position, path) VALUES (?, ?, ?)');
      info.files.forEach((file, index) => addFile.run(lastInsertRowid, index, path.resolve(file)));
      this.db.exec('COMMIT');
      return Number(lastInsertRowid);
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  writeMetadata(id, meta, fallbackTitle) {
    const values = metaValues(meta, fallbackTitle);
    const columns = Object.keys(values);
    this.db.prepare(`UPDATE books SET ${columns.map((c) => `${c} = ?`).join(', ')}, cover = ?, metadata_read = 1 WHERE id = ?`)
      .run(...columns.map((c) => values[c]), meta.cover || null, id);
  }

  // Modification à la main depuis le panneau Métadonnées : ces valeurs ne seront plus écrasées.
  updateMetadata(id, fields) {
    const book = this.get(id);
    if (!book) return null;
    const merged = {};
    for (const field of Object.keys(META_COLUMNS)) merged[field] = field in (fields || {}) ? fields[field] : book[field];
    const values = metaValues(merged, book.title);
    const columns = Object.keys(values);
    this.db.prepare(`UPDATE books SET ${columns.map((c) => `${c} = ?`).join(', ')}, edited = 1 WHERE id = ?`)
      .run(...columns.map((c) => values[c]), id);
    return this.get(id);
  }

  // Relit les métadonnées depuis le fichier d'origine (annule les modifications à la main).
  async rereadMetadata(id) {
    const book = this.get(id);
    if (!book || book.missing || !this.readMetadata) return null;
    const info = await this.describe(book.path);
    if (info.status !== 'ok') return null;
    const meta = await this.readMetadata(info);
    this.writeMetadata(id, meta, info.title);
    this.db.prepare('UPDATE books SET edited = 0 WHERE id = ?').run(id);
    return this.get(id);
  }

  // --- Signets et notes ---------------------------------------------------------
  addBookmark(bookId, { position, title = '', note = '' }) {
    if (!this.get(bookId)) return null;
    const pos = Math.max(0, Number(position) || 0);
    const { lastInsertRowid } = this.db.prepare('INSERT INTO bookmarks (book_id, position, title, note, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(bookId, pos, String(title).trim().slice(0, MAX_BOOKMARK_TITLE), String(note).trim().slice(0, MAX_NOTE), this.now());
    return this.bookmark(Number(lastInsertRowid));
  }

  bookmark(id) {
    const row = this.db.prepare('SELECT * FROM bookmarks WHERE id = ?').get(id);
    return row ? bookmarkRow(row) : null;
  }

  // Dans l'ordre du livre.
  bookmarks(bookId) {
    return this.db.prepare('SELECT * FROM bookmarks WHERE book_id = ? ORDER BY position, id').all(bookId).map(bookmarkRow);
  }

  updateBookmark(id, { title, note }) {
    const current = this.bookmark(id);
    if (!current) return null;
    const newTitle = typeof title === 'string' ? title.trim().slice(0, MAX_BOOKMARK_TITLE) : current.title;
    const newNote = typeof note === 'string' ? note.trim().slice(0, MAX_NOTE) : current.note;
    this.db.prepare('UPDATE bookmarks SET title = ?, note = ? WHERE id = ?').run(newTitle || current.title, newNote, id);
    return this.bookmark(id);
  }

  deleteBookmark(id) {
    return this.db.prepare('DELETE FROM bookmarks WHERE id = ?').run(id).changes > 0;
  }

  // --- Surlignages (livres texte) ---
  highlights(bookId) {
    return this.db.prepare('SELECT * FROM highlights WHERE book_id = ? ORDER BY block_start, offset_start, id').all(bookId).map(highlightRow);
  }

  highlight(id) {
    const row = this.db.prepare('SELECT * FROM highlights WHERE id = ?').get(id);
    return row ? highlightRow(row) : null;
  }

  addHighlight(bookId, { start, end, color, style = 'background', excerpt = '' }) {
    const book = this.get(bookId);
    if (!book || book.kind !== 'text' || !HIGHLIGHT_COLORS.includes(color) || !HIGHLIGHT_STYLES.includes(style)) return null;
    const span = normalizeSpan(start, end);
    if (!span) return null;
    const { lastInsertRowid } = this.db.prepare(`INSERT INTO highlights (book_id, block_start, offset_start, block_end, offset_end, color, style, excerpt, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(bookId, span.start.block, span.start.offset, span.end.block, span.end.offset, color, style,
      String(excerpt).replace(/\s+/g, ' ').trim().slice(0, MAX_EXCERPT), this.now());
    return this.highlight(Number(lastInsertRowid));
  }

  updateHighlight(id, { color, style }) {
    const current = this.highlight(id);
    if (!current) return null;
    const nextColor = color === undefined ? current.color : color;
    const nextStyle = style === undefined ? current.style : style;
    if (!HIGHLIGHT_COLORS.includes(nextColor) || !HIGHLIGHT_STYLES.includes(nextStyle)) return null;
    this.db.prepare('UPDATE highlights SET color = ?, style = ? WHERE id = ?').run(nextColor, nextStyle, id);
    return this.highlight(id);
  }

  deleteHighlight(id) {
    return this.db.prepare('DELETE FROM highlights WHERE id = ?').run(id).changes > 0;
  }

  // Livres importés avant la lecture des métadonnées (étapes 2 et 3) : à compléter.
  pendingMetadata() {
    return this.all().filter((b) => !b.metadataRead && !b.missing && !b.edited).map((b) => b.id);
  }

  // Prépare un livre pour la lecture : durée et chapitres de chaque fichier, analysés une seule fois
  // puis gardés dans la base. probe(file) → { duration, chapters, tags }.
  async prepareForPlayback(id, probe) {
    const book = this.get(id);
    if (!book) return null;
    const rows = this.db.prepare('SELECT position, path, duration, chapters, title FROM book_files WHERE book_id = ? ORDER BY position').all(id);
    const update = this.db.prepare('UPDATE book_files SET duration = ?, chapters = ?, title = ? WHERE book_id = ? AND position = ?');
    const files = [];
    for (const row of rows) {
      let { duration, chapters, title } = row;
      if (duration == null) {
        const info = await probe(row.path);
        duration = info.duration;
        chapters = JSON.stringify(info.chapters);
        title = info.tags.title || titleFromName(path.basename(row.path));
        update.run(duration, chapters, title, id, row.position);
      }
      files.push({ index: row.position, path: row.path, duration, title, chapters: JSON.parse(chapters || '[]') });
    }
    const total = files.reduce((sum, f) => sum + (f.duration || 0), 0);
    if (book.duration !== total) this.db.prepare('UPDATE books SET duration = ? WHERE id = ?').run(total, id);
    return { book: { ...book, duration: total }, files };
  }

  // Silences d'un fichier du livre : analysés une seule fois (detect(file) → [[début, fin]]), puis gardés.
  async fileSilences(bookId, index, detect) {
    const row = this.db.prepare('SELECT path, silences FROM book_files WHERE book_id = ? AND position = ?').get(bookId, index);
    if (!row) return null;
    if (row.silences) return JSON.parse(row.silences);
    const silences = await detect(row.path);
    this.db.prepare('UPDATE book_files SET silences = ? WHERE book_id = ? AND position = ?').run(JSON.stringify(silences), bookId, index);
    return silences;
  }

  // Livre texte : sa « durée » est son nombre de blocs (titres et paragraphes).
  setTextLength(id, count) {
    this.db.prepare('UPDATE books SET duration = ? WHERE id = ?').run(count, id);
  }

  // Mémoire de lecture : position, progression, volume et vitesse du livre.
  savePlayback(id, { position, volume, speed, finished }) {
    const book = this.get(id);
    if (!book) return false;
    const duration = book.duration || 0;
    const pos = Math.max(0, Math.min(Number(position) || 0, duration || Infinity));
    const done = Boolean(finished) || (duration > 0 && pos >= duration - 1);
    const progress = done ? 1 : (duration > 0 ? pos / duration : 0);
    this.db.prepare(`
      UPDATE books SET position = ?, progress = ?, finished = ?, last_played_at = ?,
        volume = COALESCE(?, volume), speed = COALESCE(?, speed)
      WHERE id = ?`).run(pos, progress, done ? 1 : 0, this.now(),
      Number.isInteger(volume) ? volume : null, typeof speed === 'number' ? speed : null, id);
    return true;
  }

  // Retire le livre de la bibliothèque. Le fichier d'origine n'est jamais touché.
  remove(id) {
    return this.db.prepare('DELETE FROM books WHERE id = ?').run(id).changes > 0;
  }

  // Nouveau chemin pour un livre introuvable : position de lecture et notes sont conservées
  // (même identifiant). Le nouvel emplacement doit être du même genre que l'ancien.
  async relocate(id, target) {
    const book = this.get(id);
    if (!book) return { status: 'not-found' };
    let info;
    try { info = await this.describe(target); } catch { return { status: 'error' }; }
    if (info.status !== 'ok') return { status: info.status };
    if (info.kind !== book.kind || info.source !== book.source) return { status: 'mismatch' };
    const key = pathKey(target, this.platform);
    const other = this.db.prepare('SELECT id, title FROM books WHERE path_key = ? AND id <> ?').get(key, id);
    if (other) return { status: 'duplicate', existingTitle: other.title };
    this.db.exec('BEGIN');
    try {
      this.db.prepare('UPDATE books SET path = ?, path_key = ?, fingerprint = ?, size = ? WHERE id = ?')
        .run(path.resolve(target), key, info.fingerprint, info.size, id);
      this.db.prepare('DELETE FROM book_files WHERE book_id = ?').run(id);
      const addFile = this.db.prepare('INSERT INTO book_files (book_id, position, path) VALUES (?, ?, ?)');
      info.files.forEach((file, index) => addFile.run(id, index, path.resolve(file)));
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
    return { status: 'ok', book: this.get(id) };
  }
}

module.exports = {
  Library, filterAndSort, titleFromName, pathKey, kindOfFile, audioFilesIn, fold,
  AUDIO_EXTENSIONS, TEXT_EXTENSIONS, DRM_EXTENSIONS, HIGHLIGHT_COLORS, HIGHLIGHT_STYLES, normalizeSpan
};
