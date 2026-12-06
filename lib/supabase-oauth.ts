'use client';

import { getSupabaseClient } from '@/lib/supabase-client';

export type OAuthProvider = 'google' | 'github' | 'twitter' | 'x';

/**
 * Initiates OAuth sign-in through Supabase GoTrue Auth for Google, GitHub, and X (OAuth 2.0).
 * Creates real provider identities ('google', 'github', 'x') in auth.identities and updates
 * last_sign_in_at automatically.
 */
export async function startQwikSaveOAuth(
  provider: OAuthProvider
): Promise<{ redirected: boolean; error?: string }> {
  if (typeof window === 'undefined') {
    return { redirected: false, error: 'OAuth must run in browser.' };
  }

  sessionStorage.setItem(
    'qs_auth_redirect',
    window.location.pathname + window.location.search
  );

  // Supabase GoTrue uses 'x' for X / Twitter (OAuth 2.0) and 'twitter' for legacy OAuth 1.0a
  const supabaseProvider: 'google' | 'github' | 'x' =
    provider === 'twitter' || provider === 'x' ? 'x' : provider;

  const supabase = getSupabaseClient();
  sessionStorage.setItem('qs_oauth_mode', 'supabase');
  sessionStorage.setItem('qs_oauth_provider', supabaseProvider);

  const redirectTo = `${window.location.origin}/auth/callback`;
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: supabaseProvider,
    options: {
      redirectTo,
      queryParams: supabaseProvider === 'google' ? { prompt: 'select_account' } : undefined,
    },
  });

  if (error) {
    return { redirected: false, error: error.message };
  }

  if (data?.url) {
    window.location.href = data.url;
    return { redirected: true };
  }

  return { redirected: false, error: `Could not start ${supabaseProvider} sign-in.` };
}
