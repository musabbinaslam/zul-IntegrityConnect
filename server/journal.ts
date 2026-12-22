// The agent's notes, reminders and appointments on a client, and the client's history.
import { randomUUID } from 'node:crypto';
import type { ActivityEntry, ActivityKind, ClientRecord, Note, Task } from '../shared/types.ts';

const MAX_ACTIVITY = 200;
const MAX_NOTES = 200;
const MAX_TASKS = 200;
const DUE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

/** The history with one more line on top. Oldest lines drop off past the cap. */
export function logged(client: Pick<ClientRecord, 'activity'>, kind: ActivityKind, text: string, now = new Date()): ActivityEntry[] {
  return [{ at: now.toISOString(), kind, text }, ...(client.activity ?? [])].slice(0, MAX_ACTIVITY);
}

export function addNote(notes: Note[], body: unknown, now = new Date()): Note[] | string {
  const text = typeof (body as { text?: unknown })?.text === 'string' ? (body as { text: string }).text.trim() : '';
  if (!text) return 'Write the note first.';
  if (text.length > 2000) return 'Keep the note under 2,000 characters.';
  if (notes.length >= MAX_NOTES) return 'This client has too many notes. Delete one first.';
  return [{ id: randomUUID(), text, at: now.toISOString() }, ...notes];
}

export function addTask(tasks: Task[], body: unknown, now = new Date()): Task[] | string {
  const raw = (body ?? {}) as Record<string, unknown>;
  const kind: Task['kind'] | null = raw.kind === 'appointment' ? 'appointment' : raw.kind === 'reminder' ? 'reminder' : null;
  const title = typeof raw.title === 'string' ? raw.title.trim() : '';
  const due = typeof raw.due === 'string' ? raw.due : '';
  if (!kind) return 'Choose reminder or appointment.';
  if (!title) return 'Say what it is about.';
  if (title.length > 200) return 'Keep it under 200 characters.';
  if (!DUE.test(due) || Number.isNaN(Date.parse(due))) return 'Choose a date and time.';
  if (tasks.length >= MAX_TASKS) return 'This client has too many reminders. Delete one first.';
  return [...tasks, { id: randomUUID(), kind, title, due, done: false, createdAt: now.toISOString() }].sort((a, b) => a.due.localeCompare(b.due));
}

/** Marks a task done or not done. Returns null when it is not on the list. */
export function setTaskDone(tasks: Task[], id: string, body: unknown): Task[] | null | string {
  const done = (body as { done?: unknown })?.done;
  if (typeof done !== 'boolean') return 'Say whether it is done.';
  if (!tasks.some((t) => t.id === id)) return null;
  return tasks.map((t) => (t.id === id ? { ...t, done } : t));
}

export const taskLabel = (task: Pick<Task, 'kind' | 'title'>) => `${task.kind === 'appointment' ? 'Appointment' : 'Reminder'}: ${task.title}`;
