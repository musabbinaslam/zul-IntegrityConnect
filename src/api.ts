import type { Condition, Question, QuoteInput, QuoteResult } from '../shared/types.ts';

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch {
    throw new Error('Could not reach the server. Check your connection and try again.');
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(body?.error ?? 'Something went wrong. Try again.');
  return body as T;
}

export const searchConditions = (term: string, signal?: AbortSignal) =>
  request<Condition[]>(`/api/conditions?q=${encodeURIComponent(term)}`, { signal });

export const getQuestions = (categoryId: number) => request<Question[]>(`/api/conditions/${categoryId}/questions`);

export const getQuotes = (input: QuoteInput) =>
  request<QuoteResult>('/api/quotes', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
