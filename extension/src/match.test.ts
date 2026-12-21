import { describe, expect, it } from 'vitest';
import type { Handoff } from '../../shared/types.ts';
import { mapFor } from './carriers.ts';
import { matchKey, norm, pickOption, textValue } from './match.ts';

const client: Handoff = {
  firstName: 'Robert', lastName: 'Miles', dob: '1965-08-15', state: 'TX', sex: 'M', tobacco: false,
  heightIn: 70, weightLb: 190, coverage: 15000, plan: { carrier: 'Americo', name: 'Eagle Select 2' },
};
const key = (text: string, type = 'text', autocomplete = '') => matchKey({ text, type, autocomplete });
const today = new Date(2026, 11, 21);

describe('norm', () => {
  it('splits camelCase, underscores and punctuation', () => {
    expect(norm('insuredFirstName')).toBe('insured first name');
    expect(norm('ins_last-name:')).toBe('ins last name');
  });
});

describe('matchKey', () => {
  it.each([
    ['First Name *', 'firstName'], ['txtInsuredFirstName', 'firstName'], ['Last name', 'lastName'], ['lname', 'lastName'],
    ['Proposed Insured Name', 'fullName'], ['Date of Birth (MM/DD/YYYY)', 'dob'], ['insured_dob', 'dob'],
    ['Date of birth Month', 'dobMonth'], ['dob_dd', 'dobDay'], ['Birth Year', 'dobYear'], ['Age', 'age'],
    ['Gender', 'sex'], ['Sex at birth', 'sex'], ['State', 'state'], ['Resident State', 'state'],
    ['Have you used tobacco or nicotine in the last 12 months?', 'tobacco'], ['Smoker', 'tobacco'],
    ['Height Feet', 'heightFeet'], ['height_in', 'heightInches'], ['Height', 'heightTotal'], ['Weight (lbs)', 'weight'],
    ['Face Amount', 'coverage'], ['Coverage Amount Requested', 'coverage'],
  ])('%s is %s', (text, expected) => expect(key(text)).toBe(expected));

  it.each([
    'Beneficiary First Name', 'Owner State', 'Agent Last Name', 'Payor Date of Birth', 'Spouse Gender',
    'Middle Name', 'Statement of health', 'State of Birth', "Driver's License State", 'Estate value',
    'Existing coverage amount', 'Age at diagnosis', 'Date of last treatment', 'Email', 'Street address',
    'Social Security Number', 'Username', 'Bank name', 'Phone',
  ])('leaves "%s" alone', (text) => expect(key(text)).toBeNull());

  it('never touches password, hidden or file inputs', () => {
    expect(key('First name', 'password')).toBeNull();
    expect(key('State', 'hidden')).toBeNull();
  });

  it('trusts the autocomplete hint, unless the field is about someone else', () => {
    expect(key('field_17', 'text', 'given-name')).toBe('firstName');
    expect(key('field_18', 'text', 'section-insured bday')).toBe('dob');
    expect(key('Beneficiary', 'text', 'given-name')).toBeNull();
  });
});

describe('textValue', () => {
  const value = (k: Parameters<typeof textValue>[0], text = '', type = 'text') => textValue(k, client, { text, type }, today);
  it('formats dates for the kind of box', () => {
    expect(value('dob')).toBe('08/15/1965');
    expect(value('dob', '', 'date')).toBe('1965-08-15');
    expect(value('dob', 'DOB (YYYY-MM-DD)')).toBe('1965-08-15');
  });
  it('splits height and works out age', () => {
    expect([value('heightFeet'), value('heightInches'), value('age')]).toEqual(['5', '10', '61']);
  });
  it('only fills a single height box that asks for inches', () => {
    expect(value('heightTotal', 'Height')).toBeNull();
    expect(value('heightTotal', 'Height (inches)')).toBe('70');
  });
  it('gives plain numbers and codes', () => {
    expect([value('coverage'), value('weight'), value('state'), value('sex')]).toEqual(['15000', '190', 'TX', 'Male']);
  });
});

describe('pickOption', () => {
  const opts = (...texts: string[]) => texts.map((t, i) => ({ value: String(i), text: t }));
  const pick = (k: Parameters<typeof pickOption>[0], options: { value: string; text: string }[], c = client) =>
    pickOption(k, c, options, today);
  it('finds the state by name or by code', () => {
    expect(pick('state', opts('Select', 'Tennessee', 'Texas', 'Utah'))).toBe(2);
    expect(pick('state', [{ value: '', text: 'Select' }, { value: 'TX', text: 'TX - Texas' }])).toBe(1);
  });
  it('finds sex and tobacco however they are spelled', () => {
    expect(pick('sex', opts('Female', 'Male'))).toBe(1);
    expect(pick('sex', opts('F', 'M'), { ...client, sex: 'F' })).toBe(0);
    expect(pick('tobacco', opts('Yes', 'No'))).toBe(1);
    expect(pick('tobacco', opts('Non-Tobacco', 'Tobacco'))).toBe(0);
    expect(pick('tobacco', opts('Non-Tobacco', 'Tobacco'), { ...client, tobacco: true })).toBe(1);
  });
  it('finds months, heights and amounts', () => {
    expect(pick('dobMonth', opts('Month', 'July', 'August'))).toBe(2);
    expect(pick('dobMonth', opts('01', '08'))).toBe(1);
    expect(pick('heightTotal', opts(`5'9"`, `5'10"`))).toBe(1);
    expect(pick('coverage', opts('$10,000', '$15,000'))).toBe(1);
  });
  it('returns -1 rather than guess', () => {
    expect(pick('state', opts('Ontario', 'Quebec'))).toBe(-1);
    expect(pick('coverage', opts('$10,000', '$20,000'))).toBe(-1);
  });
});

describe('mapFor', () => {
  const maps = [{ host: 'examplecarrier.com', fields: {} }];
  it('matches the host and its subdomains only', () => {
    expect(mapFor('apply.examplecarrier.com', maps)).toBe(maps[0]);
    expect(mapFor('examplecarrier.com', maps)).toBe(maps[0]);
    expect(mapFor('notexamplecarrier.com', maps)).toBeNull();
  });
});

describe('product dropdowns', () => {
  const withPlan = (name: string): Handoff => ({ ...client, plan: { carrier: 'Carrier', name } });
  const options = ['Express Solution', 'Immediate Solution', '10-Pay Solution'].map((text) => ({ value: '', text }));
  it('recognises a product or plan field but not other fields that mention a plan', () => {
    expect(matchKey({ text: 'Product', type: 'select' })).toBe('product');
    expect(matchKey({ text: 'Select a product', type: 'select' })).toBe('product');
    expect(matchKey({ text: 'Plan name', type: 'select' })).toBe('product');
    expect(matchKey({ text: 'Existing plan with another company', type: 'text' })).toBeNull();
  });
  it('picks the product when the names match or one contains the other', () => {
    expect(pickOption('product', withPlan('Express Solution'), options)).toBe(0);
    expect(pickOption('product', withPlan('Immediate Solution Level'), options)).toBe(1);
  });
  it('picks nothing when the plan could be more than one product, or none', () => {
    expect(pickOption('product', withPlan('Solution'), options)).toBe(-1);
    expect(pickOption('product', withPlan('Eagle Select 2'), options)).toBe(-1);
    expect(pickOption('product', { ...client, plan: null }, options)).toBe(-1);
  });
  it('never types a product into a text box', () => {
    expect(textValue('product', withPlan('Express Solution'), { text: 'Product', type: 'text' })).toBeNull();
  });
});
