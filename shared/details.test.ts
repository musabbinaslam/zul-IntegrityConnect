import { describe, expect, it } from 'vitest';
import { detailAnswer, detailTopic, emptyDetails, emptyPerson, isAnswer, missingDetails, parseDetails, replaces, emptyPolicy, type Asked, type ClientDetails } from './details.ts';
import { HEALTH_GROUPS, LIFE_GROUPS, conditionsIn, emptyEntry, groupOf, healthAnswer, lifeAnswer, plainAnswer, tickList, whenAnswer, type HealthHistory } from './health.ts';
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
  it('says what is missing', () => expect(missingDetails(emptyDetails)).toHaveLength(18));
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

describe('policies already held', () => {
  const held = { ...emptyPolicy, company: 'New York Life', number: 'NY-2', amount: '$10,000', kind: 'business', status: 'pending', replacing: 'yes' } as const;
  it.each<[string, string[], string, Topic | null]>([
    ['What is the name of the insurance company?', [], 'Follow up to existing insurance: POLICY 1', 'existingCompany'],
    ['Existing or pending?', ['Existing', 'Pending'], 'POLICY 1', 'existingStatus'],
    ['How much coverage (also known as face amount) does the policy provide?', [], 'POLICY 1', 'existingAmount'],
    ['Will the life insurance applied for be replacing this coverage?', YN, 'POLICY 1', 'existingReplaced'],
    ['Total amount of pending life insurance that will become active?', [], 'POLICY 2', 'pendingAmount'],
    ["What is the owner's name?", [], 'Follow up to unowned policies', 'unownedOwner'],
    ['What is the name of the insurance company?', [], 'Follow up to unowned policies', 'unownedCompany'],
  ])('%s (%s)', (label, options, section, topic) => expect(detailTopic(q(label, options, section))).toBe(topic));
  it('works out the replacement answer from the policies, so they always agree', () => {
    expect(replaces({ ...emptyDetails, existing: 'yes', replace: 'no', policies: [held] })).toBe('yes');
    expect(replaces({ ...emptyDetails, existing: 'yes', policies: [{ ...held, replacing: 'no' }] })).toBe('no');
    expect(replaces({ ...emptyDetails, existing: 'yes', policies: [{ ...held, replacing: '' }] })).toBe('');
  });
  it('adds up only what is pending, and only when every amount is known', () => {
    const total = q('Total amount of pending life insurance that will become active?');
    expect(answer('pendingAmount', total, { pending: 'yes', policies: [held, { ...held, status: 'existing' }] })).toBe('10000');
    expect(answer('pendingAmount', total, { pending: 'yes', policies: [held, { ...held, amount: '' }] })).toBeNull();
  });
});

describe('"select all that apply" lists', () => {
  const today = new Date('2026-12-23T12:00');
  const no = { ...emptyEntry, had: 'no' as const };
  const clear: HealthHistory = Object.fromEntries([...HEALTH_GROUPS, ...LIFE_GROUPS].map((g) => [g.id, no]));
  const TEN = 'In the past 10 years, have you been diagnosed or treated for:';
  const HEART = ['Heart attack', 'Cardiac surgery (examples may include pacemaker, stent, valve, bypass, angioplasty)', 'Stroke', 'None of the above'];
  it('ticks None only when every choice is a No', () => {
    expect(tickList(TEN, HEART, clear, today)).toMatchObject({ tick: [3], unsure: [] });
    expect(tickList(TEN, HEART, { ...clear, stroke: emptyEntry }, today)).toMatchObject({ tick: [], unsure: ['Stroke'] });
    expect(tickList(TEN, ['Heart attack', 'Something we never ask', 'None of the above'], clear, today).tick).toEqual([]);
  });
  it('ticks what the dates settle and names the rest', () => {
    const one: HealthHistory = { ...clear, heart: { had: 'yes', what: 'Heart attack', diagnosed: '2020-01', treated: '2020-03', current: 'no' } };
    expect(tickList(TEN, HEART, one, today)).toMatchObject({ tick: [0], unsure: [] });
    expect(tickList('In the past 5 years, have you been diagnosed or treated for:', HEART, one, today).tick).toEqual([3]);
  });
  it('honours what a choice leaves out', () => {
    const skin: HealthHistory = { ...clear, cancer: { had: 'yes', what: 'Basal cell skin cancer', diagnosed: '2025-01', treated: '2025-02', current: 'no' } };
    const ask = (choice: string) => tickList('Have you ever been diagnosed with:', [choice, 'None of the above'], skin, today);
    expect(ask('Cancer, excluding basal cell carcinoma').tick).toEqual([1]);
    expect(ask('Cancer').tick).toEqual([0]);
  });
  it('does not take a heart valve problem for heart surgery', () => {
    const valve = (what: string): HealthHistory => ({ ...clear, heart: { had: 'yes', what, diagnosed: '2024-01', treated: '2024-02', current: 'no' } });
    expect(tickList(TEN, HEART, valve('Heart valve problem'), today).tick).toEqual([3]);
    expect(tickList(TEN, HEART, valve('Valve replacement'), today).tick).toEqual([1]);
  });
  it('reads the choices themselves', () => {
    expect(conditionsIn('Seizures or epilepsy, excluding febrile seizure (a seizure due to fever)')).toEqual({ conditions: ['seizures', 'epilepsy'], exceptions: ['febrile seizure'] });
    expect(conditionsIn('Zellweger spectrum condition')).toBeNull();
  });
  it('answers driving and felony questions from their dates', () => {
    const DUI = 'In the past 2 years, have you been convicted of reckless driving or driving while impaired (DWI/OWI/DUI)?';
    const dui = (when: string): HealthHistory => ({ ...clear, driving: { had: 'yes', what: '', diagnosed: when, treated: when, current: 'no' } });
    expect(lifeAnswer(DUI, clear, today)?.answer).toBe('No');
    expect(lifeAnswer(DUI, dui('2026-01'), today)?.answer).toBe('Yes');
    expect(lifeAnswer(DUI, dui('2019-01'), today)?.answer).toBe('No');
    expect(lifeAnswer(DUI, dui(''), today)).toBeNull();
  });
});

