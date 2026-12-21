import { useEffect, useId, useState, type ReactNode } from 'react';
import type { Condition, Question } from '../../shared/types.ts';
import { getQuestions, searchConditions } from '../api.ts';
import { ageOn, STATES, validate, type ConditionDraft, type Draft, type Errors } from '../form.ts';

interface Props {
  draft: Draft;
  onChange: (draft: Draft) => void;
  onSubmit: () => void;
  onSaveDraft: () => void;
  busy: 'quote' | 'draft' | null;
  error: string | null;
  note: string | null;
  /** True when editing a saved client. */
  existing: boolean;
}

const COVERAGE_PRESETS = ['5000', '10000', '15000', '20000', '25000'];

export function NewQuote({ draft, onChange, onSubmit, onSaveDraft, busy, error, note, existing }: Props) {
  const [tried, setTried] = useState(false);
  const age = ageOn(draft.dob);
  const name = `${draft.firstName} ${draft.lastName}`.trim();
  const errors: Errors = tried ? validate(draft) : {};
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => onChange({ ...draft, [key]: value });

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setTried(true);
    const found = validate(draft);
    if (Object.keys(found).length === 0) onSubmit();
    else document.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }

  function setCondition(categoryId: number, patch: Partial<ConditionDraft>) {
    onChange({
      ...draft,
      conditions: draft.conditions.map((c) => (c.categoryId === categoryId ? { ...c, ...patch } : c)),
    });
  }

  const customCoverage = !COVERAGE_PRESETS.includes(draft.coverage);

  return (
    <form className="page" onSubmit={submit} noValidate>
      <header className="page-head">
        <h1>{existing && name ? `Quote for ${name}` : 'New quote'}</h1>
        <p className="muted">Fill this in once. The same answers price the plans.</p>
      </header>

      <div className="columns">
        <div className="main-col">
          <section className="card pad">
            <h2>1. Client</h2>
            <div className="grid2">
              <Field label="First name">
                {(id) => <input id={id} value={draft.firstName} autoComplete="off" onChange={(e) => set('firstName', e.target.value)} />}
              </Field>
              <Field label="Last name">
                {(id) => <input id={id} value={draft.lastName} autoComplete="off" onChange={(e) => set('lastName', e.target.value)} />}
              </Field>
              <Field label="Date of birth" error={errors.dob}>
                {(id, invalid) => (
                  <input id={id} type="date" value={draft.dob} {...invalid} onChange={(e) => set('dob', e.target.value)} />
                )}
              </Field>
              <Field label="State" error={errors.state}>
                {(id, invalid) => (
                  <select id={id} value={draft.state} {...invalid} onChange={(e) => set('state', e.target.value)}>
                    <option value="">Choose a state</option>
                    {STATES.map(([code, label]) => (
                      <option key={code} value={code}>{label}</option>
                    ))}
                  </select>
                )}
              </Field>
              <Choice legend="Sex" name="sex" value={draft.sex} error={errors.sex}
                options={[['M', 'Male'], ['F', 'Female']]} onChange={(v) => set('sex', v as Draft['sex'])} />
              <Choice legend="Tobacco in the last 12 months" name="tobacco" value={draft.tobacco} error={errors.tobacco}
                options={[['no', 'No'], ['yes', 'Yes']]} onChange={(v) => set('tobacco', v as Draft['tobacco'])} />
            </div>
          </section>

          <section className="card pad">
            <h2>2. Coverage</h2>
            <Choice legend="Coverage amount" name="coverage" value={customCoverage ? 'other' : draft.coverage}
              options={[...COVERAGE_PRESETS.map((v): [string, string] => [v, `$${Number(v).toLocaleString('en-US')}`]), ['other', 'Other']]}
              onChange={(v) => set('coverage', v === 'other' ? '' : v)} />
            {customCoverage && (
              <Field label="Other amount in dollars" error={errors.coverage}>
                {(id, invalid) => (
                  <input id={id} type="number" inputMode="numeric" min={1000} max={100000} step={500} value={draft.coverage}
                    {...invalid} onChange={(e) => set('coverage', e.target.value)} />
                )}
              </Field>
            )}
            <div className="grid2">
              <fieldset className="plain">
                <legend>Height</legend>
                <div className="pair">
                  <label className="unit">
                    <input type="number" inputMode="numeric" min={3} max={7} value={draft.feet} aria-label="Height, feet"
                      aria-invalid={errors.height ? true : undefined} onChange={(e) => set('feet', e.target.value)} />
                    <span>ft</span>
                  </label>
                  <label className="unit">
                    <input type="number" inputMode="numeric" min={0} max={11} value={draft.inches} aria-label="Height, inches"
                      onChange={(e) => set('inches', e.target.value)} />
                    <span>in</span>
                  </label>
                </div>
                {errors.height && <p className="error">{errors.height}</p>}
              </fieldset>
              <Field label="Weight (lb)" error={errors.weight}>
                {(id, invalid) => (
                  <input id={id} type="number" inputMode="numeric" min={50} max={700} value={draft.weight} {...invalid}
                    onChange={(e) => set('weight', e.target.value)} />
                )}
              </Field>
            </div>
          </section>

          <section className="card pad">
            <h2>3. Health</h2>
            <p className="muted small">Add each condition. Leave this empty if the client has none.</p>
            <ConditionSearch
              taken={draft.conditions.map((c) => c.categoryId)}
              onAdd={(condition) => {
                onChange({
                  ...draft,
                  conditions: [...draft.conditions, { categoryId: condition.id, name: condition.name, questions: null, answers: {} }],
                });
              }}
            />
            {draft.conditions.map((c) => (
              <ConditionCard key={c.categoryId} condition={c}
                onChange={(patch) => setCondition(c.categoryId, patch)}
                onRemove={() => onChange({ ...draft, conditions: draft.conditions.filter((x) => x.categoryId !== c.categoryId) })} />
            ))}
          </section>
        </div>

        <aside className="card pad side-col">
          <h2 className="h3">Summary</h2>
          <dl className="kv">
            <Row k="Client" v={[name, age !== null ? String(age) : ''].filter(Boolean).join(', ') || 'Not entered'} />
            <Row k="State" v={draft.state || 'Not entered'} />
            <Row k="Tobacco" v={draft.tobacco ? (draft.tobacco === 'yes' ? 'Yes' : 'No') : 'Not entered'} />
            <Row k="Coverage" v={Number(draft.coverage) > 0 ? `$${Number(draft.coverage).toLocaleString('en-US')}` : 'Not entered'} />
            <Row k="Health" v={draft.conditions.length === 0 ? 'No conditions' : `${draft.conditions.length} condition${draft.conditions.length > 1 ? 's' : ''}`} />
          </dl>
          <button className="btn primary wide" type="submit" disabled={busy !== null}>
            {busy === 'quote' ? 'Finding plans…' : 'See plans'}
          </button>
          <button className="btn wide" type="button" disabled={busy !== null} onClick={onSaveDraft}>
            {busy === 'draft' ? 'Saving…' : 'Save and finish later'}
          </button>
          <div role="status">{note && <p className="small">{note}</p>}</div>
          <div role="alert">
            {tried && Object.keys(errors).length > 0 && <p className="error">Fix the highlighted answers first.</p>}
            {error && <p className="error">{error}</p>}
          </div>
        </aside>
      </div>
    </form>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <div>
      <dt>{k}</dt>
      <dd>{v}</dd>
    </div>
  );
}

