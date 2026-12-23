// Holds the client between the platform tab and the carrier tab, and passes questions to the platform tab.
// storage.session lives in memory only and is wiped when the browser closes.
import type { Handoff } from '../../shared/types.ts';
import { approve, fillTab, leftToAgent, newReview, rowKey, toCheck, type Injected, type Job, type Review, type Row } from './engine.ts';
import { clientId, parseHandoff } from './handoff.ts';
import type { PanelState } from './panel.ts';

const MAX_AGE_MS = 2 * 60 * 60 * 1000;

/** A health answer the agent gave for this client, kept so the same question elsewhere can be offered it. */
export interface Answered {
  answer: 'Yes' | 'No';
  asked: string;
  host: string;
}
export interface Stored {
  client: Handoff;
  at: number;
  answers: Record<string, Answered>;
}
/** One application being filled page after page. It ends with the site, the tab, the client or the agent's word. */
export interface Going {
  tab: number;
  origin: string;
  host: string;
  /** Pages and changes dealt with by itself, so a page that never settles cannot keep it busy for ever. */
  looks: number;
}
const MAX_LOOKS = 400;

async function held(): Promise<Stored | null> {
  const { handoff } = (await chrome.storage.session.get('handoff')) as { handoff?: Stored };
  if (!handoff) return null;
  if (Date.now() - handoff.at <= MAX_AGE_MS) return handoff;
  await chrome.storage.session.remove('handoff');
  return null;
}

/** Sends a question to the open platform tab, which asks the server with the agent's sign-in. */
async function askPlatform(call: string, body: unknown): Promise<{ data?: unknown; error?: string }> {
  const { platforms = [] } = (await chrome.storage.session.get('platforms')) as { platforms?: number[] };
  for (const tab of platforms) {
    try {
      return await chrome.tabs.sendMessage(tab, { type: 'ask', call, body });
    } catch {
      // That tab was closed or has moved on.
    }
  }
  return { error: 'no platform tab' };
}

const read = async <T>(key: string) => ((await chrome.storage.session.get(key)) as Record<string, T | undefined>)[key];

// One thing at a time: a page is never filled twice at once, and a change made in the popup waits its turn.
let line: Promise<unknown> = Promise.resolve();
const inLine = <T>(work: () => Promise<T>): Promise<T> => {
  const next = line.then(work, work);
  line = next.catch(() => {});
  return next;
};
let job: Job | null = null;
let waiting = false;
let shown = -1;

/** The number on the icon and the note on the page. */
async function display(review: Review, busy = false) {
  const check = toCheck(review).length;
  await chrome.action.setBadgeBackgroundColor({ color: '#c47a00' }).catch(() => {});
  await chrome.action.setBadgeText({ tabId: review.tab, text: busy ? '…' : check ? String(check) : '' }).catch(() => {});
  const problem = review.platform === 'ok' ? undefined : review.platform === 'missing' ? 'Keep the quoting platform open in another tab. Only basic details were filled.' : 'The platform could not look the questions up.';
  const state: PanelState = { check, left: leftToAgent(review).length, passed: review.passed.length, busy, ...(problem ? { problem } : {}) };
  await chrome.scripting.executeScript({
    target: { tabId: review.tab, frameIds: [0] }, args: [state], func: (s) => (globalThis as unknown as Partial<Injected>).__quotePanel?.(s),
  }).catch(() => {});
}

const watching = (tab: number, on: boolean) =>
  chrome.scripting.executeScript({ target: { tabId: tab, allFrames: true }, args: [on], func: (o) => (globalThis as unknown as Partial<Injected>).__quoteWatch?.(o) }).catch(() => {});

async function stop() {
  if (job) job.stopped = true;
  const going = await read<Going>('going');
  if (!going) return;
  await chrome.storage.session.remove('going');
  await watching(going.tab, false);
  await chrome.scripting.executeScript({ target: { tabId: going.tab, frameIds: [0] }, func: () => (globalThis as unknown as Partial<Injected>).__quotePanel?.(null) }).catch(() => {});
  await chrome.action.setBadgeText({ tabId: going.tab, text: '' }).catch(() => {});
}

/** The site the tab is on. Chrome only says while the agent's click still counts for that site. */
async function siteOf(tab: number): Promise<URL | null> {
  try {
    const { url } = await chrome.tabs.get(tab);
    return url ? new URL(url) : null;
  } catch { return null; }
}

/** Looks at the page and fills it. `again` is a click by the agent; otherwise the page changed by itself. */
async function look(tab: number, again: boolean): Promise<Review | null> {
  const stored = await held();
  if (!stored) { await stop(); return null; }
  let going = await read<Going>('going');
  const site = await siteOf(tab);
  if (again) {
    if (going && going.tab !== tab) { await stop(); going = undefined; }
    if (!site) throw new Error('no access');
    if (going?.origin !== site.origin) going = undefined;
  } else if (!going || going.tab !== tab) return null;
  else if (site?.origin !== going.origin || going.looks >= MAX_LOOKS) { await stop(); return null; }

  const before = await read<Review>('review');
  const review = before && going && before.tab === tab ? before : newReview(tab);
  const mine: Job = { client: stored.client, review, ask: askPlatform };
  job = mine;
  // Chrome puts this worker to sleep after half a minute without a call, and the AI can take longer than that.
  const awake = setInterval(() => void chrome.runtime.getPlatformInfo(), 20_000);
  try {
    // The client may have changed, or Stop been pressed, since the first line.
    const now = await held();
    if (mine.stopped || !now || clientId(now.client) !== clientId(stored.client)) return null;
    await chrome.storage.session.set({ going: { tab, origin: site!.origin, host: site!.hostname, looks: (going?.looks ?? 0) + 1 } satisfies Going });
    await watching(tab, false);
    if (!again) await display(review, true);
    await fillTab(mine, again);
  } finally {
    clearInterval(awake);
    if (job === mine) job = null;
  }
  if (mine.stopped) return null;
  await chrome.storage.session.set({ review });
  await display(review);
  await watching(tab, true);
  return review;
}

