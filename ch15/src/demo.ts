// demo.ts: starts the gateway and sends three requests that show the
// three paths a production request can take: normal, fallback, rejected.

import { startGateway } from "./gateway";

const PORT = 8791;
const BASE = "http://127.0.0.1:" + PORT;

async function postChat(label: string, tenantId: string, prompt: string): Promise<void> {
  const res = await fetch(BASE + "/chat", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ tenantId, prompt }),
  });
  const body = await res.text();
  console.log("\n--- " + label + " (HTTP " + res.status + ") ---");
  console.log(body);
}

async function main(): Promise<void> {
  const server = startGateway(PORT);
  // Give the listener a moment to bind before the first request.
  await new Promise((resolve) => setTimeout(resolve, 100));

  await postChat("1. Normal request, primary provider answers", "acme", "Summarise the Q3 claims report.");
  await postChat("2. Primary provider fails, fallback answers", "acme", "FORCE_FAIL while drafting the reply.");
  await postChat("3. Tenant over its monthly budget", "pilot", "Any prompt at all.");

  server.close();
}

void main();
