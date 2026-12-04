// incident-agent.ts
// Project 3: Incident Response Agent for DevOps Teams.
//
// A complete, runnable reference implementation of the system designed in
// Project 3 of "Agents in Production". It receives alerts, removes
// duplicates, groups related alerts into incidents, gathers evidence with
// tools (log search, metrics, runbook search), drafts a diagnosis and a
// fix, asks a human before it changes production, executes only approved
// steps, verifies the result, and writes an audit record for everything.
//
// The planner in this file is a deterministic stand-in (DemoPlanner) so the
// program runs offline with no API key. In production the same interface is
// implemented by a hosted LLM with tool calling. Nothing else changes: the
// harness, the approval gate and the executor do not care which planner
// produced the draft, and that separation is the point of the design.
//
// Run:  node incident-agent.ts        (Node 22 or newer, no dependencies)
// Or:   npx tsx incident-agent.ts

// ---------------------------------------------------------------- types

type Severity = "critical" | "warning";

interface Alert {
  id: string;
  name: string;          // alert rule name, for example "HighErrorRate"
  service: string;       // owning service, for example "payments-api"
  severity: Severity;
  startsAt: string;      // ISO timestamp
  labels: Record<string, string>;
  summary: string;
}

interface Incident {
  id: string;
  service: string;
  alerts: Alert[];
  openedAt: string;
  status: "open" | "mitigated" | "escalated" | "closed";
}

interface RunbookStep {
  action: string;        // exact command or API call
  changesProduction: boolean;
  rollback: string;      // how to undo this step
}

interface Runbook {
  id: string;
  title: string;
  keywords: string[];
  diagnosis: string;     // the explanation this runbook leads to
  steps: RunbookStep[];
}

interface DraftFix {
  runbookId: string | null;
  diagnosis: string;
  steps: RunbookStep[];
  confidence: "high" | "medium" | "low";
}

interface AuditEntry {
  at: string;
  actor: "intake" | "harness" | "planner" | "approver" | "executor" | "verifier";
  incidentId: string;
  event: string;
  detail: string;
}

interface ServiceState {
  version: string;
  previousVersion: string;
  replicas: number;
  errorRate: number;     // 0..1, fraction of failed requests
  healthy: boolean;
}

// ------------------------------------------------------- fake clock

// A deterministic clock keeps the demo output stable and readable.
// Production code uses the real wall clock.
let clockMinutes = 0;
function now(): string {
  clockMinutes += 3;
  const base = new Date("2026-11-18T02:00:00Z").getTime();
  return new Date(base + clockMinutes * 60000).toISOString();
}

// ------------------------------------------------------- redaction

// Log lines and alert labels can carry secrets. Anything that looks like a
// token is masked before it reaches the planner, the timeline or the audit
// log. This is a small example of a rule that must live in code, not in a
// prompt, because a prompt can be talked out of it.
const SECRET_PATTERN = /(token|api[_-]?key|password|secret)[=: ]+([A-Za-z0-9._-]{6,})/gi;
function redact(text: string): string {
  return text.replace(SECRET_PATTERN, "$1=***REDACTED***");
}

// ------------------------------------------------------- demo data

const productionState: Record<string, ServiceState> = {
  "payments-api": { version: "v2.31.0", previousVersion: "v2.30.2", replicas: 4, errorRate: 0.34, healthy: false },
  "cache-cluster": { version: "v7.4.1", previousVersion: "v7.4.0", replicas: 3, errorRate: 0.02, healthy: false },
  "orders-db": { version: "v15.3", previousVersion: "v15.3", replicas: 1, errorRate: 0.0, healthy: false },
};

const LOG_LINES: Record<string, string[]> = {
  "payments-api": [
    "02:07:11 ERROR checkout failed: NullPointer in PriceCalculator.applyDiscount",
    "02:07:12 ERROR checkout failed: NullPointer in PriceCalculator.applyDiscount",
    "02:07:13 ERROR config reload failed: feature flag new_pricing=true token=sk-live-9f27ab41",
    "02:07:15 ERROR payment declined for order 88112: upstream timeout after 2000ms",
    "02:07:19 INFO  deploy v2.31.0 completed 11 minutes ago, 4 of 4 pods updated",
  ],
  "cache-cluster": [
    "02:12:01 WARN  node cache-2 memory usage 91 percent, evictions rising",
    "02:12:44 WARN  node cache-2 memory usage 94 percent, evictions rising",
    "02:13:02 INFO  big key report: session:* keys hold 38 percent of memory",
  ],
  "orders-db": [
    "02:20:31 WARN  disk usage on volume data-1 at 87 percent",
    "02:20:31 INFO  largest relation: audit_events 41 GB, grows 2.1 GB per day",
  ],
};

