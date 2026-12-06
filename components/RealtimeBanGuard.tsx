'use client';

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { usePathname } from 'next/navigation';
import { Ban, ShieldAlert, FileWarning, LogOut, Mail, Lock } from 'lucide-react';
import { clearAuthSession, getAuthSession } from '@/lib/auth-session';
import { getSupabaseClient } from '@/lib/supabase-client';
import { APP_CONFIG } from '@/lib/config';

const OWNER_EMAILS = ['priyalkumar06@gmail.com', 'priyalkumar01@gmail.com'];

export function RealtimeBanGuard() {
  const pathname = usePathname();
  const lastTouchRef = useRef<number>(0);
  const lastSupabaseUserCheckRef = useRef<number>(0);
  const [bannedData, setBannedData] = useState<{
    isBanned: boolean;
    reason: string;
    email: string;
  } | null>(null);

  const checkBanStatus = useCallback(async () => {
    try {
      const session = getAuthSession();
      const storedEmail = session?.email || sessionStorage.getItem('qs_user_email') || '';

      if (!storedEmail.trim()) return;

      const normalized = storedEmail.toLowerCase().trim();
      const now = Date.now();
      const shouldTouch = now - lastTouchRef.current >= 25000;
      if (shouldTouch) {
        lastTouchRef.current = now;
      }

      const res = await fetch(
        `/api/auth/check-ban?email=${encodeURIComponent(normalized)}${shouldTouch ? '&touch=1' : ''}`,
        { cache: 'no-store' }
      );
      if (!res.ok) return;
      const data = await res.json();

      if (OWNER_EMAILS.includes(normalized)) return;

      if (data.isBanned) {
        await getSupabaseClient().auth.signOut().catch(() => {});
        clearAuthSession();
        setBannedData({
          isBanned: true,
          reason:
            data.reason ||
            'Violation of Qwik Save Terms & Conditions (unauthorized activity, policy breach, or falsified account details).',
          email: storedEmail,
        });
        return;
      }

      // Automatically log out any device/browser whose session is not registered or not verified in Supabase
      if (data.forceLogout || data.existsInSupabase === false || data.verified === false) {
        await getSupabaseClient().auth.signOut().catch(() => {});
        clearAuthSession();
        document.documentElement.classList.add('qs-needs-login');
        return;
      }

      // Periodically verify live Supabase Auth session (catches bans/deletions in Supabase Dashboard -> Auth -> Users)
      if (now - lastSupabaseUserCheckRef.current >= 25000) {
        lastSupabaseUserCheckRef.current = now;
        const supabase = getSupabaseClient();
        const { data: sessionData } = await supabase.auth.getSession();
        if (sessionData?.session) {
          const { data: userData, error: userErr } = await supabase.auth.getUser();
          const errMsg = String(userErr?.message || '').toLowerCase();
          if (errMsg.includes('banned') || errMsg.includes('user_banned')) {
            await supabase.auth.signOut().catch(() => {});
            clearAuthSession();
            setBannedData({
              isBanned: true,
              reason:
                'Your account has been suspended by Qwik Save Administration due to a Terms & Conditions violation.',
              email: storedEmail,
            });
            return;
          }
          if (userErr && (errMsg.includes('does not exist') || userErr.status === 401 || userErr.status === 403)) {
            await supabase.auth.signOut().catch(() => {});
            clearAuthSession();
            document.documentElement.classList.add('qs-needs-login');
            return;
          }
          const bannedUntil = (userData?.user as any)?.banned_until;
          if (bannedUntil && new Date(bannedUntil).getTime() > Date.now()) {
            await supabase.auth.signOut().catch(() => {});
            clearAuthSession();
            setBannedData({
              isBanned: true,
              reason:
                'Your account has been suspended by Qwik Save Administration due to a Terms & Conditions violation.',
              email: storedEmail,
            });
          }
        }
      }
    } catch {
      // Silently ignore transient network failures
    }
  }, []);

  useEffect(() => {
    checkBanStatus();

    const interval = setInterval(checkBanStatus, 2500);
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        checkBanStatus();
      }
    };

    window.addEventListener('focus', checkBanStatus);
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('qs_auth_changed', checkBanStatus);

    return () => {
      clearInterval(interval);
      window.removeEventListener('focus', checkBanStatus);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('qs_auth_changed', checkBanStatus);
    };
  }, [checkBanStatus, pathname]);

  if (!bannedData || !bannedData.isBanned) {
    return null;
  }

  const handleDismiss = async () => {
    await getSupabaseClient().auth.signOut().catch(() => {});
    clearAuthSession();
    setBannedData(null);
    window.location.replace('/');
  };

  return (
    <div
      className="fixed inset-0 z-[999999] bg-[#04070E]/95 backdrop-blur-2xl flex items-center justify-center p-4 overflow-y-auto"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="ban-dialog-title"
    >
      <div className="w-full max-w-[460px] bg-[#0B111E] border border-rose-500/35 rounded-3xl p-7 sm:p-8 shadow-[0_24px_80px_rgba(244,63,94,0.24)] text-center relative overflow-hidden animate-in fade-in zoom-in-95 duration-200">
        <div className="absolute -top-28 left-1/2 -translate-x-1/2 w-72 h-72 bg-rose-600/20 rounded-full blur-3xl pointer-events-none" />
        <div className="absolute top-0 inset-x-0 h-1 bg-gradient-to-r from-rose-600 via-red-500 to-rose-600" />

        <div className="relative w-16 h-16 mx-auto mb-4 rounded-2xl bg-gradient-to-br from-rose-500/20 to-red-600/10 border border-rose-500/40 flex items-center justify-center text-rose-400 shadow-lg shadow-rose-500/20">
          <Ban className="w-8 h-8" />
          <span className="absolute -bottom-1.5 -right-1.5 w-6 h-6 rounded-full bg-[#0B111E] border border-rose-500/50 flex items-center justify-center text-rose-400">
            <Lock className="w-3 h-3" />
          </span>
        </div>

        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-rose-500/15 text-rose-300 font-bold text-[10px] uppercase tracking-[0.2em] border border-rose-500/30 mb-3">
          <ShieldAlert className="w-3.5 h-3.5" />
          Access Restricted • Account Suspended
        </span>

        <h2
          id="ban-dialog-title"
          className="text-2xl sm:text-[28px] font-black text-white tracking-tight mb-2"
        >
          Account Suspended
        </h2>

        <p className="text-xs sm:text-sm text-slate-300 leading-relaxed mb-4">
          Your access to <strong className="text-white">{APP_CONFIG.brandName}</strong> has been revoked due to a violation of platform policies.
        </p>

        <div className="inline-flex items-center justify-center max-w-full px-3.5 py-1.5 rounded-xl bg-slate-900/90 border border-slate-700/80 text-xs font-mono text-rose-300 break-all mb-5">
          {bannedData.email}
        </div>

        <div className="p-4 rounded-2xl bg-rose-950/35 border border-rose-500/25 text-left mb-5 space-y-1.5">
          <div className="flex items-center gap-2 text-rose-300 text-[11px] font-bold uppercase tracking-wider">
            <FileWarning className="w-4 h-4 shrink-0" />
            <span>Suspension Notice</span>
          </div>
          <p className="text-xs text-rose-100/90 leading-relaxed pl-6">
            {bannedData.reason}
          </p>
        </div>

        <div className="flex items-center justify-center gap-1.5 text-[11px] text-slate-400 mb-6">
          <Mail className="w-3.5 h-3.5 text-slate-500 shrink-0" />
          <span>
            Think this is a mistake? Contact{' '}
            <a
              href={`mailto:${APP_CONFIG.supportEmail}`}
              className="text-sky-400 hover:underline font-medium"
            >
              {APP_CONFIG.supportEmail}
            </a>
          </span>
        </div>

        <button
          type="button"
          onClick={handleDismiss}
          className="w-full py-3.5 px-5 rounded-xl bg-gradient-to-r from-rose-600 to-red-600 hover:from-rose-500 hover:to-red-500 text-white font-bold text-sm shadow-lg shadow-rose-600/25 transition-all flex items-center justify-center gap-2 cursor-pointer"
        >
          <LogOut className="w-4 h-4" />
          <span>Exit &amp; Switch Account</span>
        </button>
      </div>
    </div>
  );
}
