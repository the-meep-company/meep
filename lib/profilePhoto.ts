import type { User } from '@supabase/supabase-js';

/**
 * The photo on the user's Google account, if they signed in with Google.
 * Supabase copies it into user_metadata on every Google sign-in.
 */
export function googlePhotoUrl(user: User | null): string | null {
  const meta = user?.user_metadata ?? {};
  const url: unknown = meta.avatar_url ?? meta.picture;
  if (typeof url !== 'string' || !url.startsWith('https://')) return null;
  // Google serves a 96px thumbnail by default (".../photo=s96-c"); ask for a sharper one.
  return url.replace(/=s\d+-c$/, '=s256-c');
}

/** The user's name from their sign-in provider, for initials. */
export function displayName(user: User | null): string | null {
  const meta = user?.user_metadata ?? {};
  const name: unknown = meta.full_name ?? meta.name;
  return typeof name === 'string' && name.trim() ? name.trim() : null;
}
