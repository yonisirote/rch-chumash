let books = [];
let currentBookIdx = 0;
let currentParshaIdx = 0;
let currentChapterIdx = 0; // index into parsha.torahChapters
let currentVerseN = null; // null = whole chapter
let sources = {}; // source id -> source, for the current view
let navigationRequest = 0;
let loadingTimer = null;
let drawerOpener = null;
let printOpener = null;
let savedDocumentTitle = null;
let customRanges = [];
let navigationListenersAdded = false;

const fileCache = new Map();
const bookChaptersCache = new Map();

const drawer = document.getElementById('sourceDrawer');
const backdrop = document.getElementById('drawerBackdrop');
const drawerBook = document.getElementById('drawerBook');
const drawerLocation = document.getElementById('drawerLocation');
const drawerBody = document.getElementById('drawerBody');
const drawerClose = document.getElementById('drawerClose');
const mainContent = document.getElementById('mainContent');
const chumashView = document.getElementById('chumashView');
const viewStatus = document.getElementById('viewStatus');
const printOpen = document.getElementById('printOpen');
const printBackdrop = document.getElementById('printBackdrop');
const printModal = document.getElementById('printModal');
const printClose = document.getElementById('printClose');
const printCancel = document.getElementById('printCancel');
const printForm = document.getElementById('printForm');
const printSubmit = document.getElementById('printSubmit');
const printChapterDetail = document.getElementById('printChapterDetail');
const printParshaDetail = document.getElementById('printParshaDetail');
const customRangesPanel = document.getElementById('customRangesPanel');
const customRangesList = document.getElementById('customRangesList');
const addRangeBtn = document.getElementById('addRangeBtn');
const printCommentaryOnly = document.getElementById('printCommentaryOnly');
const printExpanded = document.getElementById('printExpanded');
const printError = document.getElementById('printError');
const printRoot = document.getElementById('printRoot');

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

  closePrintModal({ restoreFocus: false });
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
  if (printModal.classList.contains('hidden')) {
    setPageInert(false);
    document.body.style.overflow = '';
  }

  if (wasOpen && restoreFocus && drawerOpener?.isConnected) {
    drawerOpener.focus({ preventScroll: true });
  }
  if (wasOpen) drawerOpener = null;
}

function trapDialogFocus(dialog, event) {
  const focusable = [
    ...dialog.querySelectorAll(
      'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
    ),
  ].filter((el) => el.offsetParent !== null);
  if (focusable.length === 0) {
    event.preventDefault();
    dialog.focus();
    return;
  }

  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (event.shiftKey && (document.activeElement === first || !dialog.contains(document.activeElement))) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && (document.activeElement === last || !dialog.contains(document.activeElement))) {
    event.preventDefault();
    first.focus();
  }
}

drawerClose.addEventListener('click', () => closeDrawer());
backdrop.addEventListener('click', () => closeDrawer());
document.addEventListener('keydown', (event) => {
  const modalOpen = !printModal.classList.contains('hidden');
  const drawerOpen = !drawer.classList.contains('hidden');
  if (!modalOpen && !drawerOpen) return;

  if (event.key === 'Escape') {
    event.preventDefault();
    if (modalOpen) closePrintModal();
    else closeDrawer();
    return;
  }

  if (event.key === 'Tab') {
    trapDialogFocus(modalOpen ? printModal : drawer, event);
  }
});

// ---- Print options modal & black-and-white custom print builder ----

function getBookChapters(bookIdx) {
  if (bookChaptersCache.has(bookIdx)) return bookChaptersCache.get(bookIdx);

  const book = books[bookIdx];
  const byNum = new Map();
  for (const parsha of book.parshiot) {
    const aliyahByRef = new Map((parsha.aliyot || []).map((a) => [a.ref, a]));
    for (const tc of parsha.torahChapters) {
      let entry = byNum.get(tc.n);
      if (!entry) {
        entry = { n: tc.n, label: tc.label, segments: [], verses: [] };
        byNum.set(tc.n, entry);
      }
      const filePaths = tc.files
        .map((id) => parsha.chapters.find((c) => c.id === id)?.file)
        .filter(Boolean);
      entry.segments.push({
        parsha,
        filePaths,
        verses: tc.verses,
        aliyahByRef,
      });
      for (const v of tc.verses) {
        if (!entry.verses.some((x) => x.n === v.n)) entry.verses.push(v);
      }
    }
  }

  const list = [...byNum.values()].sort((a, b) => a.n - b.n);
  for (const ch of list) ch.verses.sort((a, b) => a.n - b.n);
  bookChaptersCache.set(bookIdx, list);
  return list;
}

