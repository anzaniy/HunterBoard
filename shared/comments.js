(() => {
  const mount = document.getElementById('comments');
  if (!mount) return;

  const state = { user: null, items: [], error: '', mode: 'login' };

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
    if (error.status === 409) return 'That username is taken.';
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
      const name = document.createElement('strong');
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

  async function signIn(path, body) {
    try {
      state.error = '';
      const session = await request(path, { method: 'POST', body: JSON.stringify(body) });
      state.user = session.user;
      await load();
      render();
    } catch (error) {
      fail(error);
    }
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
      document.getElementById('commentLogout').addEventListener('click', async () => {
        await request('auth/logout', { method: 'POST' });
        state.user = null;
        state.error = '';
        render();
      });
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

    compose.innerHTML = '<p class="comment-note">You need an account to comment.</p>' + (state.mode === 'signup' ? `
      <form id="signupForm" class="comment-auth">
        <label>Username<input name="username" autocomplete="username" required minlength="3" maxlength="32" pattern="[A-Za-z0-9_-]{3,32}"></label>
        <label>Password<input name="password" type="password" autocomplete="new-password" required minlength="8"></label>
        <button class="btn" type="submit">CREATE ACCOUNT</button>
        <button class="comment-link" type="button" id="toLogin">Have an account? Log in</button>
      </form>` : `
      <form id="loginForm" class="comment-auth">
        <label>Username<input name="username" autocomplete="username" required></label>
        <label>Password<input name="password" type="password" autocomplete="current-password" required></label>
        <button class="btn" type="submit">LOG IN</button>
        <button class="comment-link" type="button" id="toSignup">No account? Create one</button>
      </form>`);

    if (state.mode === 'signup') {
      document.getElementById('toLogin').addEventListener('click', () => { state.mode = 'login'; state.error = ''; render(); });
      document.getElementById('signupForm').addEventListener('submit', (event) => {
        event.preventDefault();
        const data = new FormData(event.target);
        signIn('auth/signup', { username: data.get('username'), password: data.get('password') });
      });
    } else {
      document.getElementById('toSignup').addEventListener('click', () => { state.mode = 'signup'; state.error = ''; render(); });
      document.getElementById('loginForm').addEventListener('submit', (event) => {
        event.preventDefault();
        const data = new FormData(event.target);
        signIn('auth/login', { username: data.get('username'), password: data.get('password') });
      });
    }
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

  (async () => {
    try {
      await load();
    } catch (error) {
      state.error = errorMessage(error);
    }
    render();
  })();
})();