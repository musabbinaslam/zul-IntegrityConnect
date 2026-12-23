import { useEffect, useState } from 'react';
import { TOPICS, isFilled, isHealth, isKey, pile, topicLabel, type HealthMeaning, type LearnedQuestion, type Topic } from '../../shared/questions.ts';
import type { AiControls, AiStatus } from '../../shared/types.ts';
import { forgetLearned, getAiStatus, listLearned, setAiControls, settleLearned } from '../api.ts';
import { shortDate } from './Clients.tsx';

const message = (err: unknown) => (err instanceof Error ? err.message : 'Could not save. Try again.');

/** For our own team: what the AI has learned, and how much it is used. */
export function Admin() {
  const [tab, setTab] = useState<'questions' | 'ai'>('questions');
  return (
    <div className="page">
      <header className="page-head">
        <p className="eyebrow">Your team only</p>
        <h1>Admin</h1>
        <p className="muted">What the autofill extension has learned from carrier pages, for every agent. No client details are kept here.</p>
      </header>
      <div className="tabs" role="group" aria-label="Admin sections">
        <button type="button" className={tab === 'questions' ? 'tab on' : 'tab'} aria-pressed={tab === 'questions'} onClick={() => setTab('questions')}>Learned questions</button>
        <button type="button" className={tab === 'ai' ? 'tab on' : 'tab'} aria-pressed={tab === 'ai'} onClick={() => setTab('ai')}>AI use and limits</button>
      </div>
      {tab === 'questions' ? <Questions /> : <Ai />}
    </div>
  );
}

const VIEWS = {
  review: ['Needs review', (q: LearnedQuestion) => pile(q) === 'review', 'Those with a known meaning are still filled, marked amber for the agent to check. Settle one and it is filled without the amber mark, for everyone.'],
  agents: ['Confirmed by agents', (q: LearnedQuestion) => pile(q) === 'agents', 'Nothing to do here. Change one only if it is wrong.'],
  settled: ['Settled by an admin', (q: LearnedQuestion) => pile(q) === 'settled', 'Agents can object to these but not change them.'],
  health: ['Health questions', (q: LearnedQuestion) => pile(q) === 'health', 'Nothing to approve here. The answer comes from the client\'s own form, and the agent checks it every time.'],
  codes: ['Old field codes', (q: LearnedQuestion) => pile(q) === 'codes', 'Saved before the extension could read the real question. They are safe to forget.'],
  all: ['All', () => true, ''],
} as const satisfies Record<string, readonly [string, (q: LearnedQuestion) => boolean, string]>;
type View = keyof typeof VIEWS;
const PAGE = 25;

function Questions() {
  const [list, setList] = useState<LearnedQuestion[] | null>(null);
  const [capped, setCapped] = useState(false);
  const [view, setView] = useState<View>('review');
  const [term, setTerm] = useState('');
  const [max, setMax] = useState(PAGE);
  const [error, setError] = useState<string | null>(null);
  const [said, setSaid] = useState('');

  useEffect(() => {
    listLearned().then((r) => { setList(r.questions); setCapped(r.capped); }).catch((err) => setError(message(err)));
  }, []);

  if (!list) return error ? <p className="error" role="alert">{error}</p> : <p className="muted" role="status">Loading questions…</p>;

  const words = term.trim().toLowerCase();
  // Disagreements first: until they are settled every agent is asked again.
  const shown = list
    .filter((q) => VIEWS[view][1](q) && `${q.section} ${q.label} ${topicLabel(q.topic)}`.toLowerCase().includes(words))
    .sort((a, b) => Number(Boolean(b.disputed)) - Number(Boolean(a.disputed)));

  return (
    <section className="card pad">
      <div className="toolbar">
        <div className="field inline">
          <label htmlFor="view">Show</label>
          <select id="view" value={view} onChange={(e) => { setView(e.target.value as View); setMax(PAGE); }}>
            {(Object.keys(VIEWS) as View[]).map((v) => <option key={v} value={v}>{VIEWS[v][0]} ({list.filter(VIEWS[v][1]).length})</option>)}
          </select>
        </div>
        <div className="field inline">
          <label htmlFor="find-question">Find</label>
          <input id="find-question" type="search" value={term} autoComplete="off" onChange={(e) => { setTerm(e.target.value); setMax(PAGE); }} />
        </div>
      </div>
      {VIEWS[view][2] && <p className="muted small">{VIEWS[view][2]}</p>}
      {view === 'codes' && shown.length > 0 && <ForgetAll list={shown} onForgotten={(keys) => { setList((now) => now!.filter((x) => !keys.includes(x.key))); setSaid(`Forgot ${keys.length}.`); }} />}
      <p className="ok small" role="status">{said}</p>
      {capped && <p className="muted small">Only the most recently changed questions are listed.</p>}
      {shown.length === 0 ? (
        <p className="muted">{list.length === 0 ? 'Nothing learned yet. Questions appear here once an agent fills a carrier page with the extension.' : words ? 'No question matches.' : view === 'review' ? 'Nothing needs you right now.' : 'None yet.'}</p>
      ) : (
        <ul className="apps">
          {shown.slice(0, max).map((q) => (
            <Row
              key={`${q.key}-${q.updatedAt}`}
              q={q}
              onSettled={(next) => { setList(list.map((x) => (x.key === next.key ? next : x))); setSaid(`Settled for every agent: ${topicLabel(next.topic)}.`); }}
              onForgotten={() => { setList(list.filter((x) => x.key !== q.key)); setSaid('Forgotten. It counts as new the next time an agent meets it.'); }}
            />
          ))}
        </ul>
      )}
      {shown.length > max && <button type="button" className="btn" onClick={() => setMax(max + PAGE)}>Show more ({shown.length - max} left)</button>}
    </section>
  );
}

