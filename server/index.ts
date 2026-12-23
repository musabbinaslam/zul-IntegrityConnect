import express, { type NextFunction, type Request, type Response } from 'express';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zipcodes from 'zipcodes';
import type { AgentSettings, AiStatus, ClientRecord, LastQuote, QuoteInput } from '../shared/types.ts';
import { addNote, addTask, logged, setTaskDone, taskLabel } from './journal.ts';
import { appConfig, ledger, localMode, requireAdmin, requireUser, store } from './auth.ts';
import { addApplication, changeApplication, parseApplicationChange, parseApplicationInput } from './applications.ts';
import { parseClientBody } from './clients.ts';
import { DirectoryError, searchDrugs, searchPharmacies, searchProviders } from './directory.ts';
import { parseMedical } from './medical.ts';
import { defaultForm, parseFormBody, parseSubmission } from './forms.ts';
import { DAILY_CALLS, aiReady, keepLedger, models, provider, readQuestions } from './ai.ts';
import { parseControls, today } from './aiLedger.ts';
import { forgetQuestion, learnQuestion, matchQuestions, settleQuestion, parseLearnBody, parseMatchBody } from './questions.ts';
import { allow } from './ratelimit.ts';
import { CsgError, conditionsForMedication, fetchCarriers, fetchProduct, fetchQuestions, fetchRates, hasKey, searchConditions, searchMedications, usage } from './csg.ts';
import { buildRatesRequest, normalizeRates, validateInput } from './quote.ts';
import { sampleCarriers, sampleConditions, sampleMedications, sampleProduct, sampleQuestions, sampleRates } from './sample.ts';

const app = express();
// Behind a reverse proxy (nginx on the VPS), set TRUST_PROXY=1 so rate limits see the real visitor address.
if (process.env.TRUST_PROXY) app.set('trust proxy', Number(process.env.TRUST_PROXY) || 1);
app.disable('x-powered-by');
app.use(express.json({ limit: '100kb' }));

type Handler = (req: Request, res: Response) => Promise<void>;
const route = (handler: Handler) => (req: Request, res: Response, next: NextFunction) => handler(req, res).catch(next);

app.get('/api/config', (_req, res) => {
  res.json(appConfig);
});

// ---- Public routes for the client-facing form. No sign-in: the link's token is the key. ----

const MINUTE = 60 * 1000;
const quoteLine = (q: LastQuote) =>
  `Quoted: ${q.eligible} plan${q.eligible === 1 ? '' : 's'} likely eligible${q.lowestMonthly !== null ? `, from $${(q.lowestMonthly / 100).toFixed(2)} a month` : ''}.`;
const conditionsFor = async (term: string) =>
  hasKey() ? searchConditions(term) : sampleConditions.filter((c) => c.name.toLowerCase().includes(term.toLowerCase()));
const questionsFor = async (id: number) => (hasKey() ? fetchQuestions(id) : (sampleQuestions[id] ?? []));

/** Loads the form behind the link, or answers 404 / 429 and returns null. */
async function publicForm(req: Request, res: Response, max: number, windowMs: number) {
  const token = req.params.token;
  if (!allow(`${req.ip}:${req.method}:${req.route.path}`, max, windowMs)) {
    res.status(429).json({ error: 'Too many requests. Wait a minute and try again.' });
    return null;
  }
  const found = /^[A-Za-z0-9_-]{16,64}$/.test(token) ? await store.findFormByToken(token) : null;
  if (!found) res.status(404).json({ error: 'This form link is not active. Ask your agent for a new one.' });
  return found;
}

app.get(
  '/api/public/forms/:token',
  route(async (req, res) => {
    const found = await publicForm(req, res, 60, MINUTE);
    if (found) res.json({ name: found.form.name, fields: found.form.fields });
  }),
);

app.get(
  '/api/public/forms/:token/conditions',
  route(async (req, res) => {
    const found = await publicForm(req, res, 60, MINUTE);
    if (!found) return;
    const term = String(req.query.q ?? '').trim().slice(0, 60);
    res.json(term.length < 2 ? [] : await conditionsFor(term));
  }),
);

