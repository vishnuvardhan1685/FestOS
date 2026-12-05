import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { apiRequest, clearCsrfToken } from './api.js';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const initialSession = useRef(null);

  useEffect(() => {
    let active = true;
    const clearExpiredSession = () => { clearCsrfToken(); setUser(null); };
    globalThis.addEventListener?.('festos:session-expired', clearExpiredSession);
    async function loadSession() {
      try {
        const response = await apiRequest('/users/me');
        return response.user;
      } catch {
        return null;
      }
    }
    initialSession.current ??= loadSession();
    initialSession.current.then((sessionUser) => {
      if (active) {
        setUser(sessionUser);
        setLoading(false);
      }
    });
    return () => { active = false; globalThis.removeEventListener?.('festos:session-expired', clearExpiredSession); };
  }, []);

  const value = useMemo(() => ({
    user,
    loading,
    async login(email, password) {
      const result = await apiRequest('/auth/login', { method: 'POST', body: { email, password } });
      setUser(result.user);
      return result.user;
    },
    async register(fields) {
      const result = await apiRequest('/auth/register', { method: 'POST', body: fields });
      setUser(result.user);
      return result.user;
    },
    async logout() {
      await apiRequest('/auth/logout', { method: 'POST', body: {} });
      clearCsrfToken();
      setUser(null);
    },
    async updateProfile(fields) {
      const result = await apiRequest('/users/me', { method: 'PATCH', body: fields });
      setUser(result.user);
      return result.user;
    },
  }), [user, loading]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used within AuthProvider');
  return context;
}
