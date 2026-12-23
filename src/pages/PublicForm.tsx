import { useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import type { BuildAnswer, FormField, Submission } from '../../shared/types.ts';
import { publicApi } from '../api.ts';
import { BRAND } from '../App.tsx';
import { DETAIL_BLOCKS, emptyDetails, missingIn, type ClientDetails, type DetailBlock } from '../../shared/details.ts';
import { emptyDraft, healthHistory, STATES, type ConditionDraft } from '../form.ts';
import { Block } from './ApplicationDetails.tsx';
import { Choice, ConditionCard, ConditionSearch, Field } from './NewQuote.tsx';

const AMOUNTS = [5000, 10000, 15000, 20000, 25000, 30000, 40000, 50000];
const emptyBuild: BuildAnswer = { feet: '', inches: '', weight: '' };

const blockOf = (f: FormField) => (Object.hasOwn(DETAIL_BLOCKS, f.key) ? (f.key as DetailBlock) : null);

/** The page a client opens from the agent's link. No sign-in. */
export function PublicForm() {
  const { token } = useParams();
  const api = useMemo(() => publicApi(token!), [token]);
  const [form, setForm] = useState<{ name: string; fields: FormField[] } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [text, setText] = useState<Record<string, string>>({});
  const [build, setBuild] = useState<BuildAnswer>(emptyBuild);
  const [conditions, setConditions] = useState<ConditionDraft[]>([]);
  const [typed, setTyped] = useState<ClientDetails>(emptyDetails);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  useEffect(() => {
    api.form().then(setForm).catch((err) => setLoadError(err.message));
  }, [api]);
  useEffect(() => {
    document.title = form?.name ?? 'Form';
  }, [form]);

  if (loadError) return <Frame><p className="error" role="alert">{loadError}</p></Frame>;
  if (!form) return <Frame><p className="muted" role="status">Loading…</p></Frame>;
  if (done) {
    return (
      <Frame>
        <h1>Thank you</h1>
        <p>Your answers were sent to your agent. You can close this page.</p>
      </Frame>
    );
  }

  const usesTobacco = form.fields.some((f) => f.key === 'tobacco' && text[f.id] === 'yes');
  const details = { ...typed, health: healthHistory({ ...emptyDraft, conditions, details: typed }) };
  const leftIn = (f: FormField) => (blockOf(f) ? missingIn(blockOf(f)!, details, usesTobacco) : []);
  const isMissing = (f: FormField) =>
    f.required &&
    (blockOf(f) ? leftIn(f).length > 0 : f.key === 'build' ? !build.feet || !build.weight : f.key === 'conditions' ? conditions.length === 0 : !(text[f.id] ?? '').trim());
  const errorFor = (f: FormField) => (tried && isMissing(f) ? 'Please answer this.' : undefined);
  const set = (id: string, value: string) => setText({ ...text, [id]: value });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setTried(true);
    setError(null);
    if (form!.fields.some(isMissing)) {
      document.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
      return;
    }
    const values: Submission['values'] = {};
    for (const f of form!.fields) {
      const block = blockOf(f);
      if (block) values[f.id] = Object.fromEntries(DETAIL_BLOCKS[block].map((key) => [key, details[key]]));
      else if (f.key === 'build') values[f.id] = build;
      else if (f.key === 'conditions') {
        values[f.id] = conditions.map((c) => ({
          categoryId: c.categoryId,
          name: c.name,
          answers: Object.fromEntries(Object.entries(c.answers).filter(([, v]) => v !== '')),
        }));
      } else values[f.id] = text[f.id] ?? '';
    }
    setBusy(true);
    try {
      await api.submit({ values });
      setDone(true);
      window.scrollTo(0, 0);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send. Try again.');
    } finally {
      setBusy(false);
    }
  }

  function input(f: FormField) {
    const value = text[f.id] ?? '';
    const error = errorFor(f);
    const label = f.required ? f.label : `${f.label} (optional)`;
    const block = blockOf(f);
    if (block) {
      return (
        <section key={f.id} className="public-block" tabIndex={error ? -1 : undefined} aria-invalid={error ? true : undefined} aria-label={f.label}>
          <h2>{label}</h2>
          <Block block={block} self d={typed} set={(patch) => setTyped((d) => ({ ...d, ...patch }))} history={details.health} usesTobacco={usesTobacco} carriers={api.carriers} />
          {error && <p className="error">Still to answer: {leftIn(f).join(', ')}.</p>}
        </section>
      );
    }
    const choice = (options: [string, string][]) => (
      <Choice key={f.id} legend={label} name={f.id} value={value} options={options} onChange={(v) => set(f.id, v)} error={error} />
    );
    const select = (options: [string, string][]) => (
      <Field key={f.id} label={label} error={error}>
        {(id, invalid) => (
          <select id={id} value={value} {...invalid} onChange={(e) => set(f.id, e.target.value)}>
            <option value="">Choose</option>
            {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        )}
      </Field>
    );
    const box = (type: string, autoComplete: string) => (
      <Field key={f.id} label={label} error={error}>
        {(id, invalid) => (
          <input id={id} type={type} autoComplete={autoComplete} value={value} maxLength={type === 'text' ? 200 : undefined}
            {...invalid} onChange={(e) => set(f.id, e.target.value)} />
        )}
      </Field>
    );

    switch (f.key) {
      case 'firstName': return box('text', 'given-name');
      case 'lastName': return box('text', 'family-name');
      case 'dob': return box('date', 'bday');
      case 'state': return select(STATES);
      case 'sex': return choice([['M', 'Male'], ['F', 'Female']]);
      case 'tobacco': return choice([['no', 'No'], ['yes', 'Yes']]);
      case 'coverage': return select(AMOUNTS.map((a): [string, string] => [String(a), `$${a.toLocaleString('en-US')}`]));
      case 'build':
        return (
          <fieldset key={f.id} className="plain">
            <legend>{label}</legend>
            <div className="pair">
              <label className="unit">
                <input type="number" inputMode="numeric" min={3} max={7} value={build.feet} aria-label="Height, feet"
                  aria-invalid={error ? true : undefined} onChange={(e) => setBuild({ ...build, feet: e.target.value })} />
                <span>ft</span>
              </label>
              <label className="unit">
                <input type="number" inputMode="numeric" min={0} max={11} value={build.inches} aria-label="Height, inches"
                  onChange={(e) => setBuild({ ...build, inches: e.target.value })} />
                <span>in</span>
              </label>
              <label className="unit">
                <input type="number" inputMode="numeric" min={50} max={700} value={build.weight} aria-label="Weight, pounds"
                  onChange={(e) => setBuild({ ...build, weight: e.target.value })} />
                <span>lb</span>
              </label>
            </div>
            {error && <p className="error">{error}</p>}
          </fieldset>
        );
      case 'conditions':
        return (
          <fieldset key={f.id} className="plain">
            <legend>{label}</legend>
            <p className="small muted">Search for each one and add it. Skip this if you have none.</p>
            <ConditionSearch taken={conditions.map((c) => c.categoryId)} search={api.searchConditions}
              onAdd={(c) => setConditions([...conditions, { categoryId: c.id, name: c.name, questions: null, answers: {} }])} />
            {conditions.map((c) => (
              <ConditionCard key={c.categoryId} condition={c} loadQuestions={api.getQuestions}
                onChange={(patch) => setConditions((list) => list.map((x) => (x.categoryId === c.categoryId ? { ...x, ...patch } : x)))}
                onRemove={() => setConditions(conditions.filter((x) => x.categoryId !== c.categoryId))} />
            ))}
            {error && <p className="error">{error}</p>}
          </fieldset>
        );
      default:
        if (f.type === 'yesno') return choice([['Yes', 'Yes'], ['No', 'No']]);
        if (f.type === 'dropdown') return select((f.options ?? []).map((o): [string, string] => [o, o]));
        return box(f.type === 'date' ? 'date' : 'text', 'off');
    }
  }

  return (
    <Frame>
      <h1>{form.name}</h1>
      <p className="muted">Your agent uses these answers to find plans you qualify for. It takes a few minutes.</p>
      <form className="public-form" onSubmit={submit} noValidate>
        {form.fields.map(input)}
        <div role="alert">
          {tried && form.fields.some(isMissing) && <p className="error">Some answers are missing. They are marked above.</p>}
          {error && <p className="error">{error}</p>}
        </div>
        <button type="submit" className="btn primary wide" disabled={busy}>{busy ? 'Sending…' : 'Send to my agent'}</button>
      </form>
    </Frame>
  );
}

function Frame({ children }: { children: React.ReactNode }) {
  return (
    <div className="public">
      <header><span className="brand">{BRAND}</span></header>
      <main>{children}</main>
    </div>
  );
}
