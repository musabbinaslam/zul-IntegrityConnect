import { detailAnswer, detailTopic, isAnswer, isYesNo } from '../../shared/details.ts';
import { healthAnswer, isWhen, plainAnswer, readPlain, tickList, whenAnswer } from '../../shared/health.ts';
import { isHealth, plain, TOPICS, isKey, topicLabel, type Matched, type MatchResult, type Topic } from '../../shared/questions.ts';
import type { Handoff } from '../../shared/types.ts';
import type { Answered } from './background.ts';
import type { Capture } from './capture.ts';
import type { FillReport, LEAVE as Leave } from './fill.ts';
import { candidates, has, textValue, type Key } from './match.ts';
import type { Scanned } from './scan.ts';

/** A question on the page: where it is, what we think it means, and what became of it. */
interface Row {
  frame: number;
  host: string;
  q: Scanned;
  m: Matched;
  /** What was put in, as the agent would read it. */
  value?: string;
  /** Why it was put in, or why it was not. */
  why?: string;
  /** Filled on our best reading, so the agent should look at it. */
  check?: boolean;
}
interface Injected {
  __quoteAutofill(client: Handoff, meanings: Record<string, Key | typeof Leave>, check: string[]): Promise<FillReport>;
  __quoteScan(client: Handoff): Scanned[];
  __quotePut(id: string, values: string[], check: boolean, replace?: boolean): Promise<string>;
  __quoteTick(id: string, indexes: number[]): string;
  __quoteClear(id: string): void;
  __quoteAlive(ids: string[]): boolean;
}
/** The review list, kept while the page stays open: clicking on the page closes the popup. */
interface Kept {
  tab: number;
  rows: Row[];
  counts: typeof counts;
  platform: string;
  ai: MatchResult['ai'];
}

const LEAVE: typeof Leave = 'leave'; // written out so the popup does not bundle the page code
const $ = (id: string) => document.getElementById(id)!;
const send = <T>(message: object) => chrome.runtime.sendMessage(message) as Promise<T>;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, string | boolean> = {}, ...children: (Node | string)[]): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  Object.assign(node, props);
  node.append(...children);
  return node;
}

function show(client: Handoff | null) {
  $('empty').hidden = client !== null;
  $('ready').hidden = client === null;
  if (!client) return;
  $('client').textContent = `${client.firstName} ${client.lastName}`.trim() || 'Unnamed client';
  $('plan').textContent = client.plan ? `${client.plan.carrier}, ${client.plan.name}` : '';
}

let tabId = 0;
let client: Handoff;
let answers: Record<string, Answered> = {};
let rows: Row[] = [];
let counts = { memory: 0, rule: 0, ai: 0, fresh: 0 };
let platform: 'ok' | 'missing' | string = 'ok';
let ai: MatchResult['ai'] = 'on';

const target = (frame?: number) => (frame === undefined ? { tabId, allFrames: true } : { tabId, frameIds: [frame] });

/** What we hold for this detail, as the agent would read it. */
function valueOf(key: Key): string {
  if (!has(key, client)) return 'not on this quote';
  if (key === 'coverage') return `$${client.coverage.toLocaleString('en-US')}`;
  if (key === 'tobacco') return client.tobacco ? 'Yes' : 'No';
  if (key === 'product') return client.plan?.name ?? 'none';
  return textValue(key, client, { text: 'inches', type: 'text' }) ?? candidates(key, client)[0] ?? '';
}

/** Reads the questions in every frame that we have not dealt with yet. */
async function scan(): Promise<Omit<Row, 'm'>[]> {
  const results = await chrome.scripting.executeScript({
    target: target(),
    args: [client],
    func: (c) => ({ host: location.hostname, found: (globalThis as unknown as Injected).__quoteScan(c as Handoff) }),
  });
  const known = new Set(rows.map((r) => `${r.frame}:${r.q.id}`));
  return results.flatMap(({ frameId, result }) =>
    (result?.found ?? []).map((q) => ({ frame: frameId, host: result!.host, q })).filter((r) => !known.has(`${r.frame}:${r.q.id}`)));
}

const byRulesOnly = (q: Scanned): Matched =>
  q.rule ? { id: q.id, topic: q.rule, status: 'confirmed', source: 'rule' } : { id: q.id, topic: null, status: 'unknown', source: 'none' };

