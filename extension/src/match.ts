// Decides which client detail a form field is asking for and what to put in it.
// Pure functions only, so they can be tested without a browser.
import type { Handoff } from '../../shared/types.ts';

export type Key =
  | 'firstName' | 'lastName' | 'fullName'
  | 'dob' | 'dobMonth' | 'dobDay' | 'dobYear' | 'age'
  | 'sex' | 'state' | 'tobacco'
  | 'heightFeet' | 'heightInches' | 'heightTotal' | 'weight' | 'coverage' | 'product';

export const KEY_LABEL: Record<Key, string> = {
  firstName: 'First name', lastName: 'Last name', fullName: 'Name',
  dob: 'Date of birth', dobMonth: 'Birth month', dobDay: 'Birth day', dobYear: 'Birth year', age: 'Age',
  sex: 'Sex', state: 'State', tobacco: 'Tobacco',
  heightFeet: 'Height (feet)', heightInches: 'Height (inches)', heightTotal: 'Height', weight: 'Weight',
  coverage: 'Coverage amount', product: 'Product',
};

export interface FieldInfo {
  /** Everything that names the field: label, legend, name, id, placeholder. */
  text: string;
  autocomplete?: string;
  /** "date", "text", "number", "select", "radio" and so on. */
  type: string;
}

