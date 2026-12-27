/**
 * Parallel Local Tesseract Hebrew OCR for all 7 image-only PDFs -> data/corpus.sqlite
 * -----------------------------------------------------------------------------------
 * Uses pdftoppm (poppler-utils) + tesseract (heb) across all available CPU cores,
 * caches per-page text in data/tesseract_cache/ (resumable), updates data/corpus.sqlite
 * and data/manifest.json, and rebuilds FTS5!
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { DatabaseSync } from 'node:sqlite';

const execFileAsync = promisify(execFile);

const ROOT = path.resolve(import.meta.dirname, '..');
const CORPUS_DIR = path.join(ROOT, 'הרב חיים הירשנזון');
const DB_PATH = path.join(ROOT, 'data', 'corpus.sqlite');
const MANIFEST_PATH = path.join(ROOT, 'data', 'manifest.json');
const WORK_DIR = path.join(ROOT, 'data', 'tesseract_work');

const CONCURRENCY = Math.max(2, Math.min(8, os.cpus().length));

const MISSING_BOOKS = [
  'ימים מקדם.pdf',
  'אלה דברי הברית חלק א.pdf',
  'אלה דברי הברית חלק א עמוד 100.PDF',
  'אבק דרכים.pdf',
  'נצוצים.pdf',
  'ליקוטי מאמרים/תקנת עגונות.PDF',
  'ליקוטי מאמרים/תוצאות חיים.PDF',
];

function normalizeHebrew(text) {
  return text
    .replace(/[\u0591-\u05C7]/g, '')
    .replace(/[״"]/g, '"')
    .replace(/[׳']/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

async function runPool(items, concurrency, fn) {
  let idx = 0;
  const results = new Array(items.length);
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (idx < items.length) {
      const i = idx++;
      results[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return results;
}

async function main() {
  const t0 = Date.now();
  fs.mkdirSync(WORK_DIR, { recursive: true });
  const db = new DatabaseSync(DB_PATH);

  const updatePage = db.prepare(`
    UPDATE pages SET text = ?, norm_text = ?, char_count = ?
    WHERE book_id = ? AND page_num = ?
  `);
  const insertPage = db.prepare(`
    INSERT INTO pages (book_id, page_num, text, norm_text, char_count)
    VALUES (?, ?, ?, ?, ?)
  `);
  const hasPage = db.prepare(`SELECT id FROM pages WHERE book_id = ? AND page_num = ?`);

  console.log(`Running parallel Tesseract (heb) with ${CONCURRENCY} workers...`);

  for (const rel of MISSING_BOOKS) {
    const full = path.join(CORPUS_DIR, rel);
    if (!fs.existsSync(full)) {
      console.warn(`Missing file: ${rel}`);
      continue;
    }
    const bookRow = db.prepare('SELECT id, page_count FROM books WHERE rel_path = ?').get(rel);
    if (!bookRow) {
      console.warn(`Book not in DB: ${rel}`);
      continue;
    }

    const slug = rel.replace(/\.pdf$/i, '').replace(/[^\u0590-\u05FFa-zA-Z0-9_-]+/g, '_');
    const bookDir = path.join(WORK_DIR, slug);
    const imgDir = path.join(bookDir, 'img');
    const txtDir = path.join(bookDir, 'txt');
    fs.mkdirSync(imgDir, { recursive: true });
    fs.mkdirSync(txtDir, { recursive: true });

    // Render pages to 200 DPI grayscale PNGs if not already rendered
    let imgs = fs.readdirSync(imgDir).filter((f) => f.endsWith('.png')).sort();
    if (imgs.length === 0) {
      console.log(`\n[render] ${rel}...`);
      execFileSync('pdftoppm', ['-png', '-gray', '-r', '200', full, path.join(imgDir, 'p')]);
      imgs = fs.readdirSync(imgDir).filter((f) => f.endsWith('.png')).sort();
    }
    console.log(`[ocr] ${rel}: ${imgs.length} pages`);

    let done = 0;
    const pageResults = await runPool(imgs, CONCURRENCY, async (imgFile) => {
      const m = /p-(\d+)\.png/.exec(imgFile);
      const pageNum = m ? Number(m[1]) : 0;
      const cachePath = path.join(txtDir, `p-${String(pageNum).padStart(4, '0')}.txt`);
      let text;
      if (fs.existsSync(cachePath)) {
        text = fs.readFileSync(cachePath, 'utf8');
      } else {
        try {
          const { stdout } = await execFileAsync(
            'tesseract',
            [path.join(imgDir, imgFile), 'stdout', '-l', 'heb', '--psm', '6'],
            { maxBuffer: 10 * 1024 * 1024 }
          );
          text = stdout.trim();
        } catch (err) {
          text = '';
        }
        fs.writeFileSync(cachePath, text, 'utf8');
      }
      done++;
      if (done % 40 === 0 || done === imgs.length) {
        process.stdout.write(`  ${done}/${imgs.length} pages\r`);
      }
      return { pageNum, text };
    });
    console.log('');

    // Write into SQLite
    db.exec('BEGIN');
    let ocrPages = 0;
    for (const { pageNum, text } of pageResults) {
      const norm = normalizeHebrew(text);
      const charCount = norm.replace(/\s+/g, '').length;
      if (charCount >= 20) ocrPages++;
      if (hasPage.get(bookRow.id, pageNum)) {
        updatePage.run(text, norm, charCount, bookRow.id, pageNum);
      } else {
        insertPage.run(bookRow.id, pageNum, text, norm, charCount);
      }
    }
    db.prepare('UPDATE books SET page_count = ?, ocr_pages = ?, has_ocr = ? WHERE id = ?').run(
      imgs.length,
      ocrPages,
      ocrPages > 0 ? 1 : 0,
      bookRow.id
    );
    db.exec('COMMIT');

    // Clean up temporary PNGs to save disk space (keep txt cache!)
    fs.rmSync(imgDir, { recursive: true, force: true });
    console.log(`  indexed ${ocrPages}/${imgs.length} pages for ${rel}`);
  }

  console.log('\nRebuilding FTS5 full-text search index...');
  db.exec(`INSERT INTO pages_fts(pages_fts) VALUES('rebuild');`);

  // Refresh manifest.json
  const books = db.prepare('SELECT * FROM books ORDER BY rel_path').all();
  const totalPages = books.reduce((s, b) => s + b.page_count, 0);
  const totalOcrPages = books.reduce((s, b) => s + b.ocr_pages, 0);
  const manifest = {
    generatedAt: new Date().toISOString(),
    corpusDir: CORPUS_DIR,
    totalBooks: books.length,
    totalPages,
    totalOcrPages,
    books: books.map((b) => ({
      id: b.id,
      relPath: b.rel_path,
      title: b.title,
      series: b.series,
      category: b.category,
      pageCount: b.page_count,
      ocrPages: b.ocr_pages,
      sizeMb: b.size_mb,
      hasOcr: Boolean(b.has_ocr),
      isTwoCol: Boolean(b.is_two_col),
    })),
  };
  fs.writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2), 'utf8');
  db.close();

  const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
  console.log(`\nALL DONE in ${elapsed}s! Corpus: ${books.length} books, ${totalPages} pages (${totalOcrPages} OCR'd = ${((totalOcrPages / totalPages) * 100).toFixed(1)}%).`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
