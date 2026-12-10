(() => {
  const topbar = document.querySelector('.topbar');
  if (!topbar) return;

  const state = { user: null, mode: 'login', error: '' };

  const entry = document.createElement('div');
  entry.className = 'account-entry';
  topbar.append(entry);

  const dialog = document.createElement('dialog');
  dialog.className = 'account-dialog';
  dialog.innerHTML = `
    <div class="account-dialog-head">
      <h2 id="accountTitle"></h2>
      <button class="account-close" type="button" aria-label="Close">×</button>
    </div>
    <div id="accountBody"></div>
    <p class="account-error" role="alert"></p>`;
  document.body.append(dialog);

  const title = dialog.querySelector('#accountTitle');
  const body = dialog.querySelector('#accountBody');
  const errorBox = dialog.querySelector('.account-error');

  async function post(path, payload = {}) {
    const response = await fetch(`/api/${path}`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = (response.headers.get('content-type') || '').includes('json') ? await response.json() : null;
    if (!response.ok) {
      const error = new Error(data?.error || 'request_failed');
      error.status = response.status;
      throw error;
    }
    return data;
  }

  function messageFor(error) {
    if (error.status === 401) return 'Wrong username or password.';
    if (error.status === 409) return 'That username is taken.';
    if (error.status === 429) return 'Too many attempts. Try again later.';
    if (error.status === 400) return 'Username 3–32 letters, numbers, - or _; password at least 8 characters.';
    return 'Something went wrong. Try again.';
  }

  function sync() {
    renderEntry();
    document.dispatchEvent(new CustomEvent('hb:account', { detail: { user: state.user } }));
  }

  function renderEntry() {
    entry.replaceChildren();
    if (state.user) {
      const name = document.createElement('a');
      name.className = 'account-name';
      name.href = `/u/?u=${encodeURIComponent(state.user)}`;
      name.textContent = state.user;
      const out = document.createElement('button');
      out.type = 'button';
      out.className = 'account-link';
      out.textContent = 'LOG OUT';
      out.addEventListener('click', logout);
      entry.append(name, out);
      return;
    }
    const open = document.createElement('button');
    open.type = 'button';
    open.className = 'account-link';
    open.innerHTML = 'LOG IN<span class="account-sep"> / </span><span class="account-signup">SIGN UP</span>';
    open.addEventListener('click', () => openDialog('login'));
    entry.append(open);
  }

  function authForm(mode) {
    return mode === 'signup'
      ? `<form class="account-auth" data-mode="signup">
          <label>Username<input name="username" autocomplete="username" required minlength="3" maxlength="32" pattern="[A-Za-z0-9_-]{3,32}"></label>
          <label>Password<input name="password" type="password" autocomplete="new-password" required minlength="8"></label>
          <button class="btn" type="submit">CREATE ACCOUNT</button>
        </form>`
      : `<form class="account-auth" data-mode="login">
          <label>Username<input name="username" autocomplete="username" required></label>
          <label>Password<input name="password" type="password" autocomplete="current-password" required></label>
          <button class="btn" type="submit">LOG IN</button>
        </form>`;
  }

  function renderDialog() {
    const signup = state.mode === 'signup';
    title.textContent = signup ? 'Create an account' : 'Log in';
    body.innerHTML = authForm(state.mode)
      + `<button type="button" class="account-switch">${signup ? 'Have an account? Log in' : 'No account? Create one'}</button>`;
    errorBox.textContent = state.error;
    body.querySelector('form').addEventListener('submit', submit);
    body.querySelector('.account-switch').addEventListener('click', () => {
      state.mode = signup ? 'login' : 'signup';
      state.error = '';
      renderDialog();
    });
  }

  async function submit(event) {
    event.preventDefault();
    const data = new FormData(event.target);
    const mode = event.target.dataset.mode;
    try {
      state.error = '';
      errorBox.textContent = '';
      const session = await post(`auth/${mode}`, { username: data.get('username'), password: data.get('password') });
      state.user = session.user;
      // Admins land on the dashboard; everyone else stays on the page they logged in from.
      if (session.is_admin) {
        location.href = '/admin/';
        return;
      }
      dialog.close();
      sync();
    } catch (error) {
      state.error = messageFor(error);
      errorBox.textContent = state.error;
    }
  }

  async function logout() {
    try { await post('auth/logout'); } catch { /* session already gone */ }
    state.user = null;
    sync();
  }

  function openDialog(mode = 'login') {
    state.mode = mode;
    state.error = '';
    renderDialog();
    dialog.showModal();
  }

  window.hbAccount = { open: openDialog, logout, get user() { return state.user; } };

  dialog.querySelector('.account-close').addEventListener('click', () => dialog.close());

  renderEntry();

  fetch('/api/auth/session', { credentials: 'same-origin' })
    .then((response) => (response.ok ? response.json() : null))
    .then((session) => {
      state.user = session?.user || null;
      sync();
    })
    .catch(() => {});
})();