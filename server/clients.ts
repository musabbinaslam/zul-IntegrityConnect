// Checks a client sent by the browser before it is stored. Unknown fields are dropped.
import { parseDetails } from '../shared/details.ts';
import type { AnswerValue, ClientBody, ClientData, LastQuote, SavedCondition } from '../shared/types.ts';

const text = (value: unknown, max: number): string | null =>
  typeof value === 'string' && value.length <= max ? value : null;

function oneOf<T extends string>(value: unknown, allowed: readonly T[]): T | null {
  return allowed.includes(value as T) ? (value as T) : null;
}

export function parseConditions(value: unknown): SavedCondition[] | null {
  if (!Array.isArray(value) || value.length > 30) return null;
  const out: SavedCondition[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object') return null;
    const { categoryId, name, answers } = item as Record<string, unknown>;
    if (!Number.isInteger(categoryId) || (categoryId as number) <= 0) return null;
    const cleanName = text(name, 200);
    if (cleanName === null || !answers || typeof answers !== 'object' || Array.isArray(answers)) return null;
    const entries = Object.entries(answers as Record<string, unknown>);
    if (entries.length > 60) return null;
    const cleanAnswers: Record<string, AnswerValue> = {};
    for (const [key, answer] of entries) {
      // A "check any that apply" question is answered with a list.
      const cleanAnswer = Array.isArray(answer)
        ? answer.length <= 40 && answer.every((a) => text(a, 200) !== null) ? (answer as string[]) : null
        : text(answer, 200);
      if (!/^\d{1,9}$/.test(key) || cleanAnswer === null) return null;
      cleanAnswers[key] = cleanAnswer;
    }
    out.push({ categoryId: categoryId as number, name: cleanName, answers: cleanAnswers });
  }
  return out;
}

function parseLastQuote(value: unknown): LastQuote | null | undefined {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'object') return undefined;
  const { at, eligible, lowestMonthly, lowestPlan } = value as Record<string, unknown>;
  const cleanAt = text(at, 40);
  if (cleanAt === null || Number.isNaN(Date.parse(cleanAt))) return undefined;
  if (!Number.isInteger(eligible) || (eligible as number) < 0) return undefined;
  if (lowestMonthly !== null && !(Number.isFinite(lowestMonthly) && (lowestMonthly as number) >= 0)) return undefined;
  const cleanPlan = lowestPlan === null ? null : text(lowestPlan, 200);
  if (lowestPlan !== null && cleanPlan === null) return undefined;
  return { at: cleanAt, eligible: eligible as number, lowestMonthly: lowestMonthly as number | null, lowestPlan: cleanPlan };
}

/** Returns the cleaned client, or a message saying what is wrong. */
export function parseClientBody(body: unknown): ClientBody | string {
  if (!body || typeof body !== 'object') return 'Missing client details.';
  const raw = (body as Record<string, unknown>).data;
  if (!raw || typeof raw !== 'object') return 'Missing client details.';
  const d = raw as Record<string, unknown>;

  const strings = {
    firstName: text(d.firstName, 80),
    lastName: text(d.lastName, 80),
    dob: text(d.dob, 10),
    state: text(d.state, 2),
    coverage: text(d.coverage, 10),
    feet: text(d.feet, 2),
    inches: text(d.inches, 2),
    weight: text(d.weight, 4),
  };
  for (const [key, value] of Object.entries(strings)) {
    if (value === null) return `The ${key} value is not valid.`;
  }
  const sex = oneOf(d.sex, ['M', 'F', ''] as const);
  const tobacco = oneOf(d.tobacco, ['yes', 'no', ''] as const);
  const conditions = parseConditions(d.conditions);
  if (sex === null || tobacco === null) return 'The sex or tobacco answer is not valid.';
  if (conditions === null) return 'The health conditions are not valid.';
  if (!`${strings.firstName}${strings.lastName}`.trim()) return 'Enter a first or last name to save this client.';

  const lastQuote = parseLastQuote((body as Record<string, unknown>).lastQuote);
  if (lastQuote === undefined) return 'The quote summary is not valid.';

  // Newer answers. A client saved before these existed simply does not have them.
  const more: Partial<ClientData> = {};
  const optional = { termYears: 2, age: 3, zip: 5, premium: 8, coverageType: 20, rateClass: 20, billing: 30 } as const;
  for (const [key, max] of Object.entries(optional) as [keyof typeof optional, number][]) {
    if (d[key] === undefined) continue;
    const value = text(d[key], max);
    if (value === null) return `The ${key} value is not valid.`;
    more[key] = value;
  }
  const choices = { product: ['fex', 'term', 'siul'], ageMode: ['dob', 'age'], placeMode: ['state', 'zip'], quoteBy: ['coverage', 'premium'] } as const;
  for (const [key, allowed] of Object.entries(choices) as [keyof typeof choices, readonly string[]][]) {
    if (d[key] === undefined) continue;
    if (!allowed.includes(d[key] as string)) return `The ${key} value is not valid.`;
    (more as Record<string, unknown>)[key] = d[key];
  }
  if (d.medications !== undefined) {
    if (!Array.isArray(d.medications) || d.medications.length > 30 || d.medications.some((m) => !text(m, 200))) return 'The medications are not valid.';
    more.medications = d.medications as string[];
  }

  if (d.details !== undefined) {
    const details = parseDetails(d.details);
    if (!details) return 'The application details are not valid.';
    more.details = details;
  }

  const data = { ...strings, sex, tobacco, conditions, ...more } as ClientData;
  data.firstName = data.firstName.trim();
  data.lastName = data.lastName.trim();
  return { data, lastQuote };
}
