import { useEffect, useId, useState, type ReactNode } from 'react';
import {
  MAX_PEOPLE, RELATIONS, RIDERS, emptyPerson, emptyPolicy, emptyUnowned, missingIn, replaces,
  type ClientDetails, type DetailBlock, type HeldPolicy, type Person, type UnownedPolicy, type YesNo,
} from '../../shared/details.ts';
import { EVENTS, HEALTH_GROUPS, LIFE_GROUPS, UNDATED, emptyEntry, eventsIn, namesOf, type HealthEntry, type HealthGroup, type HealthHistory } from '../../shared/health.ts';
import { INSURERS } from '../../shared/insurers.ts';
import { listCarriers, zipLookup } from '../api.ts';
import { healthHistory, STATES, type Draft } from '../form.ts';
import { Choice, Field } from './NewQuote.tsx';

const YES_NO: [string, string][] = [['yes', 'Yes'], ['no', 'No']];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export interface BlockProps {
  d: ClientDetails;
  set: (patch: Partial<ClientDetails>) => void;
  /** Conditions already given elsewhere on the form count as answered here. */
  history: HealthHistory;
  /** The client is filling this in, not the agent. */
  self?: boolean;
  usesTobacco?: boolean;
  carriers?: () => Promise<string[]>;
}

const TITLES: Record<DetailBlock, string> = {
  contact: 'Contact and birthplace', beneficiaries: 'Beneficiaries', insurance: 'Owner and existing insurance',
  payment: 'Payment day and extras', lifestyle: 'Work and lifestyle', history: 'Health history',
};

/** What carriers ask on the application itself. Nothing here changes a price, so all of it can wait. */
export function ApplicationDetails({ draft, onChange }: { draft: Draft; onChange: (draft: Draft) => void }) {
  const d = draft.details;
  const set = (patch: Partial<ClientDetails>) => onChange({ ...draft, details: { ...d, ...patch } });
  const history = healthHistory(draft);

  // The ZIP code from the top of the form is the client's own, and it gives the city.
  const zip = d.zip || draft.zip;
  useEffect(() => {
    if (!/^\d{5}$/.test(zip) || (d.zip && d.city)) return;
    let live = true;
    zipLookup(zip).then((found) => live && set({ zip, city: d.city || found.city })).catch(() => {});
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zip]);

  const usesTobacco = draft.tobacco === 'yes';
  return (
    <section className="card pad">
      <h2>4. For the application</h2>
      <p className="muted small">Carriers ask for these when you apply. They do not change the price, so you can see plans first. The autofill extension fills them in for you.</p>
      {(Object.keys(TITLES) as DetailBlock[]).map((block) => {
        const left = missingIn(block, { ...d, health: history }, usesTobacco).length;
        return (
          <details key={block} className="part">
            <summary>
              <span>{TITLES[block]}</span>
              <span className={left === 0 ? 'chip level' : 'chip amber'}>{left === 0 ? 'Complete' : `${left} to answer`}</span>
            </summary>
            <div className="part-body"><Block block={block} d={d} set={set} history={history} usesTobacco={usesTobacco} /></div>
          </details>
        );
      })}
    </section>
  );
}

/** One block of questions. The agent's quote form and the forms sent to clients both use these. */
export function Block({ block, ...props }: BlockProps & { block: DetailBlock }) {
  const Body = { contact: Contact, beneficiaries: Beneficiaries, insurance: Insurance, payment: Payment, lifestyle: Lifestyle, history: History }[block];
  return <Body {...props} />;
}

