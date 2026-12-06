import fs from 'fs';
import path from 'path';

export interface UserRecord {
  id: string;
  name: string;
  age?: number;
  email: string;
  provider: 'google' | 'github' | 'facebook' | 'twitter' | 'email' | 'college-id' | string;
  verified: boolean;
  avatarUrl?: string;
  isBanned?: boolean;
  banReason?: string;
  bannedAt?: string;
  role?: 'user' | 'owner' | 'admin';
  createdAt: string;
  lastLoginAt: string;
}

const DB_DIR = path.join(process.cwd(), 'data');
const DB_FILE = path.join(DB_DIR, 'users.json');

// Master owner emails
export const OWNER_EMAIL = 'priyalkumar06@gmail.com';
export const OWNER_EMAILS = ['priyalkumar06@gmail.com', 'priyalkumar01@gmail.com'];

export const DEFAULT_AUTH_BAN_REASON =
  'Your account has been suspended by Qwik Save Administration due to a Terms & Conditions violation.';

export function sanitizeBanReason(reason?: string | null): string {
  const raw = String(reason || '').trim();
  if (!raw || /supabase/i.test(raw)) {
    return DEFAULT_AUTH_BAN_REASON;
  }
  return raw;
}

export function isAuthSyncedBanReason(reason?: string | null): boolean {
  const raw = String(reason || '').trim().toLowerCase();
  if (!raw) return true;
  return (
    raw.includes('supabase') ||
    raw.includes('qwik save administration') ||
    raw.includes('platform administration') ||
    raw === DEFAULT_AUTH_BAN_REASON.toLowerCase()
  );
}

export function isOwnerEmail(email?: string | null): boolean {
  if (!email) return false;
  return OWNER_EMAILS.includes(email.toLowerCase().trim());
}

export function getSupabaseConfig() {
  const url =
    process.env.SUPABASE_URL ||
    process.env.NEXT_PUBLIC_SUPABASE_URL ||
    'https://trfpjmtmsmzljcssvxnn.supabase.co';
  const anonKey =
    process.env.SUPABASE_ANON_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    'sb_publishable_PcEuGfpHy_1Hn7Ou-juSeA_VtvTjvCv';
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
  const key = serviceRoleKey || anonKey;
  return { url, key, anonKey, serviceRoleKey };
}

/**
 * Matches Java String.hashCode() so Android and Website generate identical deterministic passwords
 * for Supabase GoTrue Auth user entries.
 */
function javaStringHashCode(str: string): number {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = (Math.imul(31, hash) + str.charCodeAt(i)) | 0;
  }
  return hash;
}

function deterministicAuthPassword(email: string): string {
  const normalized = email.trim().toLowerCase();
  return `QwikSave_${javaStringHashCode(normalized)}_Secure!`;
}

function ensureDbFile() {
  try {
    if (!fs.existsSync(DB_DIR)) {
      fs.mkdirSync(DB_DIR, { recursive: true });
    }
    if (!fs.existsSync(DB_FILE)) {
      const initialUsers: UserRecord[] = [
        {
          id: 'usr_owner_priyal',
          name: 'Priyal Kumar',
          age: 21,
          email: OWNER_EMAIL,
          provider: 'google',
          verified: true,
          role: 'owner',
          isBanned: false,
          createdAt: new Date().toISOString(),
          lastLoginAt: new Date().toISOString(),
        },
      ];
      fs.writeFileSync(DB_FILE, JSON.stringify(initialUsers, null, 2), 'utf-8');
    }
  } catch (err) {
    console.error('Error initializing user database directory:', err);
  }
}

