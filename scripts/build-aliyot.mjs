// Adds the seven aliyot of every parsha to docs/data/index.json.
//
// Source: scripts/aliyot-sefaria.json (Sefaria "Parasha" alt-structure, one
// entry per parsha, in Torah order, 7 aliyah refs each).
//
// For every aliyah we store the Hebrew verse ref of its first verse (matching
// the `ref` field of peshatVerses) and the id of the chapter file containing it.
// The reader uses this to draw aliyah headings and the aliyah jump bar.
//
// Usage: node scripts/build-aliyot.mjs

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const docsData = path.join(root, 'docs', 'data');
const indexPath = path.join(docsData, 'index.json');
const source = JSON.parse(fs.readFileSync(path.join(root, 'scripts', 'aliyot-sefaria.json'), 'utf8'));

const NAMES = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שביעי'];
const BOOK_KEYS = ['Genesis', 'Exodus', 'Leviticus', 'Numbers', 'Deuteronomy'];

function heNum(n) {
  const ones = ['', 'א', 'ב', 'ג', 'ד', 'ה', 'ו', 'ז', 'ח', 'ט'];
  const tens = ['', 'י', 'כ', 'ל', 'מ', 'נ', 'ס', 'ע', 'פ', 'צ'];
  const hundreds = ['', 'ק', 'ר', 'ש', 'ת'];
  let s = hundreds[Math.floor(n / 100)] + tens[Math.floor((n % 100) / 10)] + ones[n % 10];
  if (n % 100 === 15) s = hundreds[Math.floor(n / 100)] + 'טו';
  if (n % 100 === 16) s = hundreds[Math.floor(n / 100)] + 'טז';
  return s.length === 1 ? `${s}׳` : `${s.slice(0, -1)}״${s.slice(-1)}`;
}

// "Genesis 4:19-4:22" -> { c: 4, v: 19 } (start of the range)
function parseStart(ref) {
  const m = ref.match(/(\d+):(\d+)/);
  if (!m) throw new Error(`bad ref ${ref}`);
  return { c: Number(m[1]), v: Number(m[2]) };
}

const heRef = ({ c, v }) => `${heNum(c)}:${heNum(v)}`;

const index = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
let problems = 0;
let total = 0;

index.books.forEach((book, bi) => {
  const parshiotSrc = source[BOOK_KEYS[bi]];
  if (!parshiotSrc || parshiotSrc.length !== book.parshiot.length) {
    throw new Error(`${book.id}: expected ${parshiotSrc?.length} parshiot, found ${book.parshiot.length}`);
  }
  book.parshiot.forEach((parsha, pi) => {
    const src = parshiotSrc[pi];
    if (src.refs.length !== 7) throw new Error(`${parsha.id}: ${src.refs.length} aliyot`);

    // verse ref -> chapter id, for this parsha
    const verseToChapter = new Map();
    for (const ch of parsha.chapters) {
      const data = JSON.parse(fs.readFileSync(path.join(root, 'docs', ch.file), 'utf8'));
      for (const v of data.peshatVerses) if (!verseToChapter.has(v.ref)) verseToChapter.set(v.ref, ch.id);
    }

    parsha.aliyot = src.refs.map((ref, i) => {
      const start = heRef(parseStart(ref));
      const chapter = verseToChapter.get(start);
      if (!chapter) {
        problems++;
        console.error(`MISSING ${book.id}/${parsha.id} aliyah ${i + 1} starts at ${start} (${ref}) — verse not in any chapter file`);
      }
      total++;
      return { n: i + 1, name: NAMES[i], ref: start, chapter };
    });
  });
});

fs.writeFileSync(indexPath, JSON.stringify(index, null, 2) + '\n');
console.log(`Wrote ${total} aliyot across ${index.books.reduce((s, b) => s + b.parshiot.length, 0)} parshiot; ${problems} problems.`);
process.exit(problems ? 1 : 0);
