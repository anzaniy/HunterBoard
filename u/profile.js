import { PLATFORMS, WEAPONS, LIMITS } from '../shared/profile-meta.mjs';

const $ = (id) => document.getElementById(id);
const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const target = (new URLSearchParams(location.search).get('u') || '').trim().toLowerCase();

const MESSAGES = {
  avatar_too_large: 'That photo is too large. Pick a smaller image.',
  avatar_invalid: 'Use a JPEG, PNG or WebP image.',
  display_name_invalid: 'Display name is too long.',
  bio_invalid: 'Bio is too long.',
  hunter_rank_invalid: 'Hunter Rank must be a whole number from 1 to 999.',
  platform_invalid: 'Pick a platform from the list.',
  main_weapon_invalid: 'Pick a weapon from the list.',
  discord_invalid: 'Discord allows letters, numbers, . _ # - only.',
  link_invalid: 'YouTube and website links must start with http:// or https://.',
};

const state = { profile: null, session: null, avatar: '' };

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
    error.code = data?.error;
    throw error;
  }
  return data;
}

function setStatus(message, html = false) {
  const status = $('profileStatus');
  status.hidden = false;
  status.className = 'profile-status';
  if (html) status.innerHTML = message;
  else status.textContent = message;
}

function avatarHtml(profile) {
  const name = (profile.display_name || profile.username || '?').trim();
  const initials = name.slice(0, 2).toUpperCase() || '?';
  return profile.avatar
    ? `<span class="profile-avatar"><img src="${esc(profile.avatar)}" alt=""></span>`
    : `<span class="profile-avatar fallback" aria-hidden="true">${esc(initials)}</span>`;
}

const httpUrl = (value) => /^https?:\/\//i.test(value || '');

function renderProfile() {
  const profile = state.profile;
  const name = profile.display_name || profile.username;
  document.title = `${name} — Hunter Board`;

  const facts = [];
  if (profile.hunter_rank) facts.push(`<li><span>HR</span>${esc(profile.hunter_rank)}</li>`);
  if (profile.platform) facts.push(`<li><span>PLATFORM</span>${esc(profile.platform)}</li>`);
  if (profile.main_weapon) facts.push(`<li><span>MAIN</span>${esc(profile.main_weapon)}</li>`);

  const links = [];
  if (profile.discord) links.push(`<span>DISCORD ${esc(profile.discord)}</span>`);
  if (httpUrl(profile.youtube)) links.push(`<a href="${esc(profile.youtube)}" target="_blank" rel="noopener noreferrer">YOUTUBE ↗</a>`);
  if (httpUrl(profile.website)) links.push(`<a href="${esc(profile.website)}" target="_blank" rel="noopener noreferrer">WEBSITE ↗</a>`);

  const owner = state.session === profile.username;
  $('profileCard').innerHTML = `
    ${avatarHtml(profile)}
    <div class="profile-body">
      <p class="eyebrow">HUNTER PROFILE</p>
      <h1 class="profile-name">${esc(name)}</h1>
      <p class="profile-handle">@${esc(profile.username)}${profile.is_admin ? '<span class="profile-tag">ADMIN</span>' : ''}</p>
      ${profile.bio ? `<p class="profile-bio">${esc(profile.bio)}</p>` : ''}
      ${facts.length ? `<ul class="profile-facts">${facts.join('')}</ul>` : ''}
      ${links.length ? `<p class="profile-links">${links.join('')}</p>` : ''}
      ${owner ? '<div class="profile-actions"><button class="btn" type="button" id="editBtn">EDIT PROFILE</button></div>' : ''}
    </div>`;
  $('profileCard').hidden = false;
  $('profileStatus').hidden = true;
  $('editBtn')?.addEventListener('click', openEdit);
}

function fillSelects() {
  $('platformSelect').innerHTML = '<option value="">Not set</option>'
    + PLATFORMS.map((platform) => `<option>${esc(platform)}</option>`).join('');
  $('weaponSelect').innerHTML = '<option value="">Not set</option>'
    + WEAPONS.map((weapon) => `<option>${esc(weapon)}</option>`).join('');
}

function renderAvatarPreview() {
  $('avatarPreview').innerHTML = avatarHtml({ ...state.profile, avatar: state.avatar });
}

