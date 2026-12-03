'use client';

import React, { useEffect, useState, Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { saveAuthSession, clearAuthSession } from '@/lib/auth-session';

function AuthCallbackContent() {
  const searchParams = useSearchParams();
  const [status, setStatus] = useState<'loading' | 'success' | 'error'>('loading');
  const [isBannedError, setIsBannedError] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [userData, setUserData] = useState<{ name: string; email: string; provider: string } | null>(null);
  const [deepLinkUrl, setDeepLinkUrl] = useState('');

  useEffect(() => {
    const code = searchParams.get('code');
    const error = searchParams.get('error');
    const errorDescription = searchParams.get('error_description');
    const provider = searchParams.get('provider') || searchParams.get('state') || 'google';

    if (error) {
      setStatus('error');
      setErrorMessage(errorDescription || error || 'Authentication was denied or cancelled.');
      return;
    }

    if (!code) {
      setStatus('error');
      setErrorMessage('No authorization code was received.');
      return;
    }

    const currentOrigin = window.location.origin;
    // Standard OAuth 2.0 requires exact match with the registered authorization callback URI
    const redirectUri = `${currentOrigin}/auth/callback`;

    const storedName = typeof window !== 'undefined' ? (sessionStorage.getItem('qs_reg_name') || localStorage.getItem('qs_reg_name') || '') : '';
    const storedAge = typeof window !== 'undefined' ? (sessionStorage.getItem('qs_reg_age') || localStorage.getItem('qs_reg_age') || '') : '';

    fetch('/api/auth', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider,
        code,
        redirectUri,
        name: storedName,
        age: storedAge,
      }),
    })
      .then((res) => res.json())
      .then((data) => {
        if (data.success && data.user) {
          setStatus('success');
          setUserData({
            name: data.user.name,
            email: data.user.email,
            provider: data.provider || provider,
          });

          // Persist verified user for 30 days (localStorage + persistent cookie + cross-tab broadcast)
          if (typeof window !== 'undefined') {
            saveAuthSession({
              id: data.user.id || '',
              name: data.user.name,
              email: data.user.email,
              provider: data.provider || provider,
              age: data.user.age ? Number(data.user.age) : undefined,
            });
          }

          const deepLink =
            data.deepLink ||
            `qwiksave://auth/callback?name=${encodeURIComponent(data.user.name)}&email=${encodeURIComponent(
              data.user.email
            )}&provider=${encodeURIComponent(data.provider || provider)}`;

          setDeepLinkUrl(deepLink);

          const isAndroidApp =
            typeof navigator !== 'undefined' &&
            (navigator.userAgent.includes('QwikSave') ||
              searchParams.get('source') === 'app' ||
              sessionStorage.getItem('qs_auth_source') === 'app');

          if (isAndroidApp) {
            setTimeout(() => {
              window.location.href = deepLink;
            }, 400);
          } else {
            const returnUrl = sessionStorage.getItem('qs_auth_redirect') || '/';
            sessionStorage.removeItem('qs_auth_redirect');
            setTimeout(() => {
              window.location.href = returnUrl;
            }, 1500);
          }
        } else {
          setStatus('error');
          if (data.isBanned) {
            setIsBannedError(true);
            localStorage.clear();
            sessionStorage.clear();
          }
          setErrorMessage(data.error || 'Failed to verify account credentials.');
        }
      })
      .catch((err) => {
        setStatus('error');
        setErrorMessage(err.message || 'Connection error during authentication.');
      });
  }, [searchParams]);

  const isAndroidApp =
    typeof navigator !== 'undefined' &&
    (navigator.userAgent.includes('QwikSave') ||
      searchParams.get('source') === 'app' ||
      (typeof sessionStorage !== 'undefined' && sessionStorage.getItem('qs_auth_source') === 'app'));

  return (
    <div className="min-h-screen flex items-center justify-center bg-transparent text-slate-900 px-4 py-8">
      <div className="w-full max-w-[430px] rounded-[28px] bg-white/75 backdrop-blur-2xl border border-white/90 shadow-[0_24px_64px_rgba(15,23,42,0.12)] p-7 sm:p-9 text-center animate-in fade-in zoom-in-95 duration-200">
        {/* Transparent App Logo */}
        <div className="flex justify-center mb-5">
          <img
            src="/images/app-logo.png"
            alt="Qwik Save"
            className="w-16 h-16 sm:w-[72px] sm:h-[72px] object-contain drop-shadow-sm"
          />
        </div>

        {status === 'loading' && (
          <div className="space-y-4 py-2">
            <div className="inline-block w-10 h-10 border-[3px] border-[#1D4ED8] border-t-transparent rounded-full animate-spin" />
            <h2 className="text-xl font-extrabold tracking-tight text-slate-900">
              Verifying Account...
            </h2>
            <p className="text-xs sm:text-sm text-slate-600">
              Please wait while we verify your session.
            </p>
          </div>
        )}

        {status === 'success' && (
          <div className="space-y-5 animate-in fade-in zoom-in-95 duration-300">
            {/* Celebration Tick + Sparkle Burst */}
            <div className="relative w-24 h-24 mx-auto flex items-center justify-center">
              <span className="absolute inset-1 rounded-full bg-emerald-400/25 animate-ping" />
              {/* Decorative Celebration Confetti Dots */}
              <span className="absolute top-1 left-3 w-2 h-2 rounded-full bg-amber-400 animate-bounce" />
              <span className="absolute top-2 right-2 w-2.5 h-2.5 rounded-full bg-sky-500 animate-pulse" />
              <span className="absolute bottom-2 left-2 w-2 h-2 rounded-full bg-violet-500 animate-pulse" />
              <span className="absolute bottom-1 right-3 w-2 h-2 rounded-full bg-emerald-500 animate-bounce" />
              <span className="absolute top-1/2 -left-1 w-1.5 h-1.5 rounded-full bg-rose-400 animate-ping" />
              <span className="absolute top-1/2 -right-1 w-1.5 h-1.5 rounded-full bg-amber-500 animate-ping" />

              <div className="relative w-16 h-16 rounded-full bg-gradient-to-br from-emerald-400 to-teal-500 text-white shadow-lg shadow-emerald-500/35 flex items-center justify-center ring-4 ring-emerald-100">
                <svg
                  className="w-8 h-8 stroke-[3]"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <polyline points="20 6 9 17 4 12" />
                </svg>
              </div>
            </div>

            <div>
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 text-[11px] font-bold uppercase tracking-wider mb-2">
                Account Verified
              </span>
              <h2 className="text-2xl font-black tracking-tight text-slate-900">
                Welcome, <span className="text-[#1D4ED8]">{userData?.name}</span>!
              </h2>
              <p className="text-xs sm:text-sm text-slate-500 mt-1 break-all">
                {userData?.email}
              </p>
            </div>

            <div className="bg-sky-50/80 rounded-xl py-3 px-4 border border-sky-200/70 text-xs font-medium text-sky-800 flex items-center justify-center gap-2">
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
              <span>
                {isAndroidApp
                  ? 'Verified! Opening Qwik Save app...'
                  : 'Verified! Entering Qwik Save...'}
              </span>
            </div>

            <div className="space-y-2 pt-1">
              <a
                href="/"
                className="block w-full py-3 px-4 bg-[#1D4ED8] hover:bg-blue-700 text-white font-bold rounded-xl shadow-md shadow-blue-600/20 transition-all text-sm"
              >
                Continue to Qwik Save →
              </a>

              {deepLinkUrl && (
                <a
                  href={deepLinkUrl}
                  className="block w-full py-2.5 px-4 bg-white/80 hover:bg-white text-slate-700 font-semibold rounded-xl text-xs transition-all border border-slate-200"
                >
                  Open in Qwik Save Android App
                </a>
              )}
            </div>
          </div>
        )}

        {status === 'error' &&
          (isBannedError ? (
            <div className="space-y-4 animate-in fade-in duration-300">
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-rose-100 text-rose-700 font-extrabold text-[11px] uppercase tracking-[0.18em] border border-rose-200">
                BANNED • ACCESS REVOKED
              </div>
              <h2 className="text-2xl font-black text-slate-900">Account Banned</h2>
              <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                This account has been permanently banned due to a{' '}
                <strong className="text-rose-700">violation of our Terms &amp; Conditions</strong>.
              </p>
              <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-left text-xs text-rose-800 leading-relaxed">
                {errorMessage}
              </div>
              <a
                href="/terms"
                className="block w-full py-3.5 px-4 bg-gradient-to-r from-rose-600 to-red-600 hover:from-rose-500 hover:to-red-500 text-white font-bold rounded-xl shadow-lg shadow-rose-600/20 transition-all text-sm"
              >
                Review Terms &amp; Conditions and Exit
              </a>
            </div>
          ) : (
            <div className="space-y-4 animate-in fade-in duration-300">
              <div className="w-14 h-14 bg-rose-50 border border-rose-200 text-rose-600 rounded-full flex items-center justify-center mx-auto text-2xl font-bold">
                ✕
              </div>
              <h2 className="text-xl font-extrabold text-slate-900">Authentication Failed</h2>
              <p className="text-sm text-rose-600">{errorMessage}</p>

              <a
                href="/"
                className="inline-block mt-2 text-xs font-semibold text-[#1D4ED8] hover:underline"
              >
                ← Return to Qwik Save Home
              </a>
            </div>
          ))}
      </div>
    </div>
  );
}

export default function AuthCallbackPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-transparent text-slate-900">
          <div className="inline-block w-8 h-8 border-[3px] border-[#1D4ED8] border-t-transparent rounded-full animate-spin" />
        </div>
      }
    >
      <AuthCallbackContent />
    </Suspense>
  );
}
