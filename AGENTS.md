# Chumash HaRCH

## Run and validate

- The production site is the static contents of `docs/`, deployed through GitHub Pages. There is no frontend build step and no test script in `package.json`.
- `npm run dev` serves `docs/` on `0.0.0.0:3456`. `HOST` and `PORT` environment variables override the bind address and port.
- Useful deterministic checks after JavaScript changes:

  ```bash
  node --check docs/app.js
  node --check web/server.mjs
  ```

- Preview the affected reader route in a browser. Current deep links use `#book/parsha/<chapter>[/<verse>]`; legacy chapter-file links are also supported.
- `docs/data/index.json` is large. Query it with `jq` or a focused script instead of reading the whole file into context.

## Source map

- `docs/index.html`: page structure, source drawer, and print dialog.
- `docs/styles.css`: screen, mobile, accessibility, and print styling.
- `docs/app.js`: navigation, chapter loading, source drawer, and print behavior.
- `docs/data/index.json` and the chapter JSON files: production reader metadata and content.
- `web/server.mjs`: local static-file server only.

## Derived indexes and corpus data

- Do not hand-edit derived `aliyot` or `torahChapters` fields in `docs/data/index.json`.
- `npm run aliyot` rebuilds `aliyot` from `scripts/aliyot-sefaria.json` and verse references in the chapter JSON files.
- `npm run verse-index` rebuilds `torahChapters` from `peshatVerses` in the chapter JSON files. Chapter-file chunks are not necessarily the same boundaries as Torah chapters.
- `npm run index` is not a website build. It rebuilds the ignored `data/corpus.sqlite` search database from the ignored source-PDF corpus; do not run it for ordinary site changes.
- For corpus research, `npm run search -- <Hebrew query>` searches an existing `data/corpus.sqlite` read-only. Use it before scanning source PDFs. If the database is absent, do not rebuild it automatically; the full source corpus is required.
- Preserve Hebrew text and RTL behavior intentionally. Avoid whole-file JSON reformatting, which creates large diffs without improving the reader.
