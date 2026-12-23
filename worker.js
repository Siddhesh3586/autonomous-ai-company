/**
 * ApexOS — Autonomous AI Company · Phase 2+ backend (Cloudflare Worker)
 * =====================================================================
 *
 * Phase 1 of ApexOS runs entirely in the browser (local planner +
 * localStorage, clearly labelled). Phase 2 deploys this Worker
 * (wrangler.toml, name "apexos-api") for real LLM agent execution.
 * It holds NO secrets in code — all keys are Worker secrets.
 *
 * Environment variables (set with `wrangler secret put <NAME>` or in
 * the Cloudflare dashboard — never commit real values to this repo):
 *
 *   SUPABASE_URL          e.g. https://<project-ref>.supabase.co
 *   SUPABASE_SERVICE_KEY  Supabase service-role key (server-side only;
 *                         bypasses RLS — treat like a root password)
 *   LLM_API_KEY           Gemini API key (Google AI Studio), or any
 *                         OpenAI-compatible provider key
 *   LLM_MODEL             optional, default "gemini-3.5-flash-lite"
 *                         (verify current free model name in AI Studio)
 *   LLM_BASE_URL          optional, default Gemini OpenAI-compatible:
 *                         "https://generativelanguage.googleapis.com/v1beta/openai"
 *   ALLOWED_ORIGIN        optional CORS origin, default
 *                         "https://siddhesh3586.github.io"
 *   MAX_OUTPUT_TOKENS     optional hard cap per execution, default 2000
 *   LLM_TIMEOUT_MS        optional LLM call timeout, default 30000
 *
 * Honesty contract: if required env vars are missing, data/LLM
 * endpoints return 501 { error: "not_configured", missing: [...] }.
 * This Worker never fakes a success response.
 *
 * Endpoints:
 *   GET  /health                    → service + configured flags
 *   POST /api/agents/execute        → run one employee-agent LLM call
 *   POST /api/tasks                 → create a task row
 *   GET  /api/tasks                 → list tasks (optional ?status=)
 *   POST /api/approvals/:id/decide  → founder-only approve/reject
 *   POST /api/orders                → create an order row
 *   GET  /api/reports/daily         → aggregate counts for today (UTC)
 *
 * Auth: every /api/* route requires `Authorization: Bearer <jwt>`
 * where the JWT is a Supabase Auth access token. It is verified by
 * calling Supabase `GET /auth/v1/user`; the caller's role is then
 * read from the `profiles` table (founder | admin | manager |
 * employee). Sensitive action types (deliver, publish, invoice_send,
 * delete) additionally require an approved row in `approvals`.
 *
 * Every mutation writes a row to `audit_logs` (best-effort: an audit
 * failure is logged but does not roll back the mutation).
 */

// ---------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------

const SERVICE = "apexos-worker";
const ROLES = ["founder", "admin", "manager", "employee"];
const SENSITIVE_ACTIONS = ["deliver", "publish", "invoice_send", "delete"];
const ORDER_STATUSES = [
  "new", "quoted", "approved", "in_progress",
  "review", "delivered", "invoiced", "paid", "cancelled",
];
const TASK_STATUSES = ["todo", "in_progress", "review", "done", "blocked", "cancelled"];
const MAX_BODY_BYTES = 64 * 1024; // 64 KiB request-body cap

// ---------------------------------------------------------------------
// Small helpers: CORS + JSON
// ---------------------------------------------------------------------

function corsHeaders(env) {
  return {
    "Access-Control-Allow-Origin": env.ALLOWED_ORIGIN || "https://siddhesh3586.github.io",
    "Access-Control-Allow-Methods": "GET, POST, PATCH, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

function json(env, status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...corsHeaders(env) },
  });
}

function errorJson(env, status, error, extra = {}) {
  return json(env, status, { ok: false, error, ...extra });
}

/** Which of the required env vars are missing/blank. */
function missingEnv(env, names) {
  return names.filter((n) => !env[n] || String(env[n]).trim() === "");
}

function notConfigured(env, missing) {
  return errorJson(env, 501, "not_configured", {
    missing,
    message:
      "Backend is not configured yet. Set the missing environment variables " +
      "(see worker.js header / README.md) and redeploy. Phase 1 keeps running " +
      "fully in-browser until then.",
  });
}