function defaultRangeForCurrentView() {
  const parsha = books[currentBookIdx]?.parshiot[currentParshaIdx];
  const tc = parsha?.torahChapters[currentChapterIdx];
  if (!tc || tc.verses.length === 0) {
    return { bookIdx: 0, fromCh: 1, fromV: 1, toCh: 1, toV: 1 };
  }
  const firstV = currentVerseN !== null ? currentVerseN : tc.verses[0].n;
  const lastV = currentVerseN !== null ? currentVerseN : tc.verses[tc.verses.length - 1].n;
  return {
    bookIdx: currentBookIdx,
    fromCh: tc.n,
    fromV: firstV,
    toCh: tc.n,
    toV: lastV,
  };
}

function isRangeValid(r) {
  return r.fromCh < r.toCh || (r.fromCh === r.toCh && r.fromV <= r.toV);
}

function selectedPrintScope() {
  return printForm.querySelector('input[name="printScope"]:checked')?.value || 'chapter';
}

function setPrintError(message) {
  if (!message) {
    printError.hidden = true;
    printError.textContent = '';
  } else {
    printError.hidden = false;
    printError.textContent = message;
  }
}

function validatePrintForm() {
  if (selectedPrintScope() !== 'custom') {
    setPrintError('');
    printSubmit.disabled = false;
    return true;
  }
  if (customRanges.length === 0) {
    setPrintError('יש להוסיף לפחות טווח אחד.');
    printSubmit.disabled = true;
    return false;
  }
  const invalidIdx = customRanges.findIndex((r) => !isRangeValid(r));
  if (invalidIdx >= 0) {
    setPrintError(`בטווח ${heNum(invalidIdx + 1)}: סוף הטווח קודם לתחילתו.`);
    printSubmit.disabled = true;
    return false;
  }
  setPrintError('');
  printSubmit.disabled = false;
  return true;
}

