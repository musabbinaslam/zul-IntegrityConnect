// Where clients are kept. Every call is scoped to one agent's uid, so agents never see each other's clients.
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Firestore } from 'firebase-admin/firestore';
import { randomBytes } from 'node:crypto';
import type { LearnedQuestion } from '../shared/questions.ts';
import type { AgentSettings, ClientBody, ClientRecord, FormDef, FormRecord, Intake } from '../shared/types.ts';
import type { QuestionMemory } from './questions.ts';

/** The parts of a client that are saved on their own, apart from the intake answers. */
export type ClientPatch = Partial<Pick<ClientRecord, 'medical' | 'applications' | 'notes' | 'tasks' | 'activity'>>;

export const DEFAULT_SETTINGS: AgentSettings = { appointed: [], notify: { forms: true, tasks: true, stale: true, placed: true } };

export interface ClientStore extends QuestionMemory {
  list(uid: string): Promise<ClientRecord[]>;
  get(uid: string, id: string): Promise<ClientRecord | null>;
  create(uid: string, body: ClientBody, intake?: Intake): Promise<ClientRecord>;
  /** Returns null when the client does not exist for this agent. */
  update(uid: string, id: string, body: ClientBody): Promise<ClientRecord | null>;
  /** Saves some of a client's side lists without touching the rest. */
  patch(uid: string, id: string, fields: ClientPatch): Promise<ClientRecord | null>;
  remove(uid: string, id: string): Promise<boolean>;
  getSettings(uid: string): Promise<AgentSettings>;
  setSettings(uid: string, settings: AgentSettings): Promise<AgentSettings>;

  listForms(uid: string): Promise<FormRecord[]>;
  getForm(uid: string, id: string): Promise<FormRecord | null>;
  createForm(uid: string, form: FormDef): Promise<FormRecord>;
  updateForm(uid: string, id: string, form: FormDef): Promise<FormRecord | null>;
  removeForm(uid: string, id: string): Promise<boolean>;
  /** Finds the form behind a client link, and the agent it belongs to. */
  findFormByToken(token: string): Promise<{ uid: string; form: FormRecord } | null>;
}

/** 128 random bits: a client link cannot be guessed. */
const newToken = () => randomBytes(16).toString('base64url');