app.get(
  '/api/public/forms/:token/carriers',
  route(async (req, res) => {
    const found = await publicForm(req, res, 60, MINUTE);
    if (!found) return;
    const carriers = hasKey() ? await fetchCarriers() : sampleCarriers;
    res.json([...carriers.values()].map((c) => c.name));
  }),
);

app.get(
  '/api/public/forms/:token/conditions/:id/questions',
  route(async (req, res) => {
    const found = await publicForm(req, res, 60, MINUTE);
    if (!found) return;
    const id = Number(req.params.id);
    res.json(Number.isInteger(id) && id > 0 ? await questionsFor(id) : []);
  }),
);

app.post(
  '/api/public/forms/:token',
  route(async (req, res) => {
    const found = await publicForm(req, res, 10, 60 * MINUTE);
    if (!found) return;
    const parsed = parseSubmission(found.form, req.body);
    if (typeof parsed === 'string') {
      res.status(400).json({ error: parsed });
      return;
    }
    const created = await store.create(found.uid, { data: parsed.data, lastQuote: null }, parsed.intake);
    await store.patch(found.uid, created.id, { activity: logged(created, 'client', `Sent in the form "${found.form.name}".`) });
    res.status(201).json({ ok: true });
  }),
);

// Everything below needs a signed-in agent.
app.use('/api', requireUser);

app.get('/api/me', (req, res) => {
  res.json(req.me);
});

// ---- Our own team only: what the AI has learned, and how much it is used. ----
app.use('/api/admin', requireAdmin);
keepLedger(ledger);

const ADMIN_LIST = 3000;
app.get(
  '/api/admin/questions',
  route(async (_req, res) => {
    const list = await store.listQuestions(ADMIN_LIST);
    res.json({ questions: list.filter((q) => !q.anyHeading), capped: list.length === ADMIN_LIST });
  }),
);

app.put(
  '/api/admin/questions/:key',
  route(async (req, res) => {
    const settled = await settleQuestion(req.params.key, req.body, store);
    if (settled === null) res.status(404).json({ error: 'This question is no longer in the memory.' });
    else if (typeof settled === 'string') res.status(400).json({ error: settled });
    else res.json(settled);
  }),
);

app.delete(
  '/api/admin/questions/:key',
  route(async (req, res) => {
    if (await forgetQuestion(req.params.key, store)) res.status(204).end();
    else res.status(404).json({ error: 'This question is no longer in the memory.' });
  }),
);

async function aiStatus(): Promise<AiStatus> {
  const [controls, now, days] = await Promise.all([ledger.controls(), ledger.day(today()), ledger.days(14)]);
  const { used, limit } = usage();
  return { provider, models, controls, defaultLimit: DAILY_CALLS, today: now, days, csg: { live: hasKey(), used, limit: limit || null } };
}

app.get(
  '/api/admin/ai',
  route(async (_req, res) => {
    res.json(await aiStatus());
  }),
);

app.put(
  '/api/admin/ai',
  route(async (req, res) => {
    const controls = parseControls(req.body);
    if (typeof controls === 'string') {
      res.status(400).json({ error: controls });
      return;
    }
    await ledger.setControls(controls);
    res.json(await aiStatus());
  }),
);

app.get(
  '/api/forms',
  route(async (req, res) => {
    res.json(await store.listForms(req.uid!));
  }),
);

app.post(
  '/api/forms',
  route(async (req, res) => {
    res.status(201).json(await store.createForm(req.uid!, defaultForm()));
  }),
);

app.get(
  '/api/forms/:id',
  route(async (req, res) => {
    const form = await store.getForm(req.uid!, req.params.id);
    if (form) res.json(form);
    else res.status(404).json({ error: 'Form not found.' });
  }),
);

app.put(
  '/api/forms/:id',
  route(async (req, res) => {
    const body = parseFormBody(req.body);
    if (typeof body === 'string') {
      res.status(400).json({ error: body });
      return;
    }
    const form = await store.updateForm(req.uid!, req.params.id, body);
    if (form) res.json(form);
    else res.status(404).json({ error: 'Form not found.' });
  }),
);

