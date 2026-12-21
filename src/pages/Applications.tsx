import { useState } from 'react';
import { APP_STATUSES, type Application, type ApplicationChange, type ClientRecord } from '../../shared/types.ts';
import { changeApplication, removeApplication } from '../api.ts';
import { STATUS_CHIP, STATUS_LABEL } from '../applications.ts';
import { money } from '../form.ts';
import { shortDate } from './Clients.tsx';

/** Applications on the client page. They start when the agent clicks Apply on a plan. */
export function Applications({ client, onSaved }: { client: ClientRecord; onSaved: (client: ClientRecord) => void }) {
  const list = client.applications ?? [];
  const [error, setError] = useState<string | null>(null);

  async function run(action: () => Promise<ClientRecord>) {
    setError(null);
    try {
      onSaved(await action());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save. Try again.');
    }
  }

  return (
    <section className="card pad">
      <h2>Applications ({list.length})</h2>
      {error && <p className="error" role="alert">{error}</p>}
      {list.length === 0 ? (
        <p className="muted">None yet. An application is added here when you click Apply on a plan.</p>
      ) : (
        <ul className="apps">
          {list.map((a) => (
            <Row
              key={a.id}
              app={a}
              onChange={(change) => run(() => changeApplication(client.id, a.id, change))}
              onRemove={() => run(() => removeApplication(client.id, a.id))}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

function Row({ app, onChange, onRemove }: { app: Application; onChange: (change: ApplicationChange) => void; onRemove: () => void }) {
  const [policyNumber, setPolicyNumber] = useState(app.policyNumber);
  const [note, setNote] = useState(app.note);
  const [confirming, setConfirming] = useState(false);
  const current = { status: app.status, policyNumber: app.policyNumber, note: app.note };
  const saveText = () => {
    if (policyNumber.trim() !== app.policyNumber || note.trim() !== app.note) onChange({ ...current, policyNumber, note });
  };
  const hasPolicy = app.status === 'approved' || app.status === 'placed';

  return (
    <li>
      <div className="app-head">
        <div className="entry">
          <span className="strong">{app.carrier} {app.plan}</span>
          <span className="muted small">
            {[
              app.monthly !== null ? `${money(app.monthly)} a month` : null,
              app.coverage > 0 ? `$${app.coverage.toLocaleString('en-US')} coverage` : null,
              `started ${shortDate(app.startedAt)}`,
              app.updatedAt !== app.startedAt ? `updated ${shortDate(app.updatedAt)}` : null,
            ].filter(Boolean).join(' · ')}
          </span>
        </div>
        <span className={`chip ${STATUS_CHIP[app.status]}`}>{STATUS_LABEL[app.status]}</span>
      </div>
      <div className="app-fields">
        <div className="field">
          <label htmlFor={`status-${app.id}`}>Status</label>
          <select id={`status-${app.id}`} value={app.status}
            onChange={(e) => onChange({ status: e.target.value as Application['status'], policyNumber, note })}>
            {APP_STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
          </select>
        </div>
        {hasPolicy && (
          <div className="field">
            <label htmlFor={`policy-${app.id}`}>Policy number</label>
            <input id={`policy-${app.id}`} value={policyNumber} maxLength={60} autoComplete="off"
              onChange={(e) => setPolicyNumber(e.target.value)} onBlur={saveText} />
          </div>
        )}
        <div className="field grow">
          <label htmlFor={`note-${app.id}`}>Note</label>
          <input id={`note-${app.id}`} value={note} maxLength={500} autoComplete="off" placeholder="For example: waiting on phone interview"
            onChange={(e) => setNote(e.target.value)} onBlur={saveText} />
        </div>
      </div>
      {confirming ? (
        <div className="pair center-y">
          <span className="small">Remove this application from the list?</span>
          <button type="button" className="link danger" onClick={onRemove}>Remove</button>
          <button type="button" className="link" onClick={() => setConfirming(false)}>Keep</button>
        </div>
      ) : (
        <button type="button" className="link danger start" aria-label={`Remove application with ${app.carrier} ${app.plan}`} onClick={() => setConfirming(true)}>Remove</button>
      )}
    </li>
  );
}
