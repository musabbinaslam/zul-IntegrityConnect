// Pure translation between our quote form and the CSG final expense API.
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
  modal_rates?: { type: string; rate: number; fee: number }[];
  reason?: CsgReason | null;
}

export interface CsgRatesResponse {
  eligible?: CsgRate[];
  ineligible?: CsgRate[];
  /** Plans CSG could not decide on. */
  unknown?: CsgRate[];
}

const STATE = /^[A-Z]{2}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Returns a message for the first problem found, or null when the input is usable. */
export function validateInput(input: QuoteInput): string | null {
  if (!input || typeof input !== 'object') return 'Missing quote details.';
  if (!DATE.test(input.dob) || Number.isNaN(Date.parse(input.dob))) return 'Enter a valid date of birth.';
  if (!STATE.test(input.state)) return 'Choose a state.';
  if (input.sex !== 'M' && input.sex !== 'F') return 'Choose a sex.';
  if (typeof input.tobacco !== 'boolean') return 'Answer the tobacco question.';
  if (!(input.coverage >= 1000 && input.coverage <= 100000)) return 'Coverage must be between $1,000 and $100,000.';
  if (!(input.heightIn >= 36 && input.heightIn <= 96)) return 'Enter a valid height.';
  if (!(input.weightLb >= 50 && input.weightLb <= 700)) return 'Enter a valid weight.';
  if (!Array.isArray(input.conditions)) return 'Conditions are missing.';
  return null;
}

/** CSG takes Yes/No answers as booleans and everything else as text. */
function toResponse(value: string): string | boolean {
  if (value === 'true') return true;
  if (value === 'false') return false;
  return value;
}

export function buildRatesRequest(input: QuoteInput) {
  return {
    us_state: input.state,
    dob: input.dob,
    gender: input.sex,
    tobacco: input.tobacco,
    desired_face_value: Math.round(input.coverage * 100), // CSG takes pennies
    coverage_types: ['LEVEL', 'GRADED_MODIFIED', 'GUARANTEED'],
    underwriting: {
      user: { height: input.heightIn, weight: input.weightLb, us_state: input.state },
      conditions: input.conditions.map((c) => ({
        category_id: c.categoryId,
        ...(c.lastTreatmentDate ? { last_treatment_date: c.lastTreatmentDate } : {}),
      })),
      questions: input.conditions.flatMap((c) =>
        c.answers
          .filter((a) => a.value !== '')
          .map((a) => ({ question_id: a.questionId, category_id: c.categoryId, response: toResponse(a.value) })),
      ),
    },
  };
}

function benefit(rate: CsgRate): Benefit {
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

const MODES: PayMode[] = ['month', 'quarter', 'semiannual', 'annual'];

function prices(rate: CsgRate): Plan['prices'] {
  const out: Plan['prices'] = {};
  for (const modal of rate.modal_rates ?? []) {
    if (MODES.includes(modal.type as PayMode)) out[modal.type as PayMode] = modal.rate + modal.fee;
  }
  return out;
}

export function normalizeRates(
  response: CsgRatesResponse,
  carriers: Map<number, CsgCarrier>,
  sample = false,
): QuoteResult {
  const carrierName = (id: number) => carriers.get(id)?.name ?? `Carrier ${id}`;

  const eligible: Plan[] = (response.eligible ?? [])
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
      };
    })
    .filter((plan) => plan.prices.month !== undefined)
    .sort((a, b) => a.prices.month! - b.prices.month!);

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

  return { eligible, declined, sample };
}
