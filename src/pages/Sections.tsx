// Calendar, Production, Reports and Notifications: each is a different view of the agent's saved clients.
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { AgentSettings, AppStatus, ClientRecord, Task } from '../../shared/types.ts';
import { addTask, getSettings, listClients, saveSettings, setTaskDone } from '../api.ts';
import { clientName, money } from '../form.ts';
import { allTasks, dayKey, dueLabel, isOverdue, markRead, notices, production, productionCsv, readIds, report, weekOf, type Dated } from '../schedule.ts';

function useClients() {
  const [clients, setClients] = useState<ClientRecord[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = () => listClients().then(setClients).catch((err) => setError(err.message));
  useEffect(() => {
    reload();
  }, []);
  return { clients, error, reload, setError };
}

function Loading({ clients, error }: { clients: unknown; error: string | null }) {
  return (
    <>
      {error && <p className="error" role="alert">{error}</p>}
      {!clients && !error && <p className="muted" role="status">Loading…</p>}
    </>
  );
}

const PERIODS: [string, string][] = [
  ['month', 'This month'],
  ['30', 'Last 30 days'],
  ['year', 'This year'],
  ['all', 'All time'],
];
function since(period: string, now = new Date()): Date | null {
  if (period === 'month') return new Date(now.getFullYear(), now.getMonth(), 1);
  if (period === 'year') return new Date(now.getFullYear(), 0, 1);
  if (period === '30') return new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
  return null;
}
function Period({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <div className="field inline">
      <label htmlFor="period" className="sr-only">Period</label>
      <select id="period" value={value} onChange={(e) => onChange(e.target.value)}>
        {PERIODS.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
      </select>
    </div>
  );
}

// ---- Calendar ----

export function Calendar() {
  const { clients, error, reload, setError } = useClients();
  const [anchor, setAnchor] = useState(() => new Date());
  const [view, setView] = useState<'week' | 'list'>('week');
  const [adding, setAdding] = useState<Task['kind'] | null>(null);
  const tasks = clients ? allTasks(clients) : [];
  const open = tasks.filter((t) => !t.done);
  const overdue = open.filter((t) => isOverdue(t));
  const days = weekOf(anchor);
  const today = dayKey(new Date());
  const shift = (by: number) => setAnchor(new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate() + by));

  async function done(t: Dated) {
    try {
      await setTaskDone(t.clientId, t.id, true);
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save. Try again.');
    }
  }

  const item = (t: Dated) => (
    <li key={t.id}>
      <label className="task">
        <input type="checkbox" checked={false} onChange={() => done(t)} aria-label={`Mark done: ${t.title}`} />
        <span>
          <Link className="strong" to={`/clients/${t.clientId}`}>{t.client}</Link>
          <span className="block">{t.title}</span>
          <span className="muted small block">{t.kind === 'appointment' ? 'Appointment' : 'Reminder'}, {dueLabel(t.due)}</span>
        </span>
      </label>
    </li>
  );

  return (
    <div className="page">
      <header className="page-head row">
        <div>
          <p className="eyebrow">Week of {days[0].toLocaleDateString('en-US', { month: 'long', day: 'numeric' })}</p>
          <h1>Calendar</h1>
        </div>
        <div className="pair">
          <button type="button" className="btn" onClick={() => setAdding('reminder')}>Add reminder</button>
          <button type="button" className="btn primary" onClick={() => setAdding('appointment')}>Add appointment</button>
        </div>
      </header>
      <Loading clients={clients} error={error} />

      {clients && adding && (
        <AddTask kind={adding} clients={clients} onClose={() => setAdding(null)} onSaved={() => { setAdding(null); reload(); }} />
      )}

      {clients && (
        <>
          <div className="toolbar">
            <div className="pair">
              <button type="button" className="btn small-btn" onClick={() => shift(-7)}>Previous week</button>
              <button type="button" className="btn small-btn" onClick={() => setAnchor(new Date())}>Today</button>
              <button type="button" className="btn small-btn" onClick={() => shift(7)}>Next week</button>
            </div>
            <div className="seg" role="group" aria-label="View">
              <label className={view === 'week' ? 'on' : ''}><input type="radio" name="view" checked={view === 'week'} onChange={() => setView('week')} />Week</label>
              <label className={view === 'list' ? 'on' : ''}><input type="radio" name="view" checked={view === 'list'} onChange={() => setView('list')} />List</label>
            </div>
          </div>

          {view === 'week' ? (
            <div className="scroll-x">
              <ol className="week">
                {days.map((d) => {
                  const key = dayKey(d);
                  const mine = tasks.filter((t) => t.due.slice(0, 10) === key);
                  return (
                    <li key={key} className={key === today ? 'today' : ''}>
                      <h2>
                        {d.toLocaleDateString('en-US', { weekday: 'short' })} {d.getDate()}
                        {key === today && <span className="sr-only"> (today)</span>}
                      </h2>
                      {mine.map((t) => (
                        <Link key={t.id} to={`/clients/${t.clientId}`} className={`event ${t.kind}${t.done ? ' done' : ''}`}>
                          <span className="time">{new Date(t.due).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}</span>
                          <strong>{t.client}</strong>
                          <span>{t.title}</span>
                          {t.done && <span className="sr-only"> (done)</span>}
                        </Link>
                      ))}
                    </li>
                  );
                })}
              </ol>
              <p className="legend"><span className="event appointment">Appointment</span><span className="event reminder">Reminder</span></p>
            </div>
          ) : (
            <section className="card pad">
              <h2>Coming up ({open.length - overdue.length})</h2>
              {open.length === overdue.length ? <p className="muted">Nothing scheduled.</p> : <ul className="rows">{open.filter((t) => !isOverdue(t)).map(item)}</ul>}
            </section>
          )}

          <section className="card pad">
            <h2>Overdue ({overdue.length})</h2>
            {overdue.length === 0 ? <p className="muted">Nothing is overdue.</p> : <ul className="rows">{overdue.map(item)}</ul>}
          </section>
        </>
      )}
    </div>
  );
}

function AddTask({ kind, clients, onClose, onSaved }: { kind: Task['kind']; clients: ClientRecord[]; onClose: () => void; onSaved: () => void }) {
  const [clientId, setClientId] = useState(clients[0]?.id ?? '');
  const [title, setTitle] = useState('');
  const [due, setDue] = useState(() => `${dayKey(new Date(Date.now() + 24 * 60 * 60 * 1000))}T10:00`);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!title.trim()) {
      setError('Say what it is about.');
      return;
    }
    setBusy(true);
    try {
      await addTask(clientId, { kind, title: title.trim(), due });
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save. Try again.');
      setBusy(false);
    }
  }

  if (clients.length === 0) {
    return <p className="notice">Add a client first: every reminder and appointment belongs to a client. <Link to="/quote">New quote</Link></p>;
  }
  return (
    <form className="card pad inline-form" onSubmit={submit} noValidate>
      <div className="field">
        <label htmlFor="cal-client">Client</label>
        <select id="cal-client" value={clientId} onChange={(e) => setClientId(e.target.value)}>
          {clients.map((c) => <option key={c.id} value={c.id}>{clientName(c.data) || 'Unnamed client'}</option>)}
        </select>
      </div>
      <div className="field grow">
        <label htmlFor="cal-title">{kind === 'appointment' ? 'Appointment' : 'Reminder'}</label>
        <input id="cal-title" value={title} maxLength={200} autoFocus onChange={(e) => setTitle(e.target.value)}
          placeholder={kind === 'appointment' ? 'Phone appointment, 30 minutes' : 'Call back about the quote'} />
      </div>
      <div className="field">
        <label htmlFor="cal-due">When</label>
        <input id="cal-due" type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} />
      </div>
      <button type="submit" className="btn primary" disabled={busy}>Save</button>
      <button type="button" className="btn" onClick={onClose}>Cancel</button>
      {error && <p className="error" role="alert">{error}</p>}
    </form>
  );
}

