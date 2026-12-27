let chapters = [];
let currentIdx = 0;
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

function renderChapterNav() {
  const nav = document.getElementById('chapterNav');
  nav.innerHTML = '';
  chapters.forEach((ch, idx) => {
    const btn = document.createElement('button');
    btn.className = `chapter-btn${idx === currentIdx ? ' active' : ''}`;
    btn.textContent = ch.label;
    btn.addEventListener('click', () => loadChapter(idx));
    nav.appendChild(btn);
  });

  const pager = document.getElementById('pager');
  const prev = currentIdx > 0 ? chapters[currentIdx - 1] : null;
  const next = currentIdx < chapters.length - 1 ? chapters[currentIdx + 1] : null;
  pager.innerHTML = `
    <div>${prev ? `<button class="pager-btn" id="prevChBtn">→ ${esc(prev.label)}</button>` : ''}</div>
    <div>${next ? `<button class="pager-btn" id="nextChBtn">${esc(next.label)} ←</button>` : ''}</div>
  `;
  if (prev) document.getElementById('prevChBtn').addEventListener('click', () => loadChapter(currentIdx - 1));
  if (next) document.getElementById('nextChBtn').addEventListener('click', () => loadChapter(currentIdx + 1));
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

async function loadChapter(idx, updateHash = true) {
  currentIdx = idx;
  const ch = chapters[idx];
  const res = await fetch(ch.file);
  chapterData = await res.json();
  closeDrawer();
  renderChapterNav();
  renderPeshat(chapterData);
  renderNimukeiRashi(chapterData);
  if (updateHash) history.replaceState(null, '', `#${ch.id}`);
  window.scrollTo({ top: 0, behavior: 'instant' });
}

async function init() {
  const res = await fetch('./data/index.json');
  const idx = await res.json();
  const parsha = idx.books[0].parshiot[0];
  chapters = parsha.chapters;
  document.getElementById('parshaLabel').textContent = `${idx.books[0].name} · ${parsha.name}`;

  const hashId = location.hash.replace('#', '');
  const initialIdx = Math.max(0, chapters.findIndex((c) => c.id === hashId));
  await loadChapter(initialIdx, false);
}

init();
