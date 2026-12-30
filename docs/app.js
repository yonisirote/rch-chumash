let books = [];
let currentBookIdx = 0;
let currentParshaIdx = 0;
let currentChapterIdx = 0; // index into parsha.torahChapters
let currentVerseN = null; // null = whole chapter
let sources = {}; // source id -> source, for the current view
let navigationRequest = 0;
let loadingTimer = null;
let drawerOpener = null;
let navigationListenersAdded = false;

const fileCache = new Map();

const drawer = document.getElementById('sourceDrawer');
const backdrop = document.getElementById('drawerBackdrop');
const drawerBook = document.getElementById('drawerBook');
const drawerLocation = document.getElementById('drawerLocation');
const drawerBody = document.getElementById('drawerBody');
const drawerClose = document.getElementById('drawerClose');
const mainContent = document.getElementById('mainContent');
const chumashView = document.getElementById('chumashView');
const viewStatus = document.getElementById('viewStatus');

function esc(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function setBusy(isBusy) {
  chumashView.setAttribute('aria-busy', String(isBusy));
}

function clearStatus() {
  if (loadingTimer) {
    clearTimeout(loadingTimer);
    loadingTimer = null;
  }
  viewStatus.hidden = true;
  viewStatus.classList.remove('loading', 'error');
  viewStatus.replaceChildren();
}

function showStatus(message, { loading = false, onRetry = null } = {}) {
  if (loadingTimer) {
    clearTimeout(loadingTimer);
    loadingTimer = null;
  }
  viewStatus.hidden = false;
  viewStatus.classList.toggle('loading', loading);
  viewStatus.classList.toggle('error', Boolean(onRetry));
  viewStatus.replaceChildren();

  if (loading) {
    const indicator = document.createElement('span');
    indicator.className = 'loading-indicator';
    indicator.setAttribute('aria-hidden', 'true');
    viewStatus.appendChild(indicator);
  }

  const text = document.createElement('span');
  text.textContent = message;
  viewStatus.appendChild(text);

  if (onRetry) {
    const retry = document.createElement('button');
    retry.className = 'status-retry';
    retry.type = 'button';
    retry.textContent = 'נסו שוב';
    retry.addEventListener('click', onRetry);
    viewStatus.appendChild(retry);
  }
}

// 1 -> א׳, 15 -> ט״ו, 11 -> י״א
function heNum(n) {
  const ones = ['', 'א', 'ב', 'ג', 'ד', 'ה', 'ו', 'ז', 'ח', 'ט'];
  const tens = ['', 'י', 'כ', 'ל', 'מ', 'נ', 'ס', 'ע', 'פ', 'צ'];
  let s = tens[Math.floor((n % 100) / 10)] + ones[n % 10];
  if (n % 100 === 15) s = 'טו';
  if (n % 100 === 16) s = 'טז';
  return s.length === 1 ? `${s}׳` : `${s.slice(0, -1)}״${s.slice(-1)}`;
}

// Original text drawer
function setPageInert(isInert) {
  for (const element of [document.querySelector('.header'), mainContent, document.querySelector('.skip-link')]) {
    if (element) element.inert = isInert;
  }
}

function openSource(sourceId, trigger) {
  const src = sources[sourceId];
  if (!src) return;

  if (drawer.classList.contains('hidden')) {
    drawerOpener = trigger || document.activeElement;
  }
  drawerBook.textContent = src.book;
  drawerLocation.textContent = src.location;
  drawerBody.textContent = src.text;
  drawerBody.scrollTop = 0;
  drawer.classList.remove('hidden');
  drawer.setAttribute('aria-hidden', 'false');
  backdrop.classList.remove('hidden');
  setPageInert(true);
  document.body.style.overflow = 'hidden';
  drawerClose.focus({ preventScroll: true });
}

function closeDrawer({ restoreFocus = true } = {}) {
  const wasOpen = !drawer.classList.contains('hidden');
  drawer.classList.add('hidden');
  drawer.setAttribute('aria-hidden', 'true');
  backdrop.classList.add('hidden');
  setPageInert(false);
  document.body.style.overflow = '';

  if (wasOpen && restoreFocus && drawerOpener?.isConnected) {
    drawerOpener.focus({ preventScroll: true });
  }
  if (wasOpen) drawerOpener = null;
}

drawerClose.addEventListener('click', () => closeDrawer());
backdrop.addEventListener('click', () => closeDrawer());
document.addEventListener('keydown', (event) => {
  if (drawer.classList.contains('hidden')) return;

  if (event.key === 'Escape') {
    event.preventDefault();
    closeDrawer();
    return;
  }

  if (event.key !== 'Tab') return;
  const focusable = [...drawer.querySelectorAll('button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])')];
  if (focusable.length === 0) {
    event.preventDefault();
    drawer.focus();
    return;
  }

  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (event.shiftKey && (document.activeElement === first || !drawer.contains(document.activeElement))) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && (document.activeElement === last || !drawer.contains(document.activeElement))) {
    event.preventDefault();
    first.focus();
  }
});

