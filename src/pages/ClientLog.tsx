import { useState, type FormEvent } from 'react';
import { ACTIVITY_KINDS, type ActivityKind, type ClientRecord, type Task } from '../../shared/types.ts';
import { addNote, addTask, removeNote, removeTask, setTaskDone } from '../api.ts';
import { dueLabel, isOverdue } from '../schedule.ts';

interface Props {
  client: ClientRecord;
  onSaved: (client: ClientRecord) => void;
}

/** Runs a save and reports a failure in plain words. */
function useSave(onSaved: (client: ClientRecord) => void) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function run(save: () => Promise<ClientRecord>): Promise<boolean> {
    setError(null);
    setBusy(true);
    try {
      onSaved(await save());
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save. Try again.');
      return false;
    } finally {
      setBusy(false);
    }
  }
  return { error, busy, run, setError };
}

/** Tomorrow at 10:00, in the shape a date-and-time box takes. */
function defaultDue(): string {
  const d = new Date(Date.now() + 24 * 60 * 60 * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T10:00`;
}

export function Tasks({ client, onSaved }: Props) {
  const tasks = client.tasks ?? [];
  const [adding, setAdding] = useState<Task['kind'] | null>(null);
  const [title, setTitle] = useState('');
  const [due, setDue] = useState(defaultDue);
  const [showDone, setShowDone] = useState(false);
  const { error, busy, run, setError } = useSave(onSaved);
  const open = tasks.filter((t) => !t.done);
  const done = tasks.filter((t) => t.done);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!title.trim()) {
      setError('Say what it is about.');
      return;
    }
    if (await run(() => addTask(client.id, { kind: adding!, title: title.trim(), due }))) {
      setAdding(null);
      setTitle('');
      setDue(defaultDue());
    }
  }

  const row = (t: Task) => (
    <li key={t.id}>
      <label className="task">
        <input type="checkbox" checked={t.done} onChange={() => run(() => setTaskDone(client.id, t.id, !t.done))} />
        <span>
          <span className={t.done ? 'struck' : ''}>{t.title}</span>
          <span className="muted small block">
            {t.kind === 'appointment' ? 'Appointment' : 'Reminder'}, {dueLabel(t.due)}
            {isOverdue(t) && <span className="chip amber gap">Overdue</span>}
          </span>
        </span>
      </label>
      <button type="button" className="link danger" aria-label={`Delete ${t.title}`} onClick={() => run(() => removeTask(client.id, t.id))}>Delete</button>
    </li>
  );

  return (
    <section className="card pad">
      <div className="section-head">
        <h2>Reminders and appointments ({open.length})</h2>
        <div className="pair">
          <button type="button" className="btn small-btn" onClick={() => setAdding('reminder')}>Add reminder</button>
          <button type="button" className="btn small-btn" onClick={() => setAdding('appointment')}>Add appointment</button>
        </div>
      </div>
      {adding && (
        <form className="inline-form" onSubmit={submit} noValidate>
          <div className="field grow">
            <label htmlFor="task-title">{adding === 'appointment' ? 'Appointment' : 'Reminder'}</label>
            <input id="task-title" value={title} maxLength={200} autoFocus onChange={(e) => setTitle(e.target.value)}
              placeholder={adding === 'appointment' ? 'Phone appointment, 30 minutes' : 'Call back about the quote'} />
          </div>
          <div className="field">
            <label htmlFor="task-due">When</label>
            <input id="task-due" type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} />
          </div>
          <button type="submit" className="btn primary" disabled={busy}>Save</button>
          <button type="button" className="btn" onClick={() => { setAdding(null); setError(null); }}>Cancel</button>
        </form>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      {open.length === 0 && !adding && <p className="muted">Nothing scheduled.</p>}
      {open.length > 0 && <ul className="rows">{open.map(row)}</ul>}
      {done.length > 0 && (
        <>
          <button type="button" className="link" aria-expanded={showDone} onClick={() => setShowDone(!showDone)}>
            {showDone ? 'Hide' : 'Show'} {done.length} done
          </button>
          {showDone && <ul className="rows">{done.map(row)}</ul>}
        </>
      )}
    </section>
  );
}

const when = (iso: string) =>
  new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });

export function Notes({ client, onSaved }: Props) {
  const notes = client.notes ?? [];
  const [text, setText] = useState('');
  const { error, busy, run } = useSave(onSaved);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (await run(() => addNote(client.id, text))) setText('');
  }

  return (
    <section className="card pad">
      <h2>Notes ({notes.length})</h2>
      <form className="inline-form" onSubmit={submit}>
        <div className="field grow">
          <label htmlFor="note-text">Add a note</label>
          <textarea id="note-text" rows={2} maxLength={2000} value={text} onChange={(e) => setText(e.target.value)}
            placeholder="Prefers a call after 5 PM. Daughter helps with paperwork." />
        </div>
        <button type="submit" className="btn primary" disabled={busy || !text.trim()}>Add note</button>
      </form>
      {error && <p className="error" role="alert">{error}</p>}
      {notes.length > 0 && (
        <ul className="rows">
          {notes.map((n) => (
            <li key={n.id}>
              <span className="entry">
                <span className="pre">{n.text}</span>
                <span className="muted small">{when(n.at)}</span>
              </span>
              <button type="button" className="link danger" aria-label="Delete note" onClick={() => run(() => removeNote(client.id, n.id))}>Delete</button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

const KIND_LABEL: Record<ActivityKind, string> = {
  client: 'Client details',
  quote: 'Quotes',
  application: 'Applications',
  note: 'Notes',
  task: 'Reminders',
  medical: 'Medical profile',
};
const PAGE = 8;

export function ActivityLog({ client }: { client: ClientRecord }) {
  const [kind, setKind] = useState<ActivityKind | ''>('');
  const [shown, setShown] = useState(PAGE);
  const all = client.activity ?? [];
  const list = kind ? all.filter((a) => a.kind === kind) : all;

  return (
    <section className="card pad">
      <div className="section-head">
        <h2>Activity ({all.length})</h2>
        <div className="field inline">
          <label htmlFor="activity-kind">Show</label>
          <select id="activity-kind" value={kind} onChange={(e) => { setKind(e.target.value as ActivityKind | ''); setShown(PAGE); }}>
            <option value="">Everything</option>
            {ACTIVITY_KINDS.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
          </select>
        </div>
      </div>
      {list.length === 0 ? (
        <p className="muted">{all.length === 0 ? 'Nothing recorded yet. Changes to this client will be listed here.' : 'Nothing of this kind yet.'}</p>
      ) : (
        <ul className="rows">
          {list.slice(0, shown).map((a, i) => (
            <li key={`${a.at}-${i}`}>
              <span>{a.text}</span>
              <span className="muted small nowrap">{when(a.at)}</span>
            </li>
          ))}
        </ul>
      )}
      {list.length > shown && (
        <button type="button" className="link" onClick={() => setShown(shown + PAGE)}>Show {Math.min(PAGE, list.length - shown)} more</button>
      )}
    </section>
  );
}
