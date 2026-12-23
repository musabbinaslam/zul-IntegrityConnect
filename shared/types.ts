// Shapes shared by the server and the browser.
import type { ClientDetails, DetailBlock } from './details.ts';

export type Benefit = 'Level' | 'Graded' | 'Return of premium' | 'Guaranteed' | 'Term' | 'Indexed universal life' | 'Other';

/** What CSG's rates API prices: final expense, simplified issue term and simplified issue IUL. */
export type Product = 'fex' | 'term' | 'siul';
export const TERM_YEARS = [5, 10, 15, 20, 25, 30, 35, 40] as const;
export const RATE_CLASSES = ['Super Preferred', 'Preferred', 'Standard', 'Sub-Standard'] as const;
export type RateClass = (typeof RATE_CLASSES)[number];
/** Final expense benefit types the agent can limit a quote to. */
export const COVERAGE_TYPES: [string, string][] = [
  ['LEVEL', 'Level'],
  ['GRADED_MODIFIED', 'Graded or modified'],
  ['GUARANTEED', 'Guaranteed issue'],
  ['LIMITED', 'Limited pay'],
];
/** Ways of paying a carrier may or may not accept. */
export const BILLING: [string, string][] = [
  ['SOCIAL_SECURITY_DIRECT', 'Social Security direct'],
  ['DIRECT_EXPRESS_CARD', 'Direct Express card'],
  ['ONLINE_ONLY_BANK', 'Online-only bank'],
  ['CREDIT_CARD', 'Credit card'],
  ['DEBIT_CARD', 'Debit card'],
];
/** One answer, or several for a "check any that apply" question. */
export type AnswerValue = string | string[];
export type PayMode = 'month' | 'quarter' | 'semiannual' | 'annual';

export interface Answer {
  questionId: number;
  /** Raw value from the form: a date (YYYY-MM-DD), an option value, or several option values. */
  value: AnswerValue;
}

export interface ConditionInput {
  categoryId: number;
  name: string;
  lastTreatmentDate?: string;
  answers: Answer[];
}

export interface QuoteInput {
  firstName: string;
  lastName: string;
  /** YYYY-MM-DD, or empty when only the age is known. */
  dob: string;
  /** Used when dob is empty. */
  age?: number;
  state: string; // two-letter code
  sex: 'M' | 'F';
  tobacco: boolean;
  /** Dollars of coverage. Zero when quoting by premium. */
  coverage: number;
  /** Dollars a month the client wants to pay. When set, CSG works out the coverage. */
  premium?: number;
  /** Missing on a quick quote, which skips health and build. */
  heightIn?: number;
  weightLb?: number;
  conditions: ConditionInput[];
  product?: Product;
  /** Term products only. Missing means every term length. */
  termYears?: number;
  /** Final expense only. Empty or missing means level, graded and guaranteed. */
  coverageTypes?: string[];
  rateClasses?: RateClass[];
  /** A BILLING value: only plans that accept this way of paying. */
  billing?: string;
  /** Prices only: no health or build check. */
  quick?: boolean;
}

export interface Plan {
  id: number;
  carrierId: number;
  carrier: string;
  logoUrl: string | null;
  portalUrl: string | null;
  amBest: string | null;
  name: string;
  benefit: Benefit;
  underwriting: string;
  /** Total price in cents (rate + fee) for each way of paying. */
  prices: Partial<Record<PayMode, number>>;
  /** CSG's product number, used to look up the policy details. */
  productId?: number | null;
  /** Coverage in dollars this price buys. Differs per plan when quoting by premium. */
  faceValue?: number | null;
  /** The age the carrier priced, and how it counts it. */
  ageUsed?: number | null;
  ageBasis?: string | null;
  /** BILLING values this plan accepts. Empty when CSG does not say. */
  billing?: string[];
}

/** Shown when the agent opens "Policy info" on a plan. */
export interface PlanDetails {
  rateClass: string | null;
  commissionNotes: string | null;
  minAmount: number | null; // dollars
  maxAmount: number | null;
  minAge: number | null;
  maxAge: number | null;
  tags: { name: string; description: string }[];
  billing: string[];
  /** True when made up because the server has no CSG key. */
  sample?: boolean;
}

