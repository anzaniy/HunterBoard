export const COMMENT_MAX = 1500;

export function pageKey(pathname) {
  const raw = String(pathname ?? '').split('?')[0].split('#')[0];
  const trailing = raw.endsWith('/');
  let path = raw.replace(/^\/+|\/+$/g, '');
  if (!path) return 'index.html';
  // A single segment with a trailing slash is a section index (/wilds/ -> wilds/index.html).
  if (trailing && !path.includes('/') && !/\.[a-z0-9]+$/i.test(path)) return `${path}/index.html`;
  if (!/\.[a-z0-9]+$/i.test(path)) path += '.html';
  return path;
}

export function commentPageAllowed(pathname) {
  const key = pageKey(pathname);
  if (key === 'wilds/index.html' || key === 'wilds/builds.html') return true;
  // The tutorial index is not a detail page even though it matches the slug pattern.
  return key !== 'wilds/tutorials/index.html' && /^wilds\/tutorials\/[a-z0-9-]+\.html$/.test(key);
}

export function validateComment(value) {
  if (typeof value !== 'string') return { ok: false, error: 'invalid_comment' };
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed.length <= COMMENT_MAX
    ? { ok: true, value: trimmed }
    : { ok: false, error: 'invalid_comment' };
}