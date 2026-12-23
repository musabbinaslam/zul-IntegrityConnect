// Checks the client the platform hands over before it is kept.
import { parseDetails } from '../../shared/details.ts';
import type { Handoff, PayMode } from '../../shared/types.ts';

const isText = (v: unknown, max: number) => typeof v === 'string' && v.length <= max;

export function parseHandoff(raw: unknown): Handoff | null {
  if (!raw || typeof raw !== 'object') return null;
  const c = raw as Record<string, unknown>;
  const plan = c.plan as Record<string, unknown> | null;
  // A quote made by age has no date of birth. The age is handed over and the date is left for the agent.
  const hasDob = typeof c.dob === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(c.dob);
  const hasAge = c.dob === '' && Number.isInteger(c.age) && (c.age as number) >= 0 && (c.age as number) <= 120;
  const ok =
    isText(c.firstName, 80) && isText(c.lastName, 80) && (hasDob || hasAge) &&
    typeof c.state === 'string' && /^[A-Z]{2}$/.test(c.state) &&
    (c.sex === 'M' || c.sex === 'F') && typeof c.tobacco === 'boolean' &&
    Number.isFinite(c.heightIn) && Number.isFinite(c.weightLb) && Number.isFinite(c.coverage) &&
    (plan === null || (typeof plan === 'object' && isText(plan.carrier, 200) && isText(plan.name, 200)));
  const details = c.details === undefined ? undefined : parseDetails(c.details);
  if (!ok || details === null) return null;
  const payEvery = (['month', 'quarter', 'semiannual', 'annual'] as PayMode[]).find((mode) => mode === c.payEvery);
  return {
    firstName: c.firstName as string, lastName: c.lastName as string, dob: c.dob as string,
    ...(hasDob ? {} : { age: c.age as number }), state: c.state as string,
    sex: c.sex as 'M' | 'F', tobacco: c.tobacco as boolean, heightIn: c.heightIn as number,
    weightLb: c.weightLb as number, coverage: c.coverage as number,
    plan: plan ? { carrier: plan.carrier as string, name: plan.name as string } : null,
    ...(payEvery ? { payEvery } : {}), ...(details ? { details } : {}),
  };
}

/** Tells one client from another, so answers given for one are never offered for the next. */
export const clientId = (c: Handoff) => JSON.stringify([c.firstName, c.lastName, c.dob, c.age ?? null, c.state, c.sex]);