function renderCustomRanges() {
  customRangesList.innerHTML = '';

  customRanges.forEach((range, idx) => {
    const chapters = getBookChapters(range.bookIdx);
    const fromChObj = chapters.find((c) => c.n === range.fromCh) || chapters[0];
    const toChObj = chapters.find((c) => c.n === range.toCh) || chapters[0];
    range.fromCh = fromChObj.n;
    range.toCh = toChObj.n;
    if (!fromChObj.verses.some((v) => v.n === range.fromV)) range.fromV = fromChObj.verses[0].n;
    if (!toChObj.verses.some((v) => v.n === range.toV)) range.toV = toChObj.verses[toChObj.verses.length - 1].n;

    const row = document.createElement('div');
    row.className = 'range-row';

    const head = document.createElement('div');
    head.className = 'range-row-head';

    const bookSelect = document.createElement('select');
    bookSelect.className = 'range-select range-book';
    bookSelect.setAttribute('aria-label', `חומש לטווח ${idx + 1}`);
    books.forEach((b, bi) => bookSelect.appendChild(new Option(b.name, String(bi))));
    bookSelect.value = String(range.bookIdx);
    bookSelect.addEventListener('change', () => {
      const nextBook = Number(bookSelect.value);
      const nextChapters = getBookChapters(nextBook);
      const firstCh = nextChapters[0];
      range.bookIdx = nextBook;
      range.fromCh = firstCh.n;
      range.fromV = firstCh.verses[0].n;
      range.toCh = firstCh.n;
      range.toV = firstCh.verses[firstCh.verses.length - 1].n;
      renderCustomRanges();
    });
    head.appendChild(bookSelect);

    if (customRanges.length > 1) {
      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'range-remove';
      removeBtn.setAttribute('aria-label', `הסרת טווח ${idx + 1}`);
      removeBtn.title = 'הסרת טווח';
      removeBtn.textContent = '✕';
      removeBtn.addEventListener('click', () => {
        customRanges.splice(idx, 1);
        renderCustomRanges();
      });
      head.appendChild(removeBtn);
    }

    const endpoints = document.createElement('div');
    endpoints.className = 'range-endpoints';

    const makeEndpoint = (labelText, chVal, vVal, chObj, onChChange, onVChange) => {
      const wrap = document.createElement('div');
      wrap.className = 'range-endpoint';

      const lbl = document.createElement('span');
      lbl.className = 'range-endpoint-label';
      lbl.textContent = labelText;
      wrap.appendChild(lbl);

      const chSelect = document.createElement('select');
      chSelect.className = 'range-select';
      chSelect.setAttribute('aria-label', `${labelText} פרק`);
      chapters.forEach((c) => chSelect.appendChild(new Option(`פרק ${c.label}`, String(c.n))));
      chSelect.value = String(chVal);
      chSelect.addEventListener('change', () => onChChange(Number(chSelect.value)));
      wrap.appendChild(chSelect);

      const vSelect = document.createElement('select');
      vSelect.className = 'range-select';
      vSelect.setAttribute('aria-label', `${labelText} פסוק`);
      chObj.verses.forEach((v) => vSelect.appendChild(new Option(`פסוק ${v.label}`, String(v.n))));
      vSelect.value = String(vVal);
      vSelect.addEventListener('change', () => onVChange(Number(vSelect.value)));
      wrap.appendChild(vSelect);

      return wrap;
    };

    endpoints.appendChild(
      makeEndpoint(
        'מ־',
        range.fromCh,
        range.fromV,
        fromChObj,
        (nextCh) => {
          const chData = chapters.find((c) => c.n === nextCh) || chapters[0];
          range.fromCh = chData.n;
          range.fromV = chData.verses[0].n;
          if (range.toCh < range.fromCh) {
            range.toCh = chData.n;
            range.toV = chData.verses[chData.verses.length - 1].n;
          }
          renderCustomRanges();
        },
        (nextV) => {
          range.fromV = nextV;
          if (range.toCh === range.fromCh && range.toV < range.fromV) {
            range.toV = range.fromV;
          }
          renderCustomRanges();
        }
      )
    );

    endpoints.appendChild(
      makeEndpoint(
        'עד',
        range.toCh,
        range.toV,
        toChObj,
        (nextCh) => {
          const chData = chapters.find((c) => c.n === nextCh) || chapters[0];
          range.toCh = chData.n;
          range.toV = chData.verses[chData.verses.length - 1].n;
          renderCustomRanges();
        },
        (nextV) => {
          range.toV = nextV;
          validatePrintForm();
        }
      )
    );

    row.appendChild(head);
    row.appendChild(endpoints);
    customRangesList.appendChild(row);
  });

  validatePrintForm();
}

function cleanupCustomPrint() {
  document.body.classList.remove('printing-custom');
  printRoot.innerHTML = '';
  if (savedDocumentTitle !== null) {
    document.title = savedDocumentTitle;
    savedDocumentTitle = null;
  }
}

function openPrintModal(trigger) {
  if (books.length === 0) return;

  cleanupCustomPrint();
  closeDrawer({ restoreFocus: false });

  const book = books[currentBookIdx];
  const parsha = book.parshiot[currentParshaIdx];
  const tc = parsha.torahChapters[currentChapterIdx];

  printChapterDetail.textContent = `${book.name} · ${parsha.name} · פרק ${tc.label}`;
  printParshaDetail.textContent = `${book.name} · ${parsha.name} (${parsha.torahChapters.length} פרקים)`;

  customRanges = [defaultRangeForCurrentView()];
  renderCustomRanges();
  updateScopeVisibility();

  if (printModal.classList.contains('hidden')) {
    printOpener = trigger || document.activeElement;
  }
  printModal.classList.remove('hidden');
  printModal.setAttribute('aria-hidden', 'false');
  printBackdrop.classList.remove('hidden');
  setPageInert(true);
  document.body.style.overflow = 'hidden';
  printSubmit.disabled = false;
  printSubmit.textContent = 'הדפסה';
  validatePrintForm();
  printClose.focus({ preventScroll: true });
}

function closePrintModal({ restoreFocus = true } = {}) {
  const wasOpen = !printModal.classList.contains('hidden');
  printModal.classList.add('hidden');
  printModal.setAttribute('aria-hidden', 'true');
  printBackdrop.classList.add('hidden');
  if (drawer.classList.contains('hidden')) {
    setPageInert(false);
    document.body.style.overflow = '';
  }

  if (wasOpen && restoreFocus && printOpener?.isConnected) {
    printOpener.focus({ preventScroll: true });
  }
  if (wasOpen) printOpener = null;
}

