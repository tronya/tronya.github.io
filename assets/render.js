import { PROJECTS } from './projects.js';

const KIND = { game: 'Game', project: 'Project' };
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function card(p) {
  return `<article class="card${p.image ? ' has-shot' : ''}">
    ${p.image ? `<img class="shot" src="${p.image}" alt="" loading="lazy" width="1200" height="630" onerror="this.remove()">` : ''}
    <span class="kind">${KIND[p.kind] || p.kind} · ${p.year}</span>
    <h3>${esc(p.title)}</h3>
    <p>${esc(p.blurb)}</p>
    <div class="tags">${p.tags.map((t) => `<span>${esc(t)}</span>`).join('')}</div>
    <div class="actions">
      <a class="main" href="${p.url}">${p.kind === 'game' ? 'Play →' : p.url.includes('github.com') ? 'View on GitHub →' : 'Open →'}</a>
      ${p.repo ? `<a href="${p.repo}">Code</a>` : ''}
    </div>
  </article>`;
}

// Fills every [data-projects] element; data-kind narrows it to one kind.
for (const el of document.querySelectorAll('[data-projects]')) {
  const kind = el.dataset.kind;
  const list = PROJECTS.filter((p) => !kind || p.kind === kind || (kind === 'game' && p.alsoOnGames));
  el.innerHTML = list.length ? list.map(card).join('') : '<p>Nothing here yet.</p>';
}
