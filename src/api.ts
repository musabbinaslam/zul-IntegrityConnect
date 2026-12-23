import type {
  AgentSettings,
  AiControls,
  AiStatus,
  Me,
  PlanDetails,
  Task,
  AppConfig,
  ClientBody,
  ApplicationChange,
  ApplicationInput,
  ClientRecord,
  DirectorySearch,
  Drug,
  Medical,
  Condition,
  FormDef,
  FormField,
  FormRecord,
  Submission,
  Question,
  QuoteInput,
  QuoteResult,
} from '../shared/types.ts';
import type { LearnedQuestion, MatchResult, Topic } from '../shared/questions.ts';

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

export const listForms = () => request<FormRecord[]>('/api/forms');
export const getForm = (id: string) => request<FormRecord>(`/api/forms/${encodeURIComponent(id)}`);
export const createForm = () => request<FormRecord>('/api/forms', { method: 'POST' });
export const saveForm = (id: string, form: FormDef) =>
  request<FormRecord>(`/api/forms/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(form) });
export const deleteForm = (id: string) => request<void>(`/api/forms/${encodeURIComponent(id)}`, { method: 'DELETE' });

/** Calls for the client-facing form. No sign-in: the link's token identifies the form. */
export function publicApi(token: string) {
  const base = `/api/public/forms/${encodeURIComponent(token)}`;
  return {
    form: () => request<{ name: string; fields: FormField[] }>(base),
    searchConditions: (term: string, signal?: AbortSignal) =>
      request<Condition[]>(`${base}/conditions?q=${encodeURIComponent(term)}`, { signal }),
    carriers: () => request<string[]>(`${base}/carriers`),
    getQuestions: (categoryId: number) => request<Question[]>(`${base}/conditions/${categoryId}/questions`),
    submit: (submission: Submission) => request<{ ok: true }>(base, { method: 'POST', body: JSON.stringify(submission) }),
  };
}

export const saveMedical = (id: string, medical: Medical) =>
  request<ClientRecord>(`/api/clients/${encodeURIComponent(id)}/medical`, { method: 'PUT', body: JSON.stringify(medical) });

const query = (params: Record<string, string | number>) =>
  new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)])).toString();
export const searchProviders = (q: string, by: 'name' | 'specialty' | 'organization', zip: string, miles: number) =>
  request<DirectorySearch>(`/api/directory/providers?${query({ q, by, zip, miles })}`);
export const searchPharmacies = (q: string, zip: string, miles: number) =>
  request<DirectorySearch>(`/api/directory/pharmacies?${query({ q, zip, miles })}`);
export const searchDrugs = (q: string, signal?: AbortSignal) =>
  request<Drug[]>(`/api/directory/drugs?${query({ q })}`, { signal });

const apps = (id: string) => `/api/clients/${encodeURIComponent(id)}/applications`;
export const addApplication = (id: string, input: ApplicationInput) =>
  request<ClientRecord>(apps(id), { method: 'POST', body: JSON.stringify(input) });
export const changeApplication = (id: string, appId: string, change: ApplicationChange) =>
  request<ClientRecord>(`${apps(id)}/${encodeURIComponent(appId)}`, { method: 'PUT', body: JSON.stringify(change) });
export const removeApplication = (id: string, appId: string) =>
  request<ClientRecord>(`${apps(id)}/${encodeURIComponent(appId)}`, { method: 'DELETE' });

export const searchMedications = (term: string, signal?: AbortSignal) =>
  request<string[]>(`/api/medications?q=${encodeURIComponent(term)}`, { signal });
export const medicationConditions = (drug: string, others: string[]) =>
  request<Condition[]>('/api/medications/conditions', { method: 'POST', body: JSON.stringify({ drug, others }) });
export const getPlanDetails = (productId: number) => request<PlanDetails>(`/api/plans/${productId}`);
export const zipLookup = (zip: string) => request<{ state: string; city: string }>(`/api/zip/${encodeURIComponent(zip)}`);
export const getSettings = () => request<AgentSettings>('/api/settings');
export const saveSettings = (settings: AgentSettings) =>
  request<AgentSettings>('/api/settings', { method: 'PUT', body: JSON.stringify(settings) });
export interface CarrierLink {
  name: string;
  amBest: string | null;
  portalUrl: string | null;
}
export const listCarriers = () => request<CarrierLink[]>('/api/carriers');

const client = (id: string) => `/api/clients/${encodeURIComponent(id)}`;
export const addNote = (id: string, text: string) =>
  request<ClientRecord>(`${client(id)}/notes`, { method: 'POST', body: JSON.stringify({ text }) });
export const removeNote = (id: string, noteId: string) =>
  request<ClientRecord>(`${client(id)}/notes/${encodeURIComponent(noteId)}`, { method: 'DELETE' });
export const addTask = (id: string, task: Pick<Task, 'kind' | 'title' | 'due'>) =>
  request<ClientRecord>(`${client(id)}/tasks`, { method: 'POST', body: JSON.stringify(task) });
export const setTaskDone = (id: string, taskId: string, done: boolean) =>
  request<ClientRecord>(`${client(id)}/tasks/${encodeURIComponent(taskId)}`, { method: 'PUT', body: JSON.stringify({ done }) });
export const removeTask = (id: string, taskId: string) =>
  request<ClientRecord>(`${client(id)}/tasks/${encodeURIComponent(taskId)}`, { method: 'DELETE' });

// Used by the autofill extension through src/plugin.ts. The server checks the body.
export const matchQuestions = (body: unknown) =>
  request<MatchResult>('/api/questions/match', { method: 'POST', body: JSON.stringify(body) });
export const learnQuestion = (body: unknown) =>
  request<{ status: 'confirmed' | 'suggested' | 'review' }>('/api/questions/learn', { method: 'POST', body: JSON.stringify(body) });

export const getMe = () => request<Me>('/api/me');

// Admin only. The server refuses these for everyone else.
export const listLearned = () => request<{ questions: LearnedQuestion[]; capped: boolean }>('/api/admin/questions');
export const settleLearned = (key: string, topic: Topic, matchHealth: boolean) =>
  request<LearnedQuestion>(`/api/admin/questions/${encodeURIComponent(key)}`, { method: 'PUT', body: JSON.stringify({ topic, matchHealth }) });
export const forgetLearned = (key: string) => request<void>(`/api/admin/questions/${encodeURIComponent(key)}`, { method: 'DELETE' });
export const getAiStatus = () => request<AiStatus>('/api/admin/ai');
export const setAiControls = (controls: AiControls) =>
  request<AiStatus>('/api/admin/ai', { method: 'PUT', body: JSON.stringify(controls) });
