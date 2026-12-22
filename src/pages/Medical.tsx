import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { ClientRecord, DirectoryEntry, DirectoryResult, DirectorySearch, Drug, Medical, Prescription } from '../../shared/types.ts';
import { saveMedical, searchDrugs, searchPharmacies, searchProviders } from '../api.ts';

const EMPTY: Medical = { zip: '', prescriptions: [], providers: [], pharmacies: [] };
type Open = 'prescription' | 'provider' | 'pharmacy' | null;

/** Prescriptions, providers and pharmacies on the client profile. Every change is saved straight away. */
export function MedicalProfile({ client, onSaved }: { client: ClientRecord; onSaved: (client: ClientRecord) => void }) {
  const medical = client.medical ?? EMPTY;
  const online = medical.onlinePharmacies ?? [];
  const [open, setOpen] = useState<Open>(null);
  const [error, setError] = useState<string | null>(null);

  async function save(next: Medical) {
    setError(null);
    try {
      onSaved(await saveMedical(client.id, next));
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save. Try again.');
      return false;
    }
  }
  const without = <T,>(list: T[], index: number) => list.filter((_, i) => i !== index);

  return (
    <>
      {error && <p className="error" role="alert">{error}</p>}

      <Section title="Prescriptions" count={medical.prescriptions.length} add="Add prescription" onAdd={() => setOpen('prescription')}>
        {medical.prescriptions.map((p, i) => (
          <li key={i}>
            <span className="entry">
              <span>{p.name}</span>
              <span className="muted small">{[p.strength, p.frequency].filter(Boolean).join(', ') || 'No strength entered'}</span>
            </span>
            <button type="button" className="link danger" aria-label={`Remove ${p.name}`}
              onClick={() => save({ ...medical, prescriptions: without(medical.prescriptions, i) })}>Remove</button>
          </li>
        ))}
      </Section>

      <Section title="Providers" count={medical.providers.length} add="Add provider" onAdd={() => setOpen('provider')}>
        {medical.providers.map((p, i) => (
          <Entry key={p.npi} entry={p} onRemove={() => save({ ...medical, providers: without(medical.providers, i) })} />
        ))}
      </Section>

      <Section title="Pharmacy" count={medical.pharmacies.length + online.length} add="Add pharmacy" onAdd={() => setOpen('pharmacy')}>
        {medical.pharmacies.map((p, i) => (
          <Entry key={p.npi} entry={p} onRemove={() => save({ ...medical, pharmacies: without(medical.pharmacies, i) })} />
        ))}
        {online.map((name, i) => (
          <li key={name}>
            <span className="entry">
              <span>{name}</span>
              <span className="muted small">Online or mail order</span>
            </span>
            <button type="button" className="link danger" aria-label={`Remove ${name}`}
              onClick={() => save({ ...medical, onlinePharmacies: without(online, i) })}>Remove</button>
          </li>
        ))}
      </Section>

      {open === 'prescription' && (
        <PrescriptionDialog
          onClose={() => setOpen(null)}
          onAdd={async (p) => {
            if (await save({ ...medical, prescriptions: [...medical.prescriptions, p] })) setOpen(null);
          }}
        />
      )}
      {open === 'provider' && (
        <DirectoryDialog kind="provider" medical={medical} taken={medical.providers} onClose={() => setOpen(null)}
          onAdd={(entry, zip) => save({ ...medical, zip, providers: [...medical.providers, entry] })} />
      )}
      {open === 'pharmacy' && (
        <DirectoryDialog kind="pharmacy" medical={medical} taken={medical.pharmacies} onClose={() => setOpen(null)}
          onAdd={(entry, zip) => save({ ...medical, zip, pharmacies: [...medical.pharmacies, entry] })}
          onAddOnline={async (name) => {
            if (await save({ ...medical, onlinePharmacies: [...online.filter((n) => n !== name), name] })) setOpen(null);
          }} />
      )}
    </>
  );
}

