import { buildCharts } from './stats.mjs';

const $ = (id) => document.getElementById(id);
const form = $('questForm');
const dialog = $('editor');
const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));

function barChart(rows) {
  const max = Math.max(1, ...rows.map((row) => row.count));
  return `<div class="chart-rows">${rows.map((row) => `
    <div class="chart-row">
      <span class="chart-label">${esc(row.label)}</span>
      <div class="chart-track"><div class="chart-fill" style="--v:${(row.count / max) * 100}%"></div></div>
      <b class="chart-value">${row.count}</b>
    </div>`).join('')}</div>`;
}

function columnChart(rows) {
  const max = Math.max(1, ...rows.map((row) => row.count));
  return `<div class="chart-cols">${rows.map((row) => `
    <div class="chart-col">
      <div class="chart-col-track"><div class="chart-col-fill" style="--v:${(row.count / max) * 100}%"><b>${row.count}</b></div></div>
      <span class="chart-label">${esc(row.label)}</span>
    </div>`).join('')}</div>`;
}

function chartsPanel(charts) {
  return `<section class="charts">
    <figure class="chart"><figcaption>Bintang quest</figcaption>${columnChart(charts.stars)}</figure>
    <figure class="chart"><figcaption>Tipe quest</figcaption>${barChart(charts.types)}</figure>
    <figure class="chart"><figcaption>Band HR</figcaption>${barChart(charts.hr)}</figure>
  </section>`;
}

const state = { view: 'dashboard', items: [], trash: [], users: [], comments: [], commentPage: 'ALL', views: 0, query: '', type: 'ALL', editing: null, user: null, isAdmin: false };

async function api(path, options = {}) {
  const response = await fetch(`/api/${path}`, {
    credentials: 'same-origin',
    ...options,
    headers: { 'content-type': 'application/json', ...(options.headers || {}) },
  });
  const isJson = (response.headers.get('content-type') || '').includes('json');
  const data = isJson ? await response.json() : null;
  if (response.status === 401 && path !== 'auth/session' && path !== 'auth/login') {
    showLogin('Sesi berakhir. Silakan masuk lagi.');
    throw new Error('unauthorized');
  }
  if (response.status === 403) {
    showNoAccess();
    throw new Error('forbidden');
  }
  if (!response.ok) {
    const error = new Error(data?.error || 'request_failed');
    error.status = response.status;
    error.data = data;
    throw error;
  }
  return data;
}

function notice(message, tone = '') {
  $('app').insertAdjacentHTML('afterbegin', `<div class="form-errors" style="border-color:${tone === 'ok' ? 'var(--lime)' : 'var(--orange)'};color:${tone === 'ok' ? 'var(--lime)' : ''}">${esc(message)}</div>`);
  setTimeout(() => { const first = $('app').querySelector('.form-errors'); if (first) first.remove(); }, 3500);
}

async function boot() {
  try {
    const session = await api('auth/session');
    state.user = session.user;
    state.isAdmin = Boolean(session.is_admin);
    $('adminUser').textContent = session.user;
    $('logoutBtn').hidden = false;
    if (!state.isAdmin) {
      showNoAccess();
      return;
    }
    await refresh();
  } catch {
    showLogin();
  }
}

function showNoAccess() {
  $('app').innerHTML = `
    <section class="login">
      <h1>Tidak punya akses</h1>
      <p class="sub">Akun ini bukan admin. Keluar lalu masuk dengan akun admin.</p>
    </section>`;
  nav();
}

function showLogin(message = '') {
  state.user = null;
  $('adminUser').textContent = '';
  $('logoutBtn').hidden = true;
  $('app').innerHTML = `
    <section class="login">
      <h1>Masuk admin</h1>
      <p class="sub">Halaman ini mengelola data situs Hunter Board.</p>
      <form id="loginForm">
        <label>Username<input name="username" autocomplete="username" required></label>
        <label>Password<input name="password" type="password" autocomplete="current-password" required></label>
        <button class="btn" type="submit">MASUK</button>
        <p class="login-error" id="loginError">${esc(message)}</p>
      </form>
    </section>`;
  nav();
  $('loginForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    $('loginError').textContent = '';
    const data = new FormData(event.target);
    try {
      await api('auth/login', { method: 'POST', body: JSON.stringify({ username: data.get('username'), password: data.get('password') }) });
      history.replaceState(null, '', location.pathname);
      await boot();
    } catch (error) {
      $('loginError').textContent = error.status === 429 ? 'Terlalu banyak percobaan. Tunggu 10 menit.' : 'Username atau password salah.';
    }
  });
}

