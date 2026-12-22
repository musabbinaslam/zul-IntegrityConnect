import { useEffect, useState } from 'react';
import { Link, NavLink, Route, Routes, useLocation } from 'react-router-dom';
import type { Me } from '../shared/types.ts';
import { getMe } from './api.ts';
import { useAuth } from './auth.tsx';
import { Admin } from './pages/Admin.tsx';
import { Carriers } from './pages/Carriers.tsx';
import { ClientProfile } from './pages/ClientProfile.tsx';
import { Clients } from './pages/Clients.tsx';
import { Dashboard } from './pages/Dashboard.tsx';
import { FormEditor } from './pages/FormEditor.tsx';
import { Forms } from './pages/Forms.tsx';
import { QuickQuote } from './pages/QuickQuote.tsx';
import { Quote } from './pages/Quote.tsx';
import { Learning, Marketing } from './pages/Resources.tsx';
import { Calendar, Notifications, Production, Reports, useNotices } from './pages/Sections.tsx';
import { SignIn } from './pages/SignIn.tsx';
import { usePlugin } from './plugin.ts';

export const BRAND = 'Your brand';

export function App() {
  const { user, local, error, signOut } = useAuth();

  if (error) return <p className="center error" role="alert">{error}</p>;
  if (user === 'loading') return <p className="center muted" role="status">Loading…</p>;
  if (!user) return <SignIn />;
  return <Shell email={user.email ?? ''} local={local} signOut={signOut} />;
}

function Shell({ email, local, signOut }: { email: string; local: boolean; signOut: () => void }) {
  usePlugin();
  const [me, setMe] = useState<Me | null>(null);
  useEffect(() => { getMe().then(setMe).catch(() => setMe({ admin: false, unverified: false })); }, []);
  // Counted again on every page change, so the bell follows what the agent just did.
  const { unread } = useNotices(useLocation().pathname);

  return (
    <div className="shell">
      <header className="sidebar">
        <span className="brand">{BRAND}</span>
        <nav aria-label="Main">
          <NavLink className="nav-link" to="/" end>Dashboard</NavLink>
          <NavLink className="nav-link" to="/clients">Clients</NavLink>
          <NavLink className="nav-link" to="/calendar">Calendar</NavLink>
          <NavLink className="nav-link" to="/production">Production</NavLink>
          <NavLink className="nav-link" to="/reports">Reports</NavLink>
          <NavLink className="nav-link" to="/marketing">Marketing</NavLink>
          <NavLink className="nav-link" to="/learning">Learning</NavLink>
          <NavLink className="nav-link" to="/forms">Forms</NavLink>
          <NavLink className="nav-link" to="/carriers">My carriers</NavLink>
          {me?.admin && <NavLink className="nav-link" to="/admin">Admin</NavLink>}
        </nav>
        <div className="account">
          <Link className="top-btn solid" to="/quote">New quote</Link>
          <Link className="top-btn" to="/quick-quote">Quick quote</Link>
          <Link className="bell" to="/notifications" aria-label={unread ? `Notifications, ${unread} new` : 'Notifications'}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
              <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
            </svg>
            {unread > 0 && <span className="badge" aria-hidden="true">{unread > 9 ? '9+' : unread}</span>}
          </Link>
          <span className="who-email" title={email}>{email}</span>
          {!local && <button type="button" className="link on-dark" onClick={signOut}>Sign out</button>}
        </div>
      </header>
      <main className="content">
        {local && (
          <p className="notice flush" role="status">
            Local mode: there is no sign-in and clients are lost when the server restarts. Set up Firebase to turn both on.
          </p>
        )}
        {me?.unverified && (
          <p className="notice flush" role="status">
            To open Admin, first prove this email is yours: sign out, choose "Forgot password" and use the link sent to you.
          </p>
        )}
        <Routes>
          <Route path="/" element={<Dashboard />} />
          <Route path="/clients" element={<Clients />} />
          <Route path="/clients/:id" element={<ClientProfile />} />
          {/* The key makes "New quote" start empty even when clicked from another quote. */}
          <Route path="/quote" element={<Quote key="new" />} />
          <Route path="/quote/:id" element={<Quote />} />
          <Route path="/quick-quote" element={<QuickQuote />} />
          <Route path="/carriers" element={<Carriers />} />
          <Route path="/calendar" element={<Calendar />} />
          <Route path="/production" element={<Production />} />
          <Route path="/reports" element={<Reports />} />
          <Route path="/marketing" element={<Marketing />} />
          <Route path="/learning" element={<Learning />} />
          <Route path="/notifications" element={<Notifications />} />
          <Route path="/forms" element={<Forms />} />
          <Route path="/forms/:id" element={<FormEditor />} />
          {me?.admin && <Route path="/admin" element={<Admin />} />}
          {!me && <Route path="/admin" element={<p className="muted" role="status">Loading…</p>} />}
          <Route path="*" element={<div className="page"><h1>Page not found</h1><NavLink to="/">Go to the dashboard</NavLink></div>} />
        </Routes>
      </main>
    </div>
  );
}