app.delete(
  '/api/forms/:id',
  route(async (req, res) => {
    if (await store.removeForm(req.uid!, req.params.id)) res.status(204).end();
    else res.status(404).json({ error: 'Form not found.' });
  }),
);

app.get(
  '/api/clients',
  route(async (req, res) => {
    res.json(await store.list(req.uid!));
  }),
);

app.get(
  '/api/clients/:id',
  route(async (req, res) => {
    const client = await store.get(req.uid!, req.params.id);
    if (client) res.json(client);
    else res.status(404).json({ error: 'Client not found.' });
  }),
);

app.post(
  '/api/clients',
  route(async (req, res) => {
    const body = parseClientBody(req.body);
    if (typeof body === 'string') {
      res.status(400).json({ error: body });
      return;
    }
    const created = await store.create(req.uid!, body);
    let activity = logged(created, 'client', 'Client added.');
    if (body.lastQuote) activity = logged({ activity }, 'quote', quoteLine(body.lastQuote));
    res.status(201).json(await store.patch(req.uid!, created.id, { activity }));
  }),
);

app.put(
  '/api/clients/:id',
  route(async (req, res) => {
    const body = parseClientBody(req.body);
    if (typeof body === 'string') {
      res.status(400).json({ error: body });
      return;
    }
    const before = await store.get(req.uid!, req.params.id);
    const client = before && (await store.update(req.uid!, req.params.id, body));
    if (!client) {
      res.status(404).json({ error: 'Client not found.' });
      return;
    }
    const quoted = body.lastQuote && body.lastQuote.at !== before.lastQuote?.at;
    const activity = quoted
      ? logged(client, 'quote', quoteLine(body.lastQuote!))
      : JSON.stringify(before.data) !== JSON.stringify(client.data)
        ? logged(client, 'client', 'Intake answers updated.')
        : null;
    res.json(activity ? await store.patch(req.uid!, client.id, { activity }) : client);
  }),
);

// Notes, reminders and appointments.
/** Loads the client, applies the change and saves it with a line in the history. */
async function journal(req: Request, res: Response, change: (client: ClientRecord) => { fields: Partial<ClientRecord>; line: string } | string | null, missing: string) {
  const client = await store.get(req.uid!, req.params.id);
  const next = client && change(client);
  if (typeof next === 'string') {
    res.status(400).json({ error: next });
    return;
  }
  if (!client || !next) {
    res.status(404).json({ error: missing });
    return;
  }
  res.json(await store.patch(req.uid!, client.id, { ...next.fields, activity: logged(client, next.line.startsWith('Note') ? 'note' : 'task', next.line) }));
}

app.post(
  '/api/clients/:id/notes',
  route((req, res) =>
    journal(req, res, (client) => {
      const notes = addNote(client.notes ?? [], req.body);
      return typeof notes === 'string' ? notes : { fields: { notes }, line: 'Note added.' };
    }, 'Client not found.'),
  ),
);

app.delete(
  '/api/clients/:id/notes/:noteId',
  route((req, res) =>
    journal(req, res, (client) => {
      const notes = client.notes ?? [];
      return notes.some((n) => n.id === req.params.noteId) ? { fields: { notes: notes.filter((n) => n.id !== req.params.noteId) }, line: 'Note deleted.' } : null;
    }, 'Note not found.'),
  ),
);

app.post(
  '/api/clients/:id/tasks',
  route((req, res) =>
    journal(req, res, (client) => {
      const tasks = addTask(client.tasks ?? [], req.body);
      if (typeof tasks === 'string') return tasks;
      const added = tasks.find((t) => !(client.tasks ?? []).some((old) => old.id === t.id))!;
      return { fields: { tasks }, line: `${taskLabel(added)} set.` };
    }, 'Client not found.'),
  ),
);

app.put(
  '/api/clients/:id/tasks/:taskId',
  route((req, res) =>
    journal(req, res, (client) => {
      const tasks = setTaskDone(client.tasks ?? [], req.params.taskId, req.body);
      if (!tasks || typeof tasks === 'string') return tasks;
      const task = tasks.find((t) => t.id === req.params.taskId)!;
      return { fields: { tasks }, line: `${taskLabel(task)} ${task.done ? 'marked done' : 'reopened'}.` };
    }, 'Reminder not found.'),
  ),
);