function makeSelect(className, label, options, value, onChange) {
  const select = document.createElement('select');
  select.className = `picker-select ${className}`;
  select.setAttribute('aria-label', label);
  for (const o of options) {
    if (o.group) {
      const g = document.createElement('optgroup');
      g.label = o.group;
      for (const c of o.options) g.appendChild(new Option(c.text, c.value));
      select.appendChild(g);
    } else {
      select.appendChild(new Option(o.text, o.value));
    }
  }
  select.value = value;
  select.addEventListener('change', () => onChange(select.value));
  return select;
}

// Flat list of every chapter (or verse) across all books, for prev/next
function flatItems(verseMode) {
  const flat = [];
  books.forEach((b, bi) => {
    b.parshiot.forEach((p, pi) => {
      p.torahChapters.forEach((tc, ci) => {
        if (!verseMode) {
          flat.push({ bi, pi, ci, vn: null, chapterLabel: tc.label });
        } else {
          tc.verses.forEach((v) =>
            flat.push({ bi, pi, ci, vn: v.n, chapterLabel: tc.label, verseLabel: v.label })
          );
        }
      });
    });
  });
  return flat;
}

function pagerLabels(item) {
  const parsha = books[item.bi].parshiot[item.pi];
  const sameParsha = item.bi === currentBookIdx && item.pi === currentParshaIdx;
  const sameChapter = sameParsha && item.ci === currentChapterIdx;
  const chapterText = `פרק ${item.chapterLabel}`;
  if (item.vn === null) return sameParsha ? chapterText : `${parsha.name} · ${chapterText}`;
  const verseText = `פסוק ${item.verseLabel}`;
  if (sameChapter) return verseText;
  if (sameParsha) return `${chapterText} · ${verseText}`;
  return `${parsha.name} · ${chapterText} · ${verseText}`;
}

