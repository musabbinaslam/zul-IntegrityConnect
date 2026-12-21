import { leading, STATUS_CHIP, STATUS_LABEL } from '../applications.ts';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { ClientRecord } from '../../shared/types.ts';
import { listClients } from '../api.ts';
import { clientName, money } from '../form.ts';

export const shortDate = (iso: string) =>
  new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

export function Clients() {
  const [clients, setClients] = useState<ClientRecord[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');

  useEffect(() => {
    listClients().then(setClients).catch((err) => setError(err.message));
  }, []);

  const term = search.trim().toLowerCase();
  const shown = clients?.filter((c) => clientName(c.data).toLowerCase().includes(term)) ?? [];

  return (
    <div className="page">
      <header className="page-head row">
        <div>
          <h1>Clients</h1>
          <p className="muted">Start a quote, or pick up where you left off.</p>
        </div>
        <Link className="btn primary" to="/quote">New quote</Link>
      </header>

      {error && <p className="error" role="alert">{error}</p>}
      {!clients && !error && <p className="muted" role="status">Loading clients…</p>}

      {clients && clients.length === 0 && (
        <div className="card pad empty">
          <h2>No clients yet</h2>
          <p className="muted">Run a quote with the client's name on it and they are saved here.</p>
          <Link className="btn primary" to="/quote">New quote</Link>
        </div>
      )}

      {clients && clients.length > 0 && (
        <section className="card">
          <div className="table-head">
            <h2>All clients ({clients.length})</h2>
            <div className="field inline">
              <label htmlFor="client-search">Search</label>
              <input id="client-search" type="search" placeholder="Name" value={search} onChange={(e) => setSearch(e.target.value)} />
            </div>
          </div>
          <div className="scroll-x">
            <table>
              <thead>
                <tr>
                  <th scope="col">Client</th>
                  <th scope="col">State</th>
                  <th scope="col">Coverage</th>
                  <th scope="col">Status</th>
                  <th scope="col">Updated</th>
                  <th scope="col"><span className="sr-only">Next step</span></th>
                </tr>
              </thead>
              <tbody>
                {shown.map((c) => (
                  <tr key={c.id}>
                    <th scope="row"><Link to={`/clients/${c.id}`}>{clientName(c.data)}</Link></th>
                    <td>{c.data.state || '-'}</td>
                    <td>{Number(c.data.coverage) > 0 ? `$${Number(c.data.coverage).toLocaleString('en-US')}` : '-'}</td>
                    <td>
                      {leading(c.applications) ? (
                        <span className={`chip ${STATUS_CHIP[leading(c.applications)!.status]}`}>
                          {leading(c.applications)!.status === 'started' ? 'Application started' : STATUS_LABEL[leading(c.applications)!.status]}
                        </span>
                      ) : c.lastQuote ? (
                        <span className="chip level">
                          Quoted{c.lastQuote.lowestMonthly !== null ? `, from ${money(c.lastQuote.lowestMonthly)}` : ''}
                        </span>
                      ) : c.intake ? (
                        <span className="chip amber">Form received</span>
                      ) : (
                        <span className="chip neutral">Draft</span>
                      )}
                    </td>
                    <td>{shortDate(c.updatedAt)}</td>
                    <td><Link to={`/quote/${c.id}`}>{c.lastQuote ? 'Quote again' : c.intake ? 'Review and quote' : 'Finish intake'}</Link></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {shown.length === 0 && <p className="muted pad">No client matches "{search}".</p>}
        </section>
      )}
    </div>
  );
}
