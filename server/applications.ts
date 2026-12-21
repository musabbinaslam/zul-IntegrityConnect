// Checks application details sent by the browser, and applies them to a client's list.
import { randomUUID } from 'node:crypto';
import { APP_STATUSES, type Application, type ApplicationChange, type ApplicationInput, type AppStatus } from '../shared/types.ts';

export const MAX_APPLICATIONS = 30;

const text = (value: unknown, max: number): string | null =>
  typeof value === 'string' && value.length <= max ? value.trim() : null;

export function parseApplicationInput(body: unknown): ApplicationInput | string {
  if (!body || typeof body !== 'object') return 'Missing application details.';
  const raw = body as Record<string, unknown>;
  const carrier = text(raw.carrier, 200);
  const plan = text(raw.plan, 200);
  if (!carrier || !plan) return 'The carrier and plan are needed.';
  const monthly = raw.monthly === null || raw.monthly === undefined ? null : raw.monthly;
  if (monthly !== null && !(Number.isInteger(monthly) && (monthly as number) >= 0 && (monthly as number) < 1e8)) return 'The price is not valid.';
  if (!(Number.isFinite(raw.coverage) && (raw.coverage as number) >= 0 && (raw.coverage as number) <= 1e7)) return 'The coverage is not valid.';
  return { carrier, plan, monthly: monthly as number | null, coverage: raw.coverage as number };
}

export function parseApplicationChange(body: unknown): ApplicationChange | string {
  if (!body || typeof body !== 'object') return 'Missing application details.';
  const raw = body as Record<string, unknown>;
  if (!APP_STATUSES.includes(raw.status as AppStatus)) return 'Choose a status.';
  const policyNumber = text(raw.policyNumber, 60);
  const note = text(raw.note, 500);
  if (policyNumber === null) return 'The policy number is too long.';
  if (note === null) return 'The note is too long.';
  return { status: raw.status as AppStatus, policyNumber, note };
}

/**
 * Adds an application. Clicking Apply twice for the same plan does not add a second one
 * while the first is still only started.
 */
export function addApplication(list: Application[], input: ApplicationInput, now = new Date().toISOString()): Application[] | string {
  const open = list.find((a) => a.status === 'started' && a.carrier === input.carrier && a.plan === input.plan);
  if (open) return list.map((a) => (a === open ? { ...a, ...input, updatedAt: now } : a));
  if (list.length >= MAX_APPLICATIONS) return 'This client has the most applications that can be tracked. Remove an old one first.';
  const added: Application = { ...input, id: randomUUID(), status: 'started', policyNumber: '', note: '', startedAt: now, updatedAt: now };
  return [added, ...list];
}

/** Returns null when the application is not on the list. */
export function changeApplication(list: Application[], id: string, change: ApplicationChange, now = new Date().toISOString()): Application[] | null {
  if (!list.some((a) => a.id === id)) return null;
  return list.map((a) => (a.id === id ? { ...a, ...change, updatedAt: now } : a));
}
