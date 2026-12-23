import { describe, expect, it } from 'vitest';
import { detailAnswer, detailTopic, emptyDetails, emptyPerson, isAnswer, missingDetails, parseDetails, type Asked, type ClientDetails } from './details.ts';
import { healthAnswer, groupOf, emptyEntry, type HealthHistory } from './health.ts';
import type { HealthMeaning, Topic } from './questions.ts';
import type { Handoff } from './types.ts';

const YN = ['Yes', 'No'];
const q = (label: string, options: string[] = [], section = '', nth = 0): Asked => ({ label, options, section, nth });
const jane = { ...emptyPerson, first: 'Jane', last: 'Miles', relation: 'Spouse', dob: '1967-03-09' };
const tom = { ...emptyPerson, first: 'Tom', last: 'Miles', relation: 'Child', share: '40' };
const client = (d: Partial<ClientDetails>): Handoff => ({
  firstName: 'Robert', lastName: 'Miles', dob: '1965-08-15', state: 'TX', sex: 'M', tobacco: false, heightIn: 70, weightLb: 190, coverage: 15000, plan: null, payEvery: 'month',
  details: { ...emptyDetails, ...d },
});
const answer = (topic: Topic, asked: Asked, d: Partial<ClientDetails>) => {
  const a = detailAnswer(topic, asked, client(d));
  return isAnswer(a) ? a.values[0] : null;
};

const EXISTING = 'Do you have any existing or pending life insurance or annuities? If yes, please fill out the Existing and Pending Life Insurance table for all existing and pending coverage and complete the state required forms, if applicable.';
const NOT_OWNED = 'Are there any life insurance policies on your life that you do not own, including but not limited to any that you have sold or settled?';

describe('naming questions by their wording', () => {
  it.each<[string, string[], string, Topic | null]>([
    [EXISTING, YN, '', 'existingInsurance'],
    [NOT_OWNED, YN, '', 'notOwned'],
    ['Will this policy replace or change any existing life insurance or annuity?', YN, '', 'replacement'],
    ['Do you have any pending applications for life insurance?', YN, '', 'pendingInsurance'],
    ['Have you ever been declined for life insurance?', YN, '', null],
    ['Are you a U.S. citizen?', YN, '', 'citizenship'],
    ['Company', [], 'Existing insurance', 'existingCompany'],
    ['Cell phone number', [], 'Proposed insured', 'phone'],
    ['Phone number', [], 'Physician', null],
    ['Street address', [], 'Beneficiary', null],
  ])('%s', (label, options, section, topic) => expect(detailTopic(q(label, options, section))).toBe(topic));
});

describe('answers from the form', () => {
  it('needs both parts to say No to "existing or pending"', () => {
    expect(answer('existingInsurance', q(EXISTING, YN), { existing: 'no', pending: 'no' })).toBe('No');
    expect(answer('existingInsurance', q(EXISTING, YN), { existing: 'no' })).toBeNull();
    expect(answer('existingInsurance', q(EXISTING, YN), { existing: 'no', pending: 'yes' })).toBe('Yes');
  });
  it('does not stretch an answer to a narrower question', () => {
    const withUs = q('Do you have existing life insurance with this company?', YN);
    expect(answer('existingInsurance', withUs, { existing: 'yes' })).toBeNull();
    expect(answer('existingInsurance', withUs, { existing: 'no' })).toBe('No');
  });
  it('leaves out what was never asked', () => {
    expect(answer('notOwned', q(NOT_OWNED, YN), {})).toBeNull();
    expect(answer('replacement', q('Will it replace a policy?', YN), { existing: 'no' })).toBe('No');
    expect(answer('replacement', q('Reason for replacing'), { replace: 'yes' })).toBeNull();
  });
  it('turns the owner question round when it asks the opposite', () => {
    expect(answer('owner', q('Is the proposed insured the owner?', YN), { ownerSame: 'yes' })).toBe('Yes');
    expect(answer('owner', q('Is the owner someone other than the insured?', YN), { ownerSame: 'yes' })).toBe('No');
  });
  it('puts each beneficiary in their own place', () => {
    const d = { beneficiaries: [{ ...jane, share: '60' }, tom] };
    expect(answer('beneficiary', q('First name', [], 'Primary beneficiary'), d)).toBe('Jane');
    expect(answer('beneficiary', q('First name', [], 'Primary beneficiary', 1), d)).toBe('Tom');
    expect(answer('beneficiary', q('Beneficiary 2 share %'), d)).toBe('40');
    expect(answer('beneficiary', q('First name', [], 'Primary beneficiary', 2), d)).toBeNull();
    expect(answer('beneficiary', q('Date of birth', [], 'Beneficiary'), d)).toBe('03/09/1967');
    expect(answer('beneficiary', q('SSN', [], 'Beneficiary'), d)).toBeNull();
    expect(answer('beneficiary', q('Share %', [], 'Beneficiary'), { beneficiaries: [jane] })).toBe('100');
  });
  it('never puts the client into fields about someone else', () => {
    expect(answer('phone', q('Phone', [], 'Primary care physician'), { phone: '5551234567' })).toBeNull();
    expect(answer('phone', q('Phone'), { phone: '(555) 123-4567' })).toBe('555-123-4567');
  });
  it('knows citizens from residents', () => {
    expect(answer('citizenship', q('Are you a U.S. citizen?', YN), { citizenship: 'resident' })).toBe('No');
    expect(answer('citizenship', q('Are you a US citizen or permanent resident?', YN), { citizenship: 'resident' })).toBe('Yes');
  });
});

