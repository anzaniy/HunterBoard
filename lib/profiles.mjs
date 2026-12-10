import { LIMITS, PLATFORMS, WEAPONS } from '../shared/profile-meta.mjs';

const AVATAR = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/;
const DISCORD = /^[A-Za-z0-9._#-]*$/;
const clean = (value) => (typeof value === 'string' ? value.trim() : '');

function httpLink(value) {
  if (!value) return true;
  if (value.length > LIMITS.link) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

export function validateProfile(body) {
  const data = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
  const displayName = clean(data.display_name);
  if (displayName.length > LIMITS.displayName) return { ok: false, error: 'display_name_invalid' };
  const bio = clean(data.bio);
  if (bio.length > LIMITS.bio) return { ok: false, error: 'bio_invalid' };

  let hunterRank = null;
  if (data.hunter_rank !== null && data.hunter_rank !== undefined && data.hunter_rank !== '') {
    const rank = Number(data.hunter_rank);
    if (!Number.isInteger(rank) || rank < LIMITS.rankMin || rank > LIMITS.rankMax) return { ok: false, error: 'hunter_rank_invalid' };
    hunterRank = rank;
  }

  const platform = clean(data.platform);
  if (platform && !PLATFORMS.includes(platform)) return { ok: false, error: 'platform_invalid' };
  const weapon = clean(data.main_weapon);
  if (weapon && !WEAPONS.includes(weapon)) return { ok: false, error: 'main_weapon_invalid' };

  const discord = clean(data.discord).replace(/^@/, '');
  if (discord.length > LIMITS.discord || !DISCORD.test(discord)) return { ok: false, error: 'discord_invalid' };
  const youtube = clean(data.youtube);
  const website = clean(data.website);
  if (!httpLink(youtube) || !httpLink(website)) return { ok: false, error: 'link_invalid' };

  const avatar = typeof data.avatar === 'string' ? data.avatar.trim() : '';
  if (avatar && !AVATAR.test(avatar)) return { ok: false, error: 'avatar_invalid' };
  if (avatar.length > LIMITS.avatar) return { ok: false, error: 'avatar_too_large' };

  return {
    ok: true,
    value: { display_name: displayName, bio, hunter_rank: hunterRank, platform, main_weapon: weapon, discord, youtube, website, avatar },
  };
}