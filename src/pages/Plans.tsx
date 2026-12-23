import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { BILLING, type AgentSettings, type Benefit, type Handoff, type PayMode, type Plan, type PlanDetails, type QuoteResult } from '../../shared/types.ts';
import { getPlanDetails, getSettings, saveSettings } from '../api.ts';
import { bestOf, NO_FILTERS, passes, sortPlans, stepAmount, type Filters, type Sort, type View } from '../planFilters.ts';
import { missingDetails } from '../../shared/details.ts';
import { draftAge, healthHistory, money, PRODUCTS, quoteTarget, STATES, toInput, type Draft } from '../form.ts';

const PAY: [PayMode, string, string][] = [
  ['month', 'Monthly', 'a month'],
  ['quarter', 'Quarterly', 'a quarter'],
  ['semiannual', '6 months', 'every 6 months'],
  ['annual', 'Yearly', 'a year'],
];
const BENEFITS: Benefit[] = ['Level', 'Graded', 'Return of premium', 'Guaranteed', 'Term', 'Indexed universal life', 'Other'];
const BENEFIT_NOTE: Record<Benefit, string> = {
  Level: 'Full benefit from day one',
  Graded: 'Reduced benefit in the first years',
  'Return of premium': 'Premiums returned if death is in the first years',
  Guaranteed: 'No health questions',
  Term: 'Covers a set number of years',
  'Indexed universal life': 'Permanent cover with cash value',
  Other: '',
};
const MAX_COMPARE = 3;
/** One CSG request is spent per change, so a run of clicks on + or - waits for the last one. */
const REQUOTE_WAIT_MS = 700;
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
const usd = (n: number) => `$${n.toLocaleString('en-US')}`;
const billingNames = (values: string[]) => values.map((v) => BILLING.find(([value]) => value === v)?.[1] ?? v);

type Details = PlanDetails | 'loading' | 'failed';

/** Policy details are fetched one plan at a time, only when the agent asks to see them. */
function useDetails() {
  const [details, setDetails] = useState<Record<number, Details>>({});
  function need(plan: Plan) {
    const id = plan.productId;
    if (!id || details[id]) return;
    setDetails((now) => ({ ...now, [id]: 'loading' }));
    getPlanDetails(id)
      .then((found) => setDetails((now) => ({ ...now, [id]: found })))
      .catch(() => setDetails((now) => ({ ...now, [id]: 'failed' })));
  }
  return { details, need };
}

