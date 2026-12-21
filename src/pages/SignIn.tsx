import { useState } from 'react';
import { BRAND } from '../App.tsx';
import { useAuth } from '../auth.tsx';

export function SignIn() {
  const { signIn, resetPassword } = useAuth();
  const [mode, setMode] = useState<'sign-in' | 'reset'>('sign-in');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!email.trim() || (mode === 'sign-in' && !password)) {
      setError(mode === 'sign-in' ? 'Enter your email and password.' : 'Enter your email.');
      return;
    }
    setBusy(true);
    try {
      if (mode === 'sign-in') await signIn(email.trim(), password);
      else {
        await resetPassword(email.trim());
        setSent(true);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="signin">
      <div className="signin-brand">
        <span className="brand">{BRAND}</span>
        <div>
          <p className="pitch">Enter the client once. Quote every carrier.</p>
          <p>The same answers price the plans and fill the carrier application.</p>
        </div>
        <span className="small">For licensed agents</span>
      </div>
      <main className="signin-main">
        <form onSubmit={submit} noValidate>
          <h1>{mode === 'sign-in' ? 'Sign in' : 'Reset your password'}</h1>
          {mode === 'reset' && <p className="muted">Enter your email and we'll send a link to choose a new password.</p>}
          <div className="field">
            <label htmlFor="email">Email</label>
            <input id="email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} />
          </div>
          {mode === 'sign-in' && (
            <div className="field">
              <label htmlFor="password">Password</label>
              <input id="password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
            </div>
          )}
          <button className="btn primary wide" type="submit" disabled={busy}>
            {mode === 'sign-in' ? (busy ? 'Signing in…' : 'Sign in') : busy ? 'Sending…' : 'Send reset link'}
          </button>
          <div role="alert">{error && <p className="error">{error}</p>}</div>
          <div role="status">{sent && <p>If that email has an account, a reset link is on its way.</p>}</div>
          <button type="button" className="link start" onClick={() => { setMode(mode === 'sign-in' ? 'reset' : 'sign-in'); setError(null); setSent(false); }}>
            {mode === 'sign-in' ? 'Forgot your password?' : 'Back to sign in'}
          </button>
        </form>
      </main>
    </div>
  );
}
