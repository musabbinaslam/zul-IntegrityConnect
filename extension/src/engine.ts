// Reads a carrier page, looks up what each question means and fills it from the client's saved answers.
// The background worker runs it page after page; the popup uses the same code when the agent changes an answer.
import { detailAnswer, isAnswer, isYesNo } from '../../shared/details.ts';
import { healthAnswer, isWhen, plainAnswer, readPlain, tickList, whenAnswer } from '../../shared/health.ts';
import { isHealth, isKey, plain, type Matched, type MatchResult, type Topic } from '../../shared/questions.ts';
import type { Handoff } from '../../shared/types.ts';
import type { FillReport, LEAVE as Leave } from './fill.ts';
import { candidates, has, textValue, type Key } from './match.ts';
import type { PanelState } from './panel.ts';
import type { Scanned } from './scan.ts';

/** A question on the page: where it is, what we think it means, and what became of it. */
export interface Row {
  frame: number;
  /** The loaded document it was seen in. Question ids start again on every new one. */
  doc: string;
  host: string;
  q: Scanned;
  m: Matched;
  /** What was put in, as the agent would read it. */
  value?: string;
  /** Why it was put in, or why it was not. */
  why?: string;
  /** Filled on our best reading, so the agent should look at it. */
  check?: boolean;
  /** Filled before and empty again, so somebody cleared it. It is not filled a second time by itself. */
  held?: boolean;
}
/** An answer the agent moved on from without saying it was right. */
export interface Passed {
  label: string;
  value: string;
}
/** What the popup shows. In memory only, and gone with the client. */
export interface Review {
  tab: number;
  /** Goes up with every look at the page, so an open popup knows there is something new. */
  run: number;
  rows: Row[];
  passed: Passed[];
  /** Questions already filled, so one the agent empties stays empty. */
  filled: string[];
  counts: { memory: number; rule: number; ai: number; fresh: number };
  platform: 'ok' | 'missing' | string;
  ai: MatchResult['ai'];
}
export const newReview = (tab: number): Review =>
  ({ tab, run: 0, rows: [], passed: [], filled: [], counts: { memory: 0, rule: 0, ai: 0, fresh: 0 }, platform: 'ok', ai: 'on' });

export interface Injected {
  __quoteAutofill(client: Handoff, meanings: Record<string, Key | typeof Leave>, check: string[]): Promise<FillReport>;
  __quoteScan(client: Handoff): Scanned[];
  __quoteDoc: string;
  __quotePut(id: string, values: string[], check: boolean, replace?: boolean): Promise<string>;
  __quoteTick(id: string, indexes: number[]): string;
  __quoteClear(id: string): void;
  __quoteAlive(ids: string[]): string[];
  __quoteShow(id: string): void;
  __quoteCalm(): void;
  __quoteWatch(on: boolean): void;
  __quotePanel(state: PanelState | null): void;
}

export type Ask = (call: 'match' | 'learn', body: unknown) => Promise<{ data?: unknown; error?: string }>;
export interface Job {
  client: Handoff;
  review: Review;
  ask: Ask;
  /** Set when the client changed or the agent pressed Stop halfway through. */
  stopped?: boolean;
}

const LEAVE: typeof Leave = 'leave'; // written out so this does not bundle the page code
export const rowKey = (r: Pick<Row, 'frame' | 'doc' | 'q'>) => `${r.frame}:${r.doc}:${r.q.id}`;
const signature = (r: Pick<Row, 'doc' | 'frame' | 'q'>) => `${r.doc}|${plain(r.q.section)}|${plain(r.q.label)}|${r.q.nth}`;
export const short = (text: string, max = 180) => (text.length > max ? `${text.slice(0, max)}…` : text);
export const canSay = (row: Row) => row.q.kind === 'choice' && isYesNo(row.q.options);

const target = (tabId: number, frame?: number) => (frame === undefined ? { tabId, allFrames: true } : { tabId, frameIds: [frame] });

/** What we hold for this detail, as the agent would read it. */
export function valueOf(key: Key, client: Handoff): string {
  if (!has(key, client)) return 'not on this quote';
  if (key === 'coverage') return `$${client.coverage.toLocaleString('en-US')}`;
  if (key === 'tobacco') return client.tobacco ? 'Yes' : 'No';
  if (key === 'product') return client.plan?.name ?? 'none';
  return textValue(key, client, { text: 'inches', type: 'text' }) ?? candidates(key, client)[0] ?? '';
}

