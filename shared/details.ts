// What a carrier's application asks beyond the quote: contact, beneficiaries, owner, existing insurance, payment, health history.
// Holds the shape, the checks, and how each answer is worked out for a question on a carrier page.
import { STATE_NAMES, norm } from '../extension/src/match.ts';
import { EVENTS, HEALTH_GROUPS, LIFE_GROUPS, lifeAnswer, type HealthEntry, type HealthGroup } from './health.ts';
import { isElsewhere, plain, type Topic } from './questions.ts';
import type { Handoff, PayMode } from './types.ts';

export type YesNo = 'yes' | 'no' | '';
export interface Person {
  first: string;
  last: string;
  relation: string;
  dob: string; // YYYY-MM-DD
  share: string; // percent, beneficiaries only
  phone: string;
  address: string;
}
export interface HeldPolicy {
  company: string;
  amount: string;
  number: string;
  issued: string; // year
  kind: 'personal' | 'business' | 'group' | '';
  status: 'existing' | 'pending' | '';
  /** The new policy takes this one's place. */
  replacing: YesNo;
}
/** A policy on the client's life that someone else owns. */
export interface UnownedPolicy {
  company: string;
  owner: string;
  amount: string;
}
export interface ClientDetails {
  middleName: string;
  suffix: string;
  email: string;
  phone: string;
  street: string;
  unit: string;
  city: string;
  zip: string;
  /** Two-letter state code, or "other" with birthCountry. */
  birthState: string;
  birthCountry: string;
  citizenship: 'citizen' | 'resident' | 'neither' | '';
  beneficiaries: Person[];
  backups: Person[];
  /** The insured owns the policy. */
  ownerSame: YesNo;
  owner: Person;
  existing: YesNo;
  pending: YesNo;
  notOwned: YesNo;
  replace: YesNo;
  policies: HeldPolicy[];
  unowned: UnownedPolicy[];
  /** Day of the month, 1 to 28. */
  payDay: string;
  riders: string[];
  occupation: string;
  /** Works in cannabis, a casino, virtual currency or metals, or foreign energy or arms. */
  riskyWork: YesNo;
  /** When tobacco was last used, for clients who have not in the last 12 months. */
  lastTobacco: '24' | '36' | 'over' | 'never' | '';
  health: Partial<Record<HealthGroup, HealthEntry>>;
}

export const RELATIONS = ['Spouse', 'Child', 'Parent', 'Sibling', 'Grandchild', 'Grandparent', 'Domestic partner', 'Friend', 'Estate', 'Trust', 'Other'];
export const RIDERS = ['Accidental death', 'Child or grandchild cover', 'Waiver of premium', 'Early payout for serious illness'];
export const MAX_PEOPLE = 4;
export const emptyPerson: Person = { first: '', last: '', relation: '', dob: '', share: '', phone: '', address: '' };
export const emptyPolicy: HeldPolicy = { company: '', amount: '', number: '', issued: '', kind: '', status: '', replacing: '' };
export const emptyUnowned: UnownedPolicy = { company: '', owner: '', amount: '' };
export const emptyDetails: ClientDetails = {
  middleName: '', suffix: '', email: '', phone: '', street: '', unit: '', city: '', zip: '', birthState: '', birthCountry: '', citizenship: '',
  beneficiaries: [emptyPerson], backups: [], ownerSame: '', owner: emptyPerson,
  existing: '', pending: '', notOwned: '', replace: '', policies: [], unowned: [], payDay: '', riders: [],
  occupation: '', riskyWork: '', lastTobacco: '', health: {},
};

// ---- Checks. Used by the server before saving and by the extension before keeping a client. ----

const LIMITS = { middleName: 80, suffix: 10, unit: 20, occupation: 80, email: 200, phone: 30, street: 200, city: 80, zip: 10, birthCountry: 80 } as const;
const PERSON = { first: 80, last: 80, relation: 40, dob: 10, share: 6, phone: 30, address: 250 } as const;
const POLICY = { company: 120, amount: 12, number: 40, issued: 10 } as const;
const UNOWNED = { company: 120, owner: 120, amount: 12 } as const;

