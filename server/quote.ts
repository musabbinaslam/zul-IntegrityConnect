// Pure translation between our quote form and the CSG final expense API.
import {
  BILLING,
  COVERAGE_TYPES,
  RATE_CLASSES,
  TERM_YEARS,
  type AnswerValue,
  type PlanDetails,
} from '../shared/types.ts';
import type {
  Benefit,
  DeclinedPlan,
  PayMode,
  Plan,
  QuoteInput,
  QuoteResult,
} from '../shared/types.ts';

export interface CsgCarrier {
  id: number;
  name: string;
  am_best?: string | null;
  logo_url?: string | null;
  small_logo_url?: string | null;
  resource_url?: string | null;
}

interface CsgReason {
  messages?: string[];
  build?: boolean;
  min_age_not_met?: boolean;
  max_age_exceeded?: boolean;
  min_face_amount_not_met?: boolean;
  max_face_amount_exceeded?: boolean;
}

interface CsgRate {
  /** Missing on some declined plans. */
  id?: number;
  name: string;
  type: string;
  uw_type: string;
  carrier_id: number;
  modal_rates?: { type: string; rate: number; fee: number | null }[];
  reason?: CsgReason | null;
  product_id?: number | null;
  /** Pennies. */
  face_value?: number | null;
  rating_age?: number | null;
  rating_age_type?: string | null;
  billing_options?: string[];
  coverage_type?: string | null;
}

export interface CsgRatesResponse {
  eligible?: CsgRate[];
  ineligible?: CsgRate[];
  /** Close to what was asked for, but not an exact match. */
  alternative?: CsgRate[] | null;
  /** Plans CSG could not decide on. */
  unknown?: CsgRate[];
}

const STATE = /^[A-Z]{2}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Returns a message for the first problem found, or null when the input is usable. */
export function validateInput(input: QuoteInput): string | null {
  if (!input || typeof input !== 'object') return 'Missing quote details.';
  if (input.dob) {
    if (!DATE.test(input.dob) || Number.isNaN(Date.parse(input.dob))) return 'Enter a valid date of birth.';
  } else if (!(Number.isInteger(input.age) && input.age! >= 18 && input.age! <= 100)) {
    return 'Enter a valid date of birth or an age from 18 to 100.';
  }
  if (!STATE.test(input.state)) return 'Choose a state.';
  if (input.sex !== 'M' && input.sex !== 'F') return 'Choose a sex.';
  if (typeof input.tobacco !== 'boolean') return 'Answer the tobacco question.';
  if (input.premium !== undefined) {
    if (!(input.premium >= 5 && input.premium <= 5000)) return 'The monthly premium must be between $5 and $5,000.';
  } else if (!(input.coverage >= 1000 && input.coverage <= 2000000)) {
    return 'Coverage must be between $1,000 and $2,000,000.';
  }
  if (!input.quick) {
    if (!(input.heightIn! >= 36 && input.heightIn! <= 96)) return 'Enter a valid height.';
    if (!(input.weightLb! >= 50 && input.weightLb! <= 700)) return 'Enter a valid weight.';
  }
  if (!Array.isArray(input.conditions)) return 'Conditions are missing.';
  if (input.product !== undefined && !['fex', 'term', 'siul'].includes(input.product)) return 'Choose a product.';
  if (input.termYears !== undefined && !TERM_YEARS.includes(input.termYears as (typeof TERM_YEARS)[number])) return 'Choose a term length.';
  if (input.coverageTypes?.some((t) => !COVERAGE_TYPES.some(([value]) => value === t))) return 'Choose a coverage type.';
  if (input.rateClasses?.some((c) => !RATE_CLASSES.includes(c))) return 'Choose a rate class.';
  if (input.billing && !BILLING.some(([value]) => value === input.billing)) return 'Choose a payment type.';
  return null;
}

/** CSG takes Yes/No answers as booleans, several ticked answers as a list, and everything else as text. */
function toResponse(value: AnswerValue): string | boolean | (string | boolean)[] {
  if (Array.isArray(value)) return value.map((v) => toResponse(v) as string | boolean);
  if (value === 'true') return true;
  if (value === 'false') return false;
  return value;
}