/** Used in local mode only: clients are lost when the server stops. Learned questions hold nothing about clients, so they are kept on disk. */
export class MemoryStore implements ClientStore {
  private byAgent = new Map<string, Map<string, ClientRecord>>();
  private clients(uid: string) {
    if (!this.byAgent.has(uid)) this.byAgent.set(uid, new Map());
    return this.byAgent.get(uid)!;
  }
  async list(uid: string) {
    return [...this.clients(uid).values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }
  async get(uid: string, id: string) {
    return this.clients(uid).get(id) ?? null;
  }
  async create(uid: string, body: ClientBody, intake?: Intake) {
    const now = new Date().toISOString();
    const record: ClientRecord = { ...body, intake: intake ?? null, id: randomUUID(), createdAt: now, updatedAt: now };
    this.clients(uid).set(record.id, record);
    return record;
  }
  async update(uid: string, id: string, body: ClientBody) {
    const existing = this.clients(uid).get(id);
    if (!existing) return null;
    const record: ClientRecord = { ...existing, ...body, updatedAt: new Date().toISOString() };
    this.clients(uid).set(id, record);
    return record;
  }
  async patch(uid: string, id: string, fields: ClientPatch) {
    const existing = this.clients(uid).get(id);
    if (!existing) return null;
    const record: ClientRecord = { ...existing, ...fields };
    this.clients(uid).set(id, record);
    return record;
  }
  async remove(uid: string, id: string) {
    return this.clients(uid).delete(id);
  }
  private settings = new Map<string, AgentSettings>();
  async getSettings(uid: string) {
    return this.settings.get(uid) ?? DEFAULT_SETTINGS;
  }
  async setSettings(uid: string, settings: AgentSettings) {
    this.settings.set(uid, settings);
    return settings;
  }

  private formsByAgent = new Map<string, Map<string, FormRecord>>();
  private forms(uid: string) {
    if (!this.formsByAgent.has(uid)) this.formsByAgent.set(uid, new Map());
    return this.formsByAgent.get(uid)!;
  }
  async listForms(uid: string) {
    return [...this.forms(uid).values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }
  async getForm(uid: string, id: string) {
    return this.forms(uid).get(id) ?? null;
  }
  async createForm(uid: string, form: FormDef) {
    const now = new Date().toISOString();
    const record: FormRecord = { ...form, id: randomUUID(), token: newToken(), createdAt: now, updatedAt: now };
    this.forms(uid).set(record.id, record);
    return record;
  }
  async updateForm(uid: string, id: string, form: FormDef) {
    const existing = this.forms(uid).get(id);
    if (!existing) return null;
    const record: FormRecord = { ...existing, ...form, updatedAt: new Date().toISOString() };
    this.forms(uid).set(id, record);
    return record;
  }
  async removeForm(uid: string, id: string) {
    return this.forms(uid).delete(id);
  }
  async findFormByToken(token: string) {
    for (const [uid, forms] of this.formsByAgent) {
      for (const form of forms.values()) if (form.token === token) return { uid, form };
    }
    return null;
  }

  private file = process.env.VITEST ? null : path.join(process.cwd(), '.cache', 'questions.json');
  private questions = this.loadQuestions();
  private loadQuestions(): Map<string, LearnedQuestion> {
    try {
      if (this.file) return new Map((JSON.parse(readFileSync(this.file, 'utf8')) as LearnedQuestion[]).map((q) => [q.key, q]));
    } catch {
      // nothing learned yet
    }
    return new Map();
  }
  async getQuestions(keys: string[]) {
    return new Map(keys.flatMap((key) => (this.questions.has(key) ? [[key, this.questions.get(key)!] as const] : [])));
  }
  async putQuestions(questions: LearnedQuestion[]) {
    for (const q of questions) this.questions.set(q.key, q);
    this.saveQuestions();
  }
  async removeQuestions(keys: string[]) {
    for (const key of keys) this.questions.delete(key);
    this.saveQuestions();
  }
  async listQuestions(limit: number) {
    return [...this.questions.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, limit);
  }
  private saveQuestions() {
    if (!this.file) return;
    mkdirSync(path.dirname(this.file), { recursive: true });
    writeFileSync(this.file, JSON.stringify([...this.questions.values()], null, 1));
  }
}

/** Firestore layout: agents/{uid}/clients/{clientId}. */
export class FirestoreStore implements ClientStore {
  constructor(private db: Firestore) {}
  private clients(uid: string) {
    return this.db.collection('agents').doc(uid).collection('clients');
  }
  async list(uid: string) {
    const snap = await this.clients(uid).orderBy('updatedAt', 'desc').limit(500).get();
    return snap.docs.map((doc) => ({ ...(doc.data() as Omit<ClientRecord, 'id'>), id: doc.id }));
  }
  async get(uid: string, id: string) {
    const doc = await this.clients(uid).doc(id).get();
    return doc.exists ? { ...(doc.data() as Omit<ClientRecord, 'id'>), id: doc.id } : null;
  }
  async create(uid: string, body: ClientBody, intake?: Intake) {
    const now = new Date().toISOString();
    const fields = { ...body, intake: intake ?? null, createdAt: now, updatedAt: now };
    const ref = await this.clients(uid).add(fields);
    return { ...fields, id: ref.id };
  }
  async update(uid: string, id: string, body: ClientBody) {
    const ref = this.clients(uid).doc(id);
    const doc = await ref.get();
    if (!doc.exists) return null;
    const fields = { ...body, updatedAt: new Date().toISOString() };
    await ref.update({ ...fields });
    return { ...(doc.data() as Omit<ClientRecord, 'id'>), ...fields, id };
  }
  async patch(uid: string, id: string, fields: ClientPatch) {
    const ref = this.clients(uid).doc(id);
    const doc = await ref.get();
    if (!doc.exists) return null;
    await ref.update({ ...fields });
    return { ...(doc.data() as Omit<ClientRecord, 'id'>), ...fields, id };
  }
  // Settings live on the agent's own document: agents/{uid}.
  async getSettings(uid: string) {
    const doc = await this.db.collection('agents').doc(uid).get();
    const saved = (doc.data() as { settings?: Partial<AgentSettings> } | undefined)?.settings;
    return { ...DEFAULT_SETTINGS, ...saved, notify: { ...DEFAULT_SETTINGS.notify, ...saved?.notify } };
  }
  async setSettings(uid: string, settings: AgentSettings) {
    await this.db.collection('agents').doc(uid).set({ settings }, { merge: true });
    return settings;
  }
  async remove(uid: string, id: string) {
    const ref = this.clients(uid).doc(id);
    if (!(await ref.get()).exists) return false;
    await ref.delete();
    return true;
  }

  // Forms live at agents/{uid}/forms/{formId}. formLinks/{token} points a client link at its form.
  private forms(uid: string) {
    return this.db.collection('agents').doc(uid).collection('forms');
  }
  private links() {
    return this.db.collection('formLinks');
  }
  async listForms(uid: string) {
    const snap = await this.forms(uid).orderBy('updatedAt', 'desc').limit(100).get();
    return snap.docs.map((doc) => ({ ...(doc.data() as Omit<FormRecord, 'id'>), id: doc.id }));
  }
  async getForm(uid: string, id: string) {
    const doc = await this.forms(uid).doc(id).get();
    return doc.exists ? { ...(doc.data() as Omit<FormRecord, 'id'>), id: doc.id } : null;
  }
  async createForm(uid: string, form: FormDef) {
    const now = new Date().toISOString();
    const ref = this.forms(uid).doc();
    const fields = { ...form, token: newToken(), createdAt: now, updatedAt: now };
    const batch = this.db.batch();
    batch.set(ref, fields);
    batch.set(this.links().doc(fields.token), { uid, formId: ref.id });
    await batch.commit();
    return { ...fields, id: ref.id };
  }
  async updateForm(uid: string, id: string, form: FormDef) {
    const ref = this.forms(uid).doc(id);
    const doc = await ref.get();
    if (!doc.exists) return null;
    const fields = { ...form, updatedAt: new Date().toISOString() };
    await ref.update({ ...fields });
    return { ...(doc.data() as Omit<FormRecord, 'id'>), ...fields, id };
  }
  async removeForm(uid: string, id: string) {
    const ref = this.forms(uid).doc(id);
    const doc = await ref.get();
    if (!doc.exists) return false;
    const batch = this.db.batch();
    batch.delete(ref);
    batch.delete(this.links().doc((doc.data() as FormRecord).token));
    await batch.commit();
    return true;
  }
  async findFormByToken(token: string) {
    const link = await this.links().doc(token).get();
    if (!link.exists) return null;
    const { uid, formId } = link.data() as { uid: string; formId: string };
    const form = await this.getForm(uid, formId);
    return form ? { uid, form } : null;
  }

  // questions/{key}: what carriers' questions mean, shared by every agent. Never holds a client's answer.
  async getQuestions(keys: string[]) {
    if (keys.length === 0) return new Map<string, LearnedQuestion>();
    const docs = await this.db.getAll(...keys.map((key) => this.db.collection('questions').doc(key)));
    return new Map(docs.filter((doc) => doc.exists).map((doc) => [doc.id, doc.data() as LearnedQuestion]));
  }
  async putQuestions(questions: LearnedQuestion[]) {
    const batch = this.db.batch();
    for (const q of questions) batch.set(this.db.collection('questions').doc(q.key), q);
    await batch.commit();
  }
  async removeQuestions(keys: string[]) {
    const batch = this.db.batch();
    for (const key of keys) batch.delete(this.db.collection('questions').doc(key));
    await batch.commit();
  }
  async listQuestions(limit: number) {
    const snap = await this.db.collection('questions').orderBy('updatedAt', 'desc').limit(limit).get();
    return snap.docs.map((doc) => doc.data() as LearnedQuestion);
  }
}
