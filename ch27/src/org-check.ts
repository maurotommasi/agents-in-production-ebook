// org-check.ts
// Chapter 27: an ownership and on-call load checker for a fleet of agents.
// One file, Node built-ins only. Run: npm run build && npm start
//
// Two questions every agent fleet must answer in writing:
//   1. Coverage: does every agent have a named owning team, a primary and a
//      backup on-call, a runbook, and a named eval owner? An agent missing
//      any of these is an incident that has not happened yet.
//   2. Load: how many pages does each person actually get per week? Agents
//      improvise, so their page patterns differ from plain services: a model
//      or prompt change can double a page rate overnight. The load model
//      below uses pages per week, split into business hours and nights, and
//      flags anyone over the sustainable limit.

type AgentSystem = {
  name: string;
  owningTeam: string;
  primaryOnCall: string;
  backupOnCall: string | null;
  runbook: boolean;
  evalOwner: string | null;
  pagesPerWeek: number;      // pages that reach a human, measured or estimated
  nightShare: number;        // 0..1, share of pages outside business hours
};

const PEOPLE: Record<string, string> = {
  priya: "Priya Nair (AI engineer, platform)",
  tomas: "Tomas Rivera (AI engineer, platform)",
  aylin: "Aylin Demir (product engineer, support)",
  jonas: "Jonas Weber (product engineer, support)",
  mei: "Mei Chen (SRE, platform)",
  omar: "Omar Haddad (support operations lead)",
};

const SUSTAINABLE_PAGES_PER_WEEK = 8;   // beyond this, on-call becomes a second job
const SUSTAINABLE_NIGHT_PAGES = 2;      // night pages cost roughly triple

const FLEET: AgentSystem[] = [
  { name: "Support copilot", owningTeam: "Support product", primaryOnCall: "aylin", backupOnCall: "jonas", runbook: true, evalOwner: "aylin", pagesPerWeek: 9, nightShare: 0.2 },
  { name: "Refund agent", owningTeam: "Support product", primaryOnCall: "aylin", backupOnCall: "jonas", runbook: true, evalOwner: "aylin", pagesPerWeek: 6, nightShare: 0.15 },
  { name: "Knowledge search (RAG)", owningTeam: "Platform", primaryOnCall: "priya", backupOnCall: "tomas", runbook: true, evalOwner: "priya", pagesPerWeek: 4, nightShare: 0.1 },
  { name: "Agent harness and tool runtime", owningTeam: "Platform", primaryOnCall: "priya", backupOnCall: "mei", runbook: true, evalOwner: "tomas", pagesPerWeek: 5, nightShare: 0.3 },
  { name: "Invoice processing agent", owningTeam: "Finance systems", primaryOnCall: "tomas", backupOnCall: null, runbook: false, evalOwner: null, pagesPerWeek: 3, nightShare: 0.05 },
  { name: "Sales research agent", owningTeam: "Growth", primaryOnCall: "jonas", backupOnCall: "aylin", runbook: true, evalOwner: "jonas", pagesPerWeek: 2, nightShare: 0.0 },
];

function coverageProblems(a: AgentSystem): string[] {
  const problems: string[] = [];
  if (!a.backupOnCall) problems.push("no backup on-call: one person is a single point of failure");
  if (!a.runbook) problems.push("no runbook: the responder at 3 a.m. has to improvise about a system that improvises");
  if (!a.evalOwner) problems.push("no eval owner: nobody is accountable when quality drifts after a model change");
  return problems;
}

function main(): void {
  console.log("AGENT FLEET: OWNERSHIP COVERAGE AND ON-CALL LOAD");
  console.log("");

  console.log("-- Coverage check");
  let uncovered = 0;
  for (const a of FLEET) {
    const problems = coverageProblems(a);
    if (problems.length === 0) {
      console.log("   OK       " + a.name + " (" + a.owningTeam + ")");
    } else {
      uncovered += 1;
      console.log("   GAP      " + a.name + " (" + a.owningTeam + ")");
      for (const p of problems) console.log("            - " + p);
    }
  }
  console.log("   " + uncovered + " of " + FLEET.length + " agents have coverage gaps.");
  console.log("");

  // Load model: the primary takes 70 percent of pages in their week, the
  // backup 30 percent (escalations and cover). Night pages are counted
  // separately because they are what actually burns people out.
  const load: Record<string, { pages: number; night: number }> = {};
  for (const a of FLEET) {
    const shares: [string, number][] = a.backupOnCall
      ? [[a.primaryOnCall, 0.7], [a.backupOnCall, 0.3]]
      : [[a.primaryOnCall, 1.0]];
    for (const [person, share] of shares) {
      if (!load[person]) load[person] = { pages: 0, night: 0 };
      load[person].pages += a.pagesPerWeek * share;
      load[person].night += a.pagesPerWeek * share * a.nightShare;
    }
  }

  console.log("-- Weekly page load per person (sustainable: " + SUSTAINABLE_PAGES_PER_WEEK + " pages, " + SUSTAINABLE_NIGHT_PAGES + " at night)");
  for (const [person, l] of Object.entries(load).sort((x, y) => y[1].pages - x[1].pages)) {
    const flags: string[] = [];
    if (l.pages > SUSTAINABLE_PAGES_PER_WEEK) flags.push("OVER PAGE LIMIT");
    if (l.night > SUSTAINABLE_NIGHT_PAGES) flags.push("OVER NIGHT LIMIT");
    console.log("   " + (PEOPLE[person] ?? person).padEnd(38) + " " +
      l.pages.toFixed(1).padStart(5) + " pages, " + l.night.toFixed(1) + " at night" +
      (flags.length ? "  <-- " + flags.join(", ") : ""));
  }
  console.log("");
  console.log("How to read this: a fleet can pass every coverage line and still be");
  console.log("unfair. When one name carries the primary load for the two noisiest");
  console.log("agents, the fix is organisational, not technical: move an agent to");
  console.log("another team, split the rota, or reduce pages at the source by");
  console.log("fixing the top alert. The tool prints the problem; the org chart");
  console.log("is where you solve it.");
}

main();
