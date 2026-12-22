import { NavLink, Route, Routes } from 'react-router-dom';
import { useAuth } from './auth.tsx';
import { ClientProfile } from './pages/ClientProfile.tsx';
import { Clients } from './pages/Clients.tsx';
import { Dashboard } from './pages/Dashboard.tsx';
import { FormEditor } from './pages/FormEditor.tsx';
import { Forms } from './pages/Forms.tsx';
import { Quote } from './pages/Quote.tsx';
import { SignIn } from './pages/SignIn.tsx';

export const BRAND = 'Your brand';

export function App() {
  const { user, local, error, signOut } = useAuth();

  if (error) return <p className="center error" role="alert">{error}</p>;
  if (user === 'loading') return <p className="center muted" role="status">Loading…</p>;
  if (!user) return <SignIn />;

  return (
    <div className="shell">
      <header className="sidebar">
        <span className="brand">{BRAND}</span>
        <nav aria-label="Main">
          <NavLink className="nav-link" to="/" end>Dashboard</NavLink>
          <NavLink className="nav-link" to="/clients">Clients</NavLink>
          <NavLink className="nav-link" to="/quote">New quote</NavLink>
          <NavLink className="nav-link" to="/forms">Forms</NavLink>
        </nav>
        <div className="account">
          <span title={user.email}>{user.email}</span>
          {!local && <button type="button" className="link on-dark" onClick={signOut}>Sign out</button>}
        </div>
      </header>
      <main className="content">
        {local && (
          <p className="notice flush" role="status">
            Local mode: there is no sign-in and clients are lost when the server restarts. Set up Firebase to turn both on.
          </p>
        )}
        <Routes>
          <Route path="/" element={<Dashboard />} />
          <Route path="/clients" element={<Clients />} />
          <Route path="/clients/:id" element={<ClientProfile />} />
          {/* The key makes "New quote" start empty even when clicked from another quote. */}
          <Route path="/quote" element={<Quote key="new" />} />
          <Route path="/quote/:id" element={<Quote />} />
          <Route path="/forms" element={<Forms />} />
          <Route path="/forms/:id" element={<FormEditor />} />
          <Route path="*" element={<div className="page"><h1>Page not found</h1><NavLink to="/">Go to the dashboard</NavLink></div>} />
        </Routes>
      </main>
    </div>
  );
}
