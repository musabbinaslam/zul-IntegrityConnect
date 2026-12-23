// Works out what a carrier's questions mean, cheapest way first:
// 1. seen before and confirmed, 2. our own rules, 3. seen before but not confirmed, or a common wording, 4. the AI.
import { createHash } from 'node:crypto';
import {
  healthKey, isBlocked, isElsewhere, isHealth, isKey, isTopic, plain, redact,
  type LearnedQuestion, type Matched, type MatchResult, type PageQuestion, type Topic,
} from '../shared/questions.ts';
import { detailTopic, isYesNo } from '../shared/details.ts';
import { AiLimitError, type Reading } from './ai.ts';
import { topicFromForms } from './formWordings.ts';

export interface QuestionMemory {
  getQuestions(keys: string[]): Promise<Map<string, LearnedQuestion>>;
  putQuestions(questions: LearnedQuestion[]): Promise<void>;
  removeQuestions(keys: string[]): Promise<void>;
  /** The most recently changed first. */
  listQuestions(limit: number): Promise<LearnedQuestion[]>;
}

const text = (v: unknown, max: number) => (typeof v === 'string' && v.length <= max ? redact(v.replace(/\s+/g, ' ').trim(), []) : null);

function parseQuestion(raw: unknown): PageQuestion | null {
  const q = (raw ?? {}) as Record<string, unknown>;
  const label = text(q.label, 1000);
  const section = text(q.section, 500);
  if (typeof q.id !== 'string' || q.id.length > 40 || !label || section === null || (q.kind !== 'text' && q.kind !== 'choice')) return null;
  if (!Array.isArray(q.options) || q.options.length > 30) return null;
  const options = q.options.map((o) => text(o, 100));
  if (options.some((o) => o === null)) return null;
  const rule = isTopic(q.rule) && isKey(q.rule) ? q.rule : null;
  return { id: q.id, label, section, kind: q.kind, options: options as string[], rule };
}

const parseHost = (raw: unknown) => (typeof raw === 'string' && /^[a-z0-9.-]{0,200}$/i.test(raw) ? raw.toLowerCase() || 'file' : null);

export function parseMatchBody(raw: unknown): { host: string; questions: PageQuestion[] } | string {
  const body = (raw ?? {}) as Record<string, unknown>;
  const host = parseHost(body.host);
  if (host === null || !Array.isArray(body.questions) || body.questions.length > 60) return 'The questions are not valid.';
  const questions = body.questions.map(parseQuestion);
  return questions.some((q) => q === null) ? 'The questions are not valid.' : { host, questions: questions as PageQuestion[] };
}

export function parseLearnBody(raw: unknown): { host: string; question: PageQuestion; topic: Topic } | string {
  const body = (raw ?? {}) as Record<string, unknown>;
  const host = parseHost(body.host);
  const question = parseQuestion(body.question);
  if (host === null || !question || !isTopic(body.topic)) return 'The question is not valid.';
  if (isBlocked(`${question.section} ${question.label}`)) return 'This question is always left to you, so it is not learned.';
  if (isHealth(question.label) && isKey(body.topic)) return 'A health question cannot be matched to a client detail.';
  return { host, question, topic: body.topic };
}

/** The same wording, heading and choices give the same key. Change any of them and the question counts as new. */
export function questionKey(q: PageQuestion, host: string | null): string {
  return createHash('sha256').update(JSON.stringify([host, q.kind, plain(q.section), plain(q.label), q.options.map(plain)])).digest('hex').slice(0, 40);
}

/** A simple question confirmed under one heading is worth suggesting under another, but never filled without asking. */
const wordingKey = (q: Pick<PageQuestion, 'label'>) => questionKey({ id: '', label: q.label, section: '', options: [], kind: 'text', rule: null }, 'any heading');

/** Details of people other than the insured are easy to name, so the AI is not needed for them. */
function otherPerson(q: PageQuestion): Topic | null {
  const t = plain(whole(q));
  if (/\b(contingent|secondary|backup)\b.*\bbeneficiar/.test(t)) return 'backupBeneficiary';
  if (/\bbeneficiar/.test(t)) return 'beneficiary';
  if (/\bowner\b/.test(t)) return 'owner';
  return /\b(payor|payer)\b/.test(t) ? 'payor' : null;
}

const DAY = 24 * 60 * 60 * 1000;
const whole = (q: PageQuestion) => `${q.section} ${q.label}`;

