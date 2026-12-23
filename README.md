# zul-IntegrityConnect

Quoting platform for life-insurance agents. So far it has:

- **Sign in**: each agent signs in with email and password (Firebase Authentication).
- **Dashboard**: what needs the agent's attention (client forms to review, unfinished intakes), counts, and recent activity.
- **Clients**: the agent's saved clients, with a profile for each. Agents only see their own.
- **New quote**: the agent picks the product (final expense, simplified issue term, simplified issue IUL) and enters the client once. Quote by coverage amount or by monthly premium, by date of birth or age, by state or ZIP code, and narrow by coverage type, payment type and rate class. Searching a medication shows the conditions it points to. A quote with a name on it is saved as a client; a half-filled intake can be saved and finished later.
- **Quick quote**: prices from age, state, sex and tobacco alone, with no health check. The answers carry over into a full quote.
- **Forms**: the agent builds an intake form and sends the client a link. The client fills it in on their phone with no sign-in, and the answers arrive as a new client ready to quote.
- **Plans**: every plan the client is likely eligible for, lowest price first, with how many were found and how many the filters hide. Each plan opens its policy info (rate class, coverage range, issue ages, commission notes, payment types). Tick two or three to compare side by side. Agents mark the carriers they are appointed with and can show only those. Plans that are not likely eligible are listed with the reason.
- **Client page**: reminders and appointments, notes, a history of what changed, applications, and a medical profile with conditions, prescriptions, providers and pharmacies.
- **Calendar, Production, Reports**: every client's reminders by week, applications and placed premium with a CSV download, and how far clients get from added to placed.
- **Marketing, Learning, Notifications**: form links and message templates to copy, how-to guides and carrier agent sites, and a bell for filled-in forms, due reminders, waiting applications and placed policies.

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

A demo key allows 50 requests in total. Set `CSG_REQUEST_LIMIT=50` in `.env` and the app counts every request, shows the count on the plans screen, and stops before the key runs out. Carriers, health questions, condition searches and repeated quotes are kept in `.cache/` so restarting the server does not spend requests again. The first real quote costs about ten requests (it loads the carrier list); later ones cost one or two.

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

## Applications

Clicking Apply on a plan adds an application to that client's page (carrier, plan, monthly price, coverage, date). The agent then updates its status by hand: Started, Submitted to carrier, Approved, Policy placed, Declined or Withdrawn, with an optional policy number and note. The dashboard counts applications in progress and policies placed, and asks for a status update when an application has sat at Started for two days. Statuses are not read from carriers: CSG has no application data. Applications are not recorded for unsaved clients or for sample plans.

## Medical profile

A client's page lists their prescriptions, providers and pharmacies. Each has an Add button that opens a search:

- Providers and pharmacies come from the NPI Registry, the public U.S. provider directory. Search by doctor's name, clinic or hospital, or specialty, with ZIP code and distance (5 to 50 miles). Mail-order pharmacies are added by name.
- Medicine names and strengths come from RxTerms (National Library of Medicine).

Both are free and need no key. Only the search words and the ZIP code are sent; nothing about the client is. The server must be able to reach `npiregistry.cms.hhs.gov` and `clinicaltables.nlm.nih.gov`. Distances are between ZIP code centres, so they are approximate. This is for the agent's records: it is not sent to CSG and does not change quotes.

## Client forms

A new form starts with every question a quote needs, then optional blocks for the carrier's application: contact, beneficiaries, existing insurance, payment day, work and lifestyle, and health history. They are the same blocks as **For the application** on the agent's quote form, and an older form can add them in the builder. The agent can reword, reorder, make optional or remove them (first and last name always stay), and add their own questions: short text, yes or no, dropdown, or date. Answers to the agent's own questions are saved on the client but do not change the quote.

Each form has one link, `/f/{token}`, that can be sent to any number of clients. The token is random and cannot be guessed; deleting the form turns the link off. Because the link needs no sign-in, its routes are rate limited per visitor address (10 submissions an hour). If the server sits behind nginx or another proxy, set `TRUST_PROXY=1` in `.env` so the limit sees each visitor's real address instead of the proxy's.

## Autofill extension

The `extension/` folder is a Chrome and Edge extension. When the agent clicks **Apply** on a plan, the platform hands the client's basic details to the extension. On the carrier's application page the agent clicks the extension icon and **Fill this application** once. Each next page is then filled as they reach it.

Build it:

```bash
npm run build:extension
```

