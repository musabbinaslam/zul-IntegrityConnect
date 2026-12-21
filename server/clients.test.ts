import { describe, expect, it } from 'vitest';
import { parseClientBody } from './clients.ts';
import { MemoryStore } from './store.ts';
import type { ClientBody } from '../shared/types.ts';

const body: ClientBody = {
  data: {
    firstName: ' Robert ', lastName: 'Miles', dob: '1965-08-15', state: 'TX', sex: 'M', tobacco: 'no',
    coverage: '15000', feet: '5', inches: '10', weight: '190',
    conditions: [{ categoryId: 308, name: 'Diabetes', answers: { '700': '2026-11-01', '710': 'false' } }],
  },
  lastQuote: { at: '2026-12-21T16:00:00.000Z', eligible: 6, lowestMonthly: 6883, lowestPlan: 'AFLAC Preferred' },
};

describe('parseClientBody', () => {
  it('accepts a full client, trims names and drops unknown fields', () => {
    const parsed = parseClientBody({ ...body, data: { ...body.data, isAdmin: true }, extra: 1 });
    expect(parsed).toEqual({ ...body, data: { ...body.data, firstName: 'Robert' } });
  });
  it('accepts a half-filled client with no quote', () => {
    const data = { ...body.data, dob: '', state: '', sex: '', tobacco: '', feet: '', inches: '', weight: '', conditions: [] };
    expect(parseClientBody({ data })).toMatchObject({ lastQuote: null });
  });
  it('needs a name', () =>
    expect(parseClientBody({ data: { ...body.data, firstName: ' ', lastName: '' } })).toMatch(/name/));
  it.each([
    ['a long name', { firstName: 'x'.repeat(81) }],
    ['a bad sex value', { sex: 'X' }],
    ['a non-text field', { weight: 190 }],
    ['an answer that is not text', { conditions: [{ categoryId: 1, name: 'A', answers: { '1': { $ne: 1 } } }] }],
    ['an answer key that is not a question id', { conditions: [{ categoryId: 1, name: 'A', answers: { __proto__x: 'a' } }] }],
  ])('rejects %s', (_label, patch) => {
    expect(typeof parseClientBody({ data: { ...body.data, ...patch } })).toBe('string');
  });
  it('rejects a malformed quote summary', () =>
    expect(parseClientBody({ ...body, lastQuote: { ...body.lastQuote, eligible: -1 } })).toMatch(/quote/));
});

describe('MemoryStore', () => {
  it('keeps each agent to their own clients', async () => {
    const store = new MemoryStore();
    const mine = await store.create('agent-a', body);
    expect(await store.list('agent-a')).toHaveLength(1);
    expect(await store.list('agent-b')).toEqual([]);
    expect(await store.get('agent-b', mine.id)).toBeNull();
    expect(await store.update('agent-b', mine.id, body)).toBeNull();
    expect(await store.remove('agent-b', mine.id)).toBe(false);
    expect(await store.get('agent-a', mine.id)).toEqual(mine);
  });
  it('updates in place and keeps the creation time', async () => {
    const store = new MemoryStore();
    const first = await store.create('a', { ...body, lastQuote: null });
    const second = await store.update('a', first.id, body);
    expect(second).toMatchObject({ id: first.id, createdAt: first.createdAt, lastQuote: body.lastQuote });
  });
});
