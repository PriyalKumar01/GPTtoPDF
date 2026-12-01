export interface StoredAuthSession {
  id: string;
  name: string;
  email: string;
  provider: string;
  age?: number;
  expiresAt?: number;
}

export const AUTH_SESSION_DURATION_MS = 30 * 24 * 60 * 60 * 1000; // 30 days (1 month)
const AUTH_COOKIE_NAME = 'qs_auth_session';
const AUTH_COOKIE_MAX_AGE_SECONDS = 30 * 24 * 60 * 60; // 2,592,000 seconds
const AUTH_CHANNEL_NAME = 'qs_auth_channel';

function readCookie(name: string): string | null {
  if (typeof document === 'undefined') return null;
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = document.cookie.match(new RegExp(`(?:^|; )${escaped}=([^;]*)`));
  return match ? decodeURIComponent(match[1]) : null;
}

function writeAuthCookie(session: StoredAuthSession): void {
  if (typeof document === 'undefined') return;
  const payload = encodeURIComponent(JSON.stringify(session));
  const secureFlag =
    typeof window !== 'undefined' && window.location.protocol === 'https:' ? '; Secure' : '';
  document.cookie = `${AUTH_COOKIE_NAME}=${payload}; Max-Age=${AUTH_COOKIE_MAX_AGE_SECONDS}; Path=/; SameSite=Lax${secureFlag}`;
}

function deleteAuthCookie(): void {
  if (typeof document === 'undefined') return;
  const secureFlag =
    typeof window !== 'undefined' && window.location.protocol === 'https:' ? '; Secure' : '';
  document.cookie = `${AUTH_COOKIE_NAME}=; Max-Age=0; Path=/; SameSite=Lax${secureFlag}`;
}

export function broadcastAuthEvent(type: 'LOGIN' | 'LOGOUT'): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new Event('qs_auth_changed'));
  try {
    if ('BroadcastChannel' in window) {
      const channel = new BroadcastChannel(AUTH_CHANNEL_NAME);
      channel.postMessage({ type, at: Date.now() });
      channel.close();
    }
  } catch {
    // Ignore BroadcastChannel unavailability in restricted contexts
  }
}

export function saveAuthSession(user: {
  id?: string;
  name?: string;
  email: string;
  provider?: string;
  age?: number;
}): StoredAuthSession {
  const email = user.email.trim();
  const displayName = (user.name || '').trim() || email.split('@')[0] || 'User';
  const expiresAt = Date.now() + AUTH_SESSION_DURATION_MS;

  const session: StoredAuthSession = {
    id: user.id || '',
    name: displayName,
    email,
    provider: user.provider || 'google',
    age: user.age && user.age > 0 ? user.age : undefined,
    expiresAt,
  };

  if (typeof window !== 'undefined') {
    localStorage.setItem('qs_user_id', session.id);
    localStorage.setItem('qs_user_name', session.name);
    localStorage.setItem('qs_user_email', session.email);
    localStorage.setItem('qs_user_provider', session.provider);
    localStorage.setItem('qs_auth_expires_at', String(expiresAt));
    if (session.age) {
      localStorage.setItem('qs_user_age', String(session.age));
    }
    writeAuthCookie(session);
    broadcastAuthEvent('LOGIN');
  }

  return session;
}

export function clearAuthSession(): void {
  if (typeof window === 'undefined') return;
  localStorage.removeItem('qs_user_id');
  localStorage.removeItem('qs_user_name');
  localStorage.removeItem('qs_user_email');
  localStorage.removeItem('qs_user_provider');
  localStorage.removeItem('qs_user_age');
  localStorage.removeItem('qs_auth_expires_at');
  localStorage.removeItem('qs_reg_name');
  localStorage.removeItem('qs_reg_age');
  localStorage.removeItem('user_email');
  localStorage.removeItem('user_name');
  sessionStorage.clear();
  deleteAuthCookie();
  broadcastAuthEvent('LOGOUT');
}

export function getAuthSession(): StoredAuthSession | null {
  if (typeof window === 'undefined') return null;

  let email =
    localStorage.getItem('qs_user_email') ||
    localStorage.getItem('user_email') ||
    '';
  let name =
    localStorage.getItem('qs_user_name') ||
    localStorage.getItem('user_name') ||
    '';
  let provider = localStorage.getItem('qs_user_provider') || 'google';
  let id = localStorage.getItem('qs_user_id') || '';
  let ageStr = localStorage.getItem('qs_user_age');
  let age = ageStr ? parseInt(ageStr, 10) : undefined;
  const expiresRaw = localStorage.getItem('qs_auth_expires_at');
  let expiresAt = expiresRaw ? parseInt(expiresRaw, 10) : undefined;

  // Recover seamlessly from 30-day persistent cookie if localStorage was cleared or uninitialized in a tab
  if (!email.trim()) {
    try {
      const cookieVal = readCookie(AUTH_COOKIE_NAME);
      if (cookieVal) {
        const parsed = JSON.parse(cookieVal) as Partial<StoredAuthSession>;
        if (parsed.email && parsed.email.trim()) {
          email = parsed.email.trim();
          name = (parsed.name || '').trim() || email.split('@')[0];
          provider = parsed.provider || 'google';
          id = parsed.id || '';
          age = parsed.age;
          expiresAt = parsed.expiresAt || Date.now() + AUTH_SESSION_DURATION_MS;

          localStorage.setItem('qs_user_id', id);
          localStorage.setItem('qs_user_name', name);
          localStorage.setItem('qs_user_email', email);
          localStorage.setItem('qs_user_provider', provider);
          localStorage.setItem('qs_auth_expires_at', String(expiresAt));
          if (age) localStorage.setItem('qs_user_age', String(age));
        }
      }
    } catch {
      // Ignore malformed cookie
    }
  }

  if (!email.trim()) return null;

  // Check 30-day session expiration
  if (expiresAt && Number.isFinite(expiresAt) && Date.now() > expiresAt) {
    clearAuthSession();
    return null;
  }

  const resolvedName = name.trim() || email.split('@')[0] || 'User';
  const session: StoredAuthSession = {
    id,
    name: resolvedName,
    email: email.trim(),
    provider,
    age: age && !Number.isNaN(age) ? age : undefined,
    expiresAt: expiresAt || Date.now() + AUTH_SESSION_DURATION_MS,
  };

  // Backfill expiry timestamp & 30-day cookie for sessions saved prior to this update
  if (!expiresRaw || !readCookie(AUTH_COOKIE_NAME)) {
    localStorage.setItem('qs_auth_expires_at', String(session.expiresAt));
    localStorage.setItem('qs_user_name', resolvedName);
    writeAuthCookie(session);
  }

  return session;
}

export const AUTH_BROADCAST_CHANNEL = AUTH_CHANNEL_NAME;
