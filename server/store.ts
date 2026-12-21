// Where clients are kept. Every call is scoped to one agent's uid, so agents never see each other's clients.
import { randomUUID } from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';
import type { ClientBody, ClientRecord } from '../shared/types.ts';

export interface ClientStore {
  list(uid: string): Promise<ClientRecord[]>;
  get(uid: string, id: string): Promise<ClientRecord | null>;
  create(uid: string, body: ClientBody): Promise<ClientRecord>;
  /** Returns null when the client does not exist for this agent. */
  update(uid: string, id: string, body: ClientBody): Promise<ClientRecord | null>;
  remove(uid: string, id: string): Promise<boolean>;
}

/** Used in local mode only: everything is lost when the server stops. */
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
  async create(uid: string, body: ClientBody) {
    const now = new Date().toISOString();
    const record: ClientRecord = { ...body, id: randomUUID(), createdAt: now, updatedAt: now };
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
  async remove(uid: string, id: string) {
    return this.clients(uid).delete(id);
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
  async create(uid: string, body: ClientBody) {
    const now = new Date().toISOString();
    const fields = { ...body, createdAt: now, updatedAt: now };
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
  async remove(uid: string, id: string) {
    const ref = this.clients(uid).doc(id);
    if (!(await ref.get()).exists) return false;
    await ref.delete();
    return true;
  }
}
