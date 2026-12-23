import { describe, expect, it } from 'vitest';
import type { ClientData, FormDef } from '../shared/types.ts';
import { HEALTH_GROUPS } from '../shared/health.ts';
import { defaultForm, parseFormBody, parseSubmission } from './forms.ts';
import { allow } from './ratelimit.ts';
import { MemoryStore } from './store.ts';

const custom = (over: object) => ({ id: 'q1', key: 'custom', type: 'text', label: 'Best time to call?', required: false, ...over });
const now = new Date('2026-12-21T12:00:00Z');

describe('parseFormBody', () => {
  it('accepts the default form unchanged', () => expect(parseFormBody(defaultForm())).toEqual(defaultForm()));
  it('keeps first and last name required whatever is sent', () => {
    const form = defaultForm();
    form.fields[0].required = false;
    expect((parseFormBody(form) as FormDef).fields[0].required).toBe(true);
  });
  it('refuses a form without the name fields', () =>
    expect(parseFormBody({ name: 'A', fields: defaultForm().fields.slice(1) })).toMatch(/First name and last name/));
  it('cleans dropdown choices and needs at least two', () => {
    const base = defaultForm();
    const ok = parseFormBody({ ...base, fields: [...base.fields, custom({ type: 'dropdown', options: [' Morning ', 'Evening', 'Evening', ''] })] });
    expect((ok as FormDef).fields.at(-1)!.options).toEqual(['Morning', 'Evening']);
    expect(parseFormBody({ ...base, fields: [...base.fields, custom({ type: 'dropdown', options: ['Only'] })] })).toMatch(/between 2 and 30/);
  });
  it.each([
    ['no name', { name: ' ' }],
    ['a repeated standard field', { fields: [...defaultForm().fields, { ...defaultForm().fields[2], id: 'dob2' }] }],
    ['a repeated id', { fields: [...defaultForm().fields, custom({ id: 'dob' })] }],
    ['an unknown type', { fields: [...defaultForm().fields, custom({ type: 'file' })] }],
    ['an empty question', { fields: [...defaultForm().fields, custom({ label: '' })] }],
  ])('refuses %s', (_l, patch) => expect(typeof parseFormBody({ ...defaultForm(), ...patch })).toBe('string'));
});

