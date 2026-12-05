'use client';

import React, { useEffect, useState, Suspense, useRef } from 'react';
import { useSearchParams } from 'next/navigation';
import { saveAuthSession } from '@/lib/auth-session';

function AuthCallbackContent() {
  const searchParams = useSearchParams();
  const [status, setStatus] = useState<'loading' | 'needs_email' | 'success' | 'error'>('loading');
  const [isBannedError, setIsBannedError] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [userData, setUserData] = useState<{ name: string; email: string; provider: string } | null>(null);
  const [xProfile, setXProfile] = useState<{
    name: string;
    username: string;
    verificationToken: string;
  } | null>(null);
  const [xEmailInput, setXEmailInput] = useState('');
  const [xEmailError, setXEmailError] = useState('');
  const [submittingXEmail, setSubmittingXEmail] = useState(false);
  const exchangedRef = useRef(false);

  const finalizeSuccess = (data: any, fallbackProvider: string) => {
    setStatus('success');
    const resolvedProvider = data.provider || fallbackProvider;
    setUserData({
      name: data.user.name,
      email: data.user.email,
      provider: resolvedProvider,
    });

    if (typeof window !== 'undefined') {
      saveAuthSession({
        id: data.user.id || '',
        name: data.user.name,
        email: data.user.email,
        provider: resolvedProvider,
        age: data.user.age ? Number(data.user.age) : undefined,
      });
    }

    const deepLink =
      data.deepLink ||
      `qwiksave://auth/callback?name=${encodeURIComponent(data.user.name)}&email=${encodeURIComponent(
        data.user.email
      )}&provider=${encodeURIComponent(resolvedProvider)}`;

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
  };

  useEffect(() => {
    if (exchangedRef.current) return;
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

    exchangedRef.current = true;
    const currentOrigin = window.location.origin;
    const redirectUri = `${currentOrigin}/auth/callback`;

    const storedName =
      typeof window !== 'undefined'
        ? sessionStorage.getItem('qs_reg_name') || localStorage.getItem('qs_reg_name') || ''
        : '';
    const storedAge =
      typeof window !== 'undefined'
        ? sessionStorage.getItem('qs_reg_age') || localStorage.getItem('qs_reg_age') || ''
        : '';

    const isAndroid =
      typeof navigator !== 'undefined' &&
      (navigator.userAgent.includes('QwikSave') ||
        searchParams.get('source') === 'app' ||
        sessionStorage.getItem('qs_auth_source') === 'app');

    fetch('/api/auth', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider,
        code,
        redirectUri,
        name: storedName,
        age: storedAge,
        source: isAndroid ? 'android' : 'website',
      }),
    })
      .then((res) => res.json())
      .then((data) => {
        if (data.success && data.user) {
          finalizeSuccess(data, provider);
        } else if (data.needsEmail && data.xProfile) {
          setXProfile(data.xProfile);
          setStatus('needs_email');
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

  const handleCompleteXEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!xProfile) return;
    const email = xEmailInput.trim().toLowerCase();
    if (!email || !/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(email)) {
      setXEmailError('Please enter a valid primary email address (e.g. yourname@gmail.com).');
      return;
    }

    setSubmittingXEmail(true);
    setXEmailError('');
    try {
      const res = await fetch('/api/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: 'twitter-complete',
          email,
          name: xProfile.name,
          verificationToken: xProfile.verificationToken,
          source: 'website',
        }),
      });
      const data = await res.json();
      if (data.success && data.user) {
        finalizeSuccess(data, 'twitter');
      } else if (data.isBanned) {
        setStatus('error');
        setIsBannedError(true);
        localStorage.clear();
        sessionStorage.clear();
        setErrorMessage(data.error || 'Account banned.');
      } else {
        setXEmailError(data.error || 'Could not complete email verification.');
      }
    } catch (err: any) {
      setXEmailError(err.message || 'Network error.');
    } finally {
      setSubmittingXEmail(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-transparent text-slate-900 px-4 py-8">
      <div className="w-full max-w-[430px] rounded-[28px] bg-white/80 backdrop-blur-2xl border border-white/90 shadow-[0_24px_64px_rgba(15,23,42,0.12)] p-7 sm:p-9 text-center animate-in fade-in zoom-in-95 duration-200">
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
              Please wait while we verify your session with Supabase.
            </p>
          </div>
        )}

        {status === 'needs_email' && xProfile && (
          <form onSubmit={handleCompleteXEmail} className="space-y-4 text-left">
            <div className="text-center space-y-1.5">
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-slate-900 text-white text-[11px] font-bold uppercase tracking-wider">
                Verified X Account ✓
              </span>
              <h2 className="text-xl font-black text-slate-900 pt-1">
                Complete Your Verification
              </h2>
              <p className="text-xs text-slate-600">
                Signed in as <strong>@{xProfile.username || xProfile.name}</strong>. Enter your primary email address so your verified account is synced cleanly.
              </p>
            </div>

            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1">
                Primary Email Address
              </label>
              <input
                type="email"
                required
                value={xEmailInput}
                onChange={(e) => {
                  setXEmailInput(e.target.value);
                  setXEmailError('');
                }}
                placeholder="yourname@gmail.com"
                className="w-full h-11 px-3.5 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:border-blue-600"
              />
            </div>

            {xEmailError && (
              <p className="text-xs font-semibold text-rose-600">{xEmailError}</p>
            )}

            <button
              type="submit"
              disabled={submittingXEmail}
              className="w-full h-11 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white font-bold text-sm transition cursor-pointer"
            >
              {submittingXEmail ? 'Verifying...' : 'Confirm & Enter →'}
            </button>
          </form>
        )}

        {status === 'success' && (
          <div className="space-y-5 animate-in fade-in zoom-in-95 duration-300">
            <div className="relative w-24 h-24 mx-auto flex items-center justify-center">
              <span className="absolute inset-1 rounded-full bg-emerald-400/25 animate-ping" />
              <span className="absolute top-1 left-3 w-2 h-2 rounded-full bg-amber-400 animate-bounce" />
              <span className="absolute top-2 right-2 w-2.5 h-2.5 rounded-full bg-sky-500 animate-pulse" />
              <span className="absolute bottom-2 left-2 w-2 h-2 rounded-full bg-violet-500 animate-pulse" />
              <span className="absolute bottom-1 right-3 w-2 h-2 rounded-full bg-emerald-500 animate-bounce" />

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