function Contact({ d, set, self }: BlockProps) {
  const text = (label: string, key: 'middleName' | 'suffix' | 'email' | 'phone' | 'street' | 'unit' | 'city' | 'zip' | 'birthCountry', type = 'text', max = 80) => (
    <Field label={label}>
      {(id) => <input id={id} type={type} maxLength={max} autoComplete="off" value={d[key]} onChange={(e) => set({ [key]: e.target.value })} />}
    </Field>
  );
  return (
    <>
      <div className="grid2">
        {text('Mobile phone', 'phone', 'tel', 30)}
        {text('Email', 'email', 'email', 200)}
        {text('Street address, not a P.O. box', 'street', 'text', 200)}
        {text('Apartment or unit (optional)', 'unit', 'text', 20)}
        {text('City', 'city')}
        {text('ZIP code', 'zip', 'text', 10)}
        {text('Middle name (optional)', 'middleName')}
        <Field label="Suffix (optional)">
          {(id) => (
            <select id={id} value={d.suffix} onChange={(e) => set({ suffix: e.target.value })}>
              <option value="">None</option>
              {['Jr', 'Sr', 'II', 'III', 'IV'].map((x) => <option key={x}>{x}</option>)}
            </select>
          )}
        </Field>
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
      {!self && <p className="muted small">Use the client's own phone and email, never yours. Transamerica stops the application if they are not the client's.</p>}
    </>
  );
}

function Beneficiaries({ d, set, self }: BlockProps) {
  return (
    <>
      <People title="Beneficiary" self={self} people={d.beneficiaries.length ? d.beneficiaries : [emptyPerson]} share onChange={(beneficiaries) => set({ beneficiaries })} />
      <People title="Backup beneficiary" self={self} people={d.backups} share onChange={(backups) => set({ backups })} />
    </>
  );
}

function Insurance({ d, set, self, carriers }: BlockProps) {
  const name = useId();
  const yesNo = (legend: string, key: 'ownerSame' | 'existing' | 'pending' | 'notOwned', then: (v: YesNo) => Partial<ClientDetails> = () => ({})) => (
    <Choice legend={legend} name={`${name}-${key}`} value={d[key]} options={YES_NO} onChange={(v) => set({ [key]: v as YesNo, ...then(v as YesNo) })} />
  );
  const holds = d.existing === 'yes' || d.pending === 'yes';
  // The first policy appears by itself, already marked as what was answered.
  const start = (existing: YesNo, pending: YesNo): Partial<ClientDetails> => ({
    policies: existing !== 'yes' && pending !== 'yes' ? [] : d.policies.length ? d.policies : [{ ...emptyPolicy, status: existing === 'yes' ? 'existing' : 'pending' }],
  });
  const setPolicies = (policies: HeldPolicy[]) => set({ policies });
  const total = d.policies.filter((p) => p.status === 'pending').reduce((sum, p) => sum + (Number(p.amount.replace(/\D/g, '')) || 0), 0);
  return (
    <>
      <div className="grid2">
        {yesNo(self ? 'Will you own this policy?' : 'Will the client own this policy?', 'ownerSame')}
        {yesNo(self ? 'Do you have life insurance or annuities now?' : 'Does the client have life insurance or annuities now?', 'existing', (v) => start(v, d.pending))}
        {yesNo('Any other life insurance application still pending?', 'pending', (v) => start(d.existing, v))}
        {yesNo(self ? 'Does someone else own a policy on your life, or did you sell one?' : "Does someone else own a policy on the client's life, or was one sold?", 'notOwned', (v) => ({ unowned: v === 'yes' ? (d.unowned.length ? d.unowned : [emptyUnowned]) : [] }))}
      </div>
      {d.ownerSame === 'no' && <PersonFields title="Owner" self={self} person={d.owner} onChange={(owner) => set({ owner })} />}
      {holds && (
        <Rows items={d.policies.length ? d.policies : [emptyPolicy]} empty={emptyPolicy} title="Policy" add="Add another policy" onChange={setPolicies}>
          {(p, change, i) => (
            <>
              <CarrierSearch label="Insurance company" value={p.company} carriers={carriers} onChange={(company) => change({ company })} />
              <Text label="Policy number" value={p.number} max={40} onChange={(number) => change({ number })} />
              <Text label="Coverage in dollars" value={p.amount} max={12} onChange={(amount) => change({ amount })} />
              <Choice legend="In force or pending?" name={`${name}-s${i}`} value={p.status} options={[['existing', 'In force'], ['pending', 'Pending']]} onChange={(v) => change({ status: v as HeldPolicy['status'] })} />
              <Field label="Type of coverage">
                {(id) => (
                  <select id={id} value={p.kind} onChange={(e) => change({ kind: e.target.value as HeldPolicy['kind'] })}>
                    <option value="">Not answered</option>
                    <option value="personal">Personal</option>
                    <option value="group">Group, through work</option>
                    <option value="business">Business</option>
                  </select>
                )}
              </Field>
              <Text label="Year issued (optional)" value={p.issued} max={10} onChange={(issued) => change({ issued })} />
              <Choice legend="Will the new policy replace this one?" name={`${name}-r${i}`} value={p.replacing} options={YES_NO} onChange={(v) => change({ replacing: v as YesNo })} />
            </>
          )}
        </Rows>
      )}
      {holds && replaces(d) && !self && (
        <p className="muted small">
          Replaces existing insurance: <strong>{replaces(d) === 'yes' ? 'Yes' : 'No'}</strong>, worked out from the policies above so the two answers always match.
          {total > 0 && <> Pending insurance in total: <strong>${total.toLocaleString('en-US')}</strong>.</>}
        </p>
      )}
      {d.notOwned === 'yes' && (
        <Rows items={d.unowned.length ? d.unowned : [emptyUnowned]} empty={emptyUnowned} title="Policy someone else owns" add="Add another one" onChange={(unowned) => set({ unowned })}>
          {(p: UnownedPolicy, change) => (
            <>
              <CarrierSearch label="Insurance company" value={p.company} carriers={carriers} onChange={(company) => change({ company })} />
              <Text label="Owner's name" value={p.owner} max={120} onChange={(owner) => change({ owner })} />
              <Text label="Total insurance in dollars" value={p.amount} max={12} onChange={(amount) => change({ amount })} />
            </>
          )}
        </Rows>
      )}
    </>
  );
}