describe('parseSubmission', () => {
  const form: FormDef = {
    ...defaultForm(),
    fields: [
      ...defaultForm().fields,
      custom({ required: true }) as FormDef['fields'][0],
      custom({ id: 'q2', type: 'dropdown', label: 'How did you hear about us?', options: ['Friend', 'Ad'] }) as FormDef['fields'][0],
    ],
  };
  const values = {
    firstName: ' Maria ', lastName: 'Alvarez', dob: '1965-08-15', state: 'TX', sex: 'F', tobacco: 'no', coverage: '10000',
    build: { feet: '5', inches: '', weight: '150' },
    conditions: [{ categoryId: 308, name: 'Diabetes', answers: { '710': 'false' } }],
    q1: 'After 5pm', q2: 'Friend',
  };

  it('builds a client and keeps the custom answers', () => {
    expect(parseSubmission(form, { values }, now)).toEqual({
      data: {
        firstName: 'Maria', lastName: 'Alvarez', dob: '1965-08-15', state: 'TX', sex: 'F', tobacco: 'no', coverage: '10000',
        feet: '5', inches: '0', weight: '150', conditions: values.conditions,
      },
      intake: {
        formName: 'Final expense intake', at: now.toISOString(),
        extra: [{ label: 'Best time to call?', value: 'After 5pm' }, { label: 'How did you hear about us?', value: 'Friend' }],
      },
    });
  });
  it('saves the application blocks and drops what does not belong to them', () => {
    const block = (key: 'insurance' | 'lifestyle' | 'history', required = false) => ({ id: key, key, label: key, required });
    const names = defaultForm().fields.slice(0, 2);
    const def: FormDef = { name: 'Blocks', fields: [...names, block('insurance'), block('lifestyle'), block('history', true)] };
    const no = { had: 'no', what: '', diagnosed: '', treated: '', current: '' };
    const base = { [names[0].id]: 'Ann', [names[1].id]: 'Lee' };
    const history = { health: Object.fromEntries(HEALTH_GROUPS.map((g) => [g.id, no])) };
    const sent = parseSubmission(def, { values: { ...base, insurance: { existing: 'no', email: 'x@example.com' }, lifestyle: { health: { felony: no, cancer: { ...no, had: 'yes' } } }, history } });
    if (typeof sent === 'string') throw new Error(sent);
    expect(sent.data.details).toMatchObject({ existing: 'no', email: '' });
    expect(sent.data.details!.health).toMatchObject({ felony: { had: 'no' }, cancer: { had: 'no' } });
    expect(parseSubmission(def, { values: base })).toMatch(/Finish "history"/);
    expect(typeof parseSubmission(def, { values: { ...base, insurance: 'nonsense', history } })).toBe('string');
  });
  it('ignores answers to fields that are not on the form', () => {
    const short: FormDef = { name: 'Short', fields: defaultForm().fields.slice(0, 2) };
    const parsed = parseSubmission(short, { values: { ...values, isAdmin: 'yes' } }, now);
    expect(parsed).toMatchObject({ data: { firstName: 'Maria', dob: '', state: '', conditions: [] }, intake: { extra: [] } });
  });
  it.each([
    ['a missing required answer', { q1: '' }, /Best time to call/],
    ['a missing name', { firstName: '  ' }, /First name/],
    ['a birth date in the future', { dob: '2030-01-01' }, /Date of birth/],
    ['a state that is not a code', { state: 'Texas' }, /State/],
    ['a choice that is not on the list', { q2: 'Radio' }, /How did you hear/],
    ['an impossible height', { build: { feet: '9', inches: '0', weight: '150' } }, /Height/],
    ['an answer that is not text', { lastName: { a: 1 } }, /Last name/],
    ['malformed conditions', { conditions: [{ categoryId: 'x' }] }, /health/],
  ])('refuses %s', (_l, patch, message) => expect(parseSubmission(form, { values: { ...values, ...patch } }, now)).toMatch(message));
});

describe('forms in the store', () => {
  it('finds a form by its link and keeps agents apart', async () => {
    const store = new MemoryStore();
    const form = await store.createForm('agent-a', defaultForm());
    expect(form.token).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect((await store.findFormByToken(form.token))?.uid).toBe('agent-a');
    expect(await store.findFormByToken('nope')).toBeNull();
    expect(await store.getForm('agent-b', form.id)).toBeNull();
    expect(await store.updateForm('agent-b', form.id, defaultForm())).toBeNull();
    const renamed = await store.updateForm('agent-a', form.id, { ...defaultForm(), name: 'Renamed' });
    expect(renamed).toMatchObject({ name: 'Renamed', token: form.token });
    expect(await store.removeForm('agent-a', form.id)).toBe(true);
    expect(await store.findFormByToken(form.token)).toBeNull();
  });
  it('stores where a submitted client came from and keeps it through later edits', async () => {
    const store = new MemoryStore();
    const body = { data: { firstName: 'M', lastName: 'A' } as ClientData, lastQuote: null };
    const intake = { formName: 'F', at: now.toISOString(), extra: [] };
    const created = await store.create('a', body, intake);
    expect((await store.update('a', created.id, body))?.intake).toEqual(intake);
  });
});

describe('allow', () => {
  it('blocks after the limit and recovers when the window passes', () => {
    const key = `test-${Math.random()}`;
    expect([1, 2, 3].map((i) => allow(key, 2, 1000, i))).toEqual([true, true, false]);
    expect(allow(key, 2, 1000, 1500)).toBe(true);
  });
});
