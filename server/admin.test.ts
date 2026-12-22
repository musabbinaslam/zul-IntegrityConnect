import { describe, expect, it } from 'vitest';
import type { PageQuestion } from '../shared/questions.ts';
import { MemoryLedger, parseControls } from './aiLedger.ts';
import { parseAdmins, requireAdmin, whoIs } from './auth.ts';
import { forgetQuestion, learnQuestion, matchQuestions, settleQuestion } from './questions.ts';
import { MemoryStore } from './store.ts';

const q = (label: string, more: Partial<PageQuestion> = {}): PageQuestion => ({ id: label, label, section: '', kind: 'text', options: [], rule: null, ...more });
const one = async (memory: MemoryStore, question: PageQuestion) => (await matchQuestions('a.com', [question], memory, null)).matches[0];
const listed = async (memory: MemoryStore) => (await memory.listQuestions(100)).filter((x) => !x.anyHeading);

describe('who is an admin', () => {
  const list = parseAdmins(' Boss@Example.com, , two@example.com');
  it('needs a listed email that has been proven', () => {
    expect(whoIs({ email: 'boss@example.com', email_verified: true }, list)).toEqual({ admin: true, unverified: false });
    expect(whoIs({ email: 'boss@example.com', email_verified: false }, list)).toEqual({ admin: false, unverified: true });
    expect(whoIs({ email: 'agent@example.com', email_verified: true }, list)).toEqual({ admin: false, unverified: false });
    expect(whoIs({ email_verified: true }, list).admin).toBe(false);
    expect(whoIs({ email: '', email_verified: true }, parseAdmins(undefined)).admin).toBe(false);
  });
  it('turns everyone else away', () => {
    const seen: number[] = [];
    const res = { status: (n: number) => { seen.push(n); return { json: () => {} }; } };
    let passed = 0;
    const next = () => { passed++; };
    requireAdmin({} as never, res as never, next);
    requireAdmin({ me: { admin: false, unverified: true } } as never, res as never, next);
    expect([seen, passed]).toEqual([[403, 403], 0]);
    requireAdmin({ me: { admin: true, unverified: false } } as never, res as never, next);
    expect(passed).toBe(1);
  });
});

describe('settling a question', () => {
  it('ends a disagreement, and agents can then only object', async () => {
    const memory = new MemoryStore();
    await learnQuestion('agent1', 'a.com', q('Benefit?'), 'coverage', memory);
    await learnQuestion('agent2', 'a.com', q('Benefit?'), 'riders', memory);
    const [row] = await listed(memory);
    expect(row).toMatchObject({ topic: 'riders', disputed: 'coverage', status: 'suggested' });

    await settleQuestion(row.key, { topic: 'coverage' }, memory);
    expect(await one(memory, q('Benefit?'))).toMatchObject({ topic: 'coverage', status: 'confirmed' });
    expect((await learnQuestion('agent2', 'a.com', q('Benefit?'), 'riders', memory)).status).toBe('review');
    expect(await one(memory, q('Benefit?'))).toMatchObject({ topic: 'coverage', status: 'confirmed' });
    expect((await listed(memory))[0]).toMatchObject({ disputed: 'riders', byAdmin: true });
  });

  it('changes or removes the hint kept for other headings too', async () => {
    const memory = new MemoryStore();
    await learnQuestion('agent1', 'a.com', q('How much cover?', { section: 'You' }), 'coverage', memory);
    const elsewhere = q('How much cover?', { section: 'Plan' });
    expect((await one(memory, elsewhere)).topic).toBe('coverage');
    const [row] = await listed(memory);
    await settleQuestion(row.key, { topic: 'riders' }, memory);
    expect((await one(memory, elsewhere)).topic).toBe('riders');
    await settleQuestion(row.key, { topic: 'other' }, memory);
    expect((await one(memory, elsewhere)).topic).toBeNull();
  });

  it('forgets a question completely', async () => {
    const memory = new MemoryStore();
    await learnQuestion('agent1', 'a.com', q('How much cover?', { section: 'You' }), 'coverage', memory);
    const [row] = await listed(memory);
    expect(await forgetQuestion(row.key, memory)).toBe(true);
    expect(await memory.listQuestions(100)).toEqual([]);
    expect(await forgetQuestion(row.key, memory)).toBe(false);
  });

  it('refuses a wrong meaning, and a client detail for a health question', async () => {
    const memory = new MemoryStore();
    await learnQuestion('agent1', 'a.com', q('Ever had cancer?'), 'health', memory);
    const [row] = await listed(memory);
    expect(await settleQuestion(row.key, { topic: 'age' }, memory)).toEqual(expect.any(String));
    expect(await settleQuestion(row.key, { topic: 'nonsense' }, memory)).toEqual(expect.any(String));
    expect(await settleQuestion('missing', { topic: 'health' }, memory)).toBeNull();
  });

  it('stops a health reading from being matched when an admin says it is wrong', async () => {
    const memory = new MemoryStore();
    const health = { conditions: ['stroke'], action: 'treated', period: 'months' as const, months: 24, exceptions: [] };
    const ask = async (list: PageQuestion[]) => list.map(() => ({ topic: 'health' as const, sure: true, health }));
    const [a, b] = [q('Stroke in the past 2 years?'), q('Within 24 months, a stroke?')];
    const before = (await matchQuestions('a.com', [a, b], memory, ask)).matches;
    expect(before[0].healthKey).toBe(before[1].healthKey);
    const row = (await listed(memory)).find((x) => x.label === a.label)!;
    await settleQuestion(row.key, { topic: 'health', matchHealth: false }, memory);
    const after = (await matchQuestions('a.com', [a, b], memory, ask)).matches;
    expect(after[0].healthKey).not.toBe(after[1].healthKey);
  });
});

describe('AI ledger', () => {
  it('adds up by day, newest first', async () => {
    const ledger = new MemoryLedger();
    await ledger.add('2026-12-01', { calls: 1, tokensIn: 10 });
    await ledger.add('2026-12-02', { calls: 1 });
    await ledger.add('2026-12-02', { calls: 1, failed: 1 });
    expect(await ledger.days(1)).toEqual([{ day: '2026-12-02', calls: 2, questions: 0, tokensIn: 0, tokensOut: 0, failed: 1 }]);
  });
  it('checks the controls', () => {
    expect(parseControls({ paused: true, dailyCalls: null })).toEqual({ paused: true, dailyCalls: null });
    expect(parseControls({ paused: false, dailyCalls: 0 })).toEqual({ paused: false, dailyCalls: 0 });
    for (const bad of [null, {}, { paused: 'no', dailyCalls: 1 }, { paused: false, dailyCalls: -1 }, { paused: false, dailyCalls: 1.5 }, { paused: false }]) expect(parseControls(bad)).toEqual(expect.any(String));
  });
});
