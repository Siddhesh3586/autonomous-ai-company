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
| 2 | Backend connect: Supabase auth + database, Worker deployed, real LLM agent execution, cloud sync | Backend-ready (`worker.js`, `schema.sql`) — needs founder-approved accounts/keys |
| 3 | Multi-agent orchestration: manager delegates to specialists, agent-to-agent messages, retries, execution budgets | Planned |
| 4 | Tools & integrations: web research, file generation, email/WhatsApp drafts with approval, calendar | Planned |
| 5 | Client portal & payments: order intake form, status page, invoices, payment links | Planned |
| 6 | Finance & research automation: recurring reports, expense categorisation, scheduled research briefs | Planned |
| 7 | Autonomous operations: scheduled daily runs, performance scoring, self-improving playbooks — founder approves, company executes | Planned |

## Backend setup (Phase 2)

> Requires founder approval before creating any account or key.
> Until this is done, ApexOS stays fully functional in Phase 1 mode.

1. **Supabase project** — create a project, then run `schema.sql`
   in the SQL editor. Create your founder user under Authentication,
   then insert their profile row (see the header of `schema.sql`):
   `insert into public.profiles (id, role, display_name) values ('<uuid>', 'founder', 'Founder');`
2. **Deploy the Worker** — with [Wrangler](https://developers.cloudflare.com/workers/wrangler/):
   ```bash
   wrangler deploy worker.js --name apexos-worker
   ```
3. **Set environment variables** (secrets, never committed):
   ```bash
   wrangler secret put SUPABASE_URL           # https://<ref>.supabase.co
   wrangler secret put SUPABASE_SERVICE_KEY   # service-role key, server-side only
   wrangler secret put LLM_API_KEY            # your LLM provider key
   # optional: LLM_MODEL (default gpt-4o-mini), LLM_BASE_URL,
   # ALLOWED_ORIGIN (set to the site origin), MAX_OUTPUT_TOKENS, LLM_TIMEOUT_MS
   ```
4. **Verify** — `GET https://<worker>/health` should report
   `configured: { supabase: true, llm: true }`. Unconfigured
   endpoints honestly return `501 not_configured` with the missing
   variable names.
5. **Connect in Settings** — paste the Worker URL into ApexOS
   Settings and sign in with your Supabase account. Agent execution
   then runs through the Worker; the LLM key never reaches the browser.

### Worker API

| Route | Who | Purpose |
|---|---|---|
| `GET /health` | anyone | service + configured flags |
| `POST /api/agents/execute` | signed-in | run one employee-agent LLM call (token cap + timeout; sensitive `action_type` needs an approved `approval_id`) |
| `POST /api/tasks` · `GET /api/tasks` | signed-in | create / list tasks |
| `POST /api/approvals/:id/decide` | **founder only** | approve/reject a pending approval |
| `POST /api/orders` | signed-in | create an order |
| `GET /api/reports/daily` | signed-in | aggregate counts for today (UTC) |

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
- Set `ALLOWED_ORIGIN` to your site's origin in production instead
  of the default `*`.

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