function strings<T extends Record<string, number>>(raw: unknown, limits: T): Record<keyof T, string> | null {
  const from = (raw ?? {}) as Record<string, unknown>;
  const out = {} as Record<keyof T, string>;
  for (const [key, max] of Object.entries(limits)) {
    const value = from[key] ?? '';
    if (typeof value !== 'string' || value.length > max) return null;
    (out as Record<string, string>)[key] = value.trim();
  }
  return out;
}

function listOf<T>(raw: unknown, read: (item: unknown) => T | null): T[] | null {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > MAX_PEOPLE) return null;
  const out = raw.map(read);
  return out.some((x) => x === null) ? null : (out as T[]);
}

/** The cleaned details, or null when something in them is not valid. Unknown fields are dropped. */
export function parseDetails(raw: unknown): ClientDetails | null {
  if (!raw || typeof raw !== 'object') return null;
  const d = raw as Record<string, unknown>;
  const text = strings(d, LIMITS);
  const beneficiaries = listOf(d.beneficiaries, (p) => strings(p, PERSON));
  const backups = listOf(d.backups, (p) => strings(p, PERSON));
  const owner = strings(d.owner, PERSON);
  const pick = <T extends string>(value: unknown, allowed: readonly T[]): T | null => (value === undefined ? ('' as T) : allowed.includes(value as T) ? (value as T) : null);
  const yn = ['yes', 'no', ''] as const;
  const policies = listOf(d.policies, (p): HeldPolicy | null => {
    const from = (p ?? {}) as Record<string, unknown>;
    const words = strings(p, POLICY);
    const kind = pick(from.kind, ['personal', 'business', 'group', ''] as const);
    const status = pick(from.status, ['existing', 'pending', ''] as const);
    const replacing = pick(from.replacing, yn);
    return words && kind !== null && status !== null && replacing !== null ? { ...words, kind, status, replacing } : null;
  });
  const unowned = listOf(d.unowned, (p) => strings(p, UNOWNED));
  if (!text || !beneficiaries || !backups || !owner || !policies || !unowned) return null;

  const picks = {
    ownerSame: pick(d.ownerSame, yn), existing: pick(d.existing, yn), pending: pick(d.pending, yn), notOwned: pick(d.notOwned, yn), replace: pick(d.replace, yn),
    riskyWork: pick(d.riskyWork, yn), lastTobacco: pick(d.lastTobacco, ['24', '36', 'over', 'never', ''] as const),
    citizenship: pick(d.citizenship, ['citizen', 'resident', 'neither', ''] as const),
    birthState: pick(d.birthState, [...Object.keys(STATE_NAMES), 'other', '']),
    payDay: pick(d.payDay, ['', ...Array.from({ length: 28 }, (_, i) => String(i + 1))]),
  };
  if (Object.values(picks).some((v) => v === null)) return null;
  const riders = d.riders ?? [];
  if (!Array.isArray(riders) || riders.some((r) => !RIDERS.includes(r))) return null;

  const health: ClientDetails['health'] = {};
  const given = (d.health ?? {}) as Record<string, unknown>;
  for (const { id } of [...HEALTH_GROUPS, ...LIFE_GROUPS]) {
    if (given[id] === undefined) continue;
    const e = given[id] as Record<string, unknown>;
    const words = strings(e, { what: 300, diagnosed: 7, treated: 7 });
    const had = pick(e?.had, yn);
    const current = pick(e?.current, yn);
    if (!words || had === null || current === null) return null;
    if ([words.diagnosed, words.treated].some((m) => m && !/^\d{4}-\d{2}$/.test(m))) return null;
    const when = Object.entries((e.when ?? {}) as Record<string, unknown>).filter(([kind, month]) => Object.hasOwn(EVENTS, kind) && typeof month === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(month));
    health[id] = { ...words, had, current, ...(when.length ? { when: Object.fromEntries(when) as Record<string, string> } : {}) };
  }
  return { ...text, ...(picks as Pick<ClientDetails, keyof typeof picks>), beneficiaries, backups, owner, policies, unowned, riders: riders as string[], health };
}

