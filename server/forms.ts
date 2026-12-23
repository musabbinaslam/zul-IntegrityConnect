// Checks form definitions saved by agents and answers sent in by clients.
import type {
  BuildAnswer, ClientData, CustomType, FormDef, FormField, Intake, StandardKey, Submission,
} from '../shared/types.ts';
import { DETAIL_BLOCKS, emptyDetails, missingIn, parseDetails, type ClientDetails, type DetailBlock } from '../shared/details.ts';
import { LIFE_GROUPS } from '../shared/health.ts';
import { parseConditions } from './clients.ts';

export const STANDARD_LABELS: Record<StandardKey, string> = {
  firstName: 'First name',
  lastName: 'Last name',
  dob: 'Date of birth',
  state: 'State you live in',
  sex: 'Sex',
  tobacco: 'Have you used tobacco in the last 12 months?',
  coverage: 'How much coverage do you want?',
  build: 'Height and weight',
  conditions: 'Do you have any health conditions?',
};
/** Blocks of questions the carrier's application asks. They do not change the quote. */
export const BLOCK_LABELS: Record<DetailBlock, string> = {
  contact: 'Your contact details and birthplace',
  beneficiaries: 'Who should receive the money?',
  insurance: 'Life insurance you already have',
  payment: 'Payment day and extra benefits',
  lifestyle: 'Work and lifestyle',
  history: 'Your health history',
};
const STANDARD_KEYS = Object.keys(STANDARD_LABELS) as StandardKey[];
const BLOCK_KEYS = Object.keys(BLOCK_LABELS) as DetailBlock[];
const isBlock = (key: string): key is DetailBlock => (BLOCK_KEYS as string[]).includes(key);
const CUSTOM_TYPES: CustomType[] = ['text', 'yesno', 'dropdown', 'date'];
/** Every form keeps these so a submission can always be saved as a client. */
const ALWAYS: StandardKey[] = ['firstName', 'lastName'];

export function defaultForm(): FormDef {
  return {
    name: 'Final expense intake',
    fields: [
      ...STANDARD_KEYS.map((key) => ({ id: key, key, label: STANDARD_LABELS[key], required: key !== 'conditions' })),
      // Optional to start with: a client who does not have a policy number to hand can still send the form.
      ...BLOCK_KEYS.map((key) => ({ id: key, key, label: BLOCK_LABELS[key], required: false })),
    ],
  };
}

const isText = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max;

