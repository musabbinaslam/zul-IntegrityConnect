import { useEffect, useState, type ReactNode } from 'react';
import { MAX_PEOPLE, RELATIONS, RIDERS, emptyPerson, emptyPolicy, missingDetails, type ClientDetails, type HeldPolicy, type Person, type YesNo } from '../../shared/details.ts';
import { HEALTH_GROUPS, emptyEntry, type HealthEntry, type HealthGroup } from '../../shared/health.ts';
import { zipLookup } from '../api.ts';
import { healthHistory, STATES, type Draft } from '../form.ts';
import { Choice, Field } from './NewQuote.tsx';

const YES_NO: [string, string][] = [['yes', 'Yes'], ['no', 'No']];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** What carriers ask on the application itself. Nothing here changes a price, so all of it can wait. */
export function ApplicationDetails({ draft, onChange }: { draft: Draft; onChange: (draft: Draft) => void }) {
  const d = draft.details;
  const set = (patch: Partial<ClientDetails>) => onChange({ ...draft, details: { ...d, ...patch } });
  const history = healthHistory(draft);
  const missing = missingDetails({ ...d, health: history });
  const left = (...names: string[]) => names.filter((n) => missing.includes(n)).length;

  // The ZIP code from the top of the form is the client's own, and it gives the city.
  const zip = d.zip || draft.zip;
  useEffect(() => {
    if (!/^\d{5}$/.test(zip) || (d.zip && d.city)) return;
    let live = true;
    zipLookup(zip).then((found) => live && set({ zip, city: d.city || found.city })).catch(() => {});
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zip]);

  const text = (label: string, key: 'middleName' | 'email' | 'phone' | 'street' | 'city' | 'zip' | 'birthCountry', type = 'text', max = 80) => (
    <Field label={label}>
      {(id) => <input id={id} type={type} maxLength={max} autoComplete="off" value={d[key]} onChange={(e) => set({ [key]: e.target.value })} />}
    </Field>
  );
  const yesNo = (legend: string, key: 'ownerSame' | 'existing' | 'pending' | 'notOwned' | 'replace') => (
    <Choice legend={legend} name={`app-${key}`} value={d[key]} options={YES_NO} onChange={(v) => set({ [key]: v as YesNo })} />
  );

  const setHealth = (id: HealthGroup, patch: Partial<HealthEntry>) => set({ health: { ...d.health, [id]: { ...emptyEntry, ...history[id], ...patch } } });
  const unanswered = HEALTH_GROUPS.filter(({ id }) => !history[id]?.had);

  return (
    <section className="card pad">
      <h2>4. For the application</h2>
      <p className="muted small">Carriers ask for these when you apply. They do not change the price, so you can see plans first. The autofill extension fills them in for you.</p>

      <Part title="Contact and birthplace" left={left('phone', 'email', 'street address', 'city', 'ZIP code', 'place of birth', 'citizenship')}>
        <div className="grid2">
          {text('Phone', 'phone', 'tel', 30)}
          {text('Email', 'email', 'email', 200)}
          {text('Street address', 'street', 'text', 200)}
          {text('City', 'city')}
          {text('ZIP code', 'zip', 'text', 10)}
          {text('Middle name', 'middleName')}
          <Field label="Place of birth">
            {(id) => (
              <select id={id} value={d.birthState} onChange={(e) => set({ birthState: e.target.value })}>
                <option value="">Not answered</option>
                <option value="other">Outside the United States</option>
                {STATES.map(([code, label]) => <option key={code} value={code}>{label}</option>)}
              </select>
            )}
          </Field>
          {d.birthState === 'other' && text('Country of birth', 'birthCountry')}
          <Field label="Citizenship">
            {(id) => (
              <select id={id} value={d.citizenship} onChange={(e) => set({ citizenship: e.target.value as ClientDetails['citizenship'] })}>
                <option value="">Not answered</option>
                <option value="citizen">U.S. citizen</option>
                <option value="resident">Permanent legal resident</option>
                <option value="neither">Neither</option>
              </select>
            )}
          </Field>
        </div>
      </Part>

      <Part title="Beneficiaries" left={left('beneficiary')}>
        <People title="Beneficiary" people={d.beneficiaries.length ? d.beneficiaries : [emptyPerson]} share onChange={(beneficiaries) => set({ beneficiaries })} />
        <People title="Backup beneficiary" people={d.backups} share onChange={(backups) => set({ backups })} />
      </Part>

      <Part title="Owner and existing insurance" left={left('policy owner', 'existing insurance', 'pending applications', 'policies someone else owns', 'replacement')}>
        <div className="grid2">
          {yesNo('Will the client own this policy?', 'ownerSame')}
          {yesNo('Does the client have life insurance or annuities now?', 'existing')}
          {yesNo('Any other application pending?', 'pending')}
          {yesNo("Any policy on the client's life that they do not own, or sold?", 'notOwned')}
          {d.existing !== 'no' && yesNo('Will this policy replace one they have?', 'replace')}
        </div>
        {d.ownerSame === 'no' && <PersonFields title="Owner" person={d.owner} onChange={(owner) => set({ owner })} />}
        {(d.existing === 'yes' || d.pending === 'yes') && (
          <Policies policies={d.policies.length ? d.policies : [emptyPolicy]} onChange={(policies) => set({ policies })} />
        )}
      </Part>

      <Part title="Payment day and extras" left={left('payment day')}>
        <div className="grid2">
          <Field label="Preferred payment day">
            {(id) => (
              <select id={id} value={d.payDay} onChange={(e) => set({ payDay: e.target.value })}>
                <option value="">Not answered</option>
                {Array.from({ length: 28 }, (_, i) => String(i + 1)).map((n) => <option key={n} value={n}>Day {n} of the month</option>)}
              </select>
            )}
          </Field>
          <fieldset className="plain span2">
            <legend>Extra benefits (riders) the client wants</legend>
            <div className="checks">
              {RIDERS.map((r) => (
                <label key={r} className="check">
                  <input type="checkbox" checked={d.riders.includes(r)} onChange={() => set({ riders: d.riders.includes(r) ? d.riders.filter((x) => x !== r) : [...d.riders, r] })} />
                  {r}
                </label>
              ))}
            </div>
          </fieldset>
        </div>
        <p className="muted small">Riders cost extra, so the extension reminds you of them and you tick them on the carrier's page.</p>
      </Part>

      <Part title="Health history" left={unanswered.length}>
        <p className="muted small">
          Has the client <strong>ever</strong> had any of these? Carriers ask about different periods, so the dates decide which answer fits each one.
        </p>
        {unanswered.length > 0 && (
          <button type="button" className="btn small-btn start-btn" onClick={() => set({ health: { ...d.health, ...Object.fromEntries(unanswered.map(({ id }) => [id, { ...emptyEntry, had: 'no' }])) } })}>
            No to {unanswered.length === HEALTH_GROUPS.length ? 'all of these' : `the other ${unanswered.length}`}
          </button>
        )}
        <div className="health-list">
          {HEALTH_GROUPS.map(({ id, label }) => {
            const entry = history[id] ?? emptyEntry;
            const dated = id !== 'care' && id !== 'tests';
            return (
              <div key={id} className="health-item">
                <Choice legend={label} name={`health-${id}`} value={entry.had} options={YES_NO} onChange={(v) => setHealth(id, { had: v as HealthEntry['had'] })} />
                {entry.had === 'yes' && (
                  <div className="grid2">
                    <Field label="Which one, by name">
                      {(fid) => <input id={fid} value={entry.what} maxLength={300} placeholder={dated ? 'For example: breast cancer' : ''} onChange={(e) => setHealth(id, { what: e.target.value })} />}
                    </Field>
                    {dated && (
                      <>
                        <MonthField label="Diagnosed" value={entry.diagnosed} onChange={(diagnosed) => setHealth(id, { diagnosed })} />
                        <MonthField label="Last treatment or medicine" value={entry.treated} onChange={(treated) => setHealth(id, { treated })} />
                        <Choice legend="Still treated or on medicine for it?" name={`health-${id}-now`} value={entry.current} options={YES_NO} onChange={(v) => setHealth(id, { current: v as HealthEntry['current'] })} />
                      </>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </Part>
    </section>
  );
}

function Part({ title, left, children }: { title: string; left: number; children: ReactNode }) {
  return (
    <details className="part">
      <summary>
        <span>{title}</span>
        <span className={left === 0 ? 'chip level' : 'chip amber'}>{left === 0 ? 'Complete' : `${left} to answer`}</span>
      </summary>
      <div className="part-body">{children}</div>
    </details>
  );
}

function People({ title, people, share, onChange }: { title: string; people: Person[]; share: boolean; onChange: (people: Person[]) => void }) {
  return (
    <>
      {people.map((p, i) => (
        <PersonFields key={i} title={people.length > 1 ? `${title} ${i + 1}` : title} person={p} share={share}
          onChange={(next) => onChange(people.map((x, n) => (n === i ? next : x)))}
          onRemove={people.length > 1 || title.startsWith('Backup') ? () => onChange(people.filter((_, n) => n !== i)) : undefined} />
      ))}
      {people.length < MAX_PEOPLE && (
        <button type="button" className="btn small-btn start-btn" onClick={() => onChange([...people, emptyPerson])}>
          Add {people.length ? 'another' : 'a'} {title.toLowerCase()}
        </button>
      )}
    </>
  );
}

function PersonFields({ title, person, share, onChange, onRemove }: { title: string; person: Person; share?: boolean; onChange: (person: Person) => void; onRemove?: () => void }) {
  const field = (label: string, key: keyof Person, type = 'text', max = 80) => (
    <Field label={label}>
      {(id) => <input id={id} type={type} maxLength={max} autoComplete="off" value={person[key]} onChange={(e) => onChange({ ...person, [key]: e.target.value })} />}
    </Field>
  );
  return (
    <fieldset className="condition">
      <legend className="sr-only">{title}</legend>
      <div className="condition-head">
        <h3>{title}</h3>
        {onRemove && <button type="button" className="link danger" aria-label={`Remove ${title.toLowerCase()}`} onClick={onRemove}>Remove</button>}
      </div>
      <div className="grid2">
        {field('First name', 'first')}
        {field('Last name', 'last')}
        <Field label="Relationship to the client">
          {(id) => (
            <select id={id} value={person.relation} onChange={(e) => onChange({ ...person, relation: e.target.value })}>
              <option value="">Not answered</option>
              {RELATIONS.map((r) => <option key={r} value={r}>{r}</option>)}
            </select>
          )}
        </Field>
        {field('Date of birth', 'dob', 'date', 10)}
        {share && field('Share, in percent', 'share', 'text', 6)}
        {field('Phone', 'phone', 'tel', 30)}
        {field('Full address', 'address', 'text', 250)}
      </div>
    </fieldset>
  );
}

function Policies({ policies, onChange }: { policies: HeldPolicy[]; onChange: (policies: HeldPolicy[]) => void }) {
  const FIELDS: [string, keyof HeldPolicy, number][] = [['Company', 'company', 120], ['Coverage in dollars', 'amount', 12], ['Policy number', 'number', 40], ['Year issued', 'issued', 10]];
  return (
    <>
      {policies.map((p, i) => (
        <fieldset key={i} className="condition">
          <legend className="sr-only">Existing policy {i + 1}</legend>
          <div className="condition-head">
            <h3>Existing policy {policies.length > 1 ? i + 1 : ''}</h3>
            {policies.length > 1 && <button type="button" className="link danger" aria-label={`Remove existing policy ${i + 1}`} onClick={() => onChange(policies.filter((_, n) => n !== i))}>Remove</button>}
          </div>
          <div className="grid2">
            {FIELDS.map(([label, key, max]) => (
              <Field key={key} label={label}>
                {(id) => <input id={id} maxLength={max} autoComplete="off" value={p[key]} onChange={(e) => onChange(policies.map((x, n) => (n === i ? { ...x, [key]: e.target.value } : x)))} />}
              </Field>
            ))}
          </div>
        </fieldset>
      ))}
      {policies.length < MAX_PEOPLE && <button type="button" className="btn small-btn start-btn" onClick={() => onChange([...policies, emptyPolicy])}>Add another policy</button>}
    </>
  );
}

/** A month and a year. Kept here until both are given, so a half-typed date is never saved. */
function MonthField({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  const [month, setMonth] = useState(value.slice(5));
  const [year, setYear] = useState(value.slice(0, 4));
  function change(m: string, y: string) {
    setMonth(m);
    setYear(y);
    const next = m && /^(19|20)\d{2}$/.test(y) ? `${y}-${m}` : '';
    if (next !== value) onChange(next);
  }
  return (
    <fieldset className="plain">
      <legend>{label}</legend>
      <div className="pair">
        <select aria-label={`${label}, month`} value={month} onChange={(e) => change(e.target.value, year)}>
          <option value="">Month</option>
          {MONTHS.map((name, i) => <option key={name} value={String(i + 1).padStart(2, '0')}>{name}</option>)}
        </select>
        <input aria-label={`${label}, year`} inputMode="numeric" maxLength={4} placeholder="Year" value={year} onChange={(e) => change(month, e.target.value.replace(/\D/g, ''))} />
      </div>
    </fieldset>
  );
}
