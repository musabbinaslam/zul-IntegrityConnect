import { describe, expect, it } from 'vitest';
import { addApplication, changeApplication, MAX_APPLICATIONS, parseApplicationChange, parseApplicationInput } from './applications.ts';
import type { Application } from '../shared/types.ts';

const input = { carrier: 'Americo', plan: 'Eagle Select 2', monthly: 8436, coverage: 15000 };

describe('parseApplicationInput', () => {
  it('accepts a plan, trims it and drops unknown fields', () => {
    expect(parseApplicationInput({ ...input, carrier: ' Americo ', status: 'placed' })).toEqual(input);
  });
  it('accepts a missing price', () => {
    expect(parseApplicationInput({ ...input, monthly: null })).toEqual({ ...input, monthly: null });
  });
  it('refuses a missing plan and bad numbers', () => {
    expect(parseApplicationInput({ ...input, plan: ' ' })).toBe('The carrier and plan are needed.');
    expect(parseApplicationInput({ ...input, monthly: -1 })).toBe('The price is not valid.');
    expect(parseApplicationInput({ ...input, coverage: 'lots' })).toBe('The coverage is not valid.');
  });
});

describe('parseApplicationChange', () => {
  it('accepts a known status and refuses others', () => {
    expect(parseApplicationChange({ status: 'placed', policyNumber: ' P-1 ', note: '' })).toEqual({ status: 'placed', policyNumber: 'P-1', note: '' });
    expect(parseApplicationChange({ status: 'paid', policyNumber: '', note: '' })).toBe('Choose a status.');
    expect(parseApplicationChange({ status: 'placed', policyNumber: 'x'.repeat(61), note: '' })).toBe('The policy number is too long.');
  });
});

describe('addApplication', () => {
  it('adds a started application at the top', () => {
    const list = addApplication([], input, '2026-12-21T10:00:00.000Z') as Application[];
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ ...input, status: 'started', policyNumber: '', startedAt: '2026-12-21T10:00:00.000Z' });
  });
  it('does not add a second one when Apply is clicked again for the same plan', () => {
    const first = addApplication([], input, '2026-12-21T10:00:00.000Z') as Application[];
    const again = addApplication(first, { ...input, monthly: 9000 }, '2026-12-22T10:00:00.000Z') as Application[];
    expect(again).toHaveLength(1);
    expect(again[0]).toMatchObject({ id: first[0].id, monthly: 9000, startedAt: '2026-12-21T10:00:00.000Z', updatedAt: '2026-12-22T10:00:00.000Z' });
  });
  it('adds a new one once the earlier application has moved on', () => {
    const first = addApplication([], input) as Application[];
    const declined = changeApplication(first, first[0].id, { status: 'declined', policyNumber: '', note: '' })!;
    expect(addApplication(declined, input)).toHaveLength(2);
  });
  it('stops at the limit', () => {
    let list: Application[] = [];
    for (let i = 0; i < MAX_APPLICATIONS; i++) list = addApplication(list, { ...input, plan: `Plan ${i}` }) as Application[];
    expect(typeof addApplication(list, { ...input, plan: 'One more' })).toBe('string');
  });
});

describe('changeApplication', () => {
  it('updates one application and leaves the others', () => {
    const list = addApplication(addApplication([], input) as Application[], { ...input, plan: 'Other' }) as Application[];
    const next = changeApplication(list, list[1].id, { status: 'placed', policyNumber: 'P-1', note: 'Done' })!;
    expect(next[1]).toMatchObject({ status: 'placed', policyNumber: 'P-1', note: 'Done' });
    expect(next[0]).toEqual(list[0]);
  });
  it('returns null for an unknown application', () => {
    expect(changeApplication([], 'nope', { status: 'placed', policyNumber: '', note: '' })).toBeNull();
  });
});
