import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const DB_PATH = path.resolve(import.meta.dirname, '..', 'data', 'corpus.sqlite');
const query = process.argv.slice(2).join(' ').trim();

if (!query) {
  console.error('Usage: node scripts/search-corpus.mjs <hebrew query>');
  process.exit(1);
}

const db = new DatabaseSync(DB_PATH, { readOnly: true });

// Quote words for safe FTS5 search unless user supplied FTS operators
const ftsQuery = query.includes('"') || query.includes(' AND ') || query.includes(' OR ')
  ? query
  : query.split(/\s+/).map((w) => `"${w.replace(/"/g, '')}"`).join(' ');

const rows = db.prepare(`
  SELECT
    b.title,
    b.rel_path,
    b.series,
    p.page_num,
    snippet(pages_fts, 0, '[', ']', '...', 24) AS snip,
    bm25(pages_fts) AS rank
  FROM pages_fts
  JOIN pages p ON p.id = pages_fts.rowid
  JOIN books b ON b.id = p.book_id
  WHERE pages_fts MATCH ?
  ORDER BY rank
  LIMIT 30
`).all(ftsQuery);

console.log(`=== Results for: ${query} (${rows.length} shown) ===\n`);
for (const r of rows) {
  console.log(`• ${r.title} [p.${r.page_num}]`);
  console.log(`  ${r.snip}\n`);
}

const docxRows = db.prepare(`
  SELECT section, entry
  FROM docx_fts
  JOIN docx_sources d ON d.id = docx_fts.rowid
  WHERE docx_fts MATCH ?
  LIMIT 15
`).all(ftsQuery);

if (docxRows.length) {
  console.log(`=== Curated index (חידושי הרחה מקורות.docx): ${docxRows.length} matches ===`);
  for (const r of docxRows) {
    console.log(`• [${r.section}] ${r.entry}`);
  }
}
db.close();