/** Finds out what new questions mean: memory first, then rules, then the AI. The server does the looking up. */
async function match(found: Omit<Row, 'm'>[]): Promise<Row[]> {
  const done: Row[] = [];
  const open = found.filter((r) => {
    // The choices name the conditions themselves, so nobody has to be asked what the list means.
    // Nor does a question our own rules can read. This way it is answered even when the AI is off or at its limit.
    if (!r.q.blocked && !r.q.manual && r.q.kind === 'choice' && ((isYesNo(r.q.options) && readPlain(r.q.section, r.q.label)) || isWhen(r.q.label, r.q.options) && isHealth(`${r.q.section} ${r.q.label}`))) {
      counts.rule++;
      done.push({ ...r, m: { id: r.q.id, topic: 'health', status: 'confirmed', source: 'rule', healthKey: `text:${r.host}|${plain(`${r.q.section} ${r.q.label}`)}` } });
      return false;
    }
    if (r.q.multi && !r.q.blocked) { counts.rule++; done.push({ ...r, m: { id: r.q.id, topic: 'health', status: 'confirmed', source: 'rule' } }); return false; }
    if (r.q.blocked || r.q.manual) done.push({ ...r, m: { id: r.q.id, topic: null, status: r.q.blocked ? 'blocked' : 'unknown', source: 'none' } });
    return !r.q.blocked && !r.q.manual;
  });
  for (const place of new Set(open.map((r) => `${r.frame} ${r.host}`))) {
    const here = open.filter((r) => `${r.frame} ${r.host}` === place);
    for (let i = 0; i < here.length; i += 50) {
      const part = here.slice(i, i + 50);
      const body = { host: part[0].host, questions: part.map(({ q: { id, label, section, kind, options, rule } }) => ({ id, label, section, kind, options, rule })) };
      const reply = platform === 'ok' ? await send<{ data?: MatchResult; error?: string }>({ type: 'ask', call: 'match', body }) : {};
      if (!reply?.data) {
        if (platform === 'ok') platform = !reply?.error || reply.error === 'no platform tab' ? 'missing' : reply.error;
        done.push(...part.map((r) => ({ ...r, m: byRulesOnly(r.q) })));
        continue;
      }
      // A later look at the page may need no AI; what went wrong earlier is still worth saying.
      if (reply.data.ai !== 'on') ai = reply.data.ai;
      const byId = new Map(reply.data.matches.map((m) => [m.id, m]));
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

async function put(row: Row, values: string[], check: boolean, replace = false): Promise<string> {
  const [{ result }] = await chrome.scripting.executeScript({
    target: target(row.frame),
    args: [row.q.id, values, check, replace],
    func: (id, v, c, r) => (globalThis as unknown as Injected).__quotePut(id as string, v as string[], c as boolean, r as boolean),
  });
  return result ?? 'could not be filled';
}

const canSay = (row: Row) => row.q.kind === 'choice' && isYesNo(row.q.options);
/** Yes or No from the client's history. Says what is missing on our form when that is why it stays open. */
function settledHealth(row: Row): ReturnType<typeof healthAnswer> {
  if (!client.details) { row.why = 'Section 4 of the quote form was not handed over. Open the quote again and click Apply.'; return null; }
  const read = plainAnswer(row.q.section, row.q.label, client.details.health);
  if (read && 'answer' in read) return read;
  if (read?.missing.length) row.why = `Not answered on your form: ${read.missing.join('; ')}.`;
  return row.m.health ? healthAnswer(row.m.health, `${row.q.section} ${row.q.label}`, client.details.health) : null;
}

/** Ticks what the history settles. "None of the above" only when every single choice is a No. */
async function tickRow(row: Row) {
  const history = client.details?.health;
  if (!history) { row.why = 'not filled in on your form'; return; }
  const { tick, unsure, because } = tickList(`${row.q.section} ${row.q.label}`, row.q.options, history);
  const names = unsure.map((u) => short(u, 60)).join('; ');
  if (tick.length === 0) { row.why = `decide these with the client: ${names}`; return; }
  const [{ result }] = await chrome.scripting.executeScript({
    target: target(row.frame), args: [row.q.id, tick], func: (id, on) => (globalThis as unknown as Injected).__quoteTick(id as string, on as number[]),
  });
  if (result !== 'filled') { row.why = result ?? 'could not be filled'; return; }
  Object.assign(row, { value: tick.map((i) => row.q.options[i]).join('; '), check: true, why: [because.join('; '), names && `Not sure about: ${names}`].filter(Boolean).join('. ') || undefined });
}

/** Fills every question we have an answer for. Those whose meaning nobody has confirmed are marked for checking. */
async function apply() {
  // The quote's own details go in together, because some fields unlock others.
  const frames = new Map<number, { meanings: Record<string, Key | typeof Leave>; check: string[] }>();
  for (const { frame, q, m } of rows) {
    const at = frames.get(frame) ?? { meanings: {}, check: [] };
    const known = m.topic && isKey(m.topic) && (m.status === 'confirmed' || m.status === 'suggested');
    at.meanings[q.id] = known ? (m.topic as Key) : LEAVE;
    if (known && m.status === 'suggested') at.check.push(q.id);
    frames.set(frame, at);
  }
  for (const [frame, { meanings, check }] of frames) {
    const [{ result }] = await chrome.scripting.executeScript({
      target: target(frame),
      args: [client, meanings, check],
      func: (c, k, u) => (globalThis as unknown as Injected).__quoteAutofill(c as Handoff, k as Record<string, Key | typeof Leave>, u as string[]),
    });
    for (const row of rows.filter((r) => r.frame === frame && r.value === undefined)) {
      const done = result?.ids.find((x) => x.id === row.q.id);
      if (done) Object.assign(row, { value: done.key === 'tobacco' && done.text ? done.text : valueOf(done.key), why: undefined, check: check.includes(row.q.id) });
      else if (result?.left[row.q.id]) row.why = result.left[row.q.id];
    }
  }
  // Everything else the agent took down on our form.
  for (const row of rows) {
    const { topic, status } = row.m;
    if (row.value !== undefined || !topic || isKey(topic) || row.q.manual || (status !== 'confirmed' && status !== 'suggested')) continue;
    if (row.q.multi) { await tickRow(row); continue; }
    if (topic === 'health' && !canSay(row)) {
      const found = whenAnswer(row.q.section, row.q.label, row.q.options, client.details?.health ?? {});
      if ('why' in found) { row.why = found.why; continue; }
      const outcome = await put(row, [row.q.options[found.index]], true);
      Object.assign(row, outcome === 'filled' ? { value: row.q.options[found.index], why: found.because, check: true } : { why: outcome });
      continue;
    }
    if (topic === 'health') {
      const known = canSay(row) ? settledHealth(row) : null;
      if (!known) continue;
      const outcome = await put(row, [known.answer], true);
      if (outcome === 'filled') Object.assign(row, { value: known.answer, why: known.because, check: true });
      continue;
    }
    const answer = detailAnswer(topic, row.q, client);
    if (!isAnswer(answer)) { row.why = answer.why; continue; }
    const outcome = await put(row, answer.values, status === 'suggested');
    if (outcome === 'filled') Object.assign(row, { value: answer.show, why: undefined, check: status === 'suggested' });
    else row.why = outcome;
  }
}

async function fill() {
  const button = $('fill') as HTMLButtonElement;
  button.disabled = true;
  button.textContent = 'Reading the page…';
  rows = [];
  counts = { memory: 0, rule: 0, ai: 0, fresh: 0 };
  ai = 'on';
  platform = 'ok';
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) throw new Error('no tab');
    tabId = tab.id;
    await chrome.scripting.executeScript({ target: target(), files: ['dist/fill.js'] });
    // Answering some questions makes others appear, so look again a few times.
    for (let round = 0; round < 5; round++) {
      const found = await scan();
      if (found.length === 0) break;
      rows.push(...await match(found));
      await apply();
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
    render();
    await keep();
  } catch {
    $('result').replaceChildren(el('p', { className: 'error', textContent: 'This page cannot be filled. Open the carrier application in a normal tab and try again.' }));
  } finally {
    button.disabled = false;
    button.textContent = 'Fill this page';
  }
}

/** In memory only, and gone with the client. */
const keep = () => send({ type: 'review', review: { tab: tabId, rows, counts, platform, ai } satisfies Kept });

/** Shows the last review again if that page is still open as we left it. */
async function restore(review: Kept | null) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!review || !tab?.id || tab.id !== review.tab || review.rows.length === 0) return;
  try {
    const { frame } = review.rows[0];
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id, frameIds: [frame] },
      args: [review.rows.filter((r) => r.frame === frame).map((r) => r.q.id)],
      func: (ids) => (globalThis as unknown as Partial<Injected>).__quoteAlive?.(ids) ?? false,
    });
    if (!result) return;
    tabId = tab.id;
    ({ rows, counts, platform, ai } = review);
    render();
  } catch {
    // The page has moved on. The agent fills the new one.
  }
}

