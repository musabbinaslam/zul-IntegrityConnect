import { describe, expect, it } from 'vitest';
import type { Application, ClientRecord, Task } from '../shared/types.ts';
import { allTasks, dueLabel, isOverdue, notices, production, productionCsv, report, weekOf } from './schedule.ts';

const now = new Date(2026, 11, 22, 12, 0); // Tuesday 22 Dec 2026, noon
const iso = (daysAgo: number) => new Date(now.getTime() - daysAgo * 24 * 60 * 60 * 1000).toISOString();

const app = (over: Partial<Application>): Application => ({
  id: 'a1', carrier: 'Acme', plan: 'Level', monthly: 5000, coverage: 15000, status: 'started', policyNumber: '', note: '', startedAt: iso(1), updatedAt: iso(1), ...over,
});
const task = (over: Partial<Task>): Task => ({ id: 't1', kind: 'reminder', title: 'Call back', due: '2026-12-23T10:00', done: false, createdAt: iso(1), ...over });

function client(id: string, over: Partial<ClientRecord> = {}): ClientRecord {
  return {
    id,
    createdAt: iso(3),
    updatedAt: iso(1),
    lastQuote: null,
    data: { firstName: 'Ann', lastName: id.toUpperCase(), dob: '1960-01-01', state: 'TX', sex: 'F', tobacco: 'no', coverage: '15000', feet: '5', inches: '4', weight: '150', conditions: [] },
    ...over,
  };
}
const all = { forms: true, tasks: true, stale: true, placed: true };

describe('tasks', () => {
  it('lists every client’s tasks soonest first', () => {
    const list = allTasks([client('a', { tasks: [task({ id: 'late', due: '2026-12-24T09:00' })] }), client('b', { tasks: [task({ id: 'soon', due: '2026-12-22T15:00' })] })]);
    expect(list.map((t) => t.id)).toEqual(['soon', 'late']);
    expect(list[0].client).toBe('Ann B');
  });

  it('knows what is overdue', () => {
    expect(isOverdue(task({ due: '2026-12-22T09:00' }), now)).toBe(true);
    expect(isOverdue(task({ due: '2026-12-22T09:00', done: true }), now)).toBe(false);
    expect(isOverdue(task({ due: '2026-12-22T15:00' }), now)).toBe(false);
  });

  it('names nearby days', () => {
    expect(dueLabel('2026-12-22T14:30', now)).toBe('Today, 2:30 PM');
    expect(dueLabel('2026-12-23T10:00', now)).toBe('Tomorrow, 10:00 AM');
    expect(dueLabel('2026-12-28T10:00', now)).toBe('Dec 28, 10:00 AM');
  });

  it('starts the week on Monday', () => {
    const days = weekOf(now);
    expect(days).toHaveLength(7);
    expect(days[0].getDate()).toBe(21);
    expect(days[6].getDate()).toBe(27);
  });
});

describe('production', () => {
  const clients = [
    client('a', { applications: [app({ id: 'p', status: 'placed', monthly: 6883 }), app({ id: 's', status: 'submitted' })] }),
    client('b', { applications: [app({ id: 'old', startedAt: iso(90), status: 'placed', monthly: 1000 })] }),
  ];

  it('totals placed premium', () => {
    const p = production(clients);
    expect(p.rows).toHaveLength(3);
    expect(p.placed).toBe(2);
    expect(p.placedMonthly).toBe(7883);
    expect(p.placedAnnual).toBe(94596);
    expect(p.open).toBe(1);
  });

  it('keeps to the period', () => {
    expect(production(clients, new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000)).rows.map((r) => r.id).sort()).toEqual(['p', 's']);
  });

  it('writes a CSV that a spreadsheet cannot run as a formula', () => {
    const csv = productionCsv(production([client('a', { applications: [app({ carrier: '=cmd()', plan: 'Level, "Plus"' })] })]).rows);
    const [head, row] = csv.split('\n');
    expect(head).toContain('Monthly premium');
    expect(row).toContain("'=cmd()");
    expect(row).toContain('"Level, ""Plus"""');
    expect(row).toContain('50.00');
  });
});

describe('report', () => {
  it('counts how far clients got', () => {
    const quote = { at: iso(1), eligible: 3, lowestMonthly: 5000, lowestPlan: 'Acme Level' };
    const r = report([
      client('a', { lastQuote: quote, applications: [app({ status: 'placed' })], data: { ...client('a').data, conditions: [{ categoryId: 308, name: 'Diabetes', answers: {} }] } }),
      client('b', { lastQuote: quote }),
      client('c'),
    ]);
    expect(r.funnel.map((f) => f.count)).toEqual([3, 2, 1, 1, 1]);
    expect(r.stalled).toBe(1);
    expect(r.carriers).toEqual([{ carrier: 'Acme', applied: 1, placed: 1, placedMonthly: 5000 }]);
    expect(r.conditions).toEqual([{ name: 'Diabetes', count: 1 }]);
  });
});

describe('notices', () => {
  const clients = [
    client('a', {
      intake: { formName: 'Intake', at: iso(1), extra: [] },
      tasks: [task({ id: 'due', due: '2026-12-22T15:00' }), task({ id: 'far', due: '2026-12-30T15:00' }), task({ id: 'late', due: '2026-12-20T15:00' })],
      applications: [app({ id: 'stale', startedAt: iso(3) }), app({ id: 'fresh', startedAt: iso(1) }), app({ id: 'won', status: 'placed', updatedAt: iso(2) })],
    }),
  ];

  it('tells the agent what needs attention', () => {
    expect(notices(clients, all, now).map((n) => n.id).sort()).toEqual(['form:a', 'placed:won', 'stale:stale', 'task:due', 'task:late']);
  });

  it('leaves out what the agent turned off', () => {
    expect(notices(clients, { ...all, tasks: false, forms: false }, now).map((n) => n.id).sort()).toEqual(['placed:won', 'stale:stale']);
  });
});
