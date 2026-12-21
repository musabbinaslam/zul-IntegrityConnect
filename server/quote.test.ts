import { describe, expect, it } from 'vitest';
import { buildRatesRequest, normalizeRates, validateInput, type CsgCarrier } from './quote.ts';
import type { QuoteInput } from '../shared/types.ts';

const input: QuoteInput = {
  firstName: 'Robert',
  lastName: 'Miles',
  dob: '1965-08-15',
  state: 'TX',
  sex: 'M',
  tobacco: false,
  coverage: 15000,
  heightIn: 70,
  weightLb: 190,
  conditions: [
    {
      categoryId: 308,
      name: 'Diabetes',
      lastTreatmentDate: '2026-11-01',
      answers: [
        { questionId: 700, value: '2026-11-01' },
        { questionId: 710, value: 'false' },
        { questionId: 706, value: '' },
      ],
    },
  ],
};

describe('buildRatesRequest', () => {
  it('sends pennies, inches and typed answers', () => {
    const body = buildRatesRequest(input);
    expect(body.desired_face_value).toBe(1500000);
    expect(body.gender).toBe('M');
    expect(body.underwriting.user).toEqual({ height: 70, weight: 190, us_state: 'TX' });
    expect(body.underwriting.conditions).toEqual([{ category_id: 308, last_treatment_date: '2026-11-01' }]);
    expect(body.underwriting.questions).toEqual([
      { question_id: 700, category_id: 308, response: '2026-11-01' },
      { question_id: 710, category_id: 308, response: false },
    ]);
  });

  it('leaves out the treatment date when there is none', () => {
    const body = buildRatesRequest({ ...input, conditions: [{ categoryId: 302, name: 'CHF', answers: [] }] });
    expect(body.underwriting.conditions).toEqual([{ category_id: 302 }]);
  });
});

describe('validateInput', () => {
  it('accepts a complete input', () => expect(validateInput(input)).toBeNull());
  it('rejects a bad state', () => expect(validateInput({ ...input, state: 'Texas' })).toMatch(/state/));
  it('rejects a missing height', () => expect(validateInput({ ...input, heightIn: NaN })).toMatch(/height/));
});

describe('normalizeRates', () => {
  const carriers = new Map<number, CsgCarrier>([
    [1, { id: 1, name: 'Alpha Life', am_best: 'A', small_logo_url: null, logo_url: 'https://x/logo.jpg', resource_url: 'https://x/agents' }],
  ]);
  const rate = (over: object) => ({
    id: 1, name: 'Plan', type: 'LEVEL', uw_type: 'SIMPLIFIED', carrier_id: 1,
    modal_rates: [{ type: 'month', rate: 6175, fee: 315 }, { type: 'annual', rate: 68610, fee: 3500 }],
    ...over,
  });

  it('adds rate and fee, sorts by monthly price and fills in the carrier', () => {
    const result = normalizeRates(
      { eligible: [rate({ id: 2, modal_rates: [{ type: 'month', rate: 9000, fee: 0 }] }), rate({ id: 1 })] },
      carriers,
    );
    expect(result.eligible.map((p) => p.id)).toEqual([1, 2]);
    expect(result.eligible[0]).toMatchObject({
      carrier: 'Alpha Life', amBest: 'A', logoUrl: 'https://x/logo.jpg', portalUrl: 'https://x/agents',
      benefit: 'Level', underwriting: 'Health questions, no exam', prices: { month: 6490, annual: 72110 },
    });
  });

  it('labels guaranteed and graded plans and drops plans with no monthly price', () => {
    const result = normalizeRates(
      { eligible: [rate({ id: 3, uw_type: 'GUARANTEED', type: 'GRADED' }), rate({ id: 4, type: 'ROP' }), rate({ id: 5, modal_rates: [] })] },
      carriers,
    );
    expect(result.eligible.map((p) => p.benefit)).toEqual(['Guaranteed', 'Return of premium']);
  });

  it('carries the decline reasons and names unknown carriers by id', () => {
    const result = normalizeRates(
      { ineligible: [rate({ carrier_id: 9, modal_rates: [], reason: { messages: ['Likely Not Eligible due to Diabetes'] } }), rate({ reason: { messages: [] } })] },
      carriers,
    );
    expect(result.declined).toEqual([
      { carrier: 'Alpha Life', name: 'Plan', benefit: 'Level', reasons: ['Not likely eligible'] },
      { carrier: 'Carrier 9', name: 'Plan', benefit: 'Level', reasons: ['Likely Not Eligible due to Diabetes'] },
    ]);
  });

  it('turns reason flags into words when CSG sends no message, even without a plan id', () => {
    const result = normalizeRates(
      {
        ineligible: [
          rate({ id: undefined, name: 'Old', reason: { messages: [], max_age_exceeded: true } }),
          rate({ name: 'Big', reason: { messages: [], max_face_amount_exceeded: true } }),
          rate({ name: 'Tall', reason: { messages: ['Height is above maximum allowed height.'], build: true } }),
        ],
      },
      carriers,
    );
    expect(result.declined.map((p) => p.reasons)).toEqual([
      ['Coverage amount is above the maximum for this plan.'],
      ['Client is over the maximum age for this plan.'],
      ['Height is above maximum allowed height.'],
    ]);
  });

  it('lists plans CSG could not decide on with the declined ones', () => {
    const result = normalizeRates(
      { eligible: [], ineligible: [], unknown: [{ name: 'Maybe Plan', type: 'LEVEL', uw_type: 'SIMPLIFIED', carrier_id: 9 }] } as never,
      new Map(),
    );
    expect(result.declined).toEqual([
      { carrier: 'Carrier 9', name: 'Maybe Plan', benefit: 'Level', reasons: ['Eligibility not known. Check with the carrier.'] },
    ]);
  });
});