function updateScopeVisibility() {
  const isCustom = selectedPrintScope() === 'custom';
  customRangesPanel.classList.toggle('hidden', !isCustom);
  validatePrintForm();
}

function formatRangeHeading(range) {
  const book = books[range.bookIdx];
  const chapters = getBookChapters(range.bookIdx);
  const fromCh = chapters.find((c) => c.n === range.fromCh);
  const toCh = chapters.find((c) => c.n === range.toCh);
  const fromVLabel = fromCh?.verses.find((v) => v.n === range.fromV)?.label || heNum(range.fromV);
  const toVLabel = toCh?.verses.find((v) => v.n === range.toV)?.label || heNum(range.toV);
  if (range.fromCh === range.toCh) {
    if (range.fromV === range.toV) return `${book.name} ${fromCh.label}:${fromVLabel}`;
    return `${book.name} פרק ${fromCh.label} (${fromVLabel}–${toVLabel})`;
  }
  return `${book.name} ${fromCh.label}:${fromVLabel} – ${toCh.label}:${toVLabel}`;
}

async function buildSectionForTorahChapters(book, parsha, torahChapters, heading) {
  const aliyahByRef = new Map((parsha.aliyot || []).map((a) => [a.ref, a]));
  const neededFiles = new Set();
  for (const tc of torahChapters) {
    for (const id of tc.files) {
      const ch = parsha.chapters.find((c) => c.id === id);
      if (ch) neededFiles.add(ch.file);
    }
  }

  const fileEntries = await Promise.all([...neededFiles].map(async (f) => [f, await fetchFile(f)]));
  const dataByFile = new Map(fileEntries);

  const chapterBlocks = [];
  for (const tc of torahChapters) {
    const allowedRefs = new Set(tc.verses.map((v) => `${tc.label}:${v.label}`));
    const seenRefs = new Set();
    const verses = [];

    for (const id of tc.files) {
      const ch = parsha.chapters.find((c) => c.id === id);
      if (!ch) continue;
      const data = dataByFile.get(ch.file);
      const essayMap = Object.fromEntries((data.essays || []).map((e) => [e.id, e]));

      for (const v of data.peshatVerses) {
        if (!allowedRefs.has(v.ref) || seenRefs.has(v.ref)) continue;
        seenRefs.add(v.ref);
        verses.push({
          verse: v,
          aliyah: aliyahByRef.get(v.ref) || null,
          filePath: ch.file,
          essayMap,
          sources: data.sources || {},
        });
      }
    }

    if (verses.length > 0) {
      chapterBlocks.push({ label: tc.label, verses });
    }
  }

  return { heading, chapterBlocks };
}

async function buildSectionForCustomRange(range) {
  const chapters = getBookChapters(range.bookIdx);
  const selected = chapters.filter((c) => c.n >= range.fromCh && c.n <= range.toCh);

  const neededFiles = new Set();
  const segmentPlans = [];

  for (const ch of selected) {
    const vMin = ch.n === range.fromCh ? range.fromV : 1;
    const vMax = ch.n === range.toCh ? range.toV : Infinity;
    const matchingSegments = [];

    for (const seg of ch.segments) {
      const allowedVerses = seg.verses.filter((v) => v.n >= vMin && v.n <= vMax);
      if (allowedVerses.length === 0) continue;
      const allowedRefs = new Set(allowedVerses.map((v) => `${ch.label}:${v.label}`));
      seg.filePaths.forEach((f) => neededFiles.add(f));
      matchingSegments.push({ seg, allowedRefs });
    }

    if (matchingSegments.length > 0) {
      segmentPlans.push({ ch, matchingSegments });
    }
  }

  const fileEntries = await Promise.all([...neededFiles].map(async (f) => [f, await fetchFile(f)]));
  const dataByFile = new Map(fileEntries);

  const chapterBlocks = [];
  for (const { ch, matchingSegments } of segmentPlans) {
    const seenRefs = new Set();
    const verses = [];

    for (const { seg, allowedRefs } of matchingSegments) {
      for (const filePath of seg.filePaths) {
        const data = dataByFile.get(filePath);
        const essayMap = Object.fromEntries((data.essays || []).map((e) => [e.id, e]));
        for (const v of data.peshatVerses) {
          if (!allowedRefs.has(v.ref) || seenRefs.has(v.ref)) continue;
          seenRefs.add(v.ref);
          verses.push({
            verse: v,
            aliyah: seg.aliyahByRef.get(v.ref) || null,
            filePath,
            essayMap,
            sources: data.sources || {},
          });
        }
      }
    }

    if (verses.length > 0) {
      chapterBlocks.push({ label: ch.label, verses });
    }
  }

  return { heading: formatRangeHeading(range), chapterBlocks };
}