app.delete(
  '/api/clients/:id/tasks/:taskId',
  route((req, res) =>
    journal(req, res, (client) => {
      const task = (client.tasks ?? []).find((t) => t.id === req.params.taskId);
      return task ? { fields: { tasks: client.tasks!.filter((t) => t.id !== task.id) }, line: `${taskLabel(task)} deleted.` } : null;
    }, 'Reminder not found.'),
  ),
);

app.put(
  '/api/clients/:id/medical',
  route(async (req, res) => {
    const medical = parseMedical(req.body);
    if (typeof medical === 'string') {
      res.status(400).json({ error: medical });
      return;
    }
    const client = await store.get(req.uid!, req.params.id);
    if (client) res.json(await store.patch(req.uid!, client.id, { medical, activity: logged(client, 'medical', 'Medical profile updated.') }));
    else res.status(404).json({ error: 'Client not found.' });
  }),
);

// Applications: started when the agent clicks Apply, then updated by hand as the carrier decides.
app.post(
  '/api/clients/:id/applications',
  route(async (req, res) => {
    const input = parseApplicationInput(req.body);
    if (typeof input === 'string') {
      res.status(400).json({ error: input });
      return;
    }
    const client = await store.get(req.uid!, req.params.id);
    if (!client) {
      res.status(404).json({ error: 'Client not found.' });
      return;
    }
    const next = addApplication(client.applications ?? [], input);
    if (typeof next === 'string') res.status(400).json({ error: next });
    else res.status(201).json(await store.patch(req.uid!, client.id, { applications: next, activity: logged(client, 'application', `Application started with ${input.carrier} ${input.plan}.`) }));
  }),
);

app.put(
  '/api/clients/:id/applications/:appId',
  route(async (req, res) => {
    const change = parseApplicationChange(req.body);
    if (typeof change === 'string') {
      res.status(400).json({ error: change });
      return;
    }
    const client = await store.get(req.uid!, req.params.id);
    const next = client && changeApplication(client.applications ?? [], req.params.appId, change);
    if (!client || !next) {
      res.status(404).json({ error: 'Application not found.' });
      return;
    }
    const was = client.applications!.find((a) => a.id === req.params.appId)!;
    const line = was.status === change.status ? `Application with ${was.carrier} ${was.plan} updated.` : `Application with ${was.carrier} ${was.plan} marked ${change.status}.`;
    res.json(await store.patch(req.uid!, client.id, { applications: next, activity: logged(client, 'application', line) }));
  }),
);

app.delete(
  '/api/clients/:id/applications/:appId',
  route(async (req, res) => {
    const client = await store.get(req.uid!, req.params.id);
    const list = client?.applications ?? [];
    const gone = list.find((a) => a.id === req.params.appId);
    if (!client || !gone) res.status(404).json({ error: 'Application not found.' });
    else res.json(await store.patch(req.uid!, client.id, { applications: list.filter((a) => a !== gone), activity: logged(client, 'application', `Application with ${gone.carrier} ${gone.plan} removed.`) }));
  }),
);

// Doctor, pharmacy and medicine search from public directories.
const MILES = [5, 10, 25, 50];
function directoryQuery(req: Request, res: Response) {
  if (!allow(`directory:${req.uid}`, 30, MINUTE)) {
    res.status(429).json({ error: 'Too many searches. Wait a minute and try again.' });
    return null;
  }
  const miles = Number(req.query.miles);
  return {
    q: String(req.query.q ?? '').slice(0, 80),
    zip: String(req.query.zip ?? ''),
    miles: MILES.includes(miles) ? miles : 10,
  };
}

app.get(
  '/api/directory/providers',
  route(async (req, res) => {
    const query = directoryQuery(req, res);
    if (query) res.json(await searchProviders(query.q, req.query.by === 'specialty' ? 'specialty' : req.query.by === 'organization' ? 'organization' : 'name', query.zip, query.miles));
  }),
);

