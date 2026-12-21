import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import type { Auth } from 'firebase/auth';
import { getConfig, setTokenSource } from './api.ts';

interface AuthState {
  /** "loading" until we know; null when signed out. */
  user: { email: string } | null | 'loading';
  local: boolean;
  error: string | null;
  signIn: (email: string, password: string) => Promise<void>;
  resetPassword: (email: string) => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);
export const useAuth = () => useContext(AuthContext)!;

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthState['user']>('loading');
  const [local, setLocal] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [auth, setAuth] = useState<Auth | null>(null);

  useEffect(() => {
    let unsubscribe = () => {};
    let live = true;
    (async () => {
      const config = await getConfig();
      if (!live) return;
      if (config.auth === 'local' || !config.firebase) {
        setLocal(true);
        setUser({ email: 'Local mode' });
        return;
      }
      // Firebase is only downloaded when it is actually used.
      const [{ initializeApp }, fb] = await Promise.all([import('firebase/app'), import('firebase/auth')]);
      const instance = fb.getAuth(initializeApp(config.firebase));
      if (config.authEmulator) fb.connectAuthEmulator(instance, `http://${config.authEmulator}`, { disableWarnings: true });
      setTokenSource(async () => (instance.currentUser ? instance.currentUser.getIdToken() : null));
      if (!live) return;
      setAuth(instance);
      unsubscribe = fb.onAuthStateChanged(instance, (u) => setUser(u ? { email: u.email ?? 'Signed in' } : null));
    })().catch(() => live && setError('Could not start sign-in. Reload the page to try again.'));
    return () => {
      live = false;
      unsubscribe();
    };
  }, []);

  const value: AuthState = {
    user,
    local,
    error,
    async signIn(email, password) {
      const fb = await import('firebase/auth');
      try {
        await fb.signInWithEmailAndPassword(auth!, email, password);
      } catch (err) {
        const code = (err as { code?: string }).code ?? '';
        if (code === 'auth/too-many-requests') throw new Error('Too many attempts. Wait a few minutes and try again.');
        if (code === 'auth/network-request-failed') throw new Error('Could not reach the sign-in service. Check your connection.');
        // Same message for a wrong email and a wrong password, so nobody can test which emails exist.
        throw new Error('Email or password is incorrect.');
      }
    },
    async resetPassword(email) {
      const fb = await import('firebase/auth');
      // Failures are swallowed on purpose: the screen says the same thing whether or not the account exists.
      await fb.sendPasswordResetEmail(auth!, email).catch(() => {});
    },
    async signOut() {
      if (!auth) return;
      const fb = await import('firebase/auth');
      await fb.signOut(auth);
    },
  };
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