function ForgetAll({ list, onForgotten }: { list: LearnedQuestion[]; onForgotten: (keys: string[]) => void }) {
  const [step, setStep] = useState<'idle' | 'sure' | 'busy'>('idle');
  const [error, setError] = useState<string | null>(null);
  async function run() {
    setStep('busy');
    setError(null);
    const gone: string[] = [];
    try {
      for (const q of list) { await forgetLearned(q.key); gone.push(q.key); }
    } catch (err) { setError(message(err)); }
    setStep('idle');
    if (gone.length > 0) onForgotten(gone);
  }
  return (
    <div className="pair center-y">
      {step === 'idle'
        ? <button type="button" className="btn" onClick={() => setStep('sure')}>Forget all {list.length} shown</button>
        : <><span className="small">Forget {list.length} old codes for every agent?</span>
          <button type="button" className="link danger" disabled={step === 'busy'} onClick={run}>Forget them</button>
          <button type="button" className="link" disabled={step === 'busy'} onClick={() => setStep('idle')}>Keep them</button></>}
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  );
}

const period = (h: HealthMeaning) => (h.period === 'months' ? `in the last ${h.months} months` : h.period === 'current' ? 'now' : h.period === 'ever' ? 'ever' : 'time period unclear');

function state(q: LearnedQuestion): [string, string] {
  if (q.disputed) return ['amber', 'Disagreement'];
  if (q.byAdmin) return ['dark', 'Settled by an admin'];
  if (q.status === 'confirmed') return ['level', 'Confirmed by an agent'];
  if (q.topic === 'health') return ['neutral', q.health ? 'Read by the AI' : 'AI could not read it'];
  return ['neutral', q.topic === 'other' ? 'AI found no match' : 'AI suggestion'];
}

