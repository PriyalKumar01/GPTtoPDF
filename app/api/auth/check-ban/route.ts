import { NextRequest, NextResponse } from 'next/server';
import {
  banUser,
  checkSupabaseAuthBanStatus,
  DEFAULT_AUTH_BAN_REASON,
  getUserByEmail,
  isAuthSyncedBanReason,
  isOwnerEmail,
  isUserBanned,
  lookupSupabaseUserByEmail,
  sanitizeBanReason,
  syncBanToSupabase,
  touchUserLastSeen,
} from '@/lib/users-db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const email = (searchParams.get('email') || '').trim().toLowerCase();
  const touch = searchParams.get('touch') === '1';

  if (!email) {
    return NextResponse.json(
      { isBanned: false, forceLogout: true, error: 'Email parameter required' },
      { status: 400, headers: { 'Cache-Control': 'no-store, must-revalidate' } }
    );
  }

  // Exempt master owners from ban/logout enforcement
  if (isOwnerEmail(email)) {
    if (touch) {
      touchUserLastSeen(email).catch(() => {});
    }
    return NextResponse.json(
      { isBanned: false, verified: true, existsInSupabase: true, forceLogout: false, email },
      { headers: { 'Cache-Control': 'no-store, must-revalidate' } }
    );
  }

  // Real-time Supabase lookup (public.users + GoTrue auth.users ban check in parallel)
  const [lookup, authBan] = await Promise.all([
    lookupSupabaseUserByEmail(email),
    checkSupabaseAuthBanStatus(email),
  ]);

  if (authBan.isBanned) {
    if (!lookup.user?.isBanned || /supabase/i.test(lookup.user?.banReason || '')) {
      syncBanToSupabase(email, true, DEFAULT_AUTH_BAN_REASON).catch(() => {});
    }
    return NextResponse.json(
      {
        isBanned: true,
        verified: false,
        existsInSupabase: true,
        forceLogout: true,
        reason: DEFAULT_AUTH_BAN_REASON,
        email,
      },
      { headers: { 'Cache-Control': 'no-store, must-revalidate' } }
    );
  }

  // If GoTrue Admin confirmed user was deleted from Auth -> clear any stale ban & force logout
  if (authBan.checked && authBan.existsInAuth === false) {
    if (lookup.user?.isBanned || isUserBanned(email)) {
      await syncBanToSupabase(email, false).catch(() => {});
      banUser(email, false);
    }
    return NextResponse.json(
      {
        isBanned: false,
        verified: false,
        existsInSupabase: false,
        forceLogout: true,
        notFound: true,
        reason: 'Your session has expired. Please sign in again.',
        email,
      },
      { headers: { 'Cache-Control': 'no-store, must-revalidate' } }
    );
  }

  // If GoTrue Admin confirmed user is unbanned in Auth -> auto-unban stale Auth-synced flag in public.users
  if (
    authBan.checked &&
    authBan.existsInAuth === true &&
    !authBan.isBanned &&
    (lookup.user?.isBanned || isUserBanned(email)) &&
    (isAuthSyncedBanReason(lookup.user?.banReason) || !lookup.user?.isBanned)
  ) {
    await syncBanToSupabase(email, false).catch(() => {});
    banUser(email, false);
    if (lookup.user) {
      lookup.user.isBanned = false;
      lookup.user.banReason = undefined;
    }
  }

  if (lookup.ok) {
    if (!lookup.user) {
      // User does not exist in database -> force re-authentication so only tracked/verified users remain active
      return NextResponse.json(
        {
          isBanned: false,
          verified: false,
          existsInSupabase: false,
          forceLogout: true,
          notFound: true,
          reason: 'Account session not found. Please sign in again to verify.',
          email,
        },
        { headers: { 'Cache-Control': 'no-store, must-revalidate' } }
      );
    }

    if (lookup.user.isBanned) {
      return NextResponse.json(
        {
          isBanned: true,
          verified: false,
          existsInSupabase: true,
          forceLogout: true,
          reason: sanitizeBanReason(lookup.user.banReason),
          email: lookup.user.email,
        },
        { headers: { 'Cache-Control': 'no-store, must-revalidate' } }
      );
    }

    if (!lookup.user.verified) {
      return NextResponse.json(
        {
          isBanned: false,
          verified: false,
          existsInSupabase: true,
          forceLogout: true,
          reason: 'Your account must be verified before continuing.',
          email: lookup.user.email,
        },
        { headers: { 'Cache-Control': 'no-store, must-revalidate' } }
      );
    }

    if (touch) {
      touchUserLastSeen(lookup.user.email).catch(() => {});
    }

    return NextResponse.json(
      {
        isBanned: false,
        verified: true,
        existsInSupabase: true,
        forceLogout: false,
        email: lookup.user.email,
      },
      { headers: { 'Cache-Control': 'no-store, must-revalidate' } }
    );
  }

  // Transient Supabase network failure fallback: check local cache only for ban, do not forceLogout on transient outage
  const localUser = getUserByEmail(email);
  if (localUser?.isBanned) {
    return NextResponse.json(
      {
        isBanned: true,
        verified: false,
        forceLogout: true,
        reason:
          localUser.banReason ||
          'Violation of Qwik Save Terms & Conditions.',
        email: localUser.email,
      },
      { headers: { 'Cache-Control': 'no-store, must-revalidate' } }
    );
  }

  return NextResponse.json(
    { isBanned: false, verified: true, forceLogout: false, transientFallback: true, email },
    { headers: { 'Cache-Control': 'no-store, must-revalidate' } }
  );
}
