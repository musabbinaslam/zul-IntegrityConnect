import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import type { QuoteResult } from '../../shared/types.ts';
import { getQuotes } from '../api.ts';
import { COVERAGE_PRESETS, emptyDraft, money, PRODUCTS, STATES, toInput, validate, type Draft, type Errors } from '../form.ts';
import { Choice, Field, ZipField } from './NewQuote.tsx';

/** Prices from five answers, with no health or build. For a first number while the client is on the phone. */
export function QuickQuote() {
  const navigate = useNavigate();
  const [draft, setDraft] = useState<Draft>({ ...emptyDraft, ageMode: 'age' });
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<QuoteResult | null>(null);
  const errors: Errors = tried ? validate(draft, true) : {};
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => {
    setDraft({ ...draft, [key]: value });
    setResult(null);
  };
  const byPremium = draft.quoteBy === 'premium';

  async function submit(e: FormEvent) {
    e.preventDefault();
    setTried(true);
    if (Object.keys(validate(draft, true)).length > 0) {
      document.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      setResult(await getQuotes(toInput(draft, true)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong. Try again.');
    } finally {
      setBusy(false);
    }
  }

  const plans = result
    ? [...result.eligible].sort((a, b) => (byPremium ? (b.faceValue ?? 0) - (a.faceValue ?? 0) : 0) || a.prices.month! - b.prices.month!)
    : [];

  return (
    <div className="page">
      <header className="page-head">
        <p className="eyebrow">Prices only, no health check</p>
        <h1>Quick quote</h1>
      </header>

      <div className="columns">
        <form className="card pad side-col wide stack" onSubmit={submit} noValidate>
          <Field label="Product">
            {(id) => (
              <select id={id} value={draft.product}
                onChange={(e) => { const product = e.target.value as Draft['product']; setDraft({ ...draft, product, coverage: COVERAGE_PRESETS[product][1] }); setResult(null); }}>
                {PRODUCTS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            )}
          </Field>
          {draft.ageMode === 'age' ? (
            <Field label="Age" error={errors.dob} action={['Enter date of birth instead', () => set('ageMode', 'dob')]}>
              {(id, invalid) => <input id={id} type="number" inputMode="numeric" min={18} max={100} value={draft.age} {...invalid} onChange={(e) => set('age', e.target.value)} />}
            </Field>
          ) : (
            <Field label="Date of birth" error={errors.dob} action={['Enter age instead', () => set('ageMode', 'age')]}>
              {(id, invalid) => <input id={id} type="date" value={draft.dob} {...invalid} onChange={(e) => set('dob', e.target.value)} />}
            </Field>
          )}
          {draft.placeMode === 'state' ? (
            <Field label="State" error={errors.state} action={['Enter ZIP code instead', () => set('placeMode', 'zip')]}>
              {(id, invalid) => (
                <select id={id} value={draft.state} {...invalid} onChange={(e) => set('state', e.target.value)}>
                  <option value="">Choose a state</option>
                  {STATES.map(([code, label]) => <option key={code} value={code}>{label}</option>)}
                </select>
              )}
            </Field>
          ) : (
            <ZipField draft={draft} onChange={(next) => { setDraft(next); setResult(null); }} error={errors.state} />
          )}
          <Choice legend="Sex" name="qq-sex" value={draft.sex} error={errors.sex} options={[['M', 'Male'], ['F', 'Female']]} onChange={(v) => set('sex', v as Draft['sex'])} />
          <Choice legend="Tobacco in the last 12 months" name="qq-tobacco" value={draft.tobacco} error={errors.tobacco}
            options={[['no', 'No'], ['yes', 'Yes']]} onChange={(v) => set('tobacco', v as Draft['tobacco'])} />
          <Choice legend="Quote by" name="qq-by" value={draft.quoteBy} options={[['coverage', 'Coverage'], ['premium', 'Monthly premium']]}
            onChange={(v) => set('quoteBy', v as Draft['quoteBy'])} />
          {byPremium ? (
            <Field label="Monthly premium in dollars" error={errors.coverage}>
              {(id, invalid) => <input id={id} type="number" inputMode="decimal" min={5} step={5} value={draft.premium} {...invalid} onChange={(e) => set('premium', e.target.value)} />}
            </Field>
          ) : (
            <Field label="Coverage amount in dollars" error={errors.coverage}>
              {(id, invalid) => <input id={id} type="number" inputMode="numeric" min={1000} step={500} value={draft.coverage} {...invalid} onChange={(e) => set('coverage', e.target.value)} />}
            </Field>
          )}
          <button type="submit" className="btn primary wide" disabled={busy}>{busy ? 'Finding prices…' : 'Show prices'}</button>
          <div role="alert">{error && <p className="error">{error}</p>}</div>
        </form>

        <div className="main-col">
          <div role="status">
            {!result && <p className="card pad muted">Fill in the answers and click Show prices.</p>}
            {result?.sample && <p className="notice">Sample data. These carriers and prices are made up. Add the CSG key on the server to see real plans.</p>}
            {result && plans.length === 0 && <p className="card pad muted">No plan was priced for these answers. Try another amount or product.</p>}
          </div>
          {plans.length > 0 && (
            <>
              <div className="card scroll-x">
                <table>
                  <thead>
                    <tr><th>Carrier</th><th>Plan</th><th>Benefit</th><th className="num">{byPremium ? 'Coverage' : 'A month'}</th><th className="num">{byPremium ? 'A month' : 'A year'}</th></tr>
                  </thead>
                  <tbody>
                    {plans.map((p) => (
                      <tr key={p.id}>
                        <td className="strong">{p.carrier}</td>
                        <td>{p.name}</td>
                        <td>{p.benefit}</td>
                        <td className="num strong">{byPremium ? (p.faceValue ? `$${p.faceValue.toLocaleString('en-US')}` : 'Not given') : money(p.prices.month!)}</td>
                        <td className="num">{byPremium ? money(p.prices.month!) : p.prices.annual !== undefined ? money(p.prices.annual) : 'Not offered'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="muted small">
                These prices assume the client qualifies. Health, height and weight can rule a plan out or change the price.
              </p>
              <button type="button" className="btn primary" onClick={() => navigate('/quote', { state: { draft } })}>
                Add health and save as a client
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
