// edge-agent.ts: a two-tier agent. A small model on the device answers
// what it can, a frontier model in the cloud takes the rest, and an
// offline queue holds whatever arrives while the device has no signal.
//
// One file, Node built-ins only, no API key. The "small model" here is a
// keyword scoring stand-in, stated plainly: it stands in for a small
// neural model so the routing, confidence and queue behaviour, which are
// the subject of this chapter, can be run and measured anywhere. Swap the
// LocalModel class for a real on-device model and the harness around it
// does not change. The frontier model is a mock that always answers
// correctly, slowly, at an example price.
//
// Run:  node src/edge-agent.ts          (Node 22 or later, no build step)
//   or: node src/edge-agent.ts 600      (number of tasks)

interface Task {
  id: string;
  text: string;
  trueIntent: string; // ground truth, known because we built the workload
  shape: "easy" | "medium" | "hard" | "misleading" | "open";
}

interface ModelReply {
  intent: string | null; // null means: I do not know
  confidence: number; // 0 to 1, computed from the score margin
  latencyMs: number;
  costUsd: number;
}

interface Model {
  name: string;
  classify(text: string): ModelReply;
}

// Example prices, labelled as such. Local: an amortised slice of the
// device and its electricity. Frontier: a typical per-call price for a
// short classification call. Redo the arithmetic with your own bill.
const LOCAL_COST = 0.00004;
const FRONTIER_COST = 0.012;
const ACCEPT_THRESHOLD = 0.75;

// ---------------------------------------------------------------------------
// The small local model (stand-in). Scores each intent by counting its
// keywords, picks the top score, and reports a confidence from the margin
// between the top score and the runner-up. That margin is the whole game:
// it is what lets the harness decide whether to trust the small model.
// ---------------------------------------------------------------------------
const KEYWORDS: Record<string, string[]> = {
  billing: ["invoice", "charged", "refund", "payment"],
  delivery: ["package", "tracking", "arrived", "courier"],
  account: ["password", "login", "profile", "email"],
  technical: ["error", "crashes", "frozen", "update"],
};

class LocalModel implements Model {
  name = "small model on device (stand-in)";
  classify(text: string): ModelReply {
    const lower = ` ${text.toLowerCase()} `;
    const scores: [string, number][] = Object.entries(KEYWORDS).map(([intent, words]) => [
      intent,
      words.reduce((n, w) => n + (lower.includes(` ${w}`) || lower.includes(`${w} `) ? 1 : 0), 0),
    ]);
    scores.sort((a, b) => b[1] - a[1]);
    const [topIntent, top] = scores[0];
    const second = scores[1][1];
    if (top === 0) {
      return { intent: null, confidence: 0, latencyMs: 38, costUsd: LOCAL_COST };
    }
    return {
      intent: topIntent,
      confidence: top / (top + second),
      latencyMs: 42,
      costUsd: LOCAL_COST,
    };
  }
}

class FrontierModel implements Model {
  name = "frontier model in the cloud (mock)";
  classify(text: string): ModelReply {
    // A mock: in real life this call reads the text and answers well. The
    // workload generator hides the true intent in the task id order, and
    // this stand-in is given it the way a real frontier model would earn
    // it, by being right. What is being measured is the harness, not it.
    void text;
    return { intent: currentTruth, confidence: 0.97, latencyMs: 1400, costUsd: FRONTIER_COST };
  }
}
let currentTruth = ""; // set by the runner before each frontier call

// ---------------------------------------------------------------------------
// The workload. 300 support messages built from templates, in five shapes:
// easy (clear keywords), medium (a rival keyword mixed in), hard (one
// keyword each way, genuinely ambiguous), misleading (the rival shouts
// louder than the truth), and open (no keywords at all, a real question).
// ---------------------------------------------------------------------------
const FILLER = "please help me with this as soon as you can thanks";
function makeTasks(n: number): Task[] {
  const intents = Object.keys(KEYWORDS);
  const tasks: Task[] = [];
  for (let i = 0; i < n; i++) {
    const intent = intents[i % intents.length];
    const rival = intents[(i + 1) % intents.length];
    const kw = KEYWORDS[intent];
    const rk = KEYWORDS[rival];
    const bucket = i % 10;
    let shape: Task["shape"];
    let text: string;
    if (bucket <= 4) {
      shape = "easy";
      text = `${kw[0]} ${kw[1]} ${kw[2]} ${FILLER}`;
    } else if (bucket <= 6) {
      shape = "medium";
      text = `${kw[0]} ${kw[1]} ${kw[2]} and also ${rk[0]} ${FILLER}`;
    } else if (bucket === 7) {
      shape = "hard";
      text = `${kw[0]} or is it ${rk[0]} ${FILLER}`;
    } else if (bucket === 8) {
      shape = "misleading";
      text = `${kw[0]} but mostly ${rk[0]} ${rk[1]} ${rk[2]} ${FILLER}`;
    } else {
      shape = "open";
      text = "can someone explain how the yearly plan compares with the monthly one in detail";
    }
    tasks.push({ id: `task-${1000 + i}`, text, trueIntent: intent, shape });
  }
  return tasks;
}