async function readJsonBody(request) {
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) {
    const err = new Error("Request body too large");
    err.status = 413;
    err.code = "body_too_large";
    throw err;
  }
  if (!text.trim()) return {};
  try {
    return JSON.parse(text);
  } catch {
    const err = new Error("Body must be valid JSON");
    err.status = 400;
    err.code = "invalid_json";
    throw err;
  }
}

function requireString(body, field, { max = 4000 } = {}) {
  const v = body?.[field];
  if (typeof v !== "string" || v.trim() === "") {
    const err = new Error(`Field "${field}" is required and must be a non-empty string`);
    err.status = 400;
    err.code = "validation_error";
    err.field = field;
    throw err;
  }
  return v.trim().slice(0, max);
}

function optionalString(body, field, { max = 4000 } = {}) {
  const v = body?.[field];
  if (v === undefined || v === null || v === "") return null;
  if (typeof v !== "string") {
    const err = new Error(`Field "${field}" must be a string`);
    err.status = 400;
    err.code = "validation_error";
    err.field = field;
    throw err;
  }
  return v.trim().slice(0, max);
}

// ---------------------------------------------------------------------
// Supabase REST (service key — server-side only, bypasses RLS)
// ---------------------------------------------------------------------

function supabaseHeaders(env, extra = {}) {
  return {
    apikey: env.SUPABASE_SERVICE_KEY,
    Authorization: `Bearer ${env.SUPABASE_SERVICE_KEY}`,
    "Content-Type": "application/json",
    ...extra,
  };
}

