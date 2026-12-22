import { useMemo, useState } from 'react';
import type { Benefit, Handoff, PayMode, Plan, QuoteResult } from '../../shared/types.ts';
import { ageOn, money, STATES, toInput, type Draft } from '../form.ts';

const PAY: [PayMode, string, string][] = [
  ['month', 'Monthly', 'a month'],
  ['quarter', 'Quarterly', 'a quarter'],
  ['semiannual', 'Twice a year', 'every 6 months'],
  ['annual', 'Yearly', 'a year'],
];
const BENEFITS: Benefit[] = ['Level', 'Graded', 'Return of premium', 'Guaranteed', 'Other'];
const BENEFIT_NOTE: Record<Benefit, string> = {
  Level: 'Full benefit from day one',
  Graded: 'Reduced benefit in the first years',
  'Return of premium': 'Premiums returned if death is in the first years',
  Guaranteed: 'No health questions',
  Other: '',
};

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

  const benefits = BENEFITS.filter((b) => result.eligible.some((p) => p.benefit === b));
  const carriers = useMemo(() => [...new Set(result.eligible.map((p) => p.carrier))].sort(), [result]);
  const shown = result.eligible
    .filter((p) => !hiddenBenefits.includes(p.benefit) && !hiddenCarriers.includes(p.carrier) && p.prices[pay] !== undefined)
    .sort((a, b) => a.prices[pay]! - b.prices[pay]!);
  const payLabel = PAY.find(([mode]) => mode === pay)![2];

  const name = `${draft.firstName} ${draft.lastName}`.trim();
  const stateName = STATES.find(([code]) => code === draft.state)?.[1] ?? draft.state;
  const facts = [
    ageOn(draft.dob),
    draft.sex === 'M' ? 'male' : 'female',
    stateName,
    draft.tobacco === 'yes' ? 'tobacco' : 'non-tobacco',
  ].join(', ');
  const coverage = `$${Number(draft.coverage).toLocaleString('en-US')}`;

  const [applied, setApplied] = useState<{ plan: Plan; extension: boolean; tracked: string | null } | null>(null);

  function apply(plan: Plan) {
    const { conditions: _health, ...basics } = toInput(draft);
    const client: Handoff = { ...basics, plan: { carrier: plan.carrier, name: plan.name } };
    // The extension marks our page when it is installed and listens for this message.
    const extension = document.documentElement.hasAttribute('data-quote-autofill');
    if (extension) window.postMessage({ type: 'quote-autofill:handoff', client }, location.origin);
    if (plan.portalUrl) window.open(plan.portalUrl, '_blank', 'noopener');
    setApplied({ plan, extension, tracked: null });
    onApply?.(plan).then((tracked) => setApplied((now) => (now?.plan === plan ? { ...now, tracked } : now)));
  }

  const toggle = <T,>(list: T[], item: T) => (list.includes(item) ? list.filter((x) => x !== item) : [...list, item]);

  return (
    <div className="page">
      <header className="page-head row">
        <div>
          <h1>{name ? `Plans for ${name}` : 'Plans'}</h1>
          <p className="muted">
            {facts}. {coverage} coverage.{' '}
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
          <div className="list-head">
            <h2>Likely eligible ({shown.length})</h2>
            <span className="muted small">Lowest price first. The carrier makes the final decision.</span>
          </div>
          {shown.length === 0 && (
            <p className="card pad muted">
              {result.eligible.length === 0
                ? 'No plan looks eligible with these answers. Check the health answers or try a lower coverage amount.'
                : 'No plan matches these filters. Turn a filter back on.'}
            </p>
          )}
          {shown.length > 0 && (
            <div className="sheet">
              {shown.map((plan, i) => (
                <PlanCard key={plan.id} plan={plan} rank={i + 1} price={plan.prices[pay]!} payLabel={payLabel} coverage={coverage} lowest={i === 0} onApply={() => apply(plan)} />
              ))}
            </div>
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
    </div>
  );
}

function PlanCard({ plan, rank, price, payLabel, coverage, lowest, onApply }: {
  rank: number;
  onApply: () => void;
  plan: Plan;
  price: number;
  payLabel: string;
  coverage: string;
  lowest: boolean;
}) {
  const [logoFailed, setLogoFailed] = useState(false);
  const initials = plan.carrier.split(/[\s-]+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  return (
    <article className={lowest ? 'plan best' : 'plan'}>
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
            {lowest && <span className="chip solid">Lowest price</span>}
          </div>
          <div className="muted">{plan.name}</div>
          <div className="plan-meta">
            <span className={`chip ${plan.benefit === 'Level' ? 'level' : plan.benefit === 'Guaranteed' ? 'dark' : 'amber'}`}>{plan.benefit}</span>
            <span className="muted small">
              {[...new Set([BENEFIT_NOTE[plan.benefit], plan.underwriting, plan.amBest && `AM Best ${plan.amBest}`])].filter(Boolean).join(' · ')}
            </span>
          </div>
        </div>
      </div>
      <div className="plan-price">
        <span className="price">{money(price)}</span>
        <span className="muted small">{payLabel}, {coverage}</span>
      </div>
      <button type="button" className={lowest ? 'btn primary' : 'btn'} onClick={onApply}>
        Apply<span className="sr-only"> with {plan.carrier}{plan.portalUrl ? ", opens the carrier's agent site in a new tab" : ''}</span>
      </button>
    </article>
  );
}
