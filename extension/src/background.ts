// Holds the client between the platform tab and the carrier tab, and passes questions to the platform tab.
// storage.session lives in memory only and is wiped when the browser closes.
import type { Handoff } from '../../shared/types.ts';
import { clientId, parseHandoff } from './handoff.ts';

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
  /** The popup's last review list. */
  review?: unknown;
}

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

async function handle(message: Record<string, unknown>, tab: number | undefined): Promise<unknown> {
  switch (message?.type) {
    case 'handoff': {
      const client = parseHandoff(message.client);
      // Never leave the previous client in place: the agent would fill the wrong person in.
      if (!client) {
        await chrome.storage.session.remove('handoff');
        return { ok: false };
      }
      const before = await held();
      const same = before && clientId(before.client) === clientId(client);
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
      return { client: stored?.client ?? null, answers: stored?.answers ?? {}, review: stored?.review ?? null };
    }
    case 'review': {
      const stored = await held();
      if (stored) await chrome.storage.session.set({ handoff: { ...stored, review: message.review } });
      return { ok: Boolean(stored) };
    }
    case 'answered': {
      const stored = await held();
      if (stored) await chrome.storage.session.set({ handoff: { ...stored, answers: { ...stored.answers, [message.key as string]: message.answered as Answered } } });
      return { ok: Boolean(stored) };
    }
    case 'ask':
      return askPlatform(message.call as string, message.body);
    case 'clear':
      await chrome.storage.session.remove('handoff');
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
