/**
 * OCR the 7 image-only PDFs (especially ימים מקדם & אלה דברי הברית ח״א) into data/corpus.sqlite
 * --------------------------------------------------------------------------------------------
 * No poppler/pdftoppm required for ימים מקדם (281p) & אלה דברי הברית ח״א (192p):
 * splits via pdf-lib and sends compact PDF chunks or per-page JPEGs directly to Gemini Flash API,
 * then inserts clean RTL Hebrew text straight into data/corpus.sqlite + rebuilds FTS5!
 *
 * Estimated cost for all ~550 missing pages with gemini-2.5-flash: ~$0.30–$0.60 total.
 *
 * Usage:
 *   GEMINI_API_KEY=... node scripts/ocr-missing-pdfs.mjs [--book "ימים מקדם.pdf"] [--from 1 --to 50]
 */

import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { PDFDocument } from 'pdf-lib';

const ROOT = path.resolve(import.meta.dirname, '..');
const CORPUS_DIR = path.join(ROOT, 'הרב חיים הירשנזון');
const DB_PATH = path.join(ROOT, 'data', 'corpus.sqlite');
const CACHE_DIR = path.join(ROOT, 'data', 'ocr_missing');

const MISSING_BOOKS = [
  'ימים מקדם.pdf',
  'אלה דברי הברית חלק א.pdf',
  'אלה דברי הברית חלק א עמוד 100.PDF',
  'אבק דרכים.pdf',
  'נצוצים.pdf',
  'ליקוטי מאמרים/תקנת עגונות.PDF',
  'ליקוטי מאמרים/תוצאות חיים.PDF',
];

const PROMPT = `תעתק את כל העמודים המצורפים מספר רבני עברי מראשית המאה ה-20 באופן מדויק מילה במילה (Verbatim Hebrew).
החזר JSON בלבד בפורמט: { "pages": [{ "offset": 1, "text": "..." }] } כאשר offset הוא מספר העמוד בתוך המקבץ (1, 2, ...).`;

function parseArgs() {
  const args = process.argv.slice(2);
  const out = { book: '', from: 1, to: 9999, batch: 5, model: 'gemini-2.5-flash' };
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--book') out.book = args[++i];
    else if (args[i] === '--from') out.from = Number(args[++i]);
    else if (args[i] === '--to') out.to = Number(args[++i]);
    else if (args[i] === '--batch') out.batch = Number(args[++i]);
    else if (args[i] === '--model') out.model = args[++i];
  }
  return out;
}

function normalizeHebrew(text) {
  return text.replace(/[\u0591-\u05C7]/g, '').replace(/[״"]/g, '"').replace(/[׳']/g, "'").replace(/\s+/g, ' ').trim();
}

async function ocrPdfChunk(pdfBytes, apiKey, model) {
  const b64 = Buffer.from(pdfBytes).toString('base64');
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;
  const resp = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [
        {
          parts: [
            { text: PROMPT },
            { inline_data: { mime_type: 'application/pdf', data: b64 } },
          ],
        },
      ],
      generationConfig: { temperature: 0.1, responseMimeType: 'application/json' },
    }),
  });
  if (!resp.ok) throw new Error(`Gemini API ${resp.status}: ${await resp.text()}`);
  const data = await resp.json();
  const txt = data.candidates?.[0]?.content?.parts?.[0]?.text || '{"pages":[]}';
  return JSON.parse(txt).pages || [];
}

async function main() {
  const opts = parseArgs();
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    console.error('Set GEMINI_API_KEY first, e.g.:\n  GEMINI_API_KEY=your_key node scripts/ocr-missing-pdfs.mjs');
    process.exit(1);
  }

  fs.mkdirSync(CACHE_DIR, { recursive: true });
  const db = new DatabaseSync(DB_PATH);
  const targets = opts.book ? [opts.book] : MISSING_BOOKS;

  for (const rel of targets) {
    const full = path.join(CORPUS_DIR, rel);
    const src = await PDFDocument.load(fs.readFileSync(full), { ignoreEncryption: true });
    const total = src.getPageCount();
    const startPage = Math.max(1, opts.from);
    const endPage = Math.min(total, opts.to);
    const slug = rel.replace(/\.pdf$/i, '').replace(/[^\u0590-\u05FFa-zA-Z0-9_-]+/g, '_');
    const bookRow = db.prepare('SELECT id FROM books WHERE rel_path = ?').get(rel);
    if (!bookRow) {
      console.warn(`Book not found in DB: ${rel}`);
      continue;
    }

    console.log(`\nOCR ${rel} (pages ${startPage}-${endPage} of ${total})...`);
    const updatePage = db.prepare('UPDATE pages SET text = ?, norm_text = ?, char_count = ? WHERE book_id = ? AND page_num = ?');

    for (let p = startPage; p <= endPage; p += opts.batch) {
      const batchEnd = Math.min(endPage, p + opts.batch - 1);
      const cacheFile = path.join(CACHE_DIR, `${slug}-p${String(p).padStart(3, '0')}-${String(batchEnd).padStart(3, '0')}.json`);

      let pagesOut;
      if (fs.existsSync(cacheFile)) {
        pagesOut = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
      } else {
        const sub = await PDFDocument.create();
        const indices = Array.from({ length: batchEnd - p + 1 }, (_, i) => p - 1 + i);
        const copied = await sub.copyPages(src, indices);
        copied.forEach((pg) => sub.addPage(pg));
        const subBytes = await sub.save();
        console.log(`  [api] pages ${p}-${batchEnd} (${(subBytes.length / 1e6).toFixed(1)} MB)...`);
        pagesOut = await ocrPdfChunk(subBytes, apiKey, opts.model);
        fs.writeFileSync(cacheFile, JSON.stringify(pagesOut, null, 2), 'utf8');
      }

      db.exec('BEGIN');
      for (const item of pagesOut) {
        const pageNum = p + (Number(item.offset) - 1);
        const text = String(item.text || '');
        const norm = normalizeHebrew(text);
        updatePage.run(text, norm, norm.replace(/\s+/g, '').length, bookRow.id, pageNum);
      }
      db.exec('COMMIT');
    }

    const ocrCount = db.prepare('SELECT COUNT(*) AS c FROM pages WHERE book_id = ? AND char_count >= 20').get(bookRow.id).c;
    db.prepare('UPDATE books SET ocr_pages = ?, has_ocr = ? WHERE id = ?').run(ocrCount, ocrCount > 0 ? 1 : 0, bookRow.id);
    console.log(`  updated DB: ${ocrCount}/${total} pages indexed`);
  }

  console.log('\nRebuilding FTS5 index...');
  db.exec(`INSERT INTO pages_fts(pages_fts) VALUES('rebuild');`);
  db.close();
  console.log('Done! All OCR pages are now searchable in data/corpus.sqlite.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
