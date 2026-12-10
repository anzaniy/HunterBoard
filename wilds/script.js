// Quest board. Quest records come from the admin-managed D1 store via /api/content/quests.
let quests = [];

const $ = (id) => document.getElementById(id);
const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const format = (number) => new Intl.NumberFormat('en-US').format(Math.max(0, Math.round(number)));
const compact = (number) => number >= 1000000 ? `${(number / 1000000).toFixed(2)}M` : number >= 1000 ? `${(number / 1000).toFixed(1)}K` : format(number);

// Selected quest name; null means the dropdown is collapsed.
let selectedQuest = null;
let currentPage = 1;
const questsPerPage = 10;

function monsterIconFor(name) {
  const cleanName = name.replace(/^(Arch-tempered|Tempered|Guardian|Frenzied|Alpha)\s+/i, '').replace(/\s+×\d+$/i, '');
  return monsterIcons[name] || monsterIcons[cleanName] || null;
}

function questTitleHtml(quest) {
  const monsters = (quest.monsters || []).slice(0, 3);
  const icons = monsters.map((monster) => {
    const src = monsterIconFor(monster.name);
    return src ? `<img class="quest-title-icon" src="${src}" alt="${esc(monster.name)}" loading="lazy">` : '';
  }).join('');
  return `<span class="quest-title"><span class="quest-title-icons">${icons || '<span class="quest-title-icon missing">?</span>'}</span><span>${esc(quest.name)}<small>${esc(quest.stars)}★ · HR ${esc(quest.hr)}+</small></span></span>`;
}

function detailRowHtml(quest) {
  const monsters = quest.monsters.map((monster) => {
    const variant = monster.variant ? `<span class="tag">${esc(monster.variant)}</span>` : '';
    const detail = monster.hp ? `${format(monster.hp)} HP (1 player)` : esc(monster.note || 'HP not recorded');
    const cleanName = monster.name.replace(/^(Arch-tempered|Tempered|Guardian|Frenzied|Alpha)\s+/i, '').replace(/\s+×\d+$/i, '');
    const icon = monsterIcons[cleanName] || monsterIcons[monster.name];
    const image = icon ? `<img class="monster-icon" src="${icon}" alt="${esc(monster.name)} icon" loading="lazy">` : '<span class="monster-icon missing">?</span>';
    return `<li class="monster-item">${image}<div>${variant}<strong>${esc(monster.name)}</strong><em>${detail}</em></div></li>`;
  }).join('');

  const rewards = [
    quest.xp
      ? `<li><strong>${format(quest.xp)} HRP</strong><em>rank progress per clear</em></li>`
      : '<li><strong>HRP not published</strong><em>event rank points are unconfirmed</em></li>',
    quest.zenny
      ? `<li><strong>${format(quest.zenny)}z</strong><em>quest reward money</em></li>`
      : '<li><strong>Zenny not published</strong><em>official schedule lists no payout</em></li>',
    ...quest.rewards.map((reward) => `<li><strong>${esc(reward)}</strong></li>`),
  ].join('');

  const meta = `${esc(quest.stars)}★ · HR ${esc(quest.hr)}+ · ${esc(quest.type)} | ${quest.xp ? `${format(quest.xp)} HRP` : 'HRP not published'} · ${quest.zenny ? `${format(quest.zenny)}z` : 'Zenny not published'} · ${esc(quest.time)} min*`;

  return `<tr class="detail-row"><td colspan="8" class="detail-cell">
    <div class="quest-detail">
      <div class="qd-head">
        <div>
          <span class="qd-label">SELECTED QUEST</span>
          <h3 id="qdName">${esc(quest.name)}</h3>
          <p id="qdMeta">${meta}</p>
        </div>
      </div>
      <p class="qd-objective">${quest.objective ? `Objective: ${esc(quest.objective)}` : ''}</p>
      <div class="qd-grid">
        <div class="qd-block">
          <h4>TARGET MONSTERS</h4>
          <ul>${monsters}</ul>
        </div>
        <div class="qd-block">
          <h4>REWARDS</h4>
          <ul>${rewards}</ul>
        </div>
      </div>
      <div class="qd-foot"><span><b>${esc(quest.time)} min</b> per run (estimate)</span>${quest.note ? `<span class="qd-note">${esc(quest.note)}</span>` : ''}</div>
    </div>
  </td></tr>`;
}

