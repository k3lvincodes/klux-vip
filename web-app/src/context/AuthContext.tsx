import { createContext, useContext, useEffect, useState, useCallback } from 'react';
import type { User } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';

export interface UserProfile {
  id: string;
  email: string;
  first_name: string | null;
  last_name: string | null;
  phone: string | null;
  role: 'client' | 'chauffeur' | null;
  is_affiliate: boolean;
  verification_status: string | null;
  sms_notifications_enabled: boolean;
  push_ride_status_enabled: boolean;
  push_personalized_enabled: boolean;
}

interface SignUpInput {
  firstName: string;
  lastName: string;
  phone: string;
  email: string;
  password: string;
}

interface AuthContextType {
  user: User | null;
  profile: UserProfile | null;
  loading: boolean;
  refreshProfile: () => Promise<void>;
  signIn: (email: string, password: string) => Promise<{ error: string | null }>;
  signUp: (input: SignUpInput) => Promise<{ error: string | null; needsConfirmation?: boolean }>;
  sendPasswordReset: (email: string) => Promise<{ error: string | null }>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType>({
  user: null,
  profile: null,
  loading: true,
  refreshProfile: async () => {},
  signIn: async () => ({ error: null }),
  signUp: async () => ({ error: null }),
  sendPasswordReset: async () => ({ error: null }),
  signOut: async () => {},
});

export const useAuth = () => useContext(AuthContext);

export const AuthProvider = ({ children }: { children: React.ReactNode }) => {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);

  const loadProfile = useCallback(async (userId: string, fallbackEmail?: string) => {
    try {
      let { data, error } = await supabase
        .from('profiles')
        .select(
          'id, email, first_name, last_name, phone_number, role, is_affiliate, verification_status, sms_notifications_enabled, push_ride_status_enabled, push_personalized_enabled'
        )
        .eq('id', userId)
        .maybeSingle();

      if (error) {
        const fallback = await supabase
          .from('profiles')
          .select(
            'id, email, first_name, last_name, phone_number, role, verification_status, sms_notifications_enabled, push_ride_status_enabled, push_personalized_enabled'
          )
          .eq('id', userId)
          .maybeSingle();
        data = fallback.data ? { ...fallback.data, is_affiliate: false } : null;
        error = fallback.error;
      }

      if (error) {
        console.error('Failed to load profile:', error.message);
        return;
      }

      if (data) {
        setProfile({
          id: data.id,
          email: data.email || fallbackEmail || '',
          first_name: data.first_name ?? null,
          last_name: data.last_name ?? null,
          phone: data.phone_number ?? null,
          role: (data.role as 'client' | 'chauffeur' | null) ?? null,
          is_affiliate: Boolean(data.is_affiliate),
          verification_status: data.verification_status ?? null,
          sms_notifications_enabled: data.sms_notifications_enabled ?? true,
          push_ride_status_enabled: data.push_ride_status_enabled ?? false,
          push_personalized_enabled: data.push_personalized_enabled ?? true,
        });
      }
    } catch {
      // Ignore profile fetch errors
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      setUser(session?.user ?? null);
      if (session?.user) {
        loadProfile(session.user.id, session.user.email);
      } else {
        setLoading(false);
      }
    });

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      setUser(session?.user ?? null);
      if (session?.user) {
        if (event === 'SIGNED_IN' || event === 'USER_UPDATED' || event === 'INITIAL_SESSION') {
          setLoading(true);
          window.setTimeout(() => {
            loadProfile(session.user.id, session.user.email);
            if (event === 'SIGNED_IN') {
              supabase
                .from('profiles')
                .update({ last_seen_at: new Date().toISOString() })
                .eq('id', session.user.id)
                .then(({ error }) => {
                  if (error) console.warn('last_seen_at update failed:', error.message);
                });
            }
          }, 0);
        }
      } else {
        setProfile(null);
        setLoading(false);
      }
    });

    return () => subscription.unsubscribe();
  }, [loadProfile]);

  const refreshProfile = async () => {
    if (user) {
      await loadProfile(user.id, user.email);
    }
  };

  const signIn = async (email: string, password: string) => {
    const { error } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    });
    return { error: error ? error.message : null };
  };

  const signUp = async ({ firstName, lastName, phone, email, password }: SignUpInput) => {
    const { data, error } = await supabase.auth.signUp({
      email: email.trim(),
      password,
      options: {
        data: {
          first_name: firstName.trim(),
          last_name: lastName.trim(),
          phone_number: phone.trim(),
          role: 'client',
        },
      },
    });
    if (error) return { error: error.message };

    if (data.session && data.user) {
      await supabase
        .from('profiles')
        .update({
          first_name: firstName.trim(),
          last_name: lastName.trim(),
          phone_number: phone.trim(),
        })
        .eq('id', data.user.id);
    }

    return {
      error: null,
      needsConfirmation: !data.session,
    };
  };

  const sendPasswordReset = async (email: string) => {
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
      redirectTo: `${window.location.origin}/auth`,
    });
    return { error: error ? error.message : null };
  };

  const signOut = async () => {
    await supabase.auth.signOut();
    setProfile(null);
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        profile,
        loading,
        refreshProfile,
        signIn,
        signUp,
        sendPasswordReset,
        signOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};