async function refresh() {
  const [quests, trash, stats, users] = await Promise.all([api('admin/quests'), api('admin/quests/trash'), api('stats'), api('admin/users')]);
  state.items = quests.items;
  state.trash = trash.items;
  state.views = stats.views || 0;
  state.users = users.items;
  render();
}

async function loadComments() {
  state.comments = (await api('admin/comments')).items;
}

function accountMessage(error) {
  if (error.status === 409 && error.data?.error === 'username_taken') return 'Username sudah dipakai.';
  if (error.status === 409 && error.data?.error === 'last_admin') return 'Admin terakhir tidak bisa dinonaktifkan.';
  if (error.status === 400) return 'Periksa username (3–32, huruf kecil/angka/_/-) dan password (min. 8 karakter).';
  return 'Gagal menyimpan. Coba lagi.';
}

function nav() {
  const container = $('adminNav');
  if (!state.user || !state.isAdmin) {
    container.innerHTML = '';
    return;
  }
  const items = [
    ['dashboard', 'DASHBOARD'],
    ['quests', 'KELOLA QUEST'],
    ['accounts', `AKUN (${state.users.length})`],
    ['comments', `KOMENTAR (${state.comments.length})`],
    ['trash', `SAMPAH (${state.trash.length})`],
  ];
  container.innerHTML = items
    .map(([view, label]) => `<button class="nav-link${state.view === view ? ' active' : ''}" type="button" data-view="${view}">${label}</button>`)
    .join('') + '<a class="nav-link" href="/api/admin/export">EKSPOR JSON</a>';
  container.querySelectorAll('[data-view]').forEach((button) => button.addEventListener('click', () => openView(button.dataset.view)));
}

async function openView(view) {
  state.view = view;
  let failed = false;
  if (view === 'comments') {
    try { await loadComments(); } catch { state.comments = []; failed = true; }
  }
  render();
  if (failed) notice('Gagal memuat komentar. Coba lagi.');
}

