import { describe, expect, it } from 'vitest';
import { clientId, parseHandoff } from './handoff.ts';
import { candidates, matchKey, textValue, tobaccoFits } from './match.ts';

const client = { firstName: 'Ann', lastName: 'Lee', dob: '1960-01-02', state: 'TX', sex: 'F', tobacco: false, heightIn: 64, weightLb: 150, coverage: 15000, plan: null };
const byAge = { ...client, dob: '', age: 66 };

describe('parseHandoff', () => {
  it('accepts a client with a date of birth, or with an age only', () => {
    expect(parseHandoff(client)).toMatchObject({ dob: '1960-01-02' });
    expect(parseHandoff(byAge)).toMatchObject({ dob: '', age: 66 });
  });
  it('refuses a client with neither, or bad values', () => {
    expect(parseHandoff({ ...client, dob: '' })).toBeNull();
    expect(parseHandoff({ ...client, state: 'Texas' })).toBeNull();
    expect(parseHandoff(null)).toBeNull();
  });
  it('tells clients apart', () => {
    expect(clientId(parseHandoff(client)!)).not.toBe(clientId(parseHandoff({ ...client, firstName: 'Bo' })!));
  });
});

describe('an age-only quote', () => {
  const c = parseHandoff({ ...byAge, heightIn: 0, weightLb: 0 })!;
  const info = { text: '', type: 'text' };
  it('fills the age and leaves the date of birth, height and weight', () => {
    expect(textValue('age', c, info)).toBe('66');
    expect(textValue('dob', c, info)).toBeNull();
    expect(textValue('heightFeet', c, info)).toBeNull();
    expect(textValue('weight', c, info)).toBeNull();
    expect(candidates('dobMonth', c)).toEqual([]);
  });
});

describe('coverage wording', () => {
  const key = (text: string) => matchKey({ text, type: 'text' });
  it.each(['Desired coverage', 'Coverage requested', 'Insurance amount', 'How much insurance'])('%s is the amount', (t) => expect(key(t)).toBe('coverage'));
  it.each(['Total pending insurance amount', 'Desired coverage type', 'Existing insurance amount', 'Amount of insurance currently in force'])('%s is not', (t) => expect(key(t)).toBeNull());
});

describe('tobaccoFits', () => {
  const no = parseHandoff(client)!;
  const yes = { ...no, tobacco: true };
  it('only answers for periods the 12-month answer covers', () => {
    expect([tobaccoFits(no, [12], ''), tobaccoFits(no, [], 'Smoker'), tobaccoFits(no, [6], '')]).toEqual([true, true, true]);
    expect([tobaccoFits(no, [60], ''), tobaccoFits(no, [], 'Have you ever smoked')]).toEqual([false, false]);
    expect([tobaccoFits(yes, [60], ''), tobaccoFits(yes, [], 'ever'), tobaccoFits(yes, [6], '')]).toEqual([true, true, false]);
  });
});
