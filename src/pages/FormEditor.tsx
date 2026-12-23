import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import type { CustomType, FormField, FormRecord, StandardKey } from '../../shared/types.ts';
import type { DetailBlock } from '../../shared/details.ts';
import { deleteForm, getForm, saveForm } from '../api.ts';
import { CopyLink, formLink } from './Forms.tsx';
import { Choice, Field } from './NewQuote.tsx';

const STANDARD: [StandardKey, string, string][] = [
  ['dob', 'Date of birth', 'Date of birth'],
  ['state', 'State', 'State you live in'],
  ['sex', 'Sex', 'Sex'],
  ['tobacco', 'Tobacco', 'Have you used tobacco in the last 12 months?'],
  ['coverage', 'Coverage amount', 'How much coverage do you want?'],
  ['build', 'Height and weight', 'Height and weight'],
  ['conditions', 'Health conditions', 'Do you have any health conditions?'],
];
const BLOCKS: [DetailBlock, string, string][] = [
  ['contact', 'Contact and birthplace', 'Your contact details and birthplace'],
  ['beneficiaries', 'Beneficiaries', 'Who should receive the money?'],
  ['insurance', 'Owner and existing insurance', 'Life insurance you already have'],
  ['payment', 'Payment day and extras', 'Payment day and extra benefits'],
  ['lifestyle', 'Work and lifestyle', 'Work and lifestyle'],
  ['history', 'Health history with dates', 'Your health history'],
];
const CUSTOM: [CustomType, string][] = [
  ['text', 'Short text'],
  ['yesno', 'Yes or no'],
  ['dropdown', 'Dropdown'],
  ['date', 'Date'],
];
const KIND: Record<string, string> = {
  firstName: 'Name', lastName: 'Name', dob: 'Date', state: 'State list', sex: 'Male or female', tobacco: 'Yes or no',
  coverage: 'Amount list', build: 'Feet, inches and pounds', conditions: 'Search with follow-up questions',
  text: 'Short text', yesno: 'Yes or no', dropdown: 'Dropdown', date: 'Date',
  contact: 'Phone, email, address, birthplace, citizenship', beneficiaries: 'Main and backup, with relationship and share', insurance: 'Owner, existing and pending policies, replacement',
  payment: 'Day of the month and riders', lifestyle: 'Job, tobacco, drugs, alcohol, driving, felony', history: 'Yes or no, with dates',
};
const LOCKED = ['firstName', 'lastName'];

