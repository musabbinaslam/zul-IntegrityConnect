import { useState } from 'react';
import type { QuoteResult } from '../shared/types.ts';
import { getQuotes } from './api.ts';
import { emptyDraft, toInput, type Draft } from './form.ts';
import { NewQuote } from './pages/NewQuote.tsx';
import { Plans } from './pages/Plans.tsx';

const BRAND = 'Your brand';

export function App() {
  // The draft lives here, in memory only, so "Edit answers" returns to a filled form.
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [result, setResult] = useState<QuoteResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function seePlans() {
    setLoading(true);
    setError(null);
    try {
      setResult(await getQuotes(toInput(draft)));
      window.scrollTo(0, 0);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong. Try again.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="shell">
      <aside className="sidebar">
        <span className="brand">{BRAND}</span>
        <nav aria-label="Main">
          <a
            className="nav-link"
            aria-current="page"
            href="/"
            onClick={(e) => {
              e.preventDefault();
              setDraft(emptyDraft);
              setResult(null);
              setError(null);
            }}
          >
            New quote
          </a>
        </nav>
      </aside>
      <main className="content">
        {result ? (
          <Plans draft={draft} result={result} onEdit={() => setResult(null)} />
        ) : (
          <NewQuote draft={draft} onChange={setDraft} onSubmit={seePlans} loading={loading} error={error} />
        )}
      </main>
    </div>
  );
}
