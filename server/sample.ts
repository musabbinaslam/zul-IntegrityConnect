// Made-up data in the CSG shape, used only when no CSG_API_KEY is set.
// Carriers, plans and prices here are invented and are not real quotes.
import type { Condition, Question, QuoteInput } from '../shared/types.ts';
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

export function sampleRates(input: QuoteInput): CsgRatesResponse {
  const thousands = input.coverage / 1000;
  const factor = input.tobacco ? 1.4 : 1;
  const out: Required<CsgRatesResponse> = { eligible: [], ineligible: [], unknown: [] };
  for (const { per1000, declinesFor, ...plan } of PLANS) {
    const hit = input.conditions.find((c) => declinesFor.includes(c.categoryId));
    if (hit) {
      out.ineligible.push({ ...plan, modal_rates: [], reason: { messages: [`Likely Not Eligible due to ${hit.name}`] } });
      continue;
    }
    const month = Math.round(per1000 * thousands * factor);
    out.eligible.push({
      ...plan,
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
