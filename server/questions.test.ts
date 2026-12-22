import { describe, expect, it, vi } from 'vitest';
import type { PageQuestion } from '../shared/questions.ts';
import { AiLimitError, type Reading } from './ai.ts';
import { learnQuestion, matchQuestions, parseLearnBody, parseMatchBody, questionKey } from './questions.ts';
import { MemoryStore } from './store.ts';

const q = (label: string, more: Partial<PageQuestion> = {}): PageQuestion => ({ id: label, label, section: '', kind: 'text', options: [], rule: null, ...more });
const says = (...readings: (Reading | null)[]) => vi.fn(async (_: PageQuestion[]) => readings);
const read = (topic: Reading['topic'], health: Reading['health'] = null): Reading => ({ topic, sure: true, health });
const one = async (...args: Parameters<typeof matchQuestions>) => (await matchQuestions(...args)).matches[0];

describe('matchQuestions', () => {
  it('uses our rules without the AI', async () => {
    const ask = says();
    expect(await one('a.com', [q('Desired coverage', { rule: 'coverage' })], new MemoryStore(), ask)).toMatchObject({ topic: 'coverage', status: 'confirmed', source: 'rule' });
    expect(ask).not.toHaveBeenCalled();
  });

  it('asks the AI once, then remembers, then fills without asking once confirmed, on every carrier', async () => {
    const memory = new MemoryStore();
    const ask = says(read('coverage'));
    const odd = q('How much protection would you like?');
    expect(await one('a.com', [odd], memory, ask)).toMatchObject({ topic: 'coverage', status: 'suggested', source: 'ai' });
    expect(await one('a.com', [odd], memory, ask)).toMatchObject({ topic: 'coverage', status: 'suggested', source: 'memory' });
    await learnQuestion('agent1', 'a.com', odd, 'coverage', memory);
    expect(await one('b.com', [odd], memory, ask)).toMatchObject({ topic: 'coverage', status: 'confirmed', source: 'memory' });
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it('offers a confirmed question under a different heading without the AI, but asks first', async () => {
    const memory = new MemoryStore();
    const ask = says();
    await learnQuestion('agent1', 'a.com', q('How much protection?', { section: 'About you' }), 'coverage', memory);
    expect(await one('b.com', [q('How much protection?', { section: 'Plan' })], memory, ask)).toMatchObject({ topic: 'coverage', status: 'suggested', source: 'memory' });
    expect((await one('b.com', [q('How much protection?', { section: 'Existing insurance' })], memory, null)).topic).not.toBe('coverage');
    expect(ask).not.toHaveBeenCalled();
  });

  it('names other people\'s details without the AI', async () => {
    const ask = says();
    const { matches } = await matchQuestions('a.com', [q('First name', { id: '1', section: 'Primary beneficiary' }), q('First name', { id: '2', section: 'Contingent beneficiary' }), q('State', { id: '3', section: 'Owner' })], new MemoryStore(), ask);
    expect(matches.map((m) => m.topic)).toEqual(['beneficiary', 'backupBeneficiary', 'owner']);
    expect(ask).not.toHaveBeenCalled();
  });

  it('sends only the changed question back when a page changes', async () => {
    const memory = new MemoryStore();
    await matchQuestions('a.com', [q('One?'), q('Two?')], memory, says(read('riders'), read('owner')));
    const ask = says(read('payor'));
    await matchQuestions('a.com', [q('One?'), q('Two, reworded?')], memory, ask);
    expect(ask.mock.calls[0][0].map((x) => x.label)).toEqual(['Two, reworded?']);
  });

  it('never sends blocked questions, even with an answer in memory', async () => {
    const ask = says();
    const { matches } = await matchQuestions('a.com', [q('Social Security number'), q('Signature'), q('Name', { section: 'Producer statement' })], new MemoryStore(), ask);
    expect(matches.every((m) => m.status === 'blocked')).toBe(true);
    expect(ask).not.toHaveBeenCalled();
  });

  it('knows common wordings from the application forms, but asks first', async () => {
    expect(await one('a.com', [q('Coverage')], new MemoryStore(), null)).toMatchObject({ topic: 'coverage', status: 'suggested', source: 'forms' });
  });

  it('does not let the AI put the client into someone else\'s section', async () => {
    const m = await one('a.com', [q('Their full details', { section: 'Existing policy' })], new MemoryStore(), says(read('fullName')));
    expect(m).toMatchObject({ topic: 'other', status: 'unknown' });
  });

  it('gives two wordings of one health question the same key, and a different period another', async () => {
    const health = (months: number) => ({ conditions: ['stroke'], action: 'diagnosed or treated', period: 'months' as const, months, exceptions: [] });
    const { matches } = await matchQuestions('a.com', [q('Stroke?', { section: 'In the past 2 years, have you had:' }), q('Had a stroke within 24 months?'), q('Had a stroke within 5 years?')],
      new MemoryStore(), says(read('health', health(24)), read('health', health(24)), read('health', health(60))));
    expect(matches[0].healthKey).toBe(matches[1].healthKey);
    expect(matches[2].healthKey).not.toBe(matches[0].healthKey);
  });

  it('without the AI, only the very same health wording counts as the same', async () => {
    const memory = new MemoryStore();
    const a = await one('a.com', [q('Had a stroke?')], memory, null);
    expect(a).toMatchObject({ topic: 'health' });
    expect((await one('a.com', [q('Had a stroke?')], memory, null)).healthKey).toBe(a.healthKey);
    expect((await one('a.com', [q('Had any stroke?')], memory, null)).healthKey).not.toBe(a.healthKey);
  });

  it('carries on when the AI fails or hits the limit, and tries again next time', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const memory = new MemoryStore();
    const down = async () => { throw new Error('down'); };
    expect(await matchQuestions('a.com', [q('Odd?')], memory, down)).toMatchObject({ ai: 'failed', matches: [{ status: 'unknown' }] });
    expect((await matchQuestions('a.com', [q('Odd?')], memory, async () => { throw new AiLimitError(); })).ai).toBe('limit');
    const ask = says(read('riders'));
    await matchQuestions('a.com', [q('Odd?')], memory, ask);
    expect(ask).toHaveBeenCalledTimes(1);
  });
});

describe('learnQuestion', () => {
  it('goes back to asking everyone when two agents disagree', async () => {
    const memory = new MemoryStore();
    expect((await learnQuestion('agent1', 'a.com', q('Benefit?'), 'coverage', memory)).status).toBe('confirmed');
    expect((await learnQuestion('agent2', 'a.com', q('Benefit?'), 'riders', memory)).status).toBe('suggested');
    expect((await learnQuestion('agent3', 'a.com', q('Benefit?'), 'riders', memory)).status).toBe('confirmed');
    expect((await learnQuestion('agent3', 'a.com', q('Benefit?'), 'coverage', memory)).status).toBe('confirmed');
  });
  it('overrules our own rule once an agent corrects it', async () => {
    const memory = new MemoryStore();
    const wrong = q('Face', { rule: 'coverage' });
    await learnQuestion('agent1', 'a.com', wrong, 'other', memory);
    expect(await one('a.com', [wrong], memory, null)).toMatchObject({ topic: 'other', source: 'memory' });
  });
});

describe('request checks', () => {
  it('refuses to learn blocked questions and client details for health questions', () => {
    const body = (label: string, topic: string) => parseLearnBody({ host: 'a.com', question: q(label), topic });
    expect(body('Routing number', 'other')).toEqual(expect.any(String));
    expect(body('Ever had cancer?', 'age')).toEqual(expect.any(String));
    expect(body('Benefit', 'nonsense')).toEqual(expect.any(String));
    expect(body('Benefit', 'coverage')).toMatchObject({ topic: 'coverage' });
  });
  it('takes numbers that identify someone out of what is stored', () => {
    const parsed = parseMatchBody({ host: 'a.com', questions: [q('Is 123-45-6789 right?')] });
    expect(parsed).toMatchObject({ questions: [{ label: 'Is [number] right?' }] });
  });
  it('refuses malformed input', () => {
    expect(parseMatchBody(null)).toEqual(expect.any(String));
    expect(parseMatchBody({ host: 'a b', questions: [] })).toEqual(expect.any(String));
    expect(parseMatchBody({ host: 'a.com', questions: [{ id: 'x' }] })).toEqual(expect.any(String));
  });
  it('gives a changed heading or choice a new key', () => {
    expect(questionKey(q('Cancer?', { section: 'Past 2 years' }), null)).not.toBe(questionKey(q('Cancer?', { section: 'Past 5 years' }), null));
    expect(questionKey(q('1. Cancer?'), null)).toBe(questionKey(q('cancer'), null));
  });
});
