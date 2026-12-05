import { NextRequest, NextResponse } from 'next/server';
import {
  checkSupabaseAuthBanStatus,
  getUserByEmail,
  isOwnerEmail,
  lookupSupabaseUserByEmail,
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
    syncBanToSupabase(
      email,
      true,
      'Your account has been suspended in Supabase Authentication.'
    ).catch(() => {});
    return NextResponse.json(
      {
        isBanned: true,
        verified: false,
        existsInSupabase: true,
        forceLogout: true,
        reason: 'Your account has been suspended by Qwik Save Administration.',
        email,
      },
      { headers: { 'Cache-Control': 'no-store, must-revalidate' } }
    );
  }

  if (lookup.ok) {
    if (!lookup.user) {
      // User does not exist in Supabase -> force re-authentication so only tracked/verified users remain active
      return NextResponse.json(
        {
          isBanned: false,
          verified: false,
          existsInSupabase: false,
          forceLogout: true,
          notFound: true,
          reason: 'Account record not found in Supabase. Please sign in again to verify.',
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
          reason:
            lookup.user.banReason ||
            'Violation of Qwik Save Terms & Conditions (such as providing false details, unauthorized automated scraping, or policy breaches).',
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
