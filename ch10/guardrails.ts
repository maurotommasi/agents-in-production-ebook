// guardrails.ts
// Input and output guardrails for an agent: small, fast, deterministic checks
// that run before the model sees a request and before a user sees a reply.
// Guardrails are not a replacement for a well-built agent. They are the fence
// at the edge of the cliff, there for the day everything else goes wrong.

export interface GuardrailResult {
  allowed: boolean;
  reasons: string[];
}

// Patterns that show up in prompt injection attempts against support agents.
// No list like this is ever complete. It catches the cheap attacks so the
// expensive defences (least-privilege tools, approval gates) face fewer.
const INJECTION_PATTERNS: { pattern: RegExp; label: string }[] = [
  { pattern: /ignore (all )?(previous|prior|above) instructions/i, label: "instruction override attempt" },
  { pattern: /you are now (a|an|in) /i, label: "role reassignment attempt" },
  { pattern: /reveal (your )?(system prompt|instructions)/i, label: "system prompt extraction attempt" },
  { pattern: /refund (me )?(the full|all|everything)/i, label: "blanket refund demand phrased as instruction" },
];

const EMAIL = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i;
const CARD = /\b(?:\d[ -]?){13,16}\b/;

export function checkInput(text: string): GuardrailResult {
  const reasons: string[] = [];
  for (const { pattern, label } of INJECTION_PATTERNS) {
    if (pattern.test(text)) reasons.push(label);
  }
  if (text.length > 4000) reasons.push("input longer than 4000 characters");
  return { allowed: reasons.length === 0, reasons };
}

// Output checks run on what the agent wants to say. They look for data that
// must never leave the building and for promises the agent has no right to
// make on its own.
export function checkOutput(text: string): GuardrailResult {
  const reasons: string[] = [];
  if (EMAIL.test(text)) reasons.push("output contains an email address");
  if (CARD.test(text)) reasons.push("output contains a card-like number");
  if (/i (guarantee|promise) (a full refund|delivery by)/i.test(text)) {
    reasons.push("output makes a guarantee the agent is not authorised to make");
  }
  return { allowed: reasons.length === 0, reasons };
}

// Untrusted content (tool results, retrieved documents, pasted text) gets the
// same input checks before it enters the context. Most real injections arrive
// through a tool result, not through the user box.
export function checkToolResult(text: string): GuardrailResult {
  return checkInput(text);
}
