import { detailAnswer, detailTopic, isAnswer } from '../../shared/details.ts';
import { TOPICS, isKey, topicLabel, type Topic } from '../../shared/questions.ts';
import type { Handoff } from '../../shared/types.ts';
import type { Answered, Going } from './background.ts';
import type { Capture } from './capture.ts';
import { approve, apply, canSay, onPage, put as putIn, short, teach, valueOf, type Ask, type Injected, type Review, type Row } from './engine.ts';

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
let review: Review;
let going: Going | null = null;
const ask: Ask = (call, body) => send({ type: 'ask', call, body });
const put = (row: Row, values: string[], check: boolean, replace = false) => putIn(tabId, row, values, check, replace);
const keep = () => send({ type: 'rows', tab: tabId, rows: review.rows });

function buttons() {
  const on = going?.tab === tabId;
  $('fill').textContent = on ? 'Fill this page again' : 'Fill this application';
  $('fill').className = on ? 'small plain' : 'primary';
  $('stop').hidden = !on;
  $('mode').textContent = on
    ? `On for ${going!.host}. Each new page is filled by itself. Check the answers and press Next yourself.`
    : 'One click fills this page and every next page of this application. It never presses Next or Submit.';
  $('mode').className = on ? 'ok' : 'muted';
}

async function fill() {
  const button = $('fill') as HTMLButtonElement;
  button.disabled = true;
  button.textContent = 'Reading the page…';
  const reply = await send<{ review?: Review | null; error?: string }>({ type: 'fill', tab: tabId }).catch(() => ({ error: 'The plugin was restarted. Try again.', review: null }));
  if (reply.review) {
    review = reply.review;
    render();
  } else $('result').replaceChildren(el('p', { className: 'error', textContent: reply.error ?? 'Stopped before this page was finished.' }));
  going = (await send<{ going: Going | null }>({ type: 'get' })).going;
  button.disabled = false;
  buttons();
}

/** Shows the list if that page is still open. */
async function open(found: Review | null) {
  if (!found || found.tab !== tabId || found.rows.length === 0) return;
  try {
    if ((await onPage(found)).size === 0 && going?.tab !== tabId) return;
    review = found;
    render();
  } catch {
    // The page has moved on. The agent fills the new one.
  }
}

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
    const shown = isKey(t) ? valueOf(t, client) : answer && isAnswer(answer) ? answer.show : '';
    (shown ? ours : others).append(el('option', { value: t, textContent: shown ? `${topicLabel(t)}: ${shown}` : topicLabel(t) }));
  }
  pick.append(ours, others);
  pick.value = guess ?? '';
  const save = el('button', { type: 'button', className: 'small', textContent: 'Confirm', disabled: !pick.value });
  pick.addEventListener('change', () => { save.disabled = !pick.value; });
  save.addEventListener('click', async () => {
    save.disabled = pick.disabled = true;
    const topic = pick.value as Topic;
    const { problem, note } = await teach(ask, row, topic);
    Object.assign(row, { m: { ...row.m, topic, status: 'confirmed' }, held: false, value: undefined, why: undefined, check: false });
    await apply({ client, review, ask });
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
    await chrome.scripting.executeScript({ target: { tabId, frameIds: [row.frame] }, args: [row.q.id], func: (id) => (globalThis as unknown as Injected).__quoteClear(id) });
    if (review.platform === 'ok' && row.m.topic !== 'health') box.append(el('p', { className: 'muted', textContent: 'Cleared. Type the right answer on the page, or say what it really asks for:' }), checkRow(row, null));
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
  const { rows, counts, platform, ai, passed } = review;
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
    out.push(el('p', { className: 'error', textContent: `"${short(r.q.label, 60)}" already says ${r.q.already} on the page, but the client wants ${valueOf('coverage', client)}. Change it there.` }));
  }
  if (check.length > 0) {
    const right = el('button', { type: 'button', className: 'small', textContent: check.length === 1 ? 'It is right' : 'The rest are right' });
    right.addEventListener('click', async () => {
      right.disabled = true;
      const problem = await approve(ask, review);
      await keep();
      render();
      if (problem) $('result').prepend(el('p', { className: 'error', textContent: problem }));
    });
    out.push(section(`Check ${check.length}`, 'Filled from your form, outlined in amber on the page. Change any that is wrong.', [...check.map(filledRow), right]));
  }
  if (passed.length > 0) {
    const seen = el('button', { type: 'button', className: 'small plain', textContent: 'I have checked these' });
    seen.addEventListener('click', async () => {
      seen.disabled = true;
      await send({ type: 'checked', tab: tabId });
      review.passed = [];
      render();
    });
    out.push(section(`Not checked on earlier pages: ${passed.length}`, 'You moved on before marking these as right. Go back on the carrier\'s site to change one.', [list(passed.map((p) => `${p.label}: ${p.value}`)), seen]));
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

type Held = { client: Handoff | null; answers: Record<string, Answered>; review: Review | null; going: Going | null };
async function start() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  tabId = tab?.id ?? 0;
  const held = await send<Held>({ type: 'get' });
  show(held?.client ?? null);
  if (!held?.client) return;
  ({ client, answers, going } = held as Held & { client: Handoff });
  buttons();
  await open(held.review);
  $('fill').addEventListener('click', fill);
  $('stop').addEventListener('click', () => send({ type: 'stop' }).then(() => { going = null; buttons(); }));
  $('clear').addEventListener('click', () => send({ type: 'clear' }).then(() => show(null)));
  // The page can change while this is open: show what was filled since.
  chrome.storage.session.onChanged.addListener((changes) => {
    if ('going' in changes) { going = (changes.going.newValue as Going | undefined) ?? null; if (!($('fill') as HTMLButtonElement).disabled) buttons(); }
    const next = changes.review?.newValue as Review | undefined;
    if (next && next.tab === tabId && next.run !== review?.run) { review = next; render(); }
  });
}
void start();