/** The keys of the questions that are still on the page. */
export async function onPage({ tab, rows }: Review): Promise<Set<string>> {
  const results = await chrome.scripting.executeScript({
    target: target(tab), args: [rows.map((r) => r.q.id)],
    func: (ids) => {
      const page = globalThis as unknown as Partial<Injected>;
      return page.__quoteAlive ? { doc: page.__quoteDoc!, ids: page.__quoteAlive(ids) } : null;
    },
  });
  return new Set(results.flatMap(({ frameId, result }) => (result?.ids ?? []).map((id) => `${frameId}:${result!.doc}:${id}`)));
}

/** Reads the questions in every frame that we have not dealt with yet. */
async function scan({ client, review }: Job): Promise<Omit<Row, 'm'>[]> {
  const results = await chrome.scripting.executeScript({
    target: target(review.tab),
    args: [client],
    func: (c) => {
      const page = globalThis as unknown as Injected;
      return { host: location.hostname, doc: page.__quoteDoc, found: page.__quoteScan(c as Handoff) };
    },
  });
  const known = new Set(review.rows.map(rowKey));
  return results.flatMap(({ frameId, result }) =>
    (result?.found ?? []).map((q) => ({ frame: frameId, doc: result!.doc, host: result!.host, q })).filter((r) => !known.has(rowKey(r))));
}

const byRulesOnly = (q: Scanned): Matched =>
  q.rule ? { id: q.id, topic: q.rule, status: 'confirmed', source: 'rule' } : { id: q.id, topic: null, status: 'unknown', source: 'none' };

/** Finds out what new questions mean: memory first, then rules, then the AI. The server does the looking up. */
async function match({ review, ask }: Job, found: Omit<Row, 'm'>[]): Promise<Row[]> {
  const { counts } = review;
  const done: Row[] = [];
  const open = found.filter((r) => {
    // Nor does a question our own rules can read. This way it is answered even when the AI is off or at its limit.
    if (!r.q.blocked && !r.q.manual && r.q.kind === 'choice' && ((isYesNo(r.q.options) && readPlain(r.q.section, r.q.label)) || (isWhen(r.q.label, r.q.options) && isHealth(`${r.q.section} ${r.q.label}`)))) {
      counts.rule++;
      done.push({ ...r, m: { id: r.q.id, topic: 'health', status: 'confirmed', source: 'rule', healthKey: `text:${r.host}|${plain(`${r.q.section} ${r.q.label}`)}` } });
      return false;
    }
    // The choices name the conditions themselves, so nobody has to be asked what the list means.
    if (r.q.multi && !r.q.blocked) { counts.rule++; done.push({ ...r, m: { id: r.q.id, topic: 'health', status: 'confirmed', source: 'rule' } }); return false; }
    if (r.q.blocked || r.q.manual) done.push({ ...r, m: { id: r.q.id, topic: null, status: r.q.blocked ? 'blocked' : 'unknown', source: 'none' } });
    return !r.q.blocked && !r.q.manual;
  });
  for (const place of new Set(open.map((r) => `${r.frame} ${r.host}`))) {
    const here = open.filter((r) => `${r.frame} ${r.host}` === place);
    for (let i = 0; i < here.length; i += 50) {
      const part = here.slice(i, i + 50);
      const body = { host: part[0].host, questions: part.map(({ q: { id, label, section, kind, options, rule } }) => ({ id, label, section, kind, options, rule })) };
      const reply = review.platform === 'ok' ? await ask('match', body) : {};
      const data = reply?.data as MatchResult | undefined;
      if (!data) {
        if (review.platform === 'ok') review.platform = !reply?.error || reply.error === 'no platform tab' ? 'missing' : reply.error;
        done.push(...part.map((r) => ({ ...r, m: byRulesOnly(r.q) })));
        continue;
      }
      // A later look at the page may need no AI; what went wrong earlier is still worth saying.
      if (data.ai !== 'on') review.ai = data.ai;
      const byId = new Map(data.matches.map((m) => [m.id, m]));
      for (const r of part) {
        const m = byId.get(r.q.id) ?? byRulesOnly(r.q);
        if (m.source === 'memory') counts.memory++;
        if (m.source === 'rule' || m.source === 'forms') counts.rule++;
        if (m.source === 'ai') counts.ai++;
        if (m.source === 'none') counts.fresh++;
        done.push({ ...r, m });
      }
    }
  }
  return done;
}