// ---- Production ----

const STATUS_CHIP: Record<AppStatus, string> = { started: 'neutral', submitted: 'amber', approved: 'level', placed: 'solid', declined: 'dark', withdrawn: 'dark' };
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

function Tile({ value, label }: { value: ReactNode; label: string }) {
  return (
    <div className="card stat">
      <dd>{value}</dd>
      <dt>{label}</dt>
    </div>
  );
}

export function Production() {
  const { clients, error } = useClients();
  const [period, setPeriod] = useState('month');
  const p = clients ? production(clients, since(period)) : null;

  function download() {
    const url = URL.createObjectURL(new Blob([productionCsv(p!.rows)], { type: 'text/csv' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `production-${dayKey(new Date())}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="page">
      <header className="page-head row">
        <div>
          <p className="eyebrow">Applications by the day they were started</p>
          <h1>Production</h1>
        </div>
        <div className="pair">
          <Period value={period} onChange={setPeriod} />
          <button type="button" className="btn" disabled={!p || p.rows.length === 0} onClick={download}>Download CSV</button>
        </div>
      </header>
      <Loading clients={clients} error={error} />
      {p && (
        <>
          <dl className="stats">
            <Tile value={p.rows.length} label="Applications" />
            <Tile value={p.open} label="In progress" />
            <Tile value={p.placed} label="Policies placed" />
            <Tile value={money(p.placedMonthly)} label="Monthly premium placed" />
            <Tile value={money(p.placedAnnual)} label="Annual premium placed" />
          </dl>
          {p.rows.length === 0 ? (
            <p className="card pad muted">No applications in this period. Click Apply on a plan to start one.</p>
          ) : (
            <div className="card scroll-x">
              <table>
                <thead>
                  <tr><th>Client</th><th>Carrier and plan</th><th className="num">Coverage</th><th className="num">Monthly</th><th>Status</th><th>Started</th></tr>
                </thead>
                <tbody>
                  {p.rows.map((a) => (
                    <tr key={a.id}>
                      <td><Link className="strong" to={`/clients/${a.clientId}`}>{a.client}</Link></td>
                      <td>{a.carrier}<span className="muted small block">{a.plan}</span></td>
                      <td className="num">${a.coverage.toLocaleString('en-US')}</td>
                      <td className="num">{a.monthly === null ? 'Not known' : money(a.monthly)}</td>
                      <td><span className={`chip ${STATUS_CHIP[a.status]}`}>{cap(a.status)}</span></td>
                      <td>{new Date(a.startedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="muted small">Premiums are the prices quoted when you clicked Apply. Commission is not calculated: carriers do not publish it through the quote service.</p>
        </>
      )}
    </div>
  );
}

// ---- Reports ----

export function Reports() {
  const { clients, error } = useClients();
  const [period, setPeriod] = useState('month');
  const r = clients ? report(clients, since(period)) : null;
  const top = r?.funnel[0].count ?? 0;
  const label = PERIODS.find(([v]) => v === period)![1].toLowerCase();

  return (
    <div className="page">
      <header className="page-head row">
        <div>
          <p className="eyebrow">Clients by the day they were added</p>
          <h1>Reports</h1>
        </div>
        <Period value={period} onChange={setPeriod} />
      </header>
      <Loading clients={clients} error={error} />
      {r && (
        <div className="columns">
          <div className="main-col">
            <section className="card pad">
              <h2>From client to placed policy</h2>
              <p className="muted small">Each bar is a share of the {top} client{top === 1 ? '' : 's'} added {label === 'all time' ? 'so far' : label}.</p>
              {top === 0 ? (
                <p className="muted">No clients were added in this period.</p>
              ) : (
                <table className="funnel">
                  <tbody>
                    {r.funnel.map((step) => {
                      const share = Math.round((step.count / top) * 100);
                      return (
                        <tr key={step.label}>
                          <th scope="row">{step.label}</th>
                          <td className="bar-cell" aria-hidden="true"><span className="bar"><span style={{ width: `${share}%` }} /></span></td>
                          <td className="num"><strong>{step.count}</strong> <span className="muted">{share}%</span></td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </section>
            <div className="card scroll-x">
              <table>
                <thead>
                  <tr><th>Carrier</th><th className="num">Times applied</th><th className="num">Placed</th><th className="num">Monthly premium placed</th></tr>
                </thead>
                <tbody>
                  {r.carriers.length === 0 && <tr><td colSpan={4} className="muted">No applications in this period.</td></tr>}
                  {r.carriers.map((c) => (
                    <tr key={c.carrier}>
                      <td className="strong">{c.carrier}</td>
                      <td className="num">{c.applied}</td>
                      <td className="num">{c.placed}</td>
                      <td className="num">{money(c.placedMonthly)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          <div className="side-col wide stack">
            <section className="card pad">
              <h2 className="h3">Where clients stall</h2>
              <p>{r.stalled === 0 ? 'Every quoted client has an application.' : `${r.stalled} quoted client${r.stalled === 1 ? ' has' : 's have'} no application yet.`}</p>
              <Link className="btn wide" to="/clients">See clients</Link>
            </section>
            <section className="card pad">
              <h2 className="h3">Most common conditions</h2>
              {r.conditions.length === 0 ? <p className="muted">No conditions recorded.</p> : (
                <ul className="rows">
                  {r.conditions.map((c) => (
                    <li key={c.name}><span>{c.name}</span><strong>{c.count}</strong></li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </div>
      )}
    </div>
  );
}

// ---- Notifications ----

const PREFS: [keyof AgentSettings['notify'], string][] = [
  ['forms', 'A client fills in a form'],
  ['tasks', 'A reminder or appointment is due'],
  ['stale', 'An application sits at Started for 2 days'],
  ['placed', 'A policy is placed'],
];

/** The agent's notices and how many are unread. Reloads when told to, and when notices are marked read. */
export function useNotices(refresh: unknown) {
  const [clients, setClients] = useState<ClientRecord[] | null>(null);
  const [settings, setSettings] = useState<AgentSettings | null>(null);
  const [read, setRead] = useState(readIds);
  useEffect(() => {
    listClients().then(setClients).catch(() => undefined);
    getSettings().then(setSettings).catch(() => undefined);
  }, [refresh]);
  useEffect(() => {
    const sync = () => setRead(readIds());
    window.addEventListener('notices-read', sync);
    return () => window.removeEventListener('notices-read', sync);
  }, []);
  const list = clients && settings ? notices(clients, settings.notify) : [];
  return { list, read, unread: list.filter((n) => !read.includes(n.id)).length, settings, setSettings, ready: Boolean(clients && settings) };
}

export function Notifications() {
  const { list, read, unread, settings, setSettings, ready } = useNotices(null);
  const [error, setError] = useState<string | null>(null);

  function setPref(key: keyof AgentSettings['notify'], on: boolean) {
    if (!settings) return;
    const next = { ...settings, notify: { ...settings.notify, [key]: on } };
    setSettings(next);
    setError(null);
    saveSettings(next).catch((err) => {
      setSettings(settings);
      setError(err instanceof Error ? err.message : 'Could not save. Try again.');
    });
  }

  return (
    <div className="page">
      <header className="page-head row">
        <div>
          <p className="eyebrow">{unread} new</p>
          <h1>Notifications</h1>
        </div>
        <button type="button" className="btn" disabled={unread === 0} onClick={() => markRead(list.map((n) => n.id))}>Mark all as read</button>
      </header>
      {!ready && <p className="muted" role="status">Loading…</p>}
      {ready && (
        <>
          <section className="card pad">
            {list.length === 0 ? (
              <p className="muted">Nothing to tell you about right now.</p>
            ) : (
              <ul className="rows">
                {list.map((n) => (
                  <li key={n.id} className="todo">
                    <div>
                      <span className="strong">{n.title} {!read.includes(n.id) && <span className="chip solid">New</span>}</span>
                      <span>{n.text}</span>
                      <span className="muted small">{new Date(n.at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</span>
                    </div>
                    <Link className="btn" to={n.href} onClick={() => markRead([n.id])}>{n.action}</Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section className="card pad">
            <h2>Tell me about</h2>
            <div className="checks">
              {PREFS.map(([key, label]) => (
                <label key={key} className="check">
                  <input type="checkbox" checked={settings!.notify[key]} onChange={(e) => setPref(key, e.target.checked)} />
                  {label}
                </label>
              ))}
            </div>
            {error && <p className="error" role="alert">{error}</p>}
            <p className="muted small">Notifications show here and on the bell while you are signed in. Nothing is sent by email or text.</p>
          </section>
        </>
      )}
    </div>
  );
}