function Payment({ d, set, self }: BlockProps) {
  return (
    <>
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
          <legend>Extra benefits (riders) {self ? 'you want' : 'the client wants'}</legend>
          <Ticks options={RIDERS} on={d.riders} onChange={(riders) => set({ riders })} />
        </fieldset>
      </div>
      <p className="muted small">{self ? 'These can cost extra. Your agent will go over them with you.' : "Riders cost extra, so the extension reminds you of them and you tick them on the carrier's page."}</p>
    </>
  );
}

function Lifestyle({ d, set, history, self, usesTobacco }: BlockProps) {
  const name = useId();
  return (
    <>
      <div className="grid2">
        <Text label="Occupation" value={d.occupation} max={80} hint="For example: Retired" onChange={(occupation) => set({ occupation })} />
        <Choice legend={`${self ? 'Do you work' : 'Works'} in cannabis, a casino, virtual currency, precious metals, or foreign energy or arms?`} name={`${name}-w`} value={d.riskyWork} options={YES_NO} onChange={(v) => set({ riskyWork: v as YesNo })} />
        {!usesTobacco && (
          <Field label="Last used tobacco or nicotine">
            {(id) => (
              <select id={id} value={d.lastTobacco} onChange={(e) => set({ lastTobacco: e.target.value as ClientDetails['lastTobacco'] })}>
                <option value="">Not answered</option>
                <option value="never">Never</option>
                <option value="24">13 to 24 months ago</option>
                <option value="36">25 to 36 months ago</option>
                <option value="over">More than 36 months ago</option>
              </select>
            )}
          </Field>
        )}
      </div>
      <Conditions groups={LIFE_GROUPS} life d={d} set={set} history={history} self={self} />
    </>
  );
}

function History({ d, set, history, self }: BlockProps) {
  return <Conditions groups={HEALTH_GROUPS} d={d} set={set} history={history} self={self} />;
}

