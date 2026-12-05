import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import {
  saveOrUpdateUser,
  isUserBanned,
  getSupabaseUserByEmail,
  syncUserToSupabase,
  syncUserToSupabaseAuth,
} from '@/lib/users-db';
import { validateUserEmail } from '@/lib/email-validator';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const TOKEN_SECRET =
  process.env.X_CLIENT_SECRET ||
  process.env.GOOGLE_CLIENT_SECRET ||
  'qwiksave_x_verification_hmac_secret';

function signXVerificationToken(payload: { name: string; username: string; exp: number }): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf-8').toString('base64url');
  const sig = crypto.createHmac('sha256', TOKEN_SECRET).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

function verifyXVerificationToken(token: string): { name: string; username: string } | null {
  try {
    const [encoded, sig] = token.split('.');
    if (!encoded || !sig) return null;
    const expected = crypto.createHmac('sha256', TOKEN_SECRET).update(encoded).digest('base64url');
    if (sig !== expected) return null;
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf-8'));
    if (!parsed || typeof parsed.exp !== 'number' || Date.now() > parsed.exp) return null;
    return {
      name: String(parsed.name || ''),
      username: String(parsed.username || ''),
    };
  } catch {
    return null;
  }
}

// Configuration for OAuth Providers
const OAUTH_CONFIG = {
  google: {
    authUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: 'https://oauth2.googleapis.com/token',
    userInfoUrl: 'https://www.googleapis.com/oauth2/v2/userinfo',
    scope: 'openid email profile',
    clientId: process.env.GOOGLE_CLIENT_ID || '',
    clientSecret: process.env.GOOGLE_CLIENT_SECRET || '',
  },
  github: {
    authUrl: 'https://github.com/login/oauth/authorize',
    tokenUrl: 'https://github.com/login/access_token',
    userInfoUrl: 'https://api.github.com/user',
    scope: 'read:user user:email',
    clientId: process.env.GITHUB_CLIENT_ID || '',
    clientSecret: process.env.GITHUB_CLIENT_SECRET || '',
  },
  facebook: {
    authUrl: 'https://www.facebook.com/v18.0/dialog/oauth',
    tokenUrl: 'https://graph.facebook.com/v18.0/oauth/access_token',
    userInfoUrl: 'https://graph.facebook.com/me?fields=id,name,email,picture.type(large)',
    scope: 'email,public_profile',
    clientId: process.env.FACEBOOK_CLIENT_ID || process.env.FACEBOOK_APP_ID || '',
    clientSecret: process.env.FACEBOOK_CLIENT_SECRET || '',
  },
  twitter: {
    authUrl: 'https://twitter.com/i/oauth2/authorize',
    tokenUrl: 'https://api.twitter.com/2/oauth2/token',
    userInfoUrl: 'https://api.twitter.com/2/users/me?user.fields=id,name,username,profile_image_url',
    scope: 'users.read tweet.read',
    clientId: process.env.X_CLIENT_ID || process.env.TWITTER_CLIENT_ID || '',
    clientSecret: process.env.X_CLIENT_SECRET || process.env.TWITTER_CLIENT_SECRET || '',
  },
};

/**
 * GET /api/auth?provider=google|github|twitter|facebook&redirect_uri=...
 * Returns the OAuth authorization URL to initiate sign-in
 */
