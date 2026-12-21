import express, { type NextFunction, type Request, type Response } from 'express';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { QuoteInput } from '../shared/types.ts';
import { appConfig, localMode, requireUser, store } from './auth.ts';
import { addApplication, changeApplication, parseApplicationChange, parseApplicationInput } from './applications.ts';
import { parseClientBody } from './clients.ts';
import { DirectoryError, searchDrugs, searchPharmacies, searchProviders } from './directory.ts';
import { parseMedical } from './medical.ts';
import { defaultForm, parseFormBody, parseSubmission } from './forms.ts';
import { allow } from './ratelimit.ts';
import { CsgError, fetchCarriers, fetchQuestions, fetchRates, hasKey, searchConditions, usage } from './csg.ts';
import { buildRatesRequest, normalizeRates, validateInput } from './quote.ts';
import { sampleCarriers, sampleConditions, sampleQuestions, sampleRates } from './sample.ts';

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
    await store.create(found.uid, { data: parsed.data, lastQuote: null }, parsed.intake);
    res.status(201).json({ ok: true });
  }),
);

// Everything below needs a signed-in agent.
app.use('/api', requireUser);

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
    if (typeof body === 'string') res.status(400).json({ error: body });
    else res.status(201).json(await store.create(req.uid!, body));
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
    const client = await store.update(req.uid!, req.params.id, body);
    if (client) res.json(client);
    else res.status(404).json({ error: 'Client not found.' });
  }),
);

app.put(
  '/api/clients/:id/medical',
  route(async (req, res) => {
    const medical = parseMedical(req.body);
    if (typeof medical === 'string') {
      res.status(400).json({ error: medical });
      return;
    }
    const client = await store.setMedical(req.uid!, req.params.id, medical);
    if (client) res.json(client);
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
    else res.status(201).json(await store.setApplications(req.uid!, client.id, next));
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
    if (!client || !next) res.status(404).json({ error: 'Application not found.' });
    else res.json(await store.setApplications(req.uid!, client.id, next));
  }),
);

app.delete(
  '/api/clients/:id/applications/:appId',
  route(async (req, res) => {
    const client = await store.get(req.uid!, req.params.id);
    const list = client?.applications ?? [];
    if (!client || !list.some((a) => a.id === req.params.appId)) res.status(404).json({ error: 'Application not found.' });
    else res.json(await store.setApplications(req.uid!, client.id, list.filter((a) => a.id !== req.params.appId)));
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
    if (query) res.json(await searchProviders(query.q, req.query.by === 'specialty' ? 'specialty' : 'name', query.zip, query.miles));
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
    res.json({ ...normalizeRates(rates, carriers), ...(limit ? { usage: { used, limit } } : {}) });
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
  console.log(`Server on http://localhost:${port} (${data}; ${signIn})`);
});