export function readAllUsers(): UserRecord[] {
  ensureDbFile();
  try {
    const raw = fs.readFileSync(DB_FILE, 'utf-8');
    const users: UserRecord[] = JSON.parse(raw);
    if (!users.some((u) => u.email.toLowerCase() === OWNER_EMAIL.toLowerCase())) {
      users.unshift({
        id: 'usr_owner_priyal',
        name: 'Priyal Kumar',
        age: 21,
        email: OWNER_EMAIL,
        provider: 'google',
        verified: true,
        role: 'owner',
        isBanned: false,
        createdAt: new Date().toISOString(),
        lastLoginAt: new Date().toISOString(),
      });
      try {
        fs.writeFileSync(DB_FILE, JSON.stringify(users, null, 2), 'utf-8');
      } catch {}
    }
    return users;
  } catch (err) {
    console.error('Failed to read users database:', err);
    return [];
  }
}

/**
 * Fetch all users from Supabase REST endpoint
 */
export async function fetchUsersFromSupabase(): Promise<UserRecord[]> {
  const { url, key } = getSupabaseConfig();
  if (!url || !key) return [];

  try {
    const res = await fetch(`${url}/rest/v1/users?select=*&order=last_login_at.desc`, {
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
      },
      cache: 'no-store',
    });

    if (!res.ok) return [];

    const data = await res.json();
    if (!Array.isArray(data)) return [];

    return data.map((row: any) => ({
      id: row.id,
      name: row.name,
      age: row.age || undefined,
      email: row.email,
      provider: row.provider,
      verified: Boolean(row.verified),
      role: row.role || 'user',
      isBanned: Boolean(row.is_banned),
      banReason: row.ban_reason || undefined,
      createdAt: row.created_at,
      lastLoginAt: row.last_login_at,
    }));
  } catch {
    return [];
  }
}

/**
 * Direct real-time lookup for a single user by email from Supabase.
 * Returns { found: false, ok: true } when Supabase explicitly confirms user doesn't exist,
 * or { found: false, ok: false } if Supabase request failed transiently.
 */
export async function lookupSupabaseUserByEmail(email: string): Promise<{
  ok: boolean;
  user: UserRecord | null;
}> {
  const { url, key } = getSupabaseConfig();
  if (!url || !key) return { ok: false, user: null };

  const normalizedEmail = email.toLowerCase().trim();
  if (!normalizedEmail) return { ok: true, user: null };

  try {
    const res = await fetch(
      `${url}/rest/v1/users?email=ilike.${encodeURIComponent(normalizedEmail)}&select=*`,
      {
        headers: {
          apikey: key,
          Authorization: `Bearer ${key}`,
        },
        cache: 'no-store',
      }
    );

    if (!res.ok) return { ok: false, user: null };
    const data = await res.json();
    if (!Array.isArray(data)) return { ok: false, user: null };
    if (data.length === 0) return { ok: true, user: null };

    const row =
      data.find((r: any) => String(r?.email || '').toLowerCase().trim() === normalizedEmail) ||
      data[0];

    return {
      ok: true,
      user: {
        id: row.id,
        name: row.name,
        age: row.age || undefined,
        email: row.email,
        provider: row.provider,
        verified: Boolean(row.verified),
        role: row.role || 'user',
        isBanned: Boolean(row.is_banned),
        banReason: row.ban_reason || undefined,
        createdAt: row.created_at,
        lastLoginAt: row.last_login_at,
        ...(row.platform ? { platform: row.platform } : {}),
      } as UserRecord & { platform?: string },
    };
  } catch {
    return { ok: false, user: null };
  }
}

export async function getSupabaseUserByEmail(email: string): Promise<UserRecord | null> {
  const res = await lookupSupabaseUserByEmail(email);
  return res.user;
}

/**
 * Checks Supabase GoTrue Auth (auth.users) directly for ban status so banning a user
 * from Supabase Dashboard -> Authentication -> Users immediately logs them out everywhere.
 */