/** The page moved on or changed. Several signs of the same change lead to one look. */
function changed(tab: number) {
  if (waiting) return;
  waiting = true;
  void inLine(async () => {
    waiting = false;
    try { await look(tab, false); } catch {
      // The page was still loading, or it is now another site.
      const going = await read<Going>('going');
      if (going?.tab === tab && (await siteOf(tab))?.origin !== going.origin) await stop();
    }
  });
}

chrome.tabs.onUpdated.addListener((tab, info) => {
  if (info.status === 'complete') void read<Going>('going').then((going) => { if (going?.tab === tab) changed(tab); });
});
chrome.tabs.onRemoved.addListener((tab) => { void read<Going>('going').then((going) => { if (going?.tab === tab) void stop(); }); });

/** Goes to the next answer to check, or when there is none, to the next question left open. */
async function next(review: Review) {
  const list = toCheck(review).length ? toCheck(review) : leftToAgent(review);
  if (list.length === 0) return;
  shown = (shown + 1) % list.length;
  const row = list[shown];
  await chrome.scripting.executeScript({ target: { tabId: review.tab, frameIds: [row.frame] }, args: [row.q.id], func: (id) => (globalThis as unknown as Injected).__quoteShow(id) });
}

/** What the agent pressed in the note on the page. */
async function fromPage(what: unknown, tab: number | undefined) {
  const going = await read<Going>('going');
  if (!going || tab !== going.tab) return;
  if (what === 'changed') changed(tab);
  else if (what === 'stop') await stop();
  else await inLine(async () => {
    const review = await read<Review>('review');
    if (!review) return;
    if (what === 'next') await next(review);
    if (what === 'right') {
      await approve(askPlatform, review);
      review.run++;
      await chrome.storage.session.set({ review });
      await display(review);
    }
  });
}

async function handle(message: Record<string, unknown>, tab: number | undefined): Promise<unknown> {
  switch (message?.type) {
    case 'handoff': {
      const client = parseHandoff(message.client);
      // Never leave the previous client in place: the agent would fill the wrong person in.
      if (!client) {
        await stop();
        await chrome.storage.session.remove(['handoff', 'review']);
        return { ok: false };
      }
      const before = await held();
      const same = before && clientId(before.client) === clientId(client);
      // The next client's answers must never go into this client's application.
      if (!same) {
        await stop();
        await chrome.storage.session.remove('review');
      }
      await chrome.storage.session.set({ handoff: { client, at: Date.now(), answers: same ? before.answers : {} } satisfies Stored });
      return { ok: true };
    }
    case 'platform': {
      if (tab === undefined) return { ok: false };
      const { platforms = [] } = (await chrome.storage.session.get('platforms')) as { platforms?: number[] };
      const others = platforms.filter((id) => id !== tab);
      await chrome.storage.session.set({ platforms: message.open ? [tab, ...others] : others });
      return { ok: true };
    }
    case 'get': {
      const stored = await held();
      if (!stored) await stop();
      return { client: stored?.client ?? null, answers: stored?.answers ?? {}, review: (stored && (await read<Review>('review'))) ?? null, going: (stored && (await read<Going>('going'))) ?? null };
    }
    case 'fill':
      try {
        return { review: await inLine(() => look(message.tab as number, true)) };
      } catch { return { error: 'This page cannot be filled. Open the carrier application in a normal tab and try again.' }; }
    case 'page':
      await fromPage(message.what, tab);
      return { ok: true };
    case 'stop':
      await stop();
      return { ok: true };
    case 'rows':
      // The popup changed some answers. Only those are taken over, so nothing found meanwhile is lost.
      return inLine(async () => {
        const review = await read<Review>('review');
        if (!review || review.tab !== message.tab) return { ok: false };
        const edited = new Map((message.rows as Row[]).map((r) => [rowKey(r), r]));
        review.rows = review.rows.map((r) => edited.get(rowKey(r)) ?? r);
        await chrome.storage.session.set({ review });
        if (await read<Going>('going')) await display(review);
        return { ok: true };
      });
    case 'answered': {
      const stored = await held();
      if (stored) await chrome.storage.session.set({ handoff: { ...stored, answers: { ...stored.answers, [message.key as string]: message.answered as Answered } } });
      return { ok: Boolean(stored) };
    }
    case 'ask':
      return askPlatform(message.call as string, message.body);
    case 'checked':
      // The agent went back over the answers of earlier pages.
      return inLine(async () => {
        const review = await read<Review>('review');
        if (!review || review.tab !== message.tab) return { ok: false };
        review.passed = [];
        await chrome.storage.session.set({ review });
        if (await read<Going>('going')) await display(review);
        return { ok: true };
      });
    case 'clear':
      await stop();
      await chrome.storage.session.remove(['handoff', 'review']);
      return { ok: true };
    default:
      return { ok: false };
  }
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  // Only our own content script and popup can talk to this worker.
  if (sender.id !== chrome.runtime.id) return;
  handle(message, sender.tab?.id).then(reply, () => reply({ error: 'failed' }));
  return true; // keep the channel open for the async reply
});
