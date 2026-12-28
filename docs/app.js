let books = [];
let currentBookIdx = 0;
let currentParshaIdx = 0;
let currentChapterIdx = 0;
let chapterData = null;

const drawer = document.getElementById('sourceDrawer');
const backdrop = document.getElementById('drawerBackdrop');
const drawerBook = document.getElementById('drawerBook');
const drawerLocation = document.getElementById('drawerLocation');
const drawerBody = document.getElementById('drawerBody');

function esc(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// Tabs
document.querySelectorAll('.tab').forEach((btn) => {
  btn.addEventListener('click', () => {
    const target = btn.dataset.tab;
    document.querySelectorAll('.tab').forEach((b) => {
      b.classList.toggle('active', b === btn);
      b.setAttribute('aria-selected', String(b === btn));
    });
    document.querySelectorAll('.tab-view').forEach((view) => {
      view.classList.toggle('active', view.id === `tab-${target}`);
    });
    window.scrollTo({ top: 0, behavior: 'instant' });
  });
});

// Original text drawer
function openSource(sourceId) {
  const src = chapterData?.sources?.[sourceId];
  if (!src) return;
  drawerBook.textContent = src.book;
  drawerLocation.textContent = src.location;
  drawerBody.textContent = src.text;
  drawer.classList.remove('hidden');
  drawer.setAttribute('aria-hidden', 'false');
  backdrop.classList.remove('hidden');
}

function closeDrawer() {
  drawer.classList.add('hidden');
  drawer.setAttribute('aria-hidden', 'true');
  backdrop.classList.add('hidden');
}

document.getElementById('drawerClose').addEventListener('click', closeDrawer);
backdrop.addEventListener('click', closeDrawer);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeDrawer();
});

function renderNav() {
  const bookNav = document.getElementById('bookNav');
  if (bookNav) {
    bookNav.innerHTML = '';
    if (books.length > 1) {
      bookNav.classList.remove('hidden');
      books.forEach((b, idx) => {
        const btn = document.createElement('button');
        btn.className = `book-btn${idx === currentBookIdx ? ' active' : ''}`;
        btn.textContent = b.name;
        btn.addEventListener('click', () => loadChapter(idx, 0, 0));
        bookNav.appendChild(btn);
      });
    } else {
      bookNav.classList.add('hidden');
    }
  }

  const parshiot = books[currentBookIdx].parshiot;
  const parshaNav = document.getElementById('parshaNav');
  parshaNav.innerHTML = '';
  parshiot.forEach((p, idx) => {
    const btn = document.createElement('button');
    btn.className = `parsha-btn${idx === currentParshaIdx ? ' active' : ''}`;
    btn.textContent = p.name;
    btn.addEventListener('click', () => loadChapter(currentBookIdx, idx, 0));
    parshaNav.appendChild(btn);
  });

  const chapters = parshiot[currentParshaIdx].chapters;
  const chapterNav = document.getElementById('chapterNav');
  chapterNav.innerHTML = '';
  chapters.forEach((ch, idx) => {
    const btn = document.createElement('button');
    btn.className = `chapter-btn${idx === currentChapterIdx ? ' active' : ''}`;
    btn.textContent = ch.label;
    btn.addEventListener('click', () => loadChapter(currentBookIdx, currentParshaIdx, idx));
    chapterNav.appendChild(btn);
  });

  // Flat prev/next across all books and parshiot
  const flat = [];
  books.forEach((b, bi) => {
    b.parshiot.forEach((p, pi) => {
      p.chapters.forEach((c, ci) =>
        flat.push({ bi, pi, ci, label: `${p.name} · ${c.label}`, short: c.label })
      );
    });
  });
  const flatIdx = flat.findIndex(
    (f) => f.bi === currentBookIdx && f.pi === currentParshaIdx && f.ci === currentChapterIdx
  );
  const prev = flatIdx > 0 ? flat[flatIdx - 1] : null;
  const next = flatIdx < flat.length - 1 ? flat[flatIdx + 1] : null;

  const pager = document.getElementById('pager');
  const prevSameParsha = prev && prev.bi === currentBookIdx && prev.pi === currentParshaIdx;
  const nextSameParsha = next && next.bi === currentBookIdx && next.pi === currentParshaIdx;
  pager.innerHTML = `
    <div>${prev ? `<button class="pager-btn" id="prevChBtn">→ ${esc(prevSameParsha ? prev.short : prev.label)}</button>` : ''}</div>
    <div>${next ? `<button class="pager-btn" id="nextChBtn">${esc(nextSameParsha ? next.short : next.label)} ←</button>` : ''}</div>
  `;
  if (prev) document.getElementById('prevChBtn').addEventListener('click', () => loadChapter(prev.bi, prev.pi, prev.ci));
  if (next) document.getElementById('nextChBtn').addEventListener('click', () => loadChapter(next.bi, next.pi, next.ci));
}