const answered = (value: AnswerValue) => (Array.isArray(value) ? value.length > 0 : value !== '');

function coverageTypes(input: QuoteInput): string[] {
  if (input.product === 'siul') return ['SIMPLIFIED_IUL'];
  if (input.product === 'term') return input.termYears ? [`TERM_${input.termYears}`] : TERM_YEARS.map((y) => `TERM_${y}`);
  return input.coverageTypes?.length ? input.coverageTypes : ['LEVEL', 'GRADED_MODIFIED', 'GUARANTEED'];
}

export interface RatesRequest {
  us_state: string;
  dob?: string;
  age?: number;
  gender: 'M' | 'F';
  tobacco: boolean;
  desired_face_value?: number;
  desired_monthly_rate?: number;
  coverage_types: string[];
  rate_classes?: string[];
  billing_options?: string[];
  underwriting?: {
    user: { height?: number; weight?: number; us_state: string };
    conditions: { category_id: number; last_treatment_date?: string }[];
    questions: { question_id: number; category_id: number; response: unknown }[];
  };
}

export function buildRatesRequest(input: QuoteInput): RatesRequest {
  return {
    us_state: input.state,
    ...(input.dob ? { dob: input.dob } : { age: input.age }),
    gender: input.sex,
    tobacco: input.tobacco,
    // CSG takes pennies, and either a coverage amount or a monthly budget.
    ...(input.premium !== undefined
      ? { desired_monthly_rate: Math.round(input.premium * 100) }
      : { desired_face_value: Math.round(input.coverage * 100) }),
    coverage_types: coverageTypes(input),
    ...(input.rateClasses?.length ? { rate_classes: input.rateClasses } : {}),
    ...(input.billing ? { billing_options: [input.billing] } : {}),
    // A quick quote has no health or build, so CSG prices every plan without checking eligibility.
    ...(input.quick
      ? {}
      : {
          underwriting: {
            user: { height: input.heightIn, weight: input.weightLb, us_state: input.state },
            conditions: input.conditions.map((c) => ({
              category_id: c.categoryId,
              ...(c.lastTreatmentDate ? { last_treatment_date: c.lastTreatmentDate } : {}),
            })),
            questions: input.conditions.flatMap((c) =>
              c.answers
                .filter((a) => answered(a.value))
                .map((a) => ({ question_id: a.questionId, category_id: c.categoryId, response: toResponse(a.value) })),
            ),
          },
        }),
  };
}

function benefit(rate: CsgRate): Benefit {
  if (rate.type === 'TERM') return 'Term';
  if (rate.type === 'IUL') return 'Indexed universal life';
  if (rate.uw_type === 'GUARANTEED') return 'Guaranteed';
  if (rate.type === 'LEVEL') return 'Level';
  if (rate.type === 'GRADED') return 'Graded';
  if (rate.type === 'ROP') return 'Return of premium';
  return 'Other';
}

const UNDERWRITING: Record<string, string> = {
  FULL: 'Full underwriting',
  SIMPLIFIED: 'Health questions, no exam',
  GUARANTEED: 'No health questions',
};

/** CSG often leaves messages empty and only sets a flag, so read both. */
function reasons(reason: CsgReason | null | undefined): string[] {
  const out = [...(reason?.messages ?? [])];
  if (reason?.min_age_not_met) out.push('Client is under the minimum age for this plan.');
  if (reason?.max_age_exceeded) out.push('Client is over the maximum age for this plan.');
  if (reason?.min_face_amount_not_met) out.push('Coverage amount is below the minimum for this plan.');
  if (reason?.max_face_amount_exceeded) out.push('Coverage amount is above the maximum for this plan.');
  if (reason?.build && out.length === 0) out.push('Height and weight are outside the limits for this plan.');
  return out.length ? out : ['Not likely eligible'];
}

const AGE_BASIS: Record<string, string> = {
  AGE_LAST_BIRTHDAY: 'last birthday',
  AGE_NEAREST_BIRTHDAY: 'nearest birthday',
  AGE_NEXT_BIRTHDAY: 'next birthday',
};