function render() {
  nav();
  const counts = state.items.reduce((acc, item) => {
    acc[item.data.type] = (acc[item.data.type] || 0) + 1;
    return acc;
  }, {});
  const last = state.items.map((item) => item.updated_at).filter(Boolean).sort().pop();

  if (state.view === 'dashboard') {
    const charts = buildCharts(state.items);
    $('app').innerHTML = `
      <h1>Dashboard</h1>
      <p class="sub">Data quest Wilds. Perubahan langsung tampil di halaman publik.</p>
      <div class="cards">
        <div class="card"><span>TOTAL QUEST</span><strong>${state.items.length}</strong><em>tampil di papan quest</em></div>
        <div class="card"><span>ASSIGNMENT</span><strong>${counts.ASSIGNMENT || 0}</strong><em>quest utama</em></div>
        <div class="card"><span>OPTIONAL</span><strong>${counts.OPTIONAL || 0}</strong><em>quest sampingan</em></div>
        <div class="card"><span>EVENT</span><strong>${counts.EVENT || 0}</strong><em>event / challenge</em></div>
      </div>
      ${state.items.length ? chartsPanel(charts) : '<p class="sub">Belum ada data quest.</p>'}
      <p class="sub">Terakhir diubah: ${last ? esc(new Date(`${last}Z`).toLocaleString('id-ID')) : '—'} · ${Number(state.views).toLocaleString('id-ID')} kunjungan papan quest · Data tersimpan di Cloudflare D1.</p>`;
  }

  if (state.view === 'quests') {
    $('app').innerHTML = `
      <h1>Kelola quest</h1>
      <p class="sub">Klik baris untuk mengedit. Nama quest harus unik.</p>
      <div class="toolbar">
        <input id="search" type="search" placeholder="Cari nama quest..." value="${esc(state.query)}">
        <select id="typeFilter">
          ${[['ALL', 'Semua tipe'], ['ASSIGNMENT', 'Assignment'], ['OPTIONAL', 'Optional'], ['EVENT', 'Event']]
            .map(([value, label]) => `<option value="${value}" ${state.type === value ? 'selected' : ''}>${label}</option>`).join('')}
        </select>
        <button class="btn" id="newQuest" type="button">+ TAMBAH QUEST</button>
        <span class="count" id="count"></span>
      </div>
      <div class="table-wrap"><table>
        <thead><tr><th>Nama</th><th>Tipe</th><th>★</th><th>HR</th><th>HRP</th><th>Zenny</th><th>Monster</th></tr></thead>
        <tbody id="rows"></tbody>
      </table></div>`;
    $('newQuest').addEventListener('click', () => openEditor(null));
    $('search').addEventListener('input', (event) => { state.query = event.target.value; paintRows(); });
    $('typeFilter').addEventListener('change', (event) => { state.type = event.target.value; paintRows(); });
    paintRows();
  }

  if (state.view === 'accounts') {
    const admins = state.users.filter((user) => user.is_admin);
    const commenters = state.users.filter((user) => !user.is_admin);
    const rowsFor = (users) => users.map((user) => `
          <tr>
            <td><a class="admin-user-link" href="/u/?u=${encodeURIComponent(user.username)}" target="_blank" rel="noopener">${esc(user.username)}</a></td>
            <td>${user.disabled ? '<span class="badge event">NONAKTIF</span>' : 'aktif'}</td>
            <td class="muted">${esc(user.created_at)}</td>
            <td><div class="row-actions">
              <button class="btn ghost small" type="button" data-password="${esc(user.username)}">ATUR PASSWORD</button>
              <button class="btn ghost small danger" type="button" data-toggle="${esc(user.username)}" data-disabled="${user.disabled ? '1' : '0'}">${user.disabled ? 'AKTIFKAN' : 'NONAKTIFKAN'}</button>
            </div></td>
          </tr>`).join('') || '<tr><td colspan="4" class="muted">Belum ada akun.</td></tr>';
    const accountsTable = (users) => `<div class="table-wrap"><table>
        <thead><tr><th>Username</th><th>Status</th><th>Dibuat</th><th></th></tr></thead>
        <tbody>${rowsFor(users)}</tbody>
      </table></div>`;
    $('app').innerHTML = `
      <h1>Akun</h1>
      <p class="sub">Password tidak pernah ditampilkan. Admin bisa masuk panel ini dan ikut berkomentar; komentator hanya bisa masuk ke situs untuk berkomentar. Akun nonaktif tidak bisa masuk, komentarnya tetap ada.</p>
      <h2 class="account-head">Admin (${admins.length})</h2>
      ${accountsTable(admins)}
      <h2 class="account-head">Komentator (${commenters.length})</h2>
      ${accountsTable(commenters)}
      <form id="accountForm" class="account-form" novalidate>
        <h2>Tambah akun</h2>
        <div class="form-grid">
          <label>Username<input name="username" required maxlength="32" autocomplete="off"></label>
          <label>Password<input name="password" type="password" required minlength="8" autocomplete="new-password"></label>
          <label class="check"><input name="is_admin" type="checkbox"> Jadikan admin (bisa masuk panel)</label>
        </div>
        <div class="editor-actions"><button class="btn" type="submit">TAMBAH</button><span id="accountStatus" class="save-status" role="status"></span></div>
      </form>`;

    $('accountForm').addEventListener('submit', async (event) => {
      event.preventDefault();
      const data = new FormData(event.target);
      $('accountStatus').textContent = 'Menyimpan...';
      try {
        await api('admin/users', {
          method: 'POST',
          body: JSON.stringify({ username: data.get('username'), password: data.get('password'), is_admin: data.get('is_admin') === 'on' }),
        });
        await refresh();
        notice('Akun ditambahkan.', 'ok');
      } catch (error) {
        $('accountStatus').textContent = accountMessage(error);
      }
    });

    $('app').querySelectorAll('[data-password]').forEach((button) => button.addEventListener('click', async () => {
      const username = button.dataset.password;
      const password = prompt(`Password baru untuk ${username} (min. 8 karakter):`);
      if (!password) return;
      try {
        await api(`admin/users/${encodeURIComponent(username)}`, { method: 'PUT', body: JSON.stringify({ password }) });
        if (username === state.user) {
          showLogin('Password diganti. Silakan masuk lagi dengan password baru.');
          return;
        }
        await refresh();
        notice('Password diganti.', 'ok');
      } catch (error) {
        notice(accountMessage(error));
      }
    }));

    $('app').querySelectorAll('[data-toggle]').forEach((button) => button.addEventListener('click', async () => {
      const username = button.dataset.toggle;
      const disabled = button.dataset.disabled === '1';
      if (!disabled && !confirm(`Nonaktifkan ${username}?`)) return;
      try {
        await api(`admin/users/${encodeURIComponent(username)}`, { method: 'PUT', body: JSON.stringify({ disabled: !disabled }) });
        if (username === state.user) {
          showLogin('Akun ini dinonaktifkan. Silakan masuk dengan akun lain.');
          return;
        }
        await refresh();
        notice(disabled ? 'Akun diaktifkan.' : 'Akun dinonaktifkan.', 'ok');
      } catch (error) {
        notice(accountMessage(error));
      }
    }));
  }

  if (state.view === 'comments') {
    const pages = [...new Set(state.comments.map((comment) => comment.page))];
    const visible = state.commentPage === 'ALL' ? state.comments : state.comments.filter((comment) => comment.page === state.commentPage);
    $('app').innerHTML = `
      <h1>Komentar</h1>
      <p class="sub">100 komentar terbaru. Komentar tampil langsung di situs; hapus yang tidak layak.</p>
      <div class="toolbar">
        <select id="commentFilter">
          <option value="ALL">Semua halaman</option>
          ${pages.map((page) => `<option value="${esc(page)}" ${state.commentPage === page ? 'selected' : ''}>${esc(page)}</option>`).join('')}
        </select>
        <span class="count">${visible.length} komentar</span>
      </div>
      <div class="table-wrap"><table>
        <thead><tr><th>Halaman</th><th>Username</th><th>Komentar</th><th>Waktu</th><th></th></tr></thead>
        <tbody>${visible.map((comment) => `
          <tr>
            <td><a href="/${esc(comment.page)}" target="_blank" rel="noopener">${esc(comment.page)}</a></td>
            <td><a class="admin-user-link" href="/u/?u=${encodeURIComponent(comment.username)}" target="_blank" rel="noopener">${esc(comment.username)}</a></td>
            <td class="comment-cell">${esc(comment.body)}</td>
            <td class="muted">${esc(comment.created_at)}</td>
            <td><button class="btn ghost small danger" type="button" data-delete-comment="${comment.id}">HAPUS</button></td>
          </tr>`).join('') || '<tr><td colspan="5" class="muted">Belum ada komentar.</td></tr>'}
        </tbody>
      </table></div>`;

    $('commentFilter').addEventListener('change', (event) => {
      state.commentPage = event.target.value;
      render();
    });
    $('app').querySelectorAll('[data-delete-comment]').forEach((button) => button.addEventListener('click', async () => {
      if (!confirm('Hapus komentar ini?')) return;
      await api(`admin/comments/${button.dataset.deleteComment}`, { method: 'DELETE' });
      await loadComments();
      render();
      notice('Komentar dihapus.', 'ok');
    }));
  }

  if (state.view === 'trash') {
    $('app').innerHTML = `
      <h1>Sampah</h1>
      <p class="sub">Quest terhapus tidak tampil di situs dan bisa dipulihkan kapan saja.</p>
      <div class="table-wrap"><table>
        <thead><tr><th>Nama</th><th>Tipe</th><th>Dihapus</th><th></th></tr></thead>
        <tbody>${state.trash.map((item) => `
          <tr>
            <td>${esc(item.data.name)}</td>
            <td><span class="badge${item.data.type === 'EVENT' ? ' event' : ''}">${esc(item.data.type)}</span></td>
            <td class="muted">${esc(item.updated_at)}</td>
            <td><button class="btn ghost small" data-restore="${esc(item.slug)}">PULIHKAN</button></td>
          </tr>`).join('') || '<tr><td colspan="4" class="muted">Sampah kosong.</td></tr>'}
        </tbody>
      </table></div>`;
    $('app').querySelectorAll('[data-restore]').forEach((button) => button.addEventListener('click', async () => {
      await api(`admin/quests/${button.dataset.restore}/restore`, { method: 'POST' });
      notice('Quest dipulihkan.', 'ok');
      await refresh();
    }));
  }
}

