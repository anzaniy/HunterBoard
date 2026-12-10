export const QUEST_TYPES = ['ASSIGNMENT', 'OPTIONAL', 'EVENT'];

export function slugify(name) {
  const slug = String(name)
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/['\u2019]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
    .replace(/-+$/g, '');
  return slug || 'quest';
}

export function uniqueSlug(base, taken) {
  const used = new Set(taken);
  if (!used.has(base)) return base;
  let n = 2;
  while (used.has(`${base}-${n}`)) n += 1;
  return `${base}-${n}`;
}

const text = (value) => {
  if (value === null || value === undefined) return null;
  const trimmed = String(value).trim();
  return trimmed === '' ? null : trimmed;
};

function number(value) {
  if (value === null || value === undefined || value === '') return null;
  const parsed = typeof value === 'number' ? value : Number(String(value).trim());
  return Number.isFinite(parsed) ? parsed : NaN;
}

function isHttpUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

export function validateQuest(input) {
  const errors = {};
  const source = input && typeof input === 'object' ? input : {};

  const name = text(source.name);
  if (!name) errors.name = 'Nama quest wajib diisi.';

  const type = text(source.type)?.toUpperCase();
  if (!QUEST_TYPES.includes(type)) errors.type = 'Tipe harus ASSIGNMENT, OPTIONAL, atau EVENT.';

  const stars = number(source.stars);
  if (stars === null) errors.stars = 'Bintang wajib diisi.';
  else if (!Number.isInteger(stars) || stars < 0 || stars > 10) errors.stars = 'Bintang harus 0-10.';

  const hr = number(source.hr);
  if (hr === null) errors.hr = 'HR wajib diisi.';
  else if (!Number.isInteger(hr) || hr < 0 || hr > 999) errors.hr = 'HR harus 0-999.';

  const xp = number(source.xp);
  if (Number.isNaN(xp) || (xp !== null && xp < 0)) errors.xp = 'HRP harus angka ≥ 0 atau kosong.';

  const zenny = number(source.zenny);
  if (Number.isNaN(zenny) || (zenny !== null && zenny < 0)) errors.zenny = 'Zenny harus angka ≥ 0 atau kosong.';

  const time = number(source.time);
  if (time === null) errors.time = 'Durasi wajib diisi.';
  else if (!Number.isFinite(time) || time < 1 || time > 60) errors.time = 'Durasi harus 1-60 menit.';

  const objective = text(source.objective);
  if (!objective) errors.objective = 'Objective wajib diisi.';

  const monsters = Array.isArray(source.monsters)
    ? source.monsters.map((monster) => ({
        name: text(monster?.name) || '',
        hp: number(monster?.hp),
        variant: text(monster?.variant),
        note: text(monster?.note),
      }))
    : [];
  if (monsters.some((monster) => !monster.name || Number.isNaN(monster.hp))) {
    errors.monsters = 'Setiap monster butuh nama; HP harus angka atau kosong.';
  }

  const rewards = Array.isArray(source.rewards)
    ? source.rewards.map(text).filter(Boolean)
    : [];
  if (!rewards.length) errors.rewards = 'Minimal satu reward.';

  const sourceUrl = text(source.source);
  if (sourceUrl && !isHttpUrl(sourceUrl)) errors.source = 'Sumber harus URL http(s) atau kosong.';

  if (Object.keys(errors).length) return { ok: false, errors };

  return {
    ok: true,
    data: {
      name,
      type,
      stars,
      hr,
      xp: Number.isNaN(xp) ? null : xp,
      zenny: Number.isNaN(zenny) ? null : zenny,
      time,
      objective,
      target: text(source.target),
      monsters,
      unique: text(source.unique),
      rewards,
      note: text(source.note),
      source: sourceUrl,
    },
  };
}