function Conditions({ groups, life = false, d, set, history, self }: BlockProps & { groups: typeof HEALTH_GROUPS; life?: boolean }) {
  const name = useId();
  const change = (id: HealthGroup, patch: Partial<HealthEntry>) => set({ health: { ...d.health, [id]: { ...emptyEntry, ...history[id], ...patch } } });
  const open = groups.filter(({ id }) => !history[id]?.had);
  return (
    <>
      <p className="muted small">
        {self ? 'Have you' : 'Has the client'} <strong>ever</strong> {life ? 'done or had' : 'had'} any of these? Carriers ask about different periods, so the dates decide which answer fits each one.
      </p>
      {open.length > 0 && (
        <button type="button" className="btn small-btn start-btn" onClick={() => set({ health: { ...d.health, ...Object.fromEntries(open.map(({ id }) => [id, { ...emptyEntry, had: 'no' }])) } })}>
          No to {open.length === groups.length ? 'all of these' : `the other ${open.length}`}
        </button>
      )}
      <div className="health-list">
        {groups.map(({ id, label, kinds }) => {
          const entry = history[id] ?? emptyEntry;
          const names = namesOf(entry.what);
          const other = names.filter((n) => !kinds.includes(n)).join(', ');
          return (
            <div key={id} className="health-item">
              <Choice legend={label} name={`${name}-${id}`} value={entry.had} options={YES_NO} onChange={(v) => change(id, { had: v as HealthEntry['had'] })} />
              {entry.had === 'yes' && (
                <>
                  {kinds.length > 0 && (
                    <fieldset className="plain which">
                      <legend>Which ones?</legend>
                      <Ticks options={kinds} on={names} onChange={(on) => change(id, { what: [...on.filter((n) => kinds.includes(n)), other].filter(Boolean).join(', ') })} />
                    </fieldset>
                  )}
                  <div className="grid2">
                    <OtherName key={id} label={kinds.length ? 'Something else, by name' : 'Details (optional)'} value={other}
                      onChange={(text) => change(id, { what: [...names.filter((n) => kinds.includes(n)), text].filter(Boolean).join(', ').slice(0, 300) })} />
                    {eventsIn(id, entry.what).map((n) => (
                      <MonthField key={n} label={`Last ${EVENTS[n]}`} value={entry.when?.[n] ?? ''} onChange={(month) => {
                        const { [n]: _, ...others } = entry.when ?? {};
                        change(id, { when: month ? { ...others, [n]: month } : others });
                      }} />
                    ))}
                    {!UNDATED.includes(id) && (life ? (
                      <MonthField label="When was the last time?" value={entry.treated} onChange={(when) => change(id, { diagnosed: when, treated: when })} />
                    ) : (
                      <>
                        <MonthField label="First diagnosed" value={entry.diagnosed} onChange={(diagnosed) => change(id, { diagnosed })} />
                        <MonthField label="Last treatment or medicine" value={entry.treated} onChange={(treated) => change(id, { treated })} />
                      </>
                    ))}
                    {!UNDATED.includes(id) && (
                      <Choice legend={life ? 'Still going on, or charges pending?' : 'Still treated or on medicine for it?'} name={`${name}-${id}-now`} value={entry.current} options={YES_NO} onChange={(v) => change(id, { current: v as HealthEntry['current'] })} />
                    )}
                  </div>
                </>
              )}
            </div>
          );
        })}
      </div>
    </>
  );
}

// ---- Small parts ----

function Text({ label, value, max, hint, onChange }: { label: string; value: string; max: number; hint?: string; onChange: (value: string) => void }) {
  return <Field label={label}>{(id) => <input id={id} maxLength={max} autoComplete="off" placeholder={hint} value={value} onChange={(e) => onChange(e.target.value)} />}</Field>;
}