export async function checkSupabaseAuthBanStatus(email: string): Promise<{
  checked: boolean;
  isBanned: boolean;
  existsInAuth?: boolean;
}> {
  const { url, anonKey, serviceRoleKey } = getSupabaseConfig();
  if (!url || !anonKey) return { checked: false, isBanned: false };

  const normalizedEmail = email.toLowerCase().trim();
  if (!normalizedEmail || !/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(normalizedEmail)) {
    return { checked: false, isBanned: false };
  }

  // 1. If service role key is set, query GoTrue Admin Users API directly
  if (serviceRoleKey) {
    try {
      const adminRes = await fetch(
        `${url}/auth/v1/admin/users?filter=${encodeURIComponent(normalizedEmail)}&per_page=10`,
        {
          headers: {
            apikey: serviceRoleKey,
            Authorization: `Bearer ${serviceRoleKey}`,
          },
          cache: 'no-store',
        }
      );
      if (adminRes.ok) {
        const json = await adminRes.json().catch(() => null);
        const list = Array.isArray(json?.users) ? json.users : [];
        const matched = list.find(
          (u: any) => String(u?.email || '').toLowerCase().trim() === normalizedEmail
        );
        if (!matched) return { checked: true, isBanned: false, existsInAuth: false };
        const bannedUntil = matched?.banned_until ? new Date(matched.banned_until).getTime() : 0;
        return {
          checked: true,
          isBanned: Boolean(bannedUntil && bannedUntil > Date.now()),
          existsInAuth: true,
        };
      }
    } catch {}
  }

  // 2. Otherwise check GoTrue password token endpoint for deterministic users (catches user_banned)
  try {
    const res = await fetch(`${url}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: {
        apikey: anonKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        email: normalizedEmail,
        password: deterministicAuthPassword(normalizedEmail),
      }),
      cache: 'no-store',
    });

    if (res.ok) {
      return { checked: true, isBanned: false, existsInAuth: true };
    }

    const errJson = await res.json().catch(() => null);
    const code = String(errJson?.error_code || errJson?.error || '').toLowerCase();
    const msg = String(errJson?.msg || errJson?.error_description || '').toLowerCase();
    if (code === 'user_banned' || msg.includes('user is banned') || msg.includes('banned')) {
      return { checked: true, isBanned: true, existsInAuth: true };
    }
    return { checked: false, isBanned: false };
  } catch {
    return { checked: false, isBanned: false };
  }
}

/**
 * Verifies a user-supplied Supabase access_token directly against GoTrue /auth/v1/user.
 * Succeeds even without SUPABASE_SERVICE_ROLE_KEY and proves the user is currently active & unbanned.
 */
export async function verifyLiveAuthAccessToken(
  accessToken: string,
  expectedEmail: string
): Promise<{ verified: boolean; isBanned: boolean }> {
  const { url, anonKey } = getSupabaseConfig();
  const cleanEmail = expectedEmail.toLowerCase().trim();
  if (!url || !anonKey || !accessToken || !cleanEmail) {
    return { verified: false, isBanned: false };
  }

  try {
    const res = await fetch(`${url}/auth/v1/user`, {
      headers: {
        apikey: anonKey,
        Authorization: `Bearer ${accessToken}`,
      },
      cache: 'no-store',
    });

    if (res.ok) {
      const user = await res.json().catch(() => null);
      const tokenEmail = String(user?.email || '').toLowerCase().trim();
      if (tokenEmail !== cleanEmail) {
        return { verified: false, isBanned: false };
      }
      const bannedUntil = user?.banned_until ? new Date(user.banned_until).getTime() : 0;
      return {
        verified: true,
        isBanned: Boolean(bannedUntil && bannedUntil > Date.now()),
      };
    }

    const errJson = await res.json().catch(() => null);
    const code = String(errJson?.error_code || errJson?.error || '').toLowerCase();
    const msg = String(errJson?.msg || errJson?.error_description || '').toLowerCase();
    if (code === 'user_banned' || msg.includes('banned')) {
      return { verified: true, isBanned: true };
    }
    return { verified: false, isBanned: false };
  } catch {
    return { verified: false, isBanned: false };
  }
}

/**
 * Ensures the user also exists in Supabase GoTrue Auth (auth.users) for fallback flows
 * (e.g. Android native Google id_token, or X/Twitter before Supabase provider toggle is enabled).
 * For website Google/GitHub OAuth, Supabase GoTrue handles auth.users & auth.identities natively.
 */
export async function syncUserToSupabaseAuth(
  user: UserRecord,
  source: 'website' | 'android' = 'website',
  options?: { idToken?: string }
): Promise<{ synced: boolean; method?: string; error?: string }> {
  const { url, anonKey, serviceRoleKey } = getSupabaseConfig();
  if (!url || !anonKey) return { synced: false, error: 'Missing Supabase config' };

  const normalizedEmail = user.email.toLowerCase().trim();
  // GoTrue requires a syntactically valid email with a real TLD
  if (!normalizedEmail || !/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(normalizedEmail) || normalizedEmail.endsWith('.auth')) {
    return { synced: false, error: 'Non-routable email skipped for GoTrue Auth' };
  }

  // 0. If Android passed a real Google ID token, sign in via GoTrue id_token grant
  // so Supabase creates a genuine 'google' identity in auth.identities and updates last_sign_in_at!
  if (options?.idToken) {
    try {
      const idRes = await fetch(`${url}/auth/v1/token?grant_type=id_token`, {
        method: 'POST',
        headers: {
          apikey: anonKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          provider: 'google',
          id_token: options.idToken,
        }),
      });
      if (idRes.ok) {
        const idJson = await idRes.json().catch(() => null);
        const accessToken = idJson?.access_token;
        if (accessToken) {
          const existingMeta = idJson?.user?.user_metadata || {};
          const prevPlatforms = Array.isArray(existingMeta.platforms) ? existingMeta.platforms : [];
          const mergedPlatforms = Array.from(new Set([...prevPlatforms, source]));
          await fetch(`${url}/auth/v1/user`, {
            method: 'PUT',
            headers: {
              apikey: anonKey,
              Authorization: `Bearer ${accessToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              data: {
                name: user.name,
                full_name: user.name,
                email: normalizedEmail,
                email_verified: true,
                last_platform: source,
                platforms: mergedPlatforms,
                ...(user.age ? { age: user.age } : {}),
              },
            }),
          }).catch(() => {});
        }
        return { synced: true, method: 'google_id_token' };
      }
    } catch {}
  }

  const password = deterministicAuthPassword(normalizedEmail);
  const metadata = {
    name: user.name,
    full_name: user.name,
    email: normalizedEmail,
    email_verified: true,
    provider: user.provider,
    last_platform: source,
    platforms: [source],
    ...(user.age ? { age: user.age } : {}),
  };

  // Helper to trigger a real GoTrue sign-in so last_sign_in_at is populated/updated
  const touchGoTrueSignIn = async () => {
    try {
      await fetch(`${url}/auth/v1/token?grant_type=password`, {
        method: 'POST',
        headers: {
          apikey: anonKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          email: normalizedEmail,
          password,
        }),
      });
    } catch {}
  };

  // 1. When SUPABASE_SERVICE_ROLE_KEY is configured: Admin API creates or updates confirmed user
  if (serviceRoleKey) {
    try {
      const listRes = await fetch(
        `${url}/auth/v1/admin/users?filter=${encodeURIComponent(normalizedEmail)}&per_page=10`,
        {
          headers: {
            apikey: serviceRoleKey,
            Authorization: `Bearer ${serviceRoleKey}`,
          },
          cache: 'no-store',
        }
      );
      if (listRes.ok) {
        const listJson = await listRes.json().catch(() => null);
        const existing = (Array.isArray(listJson?.users) ? listJson.users : []).find(
          (u: any) => String(u?.email || '').toLowerCase().trim() === normalizedEmail
        );
        if (existing?.id) {
          const prevPlatforms = Array.isArray(existing.user_metadata?.platforms)
            ? existing.user_metadata.platforms
            : existing.user_metadata?.source
              ? [existing.user_metadata.source]
              : [];
          const mergedPlatforms = Array.from(new Set([...prevPlatforms, source]));
          const prevProviders: string[] = Array.isArray(existing.app_metadata?.providers)
            ? existing.app_metadata.providers
            : existing.app_metadata?.provider
              ? [existing.app_metadata.provider]
              : [];
          const mergedProviders = Array.from(new Set([...prevProviders, user.provider].filter(Boolean)));

          await fetch(`${url}/auth/v1/admin/users/${existing.id}`, {
            method: 'PUT',
            headers: {
              apikey: serviceRoleKey,
              Authorization: `Bearer ${serviceRoleKey}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              user_metadata: {
                ...(existing.user_metadata || {}),
                name: user.name,
                full_name: user.name,
                email: normalizedEmail,
                email_verified: true,
                provider: mergedProviders.join(' + ') || user.provider,
                last_platform: source,
                platforms: mergedPlatforms,
                ...(user.age ? { age: user.age } : {}),
              },
              app_metadata: {
                ...(existing.app_metadata || {}),
                provider: existing.app_metadata?.provider || user.provider,
                providers: mergedProviders,
              },
            }),
          }).catch(() => {});

          await touchGoTrueSignIn();
          return { synced: true, method: 'admin_update' };
        }
      }

      const adminRes = await fetch(`${url}/auth/v1/admin/users`, {
        method: 'POST',
        headers: {
          apikey: serviceRoleKey,
          Authorization: `Bearer ${serviceRoleKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          email: normalizedEmail,
          password,
          email_confirm: true,
          user_metadata: metadata,
          app_metadata: { provider: user.provider, providers: [user.provider] },
        }),
      });
      if (adminRes.ok) {
        await touchGoTrueSignIn();
        return { synced: true, method: 'admin_create' };
      }
    } catch {}
  }

  // 2. Check if user already exists in GoTrue via password sign-in (updates last_sign_in_at!)
  try {
    const loginRes = await fetch(`${url}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: {
        apikey: anonKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        email: normalizedEmail,
        password,
      }),
    });
    if (loginRes.ok) {
      const loginJson = await loginRes.json().catch(() => null);
      const accessToken = loginJson?.access_token;
      if (accessToken) {
        const existingMeta = loginJson?.user?.user_metadata || {};
        const prevPlatforms = Array.isArray(existingMeta.platforms)
          ? existingMeta.platforms
          : existingMeta.source
            ? [existingMeta.source]
            : [];
        const mergedPlatforms = Array.from(new Set([...prevPlatforms, source]));
        await fetch(`${url}/auth/v1/user`, {
          method: 'PUT',
          headers: {
            apikey: anonKey,
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            data: {
              ...existingMeta,
              name: user.name,
              full_name: user.name,
              email: normalizedEmail,
              email_verified: true,
              provider: user.provider,
              last_platform: source,
              platforms: mergedPlatforms,
            },
          }),
        }).catch(() => {});
      }
      return { synced: true, method: 'token_signin' };
    }
  } catch {}

  // 3. Create user in GoTrue Auth (/auth/v1/signup) as last resort
  try {
    const signupRes = await fetch(`${url}/auth/v1/signup`, {
      method: 'POST',
      headers: {
        apikey: anonKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        email: normalizedEmail,
        password,
        data: metadata,
      }),
    });

    if (signupRes.ok) {
      return { synced: true, method: 'signup' };
    }
    const errText = await signupRes.text().catch(() => '');
    return { synced: false, error: errText };
  } catch (err: any) {
    return { synced: false, error: err?.message || 'Auth sync failed' };
  }
}

/**
 * Sync user to Supabase public.users table without overwriting ban flags
 */
export async function syncUserToSupabase(
  user: UserRecord,
  _source: 'website' | 'android' = 'website'
): Promise<void> {
  const { url, key } = getSupabaseConfig();
  if (!url || !key) return;

  try {
    const existingRemote = await getSupabaseUserByEmail(user.email);
    const ownerRole = isOwnerEmail(user.email) ? 'owner' : existingRemote?.role || user.role || 'user';

    // Preserve multiple login providers cleanly (e.g. "google + github")
    const prevParts = String(existingRemote?.provider || '')
      .split(/\s*\+\s*|\s*,\s*/)
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    const nextParts = String(user.provider || '')
      .split(/\s*\+\s*|\s*,\s*/)
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    const mergedProvider = Array.from(new Set([...prevParts, ...nextParts])).join(' + ') || user.provider;

    if (existingRemote) {
      await fetch(
        `${url}/rest/v1/users?email=eq.${encodeURIComponent(existingRemote.email)}`,
        {
          method: 'PATCH',
          headers: {
            apikey: key,
            Authorization: `Bearer ${key}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            name: user.name,
            age: user.age || null,
            provider: mergedProvider,
            verified: user.verified,
            role: ownerRole,
            last_login_at: user.lastLoginAt,
          }),
        }
      );
    } else {
      await fetch(`${url}/rest/v1/users`, {
        method: 'POST',
        headers: {
          apikey: key,
          Authorization: `Bearer ${key}`,
          'Content-Type': 'application/json',
          Prefer: 'resolution=merge-duplicates',
        },
        body: JSON.stringify({
          id: user.id,
          name: user.name,
          age: user.age || null,
          email: user.email.toLowerCase().trim(),
          provider: mergedProvider,
          verified: user.verified,
          role: ownerRole,
          is_banned: Boolean(user.isBanned),
          ban_reason: user.banReason || null,
          created_at: user.createdAt,
          last_login_at: user.lastLoginAt,
        }),
      });
    }
  } catch (e) {
    console.warn('Supabase sync warning:', e);
  }
}

