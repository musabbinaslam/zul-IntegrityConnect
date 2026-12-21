// Shapes shared by the server and the browser.

export type Benefit = 'Level' | 'Graded' | 'Return of premium' | 'Guaranteed' | 'Other';
export type PayMode = 'month' | 'quarter' | 'semiannual' | 'annual';

export interface Answer {
  questionId: number;
  /** Raw value from the form: a date (YYYY-MM-DD) or an option value. */
  value: string;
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
  dob: string; // YYYY-MM-DD
  state: string; // two-letter code
  sex: 'M' | 'F';
  tobacco: boolean;
  coverage: number; // dollars
  heightIn: number;
  weightLb: number;
  conditions: ConditionInput[];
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
}

export interface DeclinedPlan {
  carrier: string;
  name: string;
  benefit: Benefit;
  reasons: string[];
}

export interface QuoteResult {
  eligible: Plan[];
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
  answers: Record<string, string>;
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

export interface ClientRecord extends ClientBody {
  intake?: Intake | null;
  medical?: Medical | null;
  applications?: Application[];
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

/** What the platform hands to the autofill extension when the agent clicks Apply. */
export interface Handoff {
  firstName: string;
  lastName: string;
  dob: string; // YYYY-MM-DD
  state: string; // two-letter code
  sex: 'M' | 'F';
  tobacco: boolean;
  heightIn: number;
  weightLb: number;
  coverage: number; // dollars
  plan: { carrier: string; name: string } | null;
}

// ---- Forms the agent builds and sends to clients ----

/** Fields that feed the quote directly. */
export type StandardKey = 'firstName' | 'lastName' | 'dob' | 'state' | 'sex' | 'tobacco' | 'coverage' | 'build' | 'conditions';
/** The agent's own questions. Answers are kept on the client but do not affect quotes. */
export type CustomType = 'text' | 'yesno' | 'dropdown' | 'date';

export interface FormField {
  id: string;
  /** A StandardKey, or "custom". */
  key: StandardKey | 'custom';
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
  values: Record<string, string | BuildAnswer | SavedCondition[]>;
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
