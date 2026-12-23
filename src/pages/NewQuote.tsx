import { useEffect, useId, useState, type ReactNode } from 'react';
import { BILLING, COVERAGE_TYPES, RATE_CLASSES, TERM_YEARS, type AnswerValue, type Condition, type Product, type Question } from '../../shared/types.ts';
import { getQuestions, medicationConditions, searchConditions, searchMedications, zipLookup } from '../api.ts';
import { COVERAGE_PRESETS, draftAge, healthHistory, PRODUCTS, quoteTarget, STATES, validate, type ConditionDraft, type Draft, type Errors } from '../form.ts';

import { missingDetails } from '../../shared/details.ts';
import { ApplicationDetails } from './ApplicationDetails.tsx';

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

const dollars = (v: string) => `$${Number(v).toLocaleString('en-US')}`;

export function NewQuote({ draft, onChange, onSubmit, onSaveDraft, busy, error, note, existing }: Props) {
  const [tried, setTried] = useState(false);
  const age = draftAge(draft);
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
  const addCondition = (condition: Condition) =>
    onChange({
      ...draft,
      conditions: [...draft.conditions, { categoryId: condition.id, name: condition.name, questions: null, answers: {} }],
    });

  /** Each product has its own usual amounts, so a preset from another product is swapped for this one's. */
  function setProduct(product: Product) {
    const keep = COVERAGE_PRESETS[product].includes(draft.coverage) || !Object.values(COVERAGE_PRESETS).flat().includes(draft.coverage);
    onChange({ ...draft, product, coverage: keep ? draft.coverage : COVERAGE_PRESETS[product][Math.min(2, COVERAGE_PRESETS[product].length - 1)] });
  }

  const presets = COVERAGE_PRESETS[draft.product];
  const toApply = missingDetails({ ...draft.details, health: healthHistory(draft) }, draft.tobacco === 'yes').length;
  const customCoverage = !presets.includes(draft.coverage);

  return (
    <form className="page" onSubmit={submit} noValidate>
      <header className="page-head">
        <h1>{existing && name ? `Quote for ${name}` : 'New quote'}</h1>
        <p className="muted">Fill this in once. The same answers price the plans.</p>
      </header>

      <div className="tabs" role="group" aria-label="Product">
        {PRODUCTS.map(([value, label]) => (
          <button key={value} type="button" className={draft.product === value ? 'tab on' : 'tab'} aria-pressed={draft.product === value}
            onClick={() => setProduct(value)}>
            {label}
          </button>
        ))}
      </div>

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
              {draft.ageMode === 'dob' ? (
                <Field label="Date of birth" error={errors.dob} action={['Enter age instead', () => set('ageMode', 'age')]}>
                  {(id, invalid) => (
                    <input id={id} type="date" value={draft.dob} {...invalid} onChange={(e) => set('dob', e.target.value)} />
                  )}
                </Field>
              ) : (
                <Field label="Age" error={errors.dob} action={['Enter date of birth instead', () => set('ageMode', 'dob')]}>
                  {(id, invalid) => (
                    <input id={id} type="number" inputMode="numeric" min={18} max={100} value={draft.age} {...invalid}
                      onChange={(e) => set('age', e.target.value)} />
                  )}
                </Field>
              )}
              {draft.placeMode === 'state' ? (
                <Field label="State" error={errors.state} action={['Enter ZIP code instead', () => set('placeMode', 'zip')]}>
                  {(id, invalid) => (
                    <select id={id} value={draft.state} {...invalid} onChange={(e) => set('state', e.target.value)}>
                      <option value="">Choose a state</option>
                      {STATES.map(([code, label]) => (
                        <option key={code} value={code}>{label}</option>
                      ))}
                    </select>
                  )}
                </Field>
              ) : (
                <ZipField draft={draft} onChange={onChange} error={errors.state} />
              )}
              <Choice legend="Sex" name="sex" value={draft.sex} error={errors.sex}
                options={[['M', 'Male'], ['F', 'Female']]} onChange={(v) => set('sex', v as Draft['sex'])} />
              <Choice legend="Tobacco in the last 12 months" name="tobacco" value={draft.tobacco} error={errors.tobacco}
                options={[['no', 'No'], ['yes', 'Yes']]} onChange={(v) => set('tobacco', v as Draft['tobacco'])} />
            </div>
          </section>

          <section className="card pad">
            <h2>2. Coverage</h2>
            <Choice legend="Quote by" name="quoteBy" value={draft.quoteBy}
              options={[['coverage', 'Coverage amount'], ['premium', 'Monthly premium']]}
              onChange={(v) => set('quoteBy', v as Draft['quoteBy'])} />
            {draft.quoteBy === 'coverage' ? (
              <>
                <Choice legend="Coverage amount" name="coverage" value={customCoverage ? 'other' : draft.coverage}
                  options={[...presets.map((v): [string, string] => [v, dollars(v)]), ['other', 'Other']]}
                  onChange={(v) => set('coverage', v === 'other' ? '' : v)} />
                {customCoverage && (
                  <Field label="Other amount in dollars" error={errors.coverage}>
                    {(id, invalid) => (
                      <input id={id} type="number" inputMode="numeric" min={1000} step={500} value={draft.coverage}
                        {...invalid} onChange={(e) => set('coverage', e.target.value)} />
                    )}
                  </Field>
                )}
              </>
            ) : (
              <Field label="Monthly premium the client wants to pay, in dollars" error={errors.coverage}>
                {(id, invalid) => (
                  <input id={id} type="number" inputMode="decimal" min={5} max={5000} step={5} value={draft.premium} placeholder="75"
                    {...invalid} onChange={(e) => set('premium', e.target.value)} />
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
              {draft.product === 'fex' && (
                <Field label="Coverage type">
                  {(id) => (
                    <select id={id} value={draft.coverageType} onChange={(e) => set('coverageType', e.target.value)}>
                      <option value="">Level, graded and guaranteed</option>
                      {COVERAGE_TYPES.map(([value, label]) => <option key={value} value={value}>{label} only</option>)}
                    </select>
                  )}
                </Field>
              )}
              {draft.product === 'term' && (
                <Field label="Term length">
                  {(id) => (
                    <select id={id} value={draft.termYears} onChange={(e) => set('termYears', e.target.value)}>
                      <option value="">Any length</option>
                      {TERM_YEARS.map((years) => <option key={years} value={years}>{years} years</option>)}
                    </select>
                  )}
                </Field>
              )}
              <Field label="Payment type">
                {(id) => (
                  <select id={id} value={draft.billing} onChange={(e) => set('billing', e.target.value)}>
                    <option value="">Any way of paying</option>
                    {BILLING.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </select>
                )}
              </Field>
              <Field label="Rate class">
                {(id) => (
                  <select id={id} value={draft.rateClass} onChange={(e) => set('rateClass', e.target.value)}>
                    <option value="">Any rate class</option>
                    {RATE_CLASSES.map((value) => <option key={value} value={value}>{value}</option>)}
                  </select>
                )}
              </Field>
            </div>
          </section>

          <section className="card pad">
            <h2>3. Health</h2>
            <p className="muted small">Add each condition. Leave this empty if the client has none.</p>
            <ConditionSearch taken={draft.conditions.map((c) => c.categoryId)} onAdd={addCondition} />
            {draft.conditions.map((c) => (
              <ConditionCard key={c.categoryId} condition={c}
                onChange={(patch) => setCondition(c.categoryId, patch)}
                onRemove={() => onChange({ ...draft, conditions: draft.conditions.filter((x) => x.categoryId !== c.categoryId) })} />
            ))}
            <Medications
              medications={draft.medications}
              taken={draft.conditions.map((c) => c.categoryId)}
              onChange={(medications) => set('medications', medications)}
              onAddCondition={addCondition}
            />
          </section>

          <ApplicationDetails draft={draft} onChange={onChange} />
        </div>

        <aside className="card pad side-col">
          <h2 className="h3">Summary</h2>
          <dl className="kv">
            <Row k="Product" v={PRODUCTS.find(([value]) => value === draft.product)![1]} />
            <Row k="Client" v={[name, age !== null ? String(age) : ''].filter(Boolean).join(', ') || 'Not entered'} />
            <Row k="State" v={draft.state || 'Not entered'} />
            <Row k="Tobacco" v={draft.tobacco ? (draft.tobacco === 'yes' ? 'Yes' : 'No') : 'Not entered'} />
            <Row k={draft.quoteBy === 'premium' ? 'Budget' : 'Coverage'} v={quoteTarget(draft)} />
            <Row k="Health" v={draft.conditions.length === 0 ? 'No conditions' : `${draft.conditions.length} condition${draft.conditions.length > 1 ? 's' : ''}`} />
            <Row k="Application" v={toApply === 0 ? 'Complete' : `${toApply} to answer`} />
            {draft.medications.length > 0 && <Row k="Medications" v={String(draft.medications.length)} />}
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

/** A ZIP code box that fills in the state once the ZIP is found. */
export function ZipField({ draft, onChange, error }: { draft: Draft; onChange: (draft: Draft) => void; error?: string }) {
  const [place, setPlace] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);

  useEffect(() => {
    setMissing(false);
    if (!/^\d{5}$/.test(draft.zip)) {
      setPlace(null);
      return;
    }
    let live = true;
    zipLookup(draft.zip)
      .then((found) => {
        if (!live) return;
        setPlace(`${found.city}, ${found.state}`);
        if (found.state !== draft.state) onChange({ ...draft, state: found.state });
      })
      .catch(() => {
        if (!live) return;
        setPlace(null);
        setMissing(true);
        if (draft.state) onChange({ ...draft, state: '' });
      });
    return () => {
      live = false;
    };
    // Look up once per ZIP; draft and onChange change on every keystroke elsewhere in the form.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft.zip]);

  return (
    <Field label="ZIP code" error={missing ? 'That ZIP code was not found.' : error}
      action={['Choose a state instead', () => onChange({ ...draft, placeMode: 'state' })]}>
      {(id, invalid) => (
        <>
          <input id={id} inputMode="numeric" maxLength={5} autoComplete="off" value={draft.zip} {...invalid}
            onChange={(e) => onChange({ ...draft, zip: e.target.value.replace(/\D/g, ''), state: '' })} />
          {place && <p className="muted small" role="status">{place}</p>}
        </>
      )}
    </Field>
  );
}

export function Field({ label, error, action, children }: {
  label: string;
  error?: string;
  /** A small link beside the label, for example to switch to another way of answering. */
  action?: [string, () => void];
  children: (id: string, invalid: { 'aria-invalid'?: true; 'aria-describedby'?: string }) => ReactNode;
}) {
  const id = useId();
  const invalid = error ? { 'aria-invalid': true as const, 'aria-describedby': `${id}-e` } : {};
  return (
    <div className="field">
      <div className="field-top">
        <label htmlFor={id}>{label}</label>
        {action && <button type="button" className="link swap" onClick={action[1]}>{action[0]}</button>}
      </div>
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

/** Type-ahead search: waits for the agent to stop typing, then shows matches to pick from. */
function useSearch<T>(term: string, min: number, search: (term: string, signal: AbortSignal) => Promise<T[]>) {
  const [results, setResults] = useState<T[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setError(null);
    if (term.trim().length < min) {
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
    }, 600);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [term]);
  return { results, error };
}

export function ConditionSearch({ taken, onAdd, search = searchConditions }: {
  taken: number[];
  onAdd: (c: Condition) => void;
  search?: typeof searchConditions;
}) {
  const [term, setTerm] = useState('');
  const { results, error } = useSearch(term, 3, search);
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

/**
 * Carriers read a medicine as a sign of a condition. Picking one here asks which conditions it points to,
 * so the agent can add them and answer their questions.
 */
function Medications({ medications, taken, onChange, onAddCondition }: {
  medications: string[];
  taken: number[];
  onChange: (medications: string[]) => void;
  onAddCondition: (c: Condition) => void;
}) {
  const [term, setTerm] = useState('');
  const { results, error } = useSearch(term, 3, searchMedications);
  const [suggested, setSuggested] = useState<Record<string, Condition[]>>({});
  const [failed, setFailed] = useState<string | null>(null);
  const open = results?.filter((name) => !medications.includes(name)) ?? null;

  function load(name: string, others: string[]) {
    setFailed(null);
    medicationConditions(name, others)
      .then((found) => setSuggested((now) => ({ ...now, [name]: found })))
      .catch((err) => setFailed(`Could not check what ${name} is used for: ${err.message}`));
  }
  // A saved client comes back with medicines already listed, so look those up too.
  useEffect(() => {
    medications.filter((name) => !(name in suggested)).forEach((name) => load(name, medications.filter((m) => m !== name)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function add(name: string) {
    onChange([...medications, name]);
    setTerm('');
    load(name, medications);
  }

  return (
    <div className="meds">
      <div className="field">
        <label htmlFor="medication-search">Search medications</label>
        <input id="medication-search" type="search" placeholder="Try metformin, lisinopril" value={term}
          autoComplete="off" onChange={(e) => setTerm(e.target.value)} />
        <p className="muted small">A medicine can point to a condition the carrier will ask about.</p>
        {(error || failed) && <p className="error" role="alert">{error || failed}</p>}
        {open && (
          <ul className="results" aria-label="Matching medications">
            {open.length === 0 && <li className="muted small">No match. Try another spelling.</li>}
            {open.map((name) => (
              <li key={name}>
                <button type="button" onClick={() => add(name)}>{name}</button>
              </li>
            ))}
          </ul>
        )}
      </div>
      {medications.length > 0 && (
        <ul className="rows">
          {medications.map((name) => {
            const conditions = suggested[name];
            const toAdd = conditions?.filter((c) => !taken.includes(c.id)) ?? [];
            return (
              <li key={name}>
                <span className="entry">
                  <span>{name}</span>
                  <span className="muted small">
                    {!conditions
                      ? 'Checking what it is used for…'
                      : conditions.length === 0
                        ? 'No condition linked to it.'
                        : toAdd.length === 0
                          ? `Linked to ${conditions.map((c) => c.name).join(', ')}, already added.`
                          : 'Often taken for:'}
                  </span>
                  {toAdd.length > 0 && (
                    <span className="suggest">
                      {toAdd.map((c) => (
                        <button key={c.id} type="button" className="btn small-btn" onClick={() => onAddCondition(c)}>Add {c.name}</button>
                      ))}
                    </span>
                  )}
                </span>
                <button type="button" className="link danger" aria-label={`Remove ${name}`}
                  onClick={() => onChange(medications.filter((m) => m !== name))}>Remove</button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

const isAnswered = (value: AnswerValue | undefined) => (Array.isArray(value) ? value.length > 0 : Boolean(value));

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

  const answer = (q: Question, value: AnswerValue) => onChange({ answers: { ...answers, [q.id]: value } });
  const text = (q: Question) => (typeof answers[q.id] === 'string' ? (answers[q.id] as string) : '');
  const left = questions ? questions.filter((q) => !isAnswered(answers[q.id])).length : 0;

  return (
    <div className="condition">
      <div className="condition-head">
        <h3>
          {condition.name}{' '}
          {questions && questions.length > 0 && (
            <span className={left === 0 ? 'chip level' : 'chip amber'}>{left === 0 ? 'Complete' : `${left} to answer`}</span>
          )}
        </h3>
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
                {(id) => <input id={id} type="date" value={text(q)} onChange={(e) => answer(q, e.target.value)} />}
              </Field>
            ) : q.type === 'CHECKBOX' && q.options.length > 0 ? (
              <CheckAny key={q.id} question={q} value={answers[q.id]} onChange={(v) => answer(q, v)} />
            ) : q.options.length === 0 ? (
              <Field key={q.id} label={q.label}>
                {(id) => <input id={id} value={text(q)} maxLength={200} onChange={(e) => answer(q, e.target.value)} />}
              </Field>
            ) : q.options.length <= 2 ? (
              <Choice key={q.id} legend={q.label} name={`q-${categoryId}-${q.id}`} value={text(q)}
                options={q.options.map((o): [string, string] => [o.value, o.label])} onChange={(v) => answer(q, v)} />
            ) : (
              <Field key={q.id} label={q.label}>
                {(id) => (
                  <select id={id} value={text(q)} onChange={(e) => answer(q, e.target.value)}>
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

/** A "check any that apply" question: the answer is the list of ticked options. */
function CheckAny({ question, value, onChange }: { question: Question; value: AnswerValue | undefined; onChange: (value: string[]) => void }) {
  const ticked = Array.isArray(value) ? value : value ? [value] : [];
  return (
    <fieldset className="plain span2">
      <legend>{question.label}</legend>
      <div className="checks">
        {question.options.map((o) => (
          <label key={o.value} className="check">
            <input type="checkbox" checked={ticked.includes(o.value)}
              onChange={() => onChange(ticked.includes(o.value) ? ticked.filter((v) => v !== o.value) : [...ticked, o.value])} />
            {o.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