/** "insuredFirstName", "insured_first-name" and "Insured First Name:" all become "insured first name". */
export function norm(text: string): string {
  return text
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[^A-Za-z0-9']+/g, ' ')
    .trim()
    .toLowerCase();
}

// We only know the insured person. Anything about someone else is left alone.
const OTHER_PERSON = /\b(beneficiar\w*|owner|payor|payer|spouse|agent|producer|physician|doctor|employer|contingent|witness|child\w*|parent|guardian|trustee|user|login|company|business|bank)\b/;

const RULES: [Key, RegExp, RegExp?][] = [
  ['firstName', /\b(first name|fname|given name|first)\b/, /\b(middle|maiden)\b/],
  ['lastName', /\b(last name|lname|surname|family name|last)\b/, /\b(treatment|visit|used|dose|maiden)\b/],
  ['dobMonth', /\b(birth|dob)\b.*\b(month|mm|mo)\b|\b(month|mm)\b.*\b(birth|dob)\b/],
  ['dobDay', /\b(birth|dob)\b.*\b(day|dd)\b|\b(day|dd)\b.*\b(birth|dob)\b/],
  ['dobYear', /\b(birth|dob)\b.*\b(year|yyyy|yr)\b|\b(year|yyyy)\b.*\b(birth|dob)\b/],
  ['dob', /\b(date of birth|birth ?date|dob|birthday|born)\b/],
  ['age', /\bage\b/, /\b(diagnos\w*|onset|coverage|percent\w*)\b/],
  ['sex', /\b(gender|sex)\b/],
  ['tobacco', /\b(tobacco|nicotine|smok\w*)\b/],
  ['heightFeet', /\bheight\b.*\b(ft|feet|foot)\b|\b(feet|ft)\b/],
  ['heightInches', /\bheight\b.*\b(in|inch|inches)\b|\b(inches|inch)\b/],
  ['heightTotal', /\bheight\b/],
  ['weight', /\b(weight|lbs|pounds)\b/],
  ['coverage', /\b(face amount|face value|coverage amount|benefit amount|death benefit|amount of insurance|amount of coverage|insurance amount|(desired|requested) (coverage|insurance|amount|benefit)|(coverage|insurance) (desired|requested|applied for)|how much (coverage|insurance)|face)\b/,
    /\b(existing|replac\w*|other|current|currently|in force|pending|type|rider|accidental|child\w*|policy provide)\b/],
  ['product', /^(select (a |your )?)?(product|plan)( name)?( product| plan)?$/],
  ['state', /\bstate\b/, /\b(birth|born|licen\w*|issued|drivers?|united)\b/],
  ['fullName', /\b(full name|insured name|applicant name|name of (proposed )?insured)\b|^(proposed )?(insured|applicant)? ?name$/, /\b(middle|maiden|plan|product)\b/],
];

const AUTOCOMPLETE: Record<string, Key> = {
  'given-name': 'firstName', 'family-name': 'lastName', name: 'fullName', bday: 'dob',
  'bday-month': 'dobMonth', 'bday-day': 'dobDay', 'bday-year': 'dobYear', sex: 'sex', 'address-level1': 'state',
};

export function matchKey(info: FieldInfo): Key | null {
  if (['password', 'hidden', 'file', 'email', 'tel', 'checkbox', 'submit', 'button'].includes(info.type)) return null;
  const text = norm(info.text);
  if (OTHER_PERSON.test(text)) return null;
  const auto = AUTOCOMPLETE[(info.autocomplete ?? '').toLowerCase().split(' ').pop() ?? ''];
  if (auto) return auto;
  // "Date of birth (MM/DD/YYYY)" is one whole-date box, not a month box.
  const dateParts = ['mm', 'dd', 'yyyy'].filter((part) => new RegExp(`\\b${part}\\b`).test(text)).length;
  if (dateParts >= 2 && /\b(birth|dob|born)\b/.test(text)) return 'dob';
  for (const [key, wanted, unwanted] of RULES) {
    if (wanted.test(text) && !unwanted?.test(text)) return key;
  }
  return null;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const STATE_NAMES: Record<string, string> = {
  AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado', CT: 'Connecticut',
  DE: 'Delaware', DC: 'District of Columbia', FL: 'Florida', GA: 'Georgia', HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois',
  IN: 'Indiana', IA: 'Iowa', KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland',
  MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri', MT: 'Montana',
  NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey', NM: 'New Mexico', NY: 'New York',
  NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania',
  RI: 'Rhode Island', SC: 'South Carolina', SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah',
  VT: 'Vermont', VA: 'Virginia', WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming',
};

/** How long ago tobacco was last used, in months: at least the first number, at most the second. */
function lastTobacco(c: Handoff): [number, number] | null {
  if (c.tobacco) return [0, 12];
  const last = c.details?.lastTobacco;
  return last === '24' ? [12, 24] : last === '36' ? [24, 36] : last === 'over' ? [36, Infinity] : null;
}

/** Whether the client used tobacco within the period the question asks about, or null when we cannot tell. */
export function usedTobacco(c: Handoff, periods: number[], text: string): boolean | null {
  const months = /\b(ever|never)\b/.test(norm(text)) ? Infinity : periods.length ? Math.max(...periods) : 12;
  if (!c.tobacco && (months <= 12 || c.details?.lastTobacco === 'never')) return false;
  const last = lastTobacco(c);
  return !last ? null : last[1] <= months ? true : last[0] >= months ? false : null;
}
export const tobaccoFits = (c: Handoff, periods: number[], text: string) => usedTobacco(c, periods, text) !== null;

/** "13-24 months", "Over 36 months" or "I have never used" as a stretch of time. */
export function timeChoice(text: string): [number, number] | null {
  const t = norm(text);
  if (/\b(never|none)\b/.test(t)) return [Infinity, Infinity];
  const n = [...t.matchAll(/\b(\d+)\b/g)].map((x) => Number(x[1]) * (/\byears?\b/.test(t) ? 12 : 1));
  if (!n.length || !/\b(months?|years?)\b/.test(t)) return null;
  if (n.length === 2) return [n[0] % 12 === 1 ? n[0] - 1 : n[0], n[1]];
  return /\b(over|more than|greater|longer)\b/.test(t) ? [n[0], Infinity] : /\b(within|past|last|less than|under|up to)\b/.test(t) ? [0, n[0]] : null;
}

export function ageOn(dob: string, today = new Date()): number {
  const [y, m, d] = dob.split('-').map(Number);
  const hadBirthday = today.getMonth() + 1 > m || (today.getMonth() + 1 === m && today.getDate() >= d);
  return today.getFullYear() - y - (hadBirthday ? 0 : 1);
}

/** Quick quotes have no height or weight, and quotes by age have no date of birth. */
export function has(key: Key, c: Handoff): boolean {
  if (key.startsWith('dob')) return c.dob !== '';
  if (key.startsWith('height')) return c.heightIn > 0;
  if (key === 'weight') return c.weightLb > 0;
  if (key === 'coverage') return c.coverage > 0;
  return true;
}

const ageOf = (c: Handoff, today: Date) => (c.dob ? ageOn(c.dob, today) : (c.age ?? 0));

/** What to type into a text box, or null to leave it alone. */
export function textValue(key: Key, c: Handoff, info: FieldInfo, today = new Date()): string | null {
  if (!has(key, c)) return null;
  const [y, m, d] = c.dob.split('-');
  const feet = Math.floor(c.heightIn / 12);
  const inches = c.heightIn % 12;
  switch (key) {
    case 'firstName': return c.firstName || null;
    case 'lastName': return c.lastName || null;
    case 'fullName': return `${c.firstName} ${c.lastName}`.trim() || null;
    case 'dob': return info.type === 'date' || /yyyy mm dd/.test(norm(info.text)) ? c.dob : `${m}/${d}/${y}`;
    case 'dobMonth': return m;
    case 'dobDay': return d;
    case 'dobYear': return y;
    case 'age': return String(ageOf(c, today));
    case 'sex': return c.sex === 'M' ? 'Male' : 'Female';
    case 'state': return c.state;
    case 'heightFeet': return String(feet);
    case 'heightInches': return String(inches);
    // A single height box is ambiguous (inches? 5'10"?), so only fill it when it clearly asks for inches.
    case 'heightTotal': return /\b(in|inch|inches)\b/.test(norm(info.text)) ? String(c.heightIn) : null;
    case 'weight': return String(c.weightLb);
    case 'coverage': return String(c.coverage);
    case 'tobacco': return null;
    case 'product': return null;
  }
}

/** The ways a dropdown or radio option might spell the client's answer, most exact first. */
export function candidates(key: Key, c: Handoff, today = new Date()): string[] {
  if (!has(key, c)) return [];
  const [y, m, d] = c.dob.split('-');
  const feet = Math.floor(c.heightIn / 12);
  const inches = c.heightIn % 12;
  const month = MONTHS[Number(m) - 1] ?? '';
  const amount = c.coverage.toLocaleString('en-US');
  switch (key) {
    case 'sex': return c.sex === 'M' ? ['m', 'male', 'man'] : ['f', 'female', 'woman'];
    case 'state': return [c.state, STATE_NAMES[c.state] ?? c.state];
    case 'tobacco':
      return c.tobacco
        ? ['yes', 'y', 'true', 'tobacco', 'smoker', 'tobacco user']
        : ['no', 'n', 'false', 'non tobacco', 'nontobacco', 'non smoker', 'nonsmoker', 'none', 'never'];
    case 'dobMonth': return [m, String(Number(m)), month, month.slice(0, 3)];
    case 'dobDay': return [d, String(Number(d))];
    case 'dobYear': return [y];
    case 'age': return [String(ageOf(c, today))];
    case 'heightFeet': return [String(feet), `${feet}'`, `${feet} ft`, `${feet} feet`];
    case 'heightInches': return [String(inches), `${inches}"`, `${inches} in`, `${inches} inches`];
    case 'heightTotal': return [`${feet}'${inches}"`, `${feet}' ${inches}"`, `${feet} ft ${inches} in`, `${feet}'${inches}`, `${feet}-${inches}`];
    case 'weight': return [String(c.weightLb)];
    case 'coverage': return [String(c.coverage), amount, `$${amount}`, `$${amount}.00`];
    default: return [];
  }
}

const loose = (s: string) => s.replace(/[^a-z0-9'"$,.]+/gi, ' ').trim().toLowerCase();

/**
 * The carrier's own list may word the plan differently ("Express Select" against "Final Expense Express Select"),
 * so a product matches when one name contains the other, and only when exactly one option does.
 */
function pickProduct(c: Handoff, options: { value: string; text: string }[]): number {
  const plan = loose(c.plan?.name ?? '');
  if (plan.length < 4) return -1;
  const exact = options.findIndex((o) => loose(o.text) === plan);
  if (exact !== -1) return exact;
  const close = options
    .map((o, i) => ({ i, text: loose(o.text) }))
    .filter((o) => o.text.length >= 4 && (o.text.includes(plan) || plan.includes(o.text)));
  return close.length === 1 ? close[0].i : -1;
}

/** Index of the option that matches, or -1. Only exact matches count: a wrong pick is worse than a blank. */
export function pickOption(key: Key, c: Handoff, options: { value: string; text: string }[], today = new Date()): number {
  if (key === 'product') return pickProduct(c, options);
  if (key === 'tobacco') {
    const times = options.map((o) => timeChoice(o.text));
    if (times.filter((t) => t && t[0] !== Infinity).length >= 2) {
      const last = c.details?.lastTobacco === 'never' && !c.tobacco ? [Infinity, Infinity] : lastTobacco(c);
      const fits = times.flatMap((t, i) => (t && last && t[0] <= last[0] && t[1] >= last[1] && (last[0] === Infinity) === (t[0] === Infinity) ? [i] : []));
      return fits.length === 1 ? fits[0] : -1;
    }
  }
  for (const wanted of candidates(key, c, today).map(loose)) {
    const index = options.findIndex((o) => loose(o.text) === wanted || loose(o.value) === wanted);
    if (index !== -1) return index;
  }
  return -1;
}
