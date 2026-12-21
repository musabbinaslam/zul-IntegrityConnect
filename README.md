# zul-IntegrityConnect

Quoting platform for life-insurance agents. So far it has:

- **Sign in**: each agent signs in with email and password (Firebase Authentication).
- **Clients**: the agent's saved clients, with a profile for each. Agents only see their own.
- **New quote**: the agent enters the client, coverage and health conditions once. A quote with a name on it is saved as a client; a half-filled intake can be saved and finished later.
- **Compare plans**: every final expense plan the client is likely eligible for, lowest price first, plus the plans that are not likely eligible and why.

Prices and eligibility come from the CSG Actuarial API. Clients are stored in Firestore.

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

## Set up Firebase

Until this is done the app runs in **local mode**: no sign-in, clients kept in memory only, and the server only answers requests from the same machine.

1. In the Firebase console, open your project. Under **Authentication > Sign-in method**, turn on **Email/Password**.
2. Under **Firestore Database**, create a database if there is none.
3. Under **Project settings > General > Your apps**, add a web app and copy `projectId`, `apiKey` and `appId` into `.env` as `FIREBASE_PROJECT_ID`, `FIREBASE_WEB_API_KEY` and `FIREBASE_APP_ID`.
4. Under **Project settings > Service accounts**, generate a new private key. Keep the file outside the repo and set `GOOGLE_APPLICATION_CREDENTIALS` in `.env` to its path. This file is a secret: never commit or share it.
5. Publish `firestore.rules` (it denies all direct access; only the server reads and writes).
6. Add each agent under **Authentication > Users > Add user**. There is no public sign-up.

Clients are stored at `agents/{agent id}/clients/{client id}` and include health answers, so check your compliance requirements (for example a Google Cloud BAA) before storing real client data.

## Deploy (VPS)

```bash
npm run build
```

```bash
npm start
```

`npm start` serves both the API and the built front end on `PORT` (default 3001). It refuses to start unless Firebase is configured, so the app is never public without sign-in. Put it behind HTTPS.

## Autofill extension

The `extension/` folder is a Chrome and Edge extension. When the agent clicks **Apply** on a plan, the platform hands the client's basic details to the extension. On the carrier's application page the agent clicks the extension icon and **Fill this page**.

Build it:

```bash
npm run build:extension
```

Install it for testing: open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and choose the `extension` folder. Try it on the practice form at `extension/demo/carrier-form.html`.

Before using it with the deployed platform, replace `https://your-platform-domain.example/*` in `extension/manifest.json` with the platform's real address and rebuild.

How it behaves:

- It fills name, date of birth, age, state, sex, tobacco, height, weight and coverage amount. Health answers are not handed over or filled.
- It only fills empty fields, never submits, and lists what it filled and what it left alone.
- It leaves alone anything about another person (beneficiary, owner, payor, agent) and never touches passwords, SSN, email, phone, address or payment fields.
- It can only read a carrier page at the moment the agent clicks **Fill this page** on that tab. It has no standing access to any carrier site and never sees carrier logins.
- The client is held in memory only, for at most two hours, and is wiped when the browser closes or the agent clicks **Clear this client**.

Field matching is general (it reads labels and field names), so it has not been checked against any real carrier application. Where a carrier's form is not recognised, add exact mappings in `extension/src/carriers.ts`; the file explains how.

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
| `server/auth.ts` | Checks the Firebase sign-in on every API request |
| `server/store.ts`, `server/clients.ts` | Client storage (Firestore) and input checks |
| `server/quote.ts` | Turns our form into a CSG request and the CSG response into plans |
| `server/sample.ts` | Made-up data used when there is no key |
| `src/pages/SignIn.tsx`, `Clients.tsx`, `ClientProfile.tsx` | Sign-in, client list, client profile |
| `src/pages/Quote.tsx`, `NewQuote.tsx` | New quote screen and saving |
| `src/pages/Plans.tsx` | Compare plans screen |
| `shared/types.ts` | Types used by both sides |
| `extension/src/match.ts` | Decides which client detail a carrier field is asking for |
| `extension/src/fill.ts` | Fills the carrier page |
| `extension/src/carriers.ts` | Exact per-carrier field mappings (empty for now) |
| `scripts/csg_trial_test.py` | Standalone script from the CSG trial |

## Not built yet

- Dashboard, medical profile tabs (prescriptions, providers, pharmacy), documents.
- Medication search, Term and IUL quoting, plan details, side-by-side compare.
- Form builder and the client-facing form.
- Per-carrier field mappings for the extension, and publishing it to the Chrome Web Store.
