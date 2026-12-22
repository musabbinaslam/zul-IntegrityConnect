// Doctor, pharmacy and medicine search, from free public sources that need no key:
// the NPI Registry (CMS) and RxTerms (National Library of Medicine).
// Only the search words and a ZIP code are sent. Nothing about the client is.
import zipcodes from 'zipcodes';
import type { DirectoryResult, DirectorySearch, Drug } from '../shared/types.ts';

const NPI_URL = process.env.NPI_URL ?? 'https://npiregistry.cms.hhs.gov/api/';
const DRUG_URL = process.env.DRUG_URL ?? 'https://clinicaltables.nlm.nih.gov/api/rxterms/v3/search';
const PAGE = 200; // the most the NPI Registry returns at once
const MAX_ZIPS = 40;
const MAX_PREFIXES = 8;
const MAX_RESULTS = 50;

export class DirectoryError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

interface NpiAddress {
  address_1?: string;
  address_purpose?: string;
  city?: string;
  state?: string;
  postal_code?: string;
  telephone_number?: string;
}
export interface NpiRecord {
  number: string | number;
  basic?: { first_name?: string; last_name?: string; credential?: string; organization_name?: string; status?: string };
  addresses?: NpiAddress[];
  taxonomies?: { desc?: string; primary?: boolean }[];
  other_names?: { organization_name?: string; type?: string }[];
}

async function getJson<T>(url: string): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(10000) });
  } catch {
    throw new DirectoryError(502, 'The directory did not answer. Try again in a moment.');
  }
  if (!res.ok) throw new DirectoryError(502, 'The directory did not answer. Try again in a moment.');
  return (await res.json()) as T;
}

async function npi(params: Record<string, string>): Promise<NpiRecord[]> {
  const query = new URLSearchParams({ version: '2.1', limit: String(PAGE), ...params });
  const body = await getJson<{ results?: NpiRecord[] }>(`${NPI_URL}?${query}`);
  return body.results ?? [];
}

/** Runs the jobs a few at a time, so one search does not flood the directory. */
async function pooled<T>(jobs: (() => Promise<T>)[], size = 8): Promise<T[]> {
  const out: T[] = new Array(jobs.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(size, jobs.length) }, async () => {
      while (next < jobs.length) {
        const i = next++;
        out[i] = await jobs[i]();
      }
    }),
  );
  return out;
}

