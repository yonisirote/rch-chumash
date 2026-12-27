import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { execFileSync } from 'node:child_process';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const CORPUS_DIR = path.join(ROOT, 'הרב חיים הירשנזון');
const DATA_DIR = path.join(ROOT, 'data');
const DB_PATH = path.join(DATA_DIR, 'corpus.sqlite');
const MANIFEST_PATH = path.join(DATA_DIR, 'manifest.json');

fs.mkdirSync(DATA_DIR, { recursive: true });

// Categorize each book in Rabbi Chaim Hirschensohn's corpus
function classifyBook(relPath) {
  const name = relPath.replace(/\.pdf$/i, '');
  if (relPath.startsWith('נמוקי רשי')) {
    return { category: 'תורה ופרשנות', series: 'נימוקי רש״י', isTwoCol: true, priority: 1 };
  }
  if (relPath.startsWith('סדר למקרא')) {
    return { category: 'תורה ופרשנות', series: 'סדר למקרא', isTwoCol: false, priority: 2 };
  }
  if (relPath.startsWith('ליקוטי מאמרים/')) {
    return { category: 'מאמרים וליקוטים', series: 'ליקוטי מאמרים', isTwoCol: false, priority: 2 };
  }
  if (relPath.startsWith('מלכי בקודש')) {
    return { category: 'הלכה ומחשבה', series: 'מלכי בקודש', isTwoCol: false, priority: 3 };
  }
  if (relPath.startsWith('אלה דברי הברית')) {
    return { category: 'הלכה ומחשבה', series: 'אלה דברי הברית', isTwoCol: false, priority: 3 };
  }
  if (relPath.startsWith('ברורי המדות')) {
    return { category: 'הלכה ומחשבה', series: 'ברורי המדות', isTwoCol: false, priority: 4 };
  }
  if (relPath.startsWith('המסדרונה/')) {
    return { category: 'כתבי עת', series: 'המסדרונה', isTwoCol: false, priority: 4 };
  }
  if (relPath.startsWith('חידושי הרחה')) {
    return { category: 'תלמוד', series: 'חידושי הרח״ה הוריות', isTwoCol: false, priority: 5 };
  }
  if (relPath.startsWith('מוסדות תושבעפ/')) {
    return { category: 'תלמוד', series: 'מוסדות תושבע״פ', isTwoCol: false, priority: 5 };
  }
  if (name === 'תורת החינוך הישראלי') {
    return { category: 'הלכה ומחשבה', series: 'תורת החינוך הישראלי', isTwoCol: true, priority: 3 };
  }
  return { category: 'הלכה ומחשבה', series: name, isTwoCol: false, priority: 4 };
}

function collectPdfs(dir, base = dir) {
  let out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out = out.concat(collectPdfs(full, base));
    } else if (/\.pdf$/i.test(entry.name)) {
      const rel = path.relative(base, full);
      if (rel.includes(' - Copy.pdf')) continue; // skip duplicate
      out.push({ full, rel });
    }
  }
  return out.sort((a, b) => a.rel.localeCompare(b.rel, 'he'));
}

// Reconstruct RTL Hebrew lines from pdf.js text items with optional 2-column split
function itemsToRtlText(items, pageWidth, splitColumns) {
  const words = [];
  for (const it of items) {
    const str = (it.str || '').trim();
    if (!str) continue;
    const x = it.transform[4];
    const y = it.transform[5];
    const w = it.width || 0;
    words.push({ str, x, y, cx: x + w / 2 });
  }
  if (words.length === 0) return '';

  const formatColumn = (colWords) => {
    // Group into lines by y proximity (tolerance 6 pts)
    colWords.sort((a, b) => b.y - a.y);
    const lines = [];
    for (const w of colWords) {
      let placed = false;
      for (let i = lines.length - 1; i >= Math.max(0, lines.length - 3); i--) {
        if (Math.abs(lines[i].y - w.y) <= 6) {
          lines[i].words.push(w);
          placed = true;
          break;
        }
      }
      if (!placed) {
        lines.push({ y: w.y, words: [w] });
      }
    }
    lines.sort((a, b) => b.y - a.y);
    return lines
      .map((line) => {
        // Right-to-left: highest x first
        line.words.sort((a, b) => b.x - a.x);
        return line.words.map((w) => w.str).join(' ');
      })
      .join('\n');
  };

  if (!splitColumns) {
    return formatColumn(words);
  }

  // Split at page horizontal midpoint: right column (cx >= mid) first, then left column
  const mid = pageWidth * 0.5;
  const rightCol = [];
  const leftCol = [];
  for (const w of words) {
    if (w.cx >= mid) rightCol.push(w);
    else leftCol.push(w);
  }
  const parts = [];
  if (rightCol.length) parts.push(formatColumn(rightCol));
  if (leftCol.length) parts.push(formatColumn(leftCol));
  return parts.join('\n\n');
}