/** Kept per agent. */
export interface AgentSettings {
  /** Names of carriers the agent is appointed with. */
  appointed: string[];
  /** Which notifications the agent wants. */
  notify: { forms: boolean; tasks: boolean; stale: boolean; placed: boolean };
}

export interface DeclinedPlan {
  carrier: string;
  name: string;
  benefit: Benefit;
  reasons: string[];
}

export interface QuoteResult {
  eligible: Plan[];
  /** Plans that do not match the search exactly but are close, for example a different coverage amount. */
  alternative?: Plan[];
  declined: DeclinedPlan[];
  /** True when the server has no CSG key and answered with sample data. */
  sample: boolean;
  /** CSG requests spent so far, sent only when CSG_REQUEST_LIMIT is set. */
  usage?: { used: number; limit: number };
}

export interface Condition {
  id: number;
  name: string;
}

export interface QuestionOption {
  label: string;
  value: string;
}

export interface Question {
  id: number;
  label: string;
  type: 'DATE' | 'RADIO' | 'CHECKBOX' | string;
  tag: string;
  options: QuestionOption[];
}

/** A client as stored. Fields are kept as typed in the form so a half-filled intake can be saved. */
export interface SavedCondition {
  categoryId: number;
  name: string;
  /** Question id to answer. */
  answers: Record<string, AnswerValue>;
}

export interface ClientData {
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
  conditions: SavedCondition[];
  // Added later, so older saved clients do not have them.
  product?: Product;
  termYears?: string;
  ageMode?: 'dob' | 'age';
  age?: string;
  placeMode?: 'state' | 'zip';
  zip?: string;
  quoteBy?: 'coverage' | 'premium';
  premium?: string;
  coverageType?: string;
  rateClass?: string;
  billing?: string;
  medications?: string[];
  /** What the carrier's application asks beyond the quote. */
  details?: ClientDetails;
}

export interface LastQuote {
  at: string; // ISO time
  eligible: number;
  lowestMonthly: number | null; // cents
  lowestPlan: string | null;
}

export interface ClientBody {
  data: ClientData;
  lastQuote: LastQuote | null;
}

/** Set when the client came in through a form the agent sent. */
export interface Intake {
  formName: string;
  at: string;
  /** Answers to the agent's own questions, which are not part of a quote. */
  extra: { label: string; value: string }[];
}

/** The agent's own note on a client. */
export interface Note {
  id: string;
  text: string;
  at: string;
}

/** A reminder or an appointment for a client. */
export interface Task {
  id: string;
  kind: 'reminder' | 'appointment';
  title: string;
  /** Local date and time as typed: YYYY-MM-DDTHH:mm. */
  due: string;
  done: boolean;
  createdAt: string;
}

export const ACTIVITY_KINDS = ['client', 'quote', 'application', 'note', 'task', 'medical'] as const;
export type ActivityKind = (typeof ACTIVITY_KINDS)[number];
/** One line in the client's history, written by the server when something changes. */
export interface ActivityEntry {
  at: string;
  kind: ActivityKind;
  text: string;
}

export interface ClientRecord extends ClientBody {
  intake?: Intake | null;
  medical?: Medical | null;
  applications?: Application[];
  notes?: Note[];
  tasks?: Task[];
  activity?: ActivityEntry[];
  id: string;
  createdAt: string;
  updatedAt: string;
}

export interface AppConfig {
  /** "local" means no sign-in and nothing saved; only allowed outside production. */
  auth: 'firebase' | 'local';
  firebase: { apiKey: string; authDomain: string; projectId: string; appId: string } | null;
  authEmulator: string | null;
}

/** Whether the signed-in person is one of us. unverified: their email is on the admin list but not proven to be theirs yet. */
export interface Me {
  admin: boolean;
  unverified: boolean;
}

