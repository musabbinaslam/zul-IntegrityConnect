import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { FormRecord } from '../../shared/types.ts';
import { createForm, listForms } from '../api.ts';
import { shortDate } from './Clients.tsx';

export const formLink = (form: FormRecord) => `${location.origin}/f/${form.token}`;

export function CopyLink({ form, primary = false }: { form: FormRecord; primary?: boolean }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  async function copy() {
    try {
      await navigator.clipboard.writeText(formLink(form));
      setState('copied');
    } catch {
      setState('failed');
    }
    setTimeout(() => setState('idle'), 2500);
  }
  return (
    <span className="copy">
      <button type="button" className={primary ? 'btn primary' : 'btn'} onClick={copy}>Copy client link</button>
      <span role="status" className="small muted">
        {state === 'copied' && 'Link copied'}
        {state === 'failed' && `Copy it by hand: ${formLink(form)}`}
      </span>
    </span>
  );
}

export function Forms() {
  const navigate = useNavigate();
  const [forms, setForms] = useState<FormRecord[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    listForms().then(setForms).catch((err) => setError(err.message));
  }, []);

  async function create() {
    setCreating(true);
    try {
      navigate(`/forms/${(await createForm()).id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create the form.');
      setCreating(false);
    }
  }

  return (
    <div className="page">
      <header className="page-head row">
        <div>
          <h1>Forms</h1>
          <p className="muted">Send a client a link. Their answers arrive as a new client, ready to quote.</p>
        </div>
        <button type="button" className="btn primary" onClick={create} disabled={creating}>
          {creating ? 'Creating…' : 'New form'}
        </button>
      </header>
      {error && <p className="error" role="alert">{error}</p>}
      {!forms && !error && <p className="muted" role="status">Loading forms…</p>}
      {forms && forms.length === 0 && (
        <div className="card pad empty">
          <h2>No forms yet</h2>
          <p className="muted">A new form starts with every question a quote and an application need. Remove or reword what you like.</p>
        </div>
      )}
      {forms?.map((form) => (
        <article key={form.id} className="card form-row">
          <div>
            <h2><Link to={`/forms/${form.id}`}>{form.name}</Link></h2>
            <p className="muted small">{form.fields.length} questions. Updated {shortDate(form.updatedAt)}.</p>
          </div>
          <div className="form-actions">
            <Link className="btn" to={`/forms/${form.id}`}>Edit</Link>
            <CopyLink form={form} />
          </div>
        </article>
      ))}
    </div>
  );
}
