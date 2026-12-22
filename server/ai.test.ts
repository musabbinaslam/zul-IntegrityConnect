import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PageQuestion } from '../shared/questions.ts';

const q = (label: string, more: Partial<PageQuestion> = {}): PageQuestion => ({ id: label, label, section: '', kind: 'text', options: [], rule: null, ...more });
const entry = (number: number, topic: string, sure = true, health: unknown = null) => ({ number, topic, sure, health });
const gemini = (questions: unknown, finishReason = 'STOP') =>
  new Response(JSON.stringify({ candidates: [{ finishReason, content: { parts: [{ text: typeof questions === 'string' ? questions : JSON.stringify({ questions }) }] } }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 } }));

const load = async (env: Record<string, string>) => {
  for (const name of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_PROFILE', 'GEMINI_API_KEY', 'GEMINI_BASE_URL', 'AI_PROVIDER', 'AI_MODEL_FIRST', 'AI_MODEL_STRONG', 'AI_DAILY_CALLS']) vi.stubEnv(name, env[name] ?? '');
  vi.resetModules();
  return import('./ai.ts');
};
const calls = vi.fn<typeof fetch>();
beforeEach(() => {
  calls.mockReset();
  vi.stubGlobal('fetch', calls);
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('which AI is used', () => {
  it.each<[Record<string, string>, string | null]>([
    [{}, null],
    [{ GEMINI_API_KEY: 'g' }, 'gemini'],
    [{ ANTHROPIC_API_KEY: 'a' }, 'claude'],
    [{ GEMINI_API_KEY: 'g', ANTHROPIC_API_KEY: 'a' }, 'claude'],
    [{ GEMINI_API_KEY: 'g', ANTHROPIC_API_KEY: 'a', AI_PROVIDER: 'gemini' }, 'gemini'],
    [{ ANTHROPIC_API_KEY: 'a', AI_PROVIDER: 'gemini' }, null],
  ])('%o gives %s', async (env, expected) => expect((await load(env)).provider).toBe(expected));
});

describe('Gemini', () => {
  const env = { GEMINI_API_KEY: 'secret-key' };

  it('sends one tightly shaped request, with the key in a header and no tools', async () => {
    const { readQuestions } = await load(env);
    calls.mockResolvedValueOnce(gemini([entry(1, 'coverage')]));
    expect(await readQuestions([q('How much protection?')])).toEqual([{ topic: 'coverage', sure: true, health: null }]);
    const [url, init] = calls.mock.calls[0];
    expect(String(url)).not.toContain('secret-key');
    expect((init!.headers as Record<string, string>)['x-goog-api-key']).toBe('secret-key');
    const body = JSON.parse(init!.body as string);
    expect(Object.keys(body).sort()).toEqual(['contents', 'generationConfig', 'systemInstruction']);
    const list = body.generationConfig.responseJsonSchema.properties.questions;
    expect(list).toMatchObject({ minItems: 1, maxItems: 1 });
    expect(list.items.properties.topic.enum).toContain('coverage');
    expect(list.items.additionalProperties).toBe(false);
  });

  it('asks the stronger model only about what the first was unsure of', async () => {
    const { readQuestions } = await load(env);
    calls.mockResolvedValueOnce(gemini([entry(1, 'coverage'), entry(2, 'riders', false)])).mockResolvedValueOnce(gemini([entry(1, 'existingAmount')]));
    expect((await readQuestions([q('One'), q('Two')])).map((r) => r?.topic)).toEqual(['coverage', 'existingAmount']);
    const second = JSON.parse(calls.mock.calls[1][1]!.body as string).contents[0].parts[0].text;
    expect(second).toContain('Two');
    expect(second).not.toContain('One');
  });

  it('never passes on a guess', async () => {
    const { readQuestions } = await load(env);
    calls.mockResolvedValueOnce(gemini([entry(1, 'coverage', false)])).mockResolvedValueOnce(gemini([entry(1, 'coverage', false)]));
    expect(await readQuestions([q('Amount')])).toEqual([{ topic: 'other', sure: false, health: null }]);
    calls.mockResolvedValueOnce(gemini([entry(1, 'coverage', false)])).mockResolvedValueOnce(new Response('', { status: 503 }));
    expect(await readQuestions([q('Amount')])).toEqual([null]);
  });

  it('drops replies that are off the list, cut off or not JSON', async () => {
    const { readQuestions } = await load(env);
    for (const bad of [() => gemini([entry(1, 'made up')]), () => gemini([entry(1, 'coverage')], 'MAX_TOKENS'), () => gemini('Sure! It is coverage.'), () => gemini([], 'SAFETY')]) {
      calls.mockResolvedValueOnce(bad()).mockResolvedValueOnce(bad());
      expect(await readQuestions([q('Amount')])).toEqual([null]);
    }
  });

  it('stops when paused or at the limit an admin set, and counts what was used', async () => {
    const { readQuestions, keepLedger, AiLimitError } = await load(env);
    const { MemoryLedger, today } = await import('./aiLedger.ts');
    const ledger = new MemoryLedger();
    keepLedger(ledger);
    calls.mockImplementation(async () => gemini([entry(1, 'coverage')]));
    await ledger.setControls({ paused: true, dailyCalls: null });
    await expect(readQuestions([q('Amount')])).rejects.toBeInstanceOf(AiLimitError);
    await ledger.setControls({ paused: false, dailyCalls: 1 });
    await readQuestions([q('Amount')]);
    await expect(readQuestions([q('Amount')])).rejects.toBeInstanceOf(AiLimitError);
    expect(calls).toHaveBeenCalledTimes(1);
    expect(await ledger.day(today())).toMatchObject({ calls: 1, questions: 1, tokensIn: 10, tokensOut: 5, failed: 0 });
  });

  it('reports the free limit as a limit, and other failures as failures, without the key', async () => {
    const { readQuestions, AiLimitError } = await load(env);
    calls.mockResolvedValueOnce(new Response('', { status: 429 }));
    await expect(readQuestions([q('Amount')])).rejects.toBeInstanceOf(AiLimitError);
    calls.mockResolvedValueOnce(new Response('secret-key is bad', { status: 400 }));
    await expect(readQuestions([q('Amount')])).rejects.toMatchObject({ status: 400, message: 'Gemini answered 400' });
  });
});

describe('checkReply', () => {
  const health = (more = {}) => ({ conditions: ['cancer'], action: 'treated', period: 'months' as const, months: 24, exceptions: ['basal cell skin cancer'], ...more });
  const text = 'In the past 2 years, treated for cancer other than basal cell skin cancer?';
  const check = async (question: PageQuestion, ...entries: unknown[]) => (await load({})).checkReply([question], { questions: entries } as never)[0];

  it('refuses a name or amount for a yes/no question, but allows tobacco', async () => {
    const yesNo = q('Coverage?', { kind: 'choice', options: ['Yes', 'No'] });
    expect(await check(yesNo, entry(1, 'coverage'))).toBeNull();
    expect(await check(yesNo, entry(1, 'tobacco'))).toMatchObject({ topic: 'tobacco' });
  });
  it('refuses two answers for one question, or one for a question nobody asked', async () => {
    expect(await check(q('A'), entry(1, 'coverage'), entry(1, 'riders'))).toBeNull();
    expect(await check(q('A'), entry(2, 'coverage'))).toBeNull();
  });
  it('keeps a health reading only when the page backs it up', async () => {
    const kept = async (h: unknown, t = text) => (await check(q(t), entry(1, 'health', true, h)))!.health;
    expect(await kept(health())).not.toBeNull();
    expect(await kept(health({ months: 60 }))).toBeNull();
    expect(await kept(health({ exceptions: [] }))).toBeNull();
    expect(await kept(health({ exceptions: ['melanoma in situ'] }))).toBeNull();
    expect(await kept(health({ conditions: [] }))).toBeNull();
  });
});