function renderNav() {
  const bookNav = document.getElementById('bookNav');
  if (bookNav) {
    bookNav.innerHTML = '';
    if (books.length > 1) {
      bookNav.classList.remove('hidden');
      books.forEach((b, idx) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `book-btn${idx === currentBookIdx ? ' active' : ''}`;
        btn.textContent = b.name;
        if (idx === currentBookIdx) btn.setAttribute('aria-current', 'page');
        btn.addEventListener('click', () => show(idx, 0, 0, null));
        bookNav.appendChild(btn);
      });
    } else {
      bookNav.classList.add('hidden');
    }
  }

  // Pickers: parsha, chapter, verse (optional)
  const parsha = books[currentBookIdx].parshiot[currentParshaIdx];
  const tc = parsha.torahChapters[currentChapterIdx];
  const picker = document.getElementById('picker');
  picker.innerHTML = '';

  picker.appendChild(
    makeSelect(
      'parsha-select',
      'בחירת פרשה',
      books.map((b, bi) => ({
        group: b.name,
        options: b.parshiot.map((p, pi) => ({ text: p.name, value: `${bi}:${pi}` })),
      })),
      `${currentBookIdx}:${currentParshaIdx}`,
      (val) => {
        const [bi, pi] = val.split(':').map(Number);
        show(bi, pi, 0, null);
      }
    )
  );

  picker.appendChild(
    makeSelect(
      'chapter-select',
      'בחירת פרק',
      parsha.torahChapters.map((c, ci) => ({ text: `פרק ${c.label}`, value: String(ci) })),
      String(currentChapterIdx),
      (val) => show(currentBookIdx, currentParshaIdx, Number(val), null)
    )
  );

  picker.appendChild(
    makeSelect(
      'verse-select',
      'בחירת פסוק (אופציונלי)',
      [
        { text: 'כל הפסוקים', value: '' },
        ...tc.verses.map((v) => ({ text: `פסוק ${v.label}`, value: String(v.n) })),
      ],
      currentVerseN === null ? '' : String(currentVerseN),
      (val) => show(currentBookIdx, currentParshaIdx, currentChapterIdx, val === '' ? null : Number(val))
    )
  );

  // Prev/next: chapters, or verses when a single verse is open
  const verseMode = currentVerseN !== null;
  const flat = flatItems(verseMode);
  const flatIdx = flat.findIndex(
    (f) =>
      f.bi === currentBookIdx &&
      f.pi === currentParshaIdx &&
      f.ci === currentChapterIdx &&
      (!verseMode || f.vn === currentVerseN)
  );
  const prev = flatIdx > 0 ? flat[flatIdx - 1] : null;
  const next = flatIdx >= 0 && flatIdx < flat.length - 1 ? flat[flatIdx + 1] : null;

  const pager = document.getElementById('pager');
  pager.setAttribute('aria-label', verseMode ? 'ניווט בין פסוקים' : 'ניווט בין פרקים');
  const prevLabel = prev ? pagerLabels(prev) : '';
  const nextLabel = next ? pagerLabels(next) : '';
  pager.innerHTML = `
    <div>${prev ? `<button type="button" class="pager-btn" id="prevBtn" aria-label="הקודם: ${esc(prevLabel)}">→ ${esc(prevLabel)}</button>` : ''}</div>
    <div>${next ? `<button type="button" class="pager-btn" id="nextBtn" aria-label="הבא: ${esc(nextLabel)}">${esc(nextLabel)} ←</button>` : ''}</div>
  `;
  if (prev) document.getElementById('prevBtn').addEventListener('click', () => show(prev.bi, prev.pi, prev.ci, prev.vn));
  if (next) document.getElementById('nextBtn').addEventListener('click', () => show(next.bi, next.pi, next.ci, next.vn));
}