/** Says what happened when it was not simply remembered. */
async function teach(row: Row, topic: Topic): Promise<{ problem?: string; note?: string }> {
  const { id, label, section, kind, options, rule } = row.q;
  const reply = await send<{ data?: { status: string }; error?: string }>({
    type: 'ask', call: 'learn', body: { host: row.host, question: { id, label, section, kind, options, rule }, topic },
  });
  if (!reply?.data) return { problem: reply?.error === 'no platform tab' || !reply?.error ? 'Filled here, but not remembered: open the platform in another tab.' : reply.error };
  return reply.data.status === 'review' ? { note: 'Used on this page. An admin had settled this one, so your change was sent to them to check.' } : {};
}

const short = (text: string, max = 180) => (text.length > max ? `${text.slice(0, max)}…` : text);
const questionText = (row: Row) => el('p', { className: 'q' }, ...(row.q.section ? [el('span', { className: 'muted', textContent: short(row.q.section, 120) }), el('br')] : []), short(row.q.label));

/** "What is this asking for?" with our best guess already chosen. */
function checkRow(row: Row, guess: Topic | null): HTMLElement {
  const box = el('div', { className: 'row' }, questionText(row));
  const pick = el('select', { ariaLabel: `What "${short(row.q.label, 60)}" asks for` });
  pick.append(el('option', { value: '', textContent: 'What is it asking for?' }));
  const ours = el('optgroup', { label: 'We can fill' });
  const others = el('optgroup', { label: 'You fill it' });
  for (const t of TOPICS) {
    if (t === 'health') continue;
    const answer = isKey(t) ? null : detailAnswer(t, row.q, client);
    const shown = isKey(t) ? valueOf(t) : answer && isAnswer(answer) ? answer.show : '';
    (shown ? ours : others).append(el('option', { value: t, textContent: shown ? `${topicLabel(t)}: ${shown}` : topicLabel(t) }));
  }
  pick.append(ours, others);
  pick.value = guess ?? '';
  const save = el('button', { type: 'button', className: 'small', textContent: 'Confirm', disabled: !pick.value });
  pick.addEventListener('change', () => { save.disabled = !pick.value; });
  save.addEventListener('click', async () => {
    save.disabled = pick.disabled = true;
    const topic = pick.value as Topic;
    const { problem, note } = await teach(row, topic);
    Object.assign(row, { m: { ...row.m, topic, status: 'confirmed' }, value: undefined, why: undefined, check: false });
    await apply();
    await keep();
    const done = row.value !== undefined ? 'Filled and remembered.' : `Remembered. Fill this one by hand${row.why ? `: ${row.why}` : ''}.`;
    box.append(el('p', { className: problem ? 'error' : 'ok', textContent: problem ?? note ?? done }));
  });
  box.append(el('div', { className: 'line' }, pick, save));
  return box;
}

