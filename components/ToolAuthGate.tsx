'use client';

import React from 'react';
import { Lock, ShieldCheck, ArrowRight } from 'lucide-react';
import { useAuth } from '@/lib/use-auth';
import { AuthModal } from '@/components/AuthModal';

interface ToolAuthGateProps {
  toolName?: string;
  children: React.ReactNode;
}

export function ToolAuthGate({
  toolName = 'this tool',
  children,
}: ToolAuthGateProps) {
  const {
    isAuthenticated,
    loading,
    isAuthModalOpen,
    openAuthModal,
    closeAuthModal,
    handleAuthSuccess,
  } = useAuth();

  if (loading || isAuthenticated) {
    return (
      <>
        {children}
        <AuthModal
          isOpen={isAuthModalOpen}
          onClose={closeAuthModal}
          onSuccess={handleAuthSuccess}
        />
      </>
    );
  }

  return (
    <>
      <div className="relative rounded-xl overflow-hidden">
        <div
          aria-hidden="true"
          className="pointer-events-none select-none blur-[6px] opacity-35 transition-all"
        >
          {children}
        </div>

        <div
          onClick={() => openAuthModal()}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              openAuthModal();
            }
          }}
          className="absolute inset-0 z-20 flex items-center justify-center p-4 bg-slate-950/35 dark:bg-slate-950/55 backdrop-blur-[2px] cursor-pointer"
        >
          <div className="w-full max-w-md bg-white dark:bg-[#0B111E] border border-slate-200 dark:border-[#1E293B] rounded-2xl p-6 sm:p-7 shadow-2xl text-center">
            <div className="w-12 h-12 rounded-2xl bg-sky-500/10 border border-sky-500/25 flex items-center justify-center text-sky-600 dark:text-sky-400 mx-auto mb-3">
              <Lock className="w-6 h-6" />
            </div>

            <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-amber-500/10 border border-amber-500/25 text-amber-600 dark:text-amber-400 text-[10px] font-bold uppercase tracking-wider mb-2">
              <ShieldCheck className="w-3 h-3" />
              <span>Feature Locked</span>
            </div>

            <h3 className="text-lg font-bold text-slate-900 dark:text-white mb-1.5">
              Sign In Required
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed mb-5">
              Please sign in with Google, GitHub, or X to unlock and use {toolName}.
            </p>

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                openAuthModal();
              }}
              className="w-full py-2.5 px-4 rounded-xl bg-[#0F172A] hover:bg-[#1E293B] dark:bg-sky-600 dark:hover:bg-sky-500 text-white text-xs font-bold flex items-center justify-center gap-2 transition-all shadow-md"
            >
              <span>Sign In to Unlock</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      <AuthModal
        isOpen={isAuthModalOpen}
        onClose={closeAuthModal}
        onSuccess={handleAuthSuccess}
      />
    </>
  );
}