export function Field({ label, error, children }: {
  label: string;
  error?: string;
  children: (id: string, invalid: { 'aria-invalid'?: true; 'aria-describedby'?: string }) => ReactNode;
}) {
  const id = useId();
  const invalid = error ? { 'aria-invalid': true as const, 'aria-describedby': `${id}-e` } : {};
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {children(id, invalid)}
      {error && <p className="error" id={`${id}-e`}>{error}</p>}
    </div>
  );
}

export function Choice({ legend, name, value, options, onChange, error }: {
  legend: string;
  name: string;
  value: string;
  options: [string, string][];
  onChange: (value: string) => void;
  error?: string;
}) {
  return (
    <fieldset className="plain">
      <legend>{legend}</legend>
      <div className="seg">
        {options.map(([v, label], i) => (
          <label key={v} className={v === value ? 'on' : ''}>
            <input type="radio" name={name} value={v} checked={v === value} onChange={() => onChange(v)}
              aria-invalid={error && i === 0 ? true : undefined} />
            {label}
          </label>
        ))}
      </div>
      {error && <p className="error">{error}</p>}
    </fieldset>
  );
}

export function ConditionSearch({ taken, onAdd, search = searchConditions }: {
  taken: number[];
  onAdd: (c: Condition) => void;
  search?: typeof searchConditions;
}) {
  const [term, setTerm] = useState('');
  const [results, setResults] = useState<Condition[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setError(null);
    if (term.trim().length < 2) {
      setResults(null);
      return;
    }
    const abort = new AbortController();
    const timer = setTimeout(() => {
      search(term.trim(), abort.signal)
        .then(setResults)
        .catch((err) => {
          if (!abort.signal.aborted) setError(err.message);
        });
    }, 300);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [term]);

  const open = results?.filter((c) => !taken.includes(c.id)) ?? null;
  return (
    <div className="field">
      <label htmlFor="condition-search">Search conditions</label>
      <input id="condition-search" type="search" placeholder="Try diabetes, COPD, heart attack" value={term}
        autoComplete="off" onChange={(e) => setTerm(e.target.value)} />
      {error && <p className="error" role="alert">{error}</p>}
      {open && (
        <ul className="results" aria-label="Matching conditions">
          {open.length === 0 && <li className="muted small">No match. Try another word.</li>}
          {open.map((c) => (
            <li key={c.id}>
              <button type="button" onClick={() => { onAdd(c); setTerm(''); }}>
                {c.name}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function ConditionCard({ condition, onChange, onRemove, loadQuestions = getQuestions }: {
  condition: ConditionDraft;
  onChange: (patch: Partial<ConditionDraft>) => void;
  onRemove: () => void;
  loadQuestions?: typeof getQuestions;
}) {
  const [error, setError] = useState<string | null>(null);
  const { categoryId, questions, answers } = condition;

  useEffect(() => {
    if (questions) return;
    let live = true;
    loadQuestions(categoryId)
      .then((q) => live && onChange({ questions: q }))
      .catch((err) => live && setError(err.message));
    return () => {
      live = false;
    };
    // Load once per condition; onChange is recreated on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [categoryId, questions]);

  const answer = (q: Question, value: string) => onChange({ answers: { ...answers, [q.id]: value } });

  return (
    <div className="condition">
      <div className="condition-head">
        <h3>{condition.name}</h3>
        <button type="button" className="link danger" onClick={onRemove} aria-label={`Remove ${condition.name}`}>
          Remove
        </button>
      </div>
      {error && <p className="error" role="alert">{error} The quote will run without follow-up answers.</p>}
      {!questions && !error && <p className="muted small">Loading questions…</p>}
      {questions && questions.length > 0 && (
        <div className="grid2">
          {questions.map((q) =>
            q.type === 'DATE' ? (
              <Field key={q.id} label={q.label}>
                {(id) => <input id={id} type="date" value={answers[q.id] ?? ''} onChange={(e) => answer(q, e.target.value)} />}
              </Field>
            ) : q.options.length <= 2 ? (
              <Choice key={q.id} legend={q.label} name={`q-${categoryId}-${q.id}`} value={answers[q.id] ?? ''}
                options={q.options.map((o): [string, string] => [o.value, o.label])} onChange={(v) => answer(q, v)} />
            ) : (
              <Field key={q.id} label={q.label}>
                {(id) => (
                  <select id={id} value={answers[q.id] ?? ''} onChange={(e) => answer(q, e.target.value)}>
                    <option value="">Not answered</option>
                    {q.options.map((o) => (
                      <option key={o.value} value={o.value}>{o.label}</option>
                    ))}
                  </select>
                )}
              </Field>
            ),
          )}
        </div>
      )}
    </div>
  );
}