const SMALL = new Set(['of', 'and', 'the', 'at', 'for', 'in']);
const UPPER = new Set(['MD', 'DO', 'NP', 'PA', 'LLC', 'PLLC', 'PC', 'PA-C', 'RN', 'DDS', 'DPM', 'OD', 'CVS', 'HEB', 'II', 'III', 'USA']);
/** The directory stores everything in capitals. */
export function tidy(value: string): string {
  return value
    .trim()
    .split(/\s+/)
    .map((word, i) => {
      const bare = word.replace(/[.,]/g, '').toUpperCase();
      if (/^\d+(st|nd|rd|th)$/i.test(word)) return word.toLowerCase();
      if (UPPER.has(bare) || /\d/.test(word)) return word.toUpperCase();
      const lower = word.toLowerCase();
      if (i > 0 && SMALL.has(lower)) return lower;
      return lower.replace(/(^|[-'’/(])([a-z])/g, (_m, lead, ch) => lead + ch.toUpperCase());
    })
    .join(' ');
}

export function phone(value: string | undefined): string {
  const digits = (value ?? '').replace(/\D/g, '');
  return digits.length === 10 ? `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}` : (value ?? '');
}

/** Turns a directory record into a result, or null when its office is outside the search area. */
export function toResult(record: NpiRecord, fromZip: string, area: Set<string>): DirectoryResult | null {
  if (record.basic?.status && record.basic.status !== 'A') return null;
  const office = record.addresses?.find((a) => a.address_purpose === 'LOCATION');
  const zip = office?.postal_code?.slice(0, 5) ?? '';
  if (!office || !area.has(zip)) return null;
  const b = record.basic ?? {};
  const trade = record.other_names?.find((n) => n.type === 'Doing Business As')?.organization_name;
  const person = [b.first_name, b.last_name].filter(Boolean).join(' ');
  const credential = (b.credential ?? '').replace(/\./g, '').trim().toUpperCase();
  const name = person
    ? `${tidy(person)}${credential ? `, ${credential}` : ''}`
    : tidy(trade || b.organization_name || '');
  if (!name) return null;
  const taxonomy = record.taxonomies?.find((t) => t.primary) ?? record.taxonomies?.[0];
  return {
    npi: String(record.number),
    name,
    detail: taxonomy?.desc ?? '',
    address: [tidy(office.address_1 ?? ''), tidy(office.city ?? ''), `${office.state ?? ''} ${zip}`.trim()].filter(Boolean).join(', '),
    phone: phone(office.telephone_number),
    miles: Math.round((zipcodes.distance(fromZip, zip) ?? 0) * 10) / 10,
  };
}

/** Everyday words agents type, mapped to the directory's own specialty names. */
const SPECIALTY: Record<string, string> = {
  'primary care': 'Family Medicine',
  pcp: 'Family Medicine',
  'family doctor': 'Family Medicine',
  cardiology: 'Cardiovascular Disease',
  cardiologist: 'Cardiovascular Disease',
  heart: 'Cardiovascular Disease',
  kidney: 'Nephrology',
  lung: 'Pulmonary Disease',
  pulmonology: 'Pulmonary Disease',
  diabetes: 'Endocrinology',
  cancer: 'Oncology',
  eye: 'Ophthalmology',
  skin: 'Dermatology',
  stomach: 'Gastroenterology',
  gi: 'Gastroenterology',
  bone: 'Orthopaedic Surgery',
  orthopedic: 'Orthopaedic Surgery',
  orthopedics: 'Orthopaedic Surgery',
  'mental health': 'Psychiatry',
  arthritis: 'Rheumatology',
  foot: 'Podiatrist',
  podiatry: 'Podiatrist',
};

interface Area {
  zips: string[]; // nearest first
  set: Set<string>;
}

function areaFor(zip: string, miles: number): Area {
  if (!/^\d{5}$/.test(zip) || !zipcodes.lookup(zip)) throw new DirectoryError(400, 'Enter a valid 5-digit ZIP code.');
  const zips = zipcodes
    .radius(zip, miles)
    .map((z) => ({ z, d: zipcodes.distance(zip, z) ?? 0 }))
    .sort((a, b) => a.d - b.d)
    .map((x) => x.z);
  if (!zips.includes(zip)) zips.unshift(zip);
  return { zips, set: new Set(zips) };
}

const cache = new Map<string, { value: DirectorySearch; expires: number }>();

async function search(key: string, zip: string, area: Area, byName: Record<string, string> | null, fixed: Record<string, string>) {
  const hit = cache.get(key);
  if (hit && hit.expires > Date.now()) return hit.value;

  let partial = false;
  let jobs: (() => Promise<NpiRecord[]>)[];
  if (byName) {
    // A name narrows the search enough to ask for whole ZIP regions (first three digits) at once.
    const prefixes = [...new Set(area.zips.map((z) => z.slice(0, 3)))];
    if (prefixes.length > MAX_PREFIXES) partial = true;
    jobs = prefixes.slice(0, MAX_PREFIXES).map((p) => () => npi({ ...fixed, ...byName, postal_code: `${p}*` }));
  } else {
    if (area.zips.length > MAX_ZIPS) partial = true;
    jobs = area.zips.slice(0, MAX_ZIPS).map((z) => () => npi({ ...fixed, postal_code: z }));
  }
  const pages = await pooled(jobs);
  if (pages.some((page) => page.length >= PAGE)) partial = true;

  const found = new Map<string, DirectoryResult>();
  for (const record of pages.flat()) {
    const result = toResult(record, zip, area.set);
    if (result) found.set(result.npi, result);
  }
  const all = [...found.values()].sort((a, b) => a.miles - b.miles || a.name.localeCompare(b.name));
  if (all.length > MAX_RESULTS) partial = true;
  const value = { results: all.slice(0, MAX_RESULTS), partial };

  if (cache.size > 300) cache.clear();
  cache.set(key, { value, expires: Date.now() + 10 * 60 * 1000 });
  return value;
}

const clean = (term: string) => term.replace(/[^\p{L}\p{N} '&.-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);

export type ProviderSearch = 'name' | 'specialty' | 'organization';

export async function searchProviders(term: string, by: ProviderSearch, zip: string, miles: number): Promise<DirectorySearch> {
  const q = clean(term);
  if (q.length < 2) {
    throw new DirectoryError(400, by === 'name' ? "Enter at least 2 letters of the doctor's name." : by === 'organization' ? 'Enter at least 2 letters of the clinic or hospital name.' : 'Enter a specialty.');
  }
  const area = areaFor(zip, miles);
  const key = `prov:${by}:${q.toLowerCase()}:${zip}:${miles}`;
  if (by === 'specialty') {
    const specialty = SPECIALTY[q.toLowerCase()] ?? q;
    return search(key, zip, area, null, { enumeration_type: 'NPI-1', taxonomy_description: specialty });
  }
  // Clinics, hospitals and group practices are listed as organizations, not people.
  if (by === 'organization') return search(key, zip, area, { organization_name: `${q}*` }, { enumeration_type: 'NPI-2' });
  const words = q.split(' ');
  const last = words[words.length - 1];
  const name: Record<string, string> = { last_name: `${last}*` };
  if (words.length > 1 && words[0].length >= 2) name.first_name = `${words[0]}*`;
  if (last.length < 2) throw new DirectoryError(400, "Enter at least 2 letters of the doctor's last name.");
  return search(key, zip, area, name, { enumeration_type: 'NPI-1' });
}

export async function searchPharmacies(term: string, zip: string, miles: number): Promise<DirectorySearch> {
  const q = clean(term);
  const area = areaFor(zip, miles);
  const key = `pharm:${q.toLowerCase()}:${zip}:${miles}`;
  const fixed = { enumeration_type: 'NPI-2', taxonomy_description: 'Pharmacy' };
  return search(key, zip, area, q.length >= 2 ? { organization_name: `${q}*` } : null, fixed);
}

export async function searchDrugs(term: string): Promise<Drug[]> {
  const q = clean(term);
  if (q.length < 2) return [];
  const query = new URLSearchParams({ terms: q, ef: 'STRENGTHS_AND_FORMS', maxList: '10' });
  const body = await getJson<[number, string[], { STRENGTHS_AND_FORMS?: string[][] }]>(`${DRUG_URL}?${query}`);
  const names = Array.isArray(body?.[1]) ? body[1] : [];
  const strengths = body?.[2]?.STRENGTHS_AND_FORMS ?? [];
  return names.map((name, i) => ({ name, strengths: (strengths[i] ?? []).map((s) => s.trim()) }));
}