/** The questions in the blocks our forms are made of. An agent can put any block on a form for clients. */
export const DETAIL_BLOCKS = {
  contact: ['middleName', 'suffix', 'email', 'phone', 'street', 'unit', 'city', 'zip', 'birthState', 'birthCountry', 'citizenship'],
  beneficiaries: ['beneficiaries', 'backups'],
  insurance: ['ownerSame', 'owner', 'existing', 'pending', 'notOwned', 'replace', 'policies', 'unowned'],
  payment: ['payDay', 'riders'],
  lifestyle: ['occupation', 'riskyWork', 'lastTobacco', 'health'],
  history: ['health'],
} as const satisfies Record<string, readonly (keyof ClientDetails)[]>;
export type DetailBlock = keyof typeof DETAIL_BLOCKS;

/** What is still empty in one block, in the words of our form. */
export function missingIn(block: DetailBlock, d: ClientDetails, usesTobacco = false): string[] {
  const named = d.beneficiaries.some((p) => (p.first || p.last) && p.relation);
  const listed = d.policies.length > 0 && d.policies.every((p) => p.company && p.replacing);
  const checks: Record<DetailBlock, [string, unknown][]> = {
    contact: [['phone', d.phone], ['email', d.email], ['street address', d.street], ['city', d.city], ['ZIP code', d.zip], ['place of birth', d.birthState], ['citizenship', d.citizenship]],
    beneficiaries: [['beneficiary', named]],
    insurance: [['policy owner', d.ownerSame], ['existing insurance', d.existing], ['pending applications', d.pending], ['policies someone else owns', d.notOwned],
      ['the policies they have', (d.existing !== 'yes' && d.pending !== 'yes') || listed]],
    payment: [['payment day', d.payDay]],
    lifestyle: [['occupation', d.occupation], ['type of employer', d.riskyWork], ['last tobacco use', usesTobacco || d.lastTobacco], ['lifestyle history', LIFE_GROUPS.every(({ id }) => d.health[id]?.had)]],
    history: [['health history', HEALTH_GROUPS.every(({ id }) => d.health[id]?.had)]],
  };
  return checks[block].filter(([, value]) => !value).map(([label]) => label);
}

/** Everything still empty. Shown before the agent goes to the carrier. */
export const missingDetails = (d: ClientDetails, usesTobacco = false) =>
  (Object.keys(DETAIL_BLOCKS) as DetailBlock[]).flatMap((block) => missingIn(block, d, usesTobacco));

/** Whether this policy replaces one follows from the policies listed, so the two can never disagree. */
export function replaces(d: ClientDetails): YesNo {
  if (d.existing === 'no' && d.pending === 'no') return 'no';
  if (d.policies.some((p) => p.replacing === 'yes')) return 'yes';
  return d.policies.length > 0 && d.policies.every((p) => p.replacing === 'no') ? 'no' : d.replace || (d.existing === 'no' ? 'no' : '');
}

// ---- Naming questions by their wording, so no AI is needed for the common ones. ----

export interface Asked {
  label: string;
  section: string;
  options: string[];
  /** 0 for the first field with this wording on the page, 1 for the second beneficiary's, and so on. */
  nth?: number;
}

/** The question itself, without a follow-on such as "If yes, complete the replacement forms." */
const core = (label: string) => norm(/^(.*?)\?/.exec(label)?.[1] ?? label);
export const isYesNo = (options: string[]) => options.length <= 4 && options.some((o) => /^y(es)?\b/i.test(o)) && options.some((o) => /^no?\b/i.test(o));