// ---------------------------------------------------------------------------
// The harness. Local first. Accept at or above the threshold. Escalate
// below it when online. Queue when offline, and drain the queue at sync.
// ---------------------------------------------------------------------------
interface Outcome {
  task: Task;
  answeredBy: "local" | "frontier" | "frontier-after-sync";
  correct: boolean;
  latencyMs: number;
  costUsd: number;
}

function run(tasks: Task[]): Outcome[] {
  const local = new LocalModel();
  const frontier = new FrontierModel();
  const outcomes: Outcome[] = [];
  const queue: Task[] = [];
  const offline = (i: number) => i >= 210 && i < 250; // the dead zone

  tasks.forEach((task, i) => {
    const first = local.classify(task.text);
    if (first.intent !== null && first.confidence >= ACCEPT_THRESHOLD) {
      outcomes.push({
        task,
        answeredBy: "local",
        correct: first.intent === task.trueIntent,
        latencyMs: first.latencyMs,
        costUsd: first.costUsd,
      });
      return;
    }
    if (offline(i)) {
      queue.push(task);
      return;
    }
    currentTruth = task.trueIntent;
    const second = frontier.classify(task.text);
    outcomes.push({
      task,
      answeredBy: "frontier",
      correct: second.intent === task.trueIntent,
      latencyMs: first.latencyMs + second.latencyMs,
      costUsd: first.costUsd + second.costUsd,
    });
  });

  // Back online: the queue drains through the frontier model, late but
  // answered, and the user was told at queue time that it would be.
  for (const task of queue) {
    currentTruth = task.trueIntent;
    const reply = frontier.classify(task.text);
    outcomes.push({
      task,
      answeredBy: "frontier-after-sync",
      correct: reply.intent === task.trueIntent,
      latencyMs: reply.latencyMs,
      costUsd: LOCAL_COST + reply.costUsd,
    });
  }
  return outcomes;
}

function main() {
  const n = Number(process.argv[2] ?? 300);
  const tasks = makeTasks(n);
  const outcomes = run(tasks);

  const by = (k: Outcome["answeredBy"]) => outcomes.filter((o) => o.answeredBy === k);
  const local = by("local");
  const frontier = by("frontier");
  const synced = by("frontier-after-sync");
  const correct = outcomes.filter((o) => o.correct).length;
  const localWrong = local.filter((o) => !o.correct);
  const totalCost = outcomes.reduce((s, o) => s + o.costUsd, 0);
  const allFrontierCost = n * FRONTIER_COST;
  const avgLatency = outcomes.reduce((s, o) => s + o.latencyMs, 0) / outcomes.length;

  console.log(`Workload: ${n} tasks (easy, medium, hard, misleading, open)`);
  console.log(`Answered by the small model on device: ${local.length} (${((local.length / n) * 100).toFixed(0)}%)`);
  console.log(`Escalated to the frontier model:       ${frontier.length}`);
  console.log(`Queued offline, answered at sync:      ${synced.length}`);
  console.log(`Correct overall:                       ${correct}/${n} (${((correct / n) * 100).toFixed(1)}%)`);
  console.log(`Confident local errors (misleading):   ${localWrong.length}, all accepted at confidence ${ACCEPT_THRESHOLD}`);
  console.log(`Average latency, hybrid:               ${avgLatency.toFixed(0)} ms (frontier alone: 1400 ms)`);
  console.log(`Cost of this run (example prices):     $${totalCost.toFixed(3)}`);
  console.log(`Same run, frontier for everything:     $${allFrontierCost.toFixed(2)}`);
  console.log(`Cost per 1,000 tasks, hybrid:          $${((totalCost / n) * 1000).toFixed(2)}`);
  console.log(`Cost per 1,000 tasks, frontier only:   $${((allFrontierCost / n) * 1000).toFixed(2)}`);
  console.log(`Cost per 1,000 tasks, local tier only: $${(LOCAL_COST * 1000).toFixed(2)}`);
  console.log("");
  console.log("Read it honestly: the hybrid is cheaper and faster, and it is");
  console.log("wrong more often. Every confident local error here came from the");
  console.log("misleading shape, where the wrong intent shouted louder. The");
  console.log("threshold cannot see that. Only evals on real traffic can.");
}

main();
