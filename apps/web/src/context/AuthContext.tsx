import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, clearSession, readToken, saveSession, type User } from '../services/api';

type AuthContextValue = {
  user: User | null;
  loading: boolean;
  signIn: (email: string, password: string) => Promise<User>;
  signUp: (name: string, email: string, password: string) => Promise<User>;
  signOut: () => void;
  refresh: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(() => {
    try {
      return JSON.parse(localStorage.getItem('qassistly-user') ?? 'null') as User | null;
    } catch {
      return null;
    }
  });
  const [loading, setLoading] = useState(Boolean(readToken()));

  async function refresh() {
    if (!readToken()) {
      setUser(null);
      setLoading(false);
      return;
    }
    try {
      const result = await api<{ user: User }>('/api/auth/me');
      setUser(result.user);
      localStorage.setItem('qassistly-user', JSON.stringify(result.user));
    } catch {
      clearSession();
      setUser(null);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refresh();
    const onChange = () => {
      try {
        setUser(JSON.parse(localStorage.getItem('qassistly-user') ?? 'null') as User | null);
      } catch {
        setUser(null);
      }
    };
    window.addEventListener('qassistly-auth-change', onChange);
    return () => window.removeEventListener('qassistly-auth-change', onChange);
  }, []);

  async function signIn(email: string, password: string) {
    const result = await api<{ token: string; user: User }>('/api/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) });
    saveSession(result.token, result.user);
    setUser(result.user);
    return result.user;
  }

  async function signUp(name: string, email: string, password: string) {
    const result = await api<{ token: string; user: User }>('/api/auth/register', { method: 'POST', body: JSON.stringify({ name, email, password }) });
    saveSession(result.token, result.user);
    setUser(result.user);
    return result.user;
  }

  function signOut() {
    void api('/api/auth/logout', { method: 'POST' }).catch(() => undefined);
    clearSession();
    setUser(null);
  }

  const value = useMemo(() => ({ user, loading, signIn, signUp, signOut, refresh }), [user, loading]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth must be used inside AuthProvider');
  return value;
}
