(() => {
  const mount = document.getElementById('comments');
  if (!mount) return;

  const state = { user: null, items: [], error: '' };

  const formatDate = (value) => {
    const date = new Date(String(value).replace(' ', 'T') + 'Z');
    return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString('en-GB');
  };

  async function request(path, options = {}) {
    const response = await fetch(`/api/${path}`, {
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      ...options,
    });
    const data = (response.headers.get('content-type') || '').includes('json') ? await response.json() : null;
    if (!response.ok) {
      const error = new Error(data?.error || 'request_failed');
      error.status = response.status;
      error.data = data;
      throw error;
    }
    return data;
  }

  function errorMessage(error) {
    if (error.status === 401) return 'Session expired. Log in again.';
    if (error.status === 429) return error.data?.error === 'too_fast' ? 'Too fast — wait a moment.' : 'Too many attempts. Try again later.';
    if (error.status === 400) return 'Check your input.';
    return 'Something went wrong. Try again.';
  }

  async function load() {
    const page = encodeURIComponent(location.pathname);
    const [session, comments] = await Promise.all([
      fetch('/api/auth/session', { credentials: 'same-origin' })
        .then((response) => (response.ok ? response.json() : null))
        .catch(() => null),
      request(`comments?page=${page}`),
    ]);
    state.user = session?.user || null;
    state.items = comments.items;
  }

  function renderList() {
    const list = document.getElementById('commentList');
    list.replaceChildren();
    for (const comment of state.items) {
      const item = document.createElement('li');
      item.className = 'comment';
      const meta = document.createElement('p');
      meta.className = 'comment-meta';
      const name = document.createElement('a');
      name.className = 'comment-name';
      name.href = `/u/?u=${encodeURIComponent(comment.username)}`;
      name.textContent = comment.is_admin ? `${comment.username} (Admin)` : comment.username;
      meta.append(name, ' · ', formatDate(comment.created_at));
      const body = document.createElement('p');
      body.className = 'comment-body';
      body.textContent = comment.body;
      item.append(meta, body);
      list.append(item);
    }
    document.getElementById('commentEmpty').hidden = state.items.length > 0;
  }

  function fail(error) {
    state.error = errorMessage(error);
    if (error.status === 401) state.user = null;
    render();
  }

  function renderCompose() {
    const compose = document.getElementById('commentCompose');
    if (state.user) {
      compose.innerHTML = `
        <p class="comment-who">Commenting as <strong></strong> · <button class="comment-link" type="button" id="commentLogout">Log out</button></p>
        <form id="commentForm">
          <textarea name="body" maxlength="1500" rows="4" required placeholder="Share a tip or correction…"></textarea>
          <button class="btn" type="submit">POST COMMENT</button>
        </form>`;
      compose.querySelector('.comment-who strong').textContent = state.user;
      document.getElementById('commentLogout').addEventListener('click', () => window.hbAccount?.logout());
      document.getElementById('commentForm').addEventListener('submit', async (event) => {
        event.preventDefault();
        const body = new FormData(event.target).get('body');
        try {
          state.error = '';
          await request('comments', { method: 'POST', body: JSON.stringify({ page: location.pathname, body }) });
          await load();
          render();
        } catch (error) {
          fail(error);
        }
      });
      return;
    }

    compose.innerHTML = `
      <p class="comment-note">You need an account to comment.</p>
      <button class="btn" type="button" id="accountOpen">LOG IN / SIGN UP</button>`;
    document.getElementById('accountOpen').addEventListener('click', () => window.hbAccount?.open('login'));
  }

  function render() {
    mount.innerHTML = `
      <section class="panel comments-panel">
        <div class="section-heading">
          <div><h2>COMMENTS (${state.items.length})</h2></div>
          <p>Tips, corrections, and monster notes.</p>
        </div>
        <ul class="comment-list" id="commentList"></ul>
        <p class="comment-empty" id="commentEmpty" hidden>No comments yet. Be the first.</p>
        <div class="comment-compose" id="commentCompose"></div>
        <p class="comment-error" id="commentError" role="alert"></p>
      </section>`;
    renderList();
    renderCompose();
    document.getElementById('commentError').textContent = state.error;
  }

  document.addEventListener('hb:account', (event) => {
    state.user = event.detail.user;
    state.error = '';
    render();
  });

  (async () => {
    try {
      await load();
    } catch (error) {
      state.error = errorMessage(error);
    }
    render();
  })();
})();