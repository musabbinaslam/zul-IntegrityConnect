import { describe, expect, it } from 'vitest';
import { healthKey, isBlocked, isElsewhere, isHealth, periodsIn, plain, redact, type HealthMeaning } from './questions.ts';

describe('what is never touched', () => {
  it.each([
    'Social Security Number', 'SSN', 'Routing number', 'Account number', 'Signature of proposed insured', 'Initials',
    'Does the producer have knowledge of any existing insurance?', 'Agent writing number', 'I authorize the release of my records', 'userName', "Driver's license number",
  ])('blocks "%s"', (text) => expect(isBlocked(text)).toBe(true));
  it.each(['First name', 'Desired coverage', 'Company', 'Policy number', 'State', 'Have you ever had cancer?'])('allows "%s"', (text) => expect(isBlocked(text)).toBe(false));
});

describe('isHealth and isElsewhere', () => {
  it('knows health questions from insurance ones', () => {
    expect(isHealth('Have you ever been treated for a stroke?')).toBe(true);
    expect(isHealth('Unexplained weight loss')).toBe(true);
    expect(isHealth('Weight (lbs)')).toBe(false);
    expect(isHealth('Do you have health insurance?')).toBe(false);
  });
  it('knows sections that are not about the insured', () => {
    expect(isElsewhere('Existing insurance and replacements')).toBe(true);
    expect(isElsewhere('Primary beneficiary')).toBe(true);
    expect(isElsewhere('Proposed insured is applying for:')).toBe(false);
  });
});

describe('periodsIn', () => {
  it.each<[string, number[]]>([
    ['in the past 2 years', [24]], ['within the last twenty-four (24) months', [24]], ['past twelve (12) months', [12]], ['in the last year', [12]],
    ['within 12 months or within 2 years', [12, 24]], ['insulin before age 50', []], ['who is 50 years old', []], ['ever', []],
  ])('%s', (text, months) => expect(periodsIn(text)).toEqual(months));
});

describe('healthKey', () => {
  const stroke: HealthMeaning = { conditions: ['stroke', 'transient ischemic attack'], action: 'diagnosed or treated', period: 'months', months: 24, exceptions: [] };
  const key = (m: HealthMeaning, text: string) => healthKey(m, text);
  it('is the same for two wordings of the same question', () => {
    const a = key(stroke, 'In the past 2 years, have you been treated for: Stroke or TIA');
    expect(a).toBe(key({ ...stroke, conditions: [...stroke.conditions].reverse() }, 'Within the last 24 months ... a stroke or TIA'));
    expect(a).not.toBeNull();
  });
  it('differs when the period, the conditions, the action or an exception differs', () => {
    const base = key(stroke, 'past 2 years');
    expect(key({ ...stroke, months: 60 }, 'past 5 years')).not.toBe(base);
    expect(key({ ...stroke, period: 'ever', months: null }, 'ever')).not.toBe(base);
    expect(key({ ...stroke, conditions: ['stroke'] }, 'past 2 years')).not.toBe(base);
    expect(key({ ...stroke, action: 'advised to have surgery' }, 'past 2 years')).not.toBe(base);
    expect(key({ ...stroke, exceptions: ['before age 50'] }, 'past 2 years')).not.toBe(base);
  });
  it('gives up when the AI and the words disagree about the period, or there are several', () => {
    expect(key({ ...stroke, months: 12 }, 'past 2 years')).toBeNull();
    expect(key({ ...stroke, period: 'ever', months: null }, 'past 2 years')).toBeNull();
    expect(key(stroke, 'past 12 months, or 2 years if repeated')).toBeNull();
    expect(key({ ...stroke, conditions: [] }, 'past 2 years')).toBeNull();
  });
});

describe('plain', () => {
  it('ignores numbering, stars and capitals but not amounts', () => {
    expect(plain('12a. Desired Coverage *')).toBe(plain('Desired coverage (required)'));
    expect(plain('Over $10,000')).not.toBe(plain('Over $20,000'));
  });
});

describe('redact', () => {
  const names = ['Will Miles', 'Will', 'Miles'];
  it('takes the client out of the question', () => {
    expect(redact('Has Will Miles, born 08/15/1965, used tobacco?', names)).toBe('Has [client], born [date], used tobacco?');
    expect(redact('MILES: call 555-123-4567 or w@x.com, SSN 123-45-6789', names)).toBe('[client]: call [number] or [email] SSN [number]');
  });
  it('leaves ordinary words, amounts and periods alone', () => {
    expect(redact('This policy will replace $15,000 within 24 months', names)).toBe('This policy will replace $15,000 within 24 months');
  });
});