function Section({ title, count, add, onAdd, children }: { title: string; count: number; add: string; onAdd: () => void; children: ReactNode }) {
  return (
    <section className="card pad">
      <div className="section-head">
        <h2>{title} ({count})</h2>
        <button type="button" className="btn small-btn" onClick={onAdd}>{add}</button>
      </div>
      {count === 0 ? <p className="muted">None added yet.</p> : <ul className="rows">{children}</ul>}
    </section>
  );
}

function Entry({ entry, onRemove }: { entry: DirectoryEntry; onRemove: () => void }) {
  return (
    <li>
      <span className="entry">
        <span>{entry.name}</span>
        <span className="muted small">{[entry.detail, entry.address, entry.phone].filter(Boolean).join(' · ')}</span>
      </span>
      <button type="button" className="link danger" aria-label={`Remove ${entry.name}`} onClick={onRemove}>Remove</button>
    </li>
  );
}

/** A pop-up that keeps focus inside it and closes on Escape. */
function Dialog({ title, help, onClose, children }: { title: string; help: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    if (!dialog.open) dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog ref={ref} className="dialog" aria-labelledby="dialog-title" onCancel={(e) => { e.preventDefault(); onClose(); }}>
      <div className="dialog-head">
        <div>
          <h2 id="dialog-title">{title}</h2>
          <p className="muted">{help}</p>
        </div>
        <button type="button" className="icon plain" aria-label="Close" onClick={onClose}>×</button>
      </div>
      {children}
    </dialog>
  );
}

function PrescriptionDialog({ onClose, onAdd }: { onClose: () => void; onAdd: (p: Prescription) => void }) {
  const [term, setTerm] = useState('');
  const [drugs, setDrugs] = useState<Drug[] | null>(null);
  const [drug, setDrug] = useState<Drug | null>(null);
  const [strength, setStrength] = useState('');
  const [frequency, setFrequency] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setError(null);
    if (drug || term.trim().length < 2) {
      setDrugs(null);
      return;
    }
    const abort = new AbortController();
    const timer = setTimeout(() => {
      searchDrugs(term.trim(), abort.signal).then(setDrugs).catch((err) => {
        if (!abort.signal.aborted) setError(err.message);
      });
    }, 300);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [term, drug]);

  function submit(e: FormEvent) {
    e.preventDefault();
    const name = (drug?.name ?? term).trim();
    if (!name) {
      setError('Enter the name of the medicine.');
      return;
    }
    onAdd({ name, strength, frequency: frequency.trim() });
  }

  return (
    <Dialog title="Add a prescription" help="Search for the medicine, then pick the strength." onClose={onClose}>
      <form className="dialog-body" onSubmit={submit} noValidate>
        <div className="field">
          <label htmlFor="rx-name">Medicine name</label>
          {drug ? (
            <div className="picked">
              <span>{drug.name}</span>
              <button type="button" className="link" onClick={() => { setDrug(null); setStrength(''); }}>Change</button>
            </div>
          ) : (
            <input id="rx-name" value={term} onChange={(e) => setTerm(e.target.value)} placeholder="Metformin" autoComplete="off" autoFocus />
          )}
          {!drug && drugs && (
            <ul className="results plain-list" aria-label="Matching medicines">
              {drugs.length === 0 && <li className="muted">No match. You can still add it as typed.</li>}
              {drugs.map((d) => (
                <li key={d.name}>
                  <button type="button" onClick={() => { setDrug(d); setStrength(d.strengths[0] ?? ''); }}>{d.name}</button>
                </li>
              ))}
            </ul>
          )}
        </div>
        {drug && drug.strengths.length > 0 && (
          <div className="field">
            <label htmlFor="rx-strength">Strength</label>
            <select id="rx-strength" value={strength} onChange={(e) => setStrength(e.target.value)}>
              {drug.strengths.map((s) => <option key={s}>{s}</option>)}
            </select>
          </div>
        )}
        <div className="field">
          <label htmlFor="rx-frequency">How often (optional)</label>
          <input id="rx-frequency" value={frequency} onChange={(e) => setFrequency(e.target.value)} placeholder="Twice a day" maxLength={100} />
        </div>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="dialog-foot">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn primary">Add prescription</button>
        </div>
      </form>
    </Dialog>
  );
}