const METRICS: Record<string, Record<string, number>> = {
  "payments-api": { error_rate: 0.34, p95_latency_ms: 1840, requests_per_min: 1250 },
  "cache-cluster": { memory_percent: 94, evictions_per_min: 4200, hit_rate: 0.81 },
  "orders-db": { disk_percent: 87, connections: 132, replication_lag_s: 0.4 },
};

const RUNBOOKS: Runbook[] = [
  {
    id: "RB-104",
    title: "Error spike after a deploy",
    keywords: ["error", "deploy", "5xx", "crash", "rollback", "release"],
    diagnosis:
      "The error spike started minutes after deploy v2.31.0. The new pricing code path throws on discounted orders. The deploy is the cause, not traffic and not a downstream service.",
    steps: [
      { action: "kubectl rollout undo deployment/payments-api", changesProduction: true, rollback: "kubectl rollout undo deployment/payments-api (returns to v2.31.0, use only if the rollback itself misbehaves)" },
      { action: "kubectl rollout status deployment/payments-api", changesProduction: false, rollback: "read only, nothing to undo" },
    ],
  },
  {
    id: "RB-207",
    title: "Cache node memory pressure",
    keywords: ["cache", "memory", "eviction", "oom", "redis"],
    diagnosis:
      "One cache node is evicting heavily because session keys grew after the marketing campaign. Restarting the node drains it and the cluster rebalances. No data loss: sessions are rebuilt on demand.",
    steps: [
      { action: "cache-admin restart-node cache-2 --drain", changesProduction: false, rollback: "node rejoins the cluster automatically, nothing to undo" },
    ],
  },
  {
    id: "RB-310",
    title: "Latency from a downstream dependency",
    keywords: ["latency", "timeout", "downstream", "slow"],
    diagnosis:
      "Latency follows the downstream dependency, not this service. Page the owning team with the evidence attached.",
    steps: [],
  },
];

// ------------------------------------------------------- tools
// Each tool is a plain function with a typed input and output. The planner
// can only touch the world through these. In production each one wraps a
// real API (Loki, Elasticsearch, Prometheus, a runbook wiki export).

interface ToolResult { tool: string; summary: string; }

function searchLogs(service: string, pattern: string): ToolResult {
  const lines = (LOG_LINES[service] ?? [])
    .filter((l) => l.toLowerCase().includes(pattern.toLowerCase()))
    .map(redact);
  return {
    tool: "searchLogs",
    summary: lines.length > 0 ? lines.join(" | ") : `no lines matching "${pattern}" for ${service}`,
  };
}

function queryMetric(service: string, metric: string): ToolResult {
  const value = METRICS[service]?.[metric];
  return {
    tool: "queryMetric",
    summary: value === undefined ? `metric ${metric} not found for ${service}` : `${metric} = ${value}`,
  };
}

function searchRunbooks(keywords: string[]): { runbook: Runbook | null; score: number } {
  let best: Runbook | null = null;
  let bestScore = 0;
  for (const rb of RUNBOOKS) {
    const score = rb.keywords.filter((k) => keywords.some((w) => w.includes(k) || k.includes(w))).length;
    if (score > bestScore) { best = rb; bestScore = score; }
  }
  return { runbook: bestScore >= 2 ? best : null, score: bestScore };
}

// ------------------------------------------------------- planner
// The planner interface is the seam between the model and the harness.
// DemoPlanner implements it with rules so the program runs offline.
// A production implementation sends the incident and the tool results to
// a hosted LLM and parses its structured answer into the same DraftFix.

interface Planner {
  name: string;
  investigate(incident: Incident, tools: {
    searchLogs: typeof searchLogs;
    queryMetric: typeof queryMetric;
    searchRunbooks: typeof searchRunbooks;
  }): { evidence: ToolResult[]; draft: DraftFix };
}

const DemoPlanner: Planner = {
  name: "demo-planner (stand-in for a hosted LLM)",
  investigate(incident, tools) {
    const evidence: ToolResult[] = [];
    const first = incident.alerts[0];
    evidence.push(tools.searchLogs(incident.service, "ERROR"));
    evidence.push(tools.searchLogs(incident.service, "deploy"));
    const metricName = incident.service === "cache-cluster" ? "memory_percent"
      : incident.service === "orders-db" ? "disk_percent" : "error_rate";
    evidence.push(tools.queryMetric(incident.service, metricName));
    const words = (first.name + " " + first.summary).toLowerCase().split(/[^a-z0-9]+/);
    const { runbook, score } = tools.searchRunbooks(words);
    if (!runbook || runbook.steps.length === 0) {
      return {
        evidence,
        draft: {
          runbookId: runbook ? runbook.id : null,
          diagnosis: runbook
            ? runbook.diagnosis
            : `No runbook matched with enough confidence (best score ${score}). The evidence is attached for the human team.`,
          steps: [],
          confidence: "low",
        },
      };
    }
    return {
      evidence,
      draft: { runbookId: runbook.id, diagnosis: runbook.diagnosis, steps: runbook.steps, confidence: score >= 3 ? "high" : "medium" },
    };
  },
};

