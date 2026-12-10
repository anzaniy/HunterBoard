const USERNAME_PATTERN = /^[a-z0-9_-]{3,32}$/;

export function normalizeUsername(value) {
  return String(value ?? '').trim().toLowerCase();
}

export function validateUsername(value) {
  const normalized = normalizeUsername(value);
  return USERNAME_PATTERN.test(normalized)
    ? { ok: true, value: normalized }
    : { ok: false, error: 'invalid_username' };
}

export function validatePassword(value) {
  return typeof value === 'string' && value.length >= 8 && value.length <= 200
    ? { ok: true, value }
    : { ok: false, error: 'invalid_password' };
}