async function supabaseRest(env, path, { method = "GET", body, prefer } = {}) {
  const headers = supabaseHeaders(env, prefer ? { Prefer: prefer } : {});
  const res = await fetch(`${env.SUPABASE_URL.replace(/\/$/, "")}/rest/v1/${path}`, {
    method,
    headers,
    signal: AbortSignal.timeout(12000),
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data = null;
  if (text) {
    try { data = JSON.parse(text); } catch { data = text; }
  }
  if (!res.ok) {
    const err = new Error(
      `Supabase REST ${method} ${path} failed (${res.status}): ` +
        (typeof data === "object" && data?.message ? data.message : text.slice(0, 300)),
    );
    err.status = 502;
    err.code = "supabase_error";
    throw err;
  }
  return { data, headers: res.headers };
}

/** Exact row count for a table + PostgREST filter, via Content-Range. */
async function supabaseCount(env, table, filter = "") {
  const path = `${table}?select=id${filter ? `&${filter}` : ""}`;
  const { headers } = await supabaseRest(env, path, {
    method: "GET",
    prefer: "count=exact",
  });
  const range = headers.get("content-range") || "";
  const total = Number(range.split("/")[1]);
  return Number.isFinite(total) ? total : 0;
}

// ---------------------------------------------------------------------
// Auth: verify Supabase JWT + role lookup
// ---------------------------------------------------------------------

/**
 * Verify the Bearer token against Supabase Auth and resolve the role.
 * Returns { user, role } or throws an error with .status/.code.
 * Note: this is a verification *stub* in the sense that role
 * provisioning (creating the profiles row) happens in Supabase, not
 * here — a signed-in user with no profiles row defaults to the
 * least-privileged "employee" role and can never pass founder checks.
 */
async function authenticate(request, env) {
  const header = request.headers.get("Authorization") || "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!token) {
    const err = new Error("Missing Authorization: Bearer <supabase-access-token>");
    err.status = 401;
    err.code = "unauthorized";
    throw err;
  }

  const res = await fetch(`${env.SUPABASE_URL.replace(/\/$/, "")}/auth/v1/user`, {
    headers: { apikey: env.SUPABASE_SERVICE_KEY, Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) {
    const err = new Error("Invalid or expired access token");
    err.status = 401;
    err.code = "unauthorized";
    throw err;
  }
  const user = await res.json();

  let role = "employee";
  let data = null;
  try {
    ({ data } = await supabaseRest(
    env,
    `profiles?id=eq.${encodeURIComponent(user.id)}&select=role,display_name`,
    ));
  } catch { data = null; }
  if (Array.isArray(data) && data[0] && ROLES.includes(data[0].role)) {
    role = data[0].role;
  }
  return { user, role, displayName: data?.[0]?.display_name || null };
}

/** Role gate: throws 403 unless the caller's role is in `allowed`. */
function requireRole(auth, allowed) {
  if (!allowed.includes(auth.role)) {
    const err = new Error(
      `This action requires role ${allowed.join(" or ")}; your role is ${auth.role}`,
    );
    err.status = 403;
    err.code = "forbidden";
    throw err;
  }
}

// ---------------------------------------------------------------------
// Audit log (best-effort)
// ---------------------------------------------------------------------

async function writeAudit(env, { actorId, actorRole, action, entityType, entityId, detail }) {
  try {
    await supabaseRest(env, "audit_logs", {
      method: "POST",
      body: {
        actor_id: actorId || null,
        actor_role: actorRole || null,
        action,
        entity_type: entityType || null,
        entity_id: entityId ? String(entityId) : null,
        detail: detail || {},
      },
      prefer: "return=minimal",
    });
  } catch (e) {
    // Never let an audit failure mask the real result — but never hide it either.
    console.error("audit_logs write failed:", e.message);
  }
}

// ---------------------------------------------------------------------
// Approval gating for sensitive actions
// ---------------------------------------------------------------------

/**
 * If actionType is sensitive, an `approval_id` pointing at an
 * APPROVED approvals row (for the same action type) is mandatory.
 */
async function enforceApprovalGate(env, actionType, approvalId) {
  if (!SENSITIVE_ACTIONS.includes(actionType)) return;
  if (!approvalId) {
    const err = new Error(
      `Action "${actionType}" is sensitive and requires an approved approval_id ` +
        `(founder must approve it first in the Approval Center)`,
    );
    err.status = 403;
    err.code = "approval_required";
    err.action_type = actionType;
    throw err;
  }
  const { data } = await supabaseRest(
    env,
    `approvals?id=eq.${encodeURIComponent(approvalId)}&select=id,status,action_type`,
  );
  const row = Array.isArray(data) ? data[0] : null;
  if (!row || row.status !== "approved" || row.action_type !== actionType) {
    const err = new Error(
      `Approval ${approvalId} is not an approved "${actionType}" approval`,
    );
    err.status = 403;
    err.code = "approval_required";
    err.action_type = actionType;
    throw err;
  }
}

// ---------------------------------------------------------------------
// Route handlers
// ---------------------------------------------------------------------

function handleHealth(env) {
  const configured = {
    supabase: missingEnv(env, ["SUPABASE_URL", "SUPABASE_SERVICE_KEY"]).length === 0,
    llm: missingEnv(env, ["LLM_API_KEY"]).length === 0,
  };
  return json(env, 200, {
    ok: true,
    service: SERVICE,
    phase: "Phase 2 backend (LLM agents + cron); frontend falls back to Phase 1 local engine when unconfigured",
    configured,
    model: env.LLM_MODEL || "gemini-3.5-flash-lite",
    time: new Date().toISOString(),
  });
}

/**
 * POST /api/agents/execute
 * Body: {
 *   employee: { id, name, title, system_prompt?, responsibilities? },
 *   prompt: string,                 // the task/instruction for the agent
 *   context?: string,               // optional extra context
 *   action_type?: string,           // sensitive types need approval_id
 *   approval_id?: string,
 *   max_tokens?: number             // clamped to MAX_OUTPUT_TOKENS
 * }
 * The LLM key never leaves the server; the browser only sees output.
 */
async function handleExecute(request, env) {
  const missing = missingEnv(env, ["SUPABASE_URL", "SUPABASE_SERVICE_KEY", "LLM_API_KEY"]);
  if (missing.length) return notConfigured(env, missing);

  const auth = await authenticate(request, env);
  const body = await readJsonBody(request);

  const prompt = requireString(
    { prompt: body.prompt || body.task }, "prompt", { max: 12000 });
  const employee = body.employee && typeof body.employee === "object"
    ? body.employee
    : body.role === "ceo"
      ? { name: "AI CEO", title: "Chief Executive Officer" }
      : {};
  const employeeId = optionalString(employee, "id", { max: 64 });
  const actionType = optionalString(body, "action_type", { max: 64 }) || "execute";
  const approvalId = optionalString(body, "approval_id", { max: 64 });

  await enforceApprovalGate(env, actionType, approvalId);

  const systemPrompt =
    optionalString(employee, "system_prompt", { max: 8000 }) ||
    [
      `You are ${optionalString(employee, "name", { max: 120 }) || "an AI employee"}` +
        (employee.title ? `, ${String(employee.title).slice(0, 120)}` : "") +
        ` at ApexOS, an autonomous AI company.`,
      employee.responsibilities
        ? `Your responsibilities: ${String(employee.responsibilities).slice(0, 2000)}`
        : "",
      "Produce a concrete, ready-to-use work artifact. Be specific and honest;",
      "never claim you sent, published, or paid for anything — those actions",
      "require founder approval outside this execution.",
    ]
      .filter(Boolean)
      .join(" ");

  const cap = Math.max(1, Number(env.MAX_OUTPUT_TOKENS) || 2000);
  const requested = Number(body.max_tokens) || 800;
  const maxTokens = Math.min(Math.max(1, requested), cap);
  const timeoutMs = Math.max(1000, Number(env.LLM_TIMEOUT_MS) || 25000);
  const model = env.LLM_MODEL || "gemini-3.5-flash-lite";
  const baseUrl = (env.LLM_BASE_URL || "https://generativelanguage.googleapis.com/v1beta/openai").replace(/\/$/, "");

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let llmRes;
  try {
    llmRes = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      signal: controller.signal,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${env.LLM_API_KEY}`,
      },
      body: JSON.stringify({
        model,
        max_tokens: maxTokens,
        messages: [
          { role: "system", content: systemPrompt },
          {
            role: "user",
            content: body.context
              ? `${prompt}\n\n--- Context ---\n${String(body.context).slice(0, 12000)}`
              : prompt,
          },
        ],
      }),
    });
  } catch (e) {
    const timedOut = e.name === "AbortError";
    const err = new Error(
      timedOut ? `LLM call timed out after ${timeoutMs}ms` : `LLM call failed: ${e.message}`,
    );
    err.status = timedOut ? 504 : 502;
    err.code = timedOut ? "llm_timeout" : "llm_error";
    throw err;
  } finally {
    clearTimeout(timer);
  }

  const llmData = await llmRes.json().catch(() => null);
  if (!llmRes.ok) {
    const err = new Error(
      `LLM provider returned ${llmRes.status}: ` +
        (llmData?.error?.message || "unknown error").slice(0, 300),
    );
    err.status = 502;
    err.code = "llm_error";
    throw err;
  }

  const output = llmData?.choices?.[0]?.message?.content ?? "";
  await writeAudit(env, {
    actorId: auth.user.id,
    actorRole: auth.role,
    action: "agents.execute",
    entityType: "employee",
    entityId: employeeId,
    detail: { action_type: actionType, approval_id: approvalId, model, max_tokens: maxTokens },
  });

  return json(env, 200, {
    ok: true,
    employee_id: employeeId,
    action_type: actionType,
    model,
    output,
    usage: llmData?.usage || null,
  });
}

/** POST /api/tasks — create a task row. */
async function handleCreateTask(request, env) {
  const missing = missingEnv(env, ["SUPABASE_URL", "SUPABASE_SERVICE_KEY"]);
  if (missing.length) return notConfigured(env, missing);

  const auth = await authenticate(request, env);
  const body = await readJsonBody(request);

  const status = optionalString(body, "status", { max: 32 }) || "todo";
  if (!TASK_STATUSES.includes(status)) {
    return errorJson(env, 400, "validation_error", {
      message: `status must be one of: ${TASK_STATUSES.join(", ")}`,
    });
  }

  const row = {
    title: requireString(body, "title", { max: 300 }),
    description: optionalString(body, "description", { max: 8000 }),
    assignee_id: optionalString(body, "assignee_id", { max: 64 }),
    project_id: optionalString(body, "project_id", { max: 64 }),
    order_id: optionalString(body, "order_id", { max: 64 }),
    status,
    priority: optionalString(body, "priority", { max: 16 }) || "normal",
    deadline: optionalString(body, "deadline", { max: 64 }),
    artifact: body.artifact && typeof body.artifact === "object" ? body.artifact : null,
    created_by: auth.user.id,
  };

  const { data } = await supabaseRest(env, "tasks", {
    method: "POST",
    body: row,
    prefer: "return=representation",
  });
  const task = Array.isArray(data) ? data[0] : data;
  await writeAudit(env, {
    actorId: auth.user.id, actorRole: auth.role,
    action: "tasks.create", entityType: "task", entityId: task?.id,
    detail: { title: row.title, assignee_id: row.assignee_id, status },
  });
  return json(env, 201, { ok: true, task });
}

/** GET /api/tasks?status=todo&limit=100 — list tasks, newest first. */
async function handleListTasks(request, env, url) {
  const missing = missingEnv(env, ["SUPABASE_URL", "SUPABASE_SERVICE_KEY"]);
  if (missing.length) return notConfigured(env, missing);

  await authenticate(request, env);
  const status = url.searchParams.get("status");
  if (status && !TASK_STATUSES.includes(status)) {
    return errorJson(env, 400, "validation_error", {
      message: `status must be one of: ${TASK_STATUSES.join(", ")}`,
    });
  }
  const limit = Math.min(Math.max(1, Number(url.searchParams.get("limit")) || 100), 500);
  const filter = status ? `&status=eq.${encodeURIComponent(status)}` : "";
  const { data } = await supabaseRest(
    env,
    `tasks?select=*&order=created_at.desc&limit=${limit}${filter}`,
  );
  return json(env, 200, { ok: true, tasks: data || [] });
}

/**
 * POST /api/approvals/:id/decide — founder only.
 * Body: { decision: "approved" | "rejected", note?: string }
 */
async function handleDecideApproval(request, env, approvalId) {
  const missing = missingEnv(env, ["SUPABASE_URL", "SUPABASE_SERVICE_KEY"]);
  if (missing.length) return notConfigured(env, missing);

  const auth = await authenticate(request, env);
  requireRole(auth, ["founder"]);

  const body = await readJsonBody(request);
  const decision = requireString(body, "decision", { max: 16 });
  if (!["approved", "rejected"].includes(decision)) {
    return errorJson(env, 400, "validation_error", {
      message: 'decision must be "approved" or "rejected"',
    });
  }

  const { data } = await supabaseRest(
    env,
    `approvals?id=eq.${encodeURIComponent(approvalId)}&status=eq.pending`,
    {
      method: "PATCH",
      body: {
        status: decision,
        decided_by: auth.user.id,
        decided_at: new Date().toISOString(),
        decision_note: optionalString(body, "note", { max: 2000 }),
      },
      prefer: "return=representation",
    },
  );
  const approval = Array.isArray(data) ? data[0] : null;
  if (!approval) {
    return errorJson(env, 404, "not_found", {
      message: "No pending approval with that id (it may already be decided)",
    });
  }
  await writeAudit(env, {
    actorId: auth.user.id, actorRole: auth.role,
    action: `approvals.${decision}`, entityType: "approval", entityId: approval.id,
    detail: { action_type: approval.action_type },
  });
  return json(env, 200, { ok: true, approval });
}

/** POST /api/orders — create an order row (pipeline starts at "new"). */
async function handleCreateOrder(request, env) {
  const missing = missingEnv(env, ["SUPABASE_URL", "SUPABASE_SERVICE_KEY"]);
  if (missing.length) return notConfigured(env, missing);

  const auth = await authenticate(request, env);
  const body = await readJsonBody(request);

  const status = optionalString(body, "status", { max: 32 }) || "new";
  if (!ORDER_STATUSES.includes(status)) {
    return errorJson(env, 400, "validation_error", {
      message: `status must be one of: ${ORDER_STATUSES.join(", ")}`,
    });
  }
  const amount = body.amount === undefined || body.amount === null ? null : Number(body.amount);
  if (amount !== null && (!Number.isFinite(amount) || amount < 0)) {
    return errorJson(env, 400, "validation_error", {
      message: "amount must be a non-negative number",
    });
  }

  const row = {
    client_name: requireString(body, "client_name", { max: 200 }),
    client_contact: optionalString(body, "client_contact", { max: 200 }),
    title: requireString(body, "title", { max: 300 }),
    brief: optionalString(body, "brief", { max: 8000 }),
    service: optionalString(body, "service", { max: 120 }),
    amount,
    currency: optionalString(body, "currency", { max: 8 }) || "INR",
    status,
    deadline: optionalString(body, "deadline", { max: 64 }),
    created_by: auth.user.id,
  };

  const { data } = await supabaseRest(env, "orders", {
    method: "POST",
    body: row,
    prefer: "return=representation",
  });
  const order = Array.isArray(data) ? data[0] : data;
  await writeAudit(env, {
    actorId: auth.user.id, actorRole: auth.role,
    action: "orders.create", entityType: "order", entityId: order?.id,
    detail: { client_name: row.client_name, title: row.title, status },
  });
  return json(env, 201, { ok: true, order });
}

/** GET /api/reports/daily — aggregate counts (today = UTC calendar day). */
async function handleDailyReport(request, env) {
  const missing = missingEnv(env, ["SUPABASE_URL", "SUPABASE_SERVICE_KEY"]);
  if (missing.length) return notConfigured(env, missing);

  await authenticate(request, env);
  const today = new Date().toISOString().slice(0, 10);
  const since = `created_at=gte.${today}T00:00:00Z`;

  const [
    tasksCreatedToday, tasksDone, tasksOpen,
    ordersCreatedToday, ordersActive,
    approvalsPending, employeesActive,
  ] = await Promise.all([
    supabaseCount(env, "tasks", since),
    supabaseCount(env, "tasks", "status=eq.done"),
    supabaseCount(env, "tasks", "status=in.(todo,in_progress,review,blocked)"),
    supabaseCount(env, "orders", since),
    supabaseCount(env, "orders", "status=in.(new,quoted,approved,in_progress,review)"),
    supabaseCount(env, "approvals", "status=eq.pending"),
    supabaseCount(env, "employees", "status=eq.active"),
  ]);

  return json(env, 200, {
    ok: true,
    date: today,
    timezone: "UTC",
    counts: {
      tasks_created_today: tasksCreatedToday,
      tasks_done_total: tasksDone,
      tasks_open: tasksOpen,
      orders_created_today: ordersCreatedToday,
      orders_active: ordersActive,
      approvals_pending: approvalsPending,
      employees_active: employeesActive,
    },
  });
}

// ---------------------------------------------------------------------
// Scheduled (cron 30 3 * * * UTC = 09:00 IST daily, see wrangler.toml)
// Best-effort: Supabase keep-alive ping (free projects pause after
// ~1 week idle) + overdue-task count written to audit_logs.
// Never fabricates a report: if Supabase is unconfigured/unreachable
// it simply logs and returns.
// ---------------------------------------------------------------------

async function handleScheduled(env) {
  if (missingEnv(env, ["SUPABASE_URL", "SUPABASE_SERVICE_KEY"]).length) {
    console.log("scheduled: Supabase not configured, skipping");
    return;
  }
  try {
    // Keep-alive: any authenticated REST read counts as activity.
    await supabaseRest(env, "departments?select=id&limit=1");
    const today = new Date().toISOString().slice(0, 10);
    let overdue = null;
    try {
      overdue = await supabaseCount(
        env, "tasks",
        `deadline=lt.${today}&status=not.in.(done,cancelled)`,
      );
    } catch (e) {
      console.log("scheduled: deadline check failed:", e.message);
    }
    await writeAudit(env, {
      actorId: null,
      actorRole: "system",
      action: "cron.daily",
      entityType: "system",
      entityId: null,
      detail: { keepalive: "ok", overdue_tasks: overdue, date: today },
    });
  } catch (e) {
    console.log("scheduled: failed:", e.message);
  }
}

// ---------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------

export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(handleScheduled(env));
  },
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(env) });
    }

    try {
      if (request.method === "GET" && path === "/health") {
        return handleHealth(env);
      }
      if (request.method === "POST" && path === "/api/agents/execute") {
        return await handleExecute(request, env);
      }
      if (request.method === "POST" && path === "/api/tasks") {
        return await handleCreateTask(request, env);
      }
      if (request.method === "GET" && path === "/api/tasks") {
        return await handleListTasks(request, env, url);
      }
      const decide = path.match(/^\/api\/approvals\/([^/]+)\/decide$/);
      if (request.method === "POST" && decide) {
        return await handleDecideApproval(request, env, decodeURIComponent(decide[1]));
      }
      if (request.method === "POST" && path === "/api/orders") {
        return await handleCreateOrder(request, env);
      }
      if (request.method === "GET" && path === "/api/reports/daily") {
        return await handleDailyReport(request, env);
      }
      return errorJson(env, 404, "not_found", {
        message: `No route for ${request.method} ${path}`,
        routes: [
          "GET /health",
          "POST /api/agents/execute",
          "POST /api/tasks",
          "GET /api/tasks",
          "POST /api/approvals/:id/decide",
          "POST /api/orders",
          "GET /api/reports/daily",
        ],
      });
    } catch (e) {
      const status = e.status || 500;
      if (status >= 500 && e.code !== "supabase_error" && e.code !== "llm_error") {
        console.error("Unhandled worker error:", e);
      }
      return errorJson(env, status, e.code || "internal_error", {
        message: e.message || "Internal error",
        ...(e.field ? { field: e.field } : {}),
        ...(e.action_type ? { action_type: e.action_type } : {}),
      });
    }
  },
};
