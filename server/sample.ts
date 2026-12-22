// Made-up data in the CSG shape, used only when no CSG_API_KEY is set.
// Carriers, plans and prices here are invented and are not real quotes.
import type { Condition, PlanDetails, Question, QuoteInput } from '../shared/types.ts';
import type { CsgCarrier, CsgRatesResponse } from './quote.ts';

export const sampleCarriers = new Map<number, CsgCarrier>(
  [
    { id: 1, name: 'Sample Carrier A', am_best: 'A+' },
    { id: 2, name: 'Sample Carrier B', am_best: 'A' },
    { id: 3, name: 'Sample Carrier C', am_best: 'A-' },
    { id: 4, name: 'Sample Carrier D', am_best: 'A' },
  ].map((c) => [c.id, c]),
);

export const sampleConditions: Condition[] = [
  { id: 308, name: 'Diabetes' },
  { id: 302, name: 'Congestive Heart Failure (CHF)' },
];

const yesNo = [
  { label: 'Yes', value: 'true' },
  { label: 'No', value: 'false' },
];

export const sampleQuestions: Record<number, Question[]> = {
  308: [
    { id: 700, label: 'Date of Last Treatment?', type: 'DATE', tag: 'last_date_of_treatment', options: [] },
    { id: 710, label: 'Are you insulin dependent?', type: 'RADIO', tag: 'insulin_dependent', options: yesNo },
    { id: 706, label: 'Are you taking 3 or more medications?', type: 'RADIO', tag: 'three_medications', options: yesNo },
    {
      id: 720,
      label: 'Check any complications that apply',
      type: 'CHECKBOX',
      tag: 'complications',
      options: [
        { label: 'Neuropathy', value: 'neuropathy' },
        { label: 'Retinopathy', value: 'retinopathy' },
        { label: 'Kidney disease', value: 'nephropathy' },
        { label: 'Amputation', value: 'amputation' },
      ],
    },
  ],
  302: [{ id: 700, label: 'Date of Last Treatment?', type: 'DATE', tag: 'last_date_of_treatment', options: [] }],
};

const PLANS = [
  { id: 101, name: 'Preferred', type: 'LEVEL', uw_type: 'SIMPLIFIED', carrier_id: 1, per1000: 440, declinesFor: [302] },
  { id: 102, name: 'Immediate Benefit', type: 'LEVEL', uw_type: 'SIMPLIFIED', carrier_id: 2, per1000: 470, declinesFor: [302, 308] },
  { id: 103, name: 'Select Level', type: 'LEVEL', uw_type: 'SIMPLIFIED', carrier_id: 3, per1000: 520, declinesFor: [302] },
  { id: 104, name: 'Select Graded', type: 'GRADED', uw_type: 'SIMPLIFIED', carrier_id: 3, per1000: 690, declinesFor: [] },
  { id: 105, name: 'Guaranteed Life', type: 'GRADED', uw_type: 'GUARANTEED', carrier_id: 4, per1000: 770, declinesFor: [] },
];
const TERM_PLANS = [
  { id: 201, name: 'Simple Term', type: 'TERM', uw_type: 'SIMPLIFIED', carrier_id: 1, per1000: 38, declinesFor: [302] },
  { id: 202, name: 'Express Term', type: 'TERM', uw_type: 'SIMPLIFIED', carrier_id: 2, per1000: 44, declinesFor: [302, 308] },
  { id: 203, name: 'Term Select', type: 'TERM', uw_type: 'SIMPLIFIED', carrier_id: 4, per1000: 51, declinesFor: [302] },
];
const SIUL_PLANS = [
  { id: 301, name: 'Express Index UL', type: 'IUL', uw_type: 'SIMPLIFIED', carrier_id: 2, per1000: 95, declinesFor: [302] },
  { id: 302, name: 'Simple Index UL', type: 'IUL', uw_type: 'SIMPLIFIED', carrier_id: 3, per1000: 108, declinesFor: [302, 308] },
];
const BILLING_BY_CARRIER: Record<number, string[]> = {
  1: ['SOCIAL_SECURITY_DIRECT', 'CREDIT_CARD', 'DEBIT_CARD'],
  2: ['SOCIAL_SECURITY_DIRECT', 'DIRECT_EXPRESS_CARD'],
  3: ['CREDIT_CARD', 'ONLINE_ONLY_BANK'],
  4: ['SOCIAL_SECURITY_DIRECT', 'DIRECT_EXPRESS_CARD', 'CREDIT_CARD', 'DEBIT_CARD', 'ONLINE_ONLY_BANK'],
};