export function FormEditor() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [saved, setSaved] = useState<FormRecord | null>(null);
  const [name, setName] = useState('');
  const [fields, setFields] = useState<FormField[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    getForm(id!)
      .then((form) => {
        setSaved(form);
        setName(form.name);
        setFields(form.fields);
      })
      .catch((err) => setError(err.message));
  }, [id]);

  if (!saved) {
    return (
      <div className="page">
        {error ? <p className="error" role="alert">{error}</p> : <p className="muted" role="status">Loading form…</p>}
        {error && <Link to="/forms">Back to forms</Link>}
      </div>
    );
  }

  const dirty = name !== saved.name || JSON.stringify(fields) !== JSON.stringify(saved.fields);
  const current = fields.find((f) => f.id === selected) ?? null;
  const used = new Set(fields.map((f) => f.key));
  const edit = (next: FormField[]) => { setFields(next); setNote(null); };
  const patch = (fieldId: string, change: Partial<FormField>) =>
    edit(fields.map((f) => (f.id === fieldId ? { ...f, ...change } : f)));

  function add(field: FormField) {
    edit([...fields, field]);
    setSelected(field.id);
  }
  function move(index: number, by: -1 | 1) {
    const next = [...fields];
    [next[index], next[index + by]] = [next[index + by], next[index]];
    edit(next);
  }

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const form = await saveForm(saved!.id, { name, fields });
      setSaved(form);
      setName(form.name);
      setFields(form.fields);
      setNote('Saved. The client link now shows this version.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save. Try again.');
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    try {
      await deleteForm(saved!.id);
      navigate('/forms');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete. Try again.');
      setConfirming(false);
    }
  }

  return (
    <div className="page">
      <Link className="back" to="/forms">Back to forms</Link>
      <header className="page-head row">
        <div className="grow">
          <Field label="Form name">
            {(fid) => <input id={fid} className="title-input" value={name} maxLength={80} onChange={(e) => { setName(e.target.value); setNote(null); }} />}
          </Field>
        </div>
        <div className="form-actions">
          <a className="btn" href={formLink(saved)} target="_blank" rel="noopener noreferrer">Preview</a>
          <CopyLink form={saved} />
          <button type="button" className="btn primary" onClick={save} disabled={busy || !dirty}>
            {busy ? 'Saving…' : 'Save'}
          </button>
        </div>
      </header>
      <div role="status">
        {dirty && <p className="small muted">You have unsaved changes. Preview and the client link show the last saved version.</p>}
        {note && <p className="small">{note}</p>}
      </div>
      {error && <p className="error" role="alert">{error}</p>}

      <div className="columns builder">
        <aside className="card pad palette">
          <h2 className="h3">Add a question</h2>
          <p className="small muted">Used in the quote</p>
          {STANDARD.filter(([key]) => !used.has(key)).map(([key, label, question]) => (
            <button key={key} type="button" className="btn left" onClick={() => add({ id: key, key, label: question, required: key !== 'conditions' })}>
              {label}
            </button>
          ))}
          {STANDARD.every(([key]) => used.has(key)) && <p className="small muted">All added.</p>}
          <p className="small muted">For the carrier's application</p>
          {BLOCKS.filter(([key]) => !used.has(key)).map(([key, label, question]) => (
            <button key={key} type="button" className="btn left" onClick={() => add({ id: key, key, label: question, required: false })}>{label}</button>
          ))}
          {BLOCKS.every(([key]) => used.has(key)) && <p className="small muted">All added.</p>}
          <p className="small muted">Your own questions</p>
          {CUSTOM.map(([type, label]) => (
            <button key={type} type="button" className="btn left"
              onClick={() => add({
                id: `q-${Date.now().toString(36)}`, key: 'custom', type, label: 'New question', required: false,
                ...(type === 'dropdown' ? { options: ['Choice 1', 'Choice 2'] } : {}),
              })}>
              {label}
            </button>
          ))}
        </aside>

        <ol className="main-col field-list" aria-label="Questions on this form, in order">
          {fields.map((f, i) => (
            <li key={f.id} className={f.id === selected ? 'card field-row on' : 'card field-row'}>
              <button type="button" className="field-pick" aria-pressed={f.id === selected} onClick={() => setSelected(f.id)}>
                <strong>{f.label}</strong>
                <span className="small muted">{KIND[f.key === 'custom' ? f.type! : f.key]} · {f.required ? 'Required' : 'Optional'}</span>
              </button>
              <div className="field-move">
                <button type="button" className="icon" disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Move "${f.label}" up`}>↑</button>
                <button type="button" className="icon" disabled={i === fields.length - 1} onClick={() => move(i, 1)} aria-label={`Move "${f.label}" down`}>↓</button>
              </div>
            </li>
          ))}
        </ol>

        <aside className="card pad side-col wide">
          <h2 className="h3">Question settings</h2>
          {!current && <p className="muted small">Choose a question to change its wording.</p>}
          {current && (
            <>
              <Field label="Question shown to the client">
                {(fid) => <input id={fid} value={current.label} maxLength={200} onChange={(e) => patch(current.id, { label: e.target.value })} />}
              </Field>
              {LOCKED.includes(current.key) ? (
                <p className="small muted">Always required and cannot be removed: the name is how the client is saved.</p>
              ) : (
                <Choice legend="Required" name="required" value={current.required ? 'yes' : 'no'}
                  options={[['yes', 'Yes'], ['no', 'No']]} onChange={(v) => patch(current.id, { required: v === 'yes' })} />
              )}
              {current.type === 'dropdown' && (
                <Field label="Choices, one per line">
                  {(fid) => (
                    <textarea id={fid} rows={5} value={(current.options ?? []).join('\n')}
                      onChange={(e) => patch(current.id, { options: e.target.value.split('\n') })} />
                  )}
                </Field>
              )}
              <p className="small muted">
                {current.key === 'custom'
                  ? 'The answer is saved on the client. It does not change the quote.'
                  : BLOCKS.some(([key]) => key === current.key) ? 'A block of questions. The answers are saved on the client and filled in on the carrier\'s page. They do not change the quote.'
                  : 'The answer goes straight into the quote.'}
              </p>
              {!LOCKED.includes(current.key) && (
                <button type="button" className="link danger start"
                  onClick={() => { edit(fields.filter((f) => f.id !== current.id)); setSelected(null); }}>
                  Remove question
                </button>
              )}
            </>
          )}
          <div className="confirm">
            {confirming ? (
              <>
                <p>Delete this form? Its client link stops working. Clients already received are kept.</p>
                <div className="pair">
                  <button type="button" className="btn danger" onClick={remove}>Delete form</button>
                  <button type="button" className="btn" onClick={() => setConfirming(false)}>Keep</button>
                </div>
              </>
            ) : (
              <button type="button" className="link danger start" onClick={() => setConfirming(true)}>Delete form</button>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