export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const rawProv = (searchParams.get('provider') || 'google').toLowerCase();
  const provider = (rawProv === 'x' ? 'twitter' : rawProv) as keyof typeof OAUTH_CONFIG;
  const config = OAUTH_CONFIG[provider];

  if (!config) {
    return NextResponse.json({ success: false, error: 'Unsupported provider' }, { status: 400 });
  }

  if (!config.clientId) {
    const providerName =
      provider === 'twitter' ? 'X (Twitter)' : provider.charAt(0).toUpperCase() + provider.slice(1);
    const envKey = provider === 'twitter' ? 'X_CLIENT_ID' : `${provider.toUpperCase()}_CLIENT_ID`;
    return NextResponse.json(
      {
        success: false,
        error: `${providerName} Client ID is missing in environment variables. Please add ${envKey} in Vercel/server settings.`,
        isConfigured: false,
      },
      { status: 400 }
    );
  }

  const host =
    request.headers.get('x-forwarded-host') ||
    request.headers.get('host') ||
    'qwiksave.vercel.app';
  const protocol =
    request.headers.get('x-forwarded-proto') ||
    (host.includes('localhost') ? 'http' : 'https');

  const siteUrl = (process.env.SITE_URL || process.env.NEXT_PUBLIC_SITE_URL || '').replace(/\/+$/, '');
  let baseUrl = `${protocol}://${host}`;
  if (!host.includes('localhost') && siteUrl) {
    baseUrl = siteUrl;
  }

  const customRedirect = searchParams.get('redirect_uri');
  const callbackUrl = customRedirect || `${baseUrl}/auth/callback`;

  const params = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: callbackUrl,
    response_type: 'code',
    scope: config.scope,
    state: provider,
  });

  if (provider === 'twitter') {
    params.set('code_challenge', 'challenge');
    params.set('code_challenge_method', 'plain');
  }

  const authRedirectUrl = `${config.authUrl}?${params.toString()}`;

  return NextResponse.json({
    success: true,
    provider,
    authUrl: authRedirectUrl,
    callbackUrl,
    isConfigured: Boolean(config.clientId),
  });
}

/**
 * POST /api/auth
 * Exchanges authorization code for verified user info and persists to both
 * Supabase public.users and Supabase GoTrue Auth (auth.users).
 */