function ageFrom(input: QuoteInput): number {
  if (!input.dob) return input.age ?? 60;
  const born = new Date(`${input.dob}T00:00:00`);
  const now = new Date();
  const had = now.getMonth() > born.getMonth() || (now.getMonth() === born.getMonth() && now.getDate() >= born.getDate());
  return now.getFullYear() - born.getFullYear() - (had ? 0 : 1);
}

export function sampleRates(input: QuoteInput): CsgRatesResponse {
  const factor = input.tobacco ? 1.4 : 1;
  const age = ageFrom(input);
  const wanted = input.coverageTypes?.length ? input.coverageTypes : ['LEVEL', 'GRADED_MODIFIED', 'GUARANTEED'];
  const list =
    input.product === 'term'
      ? TERM_PLANS
      : input.product === 'siul'
        ? SIUL_PLANS
        : PLANS.filter((p) =>
            p.uw_type === 'GUARANTEED' ? wanted.includes('GUARANTEED') : p.type === 'GRADED' ? wanted.includes('GRADED_MODIFIED') : wanted.includes('LEVEL'),
          );
  const out: Required<CsgRatesResponse> = { eligible: [], ineligible: [], unknown: [], alternative: [] };
  for (const { per1000, declinesFor, ...plan } of list) {
    if (input.billing && !BILLING_BY_CARRIER[plan.carrier_id].includes(input.billing)) continue;
    const hit = input.quick ? undefined : input.conditions.find((c) => declinesFor.includes(c.categoryId));
    if (hit) {
      out.ineligible.push({ ...plan, modal_rates: [], reason: { messages: [`Likely Not Eligible due to ${hit.name}`] } });
      continue;
    }
    // Quoting by premium: work back to the coverage that budget buys, to the nearest $500.
    const coverage =
      input.premium !== undefined
        ? Math.max(1000, Math.floor(((input.premium * 100 - 300) / (per1000 * factor)) * 2) * 500)
        : input.coverage;
    const month = Math.round(per1000 * (coverage / 1000) * factor);
    out.eligible.push({
      ...plan,
      name: plan.type === 'TERM' && input.termYears ? `${plan.name} ${input.termYears}` : plan.name,
      product_id: plan.id,
      face_value: coverage * 100,
      rating_age: plan.carrier_id === 2 ? age + 1 : age,
      rating_age_type: plan.carrier_id === 2 ? 'AGE_NEAREST_BIRTHDAY' : 'AGE_LAST_BIRTHDAY',
      billing_options: BILLING_BY_CARRIER[plan.carrier_id],
      modal_rates: [
        { type: 'month', rate: month, fee: 300 },
        { type: 'quarter', rate: Math.round(month * 2.95), fee: 900 },
        { type: 'semiannual', rate: Math.round(month * 5.8), fee: 1800 },
        { type: 'annual', rate: Math.round(month * 11.2), fee: 3600 },
      ],
    });
  }
  return out;
}

/** Made-up policy details for the sample plans. */
export function sampleProduct(productId: number): PlanDetails {
  const plan = [...PLANS, ...TERM_PLANS, ...SIUL_PLANS].find((p) => p.id === productId);
  const term = plan?.type === 'TERM';
  return {
    rateClass: productId % 2 ? 'Preferred' : 'Standard',
    commissionNotes: productId % 3 === 0 ? 'Sample note: commission is reduced above age 80.' : null,
    minAmount: term ? 25000 : 2000,
    maxAmount: term ? 500000 : productId % 2 ? 50000 : 35000,
    minAge: term ? 18 : 45,
    maxAge: term ? 70 : 85,
    tags: [],
    billing: BILLING_BY_CARRIER[plan?.carrier_id ?? 4],
    sample: true,
  };
}

/** Made-up medicines, each pointing at a sample condition. */
export const sampleMedications: Record<string, number[]> = {
  Metformin: [308],
  'Insulin glargine': [308],
  Furosemide: [302],
  Carvedilol: [302],
  Lisinopril: [],
  Atorvastatin: [],
};
