// Marketing (form links and ready-to-send messages) and Learning (how-to guides and carrier sites).
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { ClientRecord, FormRecord } from '../../shared/types.ts';
import { listCarriers, listClients, listForms, type CarrierLink } from '../api.ts';
import { BRAND } from '../App.tsx';
import { formLink } from './Forms.tsx';

function CopyButton({ text, label = 'Copy' }: { text: string; label?: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setState('copied');
    } catch {
      setState('failed');
    }
    setTimeout(() => setState('idle'), 2500);
  }
  return (
    <button type="button" className="btn small-btn" onClick={copy}>
      <span role="status">{state === 'copied' ? 'Copied' : state === 'failed' ? 'Copy failed: select the text instead' : label}</span>
    </button>
  );
}

const TEMPLATES: { name: string; channel: string; body: (link: string) => string }[] = [
  {
    name: 'First contact',
    channel: 'Text message',
    body: (link) => `Hi [first name], this is [your name] with ${BRAND}. To price your coverage I need a few details. It takes about 3 minutes: ${link}`,
  },
  {
    name: 'Form reminder',
    channel: 'Text message',
    body: (link) => `Hi [first name], just a reminder to finish the short form so I can get your prices ready: ${link}`,
  },
  {
    name: 'Quote follow-up',
    channel: 'Email',
    body: () =>
      `Hi [first name],\n\nI have your plan options ready. The lowest price I found is [price] a month for [coverage] of coverage with [carrier].\n\nWhen is a good time for a 15-minute call to go through them?\n\n[your name]\n${BRAND}`,
  },
  {
    name: 'After the application',
    channel: 'Email',
    body: () =>
      `Hi [first name],\n\nYour application with [carrier] is in. They usually answer within [number] days, and I will call you as soon as I hear.\n\nIf they contact you directly with questions, let me know and I will help.\n\n[your name]\n${BRAND}`,
  },
];

