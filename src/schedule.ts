// Works out the calendar, production, reports and notifications from the agent's saved clients.
import type { AgentSettings, Application, AppStatus, ClientRecord, Task } from '../shared/types.ts';
import { isOpen } from './applications.ts';
import { clientName } from './form.ts';

const DAY = 24 * 60 * 60 * 1000;
const pad = (n: number) => String(n).padStart(2, '0');
/** A date as YYYY-MM-DD in the agent's own time zone. */
export const dayKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

export const isOverdue = (task: Pick<Task, 'due' | 'done'>, now = new Date()) => !task.done && new Date(task.due).getTime() < now.getTime();

/** "Today, 2:30 PM", "Tomorrow, 10:00 AM" or "Dec 24, 2:30 PM". */
export function dueLabel(due: string, now = new Date()): string {
  const d = new Date(due);
  const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  const days = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() - new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) / DAY);
  const day =
    days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : days === -1 ? 'Yesterday'
      : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(d.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}) });
  return `${day}, ${time}`;
}

export interface Dated extends Task {
  clientId: string;
  client: string;
}

/** Every client's reminders and appointments in one list, soonest first. */
export function allTasks(clients: ClientRecord[]): Dated[] {
  return clients
    .flatMap((c) => (c.tasks ?? []).map((t) => ({ ...t, clientId: c.id, client: clientName(c.data) || 'Unnamed client' })))
    .sort((a, b) => a.due.localeCompare(b.due));
}

/** The seven days of the week that holds the given day, Monday first. */
export function weekOf(day: Date): Date[] {
  const start = new Date(day.getFullYear(), day.getMonth(), day.getDate());
  start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
  return Array.from({ length: 7 }, (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i));
}

export interface AppRow extends Application {
  clientId: string;
  client: string;
}

