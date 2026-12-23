# ApexOS — Autonomous AI Company

ApexOS is a command center for running a company staffed by AI
employees: departments, an org chart of AI executives and specialists,
projects, client orders, tasks, internal messages, a founder Approval
Center for sensitive actions, finance tracking, research reports and a
daily report — all under one founder's control.

**Honesty first:** Phase 1 is a real, working in-browser application.
It is *not* yet a fleet of true LLM agents — that arrives in Phase 2
when the backend in this repo (`worker.js` + `schema.sql`) is deployed
and connected. Nothing in Phase 1 pretends otherwise: the local
planner is labelled as local, sample/demo data is labelled, and
backend features show a clear "not configured" state until connected.

## Phase 1 — what's real today

- **In-browser company engine** — departments, employees, projects,
  orders, tasks, messages, approvals, finance and research all work
  as a coherent local application (create, assign, move through
  pipelines, decide approvals, generate reports).
- **Local planner (labelled)** — goal → plan → task breakdown runs
  deterministically in the browser. It is a planner, not an LLM, and
  the UI says so wherever its output appears.
- **Real generated artifacts** — briefs, proposals, reports and other
  deliverables are actually generated in-browser from your inputs and
  can be viewed/downloaded; they are not screenshots or mock text.
- **localStorage persistence** — your company state survives reloads
  on the same browser/device. Export/import is the way to move it.
- **Approval gating** — sensitive actions (deliver, publish, send
  invoice, delete) require a founder decision in the Approval Center
  before they can proceed, even in Phase 1.
- **Local PIN lock** — an optional PIN gates the UI on this device.
  It is a local convenience lock only (see Limitations).

## Architecture

```
Phase 1 (now)                          Phase 2+ (backend-ready, in this repo)
─────────────────────────────          ──────────────────────────────────────
┌───────────────────────────┐          ┌───────────────────────────┐
│ Browser app               │          │ Browser app               │
│ index.html / style.css /  │          │ (Settings: Worker URL +   │
│ script.js                 │          │  Supabase login)          │
│                           │          └─────────────┬─────────────┘
│ local planner (labelled)  │                        │ HTTPS + Bearer JWT
│ localStorage state        │          ┌─────────────▼─────────────┐
│ generated artifacts       │          │ Cloudflare Worker         │
└───────────────────────────┘          │ worker.js                 │
  no accounts, no server,              │ · verifies Supabase JWT   │
  no API keys, works offline           │ · role + approval gating  │
                                       │ · holds LLM key server-   │
                                       │   side, runs agent calls  │
                                       │ · audit-logs mutations    │
                                       └──────┬──────────────┬─────┘
                                              │              │
                                  ┌───────────▼───┐  ┌───────▼────────┐
                                  │ Supabase      │  │ LLM provider   │
                                  │ Postgres +    │  │ (OpenAI-       │
                                  │ Auth + RLS    │  │  compatible)   │
                                  │ schema.sql    │  └────────────────┘
                                  └───────────────┘
```

## Stack

- **Frontend:** HTML / CSS / vanilla JavaScript, mobile-first,
  localStorage. No build step.
- **Backend (Phase 2+):** Cloudflare Worker (ES module, `worker.js`)
  + Supabase (Postgres, Auth, Row Level Security, `schema.sql`) +
  any OpenAI-compatible LLM API.
- **Hosting:** GitHub Pages for the frontend; Cloudflare for the
  Worker. Secrets live only in Worker environment variables.

## Roadmap

| Phase | Scope | Status |
|---|---|---|
| 1 | In-browser company OS: org, tasks, orders, approvals, finance, research, local planner, artifacts, localStorage | **Built** |
| 2 | Backend connect: Supabase auth + database, Worker deployed, real LLM agent execution, cloud sync | Code ready (`config.js`, `wrangler.toml`, `worker.js`, `schema.sql`) — founder approved accounts 2026-12-23; fill `config.js` after deploy |
| 3 | Multi-agent orchestration: manager delegates to specialists, agent-to-agent messages, retries, execution budgets | Planned |
| 4 | Tools & integrations: web research, file generation, email/WhatsApp drafts with approval, calendar | Planned |
| 5 | Client portal & payments: order intake form, status page, invoices, payment links | Planned |
| 6 | Finance & research automation: recurring reports, expense categorisation, scheduled research briefs | Planned |
| 7 | Autonomous operations: scheduled daily runs, performance scoring, self-improving playbooks — founder approves, company executes | Planned |

## Backend setup (Phase 2)

> Founder approved free Supabase + Cloudflare + Gemini accounts on
> 2026-12-23. Until the three values in `config.js` are filled,
> ApexOS stays fully functional in Phase 1 mode (local PIN + local
> planner). Filling them turns on: email login, cloud sync of the
> whole company (`company_state` table), and real LLM agents.

### 1. Supabase (database + login) — free
1. Create project `apexos-company-os` (Mumbai / ap-south-1) in the
   existing org — free plan allows 2 active projects.
2. SQL editor → paste and run `schema.sql` (12 tables incl.
   `company_state`, RLS on all).
3. Authentication → Email provider on. For instant signup, turn
   **Confirm email OFF** (same as PyForge); otherwise users must
   confirm before first login.
4. Authentication → URL configuration: Site URL
   `https://siddhesh3586.github.io/autonomous-ai-company/` and add
   the same to Redirect URLs.
5. Create the founder account from the ApexOS login screen
   ("Create account"), then in SQL editor make it founder:
   `insert into public.profiles (id, role, display_name) select id, 'founder', 'Siddhesh' from auth.users where email = '<founder-email>' on conflict (id) do update set role = 'founder';`
