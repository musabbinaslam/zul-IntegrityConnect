import type { ClientData, Question, QuoteInput } from '../shared/types.ts';

export interface ConditionDraft {
  categoryId: number;
  name: string;
  /** null while the follow-up questions are loading. */
  questions: Question[] | null;
  answers: Record<number, string>;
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
};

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
    ...data,
    conditions: data.conditions.map((c) => ({
      categoryId: c.categoryId,
      name: c.name,
      questions: null,
      answers: Object.fromEntries(Object.entries(c.answers).map(([id, value]) => [Number(id), value])),
    })),
  };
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

export function validate(d: Draft): Errors {
  const errors: Errors = {};
  const age = ageOn(d.dob);
  if (age === null) errors.dob = 'Enter the date of birth.';
  else if (age < 18 || age > 100) errors.dob = 'Age must be between 18 and 100.';
  if (!d.state) errors.state = 'Choose a state.';
  if (!d.sex) errors.sex = 'Choose one.';
  if (!d.tobacco) errors.tobacco = 'Choose one.';
  const coverage = Number(d.coverage);
  if (!(coverage >= 1000 && coverage <= 100000)) errors.coverage = 'Enter an amount from $1,000 to $100,000.';
  const feet = Number(d.feet);
  const inches = Number(d.inches || 0);
  if (!(feet >= 3 && feet <= 7) || !(inches >= 0 && inches <= 11)) errors.height = 'Enter feet (3 to 7) and inches (0 to 11).';
  const weight = Number(d.weight);
  if (!(weight >= 50 && weight <= 700)) errors.weight = 'Enter a weight in pounds.';
  return errors;
}

export function toInput(d: Draft): QuoteInput {
  return {
    firstName: d.firstName.trim(),
    lastName: d.lastName.trim(),
    dob: d.dob,
    state: d.state,
    sex: d.sex as 'M' | 'F',
    tobacco: d.tobacco === 'yes',
    coverage: Number(d.coverage),
    heightIn: Number(d.feet) * 12 + Number(d.inches || 0),
    weightLb: Number(d.weight),
    conditions: d.conditions.map((c) => {
      const dateQuestion = c.questions?.find((q) => q.tag === 'last_date_of_treatment');
      const lastTreatmentDate = dateQuestion ? c.answers[dateQuestion.id] : undefined;
      return {
        categoryId: c.categoryId,
        name: c.name,
        ...(lastTreatmentDate ? { lastTreatmentDate } : {}),
        answers: Object.entries(c.answers).map(([id, value]) => ({ questionId: Number(id), value })),
      };
    }),
  };
}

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