export function parseFormBody(body: unknown): FormDef | string {
  if (!body || typeof body !== 'object') return 'Missing form.';
  const { name, fields } = body as Record<string, unknown>;
  if (!isText(name, 80) || !name.trim()) return 'Give the form a name.';
  if (!Array.isArray(fields) || fields.length > 40) return 'A form can have up to 40 fields.';

  const out: FormField[] = [];
  const ids = new Set<string>();
  const keys = new Set<string>();
  for (const raw of fields) {
    if (!raw || typeof raw !== 'object') return 'A field is not valid.';
    const f = raw as Record<string, unknown>;
    if (!isText(f.id, 40) || !/^[A-Za-z0-9-]+$/.test(f.id) || ids.has(f.id)) return 'A field id is missing or repeated.';
    ids.add(f.id);
    if (!isText(f.label, 200) || !f.label.trim()) return 'Every field needs a question.';
    const label = f.label.trim();
    if (f.key === 'custom') {
      if (!CUSTOM_TYPES.includes(f.type as CustomType)) return `"${label}" has an unknown type.`;
      const field: FormField = { id: f.id, key: 'custom', type: f.type as CustomType, label, required: f.required === true };
      if (f.type === 'dropdown') {
        const options = Array.isArray(f.options) ? f.options.map((o) => (isText(o, 80) ? o.trim() : '')).filter(Boolean) : [];
        if (options.length < 2 || options.length > 30) return `"${label}" needs between 2 and 30 choices.`;
        field.options = [...new Set(options)];
      }
      out.push(field);
    } else {
      if (!([...STANDARD_KEYS, ...BLOCK_KEYS] as string[]).includes(f.key as string) || keys.has(f.key as string)) return `"${label}" is not a valid field.`;
      keys.add(f.key as string);
      const key = f.key as StandardKey | DetailBlock;
      out.push({ id: f.id, key, label, required: (ALWAYS as string[]).includes(key) || f.required === true });
    }
  }
  for (const key of ALWAYS) if (!keys.has(key)) return 'First name and last name must stay on the form.';
  return { name: name.trim(), fields: out };
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const validDate = (v: string) => DATE.test(v) && !Number.isNaN(Date.parse(v));
const inRange = (v: string, min: number, max: number) => /^\d{1,6}$/.test(v) && Number(v) >= min && Number(v) <= max;

/** Adds one block's answers to the ones before it. Anything that does not belong to the block is dropped. */
function takeBlock(block: DetailBlock, raw: Record<string, unknown> = {}, before: ClientDetails | null): ClientDetails | null {
  const all = before ?? emptyDetails;
  const own = Object.fromEntries(DETAIL_BLOCKS[block].filter((key) => raw[key] !== undefined).map((key) => [key, raw[key]]));
  if (own.health) {
    const life = new Set<string>(LIFE_GROUPS.map((g) => g.id));
    const answers = Object.entries(own.health as object).filter(([id]) => life.has(id) === (block === 'lifestyle'));
    own.health = { ...all.health, ...Object.fromEntries(answers) };
  }
  return parseDetails({ ...all, ...own });
}

/** Turns a client's answers into a client record, or says what is wrong. */
export function parseSubmission(form: FormDef, body: unknown, now = new Date()): { data: ClientData; intake: Intake } | string {
  const values = (body as Submission | null)?.values;
  if (!values || typeof values !== 'object') return 'Missing answers.';

  const data: ClientData = {
    firstName: '', lastName: '', dob: '', state: '', sex: '', tobacco: '',
    coverage: '', feet: '', inches: '', weight: '', conditions: [],
  };
  const extra: Intake['extra'] = [];
  let details: ClientDetails | null = null;
  const smokes = form.fields.some((f) => f.key === 'tobacco' && values[f.id] === 'yes');

  for (const field of form.fields) {
    const raw = values[field.id];
    const missing = `Answer "${field.label}".`;
    const invalid = `The answer to "${field.label}" is not valid.`;

    if (field.key === 'build') {
      const b = (raw ?? {}) as Partial<BuildAnswer>;
      const empty = !b.feet && !b.weight;
      if (empty) { if (field.required) return missing; continue; }
      if (!isText(b.feet, 1) || !inRange(b.feet, 3, 7) || !isText(b.inches ?? '', 2) || !inRange(b.inches || '0', 0, 11)) return invalid;
      if (!isText(b.weight, 3) || !inRange(b.weight, 50, 700)) return invalid;
      Object.assign(data, { feet: b.feet, inches: b.inches || '0', weight: b.weight });
      continue;
    }
    if (isBlock(field.key)) {
      if (raw !== undefined && (typeof raw !== 'object' || raw === null || Array.isArray(raw))) return invalid;
      const block = takeBlock(field.key, raw as unknown as Record<string, unknown> | undefined, details);
      if (!block) return invalid;
      if (field.required && missingIn(field.key, block, smokes).length > 0) return `Finish "${field.label}". Still missing: ${missingIn(field.key, block, smokes).join(', ')}.`;
      if (raw) details = block;
      continue;
    }
    if (field.key === 'conditions') {
      const list = parseConditions(raw ?? []);
      if (list === null) return invalid;
      if (field.required && list.length === 0) return missing;
      data.conditions = list;
      continue;
    }

    if (raw !== undefined && !isText(raw, 500)) return invalid;
    const value = (raw ?? '').trim();
    if (!value) { if (field.required) return missing; continue; }

    switch (field.key) {
      case 'firstName': case 'lastName':
        if (value.length > 80) return invalid;
        data[field.key] = value; break;
      case 'dob': {
        if (!validDate(value) || value > now.toISOString().slice(0, 10) || value < '1900-01-01') return invalid;
        data.dob = value; break;
      }
      case 'state': if (!/^[A-Z]{2}$/.test(value)) return invalid; data.state = value; break;
      case 'sex': if (value !== 'M' && value !== 'F') return invalid; data.sex = value; break;
      case 'tobacco': if (value !== 'yes' && value !== 'no') return invalid; data.tobacco = value; break;
      case 'coverage': if (!inRange(value, 1000, 100000)) return invalid; data.coverage = value; break;
      case 'custom': {
        if (field.type === 'yesno' && value !== 'Yes' && value !== 'No') return invalid;
        if (field.type === 'dropdown' && !field.options!.includes(value)) return invalid;
        if (field.type === 'date' && !validDate(value)) return invalid;
        extra.push({ label: field.label, value });
      }
    }
  }
  if (details) data.details = details;
  return { data, intake: { formName: form.name, at: now.toISOString(), extra } };
}
