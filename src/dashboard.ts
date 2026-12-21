// Works out what the dashboard shows from the agent's saved clients.
import type { ClientRecord } from '../shared/types.ts';
import { isOpen } from './applications.ts';
import { clientName, money } from './form.ts';

const DAY = 24 * 60 * 60 * 1000;

export interface Todo {
  clientId: string;
  name: string;
  what: string;
  action: string;
  /** Where the button goes. Defaults to the client's intake. */
  href?: string;
  at: string;
}

export interface Activity {
  clientId: string;
  text: string;
  at: string;
}

export interface Summary {
  clients: number;
  quotedThisWeek: number;
  formsWaiting: number;
  drafts: number;
  applicationsOpen: number;
  policiesPlaced: number;
  todos: Todo[];
  activity: Activity[];
}

export function summarize(clients: ClientRecord[], now = new Date()): Summary {
  const weekAgo = now.getTime() - 7 * DAY;
  const todos: Todo[] = [];
  const activity: Activity[] = [];
  let quotedThisWeek = 0;
  let formsWaiting = 0;
  let drafts = 0;
  let applicationsOpen = 0;
  let policiesPlaced = 0;

  for (const c of clients) {
    const name = clientName(c.data);
    if (c.lastQuote) {
      if (Date.parse(c.lastQuote.at) >= weekAgo) quotedThisWeek += 1;
      const from = c.lastQuote.lowestMonthly !== null ? `, from ${money(c.lastQuote.lowestMonthly)} a month` : '';
      const plans = `${c.lastQuote.eligible} plan${c.lastQuote.eligible === 1 ? '' : 's'} likely eligible`;
      activity.push({ clientId: c.id, text: `${name} quoted: ${plans}${from}`, at: c.lastQuote.at });
    } else if (c.intake) {
      formsWaiting += 1;
      todos.push({ clientId: c.id, name, what: `Filled in "${c.intake.formName}". Not quoted yet.`, action: 'Review and quote', at: c.intake.at });
    } else {
      drafts += 1;
      todos.push({ clientId: c.id, name, what: 'Intake started but not finished.', action: 'Finish intake', at: c.updatedAt });
    }
    for (const a of c.applications ?? []) {
      const plan = `${a.carrier} ${a.plan}`;
      if (isOpen(a)) applicationsOpen += 1;
      if (a.status === 'placed') {
        policiesPlaced += 1;
        activity.push({ clientId: c.id, text: `${name}: policy placed with ${plan}`, at: a.updatedAt });
      } else {
        activity.push({ clientId: c.id, text: `${name}: application started with ${plan}`, at: a.startedAt });
      }
      // An application left at "started" for two days probably needs its status updated.
      if (a.status === 'started' && Date.parse(a.startedAt) <= now.getTime() - 2 * DAY) {
        todos.push({ clientId: c.id, name, what: `Application with ${plan} is still marked as started.`, action: 'Update status', href: `/clients/${c.id}`, at: a.startedAt });
      }
    }
    if (c.intake) activity.push({ clientId: c.id, text: `${name} sent in "${c.intake.formName}"`, at: c.intake.at });
    else activity.push({ clientId: c.id, text: `${name} added`, at: c.createdAt });
  }

  // Forms from clients come first: someone is waiting on the agent. Oldest first within each group.
  todos.sort((a, b) => Number(b.action === 'Review and quote') - Number(a.action === 'Review and quote') || a.at.localeCompare(b.at));
  activity.sort((a, b) => b.at.localeCompare(a.at));

  return { clients: clients.length, quotedThisWeek, formsWaiting, drafts, applicationsOpen, policiesPlaced, todos: todos.slice(0, 8), activity: activity.slice(0, 6) };
}

export function greeting(now = new Date()): string {
  const hour = now.getHours();
  return hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
}

/** "Today", "Yesterday", "3 days ago", then a date. */
export function ago(iso: string, now = new Date()): string {
  const startOf = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((startOf(now) - startOf(new Date(iso))) / DAY);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 7) return `${days} days ago`;
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}