6. Project Settings → API: copy **Project URL** and the
   **publishable key** into `config.js` (`SUPABASE_URL`,
   `SUPABASE_PUBLISHABLE_KEY`). The publishable key is public-safe
   (RLS protects data). The **service-role key** goes only into
   Cloudflare secrets (step 3) — never into this repo or chat.

### 2. Gemini API key (the AI brain) — free
1. Google AI Studio → API keys → create key with the founder's
   Google account (no card for the free tier).
2. Note the current free model name shown there; default in
   `wrangler.toml` is `gemini-2.5-flash-lite` — update `LLM_MODEL`
   if AI Studio shows a different free model.
3. The key is pasted **only** into Cloudflare secrets. Free-tier
   daily quota is limited; ApexOS shows an honest quota error and
   offers the local planner instead of faking output. Note:
   Gemini free-tier content may be used by Google to improve its
   products — do not send customer secrets through agents.

### 3. Cloudflare Worker (backend API) — free
1. Cloudflare dashboard → Workers & Pages → Create → **Connect to
   Git** (Workers Builds) → select this repo, root directory =
   repo root (where `wrangler.toml` lives), deploy command:
   `npx wrangler deploy`. Worker name: `apexos-api`.
   (Or locally: `npx wrangler deploy`.)
2. Worker → Settings → Variables and Secrets → add secrets:
   `SUPABASE_URL`, `SUPABASE_SERVICE_KEY` (service-role),
   `LLM_API_KEY` (Gemini). `LLM_BASE_URL`, `LLM_MODEL` and
   `ALLOWED_ORIGIN` already come from `wrangler.toml` [vars].
3. Cron trigger `30 3 * * *` UTC (09:00 IST daily) is in
   `wrangler.toml`: Supabase keep-alive ping (free projects pause
   after ~1 week idle) + overdue-task audit entry.
4. Verify: `GET https://apexos-api.<account>.workers.dev/health`
   → `configured: { supabase: true, llm: true }`. Unconfigured
   endpoints honestly return `501 not_configured` + missing names.
5. Put the Worker URL into `config.js` as `BACKEND_URL` and
   republish the site. (A per-device override also exists in
   ApexOS Settings.)

### How Phase 2 behaves in the app
- Login screen becomes email/password (+ signup + forgot), with
  "Use local PIN instead (offline mode)" fallback. Locking signs
  out the cloud session; local data stays.
- On login the company syncs via `company_state` (newer wins),
  then every change debounce-syncs; topbar pill shows
  Saved / Syncing / Offline / Error.
- AI CEO objectives and employee Execute call
  `POST {BACKEND_URL}/api/agents/execute` with the user JWT
  (`{role, task, context}`); CEO plan artifact + parsed department
  tasks are stored. Any failure/quota shows the real error and a
  labelled local-planner fallback — never fake AI output.
- Labels switch to "AI CEO · LLM connected" only when logged in
  with a backend URL set.

### Worker API

| Route | Who | Purpose |
|---|---|---|
| `GET /health` | anyone | service + configured flags + model |
| `POST /api/agents/execute` | signed-in | one LLM agent call `{role, task, context, employee?}` (token cap + timeout; sensitive `action_type` needs approved `approval_id`) |
| `POST /api/tasks` · `GET /api/tasks` | signed-in | create / list tasks |
| `POST /api/approvals/:id/decide` | **founder only** | approve/reject a pending approval |
| `POST /api/orders` | signed-in | create an order |
| `GET /api/reports/daily` | signed-in | aggregate counts for today (UTC) |
| cron `30 3 * * *` | system | keep-alive + overdue check → audit log |

### Free-tier limits (checked 2026-12-23)
- Supabase free: 2 active projects, 500 MB DB each, pauses after
  ~1 week idle (cron ping mitigates), no automatic backups —
  keep exporting company JSON weekly.
- Cloudflare Workers free: 100,000 requests/day, 10 ms CPU per
  request (waiting on LLM/DB does not count) — far above need.
- Gemini free: daily request/token caps per model (shown in AI
  Studio); queue honestly when exhausted.

## Security notes

- **No secrets in this repo.** `worker.js` reads everything from
  environment variables; `schema.sql` contains no credentials.
- **Service-role key stays server-side.** It bypasses RLS by design,
  so it lives only in Worker secrets — never in frontend code.
- **RLS on every table.** Founder has full access; authenticated
  users can read company data; finance and audit logs are
  founder-only reads; profiles are own-row only.
- **Approval gating is enforced server-side** for sensitive actions
  (`deliver`, `publish`, `invoice_send`, `delete`) — the UI gate in
  Phase 1 becomes a hard gate in Phase 2.
- **Audit trail.** Every Worker mutation writes to `audit_logs`.
- **Execution limits.** Per-call max-token cap, LLM timeout, and a
  64 KiB request-body cap bound cost and abuse.
- CORS defaults to `https://siddhesh3586.github.io`
  (`ALLOWED_ORIGIN` in `wrangler.toml`).

## Limitations (plainly)

- **No true LLM agents until the backend is connected.** Phase 1
  "employees" run on the labelled local planner and templates; they
  do not think, browse, or send anything anywhere.
- **Local PIN is local-only.** It locks the UI on this device; it is
  not account security and does not encrypt localStorage. Anyone with
  the device/browser profile can read the stored data.
- **localStorage is per-browser.** Clearing site data deletes the
  Phase 1 company; export regularly until cloud sync (Phase 2) is on.
- **No real sending/publishing/payments in Phase 1.** Deliver,
  publish and invoice actions produce artifacts and approval records;
  actually sending them is a later, founder-approved integration.
- **Daily report counts are UTC-day based** in the Worker; local
  timezone reporting is a later refinement.
