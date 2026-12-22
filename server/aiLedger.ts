// How much the AI has been used, and the admin's controls for it. Counts only: never a question or a client.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { FieldValue, type Firestore } from 'firebase-admin/firestore';
import type { AiControls, AiDay } from '../shared/types.ts';

export type AiCounts = Omit<AiDay, 'day'>;

export interface AiLedger {
  add(day: string, counts: Partial<AiCounts>): Promise<void>;
  /** The most recent days that have any use, newest first. */
  days(limit: number): Promise<AiDay[]>;
  day(day: string): Promise<AiDay>;
  controls(): Promise<AiControls>;
  setControls(controls: AiControls): Promise<AiControls>;
}

const NONE: AiCounts = { calls: 0, questions: 0, tokensIn: 0, tokensOut: 0, failed: 0 };
const DEFAULTS: AiControls = { paused: false, dailyCalls: null };
export const today = () => new Date().toISOString().slice(0, 10);

/** Local mode. Kept on disk so the daily limit still counts after a restart. */
export class MemoryLedger implements AiLedger {
  private byDay = new Map<string, AiDay>();
  private saved = DEFAULTS;
  constructor(private file: string | null = null) {
    try {
      if (!file) return;
      const data = JSON.parse(readFileSync(file, 'utf8')) as { days: AiDay[]; controls: AiControls };
      this.byDay = new Map(data.days.map((d) => [d.day, d]));
      this.saved = { ...DEFAULTS, ...data.controls };
    } catch {
      // nothing recorded yet
    }
  }
  private write() {
    if (!this.file) return;
    mkdirSync(path.dirname(this.file), { recursive: true });
    writeFileSync(this.file, JSON.stringify({ days: [...this.byDay.values()], controls: this.saved }));
  }
  async add(day: string, counts: Partial<AiCounts>) {
    const next = { ...(await this.day(day)) };
    for (const [name, n] of Object.entries(counts) as [keyof AiCounts, number][]) next[name] += n;
    this.byDay.set(day, next);
    this.write();
  }
  async day(day: string) {
    return this.byDay.get(day) ?? { day, ...NONE };
  }
  async days(limit: number) {
    return [...this.byDay.values()].sort((a, b) => b.day.localeCompare(a.day)).slice(0, limit);
  }
  async controls() {
    return this.saved;
  }
  async setControls(controls: AiControls) {
    this.saved = controls;
    this.write();
    return controls;
  }
}

/** Firestore layout: aiUsage/{yyyy-mm-dd} and config/ai. */
export class FirestoreLedger implements AiLedger {
  constructor(private db: Firestore) {}
  async add(day: string, counts: Partial<AiCounts>) {
    const fields = Object.fromEntries(Object.entries(counts).map(([name, n]) => [name, FieldValue.increment(n)]));
    await this.db.collection('aiUsage').doc(day).set({ day, ...fields }, { merge: true });
  }
  async day(day: string) {
    return { ...NONE, ...(await this.db.collection('aiUsage').doc(day).get()).data(), day };
  }
  async days(limit: number) {
    const snap = await this.db.collection('aiUsage').orderBy('day', 'desc').limit(limit).get();
    return snap.docs.map((doc) => ({ ...NONE, ...doc.data(), day: doc.id }));
  }
  async controls() {
    return { ...DEFAULTS, ...(await this.db.collection('config').doc('ai').get()).data() };
  }
  async setControls(controls: AiControls) {
    await this.db.collection('config').doc('ai').set({ ...controls });
    return controls;
  }
}

export function parseControls(raw: unknown): AiControls | string {
  const { paused, dailyCalls } = (raw ?? {}) as Record<string, unknown>;
  if (typeof paused !== 'boolean') return 'Say whether the AI is paused.';
  if (dailyCalls !== null && !(Number.isInteger(dailyCalls) && (dailyCalls as number) >= 0 && (dailyCalls as number) <= 100_000)) return 'The daily limit must be a whole number from 0 to 100,000.';
  return { paused, dailyCalls: dailyCalls as number | null };
}