export function allApplications(clients: ClientRecord[]): AppRow[] {
  return clients
    .flatMap((c) => (c.applications ?? []).map((a) => ({ ...a, clientId: c.id, client: clientName(c.data) || 'Unnamed client' })))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export interface Production {
  rows: AppRow[];
  open: number;
  submitted: number;
  placed: number;
  /** Monthly premium of placed policies, in cents. */
  placedMonthly: number;
  /** Twelve times the monthly premium of placed policies, in cents. */
  placedAnnual: number;
}

/** Applications started on or after the given day. With no day, all of them. */
export function production(clients: ClientRecord[], since: Date | null = null): Production {
  const rows = allApplications(clients).filter((a) => !since || Date.parse(a.startedAt) >= since.getTime());
  const placed = rows.filter((a) => a.status === 'placed');
  const placedMonthly = placed.reduce((sum, a) => sum + (a.monthly ?? 0), 0);
  return {
    rows,
    open: rows.filter(isOpen).length,
    submitted: rows.filter((a) => a.status === 'submitted' || a.status === 'approved').length,
    placed: placed.length,
    placedMonthly,
    placedAnnual: placedMonthly * 12,
  };
}

const csvCell = (value: string | number | null) => {
  const text = value === null ? '' : String(value);
  // A leading =, +, - or @ would run as a formula when the file is opened in a spreadsheet.
  const safe = /^[=+\-@]/.test(text) ? `'${text}` : text;
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

export function productionCsv(rows: AppRow[]): string {
  const head = ['Client', 'Carrier', 'Plan', 'Coverage', 'Monthly premium', 'Status', 'Policy number', 'Started', 'Updated'];
  const lines = rows.map((a) =>
    [a.client, a.carrier, a.plan, a.coverage, a.monthly === null ? '' : (a.monthly / 100).toFixed(2), a.status, a.policyNumber, a.startedAt.slice(0, 10), a.updatedAt.slice(0, 10)].map(csvCell).join(','),
  );
  return [head.join(','), ...lines].join('\n');
}

export interface Report {
  /** Clients added in the period, and how far each got. */
  funnel: { label: string; count: number }[];
  carriers: { carrier: string; applied: number; placed: number; placedMonthly: number }[];
  conditions: { name: string; count: number }[];
  /** Quoted in the period but with no application yet. */
  stalled: number;
}

const REACHED: Record<AppStatus, number> = { started: 1, withdrawn: 1, declined: 2, submitted: 2, approved: 2, placed: 3 };

export function report(clients: ClientRecord[], since: Date | null = null): Report {
  const inPeriod = clients.filter((c) => !since || Date.parse(c.createdAt) >= since.getTime());
  const reached = (level: number) => inPeriod.filter((c) => (c.applications ?? []).some((a) => REACHED[a.status] >= level)).length;
  const quoted = inPeriod.filter((c) => c.lastQuote || (c.applications ?? []).length > 0);

  const carriers = new Map<string, { carrier: string; applied: number; placed: number; placedMonthly: number }>();
  for (const a of production(clients, since).rows) {
    const row = carriers.get(a.carrier) ?? { carrier: a.carrier, applied: 0, placed: 0, placedMonthly: 0 };
    row.applied += 1;
    if (a.status === 'placed') {
      row.placed += 1;
      row.placedMonthly += a.monthly ?? 0;
    }
    carriers.set(a.carrier, row);
  }
  const conditions = new Map<string, number>();
  for (const c of inPeriod) for (const cond of c.data.conditions) conditions.set(cond.name, (conditions.get(cond.name) ?? 0) + 1);

  return {
    funnel: [
      { label: 'Clients added', count: inPeriod.length },
      { label: 'Quoted', count: quoted.length },
      { label: 'Applications started', count: reached(1) },
      { label: 'Submitted', count: reached(2) },
      { label: 'Placed', count: reached(3) },
    ],
    carriers: [...carriers.values()].sort((a, b) => b.applied - a.applied || a.carrier.localeCompare(b.carrier)),
    conditions: [...conditions.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)).slice(0, 6),
    stalled: quoted.filter((c) => (c.applications ?? []).length === 0).length,
  };
}

export interface Notice {
  /** Stable, so "read" can be remembered between visits. */
  id: string;
  kind: keyof AgentSettings['notify'];
  title: string;
  text: string;
  at: string;
  href: string;
  action: string;
}

/** What the agent should hear about, newest first. Built fresh from the clients each time. */
export function notices(clients: ClientRecord[], notify: AgentSettings['notify'], now = new Date()): Notice[] {
  const out: Notice[] = [];
  const recent = now.getTime() - 30 * DAY;
  for (const c of clients) {
    const name = clientName(c.data) || 'A client';
    if (c.intake && Date.parse(c.intake.at) >= recent) {
      out.push({ id: `form:${c.id}`, kind: 'forms', title: 'Client form filled in', text: `${name} finished "${c.intake.formName}".`, at: c.intake.at, href: `/quote/${c.id}`, action: c.lastQuote ? 'Open quote' : 'Review answers' });
    }
    for (const t of c.tasks ?? []) {
      const due = new Date(t.due).getTime();
      // Due within the next day, or already late.
      if (!t.done && due <= now.getTime() + DAY) {
        out.push({ id: `task:${t.id}`, kind: 'tasks', title: due < now.getTime() ? `${t.kind === 'appointment' ? 'Appointment' : 'Reminder'} overdue` : `${t.kind === 'appointment' ? 'Appointment' : 'Reminder'} due`, text: `${name}: ${t.title}, ${dueLabel(t.due, now)}.`, at: new Date(Math.min(due, now.getTime())).toISOString(), href: '/calendar', action: 'Open calendar' });
      }
    }
    for (const a of c.applications ?? []) {
      const days = Math.floor((now.getTime() - Date.parse(a.startedAt)) / DAY);
      if (a.status === 'started' && days >= 2) {
        out.push({ id: `stale:${a.id}`, kind: 'stale', title: 'Application waiting', text: `${name}'s application with ${a.carrier} has been at Started for ${days} days.`, at: new Date(Date.parse(a.startedAt) + 2 * DAY).toISOString(), href: `/clients/${c.id}`, action: 'Update status' });
      }
      if (a.status === 'placed' && Date.parse(a.updatedAt) >= recent) {
        out.push({ id: `placed:${a.id}`, kind: 'placed', title: 'Policy placed', text: `${name}, ${a.carrier} ${a.plan}.`, at: a.updatedAt, href: `/clients/${c.id}`, action: 'View client' });
      }
    }
  }
  return out.filter((n) => notify[n.kind]).sort((a, b) => b.at.localeCompare(a.at));
}

const READ_KEY = 'notices-read';
/** Which notices the agent has already seen, kept in this browser. */
export function readIds(): string[] {
  try {
    const saved = JSON.parse(localStorage.getItem(READ_KEY) ?? '[]');
    return Array.isArray(saved) ? saved.filter((id) => typeof id === 'string') : [];
  } catch {
    return [];
  }
}
export function markRead(ids: string[]) {
  try {
    localStorage.setItem(READ_KEY, JSON.stringify([...new Set([...readIds(), ...ids])].slice(-500)));
    window.dispatchEvent(new Event('notices-read'));
  } catch {
    // Private browsing: the count simply stays until the page is reloaded.
  }
}