export async function put(tab: number, row: Row, values: string[], check: boolean, replace = false): Promise<string> {
  const [{ result }] = await chrome.scripting.executeScript({
    target: target(tab, row.frame),
    args: [row.doc, row.q.id, values, check, replace],
    func: (doc, id, v, c, r) => {
      const page = globalThis as unknown as Injected;
      return page.__quoteDoc === doc ? page.__quotePut(id as string, v as string[], c as boolean, r as boolean) : 'the page has changed, fill it again';
    },
  });
  return result ?? 'could not be filled';
}

/** Yes or No from the client's history. Says what is missing on our form when that is why it stays open. */
function settledHealth(client: Handoff, row: Row): ReturnType<typeof healthAnswer> {
  if (!client.details) { row.why = 'Section 4 of the quote form was not handed over. Open the quote again and click Apply.'; return null; }
  const read = plainAnswer(row.q.section, row.q.label, client.details.health);
  if (read && 'answer' in read) return read;
  if (read?.missing.length) row.why = `Not answered on your form: ${read.missing.join('; ')}.`;
  return row.m.health ? healthAnswer(row.m.health, `${row.q.section} ${row.q.label}`, client.details.health) : null;
}

/** Ticks what the history settles. "None of the above" only when every single choice is a No. */
async function tickRow({ client, review }: Job, row: Row) {
  const history = client.details?.health;
  if (!history) { row.why = 'not filled in on your form'; return; }
  const { tick, unsure, because } = tickList(`${row.q.section} ${row.q.label}`, row.q.options, history);
  const names = unsure.map((u) => short(u, 60)).join('; ');
  if (tick.length === 0) { row.why = `decide these with the client: ${names}`; return; }
  const [{ result }] = await chrome.scripting.executeScript({
    target: target(review.tab, row.frame), args: [row.q.id, tick], func: (id, on) => (globalThis as unknown as Injected).__quoteTick(id as string, on as number[]),
  });
  if (result !== 'filled') { row.why = result ?? 'could not be filled'; return; }
  Object.assign(row, { value: tick.map((i) => row.q.options[i]).join('; '), check: true, why: [because.join('; '), names && `Not sure about: ${names}`].filter(Boolean).join('. ') || undefined });
}

/** Fills every question we have an answer for. Those whose meaning nobody has confirmed are marked for checking. */
export async function apply(job: Job) {
  const { client, review } = job;
  const { rows, tab } = review;
  // The quote's own details go in together, because some fields unlock others.
  const frames = new Map<number, { meanings: Record<string, Key | typeof Leave>; check: string[] }>();
  for (const { frame, q, m, value, held } of rows) {
    const at = frames.get(frame) ?? { meanings: {}, check: [] };
    // What is already filled is left alone: if it is empty now, the agent emptied it.
    const known = value === undefined && !held && m.topic && isKey(m.topic) && (m.status === 'confirmed' || m.status === 'suggested');
    at.meanings[q.id] = known ? (m.topic as Key) : LEAVE;
    if (known && m.status === 'suggested') at.check.push(q.id);
    frames.set(frame, at);
  }
  for (const [frame, { meanings, check }] of frames) {
    if (job.stopped) return;
    const [{ result }] = await chrome.scripting.executeScript({
      target: target(tab, frame),
      args: [client, meanings, check],
      func: (c, k, u) => (globalThis as unknown as Injected).__quoteAutofill(c as Handoff, k as Record<string, Key | typeof Leave>, u as string[]),
    });
    for (const row of rows.filter((r) => r.frame === frame && r.value === undefined && !r.held)) {
      const done = result?.ids.find((x) => x.id === row.q.id);
      if (done) Object.assign(row, { value: done.key === 'tobacco' && done.text ? done.text : valueOf(done.key, client), why: undefined, check: check.includes(row.q.id) });
      else if (result?.left[row.q.id]) row.why = result.left[row.q.id];
    }
  }
  // Everything else the agent took down on our form.
  for (const row of rows) {
    if (job.stopped) return;
    const { topic, status } = row.m;
    if (row.value !== undefined || row.held || !topic || isKey(topic) || row.q.manual || (status !== 'confirmed' && status !== 'suggested')) continue;
    if (row.q.multi) { await tickRow(job, row); continue; }
    if (topic === 'health' && !canSay(row)) {
      const found = whenAnswer(row.q.section, row.q.label, row.q.options, client.details?.health ?? {});
      if ('why' in found) { row.why = found.why; continue; }
      const outcome = await put(tab, row, [row.q.options[found.index]], true);
      Object.assign(row, outcome === 'filled' ? { value: row.q.options[found.index], why: found.because, check: true } : { why: outcome });
      continue;
    }
    if (topic === 'health') {
      const known = canSay(row) ? settledHealth(client, row) : null;
      if (!known) continue;
      const outcome = await put(tab, row, [known.answer], true);
      if (outcome === 'filled') Object.assign(row, { value: known.answer, why: known.because, check: true });
      continue;
    }
    const answer = detailAnswer(topic, row.q, client);
    if (!isAnswer(answer)) { row.why = answer.why; continue; }
    const outcome = await put(tab, row, answer.values, status === 'suggested');
    if (outcome === 'filled') Object.assign(row, { value: answer.show, why: undefined, check: status === 'suggested' });
    else row.why = outcome;
  }
}

