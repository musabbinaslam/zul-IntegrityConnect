import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { BILLING, type AgentSettings, type Benefit, type Handoff, type PayMode, type Plan, type PlanDetails, type QuoteResult } from '../../shared/types.ts';
import { getPlanDetails, getSettings, saveSettings } from '../api.ts';
import { draftAge, money, PRODUCTS, quoteTarget, STATES, toInput, type Draft } from '../form.ts';

const PAY: [PayMode, string, string][] = [
  ['month', 'Monthly', 'a month'],
  ['quarter', 'Quarterly', 'a quarter'],
  ['semiannual', 'Twice a year', 'every 6 months'],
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

export function Plans({ draft, result, onEdit, notice, onApply }: {
  draft: Draft;
  result: QuoteResult;
  onEdit: () => void;
  notice: string | null;
  /** Records the application on the client. Resolves to a sentence for the agent, or null to say nothing. */
  onApply?: (plan: Plan) => Promise<string | null>;
}) {
  const [pay, setPay] = useState<PayMode>('month');
  const [hiddenBenefits, setHiddenBenefits] = useState<Benefit[]>([]);
  const [hiddenCarriers, setHiddenCarriers] = useState<string[]>([]);
  const [appointedOnly, setAppointedOnly] = useState(false);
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

  const benefits = BENEFITS.filter((b) => result.eligible.some((p) => p.benefit === b));
  const carriers = useMemo(() => [...new Set(result.eligible.map((p) => p.carrier))].sort(), [result]);
  const shown = result.eligible
    .filter((p) => !hiddenBenefits.includes(p.benefit) && !hiddenCarriers.includes(p.carrier) && p.prices[pay] !== undefined)
    .filter((p) => !appointedOnly || appointed.includes(p.carrier))
    // By premium every plan costs about the same, so the most coverage comes first.
    .sort((a, b) => (byPremium ? (b.faceValue ?? 0) - (a.faceValue ?? 0) : 0) || a.prices[pay]! - b.prices[pay]!);
  const hidden = result.eligible.length - shown.length;
  const alternative = result.alternative ?? [];
  const payLabel = PAY.find(([mode]) => mode === pay)![2];

  const name = `${draft.firstName} ${draft.lastName}`.trim();
  const stateName = STATES.find(([code]) => code === draft.state)?.[1] ?? draft.state;
  const facts = [
    draftAge(draft),
    draft.sex === 'M' ? 'male' : 'female',
    stateName,
    draft.tobacco === 'yes' ? 'tobacco' : 'non-tobacco',
  ].join(', ');
  const product = PRODUCTS.find(([value]) => value === draft.product)![1];
  const coverageOf = (plan: Plan) => usd(plan.faceValue ?? Number(draft.coverage));

  const [applied, setApplied] = useState<{ plan: Plan; extension: boolean; tracked: string | null } | null>(null);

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
  const showAll = () => {
    setHiddenBenefits([]);
    setHiddenCarriers([]);
    setAppointedOnly(false);
  };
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
          <p className="muted">
            {facts}. {byPremium ? `Budget of ${quoteTarget(draft)}.` : `${quoteTarget(draft)} coverage.`}{' '}
            {draft.conditions.length > 0 ? `${draft.conditions.map((c) => c.name).join(', ')}.` : 'No conditions.'}
          </p>
        </div>
        <button type="button" className="btn" onClick={onEdit}>Edit answers</button>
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

      <div role="status">
        {applied && (
          <p className={applied.extension ? 'notice good' : 'notice'}>
            {applied.extension
              ? `${name || 'This client'} is ready in the autofill extension. ${applied.plan.portalUrl ? `${applied.plan.carrier}'s agent site opened in a new tab: sign in` : `Open ${applied.plan.carrier}'s agent site, sign in`}, go to the application page, then click the Quote Autofill icon and choose "Fill this page".`
              : `The autofill extension was not found in this browser, so nothing will be filled in for you.${applied.plan.portalUrl ? ` ${applied.plan.carrier}'s agent site opened in a new tab.` : ''} Install the extension, reload this page and click Apply again.`}
            {applied.tracked && ` ${applied.tracked}`}
          </p>
        )}
      </div>

      <div className="columns">
        <div className="main-col">
          <p className="count" role="status">
            <strong>{result.eligible.length + alternative.length + result.declined.length} plans found.</strong>{' '}
            {result.eligible.length} likely eligible
            {alternative.length > 0 && `, ${alternative.length} close match${alternative.length === 1 ? '' : 'es'}`}
            , {result.declined.length} not likely eligible
            {hidden > 0 && (
              <>
                , {hidden} hidden by your filters. <button type="button" className="link" onClick={showAll}>Show hidden</button>
              </>
            )}
            {hidden === 0 && '.'}
          </p>
          <div className="list-head">
            <h2>Likely eligible ({shown.length})</h2>
            <span className="muted small">
              {byPremium ? 'Most coverage first.' : 'Lowest price first.'} The carrier makes the final decision.
            </span>
          </div>
          {shown.length === 0 && (
            <p className="card pad muted">
              {result.eligible.length > 0
                ? 'No plan matches these filters. Turn a filter back on.'
                : result.declined.length + alternative.length === 0
                  ? `The quote service sent back no plans at all for this search, so this is not about the health answers. ${byPremium ? 'Try quoting by coverage amount instead of monthly premium' : 'Try another coverage amount'}, and set coverage type, payment type and rate class back to "any".`
                  : alternative.length > 0
                    ? 'No plan matches this search exactly. The close matches are listed below.'
                    : `All ${result.declined.length} plans look not eligible with these health answers. The reasons are listed below.`}
            </p>
          )}
          {shown.length > 0 && (
            <div className="sheet">
              {shown.map((plan, i) => (
                <PlanRow key={plan.id} plan={plan} rank={i + 1} price={plan.prices[pay]!} payLabel={payLabel} coverage={coverageOf(plan)}
                  best={i === 0} bestLabel={byPremium ? 'Most coverage' : 'Lowest price'} byPremium={byPremium}
                  appointed={appointed.includes(plan.carrier)} canAppoint={Boolean(settings)} onAppoint={(on) => setAppointed(plan.carrier, on)}
                  open={open === plan.id} details={plan.productId ? details[plan.productId] : undefined}
                  onToggle={() => { setOpen(open === plan.id ? null : plan.id); need(plan); }}
                  picked={picked.includes(plan.id)} canPick={picked.includes(plan.id) || picked.length < MAX_COMPARE}
                  onPick={() => setPicked(toggle(picked, plan.id))}
                  onApply={() => apply(plan)} />
              ))}
            </div>
          )}

          {alternative.length > 0 && (
            <section className="card declined">
              <h2>Close matches ({alternative.length})</h2>
              <p className="muted small pad-x">These do not match the search exactly, for example the coverage amount differs.</p>
              <ul>
                {alternative.map((plan) => (
                  <li key={plan.id}>
                    <div>
                      <strong>{plan.carrier}</strong>
                      <span className="muted small">{plan.name}</span>
                    </div>
                    <span className="reason">
                      {plan.prices[pay] !== undefined ? `${money(plan.prices[pay]!)} ${payLabel}` : 'No price for this way of paying'}
                      {plan.faceValue ? `, ${usd(plan.faceValue)} coverage` : ''}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {result.declined.length > 0 && (
            <section className="card declined">
              <h2>Not likely eligible ({result.declined.length})</h2>
              <ul>
                {result.declined.map((plan, i) => (
                  <li key={i}>
                    <div>
                      <strong>{plan.carrier}</strong>
                      <span className="muted small">{plan.name}</span>
                    </div>
                    <span className="reason">{plan.reasons.join(' ')}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>

        <aside className="card pad side-col">
          <h2 className="h3">Filters</h2>
          <div className="field">
            <label htmlFor="pay">Payment</label>
            <select id="pay" value={pay} onChange={(e) => setPay(e.target.value as PayMode)}>
              {PAY.map(([mode, label]) => (
                <option key={mode} value={mode}>{label}</option>
              ))}
            </select>
          </div>
          <label className="check">
            <input type="checkbox" checked={appointedOnly} disabled={appointed.length === 0} onChange={() => setAppointedOnly(!appointedOnly)} />
            My appointed carriers only
          </label>
          <p className="muted small">
            {appointed.length === 0 ? 'You have not selected any carriers yet. ' : `${appointed.length} selected. `}
            <Link to="/carriers">Choose my carriers</Link>
          </p>
          {benefits.length > 1 && (
            <fieldset className="plain">
              <legend>Benefit</legend>
              {benefits.map((b) => (
                <label key={b} className="check">
                  <input type="checkbox" checked={!hiddenBenefits.includes(b)} onChange={() => setHiddenBenefits(toggle(hiddenBenefits, b))} />
                  {b}
                </label>
              ))}
            </fieldset>
          )}
          {carriers.length > 1 && (
            <fieldset className="plain">
              <legend>Carriers</legend>
              {carriers.map((c) => (
                <label key={c} className="check">
                  <input type="checkbox" checked={!hiddenCarriers.includes(c)} onChange={() => setHiddenCarriers(toggle(hiddenCarriers, c))} />
                  {c}
                </label>
              ))}
            </fieldset>
          )}
        </aside>
      </div>

      {picked.length > 0 && (
        <div className="compare-bar" role="region" aria-label="Compare">
          <span>
            {picked.length} plan{picked.length === 1 ? '' : 's'} ticked to compare
            {picked.length === 1 ? '. Tick one more.' : picked.length === MAX_COMPARE ? `, the most at once.` : '.'}
          </span>
          <button type="button" className="link on-dark" onClick={() => setPicked([])}>Clear</button>
          <button type="button" className="btn primary" disabled={compared.length < 2}
            onClick={() => { compared.forEach(need); setComparing(true); window.scrollTo(0, 0); }}>
            Compare
          </button>
        </div>
      )}
    </div>
  );
}

function PlanRow({ plan, rank, price, payLabel, coverage, best, bestLabel, byPremium, appointed, canAppoint, onAppoint, open, details, onToggle, picked, canPick, onPick, onApply }: {
  plan: Plan;
  rank: number;
  price: number;
  payLabel: string;
  coverage: string;
  best: boolean;
  bestLabel: string;
  byPremium: boolean;
  appointed: boolean;
  canAppoint: boolean;
  onAppoint: (on: boolean) => void;
  open: boolean;
  details: Details | undefined;
  onToggle: () => void;
  picked: boolean;
  canPick: boolean;
  onPick: () => void;
  onApply: () => void;
}) {
  const [logoFailed, setLogoFailed] = useState(false);
  const initials = plan.carrier.split(/[\s-]+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  const infoId = `info-${plan.id}`;
  return (
    <article className={best ? 'plan best' : 'plan'}>
      <div className="plan-who">
        <span className="rank" aria-hidden="true">{rank}</span>
        {plan.logoUrl && !logoFailed ? (
          <img className="logo" src={plan.logoUrl} alt="" onError={() => setLogoFailed(true)} />
        ) : (
          <div className="logo initials" aria-hidden="true">{initials}</div>
        )}
        <div>
          <div className="plan-title">
            <h3>{plan.carrier}</h3>
            {best && <span className="chip solid">{bestLabel}</span>}
          </div>
          <div className="muted">{plan.name}</div>
          <div className="plan-meta">
            <span className={`chip ${plan.benefit === 'Level' ? 'level' : plan.benefit === 'Graded' ? 'amber' : 'dark'}`}>{plan.benefit}</span>
            {appointed && <span className="chip level">Appointed</span>}
            {plan.ageUsed != null && (
              <span className="chip neutral">Age {plan.ageUsed}{plan.ageBasis ? `, ${plan.ageBasis}` : ''}</span>
            )}
            <span className="muted small">
              {[...new Set([BENEFIT_NOTE[plan.benefit], plan.underwriting, plan.amBest && `AM Best ${plan.amBest}`])].filter(Boolean).join(' · ')}
            </span>
          </div>
        </div>
      </div>
      <div className="plan-price">
        <span className="price">{byPremium ? coverage : money(price)}</span>
        <span className="muted small">{byPremium ? `for ${money(price)} ${payLabel}` : `${payLabel}, ${coverage}`}</span>
      </div>
      <button type="button" className={best ? 'btn primary' : 'btn'} onClick={onApply}>
        Apply<span className="sr-only"> with {plan.carrier}{plan.portalUrl ? ", opens the carrier's agent site in a new tab" : ''}</span>
      </button>
      <div className="plan-tools">
        <label className="check">
          <input type="checkbox" checked={picked} disabled={!canPick} onChange={onPick} />
          Compare<span className="sr-only"> {plan.carrier} {plan.name}</span>
        </label>
        <button type="button" className="link" aria-expanded={open} aria-controls={infoId} onClick={onToggle}>
          {open ? 'Hide policy info' : 'Policy info'}<span className="sr-only"> for {plan.carrier} {plan.name}</span>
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
    </article>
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
