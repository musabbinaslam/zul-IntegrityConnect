// Holds the client between the platform tab and the carrier tab.
// storage.session lives in memory only and is wiped when the browser closes.
import type { Handoff } from '../../shared/types.ts';

const MAX_AGE_MS = 2 * 60 * 60 * 1000;

export interface Stored {
  client: Handoff;
  at: number;
}

const isText = (v: unknown, max: number) => typeof v === 'string' && v.length <= max;

function parse(raw: unknown): Handoff | null {
  if (!raw || typeof raw !== 'object') return null;
  const c = raw as Record<string, unknown>;
  const plan = c.plan as Record<string, unknown> | null;
  const ok =
    isText(c.firstName, 80) && isText(c.lastName, 80) &&
    typeof c.dob === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(c.dob) &&
    typeof c.state === 'string' && /^[A-Z]{2}$/.test(c.state) &&
    (c.sex === 'M' || c.sex === 'F') && typeof c.tobacco === 'boolean' &&
    Number.isFinite(c.heightIn) && Number.isFinite(c.weightLb) && Number.isFinite(c.coverage) &&
    (plan === null || (typeof plan === 'object' && isText(plan.carrier, 200) && isText(plan.name, 200)));
  if (!ok) return null;
  return {
    firstName: c.firstName as string, lastName: c.lastName as string, dob: c.dob as string, state: c.state as string,
    sex: c.sex as 'M' | 'F', tobacco: c.tobacco as boolean, heightIn: c.heightIn as number,
    weightLb: c.weightLb as number, coverage: c.coverage as number,
    plan: plan ? { carrier: plan.carrier as string, name: plan.name as string } : null,
  };
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  // Only our own content script and popup can talk to this worker.
  if (sender.id !== chrome.runtime.id) return;
  (async () => {
    if (message?.type === 'handoff') {
      const client = parse(message.client);
      if (!client) return reply({ ok: false });
      await chrome.storage.session.set({ handoff: { client, at: Date.now() } satisfies Stored });
      return reply({ ok: true });
    }
    if (message?.type === 'get') {
      const { handoff } = (await chrome.storage.session.get('handoff')) as { handoff?: Stored };
      if (handoff && Date.now() - handoff.at > MAX_AGE_MS) {
        await chrome.storage.session.remove('handoff');
        return reply({ client: null });
      }
      return reply({ client: handoff?.client ?? null });
    }
    if (message?.type === 'clear') {
      await chrome.storage.session.remove('handoff');
      return reply({ ok: true });
    }
  })();
  return true; // keep the channel open for the async reply
});
