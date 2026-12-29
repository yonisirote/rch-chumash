// Adds a Torah-chapter / verse index to every parsha in docs/data/index.json.
//
// The chapter JSON files are chunks of text (a chunk may span several Torah
// chapters, and a Torah chapter may span several chunks). The reader's pickers
// need the real structure, so for each parsha we store:
//
//   parsha.torahChapters = [
//     { n: 6, label: "ו׳", files: ["ch6", "ch7"], verses: [{ n: 9, label: "ט׳" }, ...] }
//   ]
//
// `files` are ids from parsha.chapters that contain verses of that chapter.
//
// Usage: node scripts/build-verse-index.mjs

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const indexPath = path.join(root, 'docs', 'data', 'index.json');

const VALUES = {
  א: 1, ב: 2, ג: 3, ד: 4, ה: 5, ו: 6, ז: 7, ח: 8, ט: 9,
  י: 10, כ: 20, ל: 30, מ: 40, נ: 50, ס: 60, ע: 70, פ: 80, צ: 90,
  ק: 100, ר: 200, ש: 300, ת: 400,
};
const heParse = (s) => [...s].reduce((sum, ch) => sum + (VALUES[ch] || 0), 0);

const index = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
let chaptersTotal = 0;
let versesTotal = 0;

for (const book of index.books) {
  for (const parsha of book.parshiot) {
    const byChapter = new Map();
    for (const ch of parsha.chapters) {
      const data = JSON.parse(fs.readFileSync(path.join(root, 'docs', ch.file), 'utf8'));
      for (const v of data.peshatVerses) {
        const [cLabel, vLabel] = v.ref.split(':');
        const n = heParse(cLabel);
        if (!byChapter.has(n)) byChapter.set(n, { n, label: cLabel, files: [], verses: [] });
        const tc = byChapter.get(n);
        if (!tc.files.includes(ch.id)) tc.files.push(ch.id);
        tc.verses.push({ n: heParse(vLabel), label: vLabel });
        versesTotal++;
      }
    }
    parsha.torahChapters = [...byChapter.values()].sort((a, b) => a.n - b.n);
    for (const tc of parsha.torahChapters) tc.verses.sort((a, b) => a.n - b.n);
    chaptersTotal += parsha.torahChapters.length;
  }
}

fs.writeFileSync(indexPath, JSON.stringify(index, null, 2) + '\n');
console.log(`Indexed ${chaptersTotal} Torah chapters, ${versesTotal} verses.`);
