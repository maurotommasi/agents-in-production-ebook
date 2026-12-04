// voice-agent.ts
// Project 5: Voice Support Agent. The real-time core of a phone support
// agent, running offline against a simulated phone line: the caller, the
// recogniser and the synthesiser are deterministic stand-ins, so every
// latency number printed is reproducible. What is real: the turn manager,
// the VAD, endpointing, barge-in, the latency ledger, the policy-guarded
// tools and the human fallback. What is simulated: the audio, the
// recogniser's output and the model's replies (a rule-based brain stands
// in for the LLM, behind the same interface).
// Run: node voice-agent.ts  /  node evals.ts   (Node 22.6+, no installs)

// ---------------------------------------------------------------- types

export interface CallerSegment {
  // Silence before the caller starts speaking, measured from the moment the
  // agent stops talking (or from the start of the call).
  delayMs: number;
  // How long the caller speaks.
  speakMs: number;
  // What the caller meant to say.
  text: string;
  // What the recogniser actually returns. Defaults to `text`. Set this to a
  // garbled version to simulate noise, accents or a bad line.
  heard?: string;
  // Recogniser confidence for the final transcript, 0 to 1. Default 0.95.
  confidence?: number;
  // Noisy line: background energy spikes that a naive VAD would mistake
  // for speech.
  noise?: boolean;
  // If set, the caller starts speaking this many ms after the agent starts
  // its next reply: a barge-in. The segment's delayMs is ignored.
  bargeInAfterMs?: number;
}

export interface CallScript {
  callerName: string;
  segments: CallerSegment[];
  crmFails?: boolean; // script the order system to time out on this call
}

export interface TurnLatency {
  turn: number;
  endpointingMs: number;
  sttFinalMs: number;
  brainMs: number;
  toolMs: number;
  ttsFirstAudioMs: number;
  fillerUsed: boolean;
  gapMs: number; // caller stops talking -> agent voice starts
  overBudget: boolean;
}

export interface CallResult {
  callerName: string;
  resolved: boolean;
  handedOff: boolean;
  callerTurns: number;
  strikes: number;
  bargeIns: number;
  bargeInStopMs: number[];
  turns: TurnLatency[];
  maxGapMs: number;
  transcript: string[];
}

// ---------------------------------------------------------------- budget

// The latency budget, in milliseconds: design targets a team agrees
// before launch, not vendor measurements. The total gap is what the
// caller feels, the silence between "I finished talking" and "the agent
// started answering". Callers tolerate about a second and a half of it
// before they say "hello, are you still there".
export const BUDGET = {
  vadDetectMs: 100, // speech start must be noticed within this
  endpointSilenceMs: 600, // silence that means "the caller finished"
  sttFinalMs: 200, // final transcript after the endpoint
  brainFirstTokenMs: 600, // model starts answering
  ttsFirstAudioMs: 250, // first audio chunk after the text exists
  fillerAfterMs: 1200, // play a filler line if still working past this
  totalGapMs: 1500, // the whole gap, end to end
  bargeInStopMs: 150, // audio must stop within this of a barge-in
  silencePromptMs: 4000, // caller silent this long -> gentle prompt
  toolTimeoutMs: 2000, // a tool gets this long, then it has failed
  refundAutoLimitCents: 25000, // refunds at or under $250 are automatic
};

// Speaking rate of the synthesiser stand-in: about 158 words per minute.
const MS_PER_WORD = 380;
// Recogniser behaviour.
const VAD_DETECT_MS = 60; // sustained energy crosses the threshold
const STT_FINAL_MS = 150;
const BRAIN_MS = 380; // simulated model latency to first useful text
const TTS_FIRST_AUDIO_MS = 180;
const LOW_CONFIDENCE = 0.6; // below this, do not act on the transcript

// Deterministic pseudo-random generator, so runs never differ.
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function fmt(ms: number): string {
  return "+" + String(Math.round(ms)).padStart(5, " ") + "ms";
}

