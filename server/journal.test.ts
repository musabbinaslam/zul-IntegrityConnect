import { describe, expect, it } from 'vitest';
import { addNote, addTask, logged, setTaskDone } from './journal.ts';

describe('notes', () => {
  it('adds the newest note first', () => {
    const one = addNote([], { text: '  First  ' });
    expect(one).toMatchObject([{ text: 'First' }]);
    const two = addNote(one as never, { text: 'Second' });
    expect((two as { text: string }[]).map((n) => n.text)).toEqual(['Second', 'First']);
  });

  it('refuses an empty or very long note', () => {
    expect(addNote([], { text: '   ' })).toMatch(/Write/);
    expect(addNote([], {})).toMatch(/Write/);
    expect(addNote([], { text: 'x'.repeat(2001) })).toMatch(/2,000/);
  });
});

describe('tasks', () => {
  const good = { kind: 'appointment', title: 'Phone call', due: '2026-12-24T14:30' };

  it('keeps tasks in date order', () => {
    const first = addTask([], good);
    const both = addTask(first as never, { kind: 'reminder', title: 'Earlier', due: '2026-12-23T09:00' });
    expect((both as { title: string }[]).map((t) => t.title)).toEqual(['Earlier', 'Phone call']);
  });

  it('checks the kind, title and date', () => {
    expect(addTask([], { ...good, kind: 'meeting' })).toMatch(/reminder or appointment/);
    expect(addTask([], { ...good, title: ' ' })).toMatch(/about/);
    expect(addTask([], { ...good, due: 'tomorrow' })).toMatch(/date and time/);
    expect(addTask([], { ...good, due: '2026-13-40T99:99' })).toMatch(/date and time/);
  });

  it('marks a task done, and says when it is not there', () => {
    const tasks = addTask([], good) as { id: string; done: boolean }[];
    expect((setTaskDone(tasks as never, tasks[0].id, { done: true }) as { done: boolean }[])[0].done).toBe(true);
    expect(setTaskDone(tasks as never, 'nope', { done: true })).toBeNull();
    expect(setTaskDone(tasks as never, tasks[0].id, {})).toMatch(/done/);
  });
});

describe('history', () => {
  it('puts the newest line on top and drops the oldest past 200', () => {
    const activity = Array.from({ length: 200 }, (_, i) => ({ at: '2026-01-01T00:00:00.000Z', kind: 'note' as const, text: `old ${i}` }));
    const next = logged({ activity }, 'quote', 'Quoted.');
    expect(next).toHaveLength(200);
    expect(next[0]).toMatchObject({ kind: 'quote', text: 'Quoted.' });
    expect(next[199].text).toBe('old 198');
  });
});
