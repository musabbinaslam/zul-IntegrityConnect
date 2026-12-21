import { describe, expect, it } from 'vitest';
import type { ClientData, ClientRecord } from '../shared/types.ts';
import { ago, greeting, summarize } from './dashboard.ts';

const now = new Date(2026, 11, 21, 15, 0);
const iso = (daysAgo: number, hour = 10) => new Date(2026, 11, 21 - daysAgo, hour).toISOString();
const client = (id: string, first: string, over: Partial<ClientRecord>): ClientRecord => ({
  id, data: { firstName: first, lastName: 'Test' } as ClientData, lastQuote: null, intake: null,
  createdAt: iso(10), updatedAt: iso(10), ...over,
});
const quote = (daysAgo: number) => ({ at: iso(daysAgo), eligible: 6, lowestMonthly: 6883, lowestPlan: 'AFLAC Preferred' });
const intake = (daysAgo: number) => ({ formName: 'Intake', at: iso(daysAgo), extra: [] });

describe('summarize', () => {
  const clients = [
    client('q-new', 'Quoted', { lastQuote: quote(1) }),
    client('q-old', 'Older', { lastQuote: quote(9) }),
    client('f-new', 'FormNew', { intake: intake(0) }),
    client('f-old', 'FormOld', { intake: intake(3) }),
    client('f-done', 'FormDone', { intake: intake(5), lastQuote: quote(2) }),
    client('draft', 'Draft', { updatedAt: iso(4) }),
  ];
  const s = summarize(clients, now);

  it('counts each group once', () => {
    expect(s).toMatchObject({ clients: 6, quotedThisWeek: 2, formsWaiting: 2, drafts: 1 });
  });
  it('lists forms waiting first, oldest first, then unfinished intakes', () => {
    expect(s.todos.map((t) => [t.clientId, t.action])).toEqual([
      ['f-old', 'Review and quote'], ['f-new', 'Review and quote'], ['draft', 'Finish intake'],
    ]);
  });
  it('shows the newest activity first and caps the list', () => {
    expect(s.activity).toHaveLength(6);
    expect(s.activity[0]).toMatchObject({ clientId: 'f-new', text: 'FormNew Test sent in "Intake"' });
    expect(s.activity[1].text).toBe('Quoted Test quoted: 6 plans likely eligible, from $68.83 a month');
  });
  it('handles no clients', () => {
    expect(summarize([], now)).toEqual({ clients: 0, quotedThisWeek: 0, formsWaiting: 0, drafts: 0, todos: [], activity: [] });
  });
});

describe('ago and greeting', () => {
  it('speaks in days, then dates', () => {
    expect([ago(iso(0, 1), now), ago(iso(1, 23), now), ago(iso(3), now)]).toEqual(['Today', 'Yesterday', '3 days ago']);
    expect(ago(iso(9), now)).toBe('Dec 12, 2026');
  });
  it('follows the clock', () => {
    expect([8, 13, 20].map((h) => greeting(new Date(2026, 0, 1, h)))).toEqual(['Good morning', 'Good afternoon', 'Good evening']);
  });
});