function renderPeshat(files, tc, vn) {
  const book = books[currentBookIdx];
  const parsha = book.parshiot[currentParshaIdx];
  const verseLabel = vn === null ? null : tc.verses.find((v) => v.n === vn)?.label;

  const heading = `${book.name} · ${parsha.name}`;
  document.getElementById('chumashHeading').textContent = heading;
  document.title = `${heading} · פרק ${tc.label}${verseLabel ? ` פסוק ${verseLabel}` : ''} — חומש הרח״ה`;

  const container = document.getElementById('peshatContainer');
  container.innerHTML = '';

  const aliyahByRef = new Map((parsha.aliyot || []).map((a) => [a.ref, a]));

  // Essays are numbered per file in the data; renumber them in order of first reference.
  const shownEssays = [];
  const essayNumbers = new Map();

  const chapterHeading = document.createElement('h2');
  chapterHeading.className = 'torah-chapter';
  chapterHeading.textContent = `פרק ${tc.label}`;
  container.appendChild(chapterHeading);

  files.forEach((data, fi) => {
    const essayMap = Object.fromEntries((data.essays || []).map((e) => [e.id, e]));

    for (const v of data.peshatVerses) {
      const [chNum, vNum] = v.ref.split(':');
      if (chNum !== tc.label) continue;
      if (verseLabel && vNum !== verseLabel) continue;

      const aliyah = aliyahByRef.get(v.ref);
      const hasComments = v.entries && v.entries.length > 0;
      const article = document.createElement('article');
      article.className = hasComments ? 'verse' : 'verse plain';

      const aliyahMark = aliyah ? `<span class="aliyah-mark">${esc(aliyah.name)}</span>` : '';
      let html = `<p class="verse-line"><span class="verse-num">${esc(vNum)}</span><span class="verse-text">${aliyahMark}${esc(v.hebrew)}</span></p>`;

      if (hasComments) {
        html += `<div class="comments" role="group" aria-label="פירושים לפסוק ${esc(vNum)}">`;
        for (const c of v.entries) {
          const summaryHeader = c.isSummary
            ? `<span class="summary-note">תקציר (אינו לשון המחבר המקורית)</span>`
            : '';
          const citeLabel = c.isSummary ? `למקור המלא: ${c.citation}` : c.citation;

          let essayLink = '';
          const essay = c.essayRef ? essayMap[c.essayRef] : null;
          if (essay) {
            const key = `${fi}:${essay.id}`;
            if (!essayNumbers.has(key)) {
              essayNumbers.set(key, heNum(essayNumbers.size + 1));
              shownEssays.push(essay);
            }
            essayLink = `<button type="button" class="essay-ref-link" data-source="${esc(essay.sourceId)}">הרחבה ${esc(essayNumbers.get(key))}</button>`;
          }
          const citeEl = c.sourceId
            ? `<button type="button" class="cite-link" data-source="${esc(c.sourceId)}">${esc(citeLabel)}</button>`
            : `<span class="cite-plain">${esc(c.citation)}</span>`;

          html += `
          <div class="comment">
            ${summaryHeader}
            <p><span class="dibbur">${esc(c.dibbur)} — </span>${esc(c.text)}</p>
            <div class="comment-meta">
              ${citeEl}
              ${essayLink}
            </div>
          </div>
        `;
        }
        html += '</div>';
      }

      article.innerHTML = html;
      container.appendChild(article);
    }
  });

  // Essays list at back
  const essaysBlock = document.getElementById('essaysBlock');
  const essaysList = document.getElementById('essaysList');
  essaysList.innerHTML = '';
  if (shownEssays.length === 0) {
    essaysBlock.classList.add('hidden');
  } else {
    essaysBlock.classList.remove('hidden');
    for (const [index, e] of shownEssays.entries()) {
      const li = document.createElement('li');
      li.className = 'essay-item';
      li.innerHTML = `
        <span class="essay-number">${esc(heNum(index + 1))}</span>
        <div>
          <span class="essay-item-title">${esc(e.title)}</span>
          <div class="essay-item-meta">
            <button type="button" class="cite-link" data-source="${esc(e.sourceId)}">${esc(e.citation)} — לקריאת המקור המלא</button>
          </div>
        </div>
      `;
      essaysList.appendChild(li);
    }
  }

  document.querySelectorAll('[data-source]').forEach((btn) => {
    btn.addEventListener('click', () => openSource(btn.dataset.source, btn));
  });
}

async function fetchFile(file) {
  if (!fileCache.has(file)) {
    const request = fetch(file)
      .then((response) => {
        if (!response.ok) throw new Error(`Could not load ${file}: HTTP ${response.status}`);
        return response.json();
      })
      .catch((error) => {
        // Do not cache a rejected request; the retry button should be able to recover.
        fileCache.delete(file);
        throw error;
      });
    fileCache.set(file, request);
  }
  return fileCache.get(file);
}

async function show(bookIdx, parshaIdx, chapterIdx, verseN, updateHash = true) {
  const requestId = ++navigationRequest;
  setBusy(true);
  if (loadingTimer) clearTimeout(loadingTimer);
  loadingTimer = setTimeout(() => {
    if (requestId === navigationRequest) showStatus('טוען את הפרק…', { loading: true });
  }, 150);

  try {
    const book = books[bookIdx];
    const parsha = book?.parshiot[parshaIdx];
    const tc = parsha?.torahChapters[chapterIdx];
    if (!book || !parsha || !tc) throw new Error('Invalid chapter location');

    const files = await Promise.all(
      tc.files.map((id) => {
        const chapter = parsha.chapters.find((c) => c.id === id);
        if (!chapter) throw new Error(`Missing chapter file: ${id}`);
        return fetchFile(chapter.file);
      })
    );

    // A slower response must not overwrite a location selected after it.
    if (requestId !== navigationRequest) return;

    currentBookIdx = bookIdx;
    currentParshaIdx = parshaIdx;
    currentChapterIdx = chapterIdx;
    currentVerseN = verseN;
    sources = Object.assign({}, ...files.map((f) => f.sources || {}));

    closeDrawer({ restoreFocus: false });
    renderNav();
    renderPeshat(files, tc, verseN);

    const targetHash = `#${book.id}/${parsha.id}/${tc.n}${verseN !== null ? `/${verseN}` : ''}`;
    if (updateHash && location.hash !== targetHash) {
      history.pushState(null, '', targetHash);
    }

    clearStatus();
    setBusy(false);
    window.scrollTo({ top: 0, behavior: 'auto' });
  } catch (error) {
    if (requestId !== navigationRequest) return;
    console.error('Could not display chapter:', error);
    clearStatus();
    setBusy(false);
    showStatus('לא הצלחנו לטעון את הפרק. אפשר לנסות שוב.', {
      onRetry: () => show(bookIdx, parshaIdx, chapterIdx, verseN, updateHash),
    });
  }
}