function visibleItems() {
  const query = state.query.trim().toLowerCase();
  return state.items.filter((item) =>
    (state.type === 'ALL' || item.data.type === state.type)
    && (!query || item.data.name.toLowerCase().includes(query)));
}

function paintRows() {
  const rows = visibleItems();
  $('count').textContent = `${rows.length} dari ${state.items.length} quest`;
  $('rows').innerHTML = rows.map((item) => `
    <tr class="clickable" tabindex="0" role="button" data-slug="${esc(item.slug)}" aria-label="Edit ${esc(item.data.name)}">
      <td>${esc(item.data.name)}</td>
      <td><span class="badge${item.data.type === 'EVENT' ? ' event' : ''}">${esc(item.data.type)}</span></td>
      <td>${esc(item.data.stars)}</td>
      <td>${esc(item.data.hr)}</td>
      <td>${item.data.xp === null ? '<span class="muted">—</span>' : esc(item.data.xp)}</td>
      <td>${item.data.zenny === null ? '<span class="muted">—</span>' : esc(item.data.zenny)}</td>
      <td class="muted">${esc((item.data.monsters || []).map((monster) => monster.name).join(', ')) || '—'}</td>
    </tr>`).join('') || '<tr><td colspan="7" class="muted">Tidak ada quest yang cocok.</td></tr>';

  $('rows').querySelectorAll('[data-slug]').forEach((row) => {
    row.addEventListener('click', () => openEditor(row.dataset.slug));
    row.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        openEditor(row.dataset.slug);
      }
    });
  });
}