app.get(
  '/api/directory/pharmacies',
  route(async (req, res) => {
    const query = directoryQuery(req, res);
    if (query) res.json(await searchPharmacies(query.q, query.zip, query.miles));
  }),
);

app.get(
  '/api/directory/drugs',
  route(async (req, res) => {
    const query = directoryQuery(req, res);
    if (query) res.json(await searchDrugs(query.q));
  }),
);

app.delete(
  '/api/clients/:id',
  route(async (req, res) => {
    if (await store.remove(req.uid!, req.params.id)) res.status(204).end();
    else res.status(404).json({ error: 'Client not found.' });
  }),
);

app.get(
  '/api/conditions',
  route(async (req, res) => {
    const term = String(req.query.q ?? '').trim().slice(0, 60);
    if (term.length < 2) {
      res.json([]);
      return;
    }
    res.json(await conditionsFor(term));
  }),
);

app.get(
  '/api/conditions/:id/questions',
  route(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Unknown condition.' });
      return;
    }
    res.json(await questionsFor(id));
  }),
);

// Medicines: the names CSG knows, and the conditions carriers read into each one.
app.get(
  '/api/medications',
  route(async (req, res) => {
    const term = String(req.query.q ?? '').trim().slice(0, 60);
    if (!allow(`meds:${req.uid}`, 40, MINUTE)) res.status(429).json({ error: 'Too many searches. Wait a minute and try again.' });
    else if (term.length < 3) res.json([]);
    else if (hasKey()) res.json(await searchMedications(term));
    else res.json(Object.keys(sampleMedications).filter((name) => name.toLowerCase().includes(term.toLowerCase())));
  }),
);

app.post(
  '/api/medications/conditions',
  route(async (req, res) => {
    const clean = (v: unknown) => (typeof v === 'string' ? v.trim().slice(0, 200) : '');
    const drug = clean(req.body?.drug);
    const others = Array.isArray(req.body?.others) ? (req.body.others as unknown[]).map(clean).filter(Boolean).slice(0, 30) : [];
    if (!drug) res.status(400).json({ error: 'Choose a medicine.' });
    else if (hasKey()) res.json(await conditionsForMedication(drug, others));
    else res.json(sampleConditions.filter((c) => (sampleMedications[drug] ?? []).includes(c.id)));
  }),
);

app.get(
  '/api/plans/:productId',
  route(async (req, res) => {
    const id = Number(req.params.productId);
    if (!Number.isInteger(id) || id <= 0) res.status(400).json({ error: 'Unknown plan.' });
    else if (!allow(`plans:${req.uid}`, 60, MINUTE)) res.status(429).json({ error: 'Too many requests. Wait a minute and try again.' });
    else res.json(hasKey() ? await fetchProduct(id) : sampleProduct(id));
  }),
);