describe('Transamerica health and lifestyle questions, read without the AI', () => {
  const today = new Date('2026-12-23T12:00');
  const no = { ...emptyEntry, had: 'no' as const };
  const clear: HealthHistory = Object.fromEntries([...HEALTH_GROUPS, ...LIFE_GROUPS].map((g) => [g.id, no]));
  const say = (label: string, h: HealthHistory) => { const a = plainAnswer('Lifestyle', label, h, today); return a && 'answer' in a ? a.answer : a?.missing ?? null; };
  const DRUGS = 'In the past 7 years, have you used narcotics, barbiturates, amphetamines, hallucinogens, heroin, opiates, cocaine, or any habit forming drugs (other than marijuana), except as prescribed by a member of the medical profession?';
  const ALCOHOL = 'In the past 5 years, have you received or been advised to seek medical treatment or counseling for the use of, or been advised to discontinue the use of alcohol by a member of the medical profession?';
  const LIST = 'Has a member of the medical profession indicated that your life expectancy is 12 months or less, or recommended you be added to a transplant list?';
  const SUICIDE = 'In the past 5 years, have you attempted suicide?';
  const AIDS = 'Have you ever been diagnosed, tested positive for, or been given medical advice by a member of the medical profession for: Acquired Immune Deficiency Syndrome (AIDS) or Human Immunodeficiency Virus (AIDS virus)?';
  const CHAIR = 'In the past 12 months, have you been confined to a wheelchair or used supplemental oxygen (except in the case of a temporary condition immediately following injury or medical treatment not to exceed 3 months time)?';
  const HOSPITAL = 'In the past 12 months, have you been hospitalized more than 2 times (excluding childbirth)?';
  const TESTS = 'In the past 6 months, have you been advised by a member of the medical profession to have any tests, surgery, or hospitalization (except for those related to HIV or AIDS), which have not been completed, or are you waiting for a medical diagnosis or results of medical tests or procedures which have not been received?';
  const ALL: [string, string][] = [['drugs', DRUGS], ['alcohol', ALCOHOL], ['terminal', LIST], ['mental', SUICIDE], ['hiv', AIDS], ['care', CHAIR], ['care', HOSPITAL], ['tests', TESTS]];
  it.each(ALL)('%s: No when the client never had it, and open when the form was not answered', (group, label) => {
    expect(say(label, clear)).toBe('No');
    expect(say(label, { ...clear, [group]: emptyEntry })).toHaveLength(1);
  });
  const had = (what: string, when: string, more = {}) => ({ had: 'yes', what, diagnosed: when, treated: when, current: 'no', ...more }) as const;
  it('uses the dates for a Yes', () => {
    expect(say(DRUGS, { ...clear, drugs: had('Other drugs', '2023-01') })).toBe('Yes');
    expect(say(DRUGS, { ...clear, drugs: had('Other drugs', '2010-01') })).toBe('No');
    expect(say(DRUGS, { ...clear, drugs: had('Marijuana only', '2026-01') })).toBe('No');
    expect(say(ALCOHOL, { ...clear, alcohol: had('', '2024-01') })).toBe('Yes');
    expect(say(SUICIDE, { ...clear, mental: had('Bipolar', '2024-01') })).toBe('No');
    expect(say(SUICIDE, { ...clear, mental: had('Suicide attempt', '2024-01') })).toBe('Yes');
    expect(say(AIDS, { ...clear, hiv: had('', '') })).toBe('Yes');
    expect(say(HOSPITAL, { ...clear, care: had('', '') })).toEqual([]);
  });
  it('does not claim to understand wordings that ask for more', () => {
    for (const label of ['Have you ever used insulin before age 50?', 'Have you had unexplained weight loss?', 'In the past 5 years, have you had surgery?', 'Has a parent or sibling had cancer?', 'Have you ever been declined for life insurance because of cancer?', 'Have you been diagnosed with glaucoma or cancer?']) expect(say(label, clear)).toBeNull();
  });
  const WHEN = ['Within the last 12 months', '1-2 years ago', 'Over 2 years ago'];
  const last = (what: string, when: Record<string, string>) => whenAnswer('Follow up to cardiac surgery question', 'When was the last surgery?', WHEN, { ...clear, heart: { ...had(what, '2026-10'), when } }, today);
  it('answers "When was the last surgery?" from the date of that surgery', () => {
    const S = 'Heart surgery or stent or bypass';
    expect(last(S, { [S]: '2025-06' })).toMatchObject({ index: 1 });
    expect(last(S, { [S]: '2020-06' })).toMatchObject({ index: 2 });
    expect(last(`${S}, Pacemaker`, { [S]: '2020-06', Pacemaker: '2026-08' })).toMatchObject({ index: 0 });
    expect(last(`${S}, Pacemaker`, { [S]: '2020-06' })).toHaveProperty('why');
    expect(last('Heart Bypass Surgery', { [S]: '2025-06' })).toMatchObject({ index: 1 });
    expect(last(S, {})).toHaveProperty('why');
    expect(last(S, { [S]: '2025-12' })).toHaveProperty('why');
  });
});