function monsterRow(monster = {}) {
  const row = document.createElement('div');
  row.className = 'monster-row';
  row.innerHTML = `
    <input placeholder="Nama monster" value="${esc(monster.name || '')}" aria-label="Nama monster">
    <input placeholder="HP" type="number" min="0" step="1" value="${esc(monster.hp ?? '')}" aria-label="HP">
    <input placeholder="Varian" value="${esc(monster.variant || '')}" aria-label="Varian">
    <input placeholder="Catatan" value="${esc(monster.note || '')}" aria-label="Catatan monster">
    <button type="button" aria-label="Hapus monster">×</button>`;
  row.querySelector('button').addEventListener('click', () => row.remove());
  return row;
}

async function openEditor(slug) {
  state.editing = slug;
  form.reset();
  $('formErrors').hidden = true;
  $('saveStatus').textContent = '';
  $('versions').hidden = true;
  $('deleteBtn').hidden = !slug;
  $('editorTitle').textContent = slug ? 'Edit quest' : 'Tambah quest';
  $('monsterRows').innerHTML = '';

  const item = slug ? state.items.find((entry) => entry.slug === slug) : null;
  const data = item ? item.data : { type: 'ASSIGNMENT', stars: 1, hr: 0, time: 50 };
  for (const key of ['name', 'type', 'objective', 'target', 'unique', 'note', 'source']) {
    form.elements[key].value = data[key] ?? '';
  }
  for (const key of ['stars', 'hr', 'xp', 'zenny', 'time']) {
    form.elements[key].value = data[key] ?? '';
  }
  form.elements.rewards.value = (data.rewards || []).join('\n');
  for (const monster of data.monsters || []) $('monsterRows').appendChild(monsterRow(monster));

  dialog.showModal();
  if (slug) {
    const { items } = await api(`admin/quests/${slug}/versions`);
    $('versionList').innerHTML = items.map((version) => `
      <div class="version">
        <span><b>${esc(version.data.name)}</b> · ${esc(version.saved_at)}${version.saved_by ? ` · ${esc(version.saved_by)}` : ''}</span>
        <button class="btn ghost small" type="button" data-version="${version.id}">PULIHKAN</button>
      </div>`).join('') || '<p class="muted">Belum ada versi lama.</p>';
    $('versions').hidden = false;
    $('versionList').querySelectorAll('[data-version]').forEach((button) => button.addEventListener('click', async () => {
      if (!confirm('Pulihkan versi ini? Versi sekarang disimpan dulu.')) return;
      await api(`admin/quests/${slug}/versions/${button.dataset.version}/restore`, { method: 'POST' });
      dialog.close();
      notice('Versi dipulihkan.', 'ok');
      await refresh();
    }));
  }
}