const PER_PAGE = 8;
/** Mail-order pharmacies agents meet most often. Any other name can be typed. */
const MAIL_ORDER = ['CVS Caremark Mail Service', 'Express Scripts', 'OptumRx Home Delivery', 'Humana CenterWell Pharmacy', 'Walgreens Mail Service', 'Amazon Pharmacy'];

function DirectoryDialog({ kind, medical, taken, onClose, onAdd, onAddOnline }: {
  kind: 'provider' | 'pharmacy';
  medical: Medical;
  taken: DirectoryEntry[];
  onClose: () => void;
  onAdd: (entry: DirectoryEntry, zip: string) => Promise<boolean>;
  onAddOnline?: (name: string) => void;
}) {
  const provider = kind === 'provider';
  const [term, setTerm] = useState('');
  const [by, setBy] = useState<'name' | 'specialty' | 'organization'>('name');
  const [where, setWhere] = useState<'physical' | 'online'>('physical');
  const [zip, setZip] = useState(medical.zip);
  const [miles, setMiles] = useState(10);
  const [street, setStreet] = useState('');
  const [found, setFound] = useState<DirectorySearch | null>(null);
  const [searched, setSearched] = useState('');
  const [page, setPage] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const online = !provider && where === 'online';

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (online) {
      if (term.trim().length < 2) setError('Enter the name of the pharmacy.');
      else onAddOnline?.(term.trim());
      return;
    }
    if (!/^\d{5}$/.test(zip)) {
      setError('Enter a 5-digit ZIP code.');
      return;
    }
    if (provider && term.trim().length < 2) {
      setError(by === 'name' ? "Enter the doctor's last name." : by === 'organization' ? 'Enter the name of the clinic or hospital.' : 'Enter a specialty, for example Cardiology.');
      return;
    }
    setError(null);
    setBusy(true);
    try {
      setFound(provider ? await searchProviders(term.trim(), by, zip, miles) : await searchPharmacies(term.trim(), zip, miles));
      setSearched(`${miles} miles of ${zip}`);
      setPage(0);
    } catch (err) {
      setFound(null);
      setError(err instanceof Error ? err.message : 'Search failed. Try again.');
    } finally {
      setBusy(false);
    }
  }

  const pick = ({ miles: _miles, ...entry }: DirectoryResult) => onAdd(entry, zip);
  // The street box narrows what was found; it does not run a new search.
  const wanted = street.trim().toLowerCase();
  const matches = found ? found.results.filter((r) => !wanted || r.address.toLowerCase().includes(wanted)) : [];
  const pages = Math.max(1, Math.ceil(matches.length / PER_PAGE));
  const current = Math.min(page, pages - 1);
  const label = provider ? (by === 'name' ? "Doctor's name" : by === 'organization' ? 'Clinic or hospital name' : 'Specialty') : online ? 'Pharmacy name' : 'Pharmacy name (optional)';

  return (
    <Dialog
      title={provider ? 'Add a provider' : 'Add a pharmacy'}
      help={provider ? "Search for the client's doctor or clinic near their home." : 'Search for the pharmacy the client uses.'}
      onClose={onClose}
    >
      <form className="dialog-body" onSubmit={submit} noValidate>
        {provider ? (
          <fieldset className="plain">
            <legend>Search by</legend>
            <div className="seg">
              <label className={by === 'name' ? 'on' : ''}><input type="radio" name="by" checked={by === 'name'} onChange={() => setBy('name')} /><span>Doctor's name</span></label>
              <label className={by === 'organization' ? 'on' : ''}><input type="radio" name="by" checked={by === 'organization'} onChange={() => setBy('organization')} /><span>Clinic or hospital</span></label>
              <label className={by === 'specialty' ? 'on' : ''}><input type="radio" name="by" checked={by === 'specialty'} onChange={() => setBy('specialty')} /><span>Specialty</span></label>
            </div>
          </fieldset>
        ) : (
          <fieldset className="plain">
            <legend>Pharmacy type</legend>
            <div className="seg">
              <label className={where === 'physical' ? 'on' : ''}><input type="radio" name="where" checked={where === 'physical'} onChange={() => { setWhere('physical'); setError(null); }} /><span>Physical</span></label>
              <label className={where === 'online' ? 'on' : ''}><input type="radio" name="where" checked={where === 'online'} onChange={() => { setWhere('online'); setError(null); }} /><span>Online or mail order</span></label>
            </div>
          </fieldset>
        )}
        <div className="field">
          <label htmlFor="dir-term">{label}</label>
          <input id="dir-term" value={term} onChange={(e) => setTerm(e.target.value)} autoComplete="off" autoFocus list={online ? 'mail-order' : undefined}
            placeholder={provider ? (by === 'name' ? 'Smith, or Maria Smith' : by === 'organization' ? 'Baylor, or Family Clinic' : 'Cardiology') : online ? 'Express Scripts' : 'Any pharmacy'} />
          {online && <datalist id="mail-order">{MAIL_ORDER.map((name) => <option key={name} value={name} />)}</datalist>}
        </div>
        {online ? (
          <div className="dialog-foot">
            <span className="muted small grow">Mail-order pharmacies have no local address, so the name is saved as typed.</span>
            <button type="submit" className="btn primary">Add pharmacy</button>
          </div>
        ) : (
          <div className="dialog-row">
            <div className="field">
              <label htmlFor="dir-zip">ZIP code</label>
              <input id="dir-zip" inputMode="numeric" maxLength={5} value={zip} onChange={(e) => setZip(e.target.value.replace(/\D/g, ''))} autoComplete="off" />
            </div>
            <div className="field">
              <label htmlFor="dir-miles">Distance</label>
              <select id="dir-miles" value={miles} onChange={(e) => setMiles(Number(e.target.value))}>
                {[5, 10, 25, 50].map((m) => <option key={m} value={m}>{m} miles</option>)}
              </select>
            </div>
            <button type="submit" className="btn primary" disabled={busy}>{busy ? 'Searching…' : 'Search'}</button>
          </div>
        )}
        {error && <p className="error" role="alert">{error}</p>}
      </form>

      {!online && (
        <div className="dialog-results">
          {found && found.results.length > PER_PAGE && (
            <div className="field">
              <label htmlFor="dir-street">Street or city (optional)</label>
              <input id="dir-street" value={street} autoComplete="off" placeholder="Main St" onChange={(e) => { setStreet(e.target.value); setPage(0); }} />
            </div>
          )}
          <div role="status">
            {found && (
              <p className="muted small">
                {found.results.length === 0
                  ? `No results within ${searched}. Try a wider distance or a different spelling.`
                  : matches.length === 0
                    ? `None of the ${found.results.length} results has "${street.trim()}" in its address.`
                    : `${matches.length} result${matches.length === 1 ? '' : 's'} within ${searched}, nearest first.${found.partial ? ' There are more: add a name to narrow it down.' : ''}`}
              </p>
            )}
          </div>
          {matches.length > 0 && (
            <ul className="rows">
              {matches.slice(current * PER_PAGE, (current + 1) * PER_PAGE).map((r) => {
                const added = taken.some((t) => t.npi === r.npi);
                return (
                  <li key={r.npi}>
                    <span className="entry">
                      <span>{r.name}</span>
                      <span className="muted small">{[r.detail, r.address].filter(Boolean).join(' · ')}</span>
                    </span>
                    <span className="muted small nowrap">{r.miles < 1 ? 'Same ZIP' : `About ${r.miles} mi`}</span>
                    {added ? <span className="chip level">Added</span> : (
                      <button type="button" className="btn small-btn" aria-label={`Add ${r.name}`} onClick={() => pick(r)}>Add</button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {pages > 1 && (
            <div className="pager">
              <button type="button" className="btn small-btn" disabled={current === 0} onClick={() => setPage(current - 1)}>Previous</button>
              <span className="muted small">Page {current + 1} of {pages}</span>
              <button type="button" className="btn small-btn" disabled={current >= pages - 1} onClick={() => setPage(current + 1)}>Next</button>
            </div>
          )}
        </div>
      )}
      {!online && (
        <div className="dialog-foot">
          <span className="muted small grow">Source: NPI Registry, the public U.S. provider directory.</span>
          <button type="button" className="btn primary" onClick={onClose}>Done</button>
        </div>
      )}
    </Dialog>
  );
}
