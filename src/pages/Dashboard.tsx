import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { ClientRecord } from '../../shared/types.ts';
import { listClients } from '../api.ts';
import { ago, greeting, summarize } from '../dashboard.ts';

export function Dashboard() {
  const [clients, setClients] = useState<ClientRecord[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    listClients().then(setClients).catch((err) => setError(err.message));
  }, []);

  const s = clients ? summarize(clients) : null;
  const waiting = s ? s.formsWaiting + s.drafts : 0;

  return (
    <div className="page">
      <header className="page-head row">
        <div>
          <h1>{greeting()}</h1>
          <p className="muted">
            {!s ? ' ' : waiting === 0 ? 'Nothing is waiting on you.' : `${waiting} client${waiting === 1 ? ' is' : 's are'} waiting on you.`}
          </p>
        </div>
        <Link className="btn primary" to="/quote">New quote</Link>
      </header>

      {error && <p className="error" role="alert">{error}</p>}
      {!s && !error && <p className="muted" role="status">Loading…</p>}

      {s && s.clients === 0 && (
        <div className="card pad empty">
          <h2>Start with your first client</h2>
          <p className="muted">Run a quote yourself, or build a form and send the link so the client fills in their own details.</p>
          <div className="form-actions">
            <Link className="btn primary" to="/quote">New quote</Link>
            <Link className="btn" to="/forms">Build a form</Link>
          </div>
        </div>
      )}

      {s && s.clients > 0 && (
        <>
          <dl className="stats">
            <Stat value={s.quotedThisWeek} label="Quoted in the last 7 days" />
            <Stat value={s.applicationsOpen} label="Applications in progress" />
            <Stat value={s.policiesPlaced} label="Policies placed" />
            <Stat value={s.formsWaiting} label="Client forms to review" />
            <Stat value={s.drafts} label="Unfinished intakes" />
            <Stat value={s.clients} label="Clients in total" link={<Link to="/clients">View clients</Link>} />
          </dl>

          <div className="columns">
            <section className="card pad main-col">
              <h2>Needs your attention</h2>
              {s.todos.length === 0 ? (
                <p className="muted">You're all caught up.</p>
              ) : (
                <ul className="rows">
                  {s.todos.map((t) => (
                    <li key={`${t.clientId}-${t.action}-${t.at}`} className="todo">
                      <div>
                        <Link className="strong" to={`/clients/${t.clientId}`}>{t.name}</Link>
                        <span className="muted small">{t.what} {ago(t.at)}.</span>
                      </div>
                      <Link className="btn" to={t.href ?? `/quote/${t.clientId}`}>{t.action}</Link>
                    </li>
                  ))}
                </ul>
              )}
              {waiting > s.todos.length && <Link to="/clients">See all {waiting} in Clients</Link>}
            </section>

            <section className="card pad side-col wide">
              <h2 className="h3">Recent activity</h2>
              <ul className="rows stacked">
                {s.activity.map((a, i) => (
                  <li key={i}>
                    <Link to={`/clients/${a.clientId}`}>{a.text}</Link>
                    <span className="muted small">{ago(a.at)}</span>
                  </li>
                ))}
              </ul>
            </section>
          </div>
        </>
      )}
    </div>
  );
}

function Stat({ value, label, link }: { value: number; label: string; link?: React.ReactNode }) {
  return (
    <div className="card stat">
      <dd>{value}</dd>
      <dt>{label}</dt>
      {link}
    </div>
  );
}
