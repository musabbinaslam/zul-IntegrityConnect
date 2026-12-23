import type { AnswerValue, ClientData, Product, Question, QuoteInput, RateClass } from '../shared/types.ts';
import { emptyDetails, type ClientDetails } from '../shared/details.ts';
import { emptyEntry, groupOf, type HealthHistory } from '../shared/health.ts';

export interface ConditionDraft {
  categoryId: number;
  name: string;
  /** null while the follow-up questions are loading. */
  questions: Question[] | null;
  answers: Record<number, AnswerValue>;
}

/** What the agent has typed so far. Kept as text so half-filled fields are allowed. */
export interface Draft {
  firstName: string;
  lastName: string;
  dob: string;
  state: string;
  sex: 'M' | 'F' | '';
  tobacco: 'yes' | 'no' | '';
  coverage: string;
  feet: string;
  inches: string;
  weight: string;
  conditions: ConditionDraft[];
  product: Product;
  termYears: string;
  /** Whether the agent typed a date of birth or just an age. */
  ageMode: 'dob' | 'age';
  age: string;
  /** Whether the agent picked a state or typed a ZIP code. */
  placeMode: 'state' | 'zip';
  zip: string;
  quoteBy: 'coverage' | 'premium';
  premium: string;
  /** Empty means any. */
  coverageType: string;
  rateClass: string;
  billing: string;
  medications: string[];
  /** What the carrier's application asks beyond the quote. */
  details: ClientDetails;
}

export const emptyDraft: Draft = {
  firstName: '',
  lastName: '',
  dob: '',
  state: '',
  sex: '',
  tobacco: '',
  coverage: '15000',
  feet: '',
  inches: '',
  weight: '',
  conditions: [],
  product: 'fex',
  termYears: '20',
  ageMode: 'dob',
  age: '',
  placeMode: 'state',
  zip: '',
  quoteBy: 'coverage',
  premium: '',
  coverageType: '',
  rateClass: '',
  billing: '',
  medications: [],
  details: emptyDetails,
};

export const PRODUCTS: [Product, string][] = [
  ['fex', 'Final expense'],
  ['term', 'Simplified issue term'],
  ['siul', 'Simplified issue IUL'],
];
export const COVERAGE_PRESETS: Record<Product, string[]> = {
  fex: ['5000', '10000', '15000', '20000', '25000'],
  term: ['50000', '100000', '250000', '500000'],
  siul: ['25000', '50000', '100000', '250000'],
};
const MAX_COVERAGE: Record<Product, number> = { fex: 100000, term: 2000000, siul: 2000000 };

/** What gets stored: the draft without the loaded question lists. */
export function toClientData(d: Draft): ClientData {
  return {
    ...d,
    firstName: d.firstName.trim(),
    lastName: d.lastName.trim(),
    conditions: d.conditions.map((c) => ({
      categoryId: c.categoryId,
      name: c.name,
      answers: Object.fromEntries(Object.entries(c.answers).map(([id, value]) => [String(id), value])),
    })),
  };
}

/** Back from storage: questions are loaded again when the form opens. */
export function fromClientData(data: ClientData): Draft {
  return {
    ...emptyDraft,
    ...data,
    details: { ...emptyDetails, ...data.details },
    conditions: data.conditions.map((c) => ({
      categoryId: c.categoryId,
      name: c.name,
      questions: null,
      answers: Object.fromEntries(Object.entries(c.answers).map(([id, value]) => [Number(id), value])),
    })),
  };
}

/**
 * The health history with what was already said in the health section filled in,
 * so a condition added for the quote counts as a yes and is not asked twice.
 */
export function healthHistory(d: Draft): HealthHistory {
  const history = { ...d.details.health };
  for (const c of d.conditions) {
    const group = groupOf(c.name);
    if (!group) continue;
    const before = { ...emptyEntry, ...history[group] };
    const asked = c.questions?.find((q) => q.tag === 'last_date_of_treatment');
    const last = asked ? c.answers[asked.id] : undefined;
    const names = before.what.split(', ').filter(Boolean);
    history[group] = {
      ...before,
      had: 'yes',
      what: names.some((n) => n.toLowerCase() === c.name.toLowerCase()) ? before.what : [...names, c.name].join(', ').slice(0, 300),
      treated: before.treated || (typeof last === 'string' ? last.slice(0, 7) : ''),
    };
  }
  return history;
}

export const clientName = (d: { firstName: string; lastName: string }) => `${d.firstName} ${d.lastName}`.trim();

export type Errors = Partial<Record<'dob' | 'state' | 'sex' | 'tobacco' | 'coverage' | 'height' | 'weight', string>>;

export function ageOn(dob: string, today = new Date()): number | null {
  const born = new Date(`${dob}T00:00:00`);
  if (!dob || Number.isNaN(born.getTime())) return null;
  let age = today.getFullYear() - born.getFullYear();
  const hadBirthday =
    today.getMonth() > born.getMonth() || (today.getMonth() === born.getMonth() && today.getDate() >= born.getDate());
  if (!hadBirthday) age -= 1;
  return age;
}

/** The age the quote uses: typed directly, or worked out from the date of birth. */
export const draftAge = (d: Draft): number | null =>
  d.ageMode === 'age' ? (/^\d{1,3}$/.test(d.age) ? Number(d.age) : null) : ageOn(d.dob);

