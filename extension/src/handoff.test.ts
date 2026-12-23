import { emptyDetails, type ClientDetails } from '../../shared/details.ts';
import type { Handoff } from '../../shared/types.ts';
import { describe, expect, it } from 'vitest';
import { clientId, parseHandoff } from './handoff.ts';
import { candidates, matchKey, pickOption, textValue, tobaccoFits } from './match.ts';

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

describe('when tobacco was last used', () => {
  const choices = ['Within the last 12 months', '13-24 months', '25-36 months', 'Over 36 months', 'I have never used tobacco'].map((text) => ({ text, value: '' }));
  const pick = (tobacco: boolean, lastTobacco: ClientDetails['lastTobacco']) => pickOption('tobacco', { firstName: '', lastName: '', state: 'TX', sex: 'M', tobacco, heightIn: 70, weightLb: 190, coverage: 1, plan: null, details: { ...emptyDetails, lastTobacco } } as Handoff, choices);
  it('picks the matching stretch of time', () => {
    expect([pick(true, ''), pick(false, '24'), pick(false, '36'), pick(false, 'over'), pick(false, 'never')]).toEqual([0, 1, 2, 3, 4]);
  });
  it('leaves it alone when we only know "not in the last year"', () => expect(pick(false, '')).toBe(-1));
});