/** Yes and No buttons that mark the page. */
function yesNoButtons(row: Row, suggested: string | undefined, after: (answer: 'Yes' | 'No') => Promise<void> | void): HTMLElement[] {
  const state = el('p', { className: 'ok', role: 'status' });
  const buttons = (['Yes', 'No'] as const).map((answer) => {
    const button = el('button', { type: 'button', className: suggested === answer ? 'small same' : 'small plain', textContent: answer });
    button.addEventListener('click', async () => {
      const outcome = await put(row, [answer], false, true);
      if (outcome === 'filled') {
        Object.assign(row, { value: answer, why: undefined, check: false });
        await after(answer);
        await keep();
      }
      for (const b of buttons) b.className = b === button && outcome === 'filled' ? 'small' : 'small plain';
      state.className = outcome === 'filled' ? 'ok' : 'error';
      state.textContent = outcome === 'filled' ? `Marked ${answer} on the page.` : `Could not select it (${outcome}). Answer it on the page.`;
    });
    return button;
  });
  return [el('div', { className: 'line' }, ...buttons), state];
}

/** A health question we could not settle from the history: the agent answers. */
function healthRow(row: Row): HTMLElement {
  const box = el('div', { className: 'row' }, questionText(row));
  if (row.why) box.append(el('p', { className: 'muted', textContent: row.why }));
  const key = row.m.healthKey;
  const before = key ? answers[key] : undefined;
  if (before) box.append(el('p', { className: 'before' }, el('strong', { textContent: `Answered ${before.answer} before` }), ` on ${before.host || 'another page'}: "${short(before.asked)}"`));
  box.append(...yesNoButtons(row, before?.answer, async (answer) => {
    if (!key) return;
    answers[key] = { answer, asked: `${row.q.section} ${row.q.label}`.trim(), host: row.host };
    await send({ type: 'answered', key, answered: answers[key] });
  }));
  return box;
}