function renderPeshat(data) {
  document.getElementById('chumashHeading').textContent = `${data.book} · ${data.chapter}`;
  const container = document.getElementById('peshatContainer');
  container.innerHTML = '';

  const essays = data.essays || [];
  const essayMap = Object.fromEntries(essays.map((e) => [e.id, e]));

  for (const v of data.peshatVerses) {
    const hasComments = v.entries && v.entries.length > 0;
    const article = document.createElement('article');
    article.className = hasComments ? 'verse' : 'verse plain';

    let html = `<p class="verse-line"><span class="verse-num">${esc(v.ref)}</span>${esc(v.hebrew)}</p>`;

    if (hasComments) {
      html += '<div class="comments">';
      for (const c of v.entries) {
        const summaryHeader = c.isSummary
          ? `<span class="summary-note">תקציר (אינו לשון המחבר המקורית)</span>`
          : '';
        const citeLabel = c.isSummary
          ? `למקור המלא: ${c.citation}`
          : c.citation;
        const essay = c.essayRef ? essayMap[c.essayRef] : null;
        const essayLink = essay
          ? `<button class="essay-ref-link" data-source="${esc(essay.sourceId)}">הרחבה ${esc(essay.num)}</button>`
          : '';
        const citeEl = c.sourceId
          ? `<button class="cite-link" data-source="${esc(c.sourceId)}">${esc(citeLabel)}</button>`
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

  // Essays list at back
  const essaysBlock = document.getElementById('essaysBlock');
  const essaysList = document.getElementById('essaysList');
  essaysList.innerHTML = '';
  if (essays.length === 0) {
    essaysBlock.classList.add('hidden');
  } else {
    essaysBlock.classList.remove('hidden');
    for (const e of essays) {
      const li = document.createElement('li');
      li.className = 'essay-item';
      li.innerHTML = `
        <span class="essay-item-title">${esc(e.title)}</span>
        <div class="essay-item-meta">
          <button class="cite-link" data-source="${esc(e.sourceId)}">${esc(e.citation)} — לקריאת המקור המלא</button>
        </div>
      `;
      essaysList.appendChild(li);
    }
  }

  document.querySelectorAll('[data-source]').forEach((btn) => {
    btn.addEventListener('click', () => openSource(btn.dataset.source));
  });
}

function renderNimukeiRashi(data) {
  document.getElementById('nimukeiHeading').textContent = `נימוקי רש״י · ${data.book} ${data.chapter}`;
  const container = document.getElementById('nimukeiContainer');
  container.innerHTML = '';

  if (!data.nimukeiRashi || data.nimukeiRashi.length === 0) {
    container.innerHTML = '<p style="color:var(--muted)">אין הערות בנימוקי רש״י על פרק זה.</p>';
    return;
  }

  for (const v of data.nimukeiRashi) {
    const article = document.createElement('article');
    article.className = 'verse';

    let html = `<p class="verse-line"><span class="verse-num">${esc(v.ref)}</span>${esc(v.hebrew)}</p><div class="comments">`;
    for (const e of v.entries) {
      const rashiHtml = e.rashi
        ? `<div class="rashi-box"><span class="rashi-label">רש״י: </span>${esc(e.rashi)}</div>`
        : '';
      html += `
        <div class="comment nr-entry">
          ${rashiHtml}
          <p class="nr-text"><span class="nr-num">${esc(e.num)})</span><span class="dibbur">${esc(e.dibbur)}. </span>${esc(e.text)}</p>
          <span class="nr-loc">${esc(e.location)}</span>
        </div>
      `;
    }
    html += '</div>';
    article.innerHTML = html;
    container.appendChild(article);
  }
}

async function loadChapter(bookIdx, parshaIdx, chapterIdx, updateHash = true) {
  currentBookIdx = bookIdx;
  currentParshaIdx = parshaIdx;
  currentChapterIdx = chapterIdx;
  const book = books[bookIdx];
  const parsha = book.parshiot[parshaIdx];
  const ch = parsha.chapters[chapterIdx];
  const res = await fetch(ch.file);
  chapterData = await res.json();
  closeDrawer();
  renderNav();
  renderPeshat(chapterData);
  renderNimukeiRashi(chapterData);
  if (updateHash) history.replaceState(null, '', `#${book.id}/${parsha.id}/${ch.id}`);
  window.scrollTo({ top: 0, behavior: 'instant' });
}

async function init() {
  const res = await fetch('./data/index.json');
  const idx = await res.json();
  books = idx.books;

  const rawHash = location.hash.replace('#', '');
  let bi = 0;
  let pi = 0;
  let ci = 0;
  const parts = rawHash.split('/').filter(Boolean);
  if (parts.length === 3) {
    const [bid, pid, cid] = parts;
    const foundB = books.findIndex((b) => b.id === bid);
    if (foundB >= 0) {
      bi = foundB;
      const foundP = books[bi].parshiot.findIndex((p) => p.id === pid);
      if (foundP >= 0) {
        pi = foundP;
        const foundC = books[bi].parshiot[pi].chapters.findIndex((c) => c.id === cid);
        if (foundC >= 0) ci = foundC;
      }
    }
  } else if (parts.length === 2) {
    const [pid, cid] = parts;
    for (let b = 0; b < books.length; b++) {
      const foundP = books[b].parshiot.findIndex((p) => p.id === pid);
      if (foundP >= 0) {
        bi = b;
        pi = foundP;
        const foundC = books[b].parshiot[pi].chapters.findIndex((c) => c.id === cid);
        if (foundC >= 0) ci = foundC;
        break;
      }
    }
  } else if (parts.length === 1) {
    const foundC = books[0].parshiot[0].chapters.findIndex((c) => c.id === parts[0]);
    if (foundC >= 0) ci = foundC;
  }

  await loadChapter(bi, pi, ci, false);
}

init();