describe('checking details', () => {
  it('keeps good ones and refuses bad ones', () => {
    const good = { ...emptyDetails, phone: '555', beneficiaries: [jane], health: { cancer: { ...emptyEntry, had: 'no' as const } } };
    expect(parseDetails(good)).toEqual(good);
    expect(parseDetails({ ...good, extra: 1 })).toEqual(good);
    for (const bad of [null, { ...good, existing: 'maybe' }, { ...good, birthState: 'ZZ' }, { ...good, beneficiaries: Array(9).fill(jane) }, { ...good, health: { cancer: { had: 'yes', diagnosed: '2020' } } }, { ...good, riders: ['Free car'] }]) {
      expect(parseDetails(bad)).toBeNull();
    }
  });
  it('says what is missing', () => expect(missingDetails(emptyDetails)).toHaveLength(15));
});

describe('health answers', () => {
  const today = new Date('2026-12-23T12:00:00');
  const ask = (conditions: string[], months: number | null, more: Partial<HealthMeaning> = {}): HealthMeaning =>
    ({ conditions, action: 'diagnosed or treated', period: months ? 'months' : 'ever', months, exceptions: [], ...more });
  const say = (m: HealthMeaning | undefined, text: string, h: HealthHistory) => healthAnswer(m, text, h, today)?.answer ?? null;
  const no = { ...emptyEntry, had: 'no' as const };
  const cancer = { had: 'yes' as const, what: 'breast cancer', diagnosed: '2020-02', treated: '2021-06', current: 'no' as const };

  it('gives each carrier the answer for its own period', () => {
    const h = { cancer };
    expect(say(ask(['cancer'], 24), 'In the past 2 years, diagnosed or treated for cancer?', h)).toBe('No');
    expect(say(ask(['cancer'], 60), 'In the past 5 years, diagnosed or treated for cancer?', h)).toBe('No'); // last treated 66 months ago
    // Exactly on the line, the day decides, and we only know the month.
    expect(say(ask(['cancer'], 60), 'In the past 5 years, diagnosed or treated for cancer?', { cancer: { ...cancer, treated: '2021-12' } })).toBeNull();
  });
  it('says Yes inside the period, and for "ever"', () => {
    expect(say(ask(['cancer'], 120), 'past 10 years cancer', { cancer: { ...cancer } })).toBe('Yes');
    expect(say(ask(['cancer'], null), 'Have you ever had cancer?', { cancer })).toBe('Yes');
    expect(say(ask(['cancer'], 24), 'past 2 years cancer', { cancer: { ...cancer, current: 'yes' } })).toBe('Yes');
  });
  it('leaves it to the agent when anything is unclear', () => {
    expect(say(ask(['cancer', 'stroke'], 24), 'past 2 years: cancer or stroke', { cancer: no })).toBeNull(); // stroke never asked
    expect(say(ask(['cancer'], 24), 'past 2 years: cancer or a stroke', { cancer: no })).toBeNull(); // the reading missed stroke
    expect(say(ask(['gout'], 24), 'past 2 years: gout', { cancer: no })).toBeNull();
    expect(say(ask(['lung cancer'], null), 'ever: lung cancer', { cancer })).toBeNull(); // they had another cancer
    expect(say(ask(['cancer'], null, { exceptions: ['basal cell'] }), 'ever: cancer except basal cell', { cancer })).toBeNull();
    expect(say(ask(['cancer'], 24), 'past 2 years: cancer', { cancer: { ...cancer, treated: '' } })).toBeNull();
    expect(say(ask(['cancer'], null), 'Has a parent or sibling ever had cancer?', { cancer: no })).toBeNull();
    expect(say(undefined, 'cancer?', { cancer: no })).toBeNull();
  });
  it('says No only when every condition is a No', () => {
    expect(say(ask(['cancer', 'stroke'], null), 'ever: cancer or stroke', { cancer: no, stroke: no })).toBe('No');
  });
  it('does not use a two-year answer for "ever"', () => {
    expect(say(ask(['nursing home'], null, { action: 'confined to' }), 'ever confined to a nursing home', { care: no })).toBeNull();
    expect(say(ask(['nursing home'], 24, { action: 'confined to' }), 'past 2 years confined to a nursing home', { care: no })).toBe('No');
  });
  it('sorts conditions', () => {
    expect(['Lung cancer', 'TIA', 'Cerebrovascular disease', 'COPD', 'Diabetes Type 2', 'gout'].map(groupOf)).toEqual(['cancer', 'stroke', 'stroke', 'lung', 'diabetes', null]);
  });
});