export interface CsgProduct {
  rate_class?: string | null;
  commission_notes?: string | null;
  limits?: { min_amount?: number | null; max_amount?: number | null; min_age?: number | null; max_age?: number | null }[] | null;
  tags?: { display_name?: string; tag?: string; description?: string | null }[];
  billing_options?: string[];
}

/** The widest range across a product's limit rows. CSG amounts are pennies. */
export function normalizeProduct(product: CsgProduct): PlanDetails {
  const limits = product.limits ?? [];
  const pick = (values: (number | null | undefined)[], best: (...n: number[]) => number) => {
    const known = values.filter((v): v is number => typeof v === 'number');
    return known.length ? best(...known) : null;
  };
  const dollars = (cents: number | null) => (cents === null ? null : cents / 100);
  return {
    rateClass: product.rate_class ?? null,
    commissionNotes: product.commission_notes?.trim() || null,
    minAmount: dollars(pick(limits.map((l) => l.min_amount), Math.min)),
    maxAmount: dollars(pick(limits.map((l) => l.max_amount), Math.max)),
    minAge: pick(limits.map((l) => l.min_age), Math.min),
    maxAge: pick(limits.map((l) => l.max_age), Math.max),
    tags: (product.tags ?? []).map((t) => ({ name: t.display_name || t.tag || '', description: t.description ?? '' })).filter((t) => t.name),
    billing: product.billing_options ?? [],
  };
}

const MODES: PayMode[] = ['month', 'quarter', 'semiannual', 'annual'];

function prices(rate: CsgRate): Plan['prices'] {
  const out: Plan['prices'] = {};
  for (const modal of rate.modal_rates ?? []) {
    if (MODES.includes(modal.type as PayMode)) out[modal.type as PayMode] = modal.rate + (modal.fee ?? 0);
  }
  return out;
}

export function normalizeRates(
  response: CsgRatesResponse,
  carriers: Map<number, CsgCarrier>,
  sample = false,
): QuoteResult {
  const carrierName = (id: number) => carriers.get(id)?.name ?? `Carrier ${id}`;

  const plans = (rates: CsgRate[] | null | undefined): Plan[] =>
    (rates ?? [])
      .filter((rate) => rate.id !== undefined)
      .map((rate) => {
        const carrier = carriers.get(rate.carrier_id);
        return {
          id: rate.id!,
          carrierId: rate.carrier_id,
          carrier: carrierName(rate.carrier_id),
          logoUrl: carrier?.small_logo_url || carrier?.logo_url || null,
          portalUrl: carrier?.resource_url || null,
          amBest: carrier?.am_best && carrier.am_best !== 'n/a' ? carrier.am_best : null,
          name: rate.name,
          benefit: benefit(rate),
          underwriting: UNDERWRITING[rate.uw_type] ?? rate.uw_type,
          prices: prices(rate),
          productId: rate.product_id ?? null,
          faceValue: rate.face_value ? rate.face_value / 100 : null,
          ageUsed: rate.rating_age ?? null,
          ageBasis: rate.rating_age_type ? (AGE_BASIS[rate.rating_age_type] ?? null) : null,
          billing: rate.billing_options ?? [],
        };
      })
      .filter((plan) => plan.prices.month !== undefined)
      .sort((a, b) => a.prices.month! - b.prices.month!);
  const eligible = plans(response.eligible);
  const alternative = plans(response.alternative);

  const undecided = (response.unknown ?? []).map((rate) => ({
    carrier: carrierName(rate.carrier_id),
    name: rate.name,
    benefit: benefit(rate),
    reasons: rate.reason?.messages?.length ? rate.reason.messages : ['Eligibility not known. Check with the carrier.'],
  }));
  const declined: DeclinedPlan[] = (response.ineligible ?? [])
    .map((rate) => ({
      carrier: carrierName(rate.carrier_id),
      name: rate.name,
      benefit: benefit(rate),
      reasons: reasons(rate.reason),
    }))
    .concat(undecided)
    .sort((a, b) => a.carrier.localeCompare(b.carrier) || a.name.localeCompare(b.name));

  return { eligible, alternative, declined, sample };
}
