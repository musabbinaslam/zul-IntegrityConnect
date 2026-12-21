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
