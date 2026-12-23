// Questions found on carrier pages: what they mean, which ones are never touched, and when two health questions are the same.
// Used by the extension and the server. Nothing here ever holds a client's answer.
import { KEY_LABEL, norm, type Key } from '../extension/src/match.ts';

/** A question as the extension reads it off the page. Client names, dates and numbers are taken out before it is sent. */
export interface PageQuestion {
  id: string;
  /** The question itself. */
  label: string;
  /** The heading it sits under, and any lead-in line such as "In the past 5 years, have you had:". */
  section: string;
  kind: 'text' | 'choice';
  options: string[];
  /** What our own rules make of it. */
  rule: Key | null;
}

/** What carriers ask beyond the quote. Most are answered from the application details; see details.ts. */
export const OTHER_TOPICS = {
  middleName: 'Middle name', email: 'Email', phone: 'Phone', address: 'Street address or city', zip: 'ZIP code',
  birthplace: 'Place of birth', citizenship: 'Citizenship', maritalStatus: 'Marital status', occupation: 'Occupation or income',
  beneficiary: 'Beneficiary', backupBeneficiary: 'Backup beneficiary', owner: 'Policy owner', payor: 'Person who pays',
  existingInsurance: 'Has existing insurance', notOwned: 'Policies on the client that someone else owns or bought', replacement: 'Replaces existing insurance',
  existingCompany: 'Existing policy: company', existingAmount: 'Existing policy: amount', existingNumber: 'Existing policy: number',
  existingDate: 'Existing policy: date issued', existingType: 'Existing policy: personal or business', existingStatus: 'Existing policy: in force or pending',
  existingReplaced: 'Existing policy: being replaced', pendingInsurance: 'Other applications pending', pendingAmount: 'Total of pending insurance',
  unownedCompany: 'Policy someone else owns: company', unownedOwner: 'Policy someone else owns: owner', unownedAmount: 'Policy someone else owns: amount',
  unit: 'Apartment or unit', suffix: 'Name suffix', riskyWork: 'Works in cannabis, casinos, currencies or foreign energy', lifestyle: 'Driving, felony or probation',
  paymentFrequency: 'Payment frequency', paymentDay: 'Payment day', riders: 'Extra benefits (riders)',
  premiumLoan: 'Automatic premium loan', startDate: 'Policy start date', doctor: 'Doctor',
  health: 'Health question', other: 'Something else',
} as const;
export type OtherTopic = keyof typeof OTHER_TOPICS;
export type Topic = Key | OtherTopic;

export const isKey = (topic: string): topic is Key => Object.hasOwn(KEY_LABEL, topic);
export const isTopic = (topic: unknown): topic is Topic =>
  typeof topic === 'string' && (isKey(topic) || Object.hasOwn(OTHER_TOPICS, topic));
export const topicLabel = (topic: Topic) => (isKey(topic) ? KEY_LABEL[topic] : OTHER_TOPICS[topic]);
export const TOPICS = [...Object.keys(KEY_LABEL), ...Object.keys(OTHER_TOPICS)] as Topic[];

/** Details we know the meaning of but do not fill: the agent does. Everything else is filled from the client's form. */
const LEFT_TO_AGENT: ReadonlySet<Topic> = new Set<Topic>(['maritalStatus', 'payor', 'doctor', 'premiumLoan', 'startDate', 'riders', 'other']);
export const isFilled = (topic: Topic) => !LEFT_TO_AGENT.has(topic);

/** What a health question asks, in parts, so two carriers' wordings can be compared. */
export interface HealthMeaning {
  conditions: string[];
  /** "diagnosed or treated", "advised to have surgery" and so on. */
  action: string;
  period: 'months' | 'ever' | 'current' | 'unclear';
  months: number | null;
  /** Anything that narrows it: "except basal cell skin cancer", "insulin before age 50". */
  exceptions: string[];
}

export interface Matched {
  id: string;
  topic: Topic | null;
  /** confirmed: fill it. suggested: fill it and ask the agent to check. unknown: nobody knows yet. blocked: never filled. */
  status: 'confirmed' | 'suggested' | 'unknown' | 'blocked';
  source: 'memory' | 'rule' | 'ai' | 'forms' | 'none';
  /** Health questions with the same key ask exactly the same thing. */
  healthKey?: string;
  /** What a health question asks, when the reading agrees with the words on the page. */
  health?: HealthMeaning;
}

export interface MatchResult {
  matches: Matched[];
  ai: 'on' | 'off' | 'failed' | 'limit';
  /** Questions the AI was asked about on this call. */
  asked: number;
}

/** One learned question, shared by every agent. */
export interface LearnedQuestion {
  key: string;
  /** Set for health questions, which are only reused on the same carrier site. */
  host: string | null;
  label: string;
  section: string;
  topic: Topic;
  status: 'confirmed' | 'suggested';
  source: 'ai' | 'agent';
  health: HealthMeaning | null;
  confirmedBy: string | null;
  /** Settled by an admin: agents can object to it but not change it. */
  byAdmin?: boolean;
  /** What someone else says it means, when two people disagree. */
  disputed?: Topic | null;
  /** A hint kept for the same wording under other headings, not a question of its own. */
  anyHeading?: boolean;
  updatedAt: string;
}

/** A field's name in the page's code, such as drug_abuse_yes_no. Saved before the real question could be read. */
export const isCode = (label: string) => /^[a-z0-9]+(_[a-z0-9]+)+$/i.test(label.trim());

/**
 * Whether an admin is needed. Health questions are not: their answers come from the client's own form and
 * are checked by the agent every time, so approving one here would change nothing.
 */
