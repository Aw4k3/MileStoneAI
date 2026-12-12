// src/contexts/AuthContext.jsx
import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { supabase, isSupabaseConfigured } from '../lib/supabase';

const AuthContext = createContext(null);

function clearUserStorage(userId) {
  try {
    if (userId) {
      const userPrefix = `milestone_ai_${userId}_`;
      for (const key of Object.keys(localStorage)) {
        if (key.startsWith(userPrefix)) {
          localStorage.removeItem(key);
        }
      }
      localStorage.removeItem(`milestone_visited_${userId}`);
    }
    // Also remove global and guest cache
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith('milestone_ai_user_') || key.startsWith('milestone_ai_guest_')) {
        localStorage.removeItem(key);
      }
    }
    localStorage.removeItem('milestone_visited_guest');
  } catch (err) {
    console.warn('Storage cleanup notice:', err);
  }
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [session, setSession] = useState(null);
  const [loading, setLoading] = useState(true);
  const [isRecoverySession, setIsRecoverySession] = useState(() => {
    if (typeof window === 'undefined') return false;
    const hash = window.location.hash || '';
    const search = window.location.search || '';
    return hash.includes('type=recovery') || search.includes('type=recovery');
  });

  // Sync profile & email to public.profiles table without clobbering existing profile customization
  const syncProfile = async (authUser, existingProfile = null) => {
    if (!authUser || !isSupabaseConfigured) return;

    const email = authUser.email || '';
    const fullName =
      existingProfile?.display_name ||
      authUser.user_metadata?.full_name ||
      authUser.user_metadata?.name ||
      email.split('@')[0] ||
      'Adventurer';
    const avatar =
      existingProfile?.avatar_url ||
      authUser.user_metadata?.avatar_url ||
      authUser.user_metadata?.picture ||
      null;

    try {
      const updatePayload = {
        email,
        display_name: fullName,
        avatar_url: avatar,
      };

      const { error } = existingProfile
        ? await supabase.from('profiles').update(updatePayload).eq('id', authUser.id)
        : await supabase
            .from('profiles')
            .upsert({ id: authUser.id, ...updatePayload }, { onConflict: 'id' });

      // If email column does not exist yet in database, fallback cleanly
      if (error && error.message?.includes('email')) {
        const noEmailPayload = { display_name: fullName, avatar_url: avatar };
        if (existingProfile) {
          await supabase.from('profiles').update(noEmailPayload).eq('id', authUser.id);
        } else {
          await supabase
            .from('profiles')
            .upsert({ id: authUser.id, ...noEmailPayload }, { onConflict: 'id' });
        }
      }
    } catch (err) {
      console.warn('Profile sync notice:', err.message);
    }
  };

  // Initialize Auth state
  useEffect(() => {
    let mounted = true;

    async function hydrateProfileInBackground(authUser) {
      try {
        const { data: userData, error: userError } = await supabase.auth.getUser();
        const isDeletedOrInvalid =
          userError &&
          (userError.status === 401 ||
            userError.status === 403 ||
            /does not exist|invalid|not found/i.test(userError.message || ''));

        if (isDeletedOrInvalid) {
          console.warn('Session no longer valid on server. Purging stale local session.');
          try {
            await supabase.auth.signOut();
          } catch {
            // ignore
          }
          clearUserStorage(authUser.id);
          if (mounted) {
            setSession(null);
            setUser(null);
          }
          return;
        }

        const verifiedUser = userData?.user || authUser;
        const { data: profile } = await supabase
          .from('profiles')
          .select('display_name, avatar_url, email')
          .eq('id', verifiedUser.id)
          .maybeSingle();

        if (mounted && profile) {
          setUser((prev) =>
            prev
              ? {
                  ...prev,
                  display_name: profile.display_name || prev.display_name,
                  avatar_url: profile.avatar_url || prev.avatar_url,
                }
              : prev
          );
        }

        syncProfile(verifiedUser, profile || null);
      } catch {
        // Non-fatal background check
      }
    }

    async function initAuth() {
      try {
        const { data: { session: initialSession }, error: sessionError } = await supabase.auth.getSession();
        if (sessionError) {
          console.warn('Supabase getSession notice:', sessionError.message);
        }

        if (initialSession?.user) {
          const authUser = initialSession.user;
          const displayName =
            authUser.user_metadata?.full_name ||
            authUser.user_metadata?.name ||
            authUser.email?.split('@')[0] ||
            'Adventurer';
          const avatarUrl = authUser.user_metadata?.avatar_url || authUser.user_metadata?.picture || null;

          if (mounted) {
            setSession(initialSession);
            setUser({
              id: authUser.id,
              email: authUser.email,
              display_name: displayName,
              avatar_url: avatarUrl,
            });
            setLoading(false);
          }

          hydrateProfileInBackground(authUser);
          return;
        } else if (mounted) {
          setSession(null);
          setUser(null);
        }
      } catch (err) {
        console.warn('Auth initialization notice:', err.message);
        if (mounted) {
          setUser(null);
          setSession(null);
        }
      } finally {
        if (mounted) setLoading(false);
      }
    }

    initAuth();

    // Listen for auth state changes
    const { data: authListener } = supabase.auth.onAuthStateChange((event, newSession) => {
      setSession(newSession);

      if (event === 'PASSWORD_RECOVERY') {
        setIsRecoverySession(true);
      }

      if (event === 'SIGNED_OUT' || !newSession?.user) {
        setIsRecoverySession(false);
        setUser(null);
        setSession(null);
        setLoading(false);
        return;
      }

      if (newSession?.user) {
        const authUser = newSession.user;
        const displayName =
          authUser.user_metadata?.full_name ||
          authUser.user_metadata?.name ||
          authUser.email?.split('@')[0] ||
          'Adventurer';
        const avatarUrl = authUser.user_metadata?.avatar_url || authUser.user_metadata?.picture || null;

        setUser({
          id: authUser.id,
          email: authUser.email,
          display_name: displayName,
          avatar_url: avatarUrl,
        });
        setLoading(false);

        hydrateProfileInBackground(authUser);
      }
    });

    return () => {
      mounted = false;
      authListener?.subscription?.unsubscribe();
    };
  }, []);

  // Email / Password Login
  const login = useCallback(async (email, password) => {
    setLoading(true);
    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email,
        password,
      });

      if (error) throw error;

      if (data?.user) {
        const displayName =
          data.user.user_metadata?.full_name ||
          data.user.user_metadata?.name ||
          data.user.email?.split('@')[0] ||
          'Adventurer';
        const avatarUrl =
          data.user.user_metadata?.avatar_url || data.user.user_metadata?.picture || null;

        setUser({
          id: data.user.id,
          email: data.user.email,
          display_name: displayName,
          avatar_url: avatarUrl,
        });

        await syncProfile(data.user);
      }

      return data.user;
    } finally {
      setLoading(false);
    }
  }, []);

  // Email / Password Sign Up
  const signup = useCallback(async (email, password, displayName, redirectPath) => {
    setLoading(true);
    try {
      const cleanName = (displayName || '').trim();
      const emailRedirectUrl =
        typeof redirectPath === 'string' &&
        redirectPath.startsWith('/') &&
        !redirectPath.startsWith('//') &&
        redirectPath !== '/dashboard'
          ? `${window.location.origin}/auth?verified=1&redirect=${encodeURIComponent(redirectPath)}`
          : `${window.location.origin}/auth?verified=1`;

      const { data, error } = await supabase.auth.signUp({
        email: email.trim(),
        password,
        options: {
          emailRedirectTo: emailRedirectUrl,
          data: {
            full_name: cleanName,
          },
        },
      });

      if (error) throw error;

      // Only hydrate active user state if Supabase returned an immediate session
      // (i.e. email confirmation disabled or already confirmed).
      if (data?.user && data?.session) {
        const resolvedName = cleanName || data.user.email?.split('@')[0] || 'Adventurer';
        setSession(data.session);
        setUser({
          id: data.user.id,
          email: data.user.email,
          display_name: resolvedName,
          avatar_url: null,
        });

        await syncProfile(data.user);
      }

      return {
        user: data?.user ?? null,
        session: data?.session ?? null,
        requiresVerification: Boolean(data?.user && !data?.session),
      };
    } finally {
      setLoading(false);
    }
  }, []);

  // Resend Email Verification Link
  const resendVerificationEmail = useCallback(async (email, redirectPath) => {
    const emailRedirectUrl =
      typeof redirectPath === 'string' &&
      redirectPath.startsWith('/') &&
      !redirectPath.startsWith('//') &&
      redirectPath !== '/dashboard'
        ? `${window.location.origin}/auth?verified=1&redirect=${encodeURIComponent(redirectPath)}`
        : `${window.location.origin}/auth?verified=1`;

    const { error } = await supabase.auth.resend({
      type: 'signup',
      email: email.trim(),
      options: {
        emailRedirectTo: emailRedirectUrl,
      },
    });

    if (error) throw error;
  }, []);

  // Request Password Reset Email
  const requestPasswordReset = useCallback(async (email) => {
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
      redirectTo: `${window.location.origin}/reset-password`,
    });

    if (error) throw error;
  }, []);

  // Update Password During Recovery (or Authenticated Session)
  const updatePassword = useCallback(async (newPassword) => {
    const { data, error } = await supabase.auth.updateUser({
      password: newPassword,
    });

    if (error) throw error;

    // Revoke other active sessions after credential rotation
    try {
      await supabase.auth.signOut({ scope: 'others' });
    } catch {
      // non-fatal on single-session contexts
    }

    setIsRecoverySession(false);
    return data?.user ?? null;
  }, []);

  const clearRecoverySession = useCallback(() => {
    setIsRecoverySession(false);
  }, []);

  // Google OAuth Login
  const loginWithGoogle = useCallback(async (redirectPath) => {
    setLoading(true);
    try {
      if (
        typeof redirectPath === 'string' &&
        redirectPath.startsWith('/') &&
        !redirectPath.startsWith('//') &&
        redirectPath !== '/dashboard'
      ) {
        try {
          sessionStorage.setItem(
            'milestone_post_auth_redirect',
            JSON.stringify({ path: redirectPath, ts: Date.now() })
          );
        } catch {
          // non-fatal
        }
      }

      const { data, error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: window.location.origin + '/dashboard',
        },
      });

      if (error) throw error;
      return data;
    } catch (err) {
      setLoading(false);
      throw err;
    }
  }, []);

  // Sign out
  const logout = useCallback(async () => {
    setLoading(true);
    try {
      const currentUserId = user?.id;
      if (currentUserId && typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
        try {
          const reg = await navigator.serviceWorker.getRegistration('/');
          const sub = await reg?.pushManager?.getSubscription();
          if (sub) {
            await supabase
              .from('push_subscriptions')
              .delete()
              .eq('user_id', currentUserId)
              .eq('endpoint', sub.endpoint);
            await sub.unsubscribe();
          }
        } catch {
          // non-fatal push cleanup on sign-out
        }
      }
      await supabase.auth.signOut();
      clearUserStorage(currentUserId);
      setIsRecoverySession(false);
      setUser(null);
      setSession(null);
    } finally {
      setLoading(false);
    }
  }, [user]);

  const value = {
    user,
    session,
    loading,
    isRecoverySession,
    isSupabaseConnected: isSupabaseConfigured,
    isAuthenticated: Boolean(user),
    login,
    signup,
    resendVerificationEmail,
    requestPasswordReset,
    updatePassword,
    clearRecoverySession,
    loginWithGoogle,
    logout,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
