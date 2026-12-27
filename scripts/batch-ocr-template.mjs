/**
 * Scaling Blueprint: Batch Vision OCR & Verse-Tagging Pipeline
 * -------------------------------------------------------------
 * Once you approve the Bereishit Chapter 1 prototype, this script outlines how to
 * scale verbatim transcription + verse extraction across all ~6,899 pages (including
 * the 3 image-only PDFs: אלה דברי הברית ח״א, ימים מקדם, נצוצים) using Gemini Batch API.
 *
 * Estimated total API cost for the entire 6,899-page corpus with Gemini Flash Batch:
 *   ~$10–$25 total (or ~$2–$5 if running only on Nimukei Rashi + matched cross-corpus pages).
 *
 * Prerequisites when ready to run:
 *   1. Export GEMINI_API_KEY=...
 *   2. Install a PDF-to-PNG renderer (e.g., `sudo apt install poppler-utils` for `pdftoppm`)
 *   3. Run: node scripts/batch-ocr-template.mjs --book "נמוקי רשי א בראשית.pdf" --from 34 --to 60
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve(import.meta.dirname, '..');
const CORPUS_DIR = path.join(ROOT, 'הרב חיים הירשנזון');
const OUT_DIR = path.join(ROOT, 'data', 'transcriptions');

const SYSTEM_PROMPT = `אתה מומחה לפענוח ספרות רבנית עברית מראשית המאה ה-20, כולל כתב רש״י דו-טורי.
תעתק את העמוד המצורף באופן מדויק מילה במילה (Verbatim Hebrew), תוך:
1. שמירה על סדר קריאה נכון מימין לשמאל (טור ימני לפני טור שמאלי בעמודים דו-טוריים).
2. שימור מלא של ראשי תיבות, כתיב מקורי וציטוטים, עם פיסוק קל לקריאות בלבד.
3. חילוץ רשימת כל פסוקי התורה המצוטטים או מפורשים בעמוד (בפורמט JSON: book, chapter, verse, dibbur_hamatchil).
החזר JSON תקין בלבד עם השדות: { "book_page_header": string, "verbatim_hebrew": string, "torah_refs": [{ "book": string, "chapter": number, "verse": number, "topic": string }] }.`;

function parseArgs() {
  const args = process.argv.slice(2);
  const out = { book: '', from: 1, to: 10, model: 'gemini-2.5-flash', dryRun: false };
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--book') out.book = args[++i];
    else if (args[i] === '--from') out.from = Number(args[++i]);
    else if (args[i] === '--to') out.to = Number(args[++i]);
    else if (args[i] === '--model') out.model = args[++i];
    else if (args[i] === '--dry-run') out.dryRun = true;
  }
  return out;
}

async function transcribePageImage(pngPath, apiKey, model) {
  const b64 = fs.readFileSync(pngPath).toString('base64');
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;
  const resp = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [
        {
          parts: [
            { text: SYSTEM_PROMPT },
            { inline_data: { mime_type: 'image/png', data: b64 } },
          ],
        },
      ],
      generationConfig: {
        temperature: 0.1,
        responseMimeType: 'application/json',
      },
    }),
  });
  if (!resp.ok) throw new Error(`Gemini API ${resp.status}: ${await resp.text()}`);
  const data = await resp.json();
  const txt = data.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
  return JSON.parse(txt);
}

async function main() {
  const opts = parseArgs();
  if (!opts.book) {
    console.log('Usage: GEMINI_API_KEY=... node scripts/batch-ocr-template.mjs --book "<rel.pdf>" --from 1 --to 10 [--dry-run]');
    process.exit(0);
  }
  const pdfPath = path.join(CORPUS_DIR, opts.book);
  if (!fs.existsSync(pdfPath)) {
    console.error('PDF not found:', pdfPath);
    process.exit(1);
  }
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey && !opts.dryRun) {
    console.error('Missing GEMINI_API_KEY environment variable (or pass --dry-run to test).');
    process.exit(1);
  }

  const slug = opts.book.replace(/\.pdf$/i, '').replace(/[^\u0590-\u05FFa-zA-Z0-9_-]+/g, '_');
  const bookOut = path.join(OUT_DIR, slug);
  const tmpDir = path.join(bookOut, '_png');
  fs.mkdirSync(tmpDir, { recursive: true });

  console.log(`Rendering pages ${opts.from}-${opts.to} of ${opts.book} via pdftoppm...`);
  execFileSync('pdftoppm', ['-png', '-r', '200', '-f', String(opts.from), '-l', String(opts.to), pdfPath, path.join(tmpDir, 'page')]);

  const pngs = fs.readdirSync(tmpDir).filter((f) => f.endsWith('.png')).sort();
  for (const png of pngs) {
    const m = /page-(\d+)\.png/.exec(png);
    const pageNum = m ? Number(m[1]) : 0;
    const jsonOut = path.join(bookOut, `page-${String(pageNum).padStart(4, '0')}.json`);
    if (fs.existsSync(jsonOut)) {
      console.log(`  [skip] page ${pageNum} already transcribed`);
      continue;
    }
    if (opts.dryRun) {
      console.log(`  [dry-run] would transcribe ${png} -> ${jsonOut}`);
      continue;
    }
    console.log(`  [ocr] page ${pageNum}...`);
    const result = await transcribePageImage(path.join(tmpDir, png), apiKey, opts.model);
    fs.writeFileSync(jsonOut, JSON.stringify({ book: opts.book, pdfPage: pageNum, ...result }, null, 2), 'utf8');
  }
  console.log('Done!');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