// Normalize Hebrew for better search matching (strip niqqud & unify punctuation)
function normalizeHebrew(text) {
  return text
    .replace(/[\u0591-\u05C7]/g, '')
    .replace(/[״"]/g, '"')
    .replace(/[׳']/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function extractDocxLines(docxPath) {
  const py = `
import zipfile, xml.etree.ElementTree as ET, json, sys
with zipfile.ZipFile(sys.argv[1]) as z:
    xml = z.read("word/document.xml")
root = ET.fromstring(xml)
ns = {"w": "http://schemas.openxmlformats.org/wordprocessingml/2006/main"}
lines = ["".join(t.text or "" for t in p.findall(".//w:t", ns)).strip() for p in root.findall(".//w:p", ns)]
print(json.dumps([l for l in lines if l], ensure_ascii=False))
`;
  const out = execFileSync('python3', ['-c', py, docxPath], { encoding: 'utf8' });
  return JSON.parse(out);
}

async function main() {
  const t0 = Date.now();
  if (fs.existsSync(DB_PATH)) fs.unlinkSync(DB_PATH);
  const db = new DatabaseSync(DB_PATH);

  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;

    CREATE TABLE books (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      rel_path TEXT UNIQUE NOT NULL,
      title TEXT NOT NULL,
      series TEXT NOT NULL,
      category TEXT NOT NULL,
      page_count INTEGER NOT NULL,
      ocr_pages INTEGER NOT NULL,
      size_mb REAL NOT NULL,
      has_ocr INTEGER NOT NULL,
      is_two_col INTEGER NOT NULL
    );

    CREATE TABLE pages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      book_id INTEGER NOT NULL REFERENCES books(id),
      page_num INTEGER NOT NULL,
      text TEXT NOT NULL,
      norm_text TEXT NOT NULL,
      char_count INTEGER NOT NULL
    );

    CREATE INDEX idx_pages_book_page ON pages(book_id, page_num);

    CREATE VIRTUAL TABLE pages_fts USING fts5(
      norm_text,
      content='pages',
      content_rowid='id',
      tokenize='unicode61 remove_diacritics 0'
    );

    CREATE TABLE docx_sources (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      section TEXT NOT NULL,
      entry TEXT NOT NULL,
      norm_entry TEXT NOT NULL
    );

    CREATE VIRTUAL TABLE docx_fts USING fts5(
      norm_entry,
      content='docx_sources',
      content_rowid='id',
      tokenize='unicode61 remove_diacritics 0'
    );
  `);

  const insertBook = db.prepare(`
    INSERT INTO books (rel_path, title, series, category, page_count, ocr_pages, size_mb, has_ocr, is_two_col)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insertPage = db.prepare(`
    INSERT INTO pages (book_id, page_num, text, norm_text, char_count)
    VALUES (?, ?, ?, ?, ?)
  `);

  const pdfs = collectPdfs(CORPUS_DIR);
  const manifest = {
    generatedAt: new Date().toISOString(),
    corpusDir: CORPUS_DIR,
    totalBooks: pdfs.length,
    totalPages: 0,
    totalOcrPages: 0,
    books: [],
  };

  console.log(`Indexing ${pdfs.length} unique PDFs...`);

  for (let i = 0; i < pdfs.length; i++) {
    const { full, rel } = pdfs[i];
    const meta = classifyBook(rel);
    const title = rel.replace(/\.pdf$/i, '').replace(/\//g, ' — ');
    const sizeMb = +(fs.statSync(full).size / (1024 * 1024)).toFixed(2);

    const data = new Uint8Array(fs.readFileSync(full));
    let doc;
    try {
      doc = await pdfjs.getDocument({
        data,
        useSystemFonts: true,
        verbosity: 0,
        disableFontFace: true,
        isEvalSupported: false,
      }).promise;
    } catch (err) {
      console.error(`  [ERROR] Failed to open ${rel}: ${err.message}`);
      continue;
    }

    const numPages = doc.numPages;
    let ocrPages = 0;
    const pageRows = [];

    for (let p = 1; p <= numPages; p++) {
      try {
        const page = await doc.getPage(p);
        const vp = page.getViewport({ scale: 1 });
        const tc = await page.getTextContent();
        const text = itemsToRtlText(tc.items, vp.width, meta.isTwoCol);
        const norm = normalizeHebrew(text);
        const charCount = norm.replace(/\s+/g, '').length;
        if (charCount >= 20) ocrPages++;
        pageRows.push({ pageNum: p, text, norm, charCount });
        page.cleanup();
      } catch {
        pageRows.push({ pageNum: p, text: '', norm: '', charCount: 0 });
      }
    }
    if (typeof doc.destroy === 'function') await doc.destroy();
    else if (typeof doc.cleanup === 'function') await doc.cleanup();

    const hasOcr = ocrPages > 0 ? 1 : 0;
    db.exec('BEGIN');
    const info = insertBook.run(rel, title, meta.series, meta.category, numPages, ocrPages, sizeMb, hasOcr, meta.isTwoCol ? 1 : 0);
    const bookId = Number(info.lastInsertRowid);
    for (const row of pageRows) {
      insertPage.run(bookId, row.pageNum, row.text, row.norm, row.charCount);
    }
    db.exec('COMMIT');

    manifest.totalPages += numPages;
    manifest.totalOcrPages += ocrPages;
    manifest.books.push({
      id: bookId,
      relPath: rel,
      title,
      series: meta.series,
      category: meta.category,
      pageCount: numPages,
      ocrPages,
      sizeMb,
      hasOcr: Boolean(hasOcr),
      isTwoCol: meta.isTwoCol,
    });

    if ((i + 1) % 10 === 0 || i === pdfs.length - 1 || ocrPages === 0) {
      console.log(`  [${i + 1}/${pdfs.length}] ${rel} (${numPages}p, ${ocrPages} OCR'd)`);
    }
  }

  // Index docx curated source notes
  const docxPath = path.join(CORPUS_DIR, 'חידושי הרחה מקורות.docx');
  if (fs.existsSync(docxPath)) {
    const lines = extractDocxLines(docxPath);
    const insertDocx = db.prepare('INSERT INTO docx_sources (section, entry, norm_entry) VALUES (?, ?, ?)');
    let currentSection = 'כללי';
    db.exec('BEGIN');
    for (const line of lines) {
      if (line.length <= 25 && !line.includes(' - ') && !/\d/.test(line)) {
        currentSection = line;
      } else {
        insertDocx.run(currentSection, line, normalizeHebrew(line));
      }
    }
    db.exec('COMMIT');
    console.log(`Indexed ${lines.length} lines from חידושי הרחה מקורות.docx`);
  }

  // Populate FTS5 indexes
  console.log('Building FTS5 full-text search indexes...');
  db.exec(`INSERT INTO pages_fts(pages_fts) VALUES('rebuild');`);
  db.exec(`INSERT INTO docx_fts(docx_fts) VALUES('rebuild');`);
  db.close();

  fs.writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2), 'utf8');
  const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
  console.log(`\nDone in ${elapsed}s! Total: ${manifest.totalBooks} books, ${manifest.totalPages} pages (${manifest.totalOcrPages} with OCR text).`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
