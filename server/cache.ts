// A small cache kept on disk, so restarting the server does not spend CSG requests again.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const FILE = path.join(process.cwd(), '.cache', 'csg.json');
const onDisk = !process.env.VITEST;

interface State {
  /** Requests sent to CSG since this file was created, sign-ins included. */
  used: number;
  entries: Record<string, { value: unknown; expires: number }>;
}

function load(): State {
  if (onDisk) {
    try {
      const data = JSON.parse(readFileSync(FILE, 'utf8')) as State;
      if (typeof data.used === 'number' && data.entries) return data;
    } catch {
      // no cache yet
    }
  }
  return { used: 0, entries: {} };
}

const state = load();

function save() {
  if (!onDisk) return;
  try {
    mkdirSync(path.dirname(FILE), { recursive: true });
    writeFileSync(FILE, JSON.stringify(state));
  } catch (err) {
    console.warn('Could not write the CSG cache:', (err as Error).message);
  }
}

export function cacheGet<T>(key: string): T | undefined {
  const entry = state.entries[key];
  if (!entry) return undefined;
  if (entry.expires < Date.now()) {
    delete state.entries[key];
    return undefined;
  }
  return entry.value as T;
}

export function cacheSet(key: string, value: unknown, ttlMs: number) {
  const now = Date.now();
  for (const [k, entry] of Object.entries(state.entries)) if (entry.expires < now) delete state.entries[k];
  state.entries[key] = { value, expires: now + ttlMs };
  save();
}

export function countRequest(): number {
  state.used += 1;
  save();
  return state.used;
}

export const requestsUsed = () => state.used;
