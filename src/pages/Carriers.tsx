import { useEffect, useState } from 'react';
import type { AgentSettings } from '../../shared/types.ts';
import { getSettings, listCarriers, saveSettings, type CarrierLink } from '../api.ts';

/** The carriers the agent is appointed with. The plans list can be narrowed to these. */
export function Carriers() {
  const [carriers, setCarriers] = useState<CarrierLink[] | null>(null);
  const [settings, setSettings] = useState<AgentSettings | null>(null);
  const [term, setTerm] = useState('');
  const [onlyMine, setOnlyMine] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    listCarriers().then(setCarriers).catch((err) => setError(err.message));
    getSettings().then(setSettings).catch((err) => setError(err.message));
  }, []);

  const mine = settings?.appointed ?? [];
  function toggle(name: string) {
    if (!settings) return;
    const next = { ...settings, appointed: mine.includes(name) ? mine.filter((c) => c !== name) : [...mine, name] };
    setSettings(next);
    setError(null);
    saveSettings(next).catch((err) => {
      setSettings(settings);
      setError(err instanceof Error ? err.message : 'Could not save. Try again.');
    });
  }

  // A carrier ticked earlier stays listed even if the quote service no longer sends it.
  const names = [...new Set([...(carriers ?? []).map((c) => c.name), ...mine])].sort((a, b) => a.localeCompare(b));
  const shown = names.filter((n) => n.toLowerCase().includes(term.trim().toLowerCase()) && (!onlyMine || mine.includes(n)));

  return (
    <div className="page">
      <header className="page-head">
        <p className="eyebrow">{mine.length} selected</p>
        <h1>My carriers</h1>
        <p className="muted">Tick the carriers you are appointed with. On a plans list, "My appointed carriers only" then hides the rest.</p>
      </header>
      {error && <p className="error" role="alert">{error}</p>}
      {(!carriers || !settings) && !error && <p className="muted" role="status">Loading…</p>}
      {carriers && settings && (
        <section className="card pad">
          <div className="toolbar">
            <div className="field inline">
              <label htmlFor="carrier-search">Find</label>
              <input id="carrier-search" type="search" value={term} autoComplete="off" onChange={(e) => setTerm(e.target.value)} />
            </div>
            <label className="check">
              <input type="checkbox" checked={onlyMine} onChange={() => setOnlyMine(!onlyMine)} />
              Show only selected
            </label>
          </div>
          {shown.length === 0 ? <p className="muted">No carrier matches.</p> : (
            <div className="checks" role="status" aria-label={`${shown.length} carriers`}>
              {shown.map((name) => (
                <label key={name} className="check">
                  <input type="checkbox" checked={mine.includes(name)} onChange={() => toggle(name)} />
                  {name}
                </label>
              ))}
            </div>
          )}
          <p className="muted small">Saved as you tick. This is your own list: the quote service does not know who you are appointed with.</p>
        </section>
      )}
    </div>
  );
}
