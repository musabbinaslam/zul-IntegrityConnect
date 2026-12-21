import type {
  AppConfig,
  ClientBody,
  ClientRecord,
  Condition,
  Question,
  QuoteInput,
  QuoteResult,
} from '../shared/types.ts';

let getToken: () => Promise<string | null> = async () => null;
/** The auth layer registers how to get the signed-in agent's token. */
export function setTokenSource(source: () => Promise<string | null>) {
  getToken = source;
}

async function request<T>(url: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    const token = await getToken();
    res = await fetch(url, {
      ...init,
      headers: {
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
    });
  } catch (err) {
    if (init.signal?.aborted) throw err;
    throw new Error('Could not reach the server. Check your connection and try again.');
  }
  if (res.status === 204) return undefined as T;
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(body?.error ?? 'Something went wrong. Try again.');
  return body as T;
}

export const getConfig = () => request<AppConfig>('/api/config');

export const searchConditions = (term: string, signal?: AbortSignal) =>
  request<Condition[]>(`/api/conditions?q=${encodeURIComponent(term)}`, { signal });

export const getQuestions = (categoryId: number) => request<Question[]>(`/api/conditions/${categoryId}/questions`);

export const getQuotes = (input: QuoteInput) =>
  request<QuoteResult>('/api/quotes', { method: 'POST', body: JSON.stringify(input) });

export const listClients = () => request<ClientRecord[]>('/api/clients');
export const getClient = (id: string) => request<ClientRecord>(`/api/clients/${encodeURIComponent(id)}`);
export const saveClient = (id: string | null, body: ClientBody) =>
  request<ClientRecord>(id ? `/api/clients/${encodeURIComponent(id)}` : '/api/clients', {
    method: id ? 'PUT' : 'POST',
    body: JSON.stringify(body),
  });
export const deleteClient = (id: string) => request<void>(`/api/clients/${encodeURIComponent(id)}`, { method: 'DELETE' });