/** Carrier names and agent sites, for the Learning page. */
app.get(
  '/api/carriers',
  route(async (_req, res) => {
    const carriers = hasKey() ? await fetchCarriers() : sampleCarriers;
    res.json(
      [...carriers.values()]
        .map((c) => ({ name: c.name, amBest: c.am_best && c.am_best !== 'n/a' ? c.am_best : null, portalUrl: c.resource_url || null }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    );
  }),
);

app.get('/api/zip/:zip', (req, res) => {
  const found = /^\d{5}$/.test(req.params.zip) ? zipcodes.lookup(req.params.zip) : undefined;
  if (found) res.json({ state: found.state, city: found.city });
  else res.status(404).json({ error: 'That ZIP code was not found.' });
});

app.get(
  '/api/settings',
  route(async (req, res) => {
    res.json(await store.getSettings(req.uid!));
  }),
);

app.put(
  '/api/settings',
  route(async (req, res) => {
    const raw = (req.body ?? {}) as { appointed?: unknown; notify?: Record<string, unknown> };
    if (!Array.isArray(raw.appointed) || raw.appointed.length > 300 || raw.appointed.some((n) => typeof n !== 'string' || n.length > 200)) {
      res.status(400).json({ error: 'The carrier list is not valid.' });
      return;
    }
    const on = (key: string) => raw.notify?.[key] !== false;
    const settings: AgentSettings = {
      appointed: [...new Set(raw.appointed as string[])].sort(),
      notify: { forms: on('forms'), tasks: on('tasks'), stale: on('stale'), placed: on('placed') },
    };
    res.json(await store.setSettings(req.uid!, settings));
  }),
);

// The extension asks what a carrier page's questions mean. It sends wording and choices only, never a client's details.
app.post(
  '/api/questions/match',
  route(async (req, res) => {
    const body = parseMatchBody(req.body);
    if (typeof body === 'string') res.status(400).json({ error: body });
    else if (!allow(`questions:${req.uid}`, 40, MINUTE)) res.status(429).json({ error: 'Too many pages at once. Wait a minute and try again.' });
    else res.json(await matchQuestions(body.host, body.questions, store, aiReady() && !(await ledger.controls()).paused ? readQuestions : null));
  }),
);

app.post(
  '/api/questions/learn',
  route(async (req, res) => {
    const body = parseLearnBody(req.body);
    if (typeof body === 'string') res.status(400).json({ error: body });
    else if (!allow(`learn:${req.uid}`, 60, MINUTE)) res.status(429).json({ error: 'Too many changes at once. Wait a minute and try again.' });
    else {
      const { status } = await learnQuestion(req.uid!, body.host, body.question, body.topic, store);
      res.json({ status });
    }
  }),
);

app.post(
  '/api/quotes',
  route(async (req, res) => {
    const input = req.body as QuoteInput;
    const problem = validateInput(input);
    if (problem) {
      res.status(400).json({ error: problem });
      return;
    }
    if (!hasKey()) {
      res.json(normalizeRates(sampleRates(input), sampleCarriers, true));
      return;
    }
    const rates = await fetchRates(buildRatesRequest(input));
    // Without the carrier list the plans still show, named by carrier number.
    const carriers = await fetchCarriers().catch((err) => {
      console.error('Carrier list failed:', err instanceof Error ? err.message : err);
      return new Map();
    });
    const { used, limit } = usage();
    const result = normalizeRates(rates, carriers);
    // Counts only, never the answers: enough to tell "CSG sent nothing" from "we dropped it" from "all declined".
    const n = (list: unknown) => (Array.isArray(list) ? list.length : 0);
    console.log(
      `CSG rates (${input.product ?? 'fex'}, by ${input.premium !== undefined ? 'premium' : 'coverage'}): ` +
        `${n(rates.eligible)} eligible, ${n(rates.alternative)} alternative, ${n(rates.ineligible)} ineligible, ${n(rates.unknown)} unknown. ` +
        `Shown: ${result.eligible.length} eligible, ${result.alternative?.length ?? 0} close matches, ${result.declined.length} not eligible.`,
    );
    res.json({ ...result, ...(limit ? { usage: { used, limit } } : {}) });
  }),
);

// In production the same server also serves the built front end.
const dist = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist');
if (existsSync(dist)) {
  app.use(express.static(dist));
  app.get(/^\/(?!api\/).*/, (_req, res) => res.sendFile(path.join(dist, 'index.html')));
}

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  // Log the failure but never the request body: it holds health answers.
  console.error(err instanceof Error ? err.message : err);
  if (err instanceof DirectoryError) {
    res.status(err.status).json({ error: err.message });
    return;
  }
  const message = err instanceof CsgError ? err.message : 'Something went wrong on the server.';
  res.status(502).json({ error: message });
});

const port = Number(process.env.PORT ?? 3001);
// Local mode has no sign-in, so it only answers requests from this machine.
const host = localMode ? '127.0.0.1' : '0.0.0.0';
app.listen(port, host, () => {
  const data = hasKey() ? 'live CSG data' : 'sample data, no CSG_API_KEY';
  const signIn = localMode ? 'LOCAL MODE: no sign-in, clients are not saved' : 'Firebase sign-in';
  const ai = provider === 'gemini' ? 'AI matching on: Gemini' : provider === 'claude' ? 'AI matching on: Claude' : 'AI matching off, no AI key';
  console.log(`Server on http://localhost:${port} (${data}; ${signIn}; ${ai})`);
});
