import { describe, expect, it } from 'vitest';
import type { Plan } from '../shared/types.ts';
import { bestOf, NO_FILTERS, passes, ratingRank, sortPlans, stepAmount, type View } from './planFilters.ts';

const plan = (id: number, carrier: string, month: number, more: Partial<Plan> = {}): Plan => ({
  id, carrierId: id, carrier, logoUrl: null, portalUrl: null, amBest: 'A', name: `Plan ${id}`, benefit: 'Level', underwriting: '',
  prices: { month }, billing: [], ...more,
});
const view: View = { pay: 'month', appointed: ['Zed'], byPremium: false };
const plans = [
  plan(1, 'Zed', 7000, { billing: ['DEBIT_CARD'] }),
  plan(2, 'Able', 8000, { amBest: 'A-', benefit: 'Graded' }),
  plan(3, 'Mid', 9000, { amBest: 'A++', prices: { month: 9000, annual: 90000 }, billing: ['DEBIT_CARD', 'CREDIT_CARD'] }),
];
const ids = (f: Partial<typeof NO_FILTERS>, v = view, skip?: keyof typeof NO_FILTERS) =>
  plans.filter((p) => passes(p, { ...NO_FILTERS, ...f }, v, skip)).map((p) => p.id);

describe('plan filters', () => {
  it('shows everything until a filter is chosen', () => expect(ids({})).toEqual([1, 2, 3]));
  it('filters by each choice', () => {
    expect(ids({ benefit: 'Graded' })).toEqual([2]);
    expect(ids({ mine: true })).toEqual([1]);
    expect(ids({ carriers: ['Able', 'Mid'] })).toEqual([2, 3]);
    expect(ids({ max: 8000 })).toEqual([1, 2]);
    expect(ids({ strong: true })).toEqual([1, 3]);
    expect(ids({ billing: ['DEBIT_CARD', 'CREDIT_CARD'] })).toEqual([3]);
  });
  it('combines filters, and can leave one out to count its choices', () => {
    expect(ids({ benefit: 'Graded', max: 7500 })).toEqual([]);
    expect(ids({ benefit: 'Graded', max: 7500 }, view, 'benefit')).toEqual([1]);
  });
  it('leaves out plans with no price for the way of paying', () => expect(ids({}, { ...view, pay: 'annual' })).toEqual([3]));
  it('reads AM Best ratings, with unknown ones last', () => {
    expect(ratingRank('A+ (Superior)')).toBe(1);
    expect(ratingRank(null)).toBeGreaterThan(ratingRank('C'));
    expect(ratingRank('NR')).toBe(ratingRank(null));
  });
  it('sorts by price, strength and name', () => {
    expect(sortPlans(plans, 'best', view).map((p) => p.id)).toEqual([1, 2, 3]);
    expect(sortPlans(plans, 'rating', view).map((p) => p.id)).toEqual([3, 1, 2]);
    expect(sortPlans(plans, 'name', view).map((p) => p.id)).toEqual([2, 3, 1]);
  });
  it('puts the most coverage first when quoting by budget', () => {
    const budget = [plan(1, 'A', 5000, { faceValue: 9000 }), plan(2, 'B', 5000, { faceValue: 12000 })];
    expect(bestOf(budget, { ...view, byPremium: true })?.id).toBe(2);
  });
});

describe('stepAmount', () => {
  it('moves to the next round amount', () => {
    expect(stepAmount('fex', false, 15000, true)).toBe(20000);
    expect(stepAmount('fex', false, 12500, false)).toBe(10000);
    expect(stepAmount('term', false, 100000, true)).toBe(150000);
    expect(stepAmount('fex', true, 72, true)).toBe(75);
  });
  it('stops at both ends', () => {
    expect(stepAmount('fex', false, 5000, false)).toBeNull();
    expect(stepAmount('fex', false, 100000, true)).toBeNull();
  });
});
