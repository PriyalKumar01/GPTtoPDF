'use client';

import { useState, useEffect, useCallback } from 'react';
import {
  AUTH_BROADCAST_CHANNEL,
  clearAuthSession,
  getAuthSession,
} from '@/lib/auth-session';
import { getSupabaseClient } from '@/lib/supabase-client';

export interface UserSession {
  id: string;
  name: string;
  email: string;
  provider: string;
  age?: number;
}

export function useAuth() {
  const [user, setUser] = useState<UserSession | null>(null);
  const [loading, setLoading] = useState(true);
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [pendingAction, setPendingAction] = useState<(() => void) | null>(null);

  const refreshUser = useCallback(() => {
    if (typeof window === 'undefined') return;
    const session = getAuthSession();
    if (session?.email) {
      setUser({
        id: session.id,
        name: session.name,
        email: session.email,
        provider: session.provider,
        age: session.age,
      });
    } else {
      setUser(null);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    refreshUser();

    const handleAuthChange = () => {
      refreshUser();
    };

    window.addEventListener('qs_auth_changed', handleAuthChange);
    window.addEventListener('storage', handleAuthChange);
    window.addEventListener('focus', handleAuthChange);

    let channel: BroadcastChannel | null = null;
    try {
      if ('BroadcastChannel' in window) {
        channel = new BroadcastChannel(AUTH_BROADCAST_CHANNEL);
        channel.onmessage = () => refreshUser();
      }
    } catch {
      // Ignore BroadcastChannel errors
    }

    return () => {
      window.removeEventListener('qs_auth_changed', handleAuthChange);
      window.removeEventListener('storage', handleAuthChange);
      window.removeEventListener('focus', handleAuthChange);
      channel?.close();
    };
  }, [refreshUser]);

  const signOut = useCallback(async () => {
    if (typeof window === 'undefined') return;
    try {
      await getSupabaseClient().auth.signOut();
    } catch {
      // Ignore Supabase signOut network errors
    }
    clearAuthSession();
    setUser(null);
    window.location.replace('/');
  }, []);

  const openAuthModal = useCallback((callback?: () => void) => {
    if (callback) {
      setPendingAction(() => callback);
    } else {
      setPendingAction(null);
    }
    setIsAuthModalOpen(true);
  }, []);

  const closeAuthModal = useCallback(() => {
    setIsAuthModalOpen(false);
    setPendingAction(null);
  }, []);

  const requireAuth = useCallback(
    (action: () => void) => {
      const session = getAuthSession();
      if (session?.email) {
        action();
      } else {
        openAuthModal(action);
      }
    },
    [openAuthModal]
  );

  const handleAuthSuccess = useCallback(
    (newUser: UserSession) => {
      setUser(newUser);
      setIsAuthModalOpen(false);
      if (pendingAction) {
        pendingAction();
        setPendingAction(null);
      }
    },
    [pendingAction]
  );

  return {
    user,
    loading,
    isAuthenticated: Boolean(user?.email),
    isAuthModalOpen,
    openAuthModal,
    closeAuthModal,
    requireAuth,
    signOut,
    handleAuthSuccess,
  };
}