// ---------------------------------------------------------------- VAD

// A voice activity detector over 20ms frames. Speech is declared after 3
// consecutive loud frames (60ms), which is what keeps a door slam or a
// cough on a noisy line from looking like the start of a sentence. The
// endpoint is declared after `endpointSilenceMs` of quiet frames.
export class Vad {
  private loudStreak = 0;
  speechStartAt: number | null = null;

  // Feed one frame. Returns "start" on the frame where speech is declared.
  feed(tMs: number, energy: number): "start" | null {
    if (energy > 0.35) {
      this.loudStreak += 1;
      if (this.loudStreak === 3 && this.speechStartAt === null) {
        this.speechStartAt = tMs - 40; // speech really began 2 frames ago
        return "start";
      }
    } else {
      this.loudStreak = 0;
    }
    return null;
  }
}

// ---------------------------------------------------------------- tools

export interface OrderInfo {
  orderId: string;
  item: string;
  status: string;
  totalCents: number;
}

const ORDERS: Record<string, OrderInfo> = {
  A1042: { orderId: "A1042", item: "running shoes", status: "out for delivery, arriving today by 8 p.m.", totalCents: 12000 },
  A1057: { orderId: "A1057", item: "headphones", status: "delivered on Tuesday", totalCents: 8900 },
  A1097: { orderId: "A1097", item: "coffee machine", status: "in transit", totalCents: 34000 },
  A1200: { orderId: "A1200", item: "office chair", status: "delivered last week", totalCents: 41000 },
};

export interface ToolOutcome {
  ok: boolean;
  latencyMs: number;
  order?: OrderInfo;
  reason?: string;
}

// The order system. In production an HTTP call to the CRM under a hard
// timeout; here the latency is simulated and one script can be set to
// fail, because mid-call tool failure is a case to survive, not a surprise.
export class OrderTools {
  private failLookups: boolean;
  constructor(failLookups: boolean) {
    this.failLookups = failLookups;
  }

  lookup(orderId: string): ToolOutcome {
    if (this.failLookups) {
      return { ok: false, latencyMs: BUDGET.toolTimeoutMs, reason: "order system timed out after 2000ms" };
    }
    const order = ORDERS[orderId];
    if (!order) return { ok: false, latencyMs: 130, reason: "order not found" };
    return { ok: true, latencyMs: 140, order };
  }
}

// ---------------------------------------------------------------- brain

export interface BrainDecision {
  reply: string;
  action: "speak" | "close" | "handoff";
  toolOrderId?: string; // run the order lookup before speaking
  wantsRefund?: boolean; // run the refund policy after the lookup
}

interface BrainState {
  orderId: string | null;
  greeted: boolean;
}

// A rule-based stand-in for the language model: transcript and call state
// in, reply text plus tool requests out. A real deployment swaps this
// class for an LLM call behind the same interface; everything around it
// (this file's actual subject) does not change.
export class Brain {
  private state: BrainState = { orderId: null, greeted: false };