function withWording(l: LearnedQuestion): LearnedQuestion[] {
  return l.topic === 'health' || l.topic === 'other' || isHealth(l.label) ? [l]
    : [l, { ...l, key: wordingKey(l), section: '', status: 'suggested', confirmedBy: null, byAdmin: false, disputed: null, anyHeading: true }];
}

/** Saves what a person decided, and takes back the hint for other headings if it no longer holds. */
async function decide(l: LearnedQuestion, memory: QuestionMemory) {
  const saved = withWording(l);
  await memory.putQuestions(saved);
  if (saved.length === 1) await memory.removeQuestions([wordingKey(l)]);
}

type Ask = (questions: PageQuestion[]) => Promise<(Reading | null)[]>;

export async function matchQuestions(host: string, questions: PageQuestion[], memory: QuestionMemory, ask: Ask | null): Promise<MatchResult> {
  const health = (q: PageQuestion) => isHealth(q.label);
  // Health questions are only reused on the same site; simple ones are shared across carriers.
  const keyOf = (q: PageQuestion) => questionKey(q, health(q) ? host : null);
  const open = questions.filter((q) => !isBlocked(whole(q)));
  const seen = await memory.getQuestions([...new Set(open.flatMap((q) => (health(q) ? [keyOf(q)] : [keyOf(q), wordingKey(q)])))]);

  const sameQuestion = (meaning: LearnedQuestion['health'], q: PageQuestion) => {
    const key = healthKey(meaning, whole(q));
    return key && meaning ? { healthKey: key, health: meaning } : { healthKey: `text:${keyOf(q)}` };
  };
  const found = new Map<string, Matched>();
  /** AI guesses our own rules have since made needless. They would only fill up the admin's list. */
  const stale: string[] = [];
  const unknown: PageQuestion[] = [];
  const fromMemory = (q: PageQuestion, m: Pick<LearnedQuestion, 'topic' | 'status' | 'health' | 'source'>, source: Matched['source']): Matched => ({
    id: q.id, topic: m.topic, source,
    status: m.topic === 'other' && m.source === 'ai' ? 'unknown' : m.status,
    // Without a reading we can fully trust, only the very same words count as the same question.
    ...(m.topic === 'health' ? sameQuestion(m.health, q) : {}),
  });

  for (const q of questions) {
    if (!open.includes(q)) {
      found.set(q.id, { id: q.id, topic: null, status: 'blocked', source: 'none' });
      continue;
    }
    const saved = seen.get(keyOf(q));
    const elsewhere = isElsewhere(whole(q));
    const usable = (topic: Topic | null | undefined) => (topic && !(isKey(topic) && elsewhere) ? topic : null);
    const reworded = health(q) ? null : usable(seen.get(wordingKey(q))?.topic);
    const common = health(q) ? null : (detailTopic(q) ?? otherPerson(q) ?? usable(topicFromForms(q.label)));
    if (saved?.source === 'ai' && saved.status === 'suggested' && !saved.disputed && !health(q) && (q.rule || (saved.topic === 'other' && common))) stale.push(saved.key);
    if (saved?.status === 'confirmed') found.set(q.id, fromMemory(q, saved, 'memory'));
    else if (q.rule && !health(q)) found.set(q.id, { id: q.id, topic: q.rule, status: 'confirmed', source: 'rule' });
    // Our rules know this wording, so an old guess by the AI does not stand in their way.
    else if (saved?.source === 'ai' && saved.topic === 'other' && common) found.set(q.id, { id: q.id, topic: common, status: 'suggested', source: 'forms' });
    // A health question the AI could not read is tried again another day, not given up on for good.
    else if (saved && !(ask && saved.source === 'ai' && saved.topic === 'health' && !saved.health && Date.now() - Date.parse(saved.updatedAt) > DAY)) found.set(q.id, fromMemory(q, saved, 'memory'));
    else if (reworded) found.set(q.id, { id: q.id, topic: reworded, status: 'suggested', source: 'memory' });
    // "Email" and "ZIP code" can only mean one thing. A yes or no question is worth a look the first time.
    else if (!health(q) && detailTopic(q) && !isYesNo(q.options)) found.set(q.id, { id: q.id, topic: detailTopic(q), status: 'confirmed', source: 'rule' });
    else if (common) found.set(q.id, { id: q.id, topic: common, status: 'suggested', source: 'forms' });
    else unknown.push(q);
  }

  if (stale.length > 0) await memory.removeQuestions(stale);

  let ai: MatchResult['ai'] = ask ? 'on' : 'off';
  let asked = 0;
  if (ask && unknown.length > 0) {
    // The same question can sit on a page twice; pay for it once.
    const distinct = [...new Map(unknown.map((q) => [keyOf(q), q])).values()];
    try {
      const readings = await ask(distinct);
      asked = distinct.length;
      const learned = distinct.flatMap((q, i): LearnedQuestion[] => {
        const r = readings[i];
        if (!r) return [];
        // Code has the last word: a health question stays one, and nobody else's details are ever taken for the client's.
        const topic: Topic = health(q) ? 'health' : isKey(r.topic) && isElsewhere(whole(q)) ? 'other' : r.topic;
        return [{
          key: keyOf(q), host: health(q) ? host : null, label: q.label, section: q.section, topic,
          status: 'suggested', source: 'ai', health: topic === 'health' ? r.health : null, confirmedBy: null, updatedAt: new Date().toISOString(),
        }];
      });
      if (learned.length > 0) await memory.putQuestions(learned.flatMap(withWording));
      const byKey = new Map(learned.map((l) => [l.key, l]));
      for (const q of unknown) {
        const l = byKey.get(keyOf(q));
        if (l) found.set(q.id, fromMemory(q, l, 'ai'));
      }
    } catch (err) {
      ai = err instanceof AiLimitError ? 'limit' : 'failed';
      // Never the questions themselves, and never the raw message, which could quote the request.
      const status = (err as { status?: number }).status;
      console.error(`AI matching failed: ${(err as Error).name}${status ? ` (status ${status})` : ''}`);
    }
  }
  for (const q of unknown) {
    if (found.has(q.id)) continue;
    found.set(q.id, health(q)
      ? { id: q.id, topic: 'health', status: 'suggested', source: 'none', healthKey: `text:${keyOf(q)}` }
      : { id: q.id, topic: null, status: 'unknown', source: 'none' });
  }
  return { matches: questions.map((q) => found.get(q.id)!), ai, asked };
}

