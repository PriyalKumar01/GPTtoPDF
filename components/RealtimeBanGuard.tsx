'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { usePathname } from 'next/navigation';
import { Ban, ShieldAlert, FileWarning, LogOut } from 'lucide-react';

export function RealtimeBanGuard() {
  const pathname = usePathname();
  const [bannedData, setBannedData] = useState<{
    isBanned: boolean;
    reason: string;
    email: string;
  } | null>(null);

  const checkBanStatus = useCallback(async () => {
    try {
      const storedEmail =
        localStorage.getItem('qs_user_email') ||
        localStorage.getItem('user_email') ||
        sessionStorage.getItem('qs_user_email') ||
        '';

      if (!storedEmail.trim()) return;

      // Skip master owner from ban checks
      if (storedEmail.toLowerCase().trim() === 'priyalkumar01@gmail.com') return;

      const res = await fetch(
        `/api/auth/check-ban?email=${encodeURIComponent(storedEmail.trim())}`,
        { cache: 'no-store' }
      );
      if (!res.ok) return;
      const data = await res.json();

      if (data.isBanned) {
        // Immediately wipe auth session & notify all hooks/components
        localStorage.removeItem('qs_user_id');
        localStorage.removeItem('qs_user_name');
        localStorage.removeItem('qs_user_email');
        localStorage.removeItem('qs_user_provider');
        localStorage.removeItem('qs_user_age');
        localStorage.removeItem('qs_reg_name');
        localStorage.removeItem('qs_reg_age');
        localStorage.removeItem('user_email');
        localStorage.removeItem('user_name');
        sessionStorage.clear();
        window.dispatchEvent(new Event('qs_auth_changed'));

        setBannedData({
          isBanned: true,
          reason:
            data.reason ||
            'Violation of Qwik Save Terms & Conditions (unauthorized activity, policy breach, or falsified account details).',
          email: storedEmail,
        });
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

  const handleDismiss = () => {
    localStorage.clear();
    sessionStorage.clear();
    window.dispatchEvent(new Event('qs_auth_changed'));
    window.location.replace('/terms');
  };

  return (
    <div
      className="fixed inset-0 z-[999999] bg-slate-950/95 backdrop-blur-xl flex items-center justify-center p-4 overflow-y-auto"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="ban-dialog-title"
    >
      <div className="w-full max-w-lg bg-[#0B111E] border border-rose-500/40 rounded-3xl p-7 sm:p-9 shadow-[0_0_60px_rgba(244,63,94,0.22)] text-center relative overflow-hidden animate-in fade-in zoom-in-95 duration-200">
        <div className="absolute -top-24 left-1/2 -translate-x-1/2 w-64 h-64 bg-rose-600/20 rounded-full blur-3xl pointer-events-none" />
        <div className="absolute top-0 inset-x-0 h-1 bg-gradient-to-r from-rose-600 via-red-500 to-rose-600" />

        <div className="w-16 h-16 mx-auto mb-5 rounded-2xl bg-rose-500/15 border border-rose-500/35 flex items-center justify-center text-rose-400 shadow-lg shadow-rose-500/20 relative">
          <Ban className="w-8 h-8" />
        </div>

        <span className="inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full bg-rose-500/20 text-rose-300 font-extrabold text-[11px] uppercase tracking-[0.18em] border border-rose-500/35 mb-3">
          <ShieldAlert className="w-3.5 h-3.5" />
          BANNED • ACCESS REVOKED
        </span>

        <h2
          id="ban-dialog-title"
          className="text-2xl sm:text-3xl font-black text-white tracking-tight mb-2"
        >
          Account Banned
        </h2>

        <p className="text-xs sm:text-sm text-slate-300 leading-relaxed mb-5">
          Your account{' '}
          <strong className="text-rose-300 font-mono break-all">{bannedData.email}</strong>{' '}
          has been permanently <strong className="text-white">banned</strong> due to a{' '}
          <strong className="text-rose-300">violation of our Terms &amp; Conditions</strong>.
        </p>

        <div className="p-4 rounded-2xl bg-rose-950/40 border border-rose-500/30 text-left mb-5 space-y-1.5">
          <div className="flex items-center gap-2 text-rose-300 text-xs font-bold uppercase tracking-wider">
            <FileWarning className="w-4 h-4 shrink-0" />
            <span>Violation Details</span>
          </div>
          <p className="text-xs text-rose-100/90 leading-relaxed pl-6">
            {bannedData.reason}
          </p>
        </div>

        <p className="text-[11px] text-slate-400 leading-relaxed mb-6">
          All active sessions and access to Qwik Save tools have been terminated immediately
          in accordance with Qwik Save&apos;s Terms &amp; Conditions.
        </p>

        <button
          type="button"
          onClick={handleDismiss}
          className="w-full py-3.5 px-5 rounded-xl bg-gradient-to-r from-rose-600 to-red-600 hover:from-rose-500 hover:to-red-500 text-white font-bold text-sm shadow-lg shadow-rose-600/30 transition-all flex items-center justify-center gap-2 cursor-pointer"
        >
          <LogOut className="w-4 h-4" />
          <span>Review Terms &amp; Conditions and Exit</span>
        </button>
      </div>
    </div>
  );
}