/** The agent's own statement: never filled for them, but we can say what the client told us. */
function ownRow(row: Row): HTMLElement {
  const topic = detailTopic(row.q);
  const answer = topic ? detailAnswer(topic, row.q, client) : null;
  const known = answer && isAnswer(answer) ? answer.show : undefined;
  return el('div', { className: 'row' }, questionText(row),
    ...(known ? [el('p', { className: 'before', textContent: `The client's answer on your form: ${known}` })] : []), ...yesNoButtons(row, known, () => {}));
}

/** One filled answer with a way to put it right. */
function filledRow(row: Row): HTMLElement {
  const what = row.m.topic && row.m.topic !== 'health' ? topicLabel(row.m.topic) : 'Health';
  const box = el('div', { className: 'row' });
  const answer = el('div', { className: 'line' }, el('span', { className: 'grow' }, el('strong', { textContent: row.value ?? '' }), ` ${what}`));
  if (row.check) box.append(questionText(row));
  const change = el('button', { type: 'button', className: 'link', textContent: 'Change', ariaLabel: `Change ${what}` });
  change.addEventListener('click', async () => {
    change.remove();
    if (canSay(row)) return void box.append(...yesNoButtons(row, undefined, () => {}));
    await chrome.scripting.executeScript({ target: target(row.frame), args: [row.q.id], func: (id) => (globalThis as unknown as Injected).__quoteClear(id) });
    if (platform === 'ok' && row.m.topic !== 'health') box.append(el('p', { className: 'muted', textContent: 'Cleared. Type the right answer on the page, or say what it really asks for:' }), checkRow(row, null));
    else box.append(el('p', { className: 'muted', textContent: 'Put the right answer on the page.' }));
  });
  answer.append(change);
  box.append(answer);
  if (row.m.topic === 'health' && row.why) box.append(el('p', { className: 'muted', textContent: `From your form: ${row.why}` }));
  return box;
}

const section = (title: string, note: string, body: Node[], open = true) =>
  el('details', { open }, el('summary', {}, title), ...(note ? [el('p', { className: 'muted', textContent: note })] : []), ...body);
const list = (items: string[]) => el('ul', {}, ...items.map((t) => el('li', { textContent: t })));