function populateForm() {
  const profile = state.profile;
  const form = $('editForm');
  form.display_name.value = profile.display_name;
  form.hunter_rank.value = profile.hunter_rank ?? '';
  form.platform.value = profile.platform;
  form.main_weapon.value = profile.main_weapon;
  form.bio.value = profile.bio;
  form.discord.value = profile.discord;
  form.youtube.value = profile.youtube;
  form.website.value = profile.website;
  state.avatar = profile.avatar;
  renderAvatarPreview();
  $('saveStatus').textContent = '';
  $('saveStatus').className = 'save-status';
  $('photoStatus').textContent = '';
}

function openEdit() {
  populateForm();
  $('profileEdit').hidden = false;
  $('profileEdit').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function closeEdit() {
  $('profileEdit').hidden = true;
}

function shrink(file) {
  return new Promise((resolve, reject) => {
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) {
      reject(new Error('type'));
      return;
    }
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      const size = 256;
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const context = canvas.getContext('2d');
      const scale = Math.max(size / image.width, size / image.height);
      const width = image.width * scale;
      const height = image.height * scale;
      context.drawImage(image, (size - width) / 2, (size - height) / 2, width, height);
      URL.revokeObjectURL(url);
      let quality = 0.85;
      let data = canvas.toDataURL('image/jpeg', quality);
      while (data.length > LIMITS.avatar && quality > 0.4) {
        quality -= 0.15;
        data = canvas.toDataURL('image/jpeg', quality);
      }
      if (data.length > LIMITS.avatar) reject(new Error('large'));
      else resolve(data);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('read'));
    };
    image.src = url;
  });
}

$('avatarInput').addEventListener('change', async (event) => {
  const file = event.target.files?.[0];
  event.target.value = '';
  if (!file) return;
  try {
    state.avatar = await shrink(file);
    renderAvatarPreview();
    $('photoStatus').textContent = 'Photo ready — save to publish it.';
    $('photoStatus').className = 'save-status ok';
  } catch (error) {
    $('photoStatus').textContent = error.message === 'large'
      ? 'That photo is still too large. Try a smaller one.'
      : 'Could not read that image. Use JPEG, PNG or WebP.';
    $('photoStatus').className = 'save-status bad';
  }
});

$('avatarClear').addEventListener('click', () => {
  state.avatar = '';
  renderAvatarPreview();
  $('photoStatus').textContent = 'Photo removed — save to apply.';
  $('photoStatus').className = 'save-status ok';
});

$('cancelEdit').addEventListener('click', closeEdit);

$('editForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const data = new FormData(event.target);
  const status = $('saveStatus');
  status.className = 'save-status';
  status.textContent = 'Saving…';
  try {
    const response = await request('profile', {
      method: 'PUT',
      body: JSON.stringify({
        display_name: data.get('display_name'),
        bio: data.get('bio'),
        hunter_rank: data.get('hunter_rank') === '' ? null : Number(data.get('hunter_rank')),
        platform: data.get('platform'),
        main_weapon: data.get('main_weapon'),
        discord: data.get('discord'),
        youtube: data.get('youtube'),
        website: data.get('website'),
        avatar: state.avatar,
      }),
    });
    state.profile = response.profile;
    state.session = response.profile.username;
    closeEdit();
    renderProfile();
    setStatus('Profile saved.');
    $('profileStatus').classList.add('ok');
  } catch (error) {
    status.className = 'save-status bad';
    status.textContent = MESSAGES[error.code] || 'Could not save. Check your input and try again.';
  }
});

document.addEventListener('hb:account', (event) => {
  state.session = event.detail.user;
  if (!target && state.session) {
    location.replace(`/u/?u=${encodeURIComponent(state.session)}`);
    return;
  }
  if (!state.session) closeEdit();
  if (state.profile) renderProfile();
  else if (!target) setStatus('Log in to see your profile. Use LOG IN in the top bar.');
});

(async () => {
  fillSelects();
  const sessionPromise = fetch('/api/auth/session', { credentials: 'same-origin' })
    .then((response) => (response.ok ? response.json() : null))
    .catch(() => null);

  if (!target) {
    const session = await sessionPromise;
    state.session = session?.user || null;
    if (state.session) {
      location.replace(`/u/?u=${encodeURIComponent(state.session)}`);
      return;
    }
    setStatus('Log in to see your profile. Use LOG IN in the top bar.');
    return;
  }

  try {
    const [session, profile] = await Promise.all([
      sessionPromise,
      request(`profiles/${encodeURIComponent(target)}`),
    ]);
    state.session = session?.user || null;
    state.profile = profile.profile;
    renderProfile();
  } catch (error) {
    if (error.status === 404) setStatus('Profile not found. <a href="../index.html">Back home</a>.', true);
    else setStatus('Could not load this profile. Try again later.');
  }
})();