// ------------------------------------------------------- executor
// The executor is deliberately boring. It holds an allowlist of command
// shapes. Anything that does not match is refused, even if a human
// approved it, because approval of a step the system cannot verify is how
// accidents happen.

const ALLOWLIST: RegExp[] = [
  /^kubectl rollout (undo|status) deployment\/[a-z0-9-]+$/,
  /^cache-admin restart-node [a-z0-9-]+ --drain$/,
];

function executeStep(step: RunbookStep, state: Record<string, ServiceState>, service: string): string {
  if (!ALLOWLIST.some((re) => re.test(step.action))) {
    return `REFUSED: "${step.action}" is not on the executor allowlist`;
  }
  const svc = state[service];
  if (step.action.startsWith("kubectl rollout undo")) {
    const current = svc.version;
    svc.version = svc.previousVersion;
    svc.previousVersion = current;
    svc.errorRate = 0.01;
    svc.healthy = true;
    return `rolled back ${service} to ${svc.version}, error rate recovering`;
  }
  if (step.action.startsWith("kubectl rollout status")) {
    return `rollout complete: ${svc.replicas} of ${svc.replicas} pods on ${svc.version}`;
  }
  if (step.action.startsWith("cache-admin restart-node")) {
    svc.errorRate = 0.0;
    svc.healthy = true;
    return "node cache-2 drained, restarted and rejoined, memory at 41 percent";
  }
  return "executed";
}

// ------------------------------------------------------- harness

const DEDUP_WINDOW_MIN = 30;
const GROUP_WINDOW_MIN = 10;
const MAX_TOOL_STEPS = 12;

const auditLog: AuditEntry[] = [];
function audit(actor: AuditEntry["actor"], incidentId: string, event: string, detail: string): void {
  auditLog.push({ at: now(), actor, incidentId, event, detail: redact(detail) });
}

function fingerprint(alert: Alert): string {
  return `${alert.service}:${alert.name}`;
}

function minutesBetween(a: string, b: string): number {
  return Math.abs(new Date(a).getTime() - new Date(b).getTime()) / 60000;
}

interface Approver {
  name: string;
  approve(incident: Incident, draft: DraftFix): { approved: boolean; note: string };
}

// In production this posts the draft to the team chat and waits for a
// named engineer to react or reply. The demo approver approves rollbacks
// and cache restarts, and rejects anything it does not recognise.
const DemoApprover: Approver = {
  name: "Sara Lindqvist, on-call engineer (demo)",
  approve(_incident, draft) {
    const risky = draft.steps.find((s) => !ALLOWLIST.some((re) => re.test(s.action)));
    if (risky) return { approved: false, note: `I do not recognise "${risky.action}". Draft it as a ticket instead.` };
    return { approved: true, note: "Approved. Rollback is reversible and the evidence points at the deploy." };
  },
};

let incidentCounter = 0;

function runAlerts(alerts: Alert[], planner: Planner, approver: Approver): Incident[] {
  const incidents: Incident[] = [];
  const seen = new Map<string, { incident: Incident; lastAt: string }>();

  for (const alert of alerts) {
    const fp = fingerprint(alert);
    const prior = seen.get(fp);
    if (prior && minutesBetween(alert.startsAt, prior.lastAt) <= DEDUP_WINDOW_MIN
      && prior.incident.status === "open") {
      prior.incident.alerts.push(alert);
      prior.lastAt = alert.startsAt;
      audit("intake", prior.incident.id, "duplicate suppressed", `${alert.name} on ${alert.service} attached to the open incident`);
      continue;
    }
    // Grouping: a different alert for the same service inside the group
    // window joins the open incident instead of opening a second one.
    const open = incidents.find((i) => i.service === alert.service && i.status === "open"
      && minutesBetween(alert.startsAt, i.openedAt) <= GROUP_WINDOW_MIN);
    if (open) {
      open.alerts.push(alert);
      seen.set(fp, { incident: open, lastAt: alert.startsAt });
      audit("intake", open.id, "alert grouped", `${alert.name} joined the open incident for ${alert.service}`);
      continue;
    }
    incidentCounter += 1;
    const incident: Incident = {
      id: `INC-${2400 + incidentCounter}`,
      service: alert.service,
      alerts: [alert],
      openedAt: alert.startsAt,
      status: "open",
    };
    incidents.push(incident);
    seen.set(fp, { incident, lastAt: alert.startsAt });
    audit("intake", incident.id, "incident opened", `${alert.name} on ${alert.service}: ${alert.summary}`);
  }

  for (const incident of incidents) {
    handleIncident(incident, planner, approver);
  }
  return incidents;
}

