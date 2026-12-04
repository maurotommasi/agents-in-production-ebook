// voice-pipeline.ts
// A real-time voice agent pipeline, simulated on a virtual clock so the
// numbers are deterministic and the program runs offline. Every stage of a
// spoken turn is modelled with the latency it actually contributes:
// audio framing, voice activity detection and endpointing, streaming
// speech recognition, the model, and streaming speech synthesis.
//
// The point of the simulation is the budget. A voice conversation feels
// broken long before it is technically broken: people expect a reply to
// start within roughly a second, and every stage spends from the same
// account. The second turn demonstrates barge-in, the user interrupting
// the agent mid-sentence, which a voice pipeline must treat as a normal
// event, not an error.
//
// Run:  node voice-pipeline.ts

// ---------------------------------------------------------------- budget

// The latency budget to FIRST AUDIO of the reply, in milliseconds. These
// are example figures for a hosted pipeline; measure your own. The habit
// being taught is the accounting, not the exact numbers.
const BUDGET = {
  frameAndNetwork: 60,   // 20 ms audio frames plus transport jitter
  endpointing: 700,      // silence the VAD waits before deciding "turn over"
  asrFinalise: 120,      // final transcript after the endpoint fires
  modelFirstToken: 350,  // model call to first usable token
  ttsFirstAudio: 180,    // synthesis of the first sentence chunk
  total: 1410,           // the sum of the stage budgets; the number users feel
};

interface StageResult {
  stage: string;
  ms: number;
  budget: number;
}

interface Turn {
  userSays: string;
  agentSays: string;
  bargeInAtMs?: number; // user starts speaking this far into the reply audio
}

// -------------------------------------------------------------- simulation

// Stage latencies modelled from the text: recognition finalises slower on
// long utterances, synthesis reaches first audio faster on short first
// sentences. Deterministic on purpose, so the printed table is stable.
function runTurn(turn: Turn, index: number): StageResult[] {
  const stages: StageResult[] = [
    { stage: "Audio framing + network", ms: BUDGET.frameAndNetwork, budget: BUDGET.frameAndNetwork },
    { stage: "VAD endpointing (silence wait)", ms: BUDGET.endpointing, budget: BUDGET.endpointing },
    { stage: "ASR final transcript", ms: 90 + turn.userSays.length, budget: BUDGET.asrFinalise },
    { stage: "Model, first token", ms: 240 + turn.agentSays.length, budget: BUDGET.modelFirstToken },
    { stage: "TTS, first audio out", ms: 130 + Math.min(60, turn.agentSays.indexOf(".") * 2), budget: BUDGET.ttsFirstAudio },
  ];
  const toFirstAudio = stages.reduce((n, s) => n + s.ms, 0);

  console.log(`\n== Turn ${index + 1}`);
  console.log(`  User:  "${turn.userSays}"`);
  for (const s of stages) {
    const flag = s.ms > s.budget ? "  OVER BUDGET" : "";
    console.log(`  ${s.stage.padEnd(32)} ${String(s.ms).padStart(5)} ms (budget ${s.budget})${flag}`);
  }
  console.log(`  ${"TOTAL to first audio".padEnd(32)} ${String(toFirstAudio).padStart(5)} ms (budget ${BUDGET.total})${toFirstAudio > BUDGET.total ? "  OVER BUDGET" : ""}`);
  console.log(`  Agent starts: "${turn.agentSays}"`);

  if (turn.bargeInAtMs !== undefined) {
    // Barge-in: the user starts talking while the agent is still speaking.
    // The pipeline must stop synthesis inside one frame interval, discard
    // the unsaid remainder, and record in the transcript that the user
    // never heard it, or the model will reason about a conversation that
    // did not happen.
    const spokenChars = Math.floor(turn.agentSays.length * 0.4);
    console.log(`  BARGE-IN at ${turn.bargeInAtMs} ms into playback:`);
    console.log(`    - TTS cancelled within 40 ms; unsaid text discarded`);
    console.log(`    - transcript keeps only the heard part: "${turn.agentSays.slice(0, spokenChars)}..."`);
    console.log(`    - the turn returns to listening; the interruption is data, not an error`);
  }
  return stages;
}

// ------------------------------------------------------------------- demo

const turns: Turn[] = [
  {
    userSays: "Hi, my flight to Denver was cancelled and I need the later one.",
    agentSays: "I can see the cancellation. The next flight leaves at 18:40 and I can move you to it now.",
  },
  {
    userSays: "Wait, not Denver, I meant Dallas.",
    agentSays: "No problem, switching to Dallas. There is a flight at 17:55 with seats, and one at 19:20 that gets in quite late, so let me check both before you choose.",
    bargeInAtMs: 900,
  },
];

console.log("Voice pipeline simulation. Budget: first reply audio inside", BUDGET.total, "ms.");
for (let i = 0; i < turns.length; i++) runTurn(turns[i], i);

console.log("\n== Reading the table");
console.log("Endpointing is the largest single line and it is a tuning choice, not a");
console.log("law of physics: shorten the silence wait and replies feel snappier, at");
console.log("the price of cutting off callers who pause mid-sentence. Every voice");
console.log("bug that users describe as 'the agent is rude' or 'the agent is slow'");
console.log("is one of these five lines, and you find it by measuring them separately.");
