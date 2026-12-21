# zul-IntegrityConnect

Quoting platform for life-insurance agents. So far it has two screens:

- **New quote**: the agent enters the client, coverage and health conditions once.
- **Compare plans**: every final expense plan the client is likely eligible for, lowest price first, plus the plans that are not likely eligible and why.

Prices and eligibility come from the CSG Actuarial API.

## Run it

```bash
npm install
```

```bash
cp .env.example .env
```

```bash
npm run dev
```

Open http://localhost:5173.

Put the CSG key in `.env` as `CSG_API_KEY`. Without a key the app runs on made-up sample data and says so on the plans screen. The key is only read by the server and is never sent to the browser. Do not commit `.env`.

## Deploy (VPS)

```bash
npm run build
```

```bash
npm start
```

`npm start` serves both the API and the built front end on `PORT` (default 3001). Set `CSG_API_KEY` in the server's environment.

## Checks

```bash
npm test
```

```bash
npm run typecheck
```

## Layout

| Path | What it is |
|---|---|
| `server/index.ts` | API routes: condition search, follow-up questions, quotes |
| `server/csg.ts` | CSG sign-in, token reuse, carrier and question caching |
| `server/quote.ts` | Turns our form into a CSG request and the CSG response into plans |
| `server/sample.ts` | Made-up data used when there is no key |
| `src/pages/NewQuote.tsx` | New quote screen |
| `src/pages/Plans.tsx` | Compare plans screen |
| `shared/types.ts` | Types used by both sides |
| `scripts/csg_trial_test.py` | Standalone script from the CSG trial |

## Not built yet

- Sign-in. The API routes are open, so do not expose this server publicly yet.
- Saving clients and quotes (nothing is stored; the form lives in memory).
- Medication search, Term and IUL quoting, plan details, side-by-side compare.
- Carrier hand-off: **Apply** opens the carrier's agent site; the autofill extension comes later.