function renderPrintDocument(docTitle, sections, { includeExpanded, commentaryOnly }) {
  printRoot.innerHTML = '';

  const subtitleParts = ['חומש הרח״ה — פירושי הרב חיים הירשנזון על התורה'];
  if (commentaryOnly) subtitleParts.push('פירוש בלבד');
  if (includeExpanded) subtitleParts.push('כולל הרחבות ומאמרים');

  const header = document.createElement('header');
  header.className = 'print-doc-header';
  header.innerHTML = `
    <h1 class="print-doc-title">${esc(docTitle)}</h1>
    <p class="print-doc-subtitle">${esc(subtitleParts.join(' · '))}</p>
  `;
  printRoot.appendChild(header);

  const essayNumbers = new Map();
  const printedEssays = [];
  let totalRenderedVerses = 0;

  for (const section of sections) {
    const block = document.createElement('section');
    block.className = 'print-range-block';

    if (sections.length > 1 && section.heading) {
      const h = document.createElement('h2');
      h.className = 'print-range-heading';
      h.textContent = section.heading;
      block.appendChild(h);
    }

    let sectionVerses = 0;
    for (const chBlock of section.chapterBlocks) {
      const items = commentaryOnly
        ? chBlock.verses.filter((item) => item.verse.entries && item.verse.entries.length > 0)
        : chBlock.verses;
      if (items.length === 0) continue;

      const chHeading = document.createElement('h2');
      chHeading.className = 'torah-chapter';
      chHeading.textContent = `פרק ${chBlock.label}`;
      block.appendChild(chHeading);

      for (const item of items) {
        const { verse: v, aliyah, filePath, essayMap, sources: fileSources } = item;
        const [, vNum] = v.ref.split(':');
        const hasComments = v.entries && v.entries.length > 0;
        sectionVerses++;
        totalRenderedVerses++;

        const article = document.createElement('article');
        article.className = hasComments ? 'verse' : 'verse plain';

        let html = '';
        if (commentaryOnly) {
          html = `<p class="print-verse-ref">פסוק ${esc(vNum)}</p>`;
        } else {
          const aliyahMark = aliyah ? `<span class="aliyah-mark">${esc(aliyah.name)}</span>` : '';
          html = `<p class="verse-line"><span class="verse-num">${esc(vNum)}</span><span class="verse-text">${aliyahMark}${esc(v.hebrew)}</span></p>`;
        }

        if (hasComments) {
          html += '<div class="comments">';
          for (const c of v.entries) {
            const summaryHeader = c.isSummary
              ? `<span class="summary-note">תקציר (אינו לשון המחבר המקורית)</span>`
              : '';

            let essayRefHtml = '';
            if (includeExpanded && c.essayRef && essayMap[c.essayRef]) {
              const essay = essayMap[c.essayRef];
              const key = `${filePath}:${essay.id}`;
              if (!essayNumbers.has(key)) {
                const num = heNum(essayNumbers.size + 1);
                essayNumbers.set(key, num);
                printedEssays.push({
                  num,
                  title: essay.title,
                  citation: essay.citation,
                  source: fileSources[essay.sourceId] || null,
                });
              }
              essayRefHtml = `<span class="essay-ref-link">ראו הרחבה ${esc(essayNumbers.get(key))} בסוף</span>`;
            }

            html += `
              <div class="comment">
                ${summaryHeader}
                <p><span class="dibbur">${esc(c.dibbur)} — </span>${esc(c.text)}</p>
                <div class="comment-meta">
                  <span class="cite-plain">${esc(c.citation)}</span>
                  ${essayRefHtml}
                </div>
              </div>
            `;
          }
          html += '</div>';
        }

        article.innerHTML = html;
        block.appendChild(article);
      }
    }

    if (sectionVerses === 0 && commentaryOnly) {
      const empty = document.createElement('p');
      empty.className = 'print-empty-note';
      empty.textContent = 'אין פירושים בטווח זה.';
      block.appendChild(empty);
    }

    if (sectionVerses > 0 || sections.length > 1) {
      printRoot.appendChild(block);
    }
  }

  if (totalRenderedVerses === 0 && sections.length === 1 && commentaryOnly) {
    const empty = document.createElement('p');
    empty.className = 'print-empty-note';
    empty.textContent = 'אין פירושים בטווח שנבחר.';
    printRoot.appendChild(empty);
  }

  if (includeExpanded && printedEssays.length > 0) {
    const essaysSection = document.createElement('section');
    essaysSection.className = 'print-essays';
    essaysSection.innerHTML = `<h2 class="print-essays-heading">הרחבות ומאמרים</h2>`;

    for (const essay of printedEssays) {
      const art = document.createElement('article');
      art.className = 'print-essay';
      const meta = essay.source
        ? `${essay.source.book} · ${essay.source.location}`
        : essay.citation;
      const bodyText = essay.source?.text || '';
      art.innerHTML = `
        <header class="print-essay-header">
          <h3 class="print-essay-title">הרחבה ${esc(essay.num)} — ${esc(essay.title)}</h3>
          <p class="print-essay-meta">${esc(meta)}</p>
        </header>
        <p class="print-essay-body">${esc(bodyText)}</p>
      `;
      essaysSection.appendChild(art);
    }

    printRoot.appendChild(essaysSection);
  }
}