/** Keeps what is typed, commas and all, until the agent leaves the box. */
function OtherName({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  const [text, setText] = useState(value);
  return <Field label={label}>{(id) => <input id={id} maxLength={200} value={text} onChange={(e) => { setText(e.target.value); onChange(e.target.value.trim()); }} />}</Field>;
}

function Ticks({ options, on, onChange }: { options: readonly string[]; on: string[]; onChange: (on: string[]) => void }) {
  return (
    <div className="checks">
      {options.map((o) => (
        <label key={o} className="check">
          <input type="checkbox" checked={on.includes(o)} onChange={() => onChange(on.includes(o) ? on.filter((x) => x !== o) : [...on, o])} />
          {o}
        </label>
      ))}
    </div>
  );
}

/** The same few fields for each of several policies. */
function Rows<T extends object>({ items, empty, title, add, onChange, children }: {
  items: T[]; empty: T; title: string; add: string; onChange: (items: T[]) => void;
  children: (item: T, change: (patch: Partial<T>) => void, index: number) => ReactNode;
}) {
  return (
    <>
      {items.map((item, i) => (
        <fieldset key={i} className="condition">
          <legend className="sr-only">{title} {i + 1}</legend>
          <div className="condition-head">
            <h3>{title} {items.length > 1 ? i + 1 : ''}</h3>
            {items.length > 1 && <button type="button" className="link danger" aria-label={`Remove ${title.toLowerCase()} ${i + 1}`} onClick={() => onChange(items.filter((_, n) => n !== i))}>Remove</button>}
          </div>
          <div className="grid2">{children(item, (patch) => onChange(items.map((x, n) => (n === i ? { ...x, ...patch } : x))), i)}</div>
        </fieldset>
      ))}
      {items.length < MAX_PEOPLE && <button type="button" className="btn small-btn start-btn" onClick={() => onChange([...items, empty])}>{add}</button>}
    </>
  );
}

const quoteCarriers = () => listCarriers().then((list) => list.map((c) => c.name));
const words = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** Search for a life insurer. A company that is not on the list can still be used as typed. */
function CarrierSearch({ label, value, carriers = quoteCarriers, onChange }: { label: string; value: string; carriers?: () => Promise<string[]>; onChange: (name: string) => void }) {
  const list = useId();
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(-1);
  const [names, setNames] = useState<string[]>([...INSURERS]);
  useEffect(() => {
    let live = true;
    // Without the quote service the built-in names still work.
    carriers().then((more) => live && setNames([...new Map([...INSURERS, ...more].map((n) => [words(n), n])).values()])).catch(() => {});
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const typed = words(value).split(' ').filter(Boolean);
  const rank = (n: string) => (words(n).startsWith(words(value)) ? 0 : 1);
  const found = typed.length === 0 ? [] : names.filter((n) => typed.every((t) => ` ${words(n)}`.includes(` ${t}`))).sort((a, b) => rank(a) - rank(b) || a.localeCompare(b)).slice(0, 8);
  const exact = found.some((n) => words(n) === words(value));
  const pick = (name: string) => { onChange(name); setOpen(false); setAt(-1); };
  const showing = open && typed.length > 0 && !(exact && found.length === 1);
  return (
    <Field label={label}>
      {(id) => (
        <div className="combo" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false); }}>
          <input id={id} type="search" role="combobox" aria-expanded={showing} aria-controls={list} aria-autocomplete="list" aria-activedescendant={showing && at >= 0 ? `${list}-${at}` : undefined}
            autoComplete="off" placeholder="Search carriers" maxLength={120} value={value}
            onFocus={() => setOpen(true)}
            onChange={(e) => { onChange(e.target.value); setOpen(true); setAt(-1); }}
            onKeyDown={(e) => {
              if (!showing) return;
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                setAt((n) => Math.max(0, Math.min(found.length - 1, n + (e.key === 'ArrowDown' ? 1 : -1))));
              } else if (e.key === 'Enter') {
                e.preventDefault();
                if (found[at] ?? found[0]) pick(found[at] ?? found[0]);
                else setOpen(false);
              } else if (e.key === 'Escape') setOpen(false);
            }} />
          {showing && (
            <ul id={list} role="listbox" className="combo-list" aria-label="Matching carriers">
              {found.map((n, i) => (
                <li key={n} id={`${list}-${i}`} role="option" aria-selected={i === at} className={i === at ? 'on' : ''} onMouseDown={(e) => { e.preventDefault(); pick(n); }}>{n}</li>
              ))}
              {found.length === 0 && <li className="muted small" role="presentation">Not on our list. "{value.trim()}" will be used as typed.</li>}
            </ul>
          )}
        </div>
      )}
    </Field>
  );
}

function People({ title, people, share, self, onChange }: { title: string; people: Person[]; share: boolean; self?: boolean; onChange: (people: Person[]) => void }) {
  return (
    <>
      {people.map((p, i) => (
        <PersonFields key={i} title={people.length > 1 ? `${title} ${i + 1}` : title} person={p} share={share} self={self}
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

function PersonFields({ title, person, share, self, onChange, onRemove }: { title: string; person: Person; share?: boolean; self?: boolean; onChange: (person: Person) => void; onRemove?: () => void }) {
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
        <Field label={`Relationship to ${self ? 'you' : 'the client'}`}>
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
