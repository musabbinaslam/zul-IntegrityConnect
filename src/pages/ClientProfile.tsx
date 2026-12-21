import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import type { ClientRecord } from '../../shared/types.ts';
import { deleteClient, getClient } from '../api.ts';
import { ageOn, clientName, money, STATES } from '../form.ts';
import { Applications } from './Applications.tsx';
import { shortDate } from './Clients.tsx';
import { MedicalProfile } from './Medical.tsx';

export function ClientProfile() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [client, setClient] = useState<ClientRecord | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    getClient(id!).then(setClient).catch((err) => setError(err.message));
  }, [id]);

  if (error && !client) {
    return (
      <div className="page">
        <p className="error" role="alert">{error}</p>
        <Link to="/clients">Back to clients</Link>
      </div>
    );
  }
  if (!client) return <div className="page"><p className="muted" role="status">Loading client…</p></div>;

  const d = client.data;
  const name = clientName(d);
  const age = ageOn(d.dob);
  const stateName = STATES.find(([code]) => code === d.state)?.[1];
  const initials = [d.firstName[0], d.lastName[0]].filter(Boolean).join('').toUpperCase();
  const shown = (value: string) => value || 'Not entered';

  async function remove() {
    try {
      await deleteClient(client!.id);
      navigate('/clients');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete. Try again.');
      setConfirming(false);
    }
  }

  return (
    <div className="page">
      <Link className="back" to="/clients">Back to clients</Link>
      <header className="page-head row">
        <div className="who">
          <div className="avatar" aria-hidden="true">{initials}</div>
          <div>
            <h1>{name}</h1>
            <p className="muted">{[age, stateName].filter((x) => x !== null && x !== undefined).join(', ') || 'Intake not finished'}</p>
          </div>
        </div>
        <Link className="btn primary" to={`/quote/${client.id}`}>{client.lastQuote ? 'Quote again' : client.intake ? 'Review and quote' : 'Finish intake'}</Link>
      </header>

      <div className="columns">
        <div className="main-col">
          <section className="card pad">
            <h2>Latest quote</h2>
            {client.lastQuote ? (
              <p>
                {client.lastQuote.eligible} plan{client.lastQuote.eligible === 1 ? '' : 's'} likely eligible
                {client.lastQuote.lowestMonthly !== null && client.lastQuote.lowestPlan
                  ? `, from ${money(client.lastQuote.lowestMonthly)} a month (${client.lastQuote.lowestPlan})`
                  : ''}
                . <span className="muted">Quoted {shortDate(client.lastQuote.at)}.</span>
              </p>
            ) : (
              <p className="muted">Not quoted yet.</p>
            )}
          </section>
          <Applications client={client} onSaved={setClient} />
          {client.intake && (
            <section className="card pad">
              <h2>From the client's form</h2>
              <p className="muted">Filled in "{client.intake.formName}" on {shortDate(client.intake.at)}.</p>
              {client.intake.extra.length > 0 && (
                <ul className="rows">
                  {client.intake.extra.map((item, i) => (
                    <li key={i}>
                      <span className="muted">{item.label}</span>
                      <span>{item.value}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}
          <section className="card pad">
            <h2>Conditions ({d.conditions.length})</h2>
            {d.conditions.length === 0 ? (
              <p className="muted">None added.</p>
            ) : (
              <ul className="rows">
                {d.conditions.map((c) => (
                  <li key={c.categoryId}>
                    <span>{c.name}</span>
                    <span className="muted small">
                      {Object.keys(c.answers).length} follow-up answer{Object.keys(c.answers).length === 1 ? '' : 's'}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <MedicalProfile client={client} onSaved={setClient} />
        </div>

        <aside className="card pad side-col wide">
          <h2 className="h3">Details</h2>
          <dl className="kv">
            <div><dt>Date of birth</dt><dd>{d.dob ? new Date(`${d.dob}T00:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : 'Not entered'}</dd></div>
            <div><dt>Sex</dt><dd>{d.sex === 'M' ? 'Male' : d.sex === 'F' ? 'Female' : 'Not entered'}</dd></div>
            <div><dt>Tobacco</dt><dd>{d.tobacco === 'yes' ? 'Yes' : d.tobacco === 'no' ? 'No' : 'Not entered'}</dd></div>
            <div><dt>Height</dt><dd>{d.feet ? `${d.feet} ft ${d.inches || 0} in` : 'Not entered'}</dd></div>
            <div><dt>Weight</dt><dd>{d.weight ? `${d.weight} lb` : 'Not entered'}</dd></div>
            <div><dt>Coverage</dt><dd>{Number(d.coverage) > 0 ? `$${Number(d.coverage).toLocaleString('en-US')}` : shown('')}</dd></div>
            <div><dt>Added</dt><dd>{shortDate(client.createdAt)}</dd></div>
          </dl>
          {error && <p className="error" role="alert">{error}</p>}
          {confirming ? (
            <div className="confirm">
              <p>Delete {name} and their saved answers? This cannot be undone.</p>
              <div className="pair">
                <button type="button" className="btn danger" onClick={remove}>Delete client</button>
                <button type="button" className="btn" onClick={() => setConfirming(false)}>Keep</button>
              </div>
            </div>
          ) : (
            <button type="button" className="link danger start" onClick={() => setConfirming(true)}>Delete client</button>
          )}
        </aside>
      </div>
    </div>
  );
}