Install it for testing: open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and choose the `extension` folder. Then try the practice forms below.

Before using it with the deployed platform, replace `https://your-platform-domain.example/*` in `extension/manifest.json` with the platform's real address and rebuild.

How it behaves:

- It fills the quote's own details (name, date of birth, age, state, sex, tobacco, height, weight, coverage, product) and what is under **For the application** on the quote form: contact, birthplace, citizenship, beneficiaries, owner, existing and pending policies, policies someone else owns, replacement, payment day, occupation, lifestyle and health history (`shared/details.ts`).
- "Select all that apply" health lists are ticked from the health history. "None of the above" is ticked only when every choice in the list is a clear No; otherwise the popup names the choices to decide with the client.
- Yes or no health and lifestyle questions in plain wording (drugs, alcohol, HIV, suicide, hospital stays, tests still waiting) are read by our own rules, so they fill even when the AI is off or at its limit. Only wordings the rules do not fully understand go to the AI.
- "When was the last surgery?" is answered from the date of that event in the health history.
- Whether the new policy replaces another is worked out from the policies listed, so the two answers on the carrier's page agree.
- It fills first and the agent checks after. Known fields get a blue outline. Best readings get an amber one and are listed under **Check**, with **Change** beside each and **The rest are right** below.
- It only fills empty fields, never submits, and lists what it filled, what to check and what it left alone, with the reason. An answer missing from the form is left blank, never guessed.
- It never touches Social Security numbers, bank or card details, signatures, sign-ins, authorisations or the producer's own statements. For a producer question about existing insurance it shows what the client said and the agent picks the answer. These questions are recognised in code and are not sent to the server or the AI.
- One click on **Fill this application** covers that tab on that carrier's site only. Pages after it are filled when they load or when new questions appear. It ends when the agent presses **Stop**, closes the tab, leaves the site, changes client, or after two hours. It has no standing access to any carrier site and never sees carrier logins.
- A note on the page and the number on the icon say how many answers still need checking. **Show next** goes to the next one. Answers left unchecked on earlier pages stay listed in the popup. It never presses Next or Submit.
- A field the agent empties stays empty, also when they come back to that page.
- The client is held in memory only, for at most two hours, and is wiped when the browser closes or the agent clicks **Clear this client**. A new client replaces the old one, and one that cannot be read clears it.
- A quote made by age has no date of birth, so that is left for the agent. The tobacco answer covers the last 12 months, so a question about another period is left too unless that answer settles it.

### How it learns

For each unanswered question on the page, the cheapest way that works is used:

1. **Memory.** The same wording, heading and choices were confirmed before. Filled, no AI.
2. **Our rules** (`extension/src/match.ts`). "Desired coverage" is the coverage amount. Filled, no AI.
3. **Not confirmed yet.** Seen before, seen under another heading, or a common wording from 15 carriers' public applications (`server/formWordings.ts`). Filled and marked for checking until an agent approves it.
4. **AI** (`server/ai.ts`). A low-cost model reads the question; only what it is unsure about goes to a stronger one. The answer is saved, so the same question is not paid for again, and the field is filled and marked for checking.

What an agent confirms is shared with every agent. **Change** beside a filled field corrects it, and two agents who disagree put it back to "check". If a carrier changes a page, only the changed questions count as new.

The memory (`questions` in Firestore, `.cache/questions.json` in local mode) holds what a question *means*, never a client's answer. The client's name, and anything that looks like a date, phone number, email or long number, is taken out of a question before it leaves the page.

**Health questions** are worked out from the health history and its dates (`shared/health.ts`), for the period each carrier asks about, and always marked for checking. If any condition was not asked about, a date is missing, or the question has an exception that could matter, nothing is filled and the agent answers in the popup. That answer is kept with the held client. When another page asks the same thing, the earlier answer is shown next to it, but only if the conditions, the time period, what happened and every exception are the same. The time period the AI reports is checked against the words on the page. Without the AI, only identical wording counts as the same.

The extension has no sign-in of its own. It asks through the open platform tab, so keep that tab open and signed in. Without it only our rules are used.

### Turning on the AI

It works without AI: unknown questions are listed and the agent says what they ask for. To turn AI on, put one key in `.env` and restart. The start-up line says which AI is on.

- **Gemini** (`GEMINI_API_KEY`, from aistudio.google.com) has a free tier, for testing with the practice forms. On it Google may use what is sent to improve its products and people may read it, and only a small number of calls a day are allowed. Move to a paid plan or to Claude before using real carrier pages.
- **Claude** (`ANTHROPIC_API_KEY`, from platform.claude.com). On a development machine `ant auth login` with `ANTHROPIC_PROFILE=default` in `.env` also works; ant CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart. The stronger model needs an account with 30-day data retention.