function selectedTypes() {
  const checked = document.querySelectorAll('.type-filter:checked');
  return new Set(Array.from(checked).map((input) => input.value));
}

function questHaystack(quest) {
  const monsterNames = (quest.monsters || []).map((monster) => `${monster.name} ${monster.variant || ''}`).join(' ');
  return [quest.name, quest.type, quest.target, quest.unique, quest.objective, monsterNames, (quest.rewards || []).join(' ')]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
}

function renderQuests() {
  const sort = $('sortQuest').value;
  const types = selectedTypes();
  const query = ($('questSearch') ? $('questSearch').value : '').trim().toLowerCase();
  const visible = quests.filter((quest) => types.has(quest.type) && (!query || questHaystack(quest).includes(query)));

  // Keep the dropdown inside the filtered list: if the selected quest is hidden,
  // fall back to the first visible quest (unless the user collapsed it).
  if (selectedQuest && !visible.some((quest) => quest.name === selectedQuest)) {
    selectedQuest = visible.length ? visible[0].name : null;
  }

  const list = [...visible].sort((a, b) =>
    sort === 'time' ? a.time - b.time
      : sort === 'money' ? b.zenny - a.zenny
        : sort === 'unique' ? Number(Boolean(b.unique)) - Number(Boolean(a.unique))
          : sort === 'name' ? a.name.localeCompare(b.name)
            : b.xp - a.xp
  );

  const countEl = $('filterCount');
  if (countEl) countEl.textContent = `${visible.length} of ${quests.length} quests`;

  const totalPages = Math.max(1, Math.ceil(list.length / questsPerPage));
  currentPage = Math.min(currentPage, totalPages);
  const start = (currentPage - 1) * questsPerPage;
  const pageItems = list.slice(start, start + questsPerPage);

  if (!list.length) {
    const emptyMessage = query
      ? `No quests match &ldquo;${query.replace(/</g, '&lt;').replace(/>/g, '&gt;')}&rdquo;. Try a different keyword or tick more quest types above.`
      : 'No quests match the selected types. Tick at least one type above.';
    $('questTable').innerHTML = `<tr><td colspan="8" class="empty-row">${emptyMessage}</td></tr>`;
    renderPagination(0);
    return;
  }

  $('questTable').innerHTML = pageItems.map((quest) => {
    const targets = quest.target || quest.monsters.map((m) => m.name).join(' + ');
     const row = `<tr class="quest-row${quest.name === selectedQuest ? ' is-selected' : ''}"><td>${questTitleHtml(quest)}</td><td><span class="type">${esc(quest.type)}</span></td><td class="target">${esc(targets)}</td><td>${quest.xp ? `${format(quest.xp)} HRP` : '—'}</td><td class="money">${quest.zenny ? `${format(quest.zenny)}z` : '—'}</td><td class="drop">${esc(quest.unique || '—')}</td><td>${esc(quest.time)} min</td><td><button class="choose ${quest.name === selectedQuest ? 'active' : ''}" data-quest="${esc(quest.name)}" aria-expanded="${quest.name === selectedQuest}">SELECT</button></td></tr>`;
    return quest.name === selectedQuest ? row + detailRowHtml(quest) : row;
  }).join('');

  document.querySelectorAll('.choose').forEach((button) => button.addEventListener('click', () => {
    // Clicking the active quest again collapses its dropdown.
    selectedQuest = selectedQuest === button.dataset.quest ? null : button.dataset.quest;
    renderQuests();
  }));

  renderPagination(totalPages, list.length);
}

