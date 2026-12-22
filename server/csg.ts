// Client for the CSG Actuarial APIs. The API key stays on the server.
import type { Condition, PlanDetails, Question } from '../shared/types.ts';
import { createHash } from 'node:crypto';
import { cacheGet, cacheSet, countRequest, requestsUsed } from './cache.ts';
import { normalizeProduct, type CsgCarrier, type CsgProduct, type CsgRatesResponse } from './quote.ts';

const AUTH_URL = process.env.CSG_AUTH_URL ?? 'https://api.csgactuarial.com/v2/auth';
const API_URL = process.env.CSG_API_URL ?? 'https://csgapis.io';
const TOKEN_LIFE_MS = 4 * 60 * 1000; // CSG access tokens last 5 minutes
const DAY_MS = 24 * 60 * 60 * 1000;
const MONTH_MS = 30 * DAY_MS;

/** Set CSG_REQUEST_LIMIT (50 on a demo key) to stop before the key runs out. */
const LIMIT = Number(process.env.CSG_REQUEST_LIMIT) || null;

export const usage = () => ({ used: requestsUsed(), limit: LIMIT });

function spend(what: string) {
  if (LIMIT && requestsUsed() >= LIMIT) {
    throw new CsgError(429, `All ${LIMIT} CSG test requests are used. Ask CSG for a new key or a higher limit.`);
  }
  const used = countRequest();
  console.log(`CSG request ${used}${LIMIT ? ` of ${LIMIT}` : ''}: ${what}`);
}

export const hasKey = () => Boolean(process.env.CSG_API_KEY);

export class CsgError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

let token: { value: string; expires: number } | null = null;

async function login(): Promise<string> {
  spend('sign-in');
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
  spend(path.split('?')[0]);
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

/** The same answers within a day reuse the earlier response. The key is a hash, so no client data is stored in it. */
export async function fetchRates(body: unknown): Promise<CsgRatesResponse> {
  const key = `rates:${createHash('sha256').update(JSON.stringify(body)).digest('hex')}`;
  const cached = cacheGet<CsgRatesResponse>(key);
  if (cached) return cached;
  const rates = await call<CsgRatesResponse>('POST', '/fex/rates', body);
  cacheSet(key, rates, DAY_MS);
  return rates;
}

let carriers: { value: Map<number, CsgCarrier>; expires: number } | null = null;

export async function fetchCarriers(): Promise<Map<number, CsgCarrier>> {
  if (carriers && carriers.expires > Date.now()) return carriers.value;
  const saved = cacheGet<CsgCarrier[]>('carriers');
  if (saved) {
    carriers = { value: new Map(saved.map((c) => [c.id, c])), expires: Date.now() + DAY_MS };
    return carriers.value;
  }
  const all = new Map<number, CsgCarrier>();
  for (let page = 1; page <= 30; page++) {
    let items: CsgCarrier[];
    try {
      items = await call<CsgCarrier[]>('GET', `/fex/carriers?page=${page}&sort_on_name=true`);
    } catch (err) {
      // CSG answers with an error, not an empty page, when asked for a page past the last one.
      if (page > 1 && err instanceof CsgError && err.status >= 400 && err.status < 500 && err.status !== 429) break;
      throw err;
    }
    if (!Array.isArray(items) || items.length === 0) break;
    const before = all.size;
    for (const item of items) all.set(item.id, item);
    if (all.size === before) break; // the same page came back again
  }
  carriers = { value: all, expires: Date.now() + DAY_MS };
  cacheSet('carriers', [...all.values()], MONTH_MS);
  return all;
}

export async function searchConditions(term: string): Promise<Condition[]> {
  const key = `conditions:${term.trim().toLowerCase()}`;
  const cached = cacheGet<Condition[]>(key);
  if (cached) return cached;
  const res = await call<{ category_list?: { id: number; name: string }[] }>('POST', '/underwriting/categories', {
    search_term: term,
    type: 'HEALTH',
  });
  const found = (res.category_list ?? []).slice(0, 12).map((c) => ({ id: c.id, name: c.name }));
  cacheSet(key, found, MONTH_MS);
  return found;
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
  const saved = cacheGet<Question[]>(`questions:${categoryId}`);
  if (saved) {
    questionCache.set(categoryId, { value: saved, expires: Date.now() + DAY_MS });
    return saved;
  }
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
  cacheSet(`questions:${categoryId}`, questions, MONTH_MS);
  return questions;
}

/** Medicine names CSG knows, for the quote form's search. */
export async function searchMedications(term: string): Promise<string[]> {
  const key = `meds:${term.trim().toLowerCase()}`;
  const cached = cacheGet<string[]>(key);
  if (cached) return cached;
  const res = await call<{ name: string }[]>('GET', `/underwriting/medications?search_term=${encodeURIComponent(term.trim())}`);
  const names = [...new Set((Array.isArray(res) ? res : []).map((m) => m.name).filter(Boolean))].slice(0, 12);
  cacheSet(key, names, MONTH_MS);
  return names;
}

/** The conditions carriers assume from a medicine, judged together with the ones already picked. */
export async function conditionsForMedication(drug: string, others: string[]): Promise<Condition[]> {
  const key = `medcond:${[drug, ...[...others].sort()].join('|').toLowerCase()}`;
  const cached = cacheGet<Condition[]>(key);
  if (cached) return cached;
  const res = await call<{ category_list?: { id: number; name: string }[] }>('POST', '/underwriting/categories', {
    search_term: drug,
    type: 'MED',
    selected_drugs: others,
  });
  const found = (res.category_list ?? []).slice(0, 8).map((c) => ({ id: c.id, name: c.name }));
  cacheSet(key, found, MONTH_MS);
  return found;
}

/** Rate class, limits and commission notes for one plan. One request per plan, then kept for a month. */
export async function fetchProduct(productId: number): Promise<PlanDetails> {
  const key = `product:${productId}`;
  const cached = cacheGet<PlanDetails>(key);
  if (cached) return cached;
  const details = normalizeProduct(await call<CsgProduct>('GET', `/fex/products/${productId}`));
  cacheSet(key, details, MONTH_MS);
  return details;
}