export function Plans({ draft, result, onEdit, onRequote, notice, onApply }: {
  draft: Draft;
  result: QuoteResult;
  onEdit: () => void;
  /** Quotes again with a changed amount. Resolves to what went wrong, or null. */
  onRequote: (draft: Draft) => Promise<string | null>;
  notice: string | null;
  /** Records the application on the client. Resolves to a sentence for the agent, or null to say nothing. */
  onApply?: (plan: Plan) => Promise<string | null>;
}) {
  const [pay, setPay] = useState<PayMode>('month');
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [sort, setSort] = useState<Sort>('best');
  const [find, setFind] = useState('');
  const [settings, setSettings] = useState<AgentSettings | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [picked, setPicked] = useState<number[]>([]);
  const [comparing, setComparing] = useState(false);
  const { details, need } = useDetails();
  const byPremium = draft.quoteBy === 'premium';

  useEffect(() => {
    getSettings().then(setSettings).catch(() => setSettings(null));
  }, []);
  const appointed = settings?.appointed ?? [];

  function setAppointed(carrier: string, on: boolean) {
    if (!settings) return;
    const next = { ...settings, appointed: on ? [...appointed, carrier] : appointed.filter((c) => c !== carrier) };
    setSettings(next);
    saveSettings(next).catch(() => setSettings(settings));
  }

  // The amount the agent has stepped to but which is not quoted yet.
  const [want, setWant] = useState<number | null>(null);
  const [updating, setUpdating] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const amount = Number(byPremium ? draft.premium : draft.coverage);
  const target = want ?? amount;
  const down = stepAmount(draft.product, byPremium, target, false);
  const up = stepAmount(draft.product, byPremium, target, true);

  function step(to: number | null) {
    if (to === null || updating) return;
    setFailed(null);
    setWant(to === amount ? null : to);
  }
  useEffect(() => {
    if (want === null) return;
    const timer = setTimeout(async () => {
      setUpdating(true);
      const problem = await onRequote({ ...draft, [byPremium ? 'premium' : 'coverage']: String(want) });
      if (problem) setFailed(`${problem} These are still the plans for ${quoteTarget(draft)}.`);
      else setFilters((now) => ({ ...now, max: null }));
      setWant(null);
      setUpdating(false);
    }, REQUOTE_WAIT_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [want]);
  const stale = want !== null;

  const view: View = { pay, appointed, byPremium };
  const active: Filters = { ...filters, mine: filters.mine && appointed.length > 0 };
  const change = (next: Partial<Filters>) => setFilters((now) => ({ ...now, ...next }));
  const payLabel = PAY.find(([mode]) => mode === pay)![2];
  const coverageOf = (plan: Plan) => usd(plan.faceValue ?? Number(draft.coverage));
  /** What makes a plan stand out: its price, or its coverage when quoting by budget. */
  const headline = (plan: Plan) => (byPremium ? coverageOf(plan) : money(plan.prices[pay]!));

  const priced = result.eligible.filter((p) => p.prices[pay] !== undefined);
  const unpriced = result.eligible.length - priced.length;
  const shown = sortPlans(priced.filter((p) => passes(p, active, view)), sort, view);
  const lead = bestOf(shown, view);
  const alternative = result.alternative ?? [];
  const benefits = BENEFITS.filter((b) => priced.some((p) => p.benefit === b));
  const carriers = useMemo(() => [...new Set(result.eligible.map((p) => p.carrier))].sort((a, b) => a.localeCompare(b)), [result]);
  const found = carriers.filter((c) => c.toLowerCase().includes(find.trim().toLowerCase()));
  const ways = BILLING.filter(([value]) => priced.some((p) => p.billing?.includes(value)));
  const cents = priced.map((p) => p.prices[pay]!);
  const low = Math.floor(Math.min(...cents) / 100);
  const high = Math.ceil(Math.max(...cents) / 100);

  const chips: [string, () => void][] = [
    ...(active.benefit ? [[active.benefit, () => change({ benefit: null })] as [string, () => void]] : []),
    ...(active.mine ? [['My carriers', () => change({ mine: false })] as [string, () => void]] : []),
    ...active.carriers.map((c) => [c, () => change({ carriers: active.carriers.filter((x) => x !== c) })] as [string, () => void]),
    ...(active.max !== null ? [[`Up to ${usd(active.max / 100)} ${payLabel}`, () => change({ max: null })] as [string, () => void]] : []),
    ...(active.strong ? [['AM Best A or higher', () => change({ strong: false })] as [string, () => void]] : []),
    ...active.billing.map((b) => [billingNames([b])[0], () => change({ billing: active.billing.filter((x) => x !== b) })] as [string, () => void]),
  ];
  const extra = active.billing.length + (active.strong ? 1 : 0);

  const name = `${draft.firstName} ${draft.lastName}`.trim();
  const stateName = STATES.find(([code]) => code === draft.state)?.[1] ?? draft.state;
  const facts = [
    draftAge(draft),
    draft.sex === 'M' ? 'male' : 'female',
    stateName,
    draft.tobacco === 'yes' ? 'tobacco' : 'non-tobacco',
  ].join(', ');
  const product = PRODUCTS.find(([value]) => value === draft.product)![1];
  const [applied, setApplied] = useState<{ plan: Plan; extension: boolean; tracked: string | null } | null>(null);

  const application = { ...draft.details, zip: draft.details.zip || draft.zip, health: healthHistory(draft) };
  const missing = missingDetails(application, draft.tobacco === 'yes');

  function apply(plan: Plan) {
    const input = toInput(draft);
    const client: Handoff = {
      firstName: input.firstName,
      lastName: input.lastName,
      dob: input.dob,
      ...(input.dob ? {} : { age: input.age }),
      state: input.state,
      sex: input.sex,
      tobacco: input.tobacco,
      heightIn: input.heightIn ?? 0,
      weightLb: input.weightLb ?? 0,
      coverage: plan.faceValue ?? input.coverage,
      plan: { carrier: plan.carrier, name: plan.name },
      payEvery: pay,
      details: application,
    };
    // The extension marks our page when it is installed and listens for this message.
    const extension = document.documentElement.hasAttribute('data-quote-autofill');
    if (extension) window.postMessage({ type: 'quote-autofill:handoff', client }, location.origin);
    if (plan.portalUrl) window.open(plan.portalUrl, '_blank', 'noopener');
    setApplied({ plan, extension, tracked: null });
    setComparing(false);
    window.scrollTo(0, 0);
    onApply?.(plan).then((tracked) => setApplied((now) => (now?.plan === plan ? { ...now, tracked } : now)));
  }

  const toggle = <T,>(list: T[], item: T) => (list.includes(item) ? list.filter((x) => x !== item) : [...list, item]);
  const compared = picked.map((id) => result.eligible.find((p) => p.id === id)).filter((p): p is Plan => Boolean(p));

  if (comparing && compared.length >= 2) {
    return (
      <Compare plans={compared} pay={pay} payLabel={payLabel} details={details} need={need} appointed={appointed}
        coverageOf={coverageOf} title={name || 'Plans'} subtitle={`${quoteTarget(draft)}, ${product.toLowerCase()}`}
        onBack={() => setComparing(false)} onApply={apply} />
    );
  }

  return (
    <div className="page">
      <header className="page-head row">
        <div>
          <p className="eyebrow">{product}</p>
          <h1>{name ? `Plans for ${name}` : 'Plans'}</h1>
          <p className="muted plan-facts">
            <span>{facts}</span>
            <span>{draft.conditions.length > 0 ? draft.conditions.map((c) => c.name).join(', ') : 'No conditions'}</span>
            <button type="button" className="link" disabled={updating} onClick={onEdit}>Edit answers</button>
          </p>
        </div>
        <div className="plan-sets">
          <div className="field">
            <span className="label" id="amount-label">{byPremium ? 'Monthly budget' : 'Coverage'}</span>
            <div className="stepper" role="group" aria-labelledby="amount-label">
              <button type="button" aria-label={down === null ? 'Lowest amount' : `Change to ${usd(down)}`} aria-disabled={down === null || updating} onClick={() => step(down)}>−</button>
              <output aria-live="polite">{usd(target)}</output>
              <button type="button" aria-label={up === null ? 'Highest amount' : `Change to ${usd(up)}`} aria-disabled={up === null || updating} onClick={() => step(up)}>+</button>
            </div>
          </div>
          <div className="field">
            <span className="label" id="pay-label">Client pays</span>
            <div className="switch" role="group" aria-labelledby="pay-label">
              {PAY.map(([mode, label]) => (
                <button key={mode} type="button" aria-pressed={pay === mode} onClick={() => { setPay(mode); change({ max: null }); }}>{label}</button>
              ))}
            </div>
          </div>
        </div>
      </header>

      {result.sample && (
        <p className="notice" role="status">
          Sample data. These carriers and prices are made up. Add the CSG key on the server to see real plans.
        </p>
      )}

      {result.usage && (
        <p className="notice" role="status">
          Test key: {result.usage.used} of {result.usage.limit} CSG requests used.
        </p>
      )}

      {notice && <p className="notice" role="status">{notice}</p>}

      <div role="status" className="plan-status">
        {failed && <p className="notice">{failed}</p>}
        {applied && (
          <p className={applied.extension ? 'notice good' : 'notice'}>
            {applied.extension
              ? `${name || 'This client'} is ready in the autofill extension. ${applied.plan.portalUrl ? `${applied.plan.carrier}'s agent site opened in a new tab: sign in` : `Open ${applied.plan.carrier}'s agent site, sign in`}, go to the application page, then click the Quote Autofill icon and choose "Fill this application".`
              : `The autofill extension was not found in this browser, so nothing will be filled in for you.${applied.plan.portalUrl ? ` ${applied.plan.carrier}'s agent site opened in a new tab.` : ''} Install the extension, reload this page and click Apply again.`}
            {applied.tracked && ` ${applied.tracked}`}
            {applied.extension && missing.length > 0 && ` Still empty on your form, so you would type them yourself: ${missing.join(', ')}. To have them filled, add them under Edit answers, see plans and click Apply again.`}
          </p>
        )}
      </div>

      {benefits.length > 1 && (
        <div className="kinds" role="group" aria-label="Benefit type">
          {[null, ...benefits].map((b) => {
            const group = priced.filter((p) => passes(p, active, view, 'benefit') && (!b || p.benefit === b));
            const top = bestOf(group, view);
            return (
              <button key={b ?? 'all'} type="button" aria-pressed={active.benefit === b} onClick={() => change({ benefit: b })}>
                <strong>{b ?? 'All plans'}</strong>
                <span className="note">{b ? BENEFIT_NOTE[b] : 'Every benefit type'}</span>
                <span className="price">{top ? headline(top) : 'None'}</span>
                <span className="note">{top ? `${byPremium ? 'Most' : 'Lowest'} of ${plural(group.length, 'plan')}` : 'With these filters'}</span>
              </button>
            );
          })}
        </div>
      )}

      <section className="plan-list" aria-label="Plans" aria-busy={stale}>
        {priced.length > 0 && (
          <div className="filter-bar">
            {settings && (appointed.length > 0 ? (
              <button type="button" className={active.mine ? 'pill on' : 'pill'} aria-pressed={active.mine} onClick={() => change({ mine: !active.mine })}>My carriers only</button>
            ) : (
              <Link className="pill" to="/carriers">Choose my carriers</Link>
            ))}
            {carriers.length > 1 && (
              <FilterMenu label={active.carriers.length === 0 ? 'Carrier' : active.carriers.length === 1 ? active.carriers[0] : `${active.carriers.length} carriers`}
                name="Carriers" on={active.carriers.length > 0} onClear={() => change({ carriers: [] })} onOpen={() => setFind('')}>
                {carriers.length > 6 && (
                  <div className="menu-top">
                    <input type="search" aria-label="Find a carrier" placeholder="Find a carrier" value={find} onChange={(e) => setFind(e.target.value)} />
                  </div>
                )}
                <div className="menu-list">
                  {found.map((c) => {
                    const top = bestOf(priced.filter((p) => p.carrier === c && passes(p, active, view, 'carriers')), view);
                    return (
                      <label key={c} className="menu-row">
                        <input type="checkbox" checked={active.carriers.includes(c)} onChange={() => change({ carriers: toggle(active.carriers, c) })} />
                        <span>{c}</span>
                        <span className="muted small">{top ? `${byPremium ? 'up to' : 'from'} ${headline(top)}` : 'none'}</span>
                      </label>
                    );
                  })}
                  {found.length === 0 && <p className="menu-top muted small">No carrier with that name.</p>}
                </div>
              </FilterMenu>
            )}
            {!byPremium && high - low > 1 && (
              <FilterMenu label={active.max === null ? 'Price' : `Up to ${usd(active.max / 100)}`} name="Highest price" on={active.max !== null} onClear={() => change({ max: null })}>
                <div className="menu-top">
                  <label className="strong" htmlFor="max-price">{active.max === null ? 'Any price' : `Up to ${usd(active.max / 100)} ${payLabel}`}</label>
                  <input id="max-price" type="range" min={low} max={high} step={1} value={active.max === null ? high : active.max / 100}
                    aria-valuetext={active.max === null ? 'Any price' : `Up to ${usd(active.max / 100)} ${payLabel}`}
                    onChange={(e) => change({ max: Number(e.target.value) >= high ? null : Number(e.target.value) * 100 })} />
                  <p className="menu-ends muted small"><span>{usd(low)}</span><span>{usd(high)}</span></p>
                </div>
              </FilterMenu>
            )}
            <FilterMenu label={extra ? `More filters (${extra})` : 'More filters'} name="More filters" on={extra > 0} onClear={() => change({ strong: false, billing: [] })}>
              <fieldset className="menu-group">
                <legend>Carrier strength</legend>
                <label className="menu-row">
                  <input type="checkbox" checked={active.strong} onChange={() => change({ strong: !active.strong })} />
                  <span>AM Best A or higher</span>
                </label>
              </fieldset>
              {ways.length > 0 && (
                <fieldset className="menu-group">
                  <legend>Client can pay with</legend>
                  {ways.map(([value, label]) => (
                    <label key={value} className="menu-row">
                      <input type="checkbox" checked={active.billing.includes(value)} onChange={() => change({ billing: toggle(active.billing, value) })} />
                      <span>{label}</span>
                      <span className="muted small">{plural(priced.filter((p) => passes(p, active, view, 'billing') && p.billing?.includes(value)).length, 'plan')}</span>
                    </label>
                  ))}
                </fieldset>
              )}
            </FilterMenu>
            <label className="sort">
              Sort by
              <select value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
                <option value="best">{byPremium ? 'Most coverage' : 'Lowest price'}</option>
                <option value="rating">Strongest carrier</option>
                <option value="name">Carrier, A to Z</option>
              </select>
            </label>
          </div>
        )}

        <div className="active-filters">
          <h2 role="status">
            {stale
              ? `Getting prices for ${usd(target)}${byPremium ? ' a month' : ''}…`
              : chips.length > 0 ? `${shown.length} of ${plural(priced.length, 'plan')}` : `${plural(priced.length, 'plan')} likely eligible`}
          </h2>
          {chips.map(([label, remove]) => (
            <button key={label} type="button" className="filter-chip" aria-label={`Remove filter: ${label}`} onClick={remove}>{label} <Cross /></button>
          ))}
          {chips.length > 0 && <button type="button" className="link" onClick={() => setFilters(NO_FILTERS)}>Clear all</button>}
          {unpriced > 0 && <span className="muted small">{plural(unpriced, 'more plan')} without a price for this way of paying.</span>}
        </div>

        {shown.length === 0 && (
          <div className="card pad no-plans">
            {priced.length > 0 ? (
              <>
                <p><strong>No plan matches all of these filters.</strong></p>
                <button type="button" className="btn" onClick={() => setFilters(NO_FILTERS)}>Clear filters</button>
              </>
            ) : (
              <p className="muted">
                {unpriced > 0
                  ? 'No plan has a price for this way of paying. Choose another one at the top.'
                  : result.declined.length + alternative.length === 0
                    ? `The quote service sent back no plans at all for this search, so this is not about the health answers. ${byPremium ? 'Try quoting by coverage amount instead of monthly premium' : 'Try another coverage amount'}, and set coverage type, payment type and rate class back to "any".`
                    : alternative.length > 0
                      ? 'No plan matches this search exactly. The close matches are listed below.'
                      : `All ${result.declined.length} plans look not eligible with these health answers. The reasons are listed below.`}
              </p>
            )}
          </div>
        )}
        {shown.length > 0 && (
          <ul className={stale ? 'plan-rows stale' : 'plan-rows'}>
            {shown.map((plan) => {
              const price = plan.prices[pay]!;
              const more = lead ? price - lead.prices[pay]! : 0;
              return (
                <PlanRow key={plan.id} plan={plan} headline={headline(plan)}
                  sub={byPremium ? `for ${money(price)} ${payLabel}` : more > 0 ? `+${money(more)}` : payLabel}
                  coverage={coverageOf(plan)} age={draftAge(draft)}
                  badge={sort === 'best' && plan === lead ? (byPremium ? 'Most coverage' : 'Lowest price') : null}
                  appointed={appointed.includes(plan.carrier)} canAppoint={Boolean(settings)} onAppoint={(on) => setAppointed(plan.carrier, on)}
                  open={open === plan.id} details={plan.productId ? details[plan.productId] : undefined}
                  onToggle={() => { setOpen(open === plan.id ? null : plan.id); need(plan); }}
                  picked={picked.includes(plan.id)} canPick={picked.includes(plan.id) || compared.length < MAX_COMPARE}
                  onPick={() => setPicked(toggle(compared.map((p) => p.id), plan.id))}
                  canApply={!stale} onApply={() => apply(plan)} />
              );
            })}
          </ul>
        )}
      </section>

      {alternative.length > 0 && (
        <details className="card fold" open={result.eligible.length === 0}>
          <summary>{alternative.length === 1 ? '1 close match' : `${alternative.length} close matches`}</summary>
          <p className="muted small pad-x">These do not match the search exactly, for example the coverage amount differs.</p>
          <ul>
            {alternative.map((plan) => (
              <li key={plan.id}>
                <span><strong>{plan.carrier}</strong> <span className="muted">{plan.name}</span></span>
                <span>
                  {plan.prices[pay] !== undefined ? `${money(plan.prices[pay]!)} ${payLabel}` : 'No price for this way of paying'}
                  {plan.faceValue ? `, ${usd(plan.faceValue)} coverage` : ''}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}

      {result.declined.length > 0 && (
        <details className="card fold" open={result.eligible.length + alternative.length === 0}>
          <summary>{result.declined.length === 1 ? '1 plan is' : `${result.declined.length} plans are`} not likely eligible</summary>
          <ul>
            {result.declined.map((plan, i) => (
              <li key={i}>
                <span><strong>{plan.carrier}</strong> <span className="muted">{plan.name}</span></span>
                <span>{plan.reasons.join(' ')}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
      <p className="muted small">The carrier makes the final decision.</p>

      {compared.length > 0 && (
        <div className="compare-bar" role="region" aria-label="Plans to compare">
          <strong>{compared.length} to compare</strong>
          {compared.map((p) => (
            <button key={p.id} type="button" className="compare-item" aria-label={`Stop comparing ${p.carrier} ${p.name}`} onClick={() => setPicked(toggle(picked, p.id))}>
              {p.carrier} {p.prices[pay] !== undefined && headline(p)} <Cross />
            </button>
          ))}
          <span className="small compare-hint">
            {compared.length === 1 ? 'Tick one more plan' : compared.length === MAX_COMPARE ? `${MAX_COMPARE} is the most at once` : ''}
          </span>
          <button type="button" className="link on-dark" onClick={() => setPicked([])}>Clear</button>
          <button type="button" className="btn primary" disabled={compared.length < 2 || stale}
            onClick={() => { compared.forEach(need); setComparing(true); window.scrollTo(0, 0); }}>
            Compare side by side
          </button>
        </div>
      )}
    </div>
  );
}

const Cross = () => (
  <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M3 3l10 10M13 3L3 13" /></svg>
);
const Arrow = ({ up = false, size = 12 }: { up?: boolean; size?: number }) => (
  <svg viewBox="0 0 16 16" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={up ? 'M3 10l5-5 5 5' : 'M3 6l5 5 5-5'} />
  </svg>
);

/** A filter button that opens its choices underneath. Closes on Done, Escape or a click elsewhere. */
function FilterMenu({ label, name, on, onClear, onOpen, children }: {
  label: string;
  name: string;
  on: boolean;
  onClear: () => void;
  onOpen?: () => void;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);
  const close = () => {
    setOpen(false);
    button.current?.focus();
  };
  return (
    <div className="filter" ref={box}
      onKeyDown={(e) => { if (open && e.key === 'Escape') close(); }}
      onBlur={(e) => { if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setOpen(false); }}>
      <button type="button" ref={button} className={on ? 'pill on' : 'pill'} aria-expanded={open} onClick={() => { if (!open) onOpen?.(); setOpen(!open); }}>
        {label} <Arrow up={open} />
      </button>
      {open && (
        <div className="menu" role="group" aria-label={name}>
          {children}
          <div className="menu-foot">
            <button type="button" className="link" onClick={onClear}>Clear</button>
            <button type="button" className="link" onClick={close}>Done</button>
          </div>
        </div>
      )}
    </div>
  );
}

function PlanRow({ plan, headline, sub, coverage, age, badge, appointed, canAppoint, onAppoint, open, details, onToggle, picked, canPick, onPick, canApply, onApply }: {
  plan: Plan;
  headline: string;
  sub: string;
  coverage: string;
  /** The client's real age, to point out a plan priced at another one. */
  age: number | null;
  badge: string | null;
  appointed: boolean;
  canAppoint: boolean;
  onAppoint: (on: boolean) => void;
  open: boolean;
  details: Details | undefined;
  onToggle: () => void;
  picked: boolean;
  canPick: boolean;
  onPick: () => void;
  canApply: boolean;
  onApply: () => void;
}) {
  const [logoFailed, setLogoFailed] = useState(false);
  const initials = plan.carrier.split(/[\s-]+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  const infoId = `info-${plan.id}`;
  const facts = [
    plan.amBest && `AM Best ${plan.amBest}`,
    appointed && 'Appointed',
    plan.ageUsed != null && plan.ageUsed !== age && `Priced at age ${plan.ageUsed}`,
  ].filter(Boolean).join(', ');
  return (
    <li>
      <div className={badge ? 'plan-row best' : 'plan-row'}>
        <label className="plan-tick">
          <input type="checkbox" checked={picked} disabled={!canPick} onChange={onPick} aria-label={`Compare ${plan.carrier} ${plan.name}`} />
        </label>
        {plan.logoUrl && !logoFailed ? (
          <img className="plan-logo" src={plan.logoUrl} alt="" onError={() => setLogoFailed(true)} />
        ) : (
          <span className="plan-logo" aria-hidden="true">{initials}</span>
        )}
        <div className="plan-name">
          <h3>{plan.carrier}{badge && <span className="chip solid">{badge}</span>}</h3>
          <span className="muted small">{plan.name}</span>
        </div>
        <div className="plan-kind">
          <span className={`chip ${plan.benefit === 'Level' ? 'level' : plan.benefit === 'Graded' ? 'amber' : 'dark'}`}>{plan.benefit}</span>
          {facts && <span className="muted small">{facts}</span>}
        </div>
        <div className="plan-cost">
          <span className="price">{headline}</span>
          <span className="muted small">{sub}</span>
        </div>
        <button type="button" className={badge ? 'btn primary' : 'btn'} disabled={!canApply} onClick={onApply}>
          Apply<span className="sr-only"> with {plan.carrier}, {plan.name}{plan.portalUrl ? ", opens the carrier's agent site in a new tab" : ''}</span>
        </button>
        <button type="button" className="plan-more" aria-label={`Policy info for ${plan.carrier} ${plan.name}`} aria-expanded={open} aria-controls={infoId} onClick={onToggle}>
          <Arrow up={open} size={16} />
        </button>
      </div>
      {open && (
        <div className="plan-info" id={infoId}>
          <PolicyInfo plan={plan} details={details} coverage={coverage} />
          {canAppoint && (
            <label className="check">
              <input type="checkbox" checked={appointed} onChange={(e) => onAppoint(e.target.checked)} />
              I am appointed with {plan.carrier}
            </label>
          )}
        </div>
      )}
    </li>
  );
}

const range = (min: number | null, max: number | null, show: (n: number) => string) =>
  min !== null && max !== null ? `${show(min)} to ${show(max)}` : min !== null ? `From ${show(min)}` : max !== null ? `Up to ${show(max)}` : 'Not given';

/** One label and value per fact. Used in the expander and, row by row, in the comparison. */
function facts(plan: Plan, details: Details | undefined, coverage: string): [string, string][] {
  const d = details && typeof details === 'object' ? details : null;
  const waiting = details === 'loading' ? 'Loading…' : details === 'failed' ? 'Could not load' : 'Not given';
  const billing = d?.billing.length ? d.billing : (plan.billing ?? []);
  return [
    ['Benefit', [plan.benefit, BENEFIT_NOTE[plan.benefit]].filter(Boolean).join('. ')],
    ['Coverage', coverage],
    ['Underwriting', plan.underwriting],
    ['AM Best', plan.amBest ?? 'Not rated'],
    ['Age used', plan.ageUsed != null ? `${plan.ageUsed}${plan.ageBasis ? `, ${plan.ageBasis}` : ''}` : 'Not given'],
    ['Rate class', d ? (d.rateClass ?? 'Not given') : waiting],
    ['Coverage range', d ? range(d.minAmount, d.maxAmount, usd) : waiting],
    ['Issue ages', d ? range(d.minAge, d.maxAge, String) : waiting],
    ['Commission limits', d ? (d.commissionNotes ?? 'None noted') : waiting],
    ['Accepts payment by', billing.length ? billingNames(billing).join(', ') : d ? 'Not given' : waiting],
    ...(d?.tags.length ? [['Features', d.tags.map((t) => t.name).join(', ')] as [string, string]] : []),
  ];
}

function PolicyInfo({ plan, details, coverage }: { plan: Plan; details: Details | undefined; coverage: string }) {
  return (
    <>
      <dl className="spec">
        {facts(plan, details, coverage).map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      {details === 'failed' && <p className="error" role="alert">The carrier's policy details could not be loaded. Close and open this again to retry.</p>}
      {!plan.productId && <p className="muted small">The quote service sent no product number for this plan, so its limits are not shown.</p>}
      {details && typeof details === 'object' && details.sample && <p className="muted small">Sample details, made up like the plan.</p>}
    </>
  );
}

function Compare({ plans, pay, payLabel, details, need, appointed, coverageOf, title, subtitle, onBack, onApply }: {
  plans: Plan[];
  pay: PayMode;
  payLabel: string;
  details: Record<number, Details>;
  need: (plan: Plan) => void;
  appointed: string[];
  coverageOf: (plan: Plan) => string;
  title: string;
  subtitle: string;
  onBack: () => void;
  onApply: (plan: Plan) => void;
}) {
  useEffect(() => {
    plans.forEach(need);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const columns = plans.map((plan) => ({
    plan,
    rows: [
      [`Price ${payLabel}`, plan.prices[pay] !== undefined ? money(plan.prices[pay]!) : 'Not offered'] as [string, string],
      ['Price a year', plan.prices.annual !== undefined ? money(plan.prices.annual) : 'Not offered'] as [string, string],
      ...facts(plan, plan.productId ? details[plan.productId] : undefined, coverageOf(plan)).filter(([k]) => k !== 'Features'),
      ['Appointed', appointed.includes(plan.carrier) ? 'Yes' : 'No'] as [string, string],
    ],
  }));
  const labels = columns[0].rows.map(([k]) => k);
  const lowest = Math.min(...plans.map((p) => p.prices[pay] ?? Infinity));
  return (
    <div className="page">
      <button type="button" className="link back" onClick={onBack}>Back to plans</button>
      <header className="page-head">
        <p className="eyebrow">Compare, {subtitle}</p>
        <h1>{title}</h1>
      </header>
      <div className="card scroll-x">
        <table className="compare">
          <thead>
            <tr>
              <td />
              {plans.map((p) => (
                <th key={p.id} scope="col">
                  {p.carrier}
                  <span>{p.name}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {labels.map((label, row) => {
              const values = columns.map((c) => c.rows[row][1]);
              // A row where the plans differ is the one worth reading.
              const differs = new Set(values).size > 1;
              return (
                <tr key={label} className={differs ? 'differs' : ''}>
                  <th scope="row">{label}</th>
                  {values.map((v, i) => (
                    <td key={plans[i].id} className={row < 2 ? 'num' : ''}>{v}</td>
                  ))}
                </tr>
              );
            })}
            <tr>
              <td />
              {plans.map((p) => (
                <td key={p.id}>
                  <button type="button" className={p.prices[pay] === lowest ? 'btn primary' : 'btn'} onClick={() => onApply(p)}>
                    Apply<span className="sr-only"> with {p.carrier}</span>
                  </button>
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>
      <p className="muted small">Rows where the plans differ are marked in bold.</p>
    </div>
  );
}