function renderPagination(totalPages, totalItems = 0) {
  const pagination = $('pagination');
  if (!pagination) return;
  if (totalPages <= 1) {
    pagination.innerHTML = '';
    return;
  }

  // Windowed page numbers: first, last and the pages around the current one.
  // Keeps the control narrow enough to fit a phone without horizontal scrolling.
  const visiblePages = (() => {
    if (totalPages <= 7) return Array.from({ length: totalPages }, (_, index) => index + 1);
    const keep = new Set([1, totalPages, currentPage - 1, currentPage, currentPage + 1]);
    if (currentPage <= 4) [2, 3, 4, 5].forEach((page) => keep.add(page));
    if (currentPage >= totalPages - 3) [totalPages - 4, totalPages - 3, totalPages - 2, totalPages - 1].forEach((page) => keep.add(page));
    const sorted = [...keep].filter((page) => page >= 1 && page <= totalPages).sort((a, b) => a - b);
    const output = [];
    let previous = 0;
    sorted.forEach((page) => {
      if (previous && page - previous > 1) output.push('gap');
      output.push(page);
      previous = page;
    });
    return output;
  })();

  const pages = visiblePages.map((page) => {
    if (page === 'gap') return '<span class="page-gap" aria-hidden="true">…</span>';
    return `<button class="page-number${page === currentPage ? ' active' : ''}" data-page="${page}" aria-current="${page === currentPage ? 'page' : 'false'}">${page}</button>`;
  }).join('');

  pagination.innerHTML = `<button class="page-arrow" data-page="${currentPage - 1}" ${currentPage === 1 ? 'disabled' : ''}>← PREV</button><span class="page-list">${pages}</span><span class="page-total">${(currentPage - 1) * questsPerPage + 1}–${Math.min(currentPage * questsPerPage, totalItems)} OF ${totalItems}</span><button class="page-arrow" data-page="${currentPage + 1}" ${currentPage === totalPages ? 'disabled' : ''}>NEXT →</button>`;
  pagination.querySelectorAll('[data-page]').forEach((button) => button.addEventListener('click', () => {
    if (button.disabled) return;
    currentPage = Number(button.dataset.page);
    renderQuests();
  }));
}
function initBoard() {
  // The top quest starts expanded, matching the pre-D1 board.
  selectedQuest = quests[0]?.name ?? null;
  $('sortQuest').addEventListener('change', () => {
    currentPage = 1;
    renderQuests();
  });
  document.querySelectorAll('.type-filter').forEach((input) => input.addEventListener('change', () => {
    currentPage = 1;
    selectedQuest = null;
    renderQuests();
  }));
  $('questSearch').addEventListener('input', () => {
    currentPage = 1;
    renderQuests();
  });
  renderQuests();
}

function showLoadError() {
  const table = $('questTable');
  if (!table) return;
  table.innerHTML = '<tr><td colspan="8" class="empty-row">Quest data couldn\'t be loaded. <button class="choose" id="retryQuests" type="button">Try again</button></td></tr>';
  if ($('filterCount')) $('filterCount').textContent = '';
  if ($('pagination')) $('pagination').innerHTML = '';
  $('retryQuests').addEventListener('click', () => location.reload());
}

fetch('/api/content/quests')
  .then((response) => (response.ok ? response.json() : Promise.reject(new Error(String(response.status)))))
  .then(({ items }) => {
    quests = items.map((item) => item.data);
    initBoard();
  })
  .catch(showLoadError);

// Hit counter: no cookie, no identifier — just the total board views.
fetch('/api/stats')
  .then((response) => (response.ok ? response.json() : null))
  .then((stats) => {
    if (stats && $('visits')) $('visits').textContent = `${format(stats.views)} kunjungan · `;
  })
  .catch(() => {});
