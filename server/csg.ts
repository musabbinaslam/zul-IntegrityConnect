// Client for the CSG Actuarial APIs. The API key stays on the server.
import type { Condition, Question } from '../shared/types.ts';
import type { CsgCarrier, CsgRatesResponse } from './quote.ts';

const AUTH_URL = process.env.CSG_AUTH_URL ?? 'https://api.csgactuarial.com/v2/auth';
const API_URL = process.env.CSG_API_URL ?? 'https://csgapis.io';
const TOKEN_LIFE_MS = 4 * 60 * 1000; // CSG access tokens last 5 minutes
const DAY_MS = 24 * 60 * 60 * 1000;

export const hasKey = () => Boolean(process.env.CSG_API_KEY);

export class CsgError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

let token: { value: string; expires: number } | null = null;

async function login(): Promise<string> {
  const res = await fetch(`${AUTH_URL}/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ api_key: process.env.CSG_API_KEY, portal: process.env.CSG_PORTAL ?? 'csg_individual' }),
  });
  const body = (await res.json().catch(() => null)) as { access?: string } | null;
  if (!res.ok || !body?.access) throw new CsgError(res.status, 'CSG sign-in failed. Check CSG_API_KEY and CSG_PORTAL.');
  token = { value: body.access, expires: Date.now() + TOKEN_LIFE_MS };
  return body.access;
}

async function call<T>(method: 'GET' | 'POST', path: string, body?: unknown, retry = true): Promise<T> {
  const access = token && token.expires > Date.now() ? token.value : await login();
  const res = await fetch(`${API_URL}${path}`, {
    method,
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${access}`,
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if ((res.status === 401 || res.status === 403) && retry) {
    token = null;
    return call<T>(method, path, body, false);
  }
  if (!res.ok) throw new CsgError(res.status, `CSG answered ${res.status} for ${path.split('?')[0]}.`);
  return (await res.json()) as T;
}

export const fetchRates = (body: unknown) => call<CsgRatesResponse>('POST', '/fex/rates', body);

let carriers: { value: Map<number, CsgCarrier>; expires: number } | null = null;

export async function fetchCarriers(): Promise<Map<number, CsgCarrier>> {
  if (carriers && carriers.expires > Date.now()) return carriers.value;
  const all = new Map<number, CsgCarrier>();
  for (let page = 1; page <= 30; page++) {
    const items = await call<CsgCarrier[]>('GET', `/fex/carriers?page=${page}&sort_on_name=true`);
    if (!Array.isArray(items) || items.length === 0) break;
    const before = all.size;
    for (const item of items) all.set(item.id, item);
    if (all.size === before) break; // the same page came back again
  }
  carriers = { value: all, expires: Date.now() + DAY_MS };
  return all;
}

export async function searchConditions(term: string): Promise<Condition[]> {
  const res = await call<{ category_list?: { id: number; name: string }[] }>('POST', '/underwriting/categories', {
    search_term: term,
    type: 'HEALTH',
  });
  return (res.category_list ?? []).slice(0, 12).map((c) => ({ id: c.id, name: c.name }));
}

const questionCache = new Map<number, { value: Question[]; expires: number }>();

interface CsgQuestion {
  id: number;
  display_label: string;
  type: string;
  tag: string;
  visible?: string;
}
interface CsgOption {
  display_text: string;
  value: string;
  order: number;
}

export async function fetchQuestions(categoryId: number): Promise<Question[]> {
  const cached = questionCache.get(categoryId);
  if (cached && cached.expires > Date.now()) return cached.value;
  const res = await call<{ items?: CsgQuestion[] }>('GET', `/schemata/questions?category_id=${categoryId}&size=100`);
  const visible = (res.items ?? []).filter((q) => q.visible !== 'N');
  const questions = await Promise.all(
    visible.map(async (q): Promise<Question> => {
      const options =
        q.type === 'DATE'
          ? []
          : (await call<CsgOption[]>('GET', `/schemata/questions/${q.id}/options`))
              .sort((a, b) => a.order - b.order)
              .map((o) => ({ label: o.display_text, value: o.value }));
      return { id: q.id, label: q.display_label.trim(), type: q.type, tag: q.tag, options };
    }),
  );
  questionCache.set(categoryId, { value: questions, expires: Date.now() + DAY_MS });
  return questions;
}
