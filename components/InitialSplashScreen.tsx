'use client';

import React, { useEffect, useState, useCallback } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { AlertCircle } from 'lucide-react';
import { AUTH_BROADCAST_CHANNEL, getAuthSession } from '@/lib/auth-session';

const PUBLIC_UNAUTH_ROUTES = [
  '/auth/callback',
  '/terms',
  '/privacy',
  '/data-deletion',
  '/about',
  '/faq',
];

export function InitialSplashScreen() {
  const pathname = usePathname();
  const [visible, setVisible] = useState(false);
  const [activeDot, setActiveDot] = useState(0);

  // OAuth states
  const [loadingProvider, setLoadingProvider] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState('');

  const syncAuthGate = useCallback(() => {
    if (typeof window === 'undefined') return;

    const isPublicRoute = PUBLIC_UNAUTH_ROUTES.some((route) =>
      pathname?.startsWith(route)
    );
    if (isPublicRoute) {
      document.documentElement.classList.remove('qs-needs-login');
      setVisible(false);
      return;
    }

    const session = getAuthSession();
    if (session?.email) {
      document.documentElement.classList.remove('qs-needs-login');
      setVisible(false);
    } else {
      document.documentElement.classList.add('qs-needs-login');
      setVisible(true);
    }
  }, [pathname]);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    // Handle OAuth error query parameter cleanly (e.g. cancelled consent)
    const params = new URLSearchParams(window.location.search);
    const errParam = params.get('error');
    if (errParam) {
      setErrorMessage(
        errParam === 'access_denied'
          ? 'Sign-in was cancelled. Select a provider below to continue.'
          : decodeURIComponent(errParam)
      );
      window.history.replaceState({}, '', window.location.pathname);
    }

    syncAuthGate();

    const onSync = () => syncAuthGate();
    window.addEventListener('qs_auth_changed', onSync);
    window.addEventListener('storage', onSync);
    window.addEventListener('focus', onSync);

    let channel: BroadcastChannel | null = null;
    try {
      if ('BroadcastChannel' in window) {
        channel = new BroadcastChannel(AUTH_BROADCAST_CHANNEL);
        channel.onmessage = () => syncAuthGate();
      }
    } catch {
      // Ignore BroadcastChannel errors
    }

    return () => {
      window.removeEventListener('qs_auth_changed', onSync);
      window.removeEventListener('storage', onSync);
      window.removeEventListener('focus', onSync);
      channel?.close();
    };
  }, [syncAuthGate]);

  const showLoader = loadingProvider !== null;

  useEffect(() => {
    if (!showLoader) return;
    // Dot cycling wave animation only while redirecting after clicking a provider
    const dotInterval = setInterval(() => {
      setActiveDot((prev) => (prev + 1) % 7);
    }, 160);

    return () => clearInterval(dotInterval);
  }, [showLoader]);

  const initiateOAuth = async (provider: 'google' | 'github' | 'twitter') => {
    try {
      setLoadingProvider(provider);
      setErrorMessage('');

      if (typeof window !== 'undefined') {
        sessionStorage.setItem(
          'qs_auth_redirect',
          window.location.pathname + window.location.search
        );
      }

      const res = await fetch(`/api/auth?provider=${provider}`);
      const data = await res.json();

      if (data.success && data.authUrl && data.isConfigured !== false) {
        window.location.href = data.authUrl;
      } else {
        setErrorMessage(data.error || `Failed to initiate ${provider} sign-in.`);
        setLoadingProvider(null);
      }
    } catch (err: any) {
      setErrorMessage(err.message || 'Network error connecting to auth server.');
      setLoadingProvider(null);
    }
  };

  if (!visible) return null;

  return (
    <div
      id="qs-login-screen"
      className="fixed inset-0 z-[9999] flex flex-col items-center justify-center bg-white dark:bg-[#070B12] p-5 overflow-y-auto"
      aria-label="Qwik Save Authentication"
    >
      {/* Subtle Ambient Background Glow */}
      <div className="pointer-events-none fixed inset-0 overflow-hidden">
        <div className="absolute top-1/3 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[28rem] h-[28rem] rounded-full bg-sky-500/5 dark:bg-sky-500/10 blur-3xl" />
      </div>

      <div className="relative z-10 flex flex-col items-center w-full max-w-md px-4 text-center my-auto animate-in fade-in zoom-in-95 duration-200">
        {/* Seamless Brand Banner */}
        <div className="relative mb-3 flex flex-col items-center justify-center">
          <img
            src="/images/qwik-save-banner.png"
            alt="Qwik Save - Save in One Click"
            className="w-60 sm:w-68 h-auto object-contain select-none mix-blend-multiply dark:mix-blend-normal"
          />
        </div>

        {/* Traveling Wave Loader — activates ONLY after user clicks Google, GitHub, or X */}
        {showLoader ? (
          <div className="mb-6">
            <div className="flex items-center justify-center gap-2.5 my-2">
              {[0, 1, 2, 3, 4, 5, 6].map((i) => {
                const isActive = activeDot === i;
                const isNear = (activeDot + 6) % 7 === i;
                return (
                  <span
                    key={i}
                    className={`w-2.5 h-2.5 rounded-full transition-all duration-200 ease-out ${
                      isActive
                        ? 'bg-[#1877F2] scale-125 shadow-[0_0_12px_rgba(24,119,242,0.9)]'
                        : isNear
                        ? 'bg-[#00B4D8] scale-110 opacity-75'
                        : 'bg-slate-200 dark:bg-slate-800 scale-90 opacity-40'
                    }`}
                  />
                );
              })}
            </div>
            <p className="text-[11px] font-medium tracking-wider text-sky-600 dark:text-sky-400 font-mono">
              Connecting to{' '}
              {loadingProvider === 'twitter'
                ? 'X'
                : loadingProvider
                ? loadingProvider.charAt(0).toUpperCase() + loadingProvider.slice(1)
                : ''}
              ...
            </p>
          </div>
        ) : (
          <div className="h-4 mb-3" />
        )}

        {/* Merged Seamless Heading & Circular Provider Row (No Outer Box) */}
        <div className="w-full flex flex-col items-center">
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-900 dark:text-white">
            Welcome on Qwik Save !!
          </h1>
          <p className="text-xs sm:text-sm font-medium text-slate-500 dark:text-slate-400 mt-1.5 mb-7">
            Do Signup/Login with anyone
          </p>

          {errorMessage && (
            <div className="mb-6 w-full max-w-sm p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-600 dark:text-rose-400 text-xs flex items-start gap-2 text-left">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span className="leading-snug">{errorMessage}</span>
            </div>
          )}

          {/* Horizontal Large Circular Provider Logos */}
          <div className="flex items-center justify-center gap-6 sm:gap-8 mb-8">
            {/* Google */}
            <button
              type="button"
              onClick={() => initiateOAuth('google')}
              disabled={loadingProvider !== null}
              aria-label="Continue with Google"
              title="Continue with Google"
              className="group flex flex-col items-center gap-2.5 focus:outline-none disabled:opacity-50 cursor-pointer"
            >
              <div className="w-16 h-16 sm:w-[70px] sm:h-[70px] rounded-full bg-white dark:bg-[#0E1626] border border-slate-200 dark:border-slate-700/80 group-hover:border-sky-400 dark:group-hover:border-sky-400 shadow-lg shadow-slate-900/5 dark:shadow-black/40 group-hover:shadow-sky-500/20 group-hover:scale-105 group-active:scale-95 transition-all duration-200 flex items-center justify-center">
                {loadingProvider === 'google' ? (
                  <div className="w-6 h-6 border-[2.5px] border-sky-500 border-t-transparent rounded-full animate-spin" />
                ) : (
                  <svg className="w-7 h-7 sm:w-8 sm:h-8" viewBox="0 0 24 24">
                    <path
                      fill="#4285F4"
                      d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                    />
                    <path
                      fill="#34A853"
                      d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"
                    />
                    <path
                      fill="#EA4335"
                      d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"
                    />
                  </svg>
                )}
              </div>
              <span className="text-xs font-semibold text-slate-600 dark:text-slate-300 group-hover:text-slate-900 dark:group-hover:text-white transition-colors">
                Google
              </span>
            </button>

            {/* GitHub */}
            <button
              type="button"
              onClick={() => initiateOAuth('github')}
              disabled={loadingProvider !== null}
              aria-label="Continue with GitHub"
              title="Continue with GitHub"
              className="group flex flex-col items-center gap-2.5 focus:outline-none disabled:opacity-50 cursor-pointer"
            >
              <div className="w-16 h-16 sm:w-[70px] sm:h-[70px] rounded-full bg-white dark:bg-[#0E1626] border border-slate-200 dark:border-slate-700/80 group-hover:border-slate-400 dark:group-hover:border-slate-400 shadow-lg shadow-slate-900/5 dark:shadow-black/40 group-hover:shadow-slate-500/20 group-hover:scale-105 group-active:scale-95 transition-all duration-200 flex items-center justify-center text-slate-900 dark:text-white">
                {loadingProvider === 'github' ? (
                  <div className="w-6 h-6 border-[2.5px] border-slate-400 border-t-transparent rounded-full animate-spin" />
                ) : (
                  <svg className="w-7 h-7 sm:w-8 sm:h-8 fill-current" viewBox="0 0 24 24">
                    <path
                      fillRule="evenodd"
                      clipRule="evenodd"
                      d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0022 12.017C22 6.484 17.522 2 12 2z"
                    />
                  </svg>
                )}
              </div>
              <span className="text-xs font-semibold text-slate-600 dark:text-slate-300 group-hover:text-slate-900 dark:group-hover:text-white transition-colors">
                GitHub
              </span>
            </button>

            {/* X */}
            <button
              type="button"
              onClick={() => initiateOAuth('twitter')}
              disabled={loadingProvider !== null}
              aria-label="Continue with X"
              title="Continue with X"
              className="group flex flex-col items-center gap-2.5 focus:outline-none disabled:opacity-50 cursor-pointer"
            >
              <div className="w-16 h-16 sm:w-[70px] sm:h-[70px] rounded-full bg-white dark:bg-[#0E1626] border border-slate-200 dark:border-slate-700/80 group-hover:border-slate-400 dark:group-hover:border-slate-400 shadow-lg shadow-slate-900/5 dark:shadow-black/40 group-hover:shadow-slate-500/20 group-hover:scale-105 group-active:scale-95 transition-all duration-200 flex items-center justify-center text-slate-900 dark:text-white">
                {loadingProvider === 'twitter' ? (
                  <div className="w-6 h-6 border-[2.5px] border-slate-400 border-t-transparent rounded-full animate-spin" />
                ) : (
                  <svg className="w-6 h-6 sm:w-7 sm:h-7 fill-current" viewBox="0 0 24 24">
                    <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
                  </svg>
                )}
              </div>
              <span className="text-xs font-semibold text-slate-600 dark:text-slate-300 group-hover:text-slate-900 dark:group-hover:text-white transition-colors">
                X
              </span>
            </button>
          </div>

          <p className="text-[11px] text-slate-400 dark:text-slate-500 max-w-xs leading-relaxed">
            By continuing, you automatically agree to our{' '}
            <Link href="/terms" className="text-slate-600 dark:text-slate-300 hover:underline font-medium">
              Terms &amp; Conditions
            </Link>{' '}
            and{' '}
            <Link href="/privacy" className="text-slate-600 dark:text-slate-300 hover:underline font-medium">
              Privacy Policy
            </Link>
            .
          </p>
        </div>
      </div>
    </div>
  );
}