/**
 * Updates last_login_at timestamp in Supabase for real-time active user monitoring
 */
export async function touchUserLastSeen(email: string): Promise<void> {
  const { url, key } = getSupabaseConfig();
  if (!url || !key || !email) return;
  try {
    await fetch(
      `${url}/rest/v1/users?email=ilike.${encodeURIComponent(email.toLowerCase().trim())}`,
      {
        method: 'PATCH',
        headers: {
          apikey: key,
          Authorization: `Bearer ${key}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          last_login_at: new Date().toISOString(),
        }),
      }
    );
  } catch {}
}

/**
 * Sync ban status to Supabase (and local cache)
 */
export async function syncBanToSupabase(
  email: string,
  isBanned: boolean,
  reason?: string
): Promise<boolean> {
  const { url, key } = getSupabaseConfig();
  if (!url || !key) return false;

  try {
    const res = await fetch(
      `${url}/rest/v1/users?email=ilike.${encodeURIComponent(email.toLowerCase().trim())}`,
      {
        method: 'PATCH',
        headers: {
          apikey: key,
          Authorization: `Bearer ${key}`,
          'Content-Type': 'application/json',
          Prefer: 'return=representation',
        },
        body: JSON.stringify({
          is_banned: isBanned,
          ban_reason: isBanned ? reason || 'Suspended by platform administration' : null,
        }),
      }
    );
    return res.ok;
  } catch (e) {
    console.warn('Supabase ban update warning:', e);
    return false;
  }
}

/**
 * Delete user from Supabase
 */
export async function deleteUserFromSupabase(email: string): Promise<boolean> {
  const { url, key } = getSupabaseConfig();
  if (!url || !key) return false;

  try {
    const res = await fetch(
      `${url}/rest/v1/users?email=ilike.${encodeURIComponent(email.toLowerCase().trim())}`,
      {
        method: 'DELETE',
        headers: {
          apikey: key,
          Authorization: `Bearer ${key}`,
        },
      }
    );
    return res.ok;
  } catch (e) {
    console.warn('Supabase delete warning:', e);
    return false;
  }
}

export function saveOrUpdateUser(user: {
  name: string;
  age?: number;
  email: string;
  provider: string;
  avatarUrl?: string;
}): UserRecord {
  ensureDbFile();
  const users = readAllUsers();
  const normalizedEmail = user.email.toLowerCase().trim();

  const existingIndex = users.findIndex(
    (u) => u.email.toLowerCase().trim() === normalizedEmail
  );

  const now = new Date().toISOString();
  const isOwner = isOwnerEmail(normalizedEmail);

  let resultUser: UserRecord;

  if (existingIndex >= 0) {
    const existing = users[existingIndex];
    resultUser = {
      ...existing,
      name: user.name.trim() || existing.name,
      age: user.age && user.age > 0 ? user.age : existing.age,
      provider: user.provider || existing.provider,
      avatarUrl: user.avatarUrl || existing.avatarUrl,
      verified: true,
      role: isOwner ? 'owner' : existing.role || 'user',
      isBanned: isOwner ? false : Boolean(existing.isBanned),
      lastLoginAt: now,
    };
    users[existingIndex] = resultUser;
  } else {
    resultUser = {
      id: isOwner
        ? 'usr_owner_priyal'
        : `usr_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`,
      name: user.name.trim() || normalizedEmail.split('@')[0],
      age: user.age && user.age > 0 ? user.age : undefined,
      email: normalizedEmail,
      provider: user.provider,
      verified: true,
      avatarUrl: user.avatarUrl,
      role: isOwner ? 'owner' : 'user',
      isBanned: false,
      createdAt: now,
      lastLoginAt: now,
    };
    users.push(resultUser);
  }

  try {
    fs.writeFileSync(DB_FILE, JSON.stringify(users, null, 2), 'utf-8');
  } catch {}

  return resultUser;
}

export function getUserByEmail(email: string): UserRecord | null {
  const users = readAllUsers();
  const target = email.toLowerCase().trim();
  return users.find((u) => u.email.toLowerCase().trim() === target) || null;
}

export function isUserBanned(email: string): boolean {
  if (isOwnerEmail(email)) return false;
  const user = getUserByEmail(email);
  if (!user) return false;
  return Boolean(user.isBanned);
}

export function banUser(
  email: string,
  ban: boolean,
  reason?: string
): { success: boolean; user?: UserRecord; error?: string } {
  ensureDbFile();
  const normalizedEmail = email.toLowerCase().trim();
  if (isOwnerEmail(normalizedEmail)) {
    return { success: false, error: 'Cannot ban the platform owner.' };
  }

  const users = readAllUsers();
  const index = users.findIndex(
    (u) => u.email.toLowerCase().trim() === normalizedEmail
  );

  if (index >= 0) {
    users[index].isBanned = ban;
    if (ban) {
      users[index].banReason = reason || 'Suspended by platform administrator';
      users[index].bannedAt = new Date().toISOString();
    } else {
      delete users[index].banReason;
      delete users[index].bannedAt;
    }
    try {
      fs.writeFileSync(DB_FILE, JSON.stringify(users, null, 2), 'utf-8');
    } catch {}
  }

  syncBanToSupabase(normalizedEmail, ban, reason).catch(() => {});
  return { success: true, user: index >= 0 ? users[index] : undefined };
}

export function deleteUser(email: string): { success: boolean; error?: string } {
  ensureDbFile();
  const normalizedEmail = email.toLowerCase().trim();
  if (isOwnerEmail(normalizedEmail)) {
    return { success: false, error: 'Cannot delete the platform owner.' };
  }

  const users = readAllUsers();
  const filtered = users.filter(
    (u) => u.email.toLowerCase().trim() !== normalizedEmail
  );

  try {
    fs.writeFileSync(DB_FILE, JSON.stringify(filtered, null, 2), 'utf-8');
  } catch {}

  deleteUserFromSupabase(normalizedEmail).catch(() => {});
  return { success: true };
}
