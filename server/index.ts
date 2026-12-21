import express, { type NextFunction, type Request, type Response } from 'express';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { QuoteInput } from '../shared/types.ts';
import { appConfig, localMode, requireUser, store } from './auth.ts';
import { parseClientBody } from './clients.ts';
import { CsgError, fetchCarriers, fetchQuestions, fetchRates, hasKey, searchConditions } from './csg.ts';
import { buildRatesRequest, normalizeRates, validateInput } from './quote.ts';
import { sampleCarriers, sampleConditions, sampleQuestions, sampleRates } from './sample.ts';

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '100kb' }));

type Handler = (req: Request, res: Response) => Promise<void>;
const route = (handler: Handler) => (req: Request, res: Response, next: NextFunction) => handler(req, res).catch(next);

app.get('/api/config', (_req, res) => {
  res.json(appConfig);
});

// Everything below needs a signed-in agent.
app.use('/api', requireUser);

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
    if (!hasKey()) {
      res.json(sampleConditions.filter((c) => c.name.toLowerCase().includes(term.toLowerCase())));
      return;
    }
    res.json(await searchConditions(term));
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
    res.json(hasKey() ? await fetchQuestions(id) : (sampleQuestions[id] ?? []));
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
    const [rates, carriers] = await Promise.all([fetchRates(buildRatesRequest(input)), fetchCarriers()]);
    res.json(normalizeRates(rates, carriers));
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