function handleIncident(incident: Incident, planner: Planner, approver: Approver): void {
  const { evidence, draft } = planner.investigate(incident, { searchLogs, queryMetric, searchRunbooks });
  if (evidence.length > MAX_TOOL_STEPS) {
    audit("harness", incident.id, "step budget hit", `investigation stopped at ${MAX_TOOL_STEPS} tool calls`);
  }
  for (const e of evidence) {
    audit("planner", incident.id, `tool ${e.tool}`, e.summary);
  }
  audit("planner", incident.id, "diagnosis drafted", `${draft.diagnosis} (runbook: ${draft.runbookId ?? "none"}, confidence: ${draft.confidence})`);

  if (draft.steps.length === 0) {
    incident.status = "escalated";
    audit("harness", incident.id, "escalated to humans", "no safe draft fix, evidence pack attached to the page");
    return;
  }

  const changesProd = draft.steps.some((s) => s.changesProduction);
  if (changesProd) {
    const decision = approver.approve(incident, draft);
    audit("approver", incident.id, decision.approved ? "fix approved" : "fix rejected", `${approver.name}: ${decision.note}`);
    if (!decision.approved) {
      incident.status = "escalated";
      audit("harness", incident.id, "escalated to humans", "approver rejected the draft, nothing was executed");
      return;
    }
  } else {
    audit("harness", incident.id, "auto-approved by policy", "no step changes production, all steps are on the safe list");
  }

  for (const step of draft.steps) {
    const result = executeStep(step, productionState, incident.service);
    audit("executor", incident.id, "step executed", `${step.action} -> ${result}`);
    if (result.startsWith("REFUSED")) {
      incident.status = "escalated";
      audit("harness", incident.id, "escalated to humans", "executor refused a step, incident handed over with the full trail");
      return;
    }
  }

  const svc = productionState[incident.service];
  if (svc.healthy && svc.errorRate <= 0.02) {
    incident.status = "closed";
    audit("verifier", incident.id, "health verified", `${incident.service} healthy, error rate ${svc.errorRate}`);
  } else {
    incident.status = "escalated";
    audit("verifier", incident.id, "verification failed", `${incident.service} still unhealthy, rolling back is a human decision now`);
    // The rollback commands travel with the incident so the human who
    // takes over does not have to reconstruct them at 3am.
    for (const step of draft.steps) {
      audit("verifier", incident.id, "rollback available", step.rollback);
    }
  }
}

// ------------------------------------------------------- demo run

function alert(id: string, name: string, service: string, startsAt: string, summary: string, severity: Severity = "critical"): Alert {
  return { id, name, service, severity, startsAt, labels: { team: "platform" }, summary };
}

function main(): void {
  const alerts: Alert[] = [
    // A deploy goes wrong. Three copies of the same alert, plus two
    // related alerts, should become ONE incident.
    alert("a1", "HighErrorRate", "payments-api", "2026-11-18T02:07:00Z", "error rate above 25 percent for 5 minutes"),
    alert("a2", "HighErrorRate", "payments-api", "2026-11-18T02:09:00Z", "error rate above 25 percent for 5 minutes"),
    alert("a3", "HighErrorRate", "payments-api", "2026-11-18T02:12:00Z", "error rate above 25 percent for 5 minutes"),
    alert("a4", "PodCrashLooping", "payments-api", "2026-11-18T02:13:00Z", "2 pods restarting repeatedly"),
    alert("a5", "LatencyHigh", "payments-api", "2026-11-18T02:14:00Z", "p95 latency above 1500ms"),
    // A cache node under memory pressure. The fix is safe and automatic.
    alert("a6", "CacheMemoryHigh", "cache-cluster", "2026-11-18T02:12:00Z", "node cache-2 memory above 90 percent, evictions rising"),
    // A disk filling up. No runbook covers it, so the agent escalates
    // with evidence instead of inventing a fix.
    alert("a7", "DiskFilling", "orders-db", "2026-11-18T02:20:00Z", "disk above 85 percent and growing"),
  ];

  console.log("=== Incident Response Agent: demo run ===");
  console.log(`Planner: ${DemoPlanner.name}`);
  console.log(`Received ${alerts.length} alerts.\n`);

  const incidents = runAlerts(alerts, DemoPlanner, DemoApprover);

  console.log("--- Incident summary ---");
  for (const i of incidents) {
    console.log(`${i.id}  ${i.service.padEnd(14)} alerts attached: ${i.alerts.length}  final status: ${i.status}`);
  }
  console.log("\n--- Audit trail ---");
  for (const e of auditLog) {
    console.log(`${e.at}  [${e.actor}] ${e.incidentId} ${e.event}: ${e.detail}`);
  }
  console.log(`\n${auditLog.length} audit entries written. Nothing executed without a policy pass or a human approval.`);
}

main();