export function Marketing() {
  const [forms, setForms] = useState<FormRecord[] | null>(null);
  const [clients, setClients] = useState<ClientRecord[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [formId, setFormId] = useState('');

  useEffect(() => {
    listForms().then((list) => { setForms(list); setFormId(list[0]?.id ?? ''); }).catch((err) => setError(err.message));
    listClients().then(setClients).catch(() => undefined);
  }, []);

  const chosen = forms?.find((f) => f.id === formId);
  const link = chosen ? formLink(chosen) : '[your form link]';
  const cameIn = (name: string) => clients.filter((c) => c.intake?.formName === name).length;
  const quoted = (name: string) => clients.filter((c) => c.intake?.formName === name && c.lastQuote).length;

  return (
    <div className="page">
      <header className="page-head row">
        <div>
          <p className="eyebrow">Bring clients in</p>
          <h1>Marketing</h1>
        </div>
        <Link className="btn primary" to="/forms">Build a form</Link>
      </header>
      {error && <p className="error" role="alert">{error}</p>}
      {!forms && !error && <p className="muted" role="status">Loading…</p>}

      {forms && (
        <>
          <section className="card pad">
            <h2>Your form links</h2>
            <p className="muted small">Send a link, post it, or put it on a flyer. Each client who fills it in appears under Clients.</p>
            {forms.length === 0 ? (
              <p className="muted">You have no forms yet. <Link to="/forms">Build your first form</Link>.</p>
            ) : (
              <div className="scroll-x">
                <table>
                  <thead>
                    <tr><th>Form</th><th>Link</th><th className="num">Filled in</th><th className="num">Quoted</th><th /></tr>
                  </thead>
                  <tbody>
                    {forms.map((f) => (
                      <tr key={f.id}>
                        <td><Link className="strong" to={`/forms/${f.id}`}>{f.name}</Link></td>
                        <td className="mono small">{formLink(f)}</td>
                        <td className="num">{cameIn(f.name)}</td>
                        <td className="num">{quoted(f.name)}</td>
                        <td><CopyButton text={formLink(f)} label="Copy link" /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="card pad">
            <div className="section-head">
              <h2>Message templates</h2>
              {forms.length > 0 && (
                <div className="field inline">
                  <label htmlFor="tpl-form">Use the link from</label>
                  <select id="tpl-form" value={formId} onChange={(e) => setFormId(e.target.value)}>
                    {forms.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
                  </select>
                </div>
              )}
            </div>
            <p className="muted small">Copy one into your own phone or email, then replace the parts in [brackets].</p>
            <ul className="rows">
              {TEMPLATES.map((t) => (
                <li key={t.name}>
                  <span className="entry">
                    <span className="strong">{t.name} <span className="chip neutral">{t.channel}</span></span>
                    <span className="pre template">{t.body(link)}</span>
                  </span>
                  <CopyButton text={t.body(link)} />
                </li>
              ))}
            </ul>
            <p className="muted small">The platform does not send texts or emails itself. That needs a messaging provider, which is not set up.</p>
          </section>
        </>
      )}
    </div>
  );
}

const GUIDES: { title: string; minutes: number; steps: string[] }[] = [
  {
    title: 'Run your first quote',
    minutes: 3,
    steps: [
      'Click New quote and pick the product: final expense, simplified issue term or simplified issue IUL.',
      'Enter the client: name, date of birth or age, state or ZIP code, sex and tobacco use.',
      'Choose a coverage amount, or switch to Monthly premium to see how much coverage a budget buys.',
      'Add each health condition and answer its follow-up questions. Search a medication to see which conditions it points to.',
      'Click See plans. The plans the client is likely eligible for are listed with the lowest price first.',
    ],
  },
  {
    title: 'Read the plans list',
    minutes: 2,
    steps: [
      'The count at the top says how many plans were found, how many look eligible and how many your filters hide.',
      'Open Policy info on a plan for its rate class, coverage range, issue ages, commission notes and accepted payment types.',
      'Tick "I am appointed with this carrier" inside Policy info, then use "My appointed carriers only" to hide the rest.',
      'Tick Compare on two or three plans and click Compare to see them side by side. Rows that differ are in bold.',
      'Plans under "Not likely eligible" show the reason, usually a condition or the height and weight.',
    ],
  },
  {
    title: 'Let the client fill in their own details',
    minutes: 3,
    steps: [
      'Open Forms and build a form. Choose which questions to ask and add your own.',
      'Copy the form link from Forms or Marketing and send it to the client.',
      'When they finish, the client appears on your dashboard and under Notifications.',
      'Open the client, click Review and quote, check the answers and click See plans.',
    ],
  },
  {
    title: 'Apply with the autofill extension',
    minutes: 4,
    steps: [
      'Install the Quote Autofill extension in your browser once. Reload this site afterwards.',
      'On the plans list, click Apply on the plan the client chose. The carrier\'s agent site opens in a new tab.',
      'Sign in to the carrier site with your own login. The platform never sees or stores it.',
      'On the application page, click the Quote Autofill icon and choose "Fill this application". Every next page of it is then filled by itself, until you press Stop or leave the site. Empty boxes are filled; anything already typed is left alone.',
      'Check every answer before you submit. The application is added to the client\'s page so you can track its status.',
    ],
  },
  {
    title: 'Keep track of a client',
    minutes: 2,
    steps: [
      'On the client\'s page, add reminders and appointments. They also show on the Calendar.',
      'Write notes after each call. The activity list records quotes, applications and changes for you.',
      'Update an application\'s status as the carrier decides: started, submitted, approved, placed.',
      'Production totals your applications and placed premium. Reports shows where clients stall.',
    ],
  },
];

export function Learning() {
  const [carriers, setCarriers] = useState<CarrierLink[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [term, setTerm] = useState('');

  useEffect(() => {
    listCarriers().then(setCarriers).catch((err) => setError(err.message));
  }, []);
  const shown = carriers?.filter((c) => c.name.toLowerCase().includes(term.trim().toLowerCase())) ?? [];

  return (
    <div className="page">
      <header className="page-head">
        <p className="eyebrow">Guides and carrier sites</p>
        <h1>Learning</h1>
      </header>

      <section className="card pad">
        <h2>How to use the platform</h2>
        <div className="guides">
          {GUIDES.map((g) => (
            <details key={g.title}>
              <summary>
                <span className="strong">{g.title}</span>
                <span className="muted small">{g.steps.length} steps, about {g.minutes} minutes</span>
              </summary>
              <ol>
                {g.steps.map((step) => <li key={step}>{step}</li>)}
              </ol>
            </details>
          ))}
        </div>
      </section>

      <section className="card pad">
        <div className="section-head">
          <h2>Carrier agent sites{carriers ? ` (${carriers.length})` : ''}</h2>
          <div className="field inline">
            <label htmlFor="carrier-find">Find</label>
            <input id="carrier-find" type="search" value={term} onChange={(e) => setTerm(e.target.value)} autoComplete="off" />
          </div>
        </div>
        <p className="muted small">Product guides and underwriting manuals live on each carrier's own agent site.</p>
        {error && <p className="error" role="alert">{error}</p>}
        {!carriers && !error && <p className="muted" role="status">Loading…</p>}
        {carriers && shown.length === 0 && <p className="muted">No carrier matches "{term}".</p>}
        {shown.length > 0 && (
          <ul className="rows">
            {shown.map((c) => (
              <li key={c.name}>
                <span className="entry">
                  <span>{c.name}</span>
                  <span className="muted small">{c.amBest ? `AM Best ${c.amBest}` : 'No AM Best rating listed'}</span>
                </span>
                {c.portalUrl ? (
                  <a className="btn small-btn" href={c.portalUrl} target="_blank" rel="noopener noreferrer">
                    Open site<span className="sr-only"> for {c.name}, in a new tab</span>
                  </a>
                ) : (
                  <span className="muted small">No site listed</span>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