function render() {
  const out: Node[] = [];
  const filled = rows.filter((r) => r.value !== undefined);
  const check = filled.filter((r) => r.check);
  const sure = filled.filter((r) => !r.check);
  const rest = rows.filter((r) => r.value === undefined);
  const blocked = rest.filter((r) => r.m.status === 'blocked');
  const own = blocked.filter((r) => canSay(r) && detailTopic(r.q));
  const health = rest.filter((r) => r.m.topic === 'health' && canSay(r));
  const fresh = rest.filter((r) => r.m.status === 'unknown' && !r.q.manual);
  // Anything we know the meaning of but could not fill is named with the reason, so no blank goes unnoticed.
  const left = rest.filter((r) => !blocked.includes(r) && !health.includes(r) && !fresh.includes(r))
    .filter((r) => !r.q.already)
    .map((r) => (r.q.manual ? `Tick yourself: ${short(r.q.label, 90)}` : `${short(r.q.label, 90)}: ${r.why ?? 'left to you'}`));
  const never = [...new Set(blocked.filter((r) => !own.includes(r)).map((r) => short(r.q.label, 70)))];

  if (platform !== 'ok') {
    out.push(el('p', { className: 'error', textContent: platform === 'missing'
      ? 'Keep the quoting platform open and signed in in another tab, then refresh it. Until then only the basic details are filled.'
      : `The platform could not look the questions up (${platform}). Only the basic details were filled.` }));
  }
  if (rows.length === 0) out.push(el('p', { className: 'error', textContent: 'No unanswered questions were found. Make sure the application form is open.' }));

  for (const r of rest.filter((x) => x.q.already)) {
    out.push(el('p', { className: 'error', textContent: `"${short(r.q.label, 60)}" already says ${r.q.already} on the page, but the client wants ${valueOf('coverage')}. Change it there.` }));
  }
  if (check.length > 0) {
    const right = el('button', { type: 'button', className: 'small', textContent: check.length === 1 ? 'It is right' : 'The rest are right' });
    right.addEventListener('click', async () => {
      right.disabled = true;
      let problem: string | undefined;
      for (const row of check.filter((r) => r.value !== undefined && r.check)) {
        // Health answers are the client's own, so approving one teaches nothing about the question.
        if (row.m.topic && row.m.topic !== 'health') problem = (await teach(row, row.m.topic)).problem ?? problem;
        Object.assign(row, { check: false, m: { ...row.m, status: 'confirmed' } });
      }
      await keep();
      render();
      if (problem) $('result').prepend(el('p', { className: 'error', textContent: problem }));
    });
    out.push(section(`Check ${check.length}`, 'Filled from your form, outlined in amber on the page. Change any that is wrong.', [...check.map(filledRow), right]));
  }
  if (health.length > 0) out.push(section(`Health, you answer: ${health.length}`, 'Your health history does not settle these. Read each one to the client.', health.map(healthRow)));
  if (own.length > 0) out.push(section(`Your statement as the agent: ${own.length}`, 'The carrier asks you, not the client, so you choose.', own.map(ownRow)));
  if (left.length > 0) out.push(section(`Not filled: ${left.length}`, left.some((t) => t.endsWith('on your form')) ? 'To fill the missing ones, add them under Edit answers on the platform and click Apply again.' : '', [list(left)]));
  if (fresh.length > 0) out.push(section(`New to us: ${fresh.length}`, 'Fill these on the page. Say what one asks for and it is known next time.', fresh.map((r) => checkRow(r, null))));
  if (sure.length > 0) out.push(section(`Filled ${sure.length}`, 'Look them over before you submit.', sure.map(filledRow), check.length === 0));
  if (never.length > 0) out.push(section(`Never filled: ${never.length}`, 'Always left to you and the client.', [list(never)]));

  if (platform === 'ok' && rows.length > 0) {
    const aiNote = ai === 'off' ? ' AI is off.' : ai === 'failed' ? ' The AI could not be reached.' : ai === 'limit' ? ' The AI has reached its limit for now.' : '';
    out.push(el('p', { className: 'muted', id: 'counts', textContent: `Recognised ${counts.memory} from memory, ${counts.rule} by our rules, ${counts.ai} by AI; ${counts.fresh} new.${aiNote}` }));
  }
  $('result').replaceChildren(...out);
}

// Setup help: copies how this page's fields are named (never what is typed in them), to write an exact map for the carrier.
async function capture() {
  const note = $('captured');
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) throw new Error('no tab');
    const where = { tabId: tab.id, allFrames: true };
    await chrome.scripting.executeScript({ target: where, files: ['dist/capture.js'] });
    const results = await chrome.scripting.executeScript({
      target: where,
      func: () => (globalThis as unknown as { __quoteCapture: () => Capture }).__quoteCapture(),
    });
    const frames = results.map((r) => r.result).filter((r): r is Capture => Boolean(r) && r!.fields.length > 0);
    const count = frames.reduce((n, f) => n + f.fields.length, 0);
    if (count === 0) {
      note.textContent = 'No form fields were found on this page.';
      return;
    }
    await navigator.clipboard.writeText(JSON.stringify(frames, null, 1));
    note.textContent = `Copied ${count} field${count === 1 ? '' : 's'}. Paste it to whoever sets up your carrier maps. It holds field names and choices only, nothing typed into the page.`;
  } catch {
    note.textContent = 'This page cannot be read. Open the carrier form in a normal tab and try again.';
  }
}
$('capture').addEventListener('click', capture);

send<{ client: Handoff | null; answers: Record<string, Answered>; review: Kept | null }>({ type: 'get' }).then((held) => {
  show(held?.client ?? null);
  if (!held?.client) return;
  client = held.client;
  answers = held.answers;
  void restore(held.review);
  $('fill').addEventListener('click', fill);
  $('clear').addEventListener('click', () => send({ type: 'clear' }).then(() => show(null)));
});
