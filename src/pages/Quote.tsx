import { useEffect, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import type { LastQuote, Plan, QuoteResult } from '../../shared/types.ts';
import { addApplication, getClient, getQuotes, saveClient } from '../api.ts';
import { clientName, emptyDraft, fromClientData, toClientData, toInput, type Draft } from '../form.ts';
import { NewQuote } from './NewQuote.tsx';
import { Plans } from './Plans.tsx';

type Saved = 'saved' | 'no-name' | 'failed';

/** Intake and plans for one client. With an id in the address it opens that saved client. */
export function Quote() {
  const { id } = useParams();
  const [clientId, setClientId] = useState<string | null>(id ?? null);
  // A quick quote hands its answers over so they are not typed twice.
  const carried = (useLocation().state as { draft?: Draft } | null)?.draft;
  const [draft, setDraft] = useState<Draft | null>(id ? null : carried ? { ...emptyDraft, ...carried } : emptyDraft);
  const [lastQuote, setLastQuote] = useState<LastQuote | null>(null);
  const [result, setResult] = useState<QuoteResult | null>(null);
  const [saved, setSaved] = useState<Saved | null>(null);
  const [busy, setBusy] = useState<'quote' | 'draft' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    if (!id) return;
    getClient(id)
      .then((client) => {
        setDraft(fromClientData(client.data));
        setLastQuote(client.lastQuote);
      })
      .catch((err) => setError(err.message));
  }, [id]);

  if (!draft) {
    return (
      <div className="page">
        {error ? <p className="error" role="alert">{error}</p> : <p className="muted" role="status">Loading client…</p>}
        {error && <Link to="/clients">Back to clients</Link>}
      </div>
    );
  }

  async function save(quote: LastQuote | null, answers = draft!): Promise<Saved> {
    if (!clientName(answers)) return 'no-name';
    try {
      const record = await saveClient(clientId, { data: toClientData(answers), lastQuote: quote });
      setClientId(record.id);
      setLastQuote(record.lastQuote);
      return 'saved';
    } catch {
      return 'failed';
    }
  }

  async function quote(answers: Draft) {
    const quotes = await getQuotes(toInput(answers));
    const lowest = quotes.eligible[0];
    // Sample results are never recorded as a real quote.
    const summary: LastQuote | null = quotes.sample
      ? lastQuote
      : {
          at: new Date().toISOString(),
          eligible: quotes.eligible.length,
          lowestMonthly: lowest?.prices.month ?? null,
          lowestPlan: lowest ? `${lowest.carrier} ${lowest.name}` : null,
        };
    setSaved(await save(summary, answers));
    setDraft(answers);
    setResult(quotes);
  }

  async function seePlans() {
    setBusy('quote');
    setError(null);
    setNote(null);
    try {
      await quote(draft!);
      window.scrollTo(0, 0);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong. Try again.');
    } finally {
      setBusy(null);
    }
  }

  /** New prices for a changed amount, from the plans page. Resolves to what went wrong, or null. */
  async function requote(answers: Draft): Promise<string | null> {
    try {
      await quote(answers);
      return null;
    } catch (err) {
      return err instanceof Error ? err.message : 'Something went wrong. Try again.';
    }
  }

  async function saveDraft() {
    setBusy('draft');
    setError(null);
    const outcome = await save(lastQuote);
    setNote(
      outcome === 'saved'
        ? 'Saved. You can finish this intake later from Clients.'
        : outcome === 'no-name'
          ? 'Enter a first or last name to save this client.'
          : 'Could not save. Check your connection and try again.',
    );
    setBusy(null);
  }

  async function trackApplication(plan: Plan): Promise<string | null> {
    // Sample plans are made up, so they are never recorded.
    if (result?.sample) return null;
    if (!clientId) return 'This application is not tracked because the client is not saved.';
    try {
      await addApplication(clientId, {
        carrier: plan.carrier,
        plan: plan.name,
        monthly: plan.prices.month ?? null,
        coverage: plan.faceValue ?? (Number(draft!.coverage) || 0),
      });
      return "The application is now on the client's page, where you can update its status.";
    } catch {
      return "The application could not be added to the client's page.";
    }
  }

  if (result) {
    return (
      <Plans
        onApply={trackApplication}
        draft={draft}
        result={result}
        onEdit={() => setResult(null)}
        onRequote={requote}
        notice={
          saved === 'saved'
            ? null
            : saved === 'no-name'
              ? 'This quote is not saved. Add the client’s name under Edit answers to save it.'
              : 'These plans are shown but the client could not be saved. Run the quote again to retry.'
        }
      />
    );
  }
  return (
    <NewQuote
      draft={draft}
      onChange={(next) => { setDraft(next); setNote(null); }}
      onSubmit={seePlans}
      onSaveDraft={saveDraft}
      busy={busy}
      error={error}
      note={note}
      existing={Boolean(clientId)}
    />
  );
}