export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}));
    const rawProv = (body.provider || 'google').toLowerCase();
    const prov = rawProv === 'x' ? 'twitter' : rawProv;
    const source: 'website' | 'android' = body.source === 'android' ? 'android' : 'website';

    // Complete verified X (Twitter) login after user supplies their primary email
    if (prov === 'twitter-complete') {
      const verified = verifyXVerificationToken(String(body.verificationToken || ''));
      if (!verified) {
        return NextResponse.json(
          { success: false, error: 'X verification session expired. Please sign in with X again.' },
          { status: 401 }
        );
      }

      const email = String(body.email || '').trim().toLowerCase();
      const emailCheck = validateUserEmail(email);
      if (!emailCheck.valid) {
        return NextResponse.json(
          { success: false, error: emailCheck.reason || 'Please enter a valid primary email address.' },
          { status: 400 }
        );
      }

      const liveUser = await getSupabaseUserByEmail(email);
      if (liveUser?.isBanned || isUserBanned(email)) {
        return NextResponse.json(
          {
            success: false,
            isBanned: true,
            error: `Your account has been suspended by platform administration. Reason: ${
              liveUser?.banReason || 'Terms of Service violation'
            }`,
          },
          { status: 403 }
        );
      }

      const finalName = String(body.name || '').trim() || verified.name || verified.username || 'X User';
      const dbUser = saveOrUpdateUser({
        name: finalName,
        email,
        provider: 'twitter',
      });

      await Promise.all([
        syncUserToSupabase(dbUser, source),
        syncUserToSupabaseAuth(dbUser, source),
      ]);

      return NextResponse.json({
        success: true,
        provider: 'twitter',
        user: {
          id: dbUser.id,
          name: dbUser.name,
          age: dbUser.age,
          email: dbUser.email,
          verified: true,
        },
        deepLink: `qwiksave://auth/callback?name=${encodeURIComponent(dbUser.name)}&email=${encodeURIComponent(
          dbUser.email
        )}&provider=twitter`,
      });
    }

    // Direct verified email sign-in / registration
    if (prov === 'email') {
      const email = (body.email || '').trim().toLowerCase();
      const name = (body.name || '').trim();
      const age = body.age ? parseInt(body.age, 10) : undefined;

      if (!email || !name) {
        return NextResponse.json(
          { success: false, error: 'Full name and email address are required.' },
          { status: 400 }
        );
      }

      const emailCheck = validateUserEmail(email);
      if (!emailCheck.valid) {
        return NextResponse.json(
          { success: false, error: emailCheck.reason || 'Invalid email address.' },
          { status: 400 }
        );
      }

      const liveUser = await getSupabaseUserByEmail(email);
      if (liveUser?.isBanned || isUserBanned(email)) {
        return NextResponse.json(
          {
            success: false,
            isBanned: true,
            error: `Your account has been suspended by platform administration. Reason: ${
              liveUser?.banReason || 'Terms of Service violation'
            }`,
          },
          { status: 403 }
        );
      }

      const dbUser = saveOrUpdateUser({
        name,
        age: age && age > 0 && age <= 100 ? age : undefined,
        email,
        provider: emailCheck.isEducational ? 'college-id' : 'email',
      });

      await Promise.all([
        syncUserToSupabase(dbUser, source),
        syncUserToSupabaseAuth(dbUser, source),
      ]);

      return NextResponse.json({
        success: true,
        provider: emailCheck.isEducational ? 'college-id' : 'email',
        user: {
          id: dbUser.id,
          name: dbUser.name,
          age: dbUser.age,
          email: dbUser.email,
          verified: true,
        },
        deepLink: `qwiksave://auth/callback?name=${encodeURIComponent(dbUser.name)}&email=${encodeURIComponent(
          dbUser.email
        )}&provider=email`,
      });
    }

    const config = OAUTH_CONFIG[prov as keyof typeof OAUTH_CONFIG];
    const { code, redirectUri } = body;

    if (!config || !code) {
      return NextResponse.json(
        { success: false, error: 'Missing authorization code or provider' },
        { status: 400 }
      );
    }

    if (!config.clientId || !config.clientSecret) {
      return NextResponse.json(
        {
          success: false,
          error: `Server OAuth configuration missing for ${prov}. Client ID or Secret is not configured.`,
        },
        { status: 500 }
      );
    }

    let userName = '';
    let userEmail = '';
    let xUsername = '';

    if (prov === 'google') {
      const tokenRes = await fetch(config.tokenUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          code,
          client_id: config.clientId,
          client_secret: config.clientSecret,
          redirect_uri: redirectUri,
          grant_type: 'authorization_code',
        }),
      });

      const tokenData = await tokenRes.json();
      if (!tokenData.access_token) {
        throw new Error(tokenData.error_description || tokenData.error || 'Failed to exchange Google token');
      }

      const userRes = await fetch(config.userInfoUrl, {
        headers: { Authorization: `Bearer ${tokenData.access_token}` },
      });
      const userData = await userRes.json();
      if (userData.verified_email === false) {
        return NextResponse.json(
          { success: false, error: 'Only verified Google accounts are permitted.' },
          { status: 403 }
        );
      }
      userName = userData.name || userData.given_name || 'Google User';
      userEmail = userData.email || '';
    } else if (prov === 'github') {
      const tokenRes = await fetch('https://github.com/login/oauth/access_token', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          client_id: config.clientId,
          client_secret: config.clientSecret,
          code,
          redirect_uri: redirectUri,
        }),
      });

      const tokenData = await tokenRes.json();
      if (!tokenData.access_token) {
        throw new Error(tokenData.error_description || tokenData.error || 'Failed to exchange GitHub token');
      }

      const userRes = await fetch(config.userInfoUrl, {
        headers: {
          Authorization: `Bearer ${tokenData.access_token}`,
          'User-Agent': 'QwikSave-App',
        },
      });
      const userData = await userRes.json();
      userName = userData.name || userData.login || 'GitHub User';
      userEmail = userData.email || '';

      // Fetch verified primary GitHub email
      try {
        const emailsRes = await fetch('https://api.github.com/user/emails', {
          headers: {
            Authorization: `Bearer ${tokenData.access_token}`,
            'User-Agent': 'QwikSave-App',
          },
        });
        const emails = await emailsRes.json();
        if (Array.isArray(emails)) {
          const verifiedPrimary = emails.find((e: any) => e.primary && e.verified);
          const anyVerified = emails.find((e: any) => e.verified);
          const fallback = emails.find((e: any) => e.primary) || emails[0];
          userEmail =
            verifiedPrimary?.email ||
            anyVerified?.email ||
            userEmail ||
            fallback?.email ||
            `${userData.login}@users.noreply.github.com`;
        }
      } catch {
        if (!userEmail) {
          userEmail = `${userData.login}@users.noreply.github.com`;
        }
      }
    } else if (prov === 'facebook') {
      const tokenUrl = `${config.tokenUrl}?client_id=${config.clientId}&redirect_uri=${encodeURIComponent(
        redirectUri
      )}&client_secret=${config.clientSecret}&code=${code}`;

      const tokenRes = await fetch(tokenUrl);
      const tokenData = await tokenRes.json();
      if (!tokenData.access_token) {
        throw new Error(tokenData.error?.message || 'Failed to exchange Facebook token');
      }

      const userRes = await fetch(
        `https://graph.facebook.com/me?fields=id,name,email,picture.type(large)&access_token=${tokenData.access_token}`
      );
      const userData = await userRes.json();
      userName = userData.name || 'Facebook User';
      userEmail = userData.email || `${userData.id || 'meta'}@facebook.user`;
    } else if (prov === 'twitter') {
      const basicAuth = Buffer.from(`${config.clientId}:${config.clientSecret}`).toString('base64');
      const tokenRes = await fetch(config.tokenUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Authorization: `Basic ${basicAuth}`,
        },
        body: new URLSearchParams({
          code,
          grant_type: 'authorization_code',
          redirect_uri: redirectUri,
          code_verifier: 'challenge',
        }),
      });

      const tokenData = await tokenRes.json();
      if (!tokenData.access_token) {
        throw new Error(tokenData.error_description || tokenData.error || 'Failed to exchange X (Twitter) token');
      }

      const userRes = await fetch(config.userInfoUrl, {
        headers: { Authorization: `Bearer ${tokenData.access_token}` },
      });
      const userData = await userRes.json();
      const userObj = userData.data || userData;
      xUsername = userObj.username || '';
      userName = userObj.name || xUsername || 'X User';
      const providedEmail = (body.email || '').trim();
      userEmail = providedEmail || (userObj.email || '');

      // If X OAuth did not provide a real email, require verified email completion step
      if (!userEmail) {
        const verificationToken = signXVerificationToken({
          name: userName,
          username: xUsername,
          exp: Date.now() + 10 * 60 * 1000,
        });
        return NextResponse.json({
          success: false,
          needsEmail: true,
          provider: 'twitter',
          xProfile: {
            name: userName,
            username: xUsername,
            verificationToken,
          },
        });
      }
    }

    if (!userEmail) {
      return NextResponse.json(
        { success: false, error: 'Could not retrieve a verified email address from this account.' },
        { status: 400 }
      );
    }

    // Validate email is not disposable
    if (!userEmail.endsWith('.auth')) {
      const emailCheck = validateUserEmail(userEmail);
      if (!emailCheck.valid) {
        return NextResponse.json(
          { success: false, error: emailCheck.reason || 'Disposable email addresses are not permitted.' },
          { status: 400 }
        );
      }
    }

    // Check if account is suspended / banned in Supabase live or locally
    const liveUser = await getSupabaseUserByEmail(userEmail);
    if (liveUser?.isBanned || isUserBanned(userEmail)) {
      return NextResponse.json(
        {
          success: false,
          isBanned: true,
          error: `Your account has been suspended by platform administration. Reason: ${
            liveUser?.banReason || 'Terms violation'
          }`,
        },
        { status: 403 }
      );
    }

    const customName = (body.name || '').trim();
    const parsedAge = body.age ? parseInt(body.age, 10) : undefined;
    const finalName = customName || userName;

    const dbUser = saveOrUpdateUser({
      name: finalName,
      age: parsedAge && parsedAge > 0 && parsedAge <= 100 ? parsedAge : undefined,
      email: userEmail,
      provider: prov,
    });

    // Ensure BOTH Supabase public.users AND Supabase GoTrue Auth (auth.users) persist before returning
    await Promise.all([
      syncUserToSupabase(dbUser, source),
      syncUserToSupabaseAuth(dbUser, source),
    ]);

    if (dbUser.isBanned) {
      return NextResponse.json(
        {
          success: false,
          isBanned: true,
          error: `Your account has been suspended by platform administration.`,
        },
        { status: 403 }
      );
    }

    const ageParam = dbUser.age ? `&age=${encodeURIComponent(dbUser.age)}` : '';
    const deepLinkUrl = `qwiksave://auth/callback?name=${encodeURIComponent(finalName)}&email=${encodeURIComponent(
      userEmail
    )}&provider=${prov}${ageParam}`;

    return NextResponse.json({
      success: true,
      provider: prov,
      user: {
        id: dbUser.id,
        name: finalName,
        age: dbUser.age,
        email: userEmail,
        verified: true,
      },
      deepLink: deepLinkUrl,
    });
  } catch (err: any) {
    console.error('OAuth token exchange error:', err);
    return NextResponse.json(
      { success: false, error: err.message || 'Authentication exchange failed' },
      { status: 422 }
    );
  }
}
