// The filters, sorting and price steps on the plans page. No page code here, so it can be tested on its own.
import type { Benefit, PayMode, Plan, Product } from '../shared/types.ts';

export interface Filters {
  benefit: Benefit | null;
  /** Only carriers the agent is appointed with. */
  mine: boolean;
  /** Empty means every carrier. */
  carriers: string[];
  /** Highest price in cents, for the chosen way of paying. */
  max: number | null;
  /** AM Best A or higher. */
  strong: boolean;
  /** BILLING values the plan must accept. */
  billing: string[];
}
export const NO_FILTERS: Filters = { benefit: null, mine: false, carriers: [], max: null, strong: false, billing: [] };

export type Sort = 'best' | 'rating' | 'name';
export interface View {
  pay: PayMode;
  appointed: string[];
  /** Quoting by monthly budget: plans cost about the same and differ in coverage. */
  byPremium: boolean;
}

const RATINGS = ['A++', 'A+', 'A', 'A-', 'B++', 'B+', 'B', 'B-', 'C++', 'C+', 'C', 'C-', 'D', 'E', 'F'];
/** 0 is the strongest. A missing or unknown rating comes last. */
export function ratingRank(amBest: string | null): number {
  const at = RATINGS.indexOf((amBest ?? '').trim().toUpperCase().split(/[\s(,]/)[0]);
  return at < 0 ? RATINGS.length : at;
}

/** Whether a plan is shown. `skip` leaves out one filter, so that filter's own choices can be counted. */
export function passes(plan: Plan, f: Filters, view: View, skip?: keyof Filters): boolean {
  const price = plan.prices[view.pay];
  if (price === undefined) return false;
  if (skip !== 'benefit' && f.benefit && plan.benefit !== f.benefit) return false;
  if (skip !== 'mine' && f.mine && !view.appointed.includes(plan.carrier)) return false;
  if (skip !== 'carriers' && f.carriers.length > 0 && !f.carriers.includes(plan.carrier)) return false;
  if (skip !== 'max' && f.max !== null && price > f.max) return false;
  if (skip !== 'strong' && f.strong && ratingRank(plan.amBest) > RATINGS.indexOf('A')) return false;
  if (skip !== 'billing' && !f.billing.every((b) => plan.billing?.includes(b))) return false;
  return true;
}

/** Cheapest first. By budget, most coverage first. */
const best = (view: View) => (a: Plan, b: Plan) =>
  (view.byPremium ? (b.faceValue ?? 0) - (a.faceValue ?? 0) : 0) || (a.prices[view.pay] ?? Infinity) - (b.prices[view.pay] ?? Infinity) || 0;

export function sortPlans(plans: Plan[], sort: Sort, view: View): Plan[] {
  const first = best(view);
  return [...plans].sort((a, b) =>
    (sort === 'rating' ? ratingRank(a.amBest) - ratingRank(b.amBest) : sort === 'name' ? a.carrier.localeCompare(b.carrier) : 0) || first(a, b));
}

export const bestOf = (plans: Plan[], view: View): Plan | undefined => sortPlans(plans, 'best', view)[0];

const range = (from: number, to: number, by: number) => Array.from({ length: (to - from) / by + 1 }, (_, i) => from + i * by);
const SMALL = [...range(5000, 50000, 5000), ...range(60000, 100000, 10000)];
const LARGE = [...range(25000, 100000, 25000), ...range(150000, 300000, 50000), 400000, 500000, 750000, 1000000, 1500000, 2000000];
const BUDGET = range(5, 5000, 5);

/** The next amount up or down from the current one, or null at the end of the range. */
export function stepAmount(product: Product, byPremium: boolean, now: number, up: boolean): number | null {
  const amounts = byPremium ? BUDGET : product === 'fex' ? SMALL : LARGE;
  return (up ? amounts.find((a) => a > now) : [...amounts].reverse().find((a) => a < now)) ?? null;
}