function Row({ q, onSettled, onForgotten }: { q: LearnedQuestion; onSettled: (q: LearnedQuestion) => void; onForgotten: () => void }) {
  const [topic, setTopic] = useState<Topic>(q.topic);
  const [matchHealth, setMatchHealth] = useState(true);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tone, label] = state(q);
  const health = isHealth(q.label);
  const settledAlready = Boolean(q.byAdmin) && !q.disputed && topic === q.topic && (matchHealth || !q.health);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(message(err));
      setBusy(false);
    }
  }
  // A health question can never be tied to a detail such as the client's name.
  const options = (ours: boolean) => TOPICS.filter((t) => isFilled(t) === ours && !(health && isKey(t))).map((t) => <option key={t} value={t}>{topicLabel(t)}</option>);

  return (
    <li>
      <div className="app-head">
        <div className="entry">
          {q.section && <span className="muted small">{q.section}</span>}
          <span className="strong">{q.label}</span>
          <span className="muted small">{[q.host ? `on ${q.host}` : null, `changed ${shortDate(q.updatedAt)}`].filter(Boolean).join(' · ')}</span>
        </div>
        <span className={`chip ${tone}`}>{label}</span>
      </div>
      {q.disputed && <p className="small">{q.byAdmin ? `Settled as "${topicLabel(q.topic)}", but an agent says it asks for "${topicLabel(q.disputed)}".` : `One agent says "${topicLabel(q.topic)}", another says "${topicLabel(q.disputed)}".`}</p>}
      <div className="app-fields one">
        <div className="field">
          <label htmlFor={`topic-${q.key}`}>It asks for</label>
          <select id={`topic-${q.key}`} value={topic} disabled={busy} onChange={(e) => setTopic(e.target.value as Topic)}>
            <optgroup label="Filled for the agent">{options(true)}</optgroup>
            <optgroup label="Left to the agent">{options(false)}</optgroup>
          </select>
        </div>
      </div>
      {topic === 'health' && q.health && (
        <div className="template">
          <p>Read as: {q.health.action}, {q.health.conditions.join(', ')}, {period(q.health)}{q.health.exceptions.length > 0 ? `, except or only: ${q.health.exceptions.join('; ')}` : ''}.</p>
          <label className="check">
            <input type="checkbox" checked={matchHealth} disabled={busy} onChange={() => setMatchHealth(!matchHealth)} />
            This is right. Offer a client's earlier answer when another question means exactly this.
          </label>
        </div>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      {confirming ? (
        <div className="pair center-y">
          <span className="small">Forget this question for every agent?</span>
          <button type="button" className="link danger" disabled={busy} onClick={() => run(async () => { await forgetLearned(q.key); onForgotten(); })}>Forget it</button>
          <button type="button" className="link" onClick={() => setConfirming(false)}>Keep it</button>
        </div>
      ) : (
        <div className="pair center-y">
          <button type="button" className="btn" disabled={busy || settledAlready} onClick={() => run(async () => onSettled(await settleLearned(q.key, topic, matchHealth)))}>
            {settledAlready ? 'Settled' : 'Settle for all agents'}
          </button>
          <button type="button" className="link danger" onClick={() => setConfirming(true)}>Forget</button>
        </div>
      )}
    </li>
  );
}

function Ai() {
  const [ai, setAi] = useState<AiStatus | null>(null);
  const [limit, setLimit] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [said, setSaid] = useState('');

  const show = (next: AiStatus) => {
    setAi(next);
    setLimit(String(next.controls.dailyCalls ?? next.defaultLimit));
  };
  useEffect(() => { getAiStatus().then(show).catch((err) => setError(message(err))); }, []);

  async function save(controls: AiControls, done: string) {
    setError(null);
    setSaid('');
    try {
      show(await setAiControls(controls));
      setSaid(done);
    } catch (err) {
      setError(message(err));
    }
  }

  if (!ai) return error ? <p className="error" role="alert">{error}</p> : <p className="muted" role="status">Loading…</p>;
  const n = (v: number) => v.toLocaleString('en-US');
  const max = ai.controls.dailyCalls ?? ai.defaultLimit;
  const status = !ai.provider ? 'Off' : ai.controls.paused ? 'Paused' : ai.today.calls >= max ? 'At its limit' : 'On';

  return (
    <div className="stack">
      <dl className="stats">
        <div className="card stat"><dd>{status}</dd><dt>{ai.provider ? `${ai.provider === 'gemini' ? 'Gemini' : 'Claude'}: ${ai.models.join(', then ')}` : 'No AI key on the server'}</dt></div>
        <div className="card stat"><dd>{n(ai.today.calls)} of {n(max)}</dd><dt>AI calls today</dt></div>
        <div className="card stat"><dd>{n(ai.today.failed)}</dd><dt>Failed calls today</dt></div>
        <div className="card stat"><dd>{ai.csg.live ? `${n(ai.csg.used)}${ai.csg.limit ? ` of ${n(ai.csg.limit)}` : ''}` : 'Sample data'}</dd><dt>CSG quote requests used</dt></div>
      </dl>

      <section className="card pad">
        <h2>Controls</h2>
        <p className="muted">With the AI paused or at its limit, the extension still uses its memory and rules, and asks the agent about the rest.</p>
        <form className="inline-form" onSubmit={(e) => { e.preventDefault(); void save({ ...ai.controls, dailyCalls: limit.trim() === '' ? null : Number(limit) }, 'Daily limit saved.'); }}>
          <div className="field">
            <label htmlFor="ai-limit">Most AI calls in a day</label>
            <input id="ai-limit" type="number" min="0" max="100000" step="1" value={limit} onChange={(e) => setLimit(e.target.value)} />
          </div>
          <button type="submit" className="btn">Save limit</button>
          <button type="button" className="btn" disabled={!ai.provider}
            onClick={() => save({ ...ai.controls, paused: !ai.controls.paused }, ai.controls.paused ? 'The AI is on again.' : 'The AI is paused for every agent.')}>
            {ai.controls.paused ? 'Turn the AI back on' : 'Pause the AI'}
          </button>
        </form>
        <p className="ok small" role="status">{said}</p>
        {error && <p className="error" role="alert">{error}</p>}
        <p className="muted small">Which AI is used, and its key, are set on the server only.</p>
      </section>

      <section className="card pad">
        <h2>Last 14 days with AI use</h2>
        {ai.days.length === 0 ? <p className="muted">No AI calls yet.</p> : (
          <div className="scroll-x">
            <table>
              <thead><tr><th scope="col">Day (UTC)</th><th scope="col" className="num">Calls</th><th scope="col" className="num">New questions</th><th scope="col" className="num">Tokens in</th><th scope="col" className="num">Tokens out</th><th scope="col" className="num">Failed</th></tr></thead>
              <tbody>
                {ai.days.map((d) => (
                  <tr key={d.day}><th scope="row">{d.day}</th><td className="num">{n(d.calls)}</td><td className="num">{n(d.questions)}</td><td className="num">{n(d.tokensIn)}</td><td className="num">{n(d.tokensOut)}</td><td className="num">{n(d.failed)}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