async function handlePrintSubmit(event) {
  event.preventDefault();
  if (!validatePrintForm()) return;

  const scope = selectedPrintScope();
  const commentaryOnly = printCommentaryOnly.checked;
  const includeExpanded = printExpanded.checked;

  printSubmit.disabled = true;
  printSubmit.textContent = 'מכין להדפסה…';
  setPrintError('');

  try {
    const book = books[currentBookIdx];
    const parsha = book.parshiot[currentParshaIdx];
    let docTitle = '';
    let sections = [];

    if (scope === 'chapter') {
      const tc = parsha.torahChapters[currentChapterIdx];
      docTitle = `${book.name} · ${parsha.name} · פרק ${tc.label}`;
      sections = [await buildSectionForTorahChapters(book, parsha, [tc], docTitle)];
    } else if (scope === 'parsha') {
      docTitle = `${book.name} · ${parsha.name}`;
      sections = [await buildSectionForTorahChapters(book, parsha, parsha.torahChapters, docTitle)];
    } else {
      sections = await Promise.all(customRanges.map((r) => buildSectionForCustomRange(r)));
      docTitle = sections.length === 1 ? sections[0].heading : `חומש הרח״ה — לקט טווחים (${sections.length})`;
    }

    renderPrintDocument(docTitle, sections, { includeExpanded, commentaryOnly });

    const opener = printOpener;
    closePrintModal({ restoreFocus: false });
    savedDocumentTitle = document.title;
    document.title = `${docTitle} — חומש הרח״ה`;
    document.body.classList.add('printing-custom');

    if (document.fonts?.ready) {
      await Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 400))]);
    }
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));

    window.print();
    if (opener?.isConnected) opener.focus({ preventScroll: true });
  } catch (error) {
    console.error('Could not prepare print view:', error);
    setPrintError('לא הצלחנו לטעון את כל הטקסט להדפסה. נסו שוב.');
    printSubmit.disabled = false;
    printSubmit.textContent = 'הדפסה';
  }
}

printOpen.addEventListener('click', () => openPrintModal(printOpen));
printClose.addEventListener('click', () => closePrintModal());
printCancel.addEventListener('click', () => closePrintModal());
printBackdrop.addEventListener('click', () => closePrintModal());
printForm.addEventListener('change', (event) => {
  if (event.target.name === 'printScope') updateScopeVisibility();
});
addRangeBtn.addEventListener('click', () => {
  const last = customRanges[customRanges.length - 1] || defaultRangeForCurrentView();
  const chapters = getBookChapters(last.bookIdx);
  const nextCh = chapters.find((c) => c.n === last.toCh + 1) || chapters.find((c) => c.n === last.toCh) || chapters[0];
  customRanges.push({
    bookIdx: last.bookIdx,
    fromCh: nextCh.n,
    fromV: nextCh.verses[0].n,
    toCh: nextCh.n,
    toV: nextCh.verses[nextCh.verses.length - 1].n,
  });
  renderCustomRanges();
});
printForm.addEventListener('submit', handlePrintSubmit);
window.addEventListener('afterprint', cleanupCustomPrint);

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
    closePrintModal({ restoreFocus: false });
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