const COVER = /\b(insurance|annuit\w*|polic(y|ies)|coverage|contracts?)\b/;
/** A follow-up about policies on the client that someone else owns or bought. */
const UNOWNED_PART = /\b(unowned|not own(ed)?|sold|settled)\b/;
const REPLACE = /\b(replac\w*|discontinu\w*|surrender\w*|laps\w*|terminat\w*)\b/;

export function detailTopic(q: Asked): Topic | null {
  const text = core(q.label);
  const section = norm(q.section);
  if (isYesNo(q.options)) {
    if (/\b(convicted|reckless driving|dui|dwi|felony|probation|parole|incarcerated)\b/.test(text)) return 'lifestyle';
    if (/\bemploy\w*\b/.test(text) && /\b(cannabis|marijuana|casino)\b/.test(text)) return 'riskyWork';
    if (/\breplac\w* this (existing )?(coverage|policy|contract)\b/.test(text)) return 'existingReplaced';
    if (/\bcitizen\w*\b/.test(text)) return 'citizenship';
    if (!COVER.test(text) || /\bhealth insurance\b|\b(declined|refused|rated|postponed)\b/.test(text)) return null;
    if (REPLACE.test(text)) return 'replacement';
    if (/\b(not own|sold|settled|viatical|owned by (someone|another))\b/.test(text)) return 'notOwned';
    if (/\b(existing|in force|currently)\b/.test(text)) return 'existingInsurance';
    if (/\b(pending|applied for)\b/.test(text)) return 'pendingInsurance';
    return /\bhave any\b/.test(text) ? 'existingInsurance' : null;
  }
  if (q.options.length === 2 && q.options.some((o) => /^existing\b/i.test(o)) && q.options.some((o) => /^pending\b/i.test(o))) return 'existingStatus';
  if (/\btotal amount of pending\b|\bpending insurance\b.*\b(active|amount)\b/.test(text)) return 'pendingAmount';
  const unowned = UNOWNED_PART.test(section);
  const held = unowned || (/\b(existing|replac\w*|in force|other insurance|current life insurance|policy \d)\b/.test(section) && !/\bbeneficiar/.test(section));
  if (held || /\bname of the insurance company\b|^insurance company$|^what is the policy number\b|\bcoverage\b.*\bdoes the policy provide\b/.test(text)) {
    if (/\bowner'?s? name\b|\bname of (the )?owner\b/.test(text)) return 'unownedOwner';
    if (/\btotal amount of insurance\b/.test(text)) return 'unownedAmount';
    if (/\b(company|insurer|carrier)\b/.test(text)) return unowned ? 'unownedCompany' : 'existingCompany';
    if (/\b(policy|contract) (number|no)\b/.test(text)) return 'existingNumber';
    if (/\btype of (coverage|insurance|policy)\b/.test(text)) return 'existingType';
    if (/\b(amount|face|benefit|how much)\b/.test(text)) return unowned ? 'unownedAmount' : 'existingAmount';
    if (/\b(issued?|year)\b/.test(text)) return 'existingDate';
  }
  if (isElsewhere(`${q.section} ${q.label}`)) return null;
  if (/\be ?mail\b/.test(text)) return 'email';
  if (/^((home|cell|mobile|primary|daytime|contact|your) )*(tele)?phone( number)?$|^(mobile|cell) number\b/.test(text)) return 'phone';
  if (/^(apartment|apt|unit|suite)\b/.test(text)) return 'unit';
  if (/^(name )?suffix$/.test(text)) return 'suffix';
  if (/^(current |your |primary )?occupation\b/.test(text)) return 'occupation';
  if (/^((street|residence|residential|home|mailing|your) )*address( line)?( 1)?$|^city$/.test(text)) return 'address';
  if (/^(postal|zip)( code)?\b/.test(text)) return 'zip';
  if (/^country$/.test(text) && /\bbirth\b/.test(section)) return 'birthplace';
  if (/\b(place|state|country) of birth\b|\bbirth ?(place|state|country)\b/.test(text)) return 'birthplace';
  if (/^middle (name|initial)$/.test(text)) return 'middleName';
  return null;
}

// ---- Answers ----

/** values: how the answer may be spelled, the best one first (that one is typed into a text box). */
export type DetailAnswer = { values: string[]; show: string } | { why: string };
export const isAnswer = (a: DetailAnswer): a is { values: string[]; show: string } => 'values' in a;

const NOT_GIVEN = { why: 'not filled in on your form' };
const UNSURE = { why: 'worded in a way we cannot answer for sure' };
const said = (value: string, ...others: string[]): DetailAnswer => (value ? { values: [value, ...others], show: value } : NOT_GIVEN);
const yes = (value: boolean): DetailAnswer => (value ? { values: ['Yes', 'Y', 'True'], show: 'Yes' } : { values: ['No', 'N', 'False'], show: 'No' });
const digits = (amount: string) => amount.replace(/\.00$/, '').replace(/\D/g, '');
const money = (amount: string): DetailAnswer => {
  const n = digits(amount);
  return n ? { values: [n, Number(n).toLocaleString('en-US')], show: `$${Number(n).toLocaleString('en-US')}` } : NOT_GIVEN;
};
const usDate = (iso: string) => (/^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso.slice(5, 7)}/${iso.slice(8)}/${iso.slice(0, 4)}` : '');
const phoneText = (raw: string) => {
  const digits = raw.replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
  return digits.length === 10 ? [`${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6)}`, digits, `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`] : [raw];
};

const RELATION_WORDS: Record<string, string[]> = {
  Spouse: ['husband', 'wife', 'husband/wife', 'spouse/partner'], Child: ['son', 'daughter', 'son/daughter', 'children'], Parent: ['mother', 'father', 'mother/father'],
  Sibling: ['brother', 'sister', 'brother/sister'], Grandchild: ['grandson', 'granddaughter'], Grandparent: ['grandmother', 'grandfather'], 'Domestic partner': ['partner'],
};

function personPart(p: Person, text: string, only: boolean, options: string[]): DetailAnswer {
  const name = `${p.first} ${p.last}`.trim();
  if (/\brelation\w*\b/.test(text)) {
    // "Son" or "Daughter" cannot be told apart from "Child", so a list with only those is left to the agent.
    const close = (RELATION_WORDS[p.relation] ?? []).filter((w) => options.some((o) => plain(o) === plain(w)));
    return said(p.relation, ...(close.length === 1 ? close : []));
  }
  if (/\b(date of birth|dob|birth ?date)\b/.test(text)) return p.dob ? { values: [usDate(p.dob), p.dob], show: usDate(p.dob) } : NOT_GIVEN;
  if (/\b(share|percent\w*|allocation)\b/.test(text) || text.endsWith('%')) return said(p.share.replace('%', '') || (only ? '100' : ''), `${p.share || 100}%`);
  if (/\bphone\b/.test(text)) return p.phone ? { values: phoneText(p.phone), show: p.phone } : NOT_GIVEN;
  if (/\bemail|middle|ssn|gender|sex|city|state|zip|age|suffix|type\b/.test(text)) return { why: 'not asked on our form' };
  if (/\baddress\b/.test(text)) return said(p.address);
  if (/\bfirst name\b|^first$/.test(text)) return said(p.first);
  if (/\blast name\b|^last$/.test(text)) return said(p.last);
  return /\bname\b/.test(text) || /^(primary |contingent |secondary )?(beneficiary|owner)( \d)?$/.test(text) ? said(name) : UNSURE;
}

/** Which person or policy in a repeated block: "Beneficiary 2" says so itself, otherwise it goes by position. */
function place(q: Asked): number {
  const numbered = /\b(?:beneficiary|policy|company)\s*#?\s*([1-9])\b/i.exec(`${q.section} ${q.label}`)?.[1];
  return numbered ? Number(numbered) - 1 : (q.nth ?? 0);
}

const PAY: Record<PayMode, string[]> = {
  month: ['Monthly', 'Month', 'M'], quarter: ['Quarterly', 'Quarter', 'Q'],
  semiannual: ['Semi-annual', 'Semi-annually', 'Semiannual', 'Semiannually', 'Every 6 months'], annual: ['Annual', 'Annually', 'Yearly', 'Year'],
};

/** The client's answer to a question about a topic that is not one of the quote's own details. */
export function detailAnswer(topic: Topic, q: Asked, client: Handoff): DetailAnswer {
  const d = client.details;
  if (!d) return NOT_GIVEN;
  const text = core(q.label);
  const whole = `${q.section} ${q.label}`;
  const choice = isYesNo(q.options);
  // Phone, email and address fields under a doctor, owner or employer are not the client's.
  const someoneElse = isElsewhere(whole) ? { why: 'it asks about someone else' } : null;
  const yn = (value: YesNo) => (!choice ? UNSURE : value ? yes(value === 'yes') : NOT_GIVEN);

  switch (topic) {
    case 'middleName': return someoneElse ?? (d.middleName ? said(/\binitial\b|^m i$|^mi$/.test(text) ? d.middleName[0].toUpperCase() : d.middleName) : NOT_GIVEN);
    case 'email': return someoneElse ?? (choice ? UNSURE : said(d.email));
    case 'phone': return someoneElse ?? (choice || /\b(time|type|ext\w*)\b/.test(text) ? UNSURE : d.phone ? { values: phoneText(d.phone), show: phoneText(d.phone)[0] } : NOT_GIVEN);
    case 'zip': return someoneElse ?? said(d.zip);
    case 'suffix': return someoneElse ?? said(d.suffix, `${d.suffix}.`);
    case 'unit': return someoneElse ?? said(d.unit);
    case 'address':
      if (someoneElse) return someoneElse;
      if (choice || /\b(apt|unit|suite|line 2|county|country|years?|how long)\b/.test(text)) return UNSURE;
      return /\bcity\b/.test(text) && !/\baddress\b/.test(text) ? said(d.city) : said(d.street);
    case 'birthplace':
      if (!d.birthState) return NOT_GIVEN;
      if (/\bcountry\b/.test(text) && !/\bstate\b/.test(text)) {
        return d.birthState === 'other' ? said(d.birthCountry) : { values: ['United States', 'USA', 'US', 'U.S.', 'United States of America'], show: 'United States' };
      }
      if (d.birthState === 'other') return said(d.birthCountry);
      // A list of countries has no Oklahoma in it.
      return { values: [STATE_NAMES[d.birthState], d.birthState, ...(/\bcountry\b/.test(norm(whole)) ? ['United States', 'United States of America', 'USA', 'US'] : [])], show: STATE_NAMES[d.birthState] };
    case 'citizenship': {
      if (!d.citizenship) return NOT_GIVEN;
      const resident = /\bresident\b/.test(text);
      if (choice) return /\b(not|other than)\b/.test(text) ? UNSURE : yes(d.citizenship === 'citizen' || (resident && d.citizenship === 'resident'));
      if (d.citizenship === 'citizen') return { values: ['United States', 'US Citizen', 'U.S. Citizen', 'United States Citizen', 'Citizen', 'USA', 'US'], show: 'United States' };
      return d.citizenship === 'resident' ? { values: ['Permanent resident', 'US permanent resident', 'Legal resident', 'Lawful permanent resident'], show: 'Permanent resident' } : UNSURE;
    }
    case 'beneficiary':
    case 'backupBeneficiary': {
      if (choice) return UNSURE;
      const people = (topic === 'beneficiary' ? d.beneficiaries : d.backups).filter((p) => p.first || p.last);
      const person = people[place(q)];
      return person ? personPart(person, text, people.length === 1, q.options) : { why: people.length ? 'no more of them on your form' : NOT_GIVEN.why };
    }
    case 'owner':
      if (choice) {
        if (!d.ownerSame) return NOT_GIVEN;
        if (/\b(other than|different|someone else|not the)\b/.test(text)) return yes(d.ownerSame === 'no');
        return /\binsured\b/.test(text) && /\bowner\b/.test(text) ? yes(d.ownerSame === 'yes') : UNSURE;
      }
      return d.ownerSame === 'yes' ? { why: 'the client owns the policy' } : personPart(d.owner, text, false, q.options);
    case 'existingInsurance': {
      if (REPLACE.test(text)) return UNSURE;
      const both = /\bpending\b/.test(text) ? [d.existing, d.pending] : [d.existing];
      const held = both.includes('yes');
      // "With us" is narrower than what we asked: only a No carries over.
      if (held && /\b(with|by|from) (us|(this|the|our) company)\b/.test(text) && !/\bany other\b/.test(text)) return UNSURE;
      return yn(held ? 'yes' : both.includes('') ? '' : 'no');
    }
    case 'pendingInsurance': return /\bexisting|in force\b/.test(text) ? detailAnswer('existingInsurance', q, client) : yn(d.pending);
    case 'notOwned': return yn(d.notOwned);
    case 'replacement': return yn(replaces(d));
    case 'pendingAmount': {
      const waiting = d.policies.filter((p) => p.status === 'pending');
      if (d.pending === 'no') return money('0');
      return waiting.length && waiting.every((p) => digits(p.amount)) ? money(String(waiting.reduce((sum, p) => sum + Number(digits(p.amount)), 0))) : NOT_GIVEN;
    }
    case 'unownedCompany': case 'unownedOwner': case 'unownedAmount': {
      const policy = d.unowned[q.nth ?? 0];
      if (!policy) return { why: d.notOwned === 'no' ? 'nobody else owns a policy on the client' : NOT_GIVEN.why };
      return topic === 'unownedAmount' ? money(policy.amount) : said(topic === 'unownedOwner' ? policy.owner : policy.company);
    }
    case 'occupation': return /\b(income|salary|how long|years?)\b/.test(text) || choice ? UNSURE : said(d.occupation);
    case 'riskyWork': return yn(d.riskyWork);
    case 'lifestyle': {
      const known = choice ? lifeAnswer(`${q.section} ${q.label}`, d.health) : null;
      return known ? yes(known.answer === 'Yes') : { why: 'your lifestyle answers do not settle it' };
    }
    case 'existingCompany': case 'existingAmount': case 'existingNumber': case 'existingDate': case 'existingType': case 'existingStatus': case 'existingReplaced': {
      if (choice !== (topic === 'existingReplaced')) return UNSURE;
      const policy = d.policies[place(q)];
      if (!policy) return { why: d.existing === 'no' ? 'the client has no other policies' : d.policies.length ? 'no more of them on your form' : NOT_GIVEN.why };
      if (topic === 'existingReplaced') return yn(policy.replacing);
      if (topic === 'existingAmount') return money(policy.amount);
      if (topic === 'existingStatus') return policy.status ? (policy.status === 'pending' ? said('Pending') : said('Existing', 'In force')) : NOT_GIVEN;
      if (topic === 'existingType') return policy.kind ? (policy.kind === 'personal' ? said('Personal', 'Individual') : said(policy.kind === 'group' ? 'Group' : 'Business')) : NOT_GIVEN;
      return said({ existingCompany: policy.company, existingNumber: policy.number, existingDate: policy.issued }[topic]);
    }
    case 'paymentFrequency': return client.payEvery ? { values: PAY[client.payEvery], show: PAY[client.payEvery][0] } : NOT_GIVEN;
    case 'paymentDay': {
      const n = Number(d.payDay);
      if (!n || choice) return n ? UNSURE : NOT_GIVEN;
      const end = n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th';
      // A whole date needs a month too, which we do not know.
      return /\bdate\b/.test(text) && q.options.length === 0 ? UNSURE : { values: [String(n), String(n).padStart(2, '0'), `${n}${end}`], show: `${n}${end}` };
    }
    case 'riders': return d.riders.length ? { why: `the client wants: ${d.riders.join(', ')}` } : { why: 'none chosen on your form' };
    default: return { why: 'left to you' };
  }
}
