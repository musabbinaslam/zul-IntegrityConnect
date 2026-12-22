import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import type { ClientRecord, Condition } from '../../shared/types.ts';
import { deleteClient, getClient, saveClient } from '../api.ts';
import { clientName, draftAge, fromClientData, money, quoteTarget, STATES } from '../form.ts';
import { Applications } from './Applications.tsx';
import { shortDate } from './Clients.tsx';
import { ActivityLog, Notes, Tasks } from './ClientLog.tsx';
import { MedicalProfile } from './Medical.tsx';
import { ConditionSearch } from './NewQuote.tsx';

export function ClientProfile() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [client, setClient] = useState<ClientRecord | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [tab, setTab] = useState<'overview' | 'medical'>('overview');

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
  const age = draftAge(fromClientData(d));
  const stateName = STATES.find(([code]) => code === d.state)?.[1];
  const initials = [d.firstName[0], d.lastName[0]].filter(Boolean).join('').toUpperCase();

  /** Conditions are part of the quote answers, so they are saved with the client itself. */
  async function setConditions(conditions: ClientRecord['data']['conditions']) {
    setError(null);
    try {
      setClient(await saveClient(client!.id, { data: { ...client!.data, conditions }, lastQuote: client!.lastQuote }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save. Try again.');
    }
  }
  const addCondition = (c: Condition) => setConditions([...d.conditions, { categoryId: c.id, name: c.name, answers: {} }]);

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

      <div className="tabs" role="group" aria-label="Client sections">
        <button type="button" className={tab === 'overview' ? 'tab on' : 'tab'} aria-pressed={tab === 'overview'} onClick={() => setTab('overview')}>Overview</button>
        <button type="button" className={tab === 'medical' ? 'tab on' : 'tab'} aria-pressed={tab === 'medical'} onClick={() => setTab('medical')}>
          Medical profile
        </button>
      </div>

      <div className="columns">
        {tab === 'overview' ? (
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
            <Tasks client={client} onSaved={setClient} />
            <Applications client={client} onSaved={setClient} />
            <Notes client={client} onSaved={setClient} />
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
            <ActivityLog client={client} />
          </div>
        ) : (
          <div className="main-col">
            <section className="card pad">
              <div className="section-head">
                <h2>Conditions ({d.conditions.length})</h2>
                <Link className="btn small-btn" to={`/quote/${client.id}`}>Answer follow-up questions</Link>
              </div>
              <p className="muted small">These go into every quote for this client.</p>
              <ConditionSearch taken={d.conditions.map((c) => c.categoryId)} onAdd={addCondition} />
              {d.conditions.length > 0 && (
                <ul className="rows">
                  {d.conditions.map((c) => (
                    <li key={c.categoryId}>
                      <span className="entry">
                        <span>{c.name}</span>
                        <span className="muted small">
                          {Object.keys(c.answers).length} follow-up answer{Object.keys(c.answers).length === 1 ? '' : 's'}
                        </span>
                      </span>
                      <button type="button" className="link danger" aria-label={`Remove ${c.name}`}
                        onClick={() => setConditions(d.conditions.filter((x) => x.categoryId !== c.categoryId))}>Remove</button>
                    </li>
                  ))}
                </ul>
              )}
              {(d.medications ?? []).length > 0 && <p className="muted small">Medications from the quote form: {d.medications!.join(', ')}.</p>}
            </section>
            <MedicalProfile client={client} onSaved={setClient} />
          </div>
        )}

        <aside className="card pad side-col wide">
          <h2 className="h3">Details</h2>
          <dl className="kv">
            {d.ageMode === 'age' && <div><dt>Age</dt><dd>{d.age || 'Not entered'}</dd></div>}
            <div><dt>Date of birth</dt><dd>{d.dob ? new Date(`${d.dob}T00:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : 'Not entered'}</dd></div>
            <div><dt>Sex</dt><dd>{d.sex === 'M' ? 'Male' : d.sex === 'F' ? 'Female' : 'Not entered'}</dd></div>
            <div><dt>Tobacco</dt><dd>{d.tobacco === 'yes' ? 'Yes' : d.tobacco === 'no' ? 'No' : 'Not entered'}</dd></div>
            <div><dt>Height</dt><dd>{d.feet ? `${d.feet} ft ${d.inches || 0} in` : 'Not entered'}</dd></div>
            <div><dt>Weight</dt><dd>{d.weight ? `${d.weight} lb` : 'Not entered'}</dd></div>
            <div><dt>{d.quoteBy === 'premium' ? 'Budget' : 'Coverage'}</dt><dd>{quoteTarget(fromClientData(d))}</dd></div>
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