function collect() {
  const value = (name) => form.elements[name].value.trim();
  const numeric = (name) => (value(name) === '' ? null : Number(value(name)));
  const monsters = [...$('monsterRows').querySelectorAll('.monster-row')].map((row) => {
    const inputs = row.querySelectorAll('input');
    return {
      name: inputs[0].value.trim(),
      hp: inputs[1].value === '' ? null : Number(inputs[1].value),
      variant: inputs[2].value.trim() || null,
      note: inputs[3].value.trim() || null,
    };
  // Keep a partly filled row so validation can name the missing field, but drop untouched rows.
  }).filter((monster) => monster.name || monster.hp !== null || monster.variant || monster.note);

  return {
    name: value('name'),
    type: value('type'),
    stars: Number(value('stars')),
    hr: Number(value('hr')),
    xp: numeric('xp'),
    zenny: numeric('zenny'),
    time: Number(value('time')),
    objective: value('objective'),
    target: value('target') || null,
    unique: value('unique') || null,
    rewards: value('rewards').split('\n').map((line) => line.trim()).filter(Boolean),
    note: value('note') || null,
    source: value('source') || null,
    monsters,
  };
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  $('formErrors').hidden = true;
  $('saveStatus').textContent = 'Menyimpan...';
  const body = JSON.stringify(collect());
  try {
    if (state.editing) await api(`admin/quests/${state.editing}`, { method: 'PUT', body });
    else await api('admin/quests', { method: 'POST', body });
    dialog.close();
    notice('Quest tersimpan.', 'ok');
    await refresh();
  } catch (error) {
    $('saveStatus').textContent = '';
    if (error.status === 409) {
      $('formErrors').innerHTML = '<b>Nama quest sudah dipakai.</b> Gunakan nama lain.';
      $('formErrors').hidden = false;
      return;
    }
    const errors = error.data?.errors;
    if (errors) {
      $('formErrors').innerHTML = `<b>Periksa isian:</b><ul>${Object.entries(errors).map(([field, message]) => `<li>${esc(field)}: ${esc(message)}</li>`).join('')}</ul>`;
      $('formErrors').hidden = false;
      return;
    }
    $('saveStatus').textContent = 'Gagal menyimpan. Coba lagi.';
  }
});

$('deleteBtn').addEventListener('click', async () => {
  if (!state.editing) return;
  if (!confirm('Hapus quest ini? Bisa dipulihkan dari Sampah.')) return;
  await api(`admin/quests/${state.editing}`, { method: 'DELETE' });
  dialog.close();
  notice('Quest dihapus. Ada di Sampah.', 'ok');
  await refresh();
});

$('addMonster').addEventListener('click', () => $('monsterRows').appendChild(monsterRow()));
$('closeEditor').addEventListener('click', () => dialog.close());
$('logoutBtn').addEventListener('click', async () => {
  await api('auth/logout', { method: 'POST' });
  showLogin();
});

boot();