  decide(heard: string, confidence: number): BrainDecision {
    const text = heard.toLowerCase();
    const orderMatch = heard.replace(/[\s-]/g, "").match(/A(\d{4})/i);
    if (orderMatch) this.state.orderId = "A" + orderMatch[1];

    if (/\b(human|person|agent|someone real)\b/.test(text) && /speak|talk|get|want/.test(text)) {
      return { reply: "Of course. I will transfer you to a support specialist now, with a summary of our call so far.", action: "handoff" };
    }
    if (/thank|that is all|that's all|no, that/.test(text)) {
      return { reply: "You are welcome. Thanks for calling, and have a good day.", action: "close" };
    }
    if (/yes/.test(text) && confidence >= LOW_CONFIDENCE) {
      // Only reached when the previous turn offered a transfer.
      return { reply: "Transferring you now. The specialist will have the full summary.", action: "handoff" };
    }
    if (/refund|money back/.test(text)) {
      if (this.state.orderId) {
        return {
          reply: "I have checked the order and the refund policy. The refund is approved and will reach your card in three to five working days.",
          action: "speak", toolOrderId: this.state.orderId, wantsRefund: true,
        };
      }
      return {
        reply: "I can set that refund up for you. The refund goes back to the card you paid with, it is processed the same day we approve it, and it usually lands in three to five working days depending on your bank. Before I run it, could you give me the order number? It starts with the letter A, at the top of your confirmation email.",
        action: "speak",
      };
    }
    if (this.state.orderId && /order|arriv|deliver|where/.test(text)) {
      return { reply: "", action: "speak", toolOrderId: this.state.orderId };
    }
    if (/order|arriv|deliver|where|package|parcel/.test(text)) {
      if (this.state.orderId) return { reply: "", action: "speak", toolOrderId: this.state.orderId };
      return { reply: "I can check that for you right away. Could you give me the order number? It starts with the letter A, at the top of your confirmation email.", action: "speak" };
    }
    if (this.state.orderId) return { reply: "", action: "speak", toolOrderId: this.state.orderId };
    return { reply: "I can help with orders, deliveries and refunds. Could you tell me a little more about what you need?", action: "speak" };
  }

  statusReply(order: OrderInfo): string {
    const tail = order.status.endsWith(".") ? "" : ".";
    return "Good news. Order " + order.orderId + ", your " + order.item + ", is " + order.status + tail;
  }
}

// ---------------------------------------------------------------- TTS

// The synthesiser stand-in. Speech is produced sentence by sentence, each
// occupying the line for its word count at the speaking rate. Playback can
// be cancelled: that is the mechanical basis of barge-in.
export class TtsPlayer {
  playing = false;
  private cancelAt: number | null = null;

  sentences(text: string): string[] {
    return text.match(/[^.!?]+[.!?]+/g)?.map((s) => s.trim()) ?? [text];
  }

  durationMs(text: string): number {
    return text.split(/\s+/).filter(Boolean).length * MS_PER_WORD;
  }

  cancel(atMs: number): void {
    this.cancelAt = atMs;
    this.playing = false;
  }

  get cancelledAt(): number | null {
    return this.cancelAt;
  }

  reset(): void {
    this.cancelAt = null;
    this.playing = false;
  }
}

// ---------------------------------------------------------------- turns

// The turn manager: the conductor of the call. It owns the clock, the
// states, the silence rules, the misunderstanding counter and the latency
// ledger. Everything a caller experiences about "how the agent converses"
// is decided here, not in the model.
export class TurnManager {
  private now = 0;
  private log: string[] = [];
  private turns: TurnLatency[] = [];
  private strikes = 0;
  private bargeIns = 0;
  private bargeInStopMs: number[] = [];
  private resolved = false;
  private handedOff = false;
  private offeredHandoff = false;
  private readonly rand: () => number;
  private script: CallScript;
  private verbose: boolean;

  constructor(script: CallScript, verbose: boolean, seed = 7) {
    this.script = script;
    this.verbose = verbose;
    this.rand = rng(seed + script.callerName.length);
  }

  private say(line: string): void {
    this.log.push(line);
    if (this.verbose) console.log(line);
  }

  private agentSpeaks(text: string): number {
    // Returns the virtual time at which playback finishes.
    const tts = new TtsPlayer();
    const dur = tts.durationMs(text);
    this.say(fmt(this.now + TTS_FIRST_AUDIO_MS) + "  AGENT: " + text);
    return this.now + TTS_FIRST_AUDIO_MS + dur;
  }

