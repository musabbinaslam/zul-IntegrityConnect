import { TOPICS, isKey, topicLabel, type Matched, type MatchResult, type Topic } from '../../shared/questions.ts';
import type { Handoff } from '../../shared/types.ts';
import type { Answered } from './background.ts';
import type { Capture } from './capture.ts';
import type { FillReport, LEAVE as Leave } from './fill.ts';
import { KEY_LABEL, candidates, has, textValue, type Key } from './match.ts';
import type { Scanned } from './scan.ts';

/** A question on the page, with where it is and what we think it means. */
interface Row {
  frame: number;
  host: string;
  q: Scanned;
  m: Matched;
}
interface Injected {
  __quoteAutofill(client: Handoff, meanings: Record<string, Key | typeof Leave>): Promise<FillReport>;
  __quoteScan(client: Handoff): Scanned[];
  __quoteAnswer(id: string, answer: 'Yes' | 'No'): boolean;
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
let report: FillReport = { filled: [], skipped: [], ids: [], left: {} };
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
        if (m.source === 'rule') counts.rule++;
        if (m.source === 'ai') counts.ai++;
        if (m.source === 'none' || m.source === 'forms') counts.fresh++;
        done.push({ ...r, m });
      }
    }
  }
  return done;
}

/** Fills what is confirmed. Everything else that was read is left alone, so every fill carries all we know about the page. */
async function apply() {
  const frames = new Map<number, Record<string, Key | typeof Leave>>();
  for (const { frame, q, m } of rows) {
    const meanings = frames.get(frame) ?? {};
    meanings[q.id] = m.status === 'confirmed' && m.topic && isKey(m.topic) ? m.topic : LEAVE;
    frames.set(frame, meanings);
  }
  for (const [frame, meanings] of frames) {
    const [{ result }] = await chrome.scripting.executeScript({
      target: target(frame),
      args: [client, meanings],
      func: (c, k) => (globalThis as unknown as Injected).__quoteAutofill(c as Handoff, k as Record<string, Key | typeof Leave>),
    });
    if (!result) continue;
    report.filled.push(...result.filled.filter((x) => !report.filled.includes(x)));
    for (const [id, why] of Object.entries(result.left)) report.left[`${frame}:${id}`] = why;
    report.ids.push(...result.ids.map((x) => ({ ...x, id: `${frame}:${x.id}` })));
  }
}

async function fill() {
  const button = $('fill') as HTMLButtonElement;
  button.disabled = true;
  button.textContent = 'Reading the page…';
  rows = [];
  report = { filled: [], skipped: [], ids: [], left: {} };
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
      const matched = await match(found);
      rows.push(...matched);
      await apply();
    }
    render();
  } catch {
    $('result').replaceChildren(el('p', { className: 'error', textContent: 'This page cannot be filled. Open the carrier application in a normal tab and try again.' }));
  } finally {
    button.disabled = false;
    button.textContent = 'Fill this page';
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
    (isKey(t) ? ours : others).append(el('option', { value: t, textContent: isKey(t) ? `${topicLabel(t)}: ${valueOf(t)}` : topicLabel(t) }));
  }
  pick.append(ours, others);
  pick.value = guess ?? '';
  const save = el('button', { type: 'button', className: 'small', textContent: 'Confirm', disabled: !pick.value });
  pick.addEventListener('change', () => { save.disabled = !pick.value; });
  save.addEventListener('click', async () => {
    save.disabled = pick.disabled = true;
    const topic = pick.value as Topic;
    const { problem, note } = await teach(row, topic);
    row.m = { ...row.m, topic, status: 'confirmed' };
    const before = report.ids.length;
    if (isKey(topic)) await apply();
    const done = !isKey(topic) ? 'Remembered. You fill this one.' : report.ids.length > before ? 'Filled and remembered.' : 'Remembered. Fill this one by hand: the field is not empty or the choices do not fit.';
    box.append(el('p', { className: problem ? 'error' : 'ok', textContent: problem ?? note ?? done }));
  });
  box.append(el('div', { className: 'line' }, pick, save));
  return box;
}

/** Health questions: the agent always answers, even when the same question was answered before. */
function healthRow(row: Row): HTMLElement {
  const box = el('div', { className: 'row' }, questionText(row));
  const key = row.m.healthKey;
  const before = key ? answers[key] : undefined;
  if (before) box.append(el('p', { className: 'before' }, el('strong', { textContent: `Answered ${before.answer} before` }), ` on ${before.host || 'another page'}: "${short(before.asked)}"`));
  const state = el('p', { className: 'ok' });
  const choose = (answer: 'Yes' | 'No') => {
    const button = el('button', { type: 'button', className: before?.answer === answer ? 'small same' : 'small plain', textContent: answer });
    button.addEventListener('click', async () => {
      const [{ result }] = await chrome.scripting.executeScript({
        target: target(row.frame),
        args: [row.q.id, answer],
        func: (id, a) => (globalThis as unknown as Injected).__quoteAnswer(id, a as 'Yes' | 'No'),
      });
      if (result && key) {
        answers[key] = { answer, asked: `${row.q.section} ${row.q.label}`.trim(), host: row.host };
        await send({ type: 'answered', key, answered: answers[key] });
      }
      state.className = result ? 'ok' : 'error';
      state.textContent = result ? `Marked ${answer} on the page.` : 'Could not select it. Answer it on the page.';
    });
    return button;
  };
  box.append(el('div', { className: 'line' }, choose('Yes'), choose('No')), state);
  return box;
}

