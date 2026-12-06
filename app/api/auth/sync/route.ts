import { NextRequest, NextResponse } from 'next/server';
import {
  banUser,
  checkSupabaseAuthBanStatus,
  DEFAULT_AUTH_BAN_REASON,
  getSupabaseUserByEmail,
  isAuthSyncedBanReason,
  isUserBanned,
  sanitizeBanReason,
  saveOrUpdateUser,
  syncBanToSupabase,
  syncUserToSupabase,
  syncUserToSupabaseAuth,
  verifyLiveAuthAccessToken,
} from '@/lib/users-db';
import { validateUserEmail } from '@/lib/email-validator';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * POST /api/auth/sync
 * Unified verification & persistence endpoint called by Android App (and Web)
 * so every login/signup across App and Website is recorded in BOTH
 * Supabase public.users and Supabase GoTrue Auth (auth.users).
 */
export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}));
    const email = String(body.email || '').trim().toLowerCase();
    const name = String(body.name || '').trim();
    const rawProvider = String(body.provider || 'google').trim().toLowerCase();
    const provider = rawProvider === 'x' ? 'twitter' : rawProvider;
    const providersList = Array.isArray(body.providers)
      ? body.providers.map((p: unknown) => String(p).trim().toLowerCase()).filter(Boolean)
      : [];
    const resolvedProvider = providersList.length > 0 ? providersList.join(' + ') : provider;
    const age = body.age ? parseInt(String(body.age), 10) : undefined;
    const source: 'android' | 'website' = body.source === 'website' ? 'website' : 'android';
    const skipAuthCreation = Boolean(body.skipAuthCreation);
    const accessToken = typeof body.accessToken === 'string' ? body.accessToken.trim() : '';
    const idToken = typeof body.idToken === 'string' && body.idToken.trim() ? body.idToken.trim() : undefined;

    if (!email) {
      return NextResponse.json(
        { success: false, error: 'Email is required.' },
        { status: 400 }
      );
    }

    const emailCheck = validateUserEmail(email);
    if (!emailCheck.valid) {
      return NextResponse.json(
        { success: false, error: emailCheck.reason || 'Invalid or disposable email address.' },
        { status: 400 }
      );
    }

    const [liveUser, authBan, tokenCheck] = await Promise.all([
      getSupabaseUserByEmail(email),
      checkSupabaseAuthBanStatus(email),
      accessToken
        ? verifyLiveAuthAccessToken(accessToken, email)
        : Promise.resolve({ verified: false, isBanned: false }),
    ]);

    if (authBan.isBanned || tokenCheck.isBanned) {
      return NextResponse.json(
        {
          success: false,
          isBanned: true,
          error: DEFAULT_AUTH_BAN_REASON,
        },
        { status: 403 }
      );
    }

    const authConfirmedActive =
      (authBan.checked && !authBan.isBanned) || (tokenCheck.verified && !tokenCheck.isBanned);

    if (liveUser?.isBanned || isUserBanned(email)) {
      const shouldAutoUnban =
        authConfirmedActive &&
        (authBan.existsInAuth === false ||
          isAuthSyncedBanReason(liveUser?.banReason) ||
          !liveUser?.isBanned);

      if (shouldAutoUnban) {
        await syncBanToSupabase(email, false);
        banUser(email, false);
      } else {
        return NextResponse.json(
          {
            success: false,
            isBanned: true,
            error: sanitizeBanReason(liveUser?.banReason),
          },
          { status: 403 }
        );
      }
    }

    const dbUser = saveOrUpdateUser({
      name: name || email.split('@')[0],
      age: age && age > 0 && age <= 100 ? age : undefined,
      email,
      provider: resolvedProvider,
    });

    if (skipAuthCreation) {
      await syncUserToSupabase(dbUser, source);
    } else {
      await Promise.all([
        syncUserToSupabase(dbUser, source),
        syncUserToSupabaseAuth(dbUser, source, { idToken }),
      ]);
    }

    return NextResponse.json({
      success: true,
      user: {
        id: dbUser.id,
        name: dbUser.name,
        email: dbUser.email,
        provider: dbUser.provider,
        verified: true,
      },
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Auth sync failed' },
      { status: 500 }
    );
  }
}