/** With quick set, only what a price needs is checked: no height, weight or health. */
export function validate(d: Draft, quick = false): Errors {
  const errors: Errors = {};
  const age = draftAge(d);
  if (age === null) errors.dob = d.ageMode === 'age' ? 'Enter the age.' : 'Enter the date of birth.';
  else if (age < 18 || age > 100) errors.dob = 'Age must be between 18 and 100.';
  if (!d.state) errors.state = d.placeMode === 'zip' ? 'Enter a 5-digit ZIP code we can find.' : 'Choose a state.';
  if (!d.sex) errors.sex = 'Choose one.';
  if (!d.tobacco) errors.tobacco = 'Choose one.';
  if (d.quoteBy === 'premium') {
    const premium = Number(d.premium);
    if (!(premium >= 5 && premium <= 5000)) errors.coverage = 'Enter a monthly amount from $5 to $5,000.';
  } else {
    const coverage = Number(d.coverage);
    const max = MAX_COVERAGE[d.product];
    if (!(coverage >= 1000 && coverage <= max)) errors.coverage = `Enter an amount from $1,000 to $${max.toLocaleString('en-US')}.`;
  }
  if (quick) return errors;
  const feet = Number(d.feet);
  const inches = Number(d.inches || 0);
  if (!(feet >= 3 && feet <= 7) || !(inches >= 0 && inches <= 11)) errors.height = 'Enter feet (3 to 7) and inches (0 to 11).';
  const weight = Number(d.weight);
  if (!(weight >= 50 && weight <= 700)) errors.weight = 'Enter a weight in pounds.';
  return errors;
}

export function toInput(d: Draft, quick = false): QuoteInput {
  const byAge = d.ageMode === 'age';
  return {
    firstName: d.firstName.trim(),
    lastName: d.lastName.trim(),
    dob: byAge ? '' : d.dob,
    ...(byAge ? { age: Number(d.age) } : {}),
    state: d.state,
    sex: d.sex as 'M' | 'F',
    tobacco: d.tobacco === 'yes',
    coverage: d.quoteBy === 'premium' ? 0 : Number(d.coverage),
    ...(d.quoteBy === 'premium' ? { premium: Number(d.premium) } : {}),
    product: d.product,
    ...(d.product === 'term' && d.termYears ? { termYears: Number(d.termYears) } : {}),
    ...(d.product === 'fex' && d.coverageType ? { coverageTypes: [d.coverageType] } : {}),
    ...(d.rateClass ? { rateClasses: [d.rateClass as RateClass] } : {}),
    ...(d.billing ? { billing: d.billing } : {}),
    ...(quick
      ? { quick: true, conditions: [] }
      : {
          heightIn: Number(d.feet) * 12 + Number(d.inches || 0),
          weightLb: Number(d.weight),
          conditions: d.conditions.map((c) => {
            const dateQuestion = c.questions?.find((q) => q.tag === 'last_date_of_treatment');
            const date = dateQuestion ? c.answers[dateQuestion.id] : undefined;
            const lastTreatmentDate = typeof date === 'string' ? date : undefined;
            return {
              categoryId: c.categoryId,
              name: c.name,
              ...(lastTreatmentDate ? { lastTreatmentDate } : {}),
              answers: Object.entries(c.answers).map(([id, value]) => ({ questionId: Number(id), value })),
            };
          }),
        }),
  };
}

/** "$15,000 coverage" or "$75.00 a month", whichever the quote is built on. */
export const quoteTarget = (d: Draft): string =>
  d.quoteBy === 'premium'
    ? Number(d.premium) > 0 ? `${money(Number(d.premium) * 100)} a month` : 'Not entered'
    : Number(d.coverage) > 0 ? `$${Number(d.coverage).toLocaleString('en-US')}` : 'Not entered';

export const money = (cents: number) =>
  (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' });

export const STATES: [string, string][] = [
  ['AL', 'Alabama'], ['AK', 'Alaska'], ['AZ', 'Arizona'], ['AR', 'Arkansas'], ['CA', 'California'],
  ['CO', 'Colorado'], ['CT', 'Connecticut'], ['DE', 'Delaware'], ['DC', 'District of Columbia'], ['FL', 'Florida'],
  ['GA', 'Georgia'], ['HI', 'Hawaii'], ['ID', 'Idaho'], ['IL', 'Illinois'], ['IN', 'Indiana'], ['IA', 'Iowa'],
  ['KS', 'Kansas'], ['KY', 'Kentucky'], ['LA', 'Louisiana'], ['ME', 'Maine'], ['MD', 'Maryland'],
  ['MA', 'Massachusetts'], ['MI', 'Michigan'], ['MN', 'Minnesota'], ['MS', 'Mississippi'], ['MO', 'Missouri'],
  ['MT', 'Montana'], ['NE', 'Nebraska'], ['NV', 'Nevada'], ['NH', 'New Hampshire'], ['NJ', 'New Jersey'],
  ['NM', 'New Mexico'], ['NY', 'New York'], ['NC', 'North Carolina'], ['ND', 'North Dakota'], ['OH', 'Ohio'],
  ['OK', 'Oklahoma'], ['OR', 'Oregon'], ['PA', 'Pennsylvania'], ['RI', 'Rhode Island'], ['SC', 'South Carolina'],
  ['SD', 'South Dakota'], ['TN', 'Tennessee'], ['TX', 'Texas'], ['UT', 'Utah'], ['VT', 'Vermont'],
  ['VA', 'Virginia'], ['WA', 'Washington'], ['WV', 'West Virginia'], ['WI', 'Wisconsin'], ['WY', 'Wyoming'],
];