export interface AiDay {
  day: string;
  calls: number;
  questions: number;
  tokensIn: number;
  tokensOut: number;
  failed: number;
}
export interface AiControls {
  paused: boolean;
  /** Null uses the server's own limit. */
  dailyCalls: number | null;
}
export interface AiStatus {
  provider: 'claude' | 'gemini' | null;
  models: string[];
  controls: AiControls;
  defaultLimit: number;
  today: AiDay;
  days: AiDay[];
  csg: { live: boolean; used: number; limit: number | null };
}

/** What the platform hands to the autofill extension when the agent clicks Apply. */
export interface Handoff {
  firstName: string;
  lastName: string;
  dob: string; // YYYY-MM-DD, or '' when the quote was made by age
  age?: number; // only when dob is ''
  state: string; // two-letter code
  sex: 'M' | 'F';
  tobacco: boolean; // in the last 12 months
  heightIn: number;
  weightLb: number;
  coverage: number; // dollars
  plan: { carrier: string; name: string } | null;
  /** How often the client pays, as chosen on the plans page. */
  payEvery?: PayMode;
  details?: ClientDetails;
}

// ---- Forms the agent builds and sends to clients ----

/** Fields that feed the quote directly. */
export type StandardKey = 'firstName' | 'lastName' | 'dob' | 'state' | 'sex' | 'tobacco' | 'coverage' | 'build' | 'conditions';
/** The agent's own questions. Answers are kept on the client but do not affect quotes. */
export type CustomType = 'text' | 'yesno' | 'dropdown' | 'date';

export interface FormField {
  id: string;
  /** A StandardKey, a block of application questions, or "custom". */
  key: StandardKey | DetailBlock | 'custom';
  type?: CustomType; // custom fields only
  label: string;
  required: boolean;
  options?: string[]; // dropdown only
}

export interface FormDef {
  name: string;
  fields: FormField[];
}

export interface FormRecord extends FormDef {
  id: string;
  /** The secret part of the client link: /f/{token}. */
  token: string;
  createdAt: string;
  updatedAt: string;
}

export interface BuildAnswer {
  feet: string;
  inches: string;
  weight: string;
}

/** What the client's browser sends: one value per field id. */
export interface Submission {
  values: Record<string, string | BuildAnswer | SavedCondition[] | Partial<ClientDetails>>;
}

/** The client's medicines, doctors and pharmacies. Kept apart from the quote answers. */
export interface Prescription {
  name: string;
  strength: string;
  frequency: string;
}

/** A doctor, clinic or pharmacy picked from the public NPI directory. */
export interface DirectoryEntry {
  npi: string;
  name: string;
  /** Specialty for a provider, kind of pharmacy for a pharmacy. */
  detail: string;
  address: string;
  phone: string;
}

export interface Medical {
  /** The ZIP code searches start from. */
  zip: string;
  /** Mail-order or online pharmacies, typed in by name. */
  onlinePharmacies?: string[];
  prescriptions: Prescription[];
  providers: DirectoryEntry[];
  pharmacies: DirectoryEntry[];
}

export interface DirectoryResult extends DirectoryEntry {
  miles: number;
}

export interface DirectorySearch {
  results: DirectoryResult[];
  /** True when there were more matches than the directory returns at once. */
  partial: boolean;
}

export interface Drug {
  name: string;
  strengths: string[];
}

/** Where an application stands after the agent clicked Apply. The agent updates it by hand. */
export const APP_STATUSES = ['started', 'submitted', 'approved', 'placed', 'declined', 'withdrawn'] as const;
export type AppStatus = (typeof APP_STATUSES)[number];

export interface ApplicationInput {
  carrier: string;
  plan: string;
  /** Monthly price in cents when the agent applied, or null when not known. */
  monthly: number | null;
  /** Coverage in dollars. */
  coverage: number;
}

export interface ApplicationChange {
  status: AppStatus;
  policyNumber: string;
  note: string;
}

export interface Application extends ApplicationInput, ApplicationChange {
  id: string;
  startedAt: string;
  updatedAt: string;
}
