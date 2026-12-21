import express, { type NextFunction, type Request, type Response } from 'express';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { QuoteInput } from '../shared/types.ts';
import { CsgError, fetchCarriers, fetchQuestions, fetchRates, hasKey, searchConditions } from './csg.ts';
import { buildRatesRequest, normalizeRates, validateInput } from './quote.ts';
import { sampleCarriers, sampleConditions, sampleQuestions, sampleRates } from './sample.ts';

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '100kb' }));

type Handler = (req: Request, res: Response) => Promise<void>;
const route = (handler: Handler) => (req: Request, res: Response, next: NextFunction) => handler(req, res).catch(next);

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
app.listen(port, () => {
  console.log(`Server on http://localhost:${port} (${hasKey() ? 'live CSG data' : 'sample data, no CSG_API_KEY'})`);
});
