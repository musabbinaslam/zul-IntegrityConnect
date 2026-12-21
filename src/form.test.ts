import { describe, expect, it } from 'vitest';
import { ageOn, emptyDraft, fromClientData, toClientData, toInput, validate, type Draft } from './form.ts';

const draft: Draft = {
  ...emptyDraft,
  dob: '1965-08-15', state: 'TX', sex: 'M', tobacco: 'no', coverage: '15000', feet: '5', inches: '10', weight: '190',
  conditions: [
    {
      categoryId: 308,
      name: 'Diabetes',
      questions: [{ id: 700, label: 'Date of Last Treatment?', type: 'DATE', tag: 'last_date_of_treatment', options: [] }],
      answers: { 700: '2026-11-01', 710: 'false' },
    },
  ],
};

describe('ageOn', () => {
  it('counts the birthday itself', () => {
    expect(ageOn('1965-08-15', new Date(2026, 7, 14))).toBe(60);
    expect(ageOn('1965-08-15', new Date(2026, 7, 15))).toBe(61);
  });
  it('returns null for a missing date', () => expect(ageOn('')).toBeNull());
});

describe('validate', () => {
  it('passes a complete draft', () => expect(validate(draft)).toEqual({}));
  it('flags every missing answer', () =>
    expect(Object.keys(validate({ ...emptyDraft, coverage: '' })).sort()).toEqual(
      ['coverage', 'dob', 'height', 'sex', 'state', 'tobacco', 'weight'],
    ));
  it('allows blank inches', () => expect(validate({ ...draft, inches: '' }).height).toBeUndefined());
});

describe('toInput', () => {
  it('converts height to inches and lifts the treatment date', () => {
    const input = toInput(draft);
    expect(input.heightIn).toBe(70);
    expect(input.tobacco).toBe(false);
    expect(input.conditions[0]).toEqual({
      categoryId: 308,
      name: 'Diabetes',
      lastTreatmentDate: '2026-11-01',
      answers: [{ questionId: 700, value: '2026-11-01' }, { questionId: 710, value: 'false' }],
    });
  });
});

describe('toClientData and fromClientData', () => {
  it('drops the loaded questions when saving and restores the answers when opening', () => {
    const saved = toClientData(draft);
    expect(saved.conditions).toEqual([{ categoryId: 308, name: 'Diabetes', answers: { '700': '2026-11-01', '710': 'false' } }]);
    const reopened = fromClientData(saved);
    expect(reopened.conditions[0]).toEqual({ ...draft.conditions[0], questions: null });
    expect(toInput(reopened).heightIn).toBe(70);
  });
});