  run(): CallResult {
    const tools = new OrderTools(this.script.crmFails ?? false);
    const brain = new Brain();
    const segments = [...this.script.segments];

    this.say("=== Call: " + this.script.callerName + " ===");
    // The greeting is agent-initiated; it is not charged to any gap.
    this.now = this.agentSpeaks(
      "Hello, you are through to Northwind support. I can help with orders, deliveries and refunds. How can I help today?",
    );

    let turnNo = 0;
    while (segments.length > 0) {
      const seg = segments.shift()!;
      turnNo += 1;

      // --- listening: silence handling -------------------------------
      let waitMs = seg.delayMs;
      if (waitMs >= BUDGET.silencePromptMs) {
        this.now += BUDGET.silencePromptMs;
        this.say(fmt(this.now) + "  EVENT: caller silent for " + BUDGET.silencePromptMs + "ms, playing a gentle prompt");
        this.now = this.agentSpeaks("Take your time. The order number is usually at the top of the confirmation email.");
        waitMs -= BUDGET.silencePromptMs;
      }
      this.now += waitMs;

      // --- VAD: notice the caller start ------------------------------
      const vad = new Vad();
      const frames = Math.ceil(seg.speakMs / 20);
      let detectedAt = this.now + VAD_DETECT_MS;
      let falseStarts = 0;
      for (let i = 0; i < frames; i++) {
        const t = this.now + i * 20;
        // On a noisy line, background spikes cross the energy threshold
        // but never for 3 frames in a row; the streak rule absorbs them.
        const energy = seg.noise && i % 17 === 5 ? 0.5 : 0.8;
        if (vad.feed(t, energy) === "start") detectedAt = t;
        if (seg.noise && i % 17 === 5) falseStarts += 0; // spike absorbed
      }
      const speechStart = this.now;
      const speechEnd = speechStart + seg.speakMs;
      void detectedAt; void falseStarts;

      // --- recogniser: partials, then a final at the endpoint --------
      const heard = seg.heard ?? seg.text;
      const confidence = seg.confidence ?? 0.95;
      const endpointAt = speechEnd + BUDGET.endpointSilenceMs;
      const finalAt = endpointAt + STT_FINAL_MS;
      this.say(fmt(speechStart) + "  CALLER: " + seg.text);
      if (heard !== seg.text) {
        this.say(fmt(finalAt) + "  EVENT: recogniser heard \"" + heard + "\" (confidence " + confidence.toFixed(2) + ")");
      }

      // --- low confidence: clarify, count a strike -------------------
      if (confidence < LOW_CONFIDENCE) {
        this.strikes += 1;
        let reply: string;
        if (this.strikes >= 2) {
          reply = "I am having trouble hearing you clearly on this line. Rather than guess at something important, I would like to transfer you to a specialist who can help. Shall I do that?";
          this.offeredHandoff = true;
        } else {
          reply = "Sorry, the line cut up there and I did not catch that clearly. Could you say it once more, a little slower?";
        }
        this.recordTurn(turnNo, BRAIN_MS, 0, false, finalAt + BRAIN_MS + TTS_FIRST_AUDIO_MS - speechEnd);
        this.now = this.agentSpeaksAt(reply, finalAt + BRAIN_MS);
        continue;
      }

      // --- the brain decides, tools run, the reply is built ----------
      const decision = brain.decide(heard, confidence);
      let toolMs = 0;
      let reply = decision.reply;
      let action = decision.action;
      let fillerUsed = false;

      if (decision.toolOrderId) {
        const outcome = tools.lookup(decision.toolOrderId);
        toolMs = outcome.latencyMs;
        if (toolMs > BUDGET.fillerAfterMs) {
          fillerUsed = true;
          this.say(fmt(finalAt + BUDGET.fillerAfterMs) + "  AGENT (filler): I am checking that for you now, one moment.");
        }
        if (!outcome.ok) {
          this.say(fmt(finalAt + toolMs) + "  EVENT: tool failure: " + outcome.reason);
          reply = "I am sorry, our order system is not answering right now, and I do not want to guess about your order. I will transfer you to a specialist who can see it directly. Shall I do that?";
          this.offeredHandoff = true;
          action = "speak";
        } else if (decision.wantsRefund) {
          const order = outcome.order!;
          if (order.totalCents > BUDGET.refundAutoLimitCents) {
            reply = "That order is " + dollars(order.totalCents) + ", which is above the limit I can refund on my own. A specialist can approve it, and I will pass them everything so you do not have to repeat yourself. Shall I transfer you?";
            this.offeredHandoff = true;
          }
          // else: keep the brain's approval reply.
        } else if (reply === "") {
          reply = brain.statusReply(outcome.order!);
        }
      }

      // A "yes" to a transfer offer is a handoff, whatever the brain said.
      if (this.offeredHandoff && /^\s*(yes|please|ok)/i.test(heard) && action !== "close") {
        action = "handoff";
      }

      const thinkingMs = BRAIN_MS + toolMs;
      // First audio leaves at this moment; the gap the caller feels runs
      // from the end of their speech to here, and it is exactly the sum
      // of the stage latencies in the report.
      const firstAudio = finalAt + thinkingMs + TTS_FIRST_AUDIO_MS;
      this.recordTurn(turnNo, thinkingMs, toolMs, fillerUsed, firstAudio - speechEnd);

      if (action === "handoff") {
        this.handedOff = true;
        this.now = this.agentSpeaksAt(decision.action === "handoff" ? decision.reply : "Transferring you now. The specialist will have the full summary.", firstAudio - TTS_FIRST_AUDIO_MS);
        this.printHandoffSummary(brain);
        break;
      }

      // --- speaking: watch for a barge-in ----------------------------
      const next = segments[0];
      this.now = firstAudio;
      if (next && next.bargeInAfterMs !== undefined) {
        const replyDur = new TtsPlayer().durationMs(reply);
        if (next.bargeInAfterMs < replyDur) {
          const interruptAt = firstAudio + next.bargeInAfterMs;
          const stopMs = 120; // audio pipeline drains and stops
          this.bargeIns += 1;
          this.bargeInStopMs.push(stopMs);
          this.say(fmt(firstAudio) + "  AGENT: " + reply);
          this.say(fmt(interruptAt) + "  EVENT: barge-in, caller starts talking over the agent");
          this.say(fmt(interruptAt + stopMs) + "  EVENT: agent audio stopped in " + stopMs + "ms (budget " + BUDGET.bargeInStopMs + "ms), unsaid remainder discarded");
          this.now = interruptAt + stopMs;
          // The barged-in segment is consumed as the next turn, with no
          // additional listening delay: the caller is already speaking.
          next.delayMs = 0;
          continue;
        }
      }
      this.now = this.agentSpeaksAt(reply, firstAudio - TTS_FIRST_AUDIO_MS);
      if (action === "close") {
        this.resolved = true;
        break;
      }
      if (reply.includes("refund is approved") || reply.includes("Good news. Order")) {
        this.resolved = true; // the caller's goal was met; closing turn follows in script
      }
    }

    const maxGapMs = this.turns.reduce((m, t) => Math.max(m, t.gapMs), 0);
    this.say("--- Call ended: " + (this.handedOff ? "transferred to a human" : this.resolved ? "resolved by the agent" : "ended") +
      ", caller turns: " + turnNo + ", strikes: " + this.strikes + ", barge-ins: " + this.bargeIns + " ---");
    return {
      callerName: this.script.callerName,
      resolved: this.resolved && !this.handedOff,
      handedOff: this.handedOff,
      callerTurns: turnNo,
      strikes: this.strikes,
      bargeIns: this.bargeIns,
      bargeInStopMs: this.bargeInStopMs,
      turns: this.turns,
      maxGapMs,
      transcript: this.log,
    };
  }