const section = (title: string, note: string, body: Node[]) =>
  el('details', { open: true }, el('summary', {}, title), ...(note ? [el('p', { className: 'muted', textContent: note })] : []), ...body);
const list = (items: string[]) => el('ul', {}, ...items.map((t) => el('li', { textContent: t })));

function render() {
  const out: Node[] = [];
  const at = new Map(rows.map((r) => [`${r.frame}:${r.q.id}`, r]));
  const canAnswer = (r: Row) => r.q.kind === 'choice' && r.q.options.some((o) => /^y(es)?$/i.test(o)) && r.q.options.some((o) => /^no?$/i.test(o));

  const health = rows.filter((r) => r.m.topic === 'health' && canAnswer(r));
  const check = rows.filter((r) => r.m.status === 'suggested' && r.m.topic && isKey(r.m.topic));
  const fresh = rows.filter((r) => r.m.status === 'unknown' && !r.q.manual);
  const yours = [...new Set(rows.filter((r) => r.m.topic && !isKey(r.m.topic) && !health.includes(r) && !fresh.includes(r)).map((r) => `${topicLabel(r.m.topic!)}: ${short(r.q.label, 70)}`))];
  yours.push(...rows.filter((r) => r.q.manual && !r.q.blocked).map((r) => `Tick yourself: ${short(r.q.label, 70)}`));
  const never = [...new Set(rows.filter((r) => r.m.status === 'blocked').map((r) => short(r.q.label, 70)))];

  if (platform !== 'ok') {
    out.push(el('p', { className: 'error', textContent: platform === 'missing'
      ? 'Keep the quoting platform open and signed in in another tab, then refresh it. Until then only the basic details are filled.'
      : `The platform could not look the questions up (${platform}). Only the basic details were filled.` }));
  }
  if (rows.length === 0) out.push(el('p', { className: 'error', textContent: 'No unanswered questions were found. Make sure the application form is open.' }));

  if (report.ids.length > 0) {
    out.push(section(`Filled ${report.ids.length}`, 'Check every field before you submit.', report.ids.map(({ id, key }) => {
      const line = el('div', { className: 'line' }, el('span', { className: 'grow', textContent: `${KEY_LABEL[key]}: ${valueOf(key)}` }));
      const row = at.get(id);
      if (row && platform === 'ok') {
        const wrong = el('button', { type: 'button', className: 'link', textContent: 'Wrong?', ariaLabel: `${KEY_LABEL[key]} is wrong` });
        wrong.addEventListener('click', () => {
          wrong.remove();
          line.after(el('p', { className: 'muted', textContent: 'Clear it on the page, then say what it really asks for:' }), checkRow(row, null));
        });
        line.append(wrong);
      }
      return line;
    })));
  }
  if (check.length > 0) out.push(section(`Confirm ${check.length}`, 'New wording. Confirm once and every agent has it from then on.', check.map((r) => checkRow(r, r.m.topic))));
  if (health.length > 0) out.push(section(`Health, you answer: ${health.length}`, 'Read each one to the client. An earlier answer is offered only when the condition, time period and exceptions are the same.', health.map(healthRow)));
  if (fresh.length > 0) out.push(section(`New to us: ${fresh.length}`, 'Fill these on the page. Say what one asks for and it is known next time.', fresh.map((r) => checkRow(r, null))));
  // Anything we know the meaning of but could not fill is named with the reason, so no blank goes unnoticed.
  const filledIds = new Set(report.ids.map((x) => x.id));
  const missed = rows
    .filter((r) => r.m.status === 'confirmed' && r.m.topic && isKey(r.m.topic) && !filledIds.has(`${r.frame}:${r.q.id}`))
    .map((r) => `${short(r.q.label, 90)}: ${report.left[`${r.frame}:${r.q.id}`] ?? 'could not be filled'}`);
  const left = [...missed, ...yours];
  if (left.length > 0) out.push(section(`You fill: ${left.length}`, '', [list(left)]));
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

send<{ client: Handoff | null; answers: Record<string, Answered> }>({ type: 'get' }).then((held) => {
  show(held?.client ?? null);
  if (!held?.client) return;
  client = held.client;
  answers = held.answers;
  $('fill').addEventListener('click', fill);
  $('clear').addEventListener('click', () => send({ type: 'clear' }).then(() => show(null)));
});