If both are set Claude is used, unless `AI_PROVIDER=gemini`. What has been learned is kept when you switch. `AI_DAILY_CALLS` caps the calls per day. Each call is logged with its size, never its content.

The AI has one job, and code holds it to that:

- It is given question wording and choices only, and no tools. It cannot see, fill or submit a page.
- It must pick from a fixed list of topics in a fixed format. A reply in any other shape is dropped.
- A name, date or amount is refused as the meaning of a yes/no question.
- For health questions, the time period and every exception it reports must be in the question's own words, or the reading is not used to match other questions.
- An answer it is unsure of is not shown as a guess. The agent is asked instead.
- It only says what a question means. The value filled in always comes from the client's saved answers, and the agent is asked to check it.

### Admin

**Admin** in the top bar is for your own team. List their emails in `ADMIN_EMAILS` in `.env` and restart; nobody can be made an admin from inside the app. Each of them must prove the email is theirs once, by using "Forgot password" and the link it sends. In local mode Admin is always open, because only this computer can reach it.

- **Learned questions**: what each carrier question was taken to mean. **Needs review** holds disagreements between agents first, then what the AI suggested. Health questions have their own list and need no approval, because their answers come from the client's form and are checked by the agent every time. **Old field codes** can be forgotten in one go. **Settle for all agents** fixes the meaning; an agent who disagrees later is listed for review and changes nothing. **Forget** makes it count as new. For a health question you can also stop its reading from being matched to other questions.
- **AI use and limits**: calls, tokens and failures by day, CSG requests used, a daily limit, and a switch to pause the AI. Counts are kept in `aiUsage` and `config/ai` in Firestore, or `.cache/ai.json` in local mode.

### Practice forms

With `npm run dev` running, open `http://localhost:5173/extension/demo/practice.html`. They are made up and send nothing anywhere. No real carrier application has been checked yet. Before using this on one, check that the carrier's terms allow automated filling.

Where a carrier's form needs exact mappings, add them in `extension/src/carriers.ts`; the file explains how. To collect the field names, open the form, open the extension and click **Copy this page's fields**. That copies how each field is named, what choices it offers and the kind of elements around it, never what is typed into it. If the popup shows a code such as `drug_abuse_yes_no` in place of a question, add the question under `questions` in the same file.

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
| `server/forms.ts`, `server/ratelimit.ts` | Form and submission checks, limits on the public form routes |
| `server/quote.ts` | Turns our form into a CSG request and the CSG response into plans |
| `server/sample.ts` | Made-up data used when there is no key |
| `src/pages/Dashboard.tsx`, `src/dashboard.ts` | Dashboard and the logic behind its counts |
| `src/pages/SignIn.tsx`, `Clients.tsx`, `ClientProfile.tsx` | Sign-in, client list, client profile |
| `src/pages/Forms.tsx`, `FormEditor.tsx`, `PublicForm.tsx` | Forms list, form builder, the form the client fills in |
| `src/pages/Quote.tsx`, `NewQuote.tsx` | New quote screen and saving |
| `src/pages/Plans.tsx` | Compare plans screen |
| `shared/types.ts` | Types used by both sides |
| `extension/src/match.ts` | Decides which client detail a carrier field is asking for |
| `extension/src/scan.ts`, `fill.ts` | Reads the questions on a carrier page, and fills it |
| `shared/questions.ts` | What is never filled, and when two health questions are the same |
| `server/questions.ts`, `server/ai.ts` | Learned questions, and the AI for new ones |
| `src/pages/Admin.tsx`, `server/aiLedger.ts` | The admin pages, and how much the AI is used |
| `src/plugin.ts` | Passes the extension's lookups to the server |
| `extension/src/carriers.ts` | Exact per-carrier field mappings (empty for now) |
| `scripts/csg_trial_test.py` | Standalone script from the CSG trial |

## Not built yet

- Reading application status from carriers (the agent updates it by hand), commissions, documents.
- Fully underwritten term and IUL (the CSG rates API prices simplified issue products only).
- Calendar sync with Google or Outlook, and notifications by email or text.
- Sending the form link by text or email from the platform (the agent copies the link for now).
- Per-carrier field mappings for the extension, and publishing it to the Chrome Web Store.