/** Saves what an agent says a question means. Two agents who disagree put it back to "ask first" for everyone. */
export async function learnQuestion(uid: string, host: string, q: PageQuestion, topic: Topic, memory: QuestionMemory): Promise<{ status: 'confirmed' | 'suggested' | 'review' }> {
  const scope = isHealth(q.label) ? host : null;
  const key = questionKey(q, scope);
  const before = (await memory.getQuestions([key])).get(key);
  if (before?.byAdmin) {
    // An admin has settled it. An agent who disagrees is heard, but it stays as it is until an admin looks.
    if (before.topic === topic) return { status: 'confirmed' };
    await memory.putQuestions([{ ...before, disputed: topic, updatedAt: new Date().toISOString() }]);
    return { status: 'review' };
  }
  const disputed = before?.status === 'confirmed' && before.topic !== topic && before.confirmedBy !== uid;
  const learned: LearnedQuestion = {
    key, host: scope, label: q.label, section: q.section, topic,
    status: disputed ? 'suggested' : 'confirmed', source: 'agent',
    health: before?.topic === topic ? before.health : null, confirmedBy: disputed ? null : uid, disputed: disputed ? before.topic : null, updatedAt: new Date().toISOString(),
  };
  await decide(learned, memory);
  return { status: learned.status };
}

/** An admin says what a question means. Null when it is no longer in the memory. */
export async function settleQuestion(key: string, raw: unknown, memory: QuestionMemory): Promise<LearnedQuestion | string | null> {
  const { topic, matchHealth } = (raw ?? {}) as Record<string, unknown>;
  const before = (await memory.getQuestions([key])).get(key);
  if (!before) return null;
  if (!isTopic(topic)) return 'Choose what the question asks for.';
  if (isHealth(before.label) && isKey(topic)) return 'A health question cannot be matched to a client detail.';
  const settled: LearnedQuestion = {
    ...before, topic, status: 'confirmed', source: 'agent', confirmedBy: 'admin', byAdmin: true, disputed: null,
    // Without the reading, only the very same words count as the same health question.
    health: topic === 'health' && matchHealth !== false ? before.health : null, updatedAt: new Date().toISOString(),
  };
  await decide(settled, memory);
  return settled;
}

/** Takes a question out of the memory, so it counts as new the next time an agent meets it. */
export async function forgetQuestion(key: string, memory: QuestionMemory): Promise<boolean> {
  const before = (await memory.getQuestions([key])).get(key);
  if (!before) return false;
  await memory.removeQuestions([key, wordingKey(before)]);
  return true;
}