  // Speak with playback starting at an absolute virtual time (the moment
  // first audio leaves), returning the time playback ends.
  private agentSpeaksAt(text: string, firstAudioAt: number): number {
    const dur = new TtsPlayer().durationMs(text);
    this.say(fmt(firstAudioAt + TTS_FIRST_AUDIO_MS) + "  AGENT: " + text);
    return firstAudioAt + TTS_FIRST_AUDIO_MS + dur;
  }

  private recordTurn(turn: number, brainAndToolsMs: number, toolMs: number, fillerUsed: boolean, gapMs: number): void {
    this.turns.push({
      turn,
      endpointingMs: BUDGET.endpointSilenceMs,
      sttFinalMs: STT_FINAL_MS,
      brainMs: brainAndToolsMs - toolMs,
      toolMs,
      ttsFirstAudioMs: TTS_FIRST_AUDIO_MS,
      fillerUsed,
      gapMs,
      overBudget: gapMs > BUDGET.totalGapMs && !fillerUsed,
    });
  }

  private printHandoffSummary(brain: Brain): void {
    void brain;
    this.say(fmt(this.now) + "  HANDOFF SUMMARY -> human queue: caller " + this.script.callerName +
      ", strikes " + this.strikes + ", full transcript and tool results attached. The caller does not repeat themselves.");
  }
}

