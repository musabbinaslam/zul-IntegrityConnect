import { describe, expect, it } from 'vitest';
import { phone, tidy, toResult } from './directory.ts';
import { parseMedical } from './medical.ts';
import { MemoryStore } from './store.ts';

const entry = { npi: '1234567890', name: 'Ana Ruiz, MD', detail: 'Family Medicine', address: '1 Main St, Stafford, TX 77477', phone: '(281) 555-0100' };
const medical = { zip: '77489', prescriptions: [{ name: 'metFORMIN (Oral Pill)', strength: '500 mg Tab', frequency: 'Twice a day' }], providers: [entry], pharmacies: [] };

describe('parseMedical', () => {
  it('accepts a full profile and drops unknown fields', () => {
    expect(parseMedical({ ...medical, isAdmin: true, providers: [{ ...entry, extra: 1 }] })).toEqual(medical);
  });
  it('accepts an empty profile with no ZIP', () => {
    expect(parseMedical({ zip: '', prescriptions: [], providers: [], pharmacies: [] })).toEqual({ zip: '', prescriptions: [], providers: [], pharmacies: [] });
  });
  it('keeps one copy of a provider added twice', () => {
    expect((parseMedical({ ...medical, providers: [entry, entry] }) as typeof medical).providers).toHaveLength(1);
  });
  it('refuses a bad ZIP, a bad NPI, a nameless medicine and oversized lists', () => {
    expect(parseMedical({ ...medical, zip: '7748' })).toBe('Enter a 5-digit ZIP code.');
    expect(parseMedical({ ...medical, providers: [{ ...entry, npi: 'abc' }] })).toBe('The providers are not valid.');
    expect(parseMedical({ ...medical, prescriptions: [{ name: ' ', strength: '', frequency: '' }] })).toBe('The prescriptions are not valid.');
    expect(parseMedical({ ...medical, pharmacies: Array(21).fill(entry) })).toBe('The pharmacies are not valid.');
    expect(parseMedical(null)).toBe('Missing medical profile.');
  });
});

describe('medical profile in the store', () => {
  it('saves it, keeps it when the client is edited, and hides it from other agents', async () => {
    const store = new MemoryStore();
    const body = { data: { firstName: 'Robert', lastName: 'Miles', dob: '', state: '', sex: '' as const, tobacco: '' as const, coverage: '', feet: '', inches: '', weight: '', conditions: [] }, lastQuote: null };
    const client = await store.create('a', body);
    expect((await store.setMedical('a', client.id, medical))?.medical).toEqual(medical);
    expect((await store.update('a', client.id, body))?.medical).toEqual(medical);
    expect(await store.setMedical('b', client.id, medical)).toBeNull();
  });
});

describe('directory results', () => {
  const area = new Set(['77489', '77477']);
  const record = {
    number: 1234567890,
    basic: { first_name: 'ANA', last_name: 'RUIZ-ALLISON', credential: 'M.D.', status: 'A' },
    addresses: [
      { address_purpose: 'MAILING', address_1: 'PO BOX 1', city: 'HOUSTON', state: 'TX', postal_code: '770011234' },
      { address_purpose: 'LOCATION', address_1: '1524 3RD ST STE 2', city: 'MISSOURI CITY', state: 'TX', postal_code: '774771234', telephone_number: '281-555-0100' },
    ],
    taxonomies: [{ desc: 'Internal Medicine' }, { desc: 'Family Medicine', primary: true }],
  };
  it('uses the office address, the main specialty and readable capitals', () => {
    expect(toResult(record, '77489', area)).toMatchObject({
      npi: '1234567890', name: 'Ana Ruiz-Allison, MD', detail: 'Family Medicine',
      address: '1524 3rd St Ste 2, Missouri City, TX 77477', phone: '(281) 555-0100',
    });
  });
  it('drops offices outside the search area and closed records', () => {
    expect(toResult(record, '77489', new Set(['77489']))).toBeNull();
    expect(toResult({ ...record, basic: { ...record.basic, status: 'D' } }, '77489', area)).toBeNull();
  });
  it('prefers the trading name of a pharmacy', () => {
    const pharmacy = { ...record, basic: { organization_name: 'ABRX HOLDINGS INC' }, other_names: [{ organization_name: 'MAIN STREET PHARMACY', type: 'Doing Business As' }] };
    expect(toResult(pharmacy, '77489', area)?.name).toBe('Main Street Pharmacy');
  });
  it('tidies names and phone numbers', () => {
    expect(tidy("O'BRIEN FAMILY CLINIC OF TEXAS LLC")).toBe("O'Brien Family Clinic of Texas LLC");
    expect(phone('2815550100')).toBe('(281) 555-0100');
    expect(phone('')).toBe('');
  });
});