export function pile(q: LearnedQuestion): 'review' | 'health' | 'codes' | 'agents' | 'settled' {
  if (q.disputed) return 'review';
  if (q.byAdmin) return 'settled';
  if (isCode(q.label)) return 'codes';
  if (q.topic === 'health') return 'health';
  return q.status === 'suggested' ? 'review' : 'agents';
}

// Never sent to the server or the AI, never filled. The agent or the client does these by hand.
const BLOCKED =
  /\b(ssn|social security|tax id|routing|bank|account (number|no|holder)|acct|credit card|debit card|card number|cvv|expiration date|passwords?|passcode|user ?name|user id|login|pin|signatures?|signed|e ?sign|initials|producers?|agents?|agency|writing number|commission|attest\w*|certif\w*|acknowledge\w*|authoriz\w*|i agree|agree to|driver'?s? licen[cs]e|dl number)\b/;
export const isBlocked = (text: string) => BLOCKED.test(norm(text));

const HEALTH =
  /\b(diagnos\w*|treat(ed|ment)|disease|disorder|cancer|tumou?r|melanoma|leukemia|heart|cardiac|stroke|tia|diabet\w*|insulin|kidney|renal|dialysis|liver|cirrhosis|hepatitis|lung|copd|emphysema|asthma|oxygen|hiv|aids|dementia|alzheimer\w*|memory loss|transplant|hospital\w*|nursing (home|facility)|hospice|assisted living|wheelchair|bedridden|activities of daily living|terminal\w*|surgery|medications?|prescri\w*|prescribed|medical|health|illness|drugs?|alcohol\w*|depression|bipolar|schizophrenia|seizures?|epilepsy|parkinson\w*|lupus|paralysis|amputation|weight loss)\b/;
/** "Health insurance" is about cover, not about the client's health. */
export const isHealth = (text: string) => HEALTH.test(norm(text).replace(/\bhealth (insurance|plan|coverage|care)\b/g, ''));

/** A section about someone else, or about a policy already in force: the insured's own details do not belong there. */
const ELSEWHERE = /\b(beneficiar\w*|owner|payor|payer|spouse|agent|producer|physician|doctor|employer|contingent|witness|existing|replac\w*|in force)\b/;
export const isElsewhere = (section: string) => ELSEWHERE.test(norm(section));

const NUMBERS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, eighteen: 18, twenty: 20,
  'twenty four': 24, 'thirty six': 36,
};
const NUMBER = `\\d+|twenty four|thirty six|${Object.keys(NUMBERS).join('|')}`;
const PERIOD = new RegExp(`\\b(${NUMBER})(?: (\\d+))? (day|week|month|year)s?\\b(?! (?:old|of age))`, 'g');

/** Every time period named in a question, in months. "Past twelve (12) months" is one period, not two. */
export function periodsIn(text: string): number[] {
  const clean = norm(text);
  const found = new Set<number>();
  for (const [, first, digits, unit] of clean.matchAll(PERIOD)) {
    const n = Number(digits ?? first) || NUMBERS[first];
    found.add(unit === 'year' ? n * 12 : unit === 'month' ? n : unit === 'week' ? n / 4 : n / 30);
  }
  if (/\b(past|last|previous|prior) year\b/.test(clean)) found.add(12);
  if (/\b(past|last|previous|prior) month\b/.test(clean)) found.add(1);
  return [...found].sort((a, b) => a - b);
}

/**
 * A key shared only by health questions that ask exactly the same thing, or null when we cannot be sure.
 * The time period the AI reports is checked against the words on the page, and any disagreement means null.
 */
export function healthKey(meaning: HealthMeaning | null, text: string): string | null {
  if (!meaning || meaning.conditions.length === 0 || meaning.period === 'unclear') return null;
  const periods = periodsIn(text);
  if (periods.length > 1) return null;
  if (meaning.period === 'months' ? periods[0] !== meaning.months : periods.length > 0) return null;
  const list = (items: string[]) => [...new Set(items.map(norm).filter(Boolean))].sort().join(',');
  return [list(meaning.conditions), norm(meaning.action), meaning.period === 'months' ? `${meaning.months}m` : meaning.period, list(meaning.exceptions)].join('|');
}

/** "12a. Desired Coverage *" and "Desired coverage" are the same question. */
export const plain = (text: string) =>
  text.replace(/^\s*\(?(\d{1,2}[a-z]?|[a-z])[.)]\s+/i, '').replace(/\((required|optional)\)/gi, '').toLowerCase().replace(/[^a-z0-9$%']+/g, ' ').trim();

/**
 * Carrier pages sometimes put the client into the question ("Has Robert Miles used tobacco?").
 * Anything that identifies the client comes out before the question leaves the page.
 */
export function redact(text: string, names: string[]): string {
  let out = text
    .replace(/\b\d{3}-\d{2}-\d{4}\b/g, '[number]')
    .replace(/\S+@\S+\.\S+/g, '[email]')
    .replace(/\b\d{1,4}[/-]\d{1,2}[/-]\d{1,4}\b/g, '[date]')
    .replace(/\(?\d{3}\)?[-. ]?\d{3}[-. ]\d{4}\b/g, '[number]')
    .replace(/\b\d{7,}\b/g, '[number]');
  for (const name of names.flatMap((n) => [n, ...n.split(/\s+/)]).filter((n) => n.trim().length >= 2)) {
    const safe = name.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // Case matters, so a client called Will does not blank out the word "will".
    for (const spelling of [safe, safe.toUpperCase()]) out = out.replace(new RegExp(`(?<![\\p{L}])${spelling}(?![\\p{L}])`, 'gu'), '[client]');
  }
  return out.replace(/\[client\](\s+\[client\])+/g, '[client]');
}