/** Takes the answers of pages the agent has left off the list, and remembers those nobody checked. */
export function leaveBehind(review: Review, here: Set<string>) {
  const gone = review.rows.filter((r) => !here.has(rowKey(r)));
  review.rows = review.rows.filter((r) => here.has(rowKey(r)));
  review.passed = [...review.passed, ...gone.filter((r) => r.check && r.value !== undefined).map((r) => ({ label: short(r.q.label, 90), value: r.value! }))].slice(-60);
  review.filled = [...new Set([...review.filled, ...gone.filter((r) => r.value !== undefined).map(signature)])].slice(-600);
}

/** One look at the page. `again` starts this page over, because the agent asked for it. */
export async function fillTab(job: Job, again: boolean) {
  const { review } = job;
  await chrome.scripting.executeScript({ target: target(review.tab), files: ['dist/fill.js'] });
  leaveBehind(review, await onPage(review));
  if (again) Object.assign(review, { rows: [], filled: [], counts: { memory: 0, rule: 0, ai: 0, fresh: 0 } });
  Object.assign(review, { platform: 'ok', ai: 'on', run: review.run + 1 });
  const before = new Set(review.filled);
  // Answering some questions makes others appear, so look again a few times.
  for (let round = 0; round < 5 && !job.stopped; round++) {
    const found = await scan(job);
    if (found.length === 0) break;
    review.rows.push(...(await match(job, found)).map((r) => (before.has(signature(r)) ? { ...r, held: true, why: 'filled before and empty now, so it is left to you' } : r)));
    if (job.stopped) break;
    await apply(job);
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
}

/** Says what happened when it was not simply remembered. */
export async function teach(ask: Ask, row: Row, topic: Topic): Promise<{ problem?: string; note?: string }> {
  const { id, label, section, kind, options, rule } = row.q;
  const reply = await ask('learn', { host: row.host, question: { id, label, section, kind, options, rule }, topic });
  if (!reply?.data) return { problem: reply?.error === 'no platform tab' || !reply?.error ? 'Filled here, but not remembered: open the platform in another tab.' : reply.error };
  return (reply.data as { status: string }).status === 'review' ? { note: 'Used on this page. An admin had settled this one, so your change was sent to them to check.' } : {};
}

export const toCheck = (review: Review) => review.rows.filter((r) => r.value !== undefined && r.check);

/** The agent says everything still marked is right. */
export async function approve(ask: Ask, review: Review): Promise<string | undefined> {
  let problem: string | undefined;
  for (const row of toCheck(review)) {
    // Health answers are the client's own, so approving one teaches nothing about the question.
    if (row.m.topic && row.m.topic !== 'health') problem = (await teach(ask, row, row.m.topic)).problem ?? problem;
    Object.assign(row, { check: false, m: { ...row.m, status: 'confirmed' } });
  }
  await chrome.scripting.executeScript({ target: target(review.tab), func: () => (globalThis as unknown as Partial<Injected>).__quoteCalm?.() }).catch(() => {});
  return problem;
}

/** Questions on this page that wait for the agent. */
export const leftToAgent = (review: Review) => review.rows.filter((r) => r.value === undefined);