// Hash formats:
//   #book/parsha/<chapter>[/<verse>]   (chapter and verse are numbers)
// Legacy:
//   #book/parsha/chN, #parsha/chN, #chN  (chN = old chapter-file id)
function chapterIndexFor(parsha, token) {
  if (/^\d+$/.test(token)) {
    const i = parsha.torahChapters.findIndex((tc) => tc.n === Number(token));
    return i >= 0 ? i : 0;
  }
  const i = parsha.torahChapters.findIndex((tc) => tc.files.includes(token));
  return i >= 0 ? i : 0;
}

function resolveHash(rawHash) {
  let bi = 0;
  let pi = 0;
  let ci = 0;
  let vn = null;
  const parts = rawHash.replace('#', '').split('/').filter(Boolean);

  const findParsha = (pid, onlyBook) => {
    for (let b = 0; b < books.length; b++) {
      if (onlyBook !== undefined && b !== onlyBook) continue;
      const p = books[b].parshiot.findIndex((x) => x.id === pid);
      if (p >= 0) return [b, p];
    }
    return null;
  };

  if (parts.length >= 3) {
    const foundB = books.findIndex((b) => b.id === parts[0]);
    if (foundB >= 0) {
      const found = findParsha(parts[1], foundB);
      if (found) {
        [bi, pi] = found;
        ci = chapterIndexFor(books[bi].parshiot[pi], parts[2]);
        if (parts[3] && /^\d+$/.test(parts[3])) {
          const n = Number(parts[3]);
          if (books[bi].parshiot[pi].torahChapters[ci].verses.some((v) => v.n === n)) vn = n;
        }
      }
    }
  } else if (parts.length === 2) {
    const found = findParsha(parts[0]);
    if (found) {
      [bi, pi] = found;
      ci = chapterIndexFor(books[bi].parshiot[pi], parts[1]);
    }
  } else if (parts.length === 1) {
    ci = chapterIndexFor(books[0].parshiot[0], parts[0]);
  }
  return [bi, pi, ci, vn];
}

function onLocationChange() {
  const [nb, np, nc, nv] = resolveHash(location.hash);
  if (nb !== currentBookIdx || np !== currentParshaIdx || nc !== currentChapterIdx || nv !== currentVerseN) {
    show(nb, np, nc, nv, false);
  }
}

async function init() {
  setBusy(true);
  if (loadingTimer) clearTimeout(loadingTimer);
  loadingTimer = setTimeout(() => {
    showStatus('טוען את החומש…', { loading: true });
  }, 150);

  try {
    const response = await fetch('./data/index.json');
    if (!response.ok) throw new Error(`Could not load index: HTTP ${response.status}`);
    const idx = await response.json();
    if (!Array.isArray(idx.books) || idx.books.length === 0) throw new Error('Invalid book index');
    books = idx.books;

    const [bi, pi, ci, vn] = resolveHash(location.hash);
    await show(bi, pi, ci, vn, false);

    if (!navigationListenersAdded) {
      window.addEventListener('hashchange', onLocationChange);
      window.addEventListener('popstate', onLocationChange);
      navigationListenersAdded = true;
    }
  } catch (error) {
    console.error('Could not initialize reader:', error);
    clearStatus();
    setBusy(false);
    showStatus('לא הצלחנו לטעון את החומש. בדקו את החיבור ונסו שוב.', { onRetry: init });
  }
}

init();