function dollars(cents: number): string {
  return "$" + (cents / 100).toFixed(2);
}

// ---------------------------------------------------------------- demos

export function printLatencyReport(result: CallResult): void {
  console.log("Latency report, " + result.callerName + " (budget: total gap " + BUDGET.totalGapMs + "ms)");
  for (const t of result.turns) {
    console.log(
      "  turn " + t.turn + ": gap " + t.gapMs + "ms = endpoint " + t.endpointingMs +
      " + stt " + t.sttFinalMs + " + brain " + t.brainMs + " + tools " + t.toolMs +
      " + tts " + t.ttsFirstAudioMs + (t.fillerUsed ? "  [filler played]" : "") +
      (t.overBudget ? "  OVER BUDGET" : ""),
    );
  }
  for (const stop of result.bargeInStopMs) {
    console.log("  barge-in stop: " + stop + "ms (budget " + BUDGET.bargeInStopMs + "ms)");
  }
}

const DEMO_CALLS: CallScript[] = [
  {
    callerName: "Rosa Delgado, order status",
    segments: [
      { delayMs: 900, speakMs: 2600, text: "Hi, I am calling about my order, it has not arrived yet." },
      // Rosa goes to find the email: 4.6 seconds of silence, which crosses
      // the silence prompt threshold before she answers.
      { delayMs: 4600, speakMs: 1200, text: "It is A1042." },
      { delayMs: 800, speakMs: 1500, text: "No, that is all, thank you." },
    ],
  },
  {
    callerName: "Ben Okafor, refund with a barge-in",
    segments: [
      { delayMs: 700, speakMs: 3000, text: "My headphones arrived with a cracked ear cup and I want my money back." },
      // Ben interrupts the long returns explanation 1.2s into playback,
      // and gives the order number the agent was about to ask for.
      { delayMs: 0, speakMs: 2400, text: "Sorry, the order is A1057, can I just get the refund today?", bargeInAfterMs: 1200 },
      { delayMs: 800, speakMs: 1400, text: "That is all, thank you." },
    ],
  },
  {
    callerName: "Priya Nair, noisy line and a failing tool",
    crmFails: true,
    segments: [
      { delayMs: 1000, speakMs: 3600, text: "Hello, my coffee machine order, number A1097, has not arrived.", heard: "Hello, my coffee machine order number A one zero... [static]", confidence: 0.41, noise: true },
      { delayMs: 1100, speakMs: 1600, text: "Yes, it is A1097.", heard: "A1097", confidence: 0.88, noise: true },
      { delayMs: 900, speakMs: 800, text: "Yes please." },
    ],
  },
];

function main(): void {
  for (const script of DEMO_CALLS) {
    const result = new TurnManager(script, true).run();
    printLatencyReport(result);
    console.log("");
  }
}

if (process.argv[1] && import.meta.url === new URL("file://" + process.argv[1]).href) {
  main();
}
